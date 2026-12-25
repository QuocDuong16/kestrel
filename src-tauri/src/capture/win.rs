use std::mem::size_of;
use std::sync::Once;

use tauri::WebviewWindow;
use windows::Graphics::Imaging::{BitmapPixelFormat, SoftwareBitmap};
use windows::Media::Ocr::OcrEngine;
use windows::Security::Cryptography::CryptographicBuffer;
use windows::Win32::Foundation::{
    COLORREF, GlobalFree, HANDLE, HGLOBAL, HWND, LPARAM, LRESULT, RECT, WPARAM,
};
use windows::Win32::Graphics::Dwm::{
    DWM_WINDOW_CORNER_PREFERENCE, DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS,
    DWMWA_TRANSITIONS_FORCEDISABLED, DWMWA_WINDOW_CORNER_PREFERENCE, DWMWCP_DONOTROUND, DwmFlush,
    DwmGetWindowAttribute, DwmSetWindowAttribute,
};
use windows::Win32::Graphics::Gdi::{
    BI_RGB, BITMAPINFO, BITMAPINFOHEADER, BeginPaint, BitBlt, CAPTUREBLT, CreateCompatibleDC,
    CreateDIBSection, CreateSolidBrush, DIB_RGB_COLORS, DeleteDC, DeleteObject, EndPaint,
    EnumDisplayMonitors, FillRect, FrameRect, GetDC, GetMonitorInfoW, HALFTONE, HDC, HMONITOR,
    InvalidateRect, MONITORINFO, PAINTSTRUCT, ReleaseDC, SRCCOPY, SelectObject, SetBrushOrgEx,
    SetStretchBltMode, StretchDIBits,
};
use windows::Win32::System::Com::{COINIT_MULTITHREADED, CoInitializeEx};
use windows::Win32::System::DataExchange::{
    CloseClipboard, EmptyClipboard, OpenClipboard, RegisterClipboardFormatW, SetClipboardData,
};
use windows::Win32::System::Memory::{
    GMEM_MOVEABLE, GMEM_ZEROINIT, GlobalAlloc, GlobalLock, GlobalUnlock,
};
use windows::Win32::System::Ole::{CF_DIB, CF_UNICODETEXT};
use windows::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetKeyState, ReleaseCapture, SetActiveWindow, SetFocus, VK_CONTROL, VK_ESCAPE,
};
use windows::Win32::UI::WindowsAndMessaging::{
    BringWindowToTop, CS_DBLCLKS, CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW,
    EnumWindows, GWL_EXSTYLE, GWLP_USERDATA, GetClassNameW, GetForegroundWindow, GetMessageW,
    GetSystemMetrics, GetWindowLongPtrW, GetWindowRect, GetWindowTextW, GetWindowThreadProcessId,
    HTCAPTION, HWND_TOPMOST, IDC_SIZEALL, IsIconic, IsWindowVisible, LWA_ALPHA, LWA_COLORKEY,
    LoadCursorW, MSG, PostMessageW, PostQuitMessage, RegisterClassW, SM_CXVIRTUALSCREEN,
    SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN, SW_HIDE, SW_SHOW, SW_SHOWNOACTIVATE,
    SWP_NOACTIVATE, SWP_NOZORDER, SWP_SHOWWINDOW, SendMessageW, SetForegroundWindow,
    SetLayeredWindowAttributes, SetWindowDisplayAffinity, SetWindowLongPtrW, SetWindowPos,
    ShowWindow, TranslateMessage, WDA_EXCLUDEFROMCAPTURE, WDA_NONE, WM_CLOSE, WM_KEYDOWN,
    WM_LBUTTONDBLCLK, WM_LBUTTONDOWN, WM_MOUSEWHEEL, WM_NCDESTROY, WM_NCLBUTTONDBLCLK,
    WM_NCLBUTTONDOWN, WM_PAINT, WM_RBUTTONUP, WNDCLASSW, WS_EX_LAYERED, WS_EX_NOACTIVATE,
    WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT, WS_POPUP, WS_VISIBLE,
};
use windows::core::{BOOL, w};

use super::bmp::rgba_to_cf_dib;
use super::types::{
    CaptureMonitorRect, CaptureWindowRect, RawScreenCapture, clip_rect_to_virtual_screen,
};

/// Excludes Dynamic Island from Windows screen capture (`WDA_EXCLUDEFROMCAPTURE`), hides it
/// synchronously, and flushes DWM twice so `BitBlt` never captures a ghost frame of the Island.
/// Must be called on the UI/main thread.
pub fn hide_window_for_capture(window: &WebviewWindow) {
    if let Ok(raw_hwnd) = window.hwnd() {
        let hwnd = HWND(raw_hwnd.0);
        // SAFETY: `hwnd` is a valid top-level Tauri window handle owned by this process.
        unsafe {
            let _ = SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE);
            let _ = ShowWindow(hwnd, SW_HIDE);
            let _ = DwmFlush();
            let _ = DwmFlush();
        }
    }
    let _ = window.hide();
}

/// Restores normal display affinity (`WDA_NONE`) on Dynamic Island after capture finishes.
pub fn restore_window_after_capture(window: &WebviewWindow) {
    if let Ok(raw_hwnd) = window.hwnd() {
        let hwnd = HWND(raw_hwnd.0);
        // SAFETY: `hwnd` is a valid top-level Tauri window handle owned by this process.
        unsafe {
            let _ = SetWindowDisplayAffinity(hwnd, WDA_NONE);
        }
    }
}

/// Captures the entire Windows Virtual Screen (all connected monitors) into a top-down 32-bit BGRA
/// framebuffer in ~15–30ms via Win32 GDI `BitBlt(SRCCOPY | CAPTUREBLT)`.
pub fn capture_virtual_screen() -> Result<RawScreenCapture, String> {
    // SAFETY: Read-only Win32 system metric queries and properly scoped GDI handles.
    unsafe {
        let virtual_x = GetSystemMetrics(SM_XVIRTUALSCREEN);
        let virtual_y = GetSystemMetrics(SM_YVIRTUALSCREEN);
        let width_i32 = GetSystemMetrics(SM_CXVIRTUALSCREEN);
        let height_i32 = GetSystemMetrics(SM_CYVIRTUALSCREEN);

        if width_i32 <= 0 || height_i32 <= 0 {
            return Err("Windows reported empty virtual screen dimensions".to_string());
        }

        let width = width_i32 as u32;
        let height = height_i32 as u32;

        let screen_dc = GetDC(None);
        if screen_dc.0.is_null() {
            return Err("GetDC(NULL) failed while capturing screen".to_string());
        }

        let mem_dc = CreateCompatibleDC(Some(screen_dc));
        if mem_dc.0.is_null() {
            let _ = ReleaseDC(None, screen_dc);
            return Err("CreateCompatibleDC failed while capturing screen".to_string());
        }

        let bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: u32::try_from(size_of::<BITMAPINFOHEADER>()).unwrap_or(40),
                biWidth: width_i32,
                biHeight: -height_i32, // Top-down DIB
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };

        let mut bits_ptr: *mut core::ffi::c_void = core::ptr::null_mut();
        let bitmap =
            match CreateDIBSection(Some(mem_dc), &bmi, DIB_RGB_COLORS, &mut bits_ptr, None, 0) {
                Ok(hbmp) => hbmp,
                Err(err) => {
                    let _ = DeleteDC(mem_dc);
                    let _ = ReleaseDC(None, screen_dc);
                    return Err(format!("CreateDIBSection failed: {err}"));
                }
            };

        let prev_obj = SelectObject(mem_dc, bitmap.into());
        let blit_res = BitBlt(
            mem_dc,
            0,
            0,
            width_i32,
            height_i32,
            Some(screen_dc),
            virtual_x,
            virtual_y,
            SRCCOPY | CAPTUREBLT,
        );

        let pixel_len = (width as usize) * (height as usize) * 4;
        let mut bgra = vec![0u8; pixel_len];
        if blit_res.is_ok() && !bits_ptr.is_null() {
            core::ptr::copy_nonoverlapping(bits_ptr.cast::<u8>(), bgra.as_mut_ptr(), pixel_len);
        }

        let _ = SelectObject(mem_dc, prev_obj);
        let _ = DeleteObject(bitmap.into());
        let _ = DeleteDC(mem_dc);
        let _ = ReleaseDC(None, screen_dc);

        blit_res.map_err(|err| format!("BitBlt virtual screen capture failed: {err}"))?;

        Ok(RawScreenCapture {
            width,
            height,
            virtual_x,
            virtual_y,
            bgra,
        })
    }
}

fn alloc_clipboard_hglobal(bytes: &[u8]) -> Result<HGLOBAL, String> {
    // SAFETY: Allocates movable zero-initialized global memory for `SetClipboardData`.
    let hglobal = unsafe { GlobalAlloc(GMEM_MOVEABLE | GMEM_ZEROINIT, bytes.len()) }
        .map_err(|err| format!("GlobalAlloc failed: {err}"))?;
    let ptr = unsafe { GlobalLock(hglobal) };
    if ptr.is_null() {
        unsafe {
            let _ = GlobalFree(Some(hglobal));
        }
        return Err("GlobalLock returned null".to_string());
    }
    unsafe {
        core::ptr::copy_nonoverlapping(bytes.as_ptr(), ptr.cast::<u8>(), bytes.len());
        let _ = GlobalUnlock(hglobal);
    }
    Ok(hglobal)
}

/// Writes both standard `CF_DIB` and registered `"PNG"` formats to the Windows Clipboard so
/// pasted screenshots work cleanly in Zalo, Discord, Word, Chrome, Figma, and Explorer apps.
pub fn write_image_to_clipboard(
    width: u32,
    height: u32,
    rgba: &[u8],
    png_bytes: &[u8],
) -> Result<(), String> {
    let dib_bytes = rgba_to_cf_dib(width, height, rgba)?;
    let dib_hglobal = alloc_clipboard_hglobal(&dib_bytes)?;
    let png_hglobal = if !png_bytes.is_empty() {
        Some(alloc_clipboard_hglobal(png_bytes)?)
    } else {
        None
    };

    // SAFETY: Standard Win32 Clipboard ownership transfer protocol. On successful
    // `SetClipboardData`, Windows owns the HGLOBAL; on failure we free it ourselves.
    unsafe {
        if let Err(err) = OpenClipboard(None) {
            let _ = GlobalFree(Some(dib_hglobal));
            if let Some(h) = png_hglobal {
                let _ = GlobalFree(Some(h));
            }
            return Err(format!("OpenClipboard failed: {err}"));
        }

        if let Err(err) = EmptyClipboard() {
            let _ = CloseClipboard();
            let _ = GlobalFree(Some(dib_hglobal));
            if let Some(h) = png_hglobal {
                let _ = GlobalFree(Some(h));
            }
            return Err(format!("EmptyClipboard failed: {err}"));
        }

        if let Err(err) = SetClipboardData(u32::from(CF_DIB.0), Some(HANDLE(dib_hglobal.0))) {
            let _ = CloseClipboard();
            let _ = GlobalFree(Some(dib_hglobal));
            if let Some(h) = png_hglobal {
                let _ = GlobalFree(Some(h));
            }
            return Err(format!("SetClipboardData(CF_DIB) failed: {err}"));
        }

        if let Some(h_png) = png_hglobal {
            let png_fmt = RegisterClipboardFormatW(w!("PNG"));
            if png_fmt != 0 {
                if SetClipboardData(png_fmt, Some(HANDLE(h_png.0))).is_err() {
                    let _ = GlobalFree(Some(h_png));
                }
            } else {
                let _ = GlobalFree(Some(h_png));
            }
        }

        let _ = CloseClipboard();
    }

    Ok(())
}

/// Sets the borderless `screenshot` overlay bounds across the full Virtual Screen while keeping
/// it hidden so WebView2 can decode and paint the frozen frame before any pixel appears on screen.
/// Also disables Windows 11 DWM open/close zoom+fade animations and rounded corners so entering
/// and exiting Capture Mode snaps instantaneously in a single frame.
pub fn prepare_capture_overlay_bounds(
    window: &WebviewWindow,
    virtual_x: i32,
    virtual_y: i32,
    width: u32,
    height: u32,
) {
    if let Ok(raw_hwnd) = window.hwnd() {
        let hwnd = HWND(raw_hwnd.0);
        let disable_transitions: u32 = 1;
        let corner_pref = DWMWCP_DONOTROUND;
        // SAFETY: `hwnd` is a valid top-level WebviewWindow handle owned by Tauri.
        unsafe {
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_TRANSITIONS_FORCEDISABLED,
                std::ptr::from_ref(&disable_transitions).cast(),
                size_of::<u32>() as u32,
            );
            let _ = DwmSetWindowAttribute(
                hwnd,
                DWMWA_WINDOW_CORNER_PREFERENCE,
                std::ptr::from_ref(&corner_pref).cast(),
                size_of::<DWM_WINDOW_CORNER_PREFERENCE>() as u32,
            );
            let _ = SetWindowPos(
                hwnd,
                None,
                virtual_x,
                virtual_y,
                width as i32,
                height as i32,
                SWP_NOACTIVATE | SWP_NOZORDER,
            );
        }
    }
}

/// Reveals the already-painted `screenshot` overlay window across the full Virtual Screen
/// with zero black-screen flash, bypassing Windows' background foreground lock via
/// `AttachThreadInput` so the very first click/drag or shortcut (`Esc`, `I`, `Q`) registers
/// immediately without a wasted activation click. Must be called on the UI/main thread.
pub fn reveal_capture_overlay_window(
    window: &WebviewWindow,
    virtual_x: i32,
    virtual_y: i32,
    width: u32,
    height: u32,
) {
    if let Ok(raw_hwnd) = window.hwnd() {
        let hwnd = HWND(raw_hwnd.0);
        // SAFETY: `hwnd` is a valid top-level WebviewWindow handle owned by Tauri on the UI thread.
        unsafe {
            let fg_hwnd = GetForegroundWindow();
            let current_tid = GetCurrentThreadId();
            let fg_tid = if !fg_hwnd.0.is_null() {
                GetWindowThreadProcessId(fg_hwnd, None)
            } else {
                0
            };
            let attached = fg_tid != 0
                && fg_tid != current_tid
                && AttachThreadInput(fg_tid, current_tid, true).as_bool();

            let _ = SetWindowPos(
                hwnd,
                Some(HWND_TOPMOST),
                virtual_x,
                virtual_y,
                width as i32,
                height as i32,
                SWP_SHOWWINDOW,
            );
            let _ = ShowWindow(hwnd, SW_SHOW);
            let _ = BringWindowToTop(hwnd);
            let _ = SetForegroundWindow(hwnd);
            let _ = SetActiveWindow(hwnd);
            let _ = SetFocus(Some(hwnd));

            if attached {
                let _ = AttachThreadInput(fg_tid, current_tid, false);
            }
        }
    }
    let _ = window.set_focus();
}

/// Writes UTF-8 text to the Windows Clipboard as `CF_UNICODETEXT`.
pub fn write_text_to_clipboard(text: &str) -> Result<(), String> {
    let mut wide: Vec<u16> = text.encode_utf16().collect();
    wide.push(0);
    let byte_len = wide.len() * size_of::<u16>();

    // SAFETY: Standard Win32 clipboard allocation and ownership transfer.
    unsafe {
        let hglobal = GlobalAlloc(GMEM_MOVEABLE | GMEM_ZEROINIT, byte_len)
            .map_err(|err| format!("GlobalAlloc(CF_UNICODETEXT) failed: {err}"))?;
        let ptr = GlobalLock(hglobal);
        if ptr.is_null() {
            let _ = GlobalFree(Some(hglobal));
            return Err("GlobalLock returned null".to_string());
        }
        core::ptr::copy_nonoverlapping(wide.as_ptr(), ptr.cast::<u16>(), wide.len());
        let _ = GlobalUnlock(hglobal);

        if let Err(err) = OpenClipboard(None) {
            let _ = GlobalFree(Some(hglobal));
            return Err(format!("OpenClipboard failed: {err}"));
        }
        if let Err(err) = EmptyClipboard() {
            let _ = CloseClipboard();
            let _ = GlobalFree(Some(hglobal));
            return Err(format!("EmptyClipboard failed: {err}"));
        }
        if let Err(err) = SetClipboardData(u32::from(CF_UNICODETEXT.0), Some(HANDLE(hglobal.0))) {
            let _ = CloseClipboard();
            let _ = GlobalFree(Some(hglobal));
            return Err(format!("SetClipboardData(CF_UNICODETEXT) failed: {err}"));
        }
        let _ = CloseClipboard();
    }
    Ok(())
}

/// Runs offline Windows 10/11 OCR (`Windows.Media.Ocr.OcrEngine`) on a preprocessed RGBA8
/// bitmap (auto dark-mode inversion, contrast stretch, 2× small-text upscale, and border padding).
pub fn extract_text_from_rgba(width: u32, height: u32, rgba: &[u8]) -> Result<String, String> {
    let (out_w, out_h, bgra) = super::ocr::preprocess_rgba_for_ocr(width, height, rgba)?;
    if let Ok(max_dim) = OcrEngine::MaxImageDimension()
        && (out_w > max_dim || out_h > max_dim)
    {
        return Err(format!(
            "Selection ({width}×{height}) exceeds Windows OCR limit ({max_dim}px). Select a smaller text region."
        ));
    }

    // SAFETY: Initialize WinRT COM apartment on this worker thread (idempotent).
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    }

    let buffer = CryptographicBuffer::CreateFromByteArray(&bgra)
        .map_err(|err| format!("Failed creating WinRT OCR buffer: {err}"))?;
    let bitmap = SoftwareBitmap::CreateCopyFromBuffer(
        &buffer,
        BitmapPixelFormat::Bgra8,
        out_w as i32,
        out_h as i32,
    )
    .map_err(|err| format!("Failed creating WinRT SoftwareBitmap: {err}"))?;

    let engine = OcrEngine::TryCreateFromUserProfileLanguages()
        .or_else(|_| {
            let langs = OcrEngine::AvailableRecognizerLanguages()?;
            let first = langs.GetAt(0)?;
            OcrEngine::TryCreateFromLanguage(&first)
        })
        .map_err(|err| {
            format!(
                "Windows OCR engine unavailable (check installed Windows language packs): {err}"
            )
        })?;

    let result = engine
        .RecognizeAsync(&bitmap)
        .map_err(|err| format!("Windows OCR recognition failed to start: {err}"))?
        .join()
        .map_err(|err| format!("Windows OCR recognition failed: {err}"))?;

    let lines = result
        .Lines()
        .map_err(|err| format!("Failed reading OCR lines: {err}"))?;
    let mut collected = Vec::new();
    let count = lines.Size().unwrap_or(0);
    for idx in 0..count {
        if let Ok(line) = lines.GetAt(idx)
            && let Ok(txt) = line.Text()
        {
            let trimmed = txt.to_string_lossy().trim().to_string();
            if !trimmed.is_empty() {
                collected.push(trimmed);
            }
        }
    }

    Ok(collected.join("\n"))
}

struct PinnedImageState {
    orig_w: u32,
    orig_h: u32,
    rgba: Vec<u8>,
    bgra: Vec<u8>,
    scale: f32,
    alpha: u8,
}

static PINNED_CLASS_ONCE: Once = Once::new();
const PINNED_BORDER_PX: i32 = 2;

unsafe extern "system" fn pinned_image_wnd_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    // SAFETY: State pointer is initialized once in `pin_rgba_to_screen` and freed on `WM_NCDESTROY`.
    unsafe {
        let state_ptr = GetWindowLongPtrW(hwnd, GWLP_USERDATA) as *mut PinnedImageState;
        match msg {
            WM_PAINT => {
                let mut ps = PAINTSTRUCT::default();
                let hdc = BeginPaint(hwnd, &mut ps);
                if !state_ptr.is_null() {
                    let st = &*state_ptr;
                    let mut rc = RECT::default();
                    let _ = GetWindowRect(hwnd, &mut rc);
                    let win_w = (rc.right - rc.left).max(1);
                    let win_h = (rc.bottom - rc.top).max(1);

                    let bmi = BITMAPINFO {
                        bmiHeader: BITMAPINFOHEADER {
                            biSize: size_of::<BITMAPINFOHEADER>() as u32,
                            biWidth: st.orig_w as i32,
                            biHeight: -(st.orig_h as i32), // Top-down DIB
                            biPlanes: 1,
                            biBitCount: 32,
                            biCompression: BI_RGB.0,
                            ..Default::default()
                        },
                        ..Default::default()
                    };

                    let _ = SetStretchBltMode(hdc, HALFTONE);
                    let _ = SetBrushOrgEx(hdc, 0, 0, None);
                    let _ = StretchDIBits(
                        hdc,
                        PINNED_BORDER_PX,
                        PINNED_BORDER_PX,
                        (win_w - PINNED_BORDER_PX * 2).max(1),
                        (win_h - PINNED_BORDER_PX * 2).max(1),
                        0,
                        0,
                        st.orig_w as i32,
                        st.orig_h as i32,
                        Some(st.bgra.as_ptr().cast()),
                        &bmi,
                        DIB_RGB_COLORS,
                        SRCCOPY,
                    );

                    // Crisp 2px Sky Blue border (`#8DB9F0` -> BGR 0x00F0B98D).
                    let border_brush = CreateSolidBrush(COLORREF(0x00F0_B98D));
                    let outer_rc = RECT {
                        left: 0,
                        top: 0,
                        right: win_w,
                        bottom: win_h,
                    };
                    let inner_rc = RECT {
                        left: 1,
                        top: 1,
                        right: (win_w - 1).max(1),
                        bottom: (win_h - 1).max(1),
                    };
                    let _ = FrameRect(hdc, &outer_rc, border_brush);
                    let _ = FrameRect(hdc, &inner_rc, border_brush);
                    let _ = DeleteObject(border_brush.into());
                }
                let _ = EndPaint(hwnd, &ps);
                LRESULT(0)
            }
            WM_LBUTTONDOWN => {
                let _ = ReleaseCapture();
                let _ = SendMessageW(
                    hwnd,
                    WM_NCLBUTTONDOWN,
                    Some(WPARAM(HTCAPTION as usize)),
                    Some(LPARAM(0)),
                );
                LRESULT(0)
            }
            WM_LBUTTONDBLCLK | WM_NCLBUTTONDBLCLK | WM_RBUTTONUP => {
                let _ = DestroyWindow(hwnd);
                LRESULT(0)
            }
            WM_KEYDOWN => {
                let vk = wparam.0 as u16;
                if vk == VK_ESCAPE.0 {
                    let _ = DestroyWindow(hwnd);
                    return LRESULT(0);
                }
                if vk == b'C' as u16 && (GetKeyState(i32::from(VK_CONTROL.0)) & (1 << 15)) != 0 {
                    if !state_ptr.is_null() {
                        let st = &*state_ptr;
                        let _ = write_image_to_clipboard(st.orig_w, st.orig_h, &st.rgba, &[]);
                    }
                    return LRESULT(0);
                }
                DefWindowProcW(hwnd, msg, wparam, lparam)
            }
            WM_MOUSEWHEEL => {
                if !state_ptr.is_null() {
                    let st = &mut *state_ptr;
                    let delta = ((wparam.0 >> 16) as u16) as i16;
                    let ctrl_down = (GetKeyState(i32::from(VK_CONTROL.0)) & (1 << 15)) != 0;
                    if ctrl_down {
                        let step: i32 = if delta > 0 { 20 } else { -20 };
                        st.alpha = (i32::from(st.alpha) + step).clamp(76, 255) as u8;
                        let _ = SetLayeredWindowAttributes(hwnd, COLORREF(0), st.alpha, LWA_ALPHA);
                    } else {
                        let factor = if delta > 0 { 1.10 } else { 0.90 };
                        st.scale = (st.scale * factor).clamp(0.25, 3.0);
                        let new_w = ((st.orig_w as f32) * st.scale).round().max(48.0) as i32
                            + PINNED_BORDER_PX * 2;
                        let new_h = ((st.orig_h as f32) * st.scale).round().max(48.0) as i32
                            + PINNED_BORDER_PX * 2;
                        let mut rc = RECT::default();
                        if GetWindowRect(hwnd, &mut rc).is_ok() {
                            let cx = (rc.left + rc.right) / 2;
                            let cy = (rc.top + rc.bottom) / 2;
                            let _ = SetWindowPos(
                                hwnd,
                                Some(HWND_TOPMOST),
                                cx - new_w / 2,
                                cy - new_h / 2,
                                new_w,
                                new_h,
                                SWP_NOACTIVATE,
                            );
                            let _ = InvalidateRect(Some(hwnd), None, false);
                        }
                    }
                }
                LRESULT(0)
            }
            WM_NCDESTROY => {
                if !state_ptr.is_null() {
                    let _ = Box::from_raw(state_ptr);
                    SetWindowLongPtrW(hwnd, GWLP_USERDATA, 0);
                }
                PostQuitMessage(0);
                LRESULT(0)
            }
            _ => DefWindowProcW(hwnd, msg, wparam, lparam),
        }
    }
}

/// Spawns a zero-WebView native Win32 always-on-top floating screenshot window (~1 MB RAM).
/// Supports drag-to-move, mouse wheel zoom (25%–300%), Ctrl+Wheel opacity, Ctrl+C copy,
/// and Double-click / Right-click / Esc to dismiss cleanly.
pub fn pin_rgba_to_screen(
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    rgba: Vec<u8>,
) -> Result<(), String> {
    let expected = (width as usize)
        .checked_mul(height as usize)
        .and_then(|px| px.checked_mul(4))
        .ok_or_else(|| "Pinned image dimensions overflow".to_string())?;
    if width == 0 || height == 0 || rgba.len() != expected {
        return Err("Invalid RGBA buffer for pinned screenshot".to_string());
    }

    let mut bgra = vec![0u8; expected];
    for (src, dst) in rgba
        .as_chunks::<4>()
        .0
        .iter()
        .zip(bgra.as_chunks_mut::<4>().0.iter_mut())
    {
        dst[0] = src[2];
        dst[1] = src[1];
        dst[2] = src[0];
        dst[3] = src[3];
    }

    std::thread::Builder::new()
        .name("kestrel-pinned-img".to_string())
        .spawn(move || {
            let class_name = w!("KestrelPinnedImageWnd");
            PINNED_CLASS_ONCE.call_once(|| unsafe {
                let wc = WNDCLASSW {
                    style: CS_DBLCLKS,
                    lpfnWndProc: Some(pinned_image_wnd_proc),
                    hCursor: LoadCursorW(None, IDC_SIZEALL).unwrap_or_default(),
                    lpszClassName: class_name,
                    ..Default::default()
                };
                let _ = RegisterClassW(&wc);
            });

            let win_w = width as i32 + PINNED_BORDER_PX * 2;
            let win_h = height as i32 + PINNED_BORDER_PX * 2;
            let state_box = Box::new(PinnedImageState {
                orig_w: width,
                orig_h: height,
                rgba,
                bgra,
                scale: 1.0,
                alpha: 255,
            });
            let state_raw = Box::into_raw(state_box);

            // SAFETY: Creates and pumps a self-owned native top-level Win32 floating window.
            unsafe {
                let Ok(hwnd) = CreateWindowExW(
                    WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_LAYERED,
                    class_name,
                    w!("Kestrel Pinned Screenshot"),
                    WS_POPUP | WS_VISIBLE,
                    x - PINNED_BORDER_PX,
                    y - PINNED_BORDER_PX,
                    win_w,
                    win_h,
                    None,
                    None,
                    None,
                    None,
                ) else {
                    let _ = Box::from_raw(state_raw);
                    return;
                };

                SetWindowLongPtrW(hwnd, GWLP_USERDATA, state_raw as isize);
                let _ = SetLayeredWindowAttributes(hwnd, COLORREF(0), 255, LWA_ALPHA);
                let _ = ShowWindow(hwnd, SW_SHOW);
                let _ = InvalidateRect(Some(hwnd), None, false);

                let mut msg = MSG::default();
                while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                    let _ = TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }
            }
        })
        .map_err(|err| format!("Failed spawning pinned screenshot window thread: {err}"))?;

    Ok(())
}

static REC_BORDER_CLASS_ONCE: Once = Once::new();
const REC_BORDER_PX: i32 = 2;
/// Pure magenta chroma key (`#FF00FF` -> BGR 0x00FF00FF) made fully transparent via `LWA_COLORKEY`.
const REC_CHROMA_KEY: COLORREF = COLORREF(0x00FF_00FF);

unsafe extern "system" fn recording_border_wnd_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    // SAFETY: Standard Win32 window procedure painting only a hollow 2px red recording frame.
    unsafe {
        match msg {
            WM_PAINT => {
                let mut ps = PAINTSTRUCT::default();
                let hdc = BeginPaint(hwnd, &mut ps);
                let mut rc = RECT::default();
                let _ = GetWindowRect(hwnd, &mut rc);
                let w = (rc.right - rc.left).max(1);
                let h = (rc.bottom - rc.top).max(1);
                let full_rc = RECT {
                    left: 0,
                    top: 0,
                    right: w,
                    bottom: h,
                };
                let key_brush = CreateSolidBrush(REC_CHROMA_KEY);
                let _ = FillRect(hdc, &full_rc, key_brush);
                let _ = DeleteObject(key_brush.into());

                // Crisp 2px coral-red border (`#EF4444` -> BGR 0x004444EF).
                let red_brush = CreateSolidBrush(COLORREF(0x0044_44EF));
                let inner_rc = RECT {
                    left: 1,
                    top: 1,
                    right: (w - 1).max(1),
                    bottom: (h - 1).max(1),
                };
                let _ = FrameRect(hdc, &full_rc, red_brush);
                let _ = FrameRect(hdc, &inner_rc, red_brush);
                let _ = DeleteObject(red_brush.into());
                let _ = EndPaint(hwnd, &ps);
                LRESULT(0)
            }
            WM_CLOSE => {
                let _ = DestroyWindow(hwnd);
                LRESULT(0)
            }
            WM_NCDESTROY => {
                PostQuitMessage(0);
                LRESULT(0)
            }
            _ => DefWindowProcW(hwnd, msg, wparam, lparam),
        }
    }
}

/// Spawns a zero-WebView, click-through red frame around the recorded screen area and excludes
/// it from capture (`WDA_EXCLUDEFROMCAPTURE`) so the border is visible to the user but NEVER
/// baked into the recorded MP4/GIF video. Returns the raw HWND handle (`0` on failure).
pub fn spawn_recording_border(x: i32, y: i32, width: u32, height: u32) -> isize {
    let (tx, rx) = std::sync::mpsc::channel::<isize>();
    let _ = std::thread::Builder::new()
        .name("kestrel-rec-border".to_string())
        .spawn(move || {
            let class_name = w!("KestrelRecordingBorderWnd");
            REC_BORDER_CLASS_ONCE.call_once(|| unsafe {
                let wc = WNDCLASSW {
                    lpfnWndProc: Some(recording_border_wnd_proc),
                    lpszClassName: class_name,
                    ..Default::default()
                };
                let _ = RegisterClassW(&wc);
            });

            let win_w = width as i32 + REC_BORDER_PX * 2;
            let win_h = height as i32 + REC_BORDER_PX * 2;
            // SAFETY: Self-owned click-through layered Win32 border window.
            unsafe {
                let Ok(hwnd) = CreateWindowExW(
                    WS_EX_TOPMOST
                        | WS_EX_TOOLWINDOW
                        | WS_EX_LAYERED
                        | WS_EX_TRANSPARENT
                        | WS_EX_NOACTIVATE,
                    class_name,
                    w!("Kestrel Recording Frame"),
                    WS_POPUP,
                    x - REC_BORDER_PX,
                    y - REC_BORDER_PX,
                    win_w,
                    win_h,
                    None,
                    None,
                    None,
                    None,
                ) else {
                    let _ = tx.send(0);
                    return;
                };

                let _ = SetLayeredWindowAttributes(hwnd, REC_CHROMA_KEY, 255, LWA_COLORKEY);
                let _ = SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE);
                let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
                let _ = InvalidateRect(Some(hwnd), None, false);
                let _ = tx.send(hwnd.0 as isize);

                let mut msg = MSG::default();
                while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                    let _ = TranslateMessage(&msg);
                    DispatchMessageW(&msg);
                }
            }
        });

    rx.recv_timeout(std::time::Duration::from_millis(400))
        .unwrap_or(0)
}

pub fn close_recording_border(raw_hwnd: isize) {
    if raw_hwnd == 0 {
        return;
    }
    let hwnd = HWND(raw_hwnd as *mut core::ffi::c_void);
    // SAFETY: Posts `WM_CLOSE` to our own recording border window thread.
    unsafe {
        let _ = PostMessageW(Some(hwnd), WM_CLOSE, WPARAM(0), LPARAM(0));
    }
}

const MAX_ENUMERATED_WINDOWS: usize = 64;
const MONITORINFOF_PRIMARY: u32 = 1;

fn is_ignored_capture_window_class(class_name: &str) -> bool {
    matches!(
        class_name,
        "Progman"
            | "WorkerW"
            | "ApplicationManager_DesktopShellWindow"
            | "EdgeUiInputTopWndClass"
            | "Shell_Dim"
            | "TaskListThumbnailWnd"
    )
}

struct WindowEnumContext<'a> {
    virtual_x: i32,
    virtual_y: i32,
    virtual_width: u32,
    virtual_height: u32,
    exclude_hwnds: &'a [isize],
    out: Vec<CaptureWindowRect>,
}

unsafe extern "system" fn collect_visible_capture_window(hwnd: HWND, lparam: LPARAM) -> BOOL {
    if lparam.0 == 0 {
        return BOOL(0);
    }
    // SAFETY: `lparam.0` points to a stack-pinned `WindowEnumContext` valid for the synchronous `EnumWindows`.
    let ctx = unsafe { &mut *(lparam.0 as *mut WindowEnumContext<'_>) };
    if ctx.out.len() >= MAX_ENUMERATED_WINDOWS {
        return BOOL(0);
    }
    if ctx.exclude_hwnds.contains(&(hwnd.0 as isize)) {
        return BOOL(1);
    }

    // SAFETY: Querying standard Win32 metadata on an enumerated top-level HWND.
    unsafe {
        if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
            return BOOL(1);
        }

        let ex_style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
        if ex_style & WS_EX_TOOLWINDOW.0 != 0 {
            return BOOL(1);
        }

        let mut cloaked: u32 = 0;
        let cloaked_ok = DwmGetWindowAttribute(
            hwnd,
            DWMWA_CLOAKED,
            std::ptr::from_mut(&mut cloaked).cast(),
            u32::try_from(size_of::<u32>()).unwrap_or(4),
        )
        .is_ok();
        if cloaked_ok && cloaked != 0 {
            return BOOL(1);
        }

        let mut class_buf = [0u16; 128];
        let class_len = GetClassNameW(hwnd, &mut class_buf);
        let class_name = if class_len > 0 {
            String::from_utf16_lossy(&class_buf[..class_len as usize])
        } else {
            String::new()
        };
        if is_ignored_capture_window_class(&class_name) {
            return BOOL(1);
        }

        let title = if class_name == "Shell_TrayWnd" {
            "Taskbar".to_string()
        } else {
            let mut title_buf = [0u16; 256];
            let title_len = GetWindowTextW(hwnd, &mut title_buf);
            let raw_title = if title_len > 0 {
                String::from_utf16_lossy(&title_buf[..title_len as usize])
            } else {
                String::new()
            };
            let trimmed = raw_title.trim();
            if trimmed.is_empty() {
                return BOOL(1);
            }
            trimmed.to_string()
        };

        let mut rect = RECT::default();
        let dwm_ok = DwmGetWindowAttribute(
            hwnd,
            DWMWA_EXTENDED_FRAME_BOUNDS,
            std::ptr::from_mut(&mut rect).cast(),
            u32::try_from(size_of::<RECT>()).unwrap_or(16),
        )
        .is_ok();
        if !dwm_ok && GetWindowRect(hwnd, &mut rect).is_err() {
            return BOOL(1);
        }

        if let Some((x, y, width, height)) = clip_rect_to_virtual_screen(
            rect.left,
            rect.top,
            rect.right,
            rect.bottom,
            ctx.virtual_x,
            ctx.virtual_y,
            ctx.virtual_width,
            ctx.virtual_height,
            32,
        ) {
            ctx.out.push(CaptureWindowRect {
                x,
                y,
                width,
                height,
                title,
            });
        }
    }

    BOOL(1)
}

/// Enumerates visible, non-minimized, non-cloaked top-level windows in front-to-back Z-order,
/// clipped to the captured virtual screen and expressed relative to `(virtual_x, virtual_y)`.
pub fn enumerate_visible_windows(
    virtual_x: i32,
    virtual_y: i32,
    virtual_width: u32,
    virtual_height: u32,
    exclude_hwnds: &[isize],
) -> Vec<CaptureWindowRect> {
    let mut ctx = WindowEnumContext {
        virtual_x,
        virtual_y,
        virtual_width,
        virtual_height,
        exclude_hwnds,
        out: Vec::new(),
    };
    let lparam = LPARAM(std::ptr::from_mut(&mut ctx) as isize);
    // SAFETY: `ctx` stays pinned on this stack frame for the entire synchronous `EnumWindows` call.
    unsafe {
        let _ = EnumWindows(Some(collect_visible_capture_window), lparam);
    }
    ctx.out
}

struct MonitorEnumContext {
    virtual_x: i32,
    virtual_y: i32,
    virtual_width: u32,
    virtual_height: u32,
    out: Vec<CaptureMonitorRect>,
}

unsafe extern "system" fn collect_capture_monitor(
    hmonitor: HMONITOR,
    _hdc: HDC,
    _rect: *mut RECT,
    lparam: LPARAM,
) -> BOOL {
    if lparam.0 == 0 {
        return BOOL(0);
    }
    // SAFETY: `lparam.0` points to a stack-pinned `MonitorEnumContext` valid for the synchronous `EnumDisplayMonitors`.
    let ctx = unsafe { &mut *(lparam.0 as *mut MonitorEnumContext) };
    let mut info = MONITORINFO {
        cbSize: u32::try_from(size_of::<MONITORINFO>()).unwrap_or(40),
        ..Default::default()
    };
    // SAFETY: `info.cbSize` is initialized and `hmonitor` is provided by `EnumDisplayMonitors`.
    if unsafe { GetMonitorInfoW(hmonitor, &mut info).as_bool() } {
        let rc = info.rcMonitor;
        if let Some((x, y, width, height)) = clip_rect_to_virtual_screen(
            rc.left,
            rc.top,
            rc.right,
            rc.bottom,
            ctx.virtual_x,
            ctx.virtual_y,
            ctx.virtual_width,
            ctx.virtual_height,
            1,
        ) {
            ctx.out.push(CaptureMonitorRect {
                x,
                y,
                width,
                height,
                is_primary: (info.dwFlags & MONITORINFOF_PRIMARY) != 0,
            });
        }
    }
    BOOL(1)
}

/// Enumerates connected monitors clipped to the captured virtual screen and expressed relative
/// to `(virtual_x, virtual_y)`.
pub fn enumerate_monitors(
    virtual_x: i32,
    virtual_y: i32,
    virtual_width: u32,
    virtual_height: u32,
) -> Vec<CaptureMonitorRect> {
    let mut ctx = MonitorEnumContext {
        virtual_x,
        virtual_y,
        virtual_width,
        virtual_height,
        out: Vec::new(),
    };
    let lparam = LPARAM(std::ptr::from_mut(&mut ctx) as isize);
    // SAFETY: `ctx` stays pinned on this stack frame for the entire synchronous `EnumDisplayMonitors` call.
    unsafe {
        let _ = EnumDisplayMonitors(None, None, Some(collect_capture_monitor), lparam);
    }
    ctx.out
}
