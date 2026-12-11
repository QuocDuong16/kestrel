use std::os::windows::process::CommandExt;
use std::path::Path;
use std::process::Command;

use tauri::WebviewWindow;
use windows::Win32::Foundation::{HWND, POINT, RECT};
use windows::Win32::Graphics::Dwm::{DWMWA_CLOAKED, DwmGetWindowAttribute};
use windows::Win32::Graphics::Gdi::{
    GetMonitorInfoW, MONITOR_DEFAULTTONEAREST, MONITORINFO, MonitorFromWindow,
};
use windows::Win32::UI::Shell::ShellExecuteW;
use windows::Win32::UI::WindowsAndMessaging::{
    BringWindowToTop, GWL_EXSTYLE, GWL_STYLE, GetClassNameW, GetCursorPos, GetDesktopWindow,
    GetForegroundWindow, GetShellWindow, GetWindowLongPtrW, GetWindowRect, HWND_TOPMOST, IsIconic,
    IsWindowVisible, IsZoomed, SW_RESTORE, SW_SHOWNOACTIVATE, SW_SHOWNORMAL, SWP_FRAMECHANGED,
    SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER, SetForegroundWindow, SetWindowLongPtrW,
    SetWindowPos, ShowWindow, WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
};
use windows::core::{HSTRING, w};

use super::{
    ScreenRect, is_ignored_shell_class, is_normal_maximized_framed_window,
    is_rect_covering_monitor, normalize_windows_explorer_path,
};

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
