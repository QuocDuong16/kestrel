use std::mem::size_of;

use tauri::WebviewWindow;
use windows::Win32::Foundation::{GlobalFree, HANDLE, HGLOBAL, HWND};
use windows::Win32::Graphics::Dwm::DwmFlush;
use windows::Win32::Graphics::Gdi::{
    BI_RGB, BITMAPINFO, BITMAPINFOHEADER, BitBlt, CAPTUREBLT, CreateCompatibleDC, CreateDIBSection,
    DIB_RGB_COLORS, DeleteDC, DeleteObject, GetDC, ReleaseDC, SRCCOPY, SelectObject,
};
use windows::Win32::System::DataExchange::{
    CloseClipboard, EmptyClipboard, OpenClipboard, RegisterClipboardFormatW, SetClipboardData,
};
use windows::Win32::System::Memory::{
    GMEM_MOVEABLE, GMEM_ZEROINIT, GlobalAlloc, GlobalLock, GlobalUnlock,
};
use windows::Win32::System::Ole::CF_DIB;
use windows::Win32::UI::WindowsAndMessaging::{
    BringWindowToTop, GetSystemMetrics, HWND_TOPMOST, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN,
    SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN, SW_HIDE, SW_SHOW, SWP_NOACTIVATE, SWP_NOZORDER,
    SWP_SHOWWINDOW, SetForegroundWindow, SetWindowDisplayAffinity, SetWindowPos, ShowWindow,
    WDA_EXCLUDEFROMCAPTURE, WDA_NONE,
};
use windows::core::w;

use super::bmp::rgba_to_cf_dib;
use super::types::RawScreenCapture;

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
pub fn prepare_capture_overlay_bounds(
    window: &WebviewWindow,
    virtual_x: i32,
    virtual_y: i32,
    width: u32,
    height: u32,
) {
    if let Ok(raw_hwnd) = window.hwnd() {
        let hwnd = HWND(raw_hwnd.0);
        // SAFETY: `hwnd` is a valid top-level WebviewWindow handle owned by Tauri.
        unsafe {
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
/// with zero black-screen flash, bringing it topmost with keyboard focus.
pub fn reveal_capture_overlay_window(
    window: &WebviewWindow,
    virtual_x: i32,
    virtual_y: i32,
    width: u32,
    height: u32,
) {
    if let Ok(raw_hwnd) = window.hwnd() {
        let hwnd = HWND(raw_hwnd.0);
        // SAFETY: `hwnd` is a valid top-level WebviewWindow handle owned by Tauri.
        unsafe {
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
        }
    }
    let _ = window.set_focus();
}
