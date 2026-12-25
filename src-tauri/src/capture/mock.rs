use tauri::{PhysicalPosition, PhysicalSize, Size, WebviewWindow};
use tracing::debug;

use super::types::{
    CaptureMonitorRect, CaptureWindowRect, RawScreenCapture, clip_rect_to_virtual_screen,
};

pub fn hide_window_for_capture(window: &WebviewWindow) {
    let _ = window.hide();
}

pub fn restore_window_after_capture(_window: &WebviewWindow) {}

/// Generates a stylized Twilight desktop mockup (`1280×720` BGRA) on non-Windows hosts so
/// Kestrel Capture selection, annotations, Blur/Mosaic, and export work cleanly on Linux dev/CI.
pub fn capture_virtual_screen() -> Result<RawScreenCapture, String> {
    let width = 1280u32;
    let height = 720u32;
    let mut bgra = vec![0u8; (width as usize) * (height as usize) * 4];

    for y in 0..height {
        for x in 0..width {
            let idx = ((y as usize) * (width as usize) + (x as usize)) * 4;
            let fx = x as f32 / width as f32;
            let fy = y as f32 / height as f32;

            // Deep midnight slate gradient with soft Sky Blue & Sunset Peach ambient bands.
            let mut r = (22.0 + fx * 26.0 + fy * 14.0) as u8;
            let mut g = (24.0 + fx * 24.0 + fy * 18.0) as u8;
            let mut b = (42.0 + fx * 38.0 + fy * 22.0) as u8;

            // Subtle mock app card in the center so selection & blur testing is visibly obvious.
            if (180..=1100).contains(&x) && (110..=610).contains(&y) {
                r = 34;
                g = 36;
                b = 58;
                if y <= 148 {
                    r = 44;
                    g = 48;
                    b = 76;
                } else if (220..=540).contains(&x) && (180..=340).contains(&y) {
                    // Mock Sky Blue highlight panel
                    r = 141;
                    g = 185;
                    b = 240;
                } else if (580..=1040).contains(&x) && (180..=340).contains(&y) {
                    // Mock Sunset Peach card
                    r = 245;
                    g = 182;
                    b = 158;
                }
            }

            bgra[idx] = b;
            bgra[idx + 1] = g;
            bgra[idx + 2] = r;
            bgra[idx + 3] = 255;
        }
    }

    Ok(RawScreenCapture {
        width,
        height,
        virtual_x: 0,
        virtual_y: 0,
        bgra,
    })
}

pub fn write_image_to_clipboard(
    width: u32,
    height: u32,
    _rgba: &[u8],
    png_bytes: &[u8],
) -> Result<(), String> {
    debug!(
        width,
        height,
        png_len = png_bytes.len(),
        "capture/mock: simulated clipboard image write on non-Windows host"
    );
    Ok(())
}

pub fn prepare_capture_overlay_bounds(
    window: &WebviewWindow,
    virtual_x: i32,
    virtual_y: i32,
    width: u32,
    height: u32,
) {
    let _ = window.set_size(Size::Physical(PhysicalSize::new(width, height)));
    let _ = window.set_position(PhysicalPosition::new(virtual_x, virtual_y));
}

pub fn reveal_capture_overlay_window(
    window: &WebviewWindow,
    virtual_x: i32,
    virtual_y: i32,
    width: u32,
    height: u32,
) {
    let _ = window.set_size(Size::Physical(PhysicalSize::new(width, height)));
    let _ = window.set_position(PhysicalPosition::new(virtual_x, virtual_y));
    let _ = window.show();
    let _ = window.set_focus();
}

pub fn write_text_to_clipboard(text: &str) -> Result<(), String> {
    debug!(
        chars = text.chars().count(),
        "capture/mock: simulated clipboard text write on non-Windows host"
    );
    Ok(())
}

pub fn extract_text_from_rgba(width: u32, height: u32, rgba: &[u8]) -> Result<String, String> {
    let expected = (width as usize)
        .checked_mul(height as usize)
        .and_then(|px| px.checked_mul(4))
        .ok_or_else(|| "OCR image dimensions overflow".to_string())?;
    if width == 0 || height == 0 || rgba.len() != expected {
        return Err("Invalid RGBA dimensions for OCR".to_string());
    }
    Ok(format!("Kestrel OCR preview ({width}×{height})"))
}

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
    debug!(
        x,
        y,
        width,
        height,
        "capture/mock: simulated native pinned screenshot window on non-Windows host"
    );
    Ok(())
}

pub fn enumerate_visible_windows(
    virtual_x: i32,
    virtual_y: i32,
    virtual_width: u32,
    virtual_height: u32,
    _exclude_hwnds: &[isize],
) -> Vec<CaptureWindowRect> {
    // Ordered front-to-back in Z-order matching the mock desktop artwork.
    let candidates = [
        (580, 180, 1040, 440, "Notes"),
        (180, 110, 1100, 610, "Kestrel Preview Window"),
    ];
    candidates
        .into_iter()
        .filter_map(|(left, top, right, bottom, title)| {
            clip_rect_to_virtual_screen(
                left,
                top,
                right,
                bottom,
                virtual_x,
                virtual_y,
                virtual_width,
                virtual_height,
                32,
            )
            .map(|(x, y, width, height)| CaptureWindowRect {
                x,
                y,
                width,
                height,
                title: title.to_string(),
            })
        })
        .collect()
}

pub fn enumerate_monitors(
    _virtual_x: i32,
    _virtual_y: i32,
    virtual_width: u32,
    virtual_height: u32,
) -> Vec<CaptureMonitorRect> {
    vec![CaptureMonitorRect {
        x: 0,
        y: 0,
        width: virtual_width,
        height: virtual_height,
        is_primary: true,
    }]
}
