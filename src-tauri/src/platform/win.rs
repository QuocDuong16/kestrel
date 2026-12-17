use std::collections::{HashMap, VecDeque};
use std::mem::size_of;
use std::os::windows::process::CommandExt;
use std::path::Path;
use std::process::Command;
use std::sync::atomic::{AtomicIsize, Ordering};

use tauri::WebviewWindow;
use tracing::debug;
use windows::Win32::Foundation::{
    COLORREF, CloseHandle, HWND, LPARAM, LRESULT, POINT, RECT, SIZE, WPARAM,
};
use windows::Win32::Graphics::Dwm::{DWMWA_CLOAKED, DwmGetWindowAttribute};
use windows::Win32::Graphics::Gdi::{
    AC_SRC_ALPHA, AC_SRC_OVER, BI_RGB, BITMAPINFO, BITMAPINFOHEADER, BLENDFUNCTION,
    CreateCompatibleDC, CreateDIBSection, DIB_RGB_COLORS, DeleteDC, DeleteObject, GetMonitorInfoW,
    MONITOR_DEFAULTTONEAREST, MONITORINFO, MonitorFromWindow, SelectObject,
};
use windows::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW, TH32CS_SNAPPROCESS,
};
use windows::Win32::System::Power::SetSuspendState;
use windows::Win32::System::ProcessStatus::K32EmptyWorkingSet;
use windows::Win32::System::Threading::{
    GetCurrentProcess, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SET_QUOTA,
};
use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON};
use windows::Win32::UI::Shell::{
    DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass, ShellExecuteW,
};
use windows::Win32::UI::WindowsAndMessaging::{
    BringWindowToTop, CreateWindowExW, DefWindowProcW, GWL_EXSTYLE, GWL_STYLE, GetClassNameW,
    GetCursorPos, GetDesktopWindow, GetForegroundWindow, GetShellWindow, GetWindowLongPtrW,
    GetWindowRect, HWND_TOPMOST, IsIconic, IsWindowVisible, IsZoomed, PostMessageW, RegisterClassW,
    SC_KEYMENU, SW_HIDE, SW_RESTORE, SW_SHOWNOACTIVATE, SW_SHOWNORMAL, SWP_FRAMECHANGED,
    SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, SetForegroundWindow, SetWindowLongPtrW,
    SetWindowPos, ShowWindow, ULW_ALPHA, UpdateLayeredWindow, WM_CANCELMODE, WM_NCDESTROY,
    WM_SYSCOMMAND, WNDCLASSW, WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST,
    WS_EX_TRANSPARENT, WS_POPUP,
};
use windows::core::{HSTRING, w};

use super::{
    ScreenRect, is_ignored_shell_class, is_normal_maximized_framed_window,
    is_rect_covering_monitor, normalize_windows_explorer_path, render_snap_ghost_bgra,
};

static SNAP_GHOST_HWND: AtomicIsize = AtomicIsize::new(0);
const KESTREL_KEYMENU_SUBCLASS_ID: usize = 0x4B53_4B4D;

unsafe extern "system" fn suppress_keymenu_subclass_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    uid_subclass: usize,
    _ref_data: usize,
) -> LRESULT {
    if msg == WM_SYSCOMMAND && (wparam.0 & 0xFFF0) == SC_KEYMENU as usize {
        // Frameless Kestrel windows have no Win32 menu bar; swallowing SC_KEYMENU prevents a
        // lone Alt / Alt+S / Alt+K hotkey from trapping Kestrel's UI thread in DefWindowProcW's
        // synchronous modal menu loop until the user clicks the mouse once.
        return LRESULT(0);
    }
    if msg == WM_NCDESTROY {
        // SAFETY: Unregister this subclass cleanly during window destruction.
        unsafe {
            let _ = RemoveWindowSubclass(hwnd, Some(suppress_keymenu_subclass_proc), uid_subclass);
        }
    }
    // SAFETY: Forward all other messages unchanged along tao/wry's subclass chain.
    unsafe { DefSubclassProc(hwnd, msg, wparam, lparam) }
}

/// Installs a ComCtl32 subclass on `window` that suppresses Win32 `WM_SYSCOMMAND (SC_KEYMENU)`
/// modal menu loops on frameless windows. Must be called on the UI/main thread owning `window`.
pub fn suppress_sys_keymenu(window: &WebviewWindow) {
    if let Ok(raw_hwnd) = window.hwnd() {
        let hwnd = HWND(raw_hwnd.0);
        // SAFETY: `hwnd` is a valid top-level window handle owned by Tauri on the UI thread.
        unsafe {
            let _ = SetWindowSubclass(
                hwnd,
                Some(suppress_keymenu_subclass_proc),
                KESTREL_KEYMENU_SUBCLASS_ID,
                0,
            );
        }
    }
}

/// Asynchronously posts `WM_CANCELMODE` to `window` to break out of any active Win32 modal
/// menu/capture loop before spawning a new overlay window. Safe to call from any thread.
pub fn cancel_active_menu_loop(window: &WebviewWindow) {
    if let Ok(raw_hwnd) = window.hwnd() {
        let hwnd = HWND(raw_hwnd.0);
        // SAFETY: `PostMessageW` is thread-safe and `hwnd` belongs to a live Tauri window.
        unsafe {
            let _ = PostMessageW(Some(hwnd), WM_CANCELMODE, WPARAM(0), LPARAM(0));
        }
    }
}

unsafe extern "system" fn snap_ghost_wnd_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    // SAFETY: Standard default window procedure for a passive click-through layered window.
    unsafe { DefWindowProcW(hwnd, msg, wparam, lparam) }
}

pub const fn platform_name() -> &'static str {
    "windows"
}

/// Applies `WS_EX_NOACTIVATE` and `WS_EX_TOOLWINDOW` to the Island HWND so interacting
/// with the overlay never steals focus from active applications or appears in Alt+Tab.
pub fn configure_island_window(window: &WebviewWindow) -> Result<(), String> {
    let raw_hwnd = window
        .hwnd()
        .map_err(|err| format!("failed to query island HWND: {err}"))?;
    let hwnd = HWND(raw_hwnd.0);

    // SAFETY: `hwnd` is a valid top-level window handle owned by the Tauri webview window.
    unsafe {
        let current_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        let desired_flags = (WS_EX_NOACTIVATE.0 | WS_EX_TOOLWINDOW.0) as isize;
        let updated_style = current_style | desired_flags;

        if updated_style != current_style {
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, updated_style);
            let _ = SetWindowPos(
                hwnd,
                None,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
            );
        }
    }

    Ok(())
}

/// Ensures the Island remains visible (without stealing focus) and pinned to `HWND_TOPMOST`,
/// recovering cleanly after `Win+D` (Show Desktop), Taskbar clicks, or display sleep/wake.
pub fn ensure_island_topmost(window: &WebviewWindow) {
    let _ = configure_island_window(window);
    if let Ok(raw_hwnd) = window.hwnd() {
        let hwnd = HWND(raw_hwnd.0);
        // SAFETY: `hwnd` is a valid top-level window handle owned by Tauri; `SW_SHOWNOACTIVATE`
        // and `SWP_NOACTIVATE` guarantee zero focus stealing.
        unsafe {
            if !IsWindowVisible(hwnd).as_bool() {
                let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
            }
            let _ = SetWindowPos(
                hwnd,
                Some(HWND_TOPMOST),
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
            );
        }
    }
}

/// Returns `true` when the active foreground window on Windows is genuinely covering the SAME
/// monitor as Dynamic Island (e.g. a fullscreen game or video player), while ignoring:
/// - Kestrel itself, desktop/shell/Windows 11 overlay classes, and DWM-cloaked windows
/// - Normal maximized framed windows (e.g. Chrome/VS Code when "Auto-hide taskbar" is enabled)
/// - Fullscreen apps running on a secondary monitor different from Dynamic Island's monitor
pub fn is_foreground_fullscreen(own_window: &WebviewWindow) -> bool {
    let own_hwnd = own_window.hwnd().map(|raw| HWND(raw.0)).unwrap_or_default();

    // SAFETY: Win32 read-only window inspection APIs with stack-allocated output buffers.
    unsafe {
        let fg = GetForegroundWindow();
        if fg.0.is_null() || fg == own_hwnd {
            return false;
        }

        if fg == GetDesktopWindow() || fg == GetShellWindow() {
            return false;
        }

        if !IsWindowVisible(fg).as_bool() || IsIconic(fg).as_bool() {
            return false;
        }

        // Ignore DWM-cloaked UWP/shell windows (invisible suspended Windows 11 apps/overlays).
        let mut cloaked: u32 = 0;
        let cloaked_ok = DwmGetWindowAttribute(
            fg,
            DWMWA_CLOAKED,
            std::ptr::from_mut(&mut cloaked).cast(),
            u32::try_from(size_of::<u32>()).unwrap_or(4),
        )
        .is_ok();
        if cloaked_ok && cloaked != 0 {
            return false;
        }

        let mut class_buf = [0u16; 128];
        let class_len = GetClassNameW(fg, &mut class_buf);
        if class_len > 0 {
            let class_name = String::from_utf16_lossy(&class_buf[..class_len as usize]);
            if is_ignored_shell_class(&class_name) {
                return false;
            }
        }

        // Ignore layered tool overlays (e.g. wallpaper/screen-dimmer overlays).
        let ex_style = GetWindowLongPtrW(fg, GWL_EXSTYLE) as u32;
        if (ex_style & WS_EX_TOOLWINDOW.0) != 0 && (ex_style & WS_EX_LAYERED.0) != 0 {
            return false;
        }

        // Ignore normal maximized framed windows (prevents false positives when Windows
        // "Automatically hide the taskbar" is enabled).
        let style = GetWindowLongPtrW(fg, GWL_STYLE) as u32;
        let is_zoomed = IsZoomed(fg).as_bool();
        if is_normal_maximized_framed_window(style, is_zoomed) {
            return false;
        }

        let monitor = MonitorFromWindow(fg, MONITOR_DEFAULTTONEAREST);
        if monitor.0.is_null() {
            return false;
        }

        // Only hide Island if the fullscreen app is on the SAME monitor as Dynamic Island.
        if !own_hwnd.0.is_null() {
            let own_monitor = MonitorFromWindow(own_hwnd, MONITOR_DEFAULTTONEAREST);
            if !own_monitor.0.is_null() && monitor != own_monitor {
                return false;
            }
        }

        let mut win_rect = RECT::default();
        if GetWindowRect(fg, &mut win_rect).is_err() {
            return false;
        }

        let mut monitor_info = MONITORINFO {
            cbSize: u32::try_from(size_of::<MONITORINFO>()).unwrap_or_default(),
            ..Default::default()
        };
        if !GetMonitorInfoW(monitor, &mut monitor_info).as_bool() {
            return false;
        }

        let mon_rect = monitor_info.rcMonitor;
        is_rect_covering_monitor(
            ScreenRect {
                left: win_rect.left,
                top: win_rect.top,
                right: win_rect.right,
                bottom: win_rect.bottom,
            },
            ScreenRect {
                left: mon_rect.left,
                top: mon_rect.top,
                right: mon_rect.right,
                bottom: mon_rect.bottom,
            },
        )
    }
}

/// Queries the global physical screen cursor coordinates on Windows.
pub fn cursor_position() -> Option<(i32, i32)> {
    let mut pt = POINT::default();
    // SAFETY: `pt` is a stack-allocated `POINT` output struct.
    unsafe {
        if GetCursorPos(&mut pt).is_ok() {
            Some((pt.x, pt.y))
        } else {
            None
        }
    }
}

/// Returns `true` while the physical primary (left) mouse button is held down on Windows.
pub fn is_left_mouse_button_down() -> bool {
    // SAFETY: `GetAsyncKeyState` is a stateless Win32 input query.
    unsafe { (GetAsyncKeyState(i32::from(VK_LBUTTON.0)) as u16 & 0x8000) != 0 }
}

/// Ensures the zero-RAM native click-through Ghost Snap Preview layered window exists and paints
/// an anti-aliased Sky Blue rounded capsule at `(x, y, width, height)` in physical coordinates.
/// Must be invoked on the UI/main thread.
pub fn show_snap_ghost_overlay(x: i32, y: i32, width: u32, height: u32, radius: f32) {
    let w_px = width.max(4) as i32;
    let h_px = height.max(4) as i32;
    let pixels = render_snap_ghost_bgra(width.max(4), height.max(4), radius);

    // SAFETY: All Win32 GDI/Window handles created here are checked and released cleanly.
    unsafe {
        let mut raw_hwnd = SNAP_GHOST_HWND.load(Ordering::Relaxed);
        if raw_hwnd == 0 {
            let class_name = w!("KestrelSnapGhostOverlay");
            let wc = WNDCLASSW {
                lpfnWndProc: Some(snap_ghost_wnd_proc),
                lpszClassName: class_name,
                ..Default::default()
            };
            let _ = RegisterClassW(&wc);

            let ex_style = WS_EX_LAYERED
                | WS_EX_TRANSPARENT
                | WS_EX_TOPMOST
                | WS_EX_NOACTIVATE
                | WS_EX_TOOLWINDOW;
            if let Ok(created) = CreateWindowExW(
                ex_style,
                class_name,
                w!("Kestrel Snap Preview"),
                WS_POPUP,
                x,
                y,
                w_px,
                h_px,
                None,
                None,
                None,
                None,
            ) {
                raw_hwnd = created.0 as isize;
                SNAP_GHOST_HWND.store(raw_hwnd, Ordering::Relaxed);
            } else {
                return;
            }
        }

        let hwnd = HWND(raw_hwnd as *mut core::ffi::c_void);

        let mem_dc = CreateCompatibleDC(None);
        if mem_dc.0.is_null() {
            return;
        }

        let bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: u32::try_from(size_of::<BITMAPINFOHEADER>()).unwrap_or(40),
                biWidth: w_px,
                biHeight: -h_px, // Top-down DIB
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };

        let mut bits_ptr: *mut core::ffi::c_void = core::ptr::null_mut();
        let Ok(bitmap) =
            CreateDIBSection(Some(mem_dc), &bmi, DIB_RGB_COLORS, &mut bits_ptr, None, 0)
        else {
            let _ = DeleteDC(mem_dc);
            return;
        };

        if !bits_ptr.is_null() {
            core::ptr::copy_nonoverlapping(pixels.as_ptr(), bits_ptr.cast::<u8>(), pixels.len());
        }

        let prev_obj = SelectObject(mem_dc, bitmap.into());
        let dst_pt = POINT { x, y };
        let src_pt = POINT { x: 0, y: 0 };
        let size = SIZE { cx: w_px, cy: h_px };
        let blend = BLENDFUNCTION {
            BlendOp: AC_SRC_OVER as u8,
            BlendFlags: 0,
            SourceConstantAlpha: 255,
            AlphaFormat: AC_SRC_ALPHA as u8,
        };

        let _ = UpdateLayeredWindow(
            hwnd,
            None,
            Some(&dst_pt),
            Some(&size),
            Some(mem_dc),
            Some(&src_pt),
            COLORREF(0),
            Some(&blend),
            ULW_ALPHA,
        );
        let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
        let _ = SetWindowPos(
            hwnd,
            Some(HWND_TOPMOST),
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
        );

        let _ = SelectObject(mem_dc, prev_obj);
        let _ = DeleteObject(bitmap.into());
        let _ = DeleteDC(mem_dc);
    }
}

/// Hides the native Ghost Snap Preview overlay immediately when a drag ends or leaves an edge zone.
/// Must be invoked on the UI/main thread.
pub fn hide_snap_ghost_overlay() {
    let raw_hwnd = SNAP_GHOST_HWND.load(Ordering::Relaxed);
    if raw_hwnd == 0 {
        return;
    }
    let hwnd = HWND(raw_hwnd as *mut core::ffi::c_void);
    // SAFETY: `hwnd` was created on the main thread and remains valid for the app lifetime.
    unsafe {
        let _ = ShowWindow(hwnd, SW_HIDE);
    }
}

/// Reveals a downloaded file or opens its containing folder in Windows Explorer.
/// Normalizes `/` to `\` (aria2c often reports forward-slash paths on Windows) and passes
/// `/select,"<path>"` via `raw_arg` so Explorer highlights files even when paths contain spaces.
pub fn open_in_file_manager(path: &Path) -> Result<(), String> {
    let mut cmd = Command::new("explorer.exe");
    if path.is_file() {
        let win_path = normalize_windows_explorer_path(&path.to_string_lossy());
        cmd.raw_arg(format!("/select,\"{win_path}\""));
    } else if path.is_dir() {
        let win_path = normalize_windows_explorer_path(&path.to_string_lossy());
        cmd.arg(win_path);
    } else if let Some(parent) = path.parent().filter(|p| p.exists()) {
        let win_path = normalize_windows_explorer_path(&parent.to_string_lossy());
        cmd.arg(win_path);
    } else {
        return Err(format!("path does not exist: {}", path.display()));
    }

    cmd.spawn()
        .map(|_| ())
        .map_err(|err| format!("failed to open Explorer: {err}"))
}

/// Launches a downloaded file with its associated default Windows application via `ShellExecuteW`.
pub fn open_file_default(path: &Path) -> Result<(), String> {
    if !path.is_file() {
        return Err(format!("file does not exist on disk: {}", path.display()));
    }
    let win_path = normalize_windows_explorer_path(&path.to_string_lossy());
    let wide_path = HSTRING::from(win_path);
    // SAFETY: `ShellExecuteW` receives valid NUL-terminated UTF-16 strings for verb and target file.
    let result = unsafe { ShellExecuteW(None, w!("open"), &wide_path, None, None, SW_SHOWNORMAL) };
    if (result.0 as usize) <= 32 {
        return Err(format!(
            "Windows could not open file (ShellExecuteW code {})",
            result.0 as usize
        ));
    }
    Ok(())
}

/// Opens an HTTPS URL in the user's default Windows browser via `ShellExecuteW` without spawning a console.
pub fn open_external_url(url: &str) -> Result<(), String> {
    if !url.starts_with("https://") {
        return Err("only https:// URLs may be opened externally".to_string());
    }
    let wide_url = HSTRING::from(url);
    // SAFETY: `ShellExecuteW` receives valid NUL-terminated UTF-16 strings for verb and target URL.
    let result = unsafe { ShellExecuteW(None, w!("open"), &wide_url, None, None, SW_SHOWNORMAL) };
    if (result.0 as usize) <= 32 {
        return Err(format!(
            "Windows could not open browser URL (ShellExecuteW code {})",
            result.0 as usize
        ));
    }
    Ok(())
}

/// Reliably brings a Kestrel window (such as the lazy Dashboard) to the foreground above Chrome
/// and other apps even when triggered from the non-activating (`WS_EX_NOACTIVATE`) Dynamic Island.
pub fn bring_window_to_front(window: &WebviewWindow) {
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_always_on_top(true);

    if let Ok(raw_hwnd) = window.hwnd() {
        let hwnd = HWND(raw_hwnd.0);
        // SAFETY: `hwnd` is a valid top-level Tauri window handle.
        unsafe {
            let _ = ShowWindow(hwnd, SW_RESTORE);
            let _ = BringWindowToTop(hwnd);
            let _ = SetForegroundWindow(hwnd);
        }
    }

    let _ = window.set_focus();
    let _ = window.set_always_on_top(false);
}

/// Trims the Windows Private Working Set (`K32EmptyWorkingSet`) of `kestrel.exe` and all of its
/// descendant WebView2 processes (`msedgewebview2.exe` Browser, GPU, Network, Storage, Renderer)
/// so freed V8/Chromium pages return immediately to the OS after closing lazy windows or idling.
pub fn trim_kestrel_process_tree() -> usize {
    let mut trimmed = 0usize;

    // SAFETY: `GetCurrentProcess()` returns a pseudo-handle valid for the current process.
    unsafe {
        if K32EmptyWorkingSet(GetCurrentProcess()).as_bool() {
            trimmed += 1;
        }
    }

    let self_pid = std::process::id();
    let mut children_by_parent: HashMap<u32, Vec<u32>> = HashMap::new();

    // SAFETY: Standard Win32 ToolHelp snapshot enumeration; handle closed before returning.
    unsafe {
        let Ok(snapshot) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else {
            return trimmed;
        };
        let mut entry = PROCESSENTRY32W {
            dwSize: size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };
        if Process32FirstW(snapshot, &mut entry).is_ok() {
            loop {
                children_by_parent
                    .entry(entry.th32ParentProcessID)
                    .or_default()
                    .push(entry.th32ProcessID);
                if Process32NextW(snapshot, &mut entry).is_err() {
                    break;
                }
            }
        }
        let _ = CloseHandle(snapshot);
    }

    // BFS from `self_pid` to reach both direct WebView2 browser children and their nested
    // renderer/GPU/network grandchildren.
    let mut queue = VecDeque::new();
    queue.push_back(self_pid);
    let mut descendants = Vec::new();
    while let Some(parent) = queue.pop_front() {
        if let Some(kids) = children_by_parent.get(&parent) {
            for &kid in kids {
                if kid != self_pid {
                    descendants.push(kid);
                    queue.push_back(kid);
                }
            }
        }
    }

    for pid in descendants {
        // SAFETY: Opens only descendant processes of Kestrel with minimal trim rights and
        // closes the handle immediately after `K32EmptyWorkingSet`.
        unsafe {
            if let Ok(handle) = OpenProcess(
                PROCESS_SET_QUOTA | PROCESS_QUERY_LIMITED_INFORMATION,
                false,
                pid,
            ) {
                if K32EmptyWorkingSet(handle).as_bool() {
                    trimmed += 1;
                }
                let _ = CloseHandle(handle);
            }
        }
    }

    debug!(trimmed, "trimmed Kestrel + WebView2 process working sets");
    trimmed
}

/// Executes a post-download power action (`sleep` or `shutdown`) on Windows after the
/// cancellable 15-second countdown completes.
pub fn execute_power_action(action: &str) -> Result<(), String> {
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    match action {
        "sleep" => {
            // SAFETY: Standard Win32 sleep call (`bhibernate = 0`, `bforce = 0`, `bwakeupeventsdisabled = 0`).
            let ok = unsafe { SetSuspendState(0, 0, 0) };
            if ok != 0 {
                Ok(())
            } else {
                Err("Windows SetSuspendState(Sleep) returned false".to_string())
            }
        }
        "shutdown" => Command::new("shutdown")
            .args(["/s", "/t", "0"])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map(|_| ())
            .map_err(|err| format!("Failed initiating Windows shutdown: {err}")),
        _ => Ok(()),
    }
}
