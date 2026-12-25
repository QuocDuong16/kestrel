pub mod bmp;
pub mod ocr;
pub mod qr;
pub mod recorder;
pub mod types;

#[cfg(not(target_os = "windows"))]
mod mock;
#[cfg(target_os = "windows")]
mod win;

use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use tauri::window::Color;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tracing::{info, warn};
use uuid::Uuid;

use crate::download::DownloadManager;
use crate::island::{self, ISLAND_LABEL};
use crate::platform;
use crate::settings::{SettingsStore, normalize_language, normalize_theme};
use crate::shelf::ShelfStore;
use crate::state::AppState;

pub use types::{
    ActiveCaptureFrame, CaptureActionResult, CaptureFrameMeta, CaptureNoticePayload,
    CaptureSessionState, ISLAND_CAPTURE_NOTICE_EVENT, SCREENSHOT_WINDOW_LABEL,
};

const MAX_CAPTURE_PNG_BYTES: usize = 40 * 1024 * 1024;
const MAX_CAPTURE_RGBA_BYTES: usize = 64 * 1024 * 1024;

pub fn default_capture_save_dir() -> PathBuf {
    dirs::picture_dir()
        .or_else(dirs::download_dir)
        .or_else(dirs::home_dir)
        .unwrap_or_else(|| PathBuf::from("."))
        .join("Kestrel Screenshots")
}

pub fn resolve_capture_save_dir(configured: Option<&str>) -> PathBuf {
    if let Some(raw) = configured.map(str::trim).filter(|s| !s.is_empty()) {
        return PathBuf::from(raw);
    }
    default_capture_save_dir()
}

pub fn generate_capture_filename() -> String {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    // Format YYYYMMDD_HHMMSS in UTC-friendly sortable stamp without pulling chrono.
    let days = secs / 86_400;
    let rem = secs % 86_400;
    let hour = rem / 3600;
    let minute = (rem % 3600) / 60;
    let second = rem % 60;
    let (year, month, day) = civil_from_days(days as i64);
    format!("Kestrel_{year:04}{month:02}{day:02}_{hour:02}{minute:02}{second:02}.png")
}

/// Howard Hinnant's civil-from-days algorithm (proleptic Gregorian calendar, 0 external deps).
fn civil_from_days(days_since_unix_epoch: i64) -> (i64, u32, u32) {
    let z = days_since_unix_epoch + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if m <= 2 { y + 1 } else { y };
    (year, m as u32, d as u32)
}

fn decode_base64(input: &str) -> Result<Vec<u8>, String> {
    let payload = input.split_once(',').map(|(_, rest)| rest).unwrap_or(input);
    let cleaned: Vec<u8> = payload
        .bytes()
        .filter(|b| !b.is_ascii_whitespace())
        .collect();
    if !cleaned.len().is_multiple_of(4) {
        return Err("invalid base64 payload length".to_string());
    }
    let mut out = Vec::with_capacity((cleaned.len() / 4) * 3);
    for chunk in cleaned.as_chunks::<4>().0 {
        let mut vals = [0u8; 4];
        let mut pad = 0usize;
        for (i, &b) in chunk.iter().enumerate() {
            vals[i] = match b {
                b'A'..=b'Z' => b - b'A',
                b'a'..=b'z' => b - b'a' + 26,
                b'0'..=b'9' => b - b'0' + 52,
                b'+' => 62,
                b'/' => 63,
                b'=' => {
                    pad += 1;
                    0
                }
                _ => return Err("invalid base64 character".to_string()),
            };
        }
        let n = ((vals[0] as u32) << 18)
            | ((vals[1] as u32) << 12)
            | ((vals[2] as u32) << 6)
            | (vals[3] as u32);
        out.push(((n >> 16) & 0xFF) as u8);
        if pad < 2 {
            out.push(((n >> 8) & 0xFF) as u8);
        }
        if pad < 1 {
            out.push((n & 0xFF) as u8);
        }
    }
    Ok(out)
}

fn restore_island_after_capture(app: &AppHandle, was_visible: bool) {
    let state = app.state::<AppState>();
    state.set_capture_hidden(false);

    if let Some(window) = app.get_webview_window(ISLAND_LABEL) {
        #[cfg(target_os = "windows")]
        win::restore_window_after_capture(&window);
        #[cfg(not(target_os = "windows"))]
        mock::restore_window_after_capture(&window);

        if !was_visible || state.is_user_hidden() || state.is_fullscreen_hidden() {
            return;
        }
        let _ = platform::configure_island_window(&window);
        let _ =
            island::position_island_window(&window, state.island_mode(), state.island_position());
        let _ = window.show();
        platform::ensure_island_topmost(&window);
    }
}

fn emit_island_capture_notice(app: &AppHandle, notice: CaptureNoticePayload) {
    if let Some(window) = app.get_webview_window(ISLAND_LABEL) {
        let _ = window.emit(ISLAND_CAPTURE_NOTICE_EVENT, &notice);
    }
}

fn close_screenshot_window_and_restore(app: &AppHandle) {
    let cleared = app.state::<CaptureSessionState>().take_and_clear();
    if let Some(window) = app.get_webview_window(SCREENSHOT_WINDOW_LABEL) {
        let _ = window.close();
    }
    if let Some(frame) = cleared {
        restore_island_after_capture(app, frame.island_was_visible);
    }
}

/// Captures a frozen Virtual Screen frame (~20ms) and opens the lazy full-screen `screenshot`
/// overlay WebView. Must run off the main UI thread (use `start_screen_capture_async` from tray/hotkeys).
pub fn start_screen_capture(app: &AppHandle) -> Result<CaptureFrameMeta, String> {
    if app.get_webview_window(SCREENSHOT_WINDOW_LABEL).is_some()
        && let Some(meta) = app.state::<CaptureSessionState>().current_meta()
    {
        reveal_capture_overlay(app);
        return Ok(meta);
    }

    // Break out of any active Win32 modal menu/capture loop on Dashboard/Island (e.g. if Alt+S
    // was pressed while Kestrel Dashboard had focus) BEFORE invoking run_on_main_thread / build().
    if let Some(dash_win) = app.get_webview_window(crate::dashboard::DASHBOARD_LABEL) {
        crate::platform::cancel_active_menu_loop(&dash_win);
    }

    let state = app.state::<AppState>();
    let island_was_visible = state.is_island_visible();
    // Suppress all background Island watchers (fullscreen topmost re-assert, cursor watcher,
    // mode transitions) BEFORE hiding Island so it can never reappear in or over the capture.
    state.set_capture_hidden(true);

    if let Some(island_win) = app.get_webview_window(ISLAND_LABEL) {
        let (tx, rx) = std::sync::mpsc::channel();
        let win_clone = island_win.clone();
        let _ = app.run_on_main_thread(move || {
            #[cfg(target_os = "windows")]
            win::hide_window_for_capture(&win_clone);
            #[cfg(not(target_os = "windows"))]
            mock::hide_window_for_capture(&win_clone);
            let _ = tx.send(());
        });
        let _ = rx.recv_timeout(Duration::from_millis(250));
        // Brief safety margin after DwmFlush so the compositor frame is guaranteed Island-free.
        std::thread::sleep(Duration::from_millis(50));
    }

    let raw_capture = {
        #[cfg(target_os = "windows")]
        {
            win::capture_virtual_screen()
        }
        #[cfg(not(target_os = "windows"))]
        {
            mock::capture_virtual_screen()
        }
    };

    let raw = match raw_capture {
        Ok(cap) => cap,
        Err(err) => {
            restore_island_after_capture(app, island_was_visible);
            return Err(err);
        }
    };

    let bmp_bytes = match bmp::encode_bgra_to_bmp(raw.width, raw.height, &raw.bgra) {
        Ok(bytes) => bytes,
        Err(err) => {
            restore_island_after_capture(app, island_was_visible);
            return Err(err);
        }
    };

    let frame_id = Uuid::new_v4().to_string();
    let bridge = app.state::<DownloadManager>().bridge_info();
    let frame_url = format!(
        "{}/api/v1/capture/frame?id={}&token={}",
        bridge.bridge_url, frame_id, bridge.token
    );
    let settings = app.state::<SettingsStore>().get();
    let saved_theme = normalize_theme(&settings.theme);
    let saved_lang = normalize_language(&settings.language);
    let default_save_dir = resolve_capture_save_dir(settings.capture_save_dir.as_deref())
        .display()
        .to_string();

    #[cfg(target_os = "windows")]
    let mut exclude_hwnds: Vec<isize> = Vec::new();
    #[cfg(target_os = "windows")]
    {
        if let Some(island_win) = app.get_webview_window(ISLAND_LABEL)
            && let Ok(raw_hwnd) = island_win.hwnd()
        {
            exclude_hwnds.push(raw_hwnd.0 as isize);
        }
        if let Some(shot_win) = app.get_webview_window(SCREENSHOT_WINDOW_LABEL)
            && let Ok(raw_hwnd) = shot_win.hwnd()
        {
            exclude_hwnds.push(raw_hwnd.0 as isize);
        }
    }

    let (windows, monitors) = {
        #[cfg(target_os = "windows")]
        {
            (
                win::enumerate_visible_windows(
                    raw.virtual_x,
                    raw.virtual_y,
                    raw.width,
                    raw.height,
                    &exclude_hwnds,
                ),
                win::enumerate_monitors(raw.virtual_x, raw.virtual_y, raw.width, raw.height),
            )
        }
        #[cfg(not(target_os = "windows"))]
        {
            (
                mock::enumerate_visible_windows(
                    raw.virtual_x,
                    raw.virtual_y,
                    raw.width,
                    raw.height,
                    &[],
                ),
                mock::enumerate_monitors(raw.virtual_x, raw.virtual_y, raw.width, raw.height),
            )
        }
    };

    let meta = CaptureFrameMeta {
        id: frame_id,
        width: raw.width,
        height: raw.height,
        virtual_x: raw.virtual_x,
        virtual_y: raw.virtual_y,
        frame_url,
        default_save_dir,
        windows,
        monitors,
    };

    app.state::<CaptureSessionState>()
        .store(ActiveCaptureFrame {
            meta: meta.clone(),
            bmp_bytes,
            island_was_visible,
        });

    let meta_json = serde_json::to_string(&meta).unwrap_or_else(|_| "null".to_string());
    let init_script = format!(
        "window.__KESTREL_WINDOW__ = 'screenshot'; window.__KESTREL_THEME__ = '{saved_theme}'; window.__KESTREL_LANG__ = '{saved_lang}'; window.__KESTREL_CAPTURE_META__ = {meta_json}; document.documentElement.dataset.theme = '{saved_theme}';"
    );

    let builder = WebviewWindowBuilder::new(
        app,
        SCREENSHOT_WINDOW_LABEL,
        WebviewUrl::App(PathBuf::from("index.html")),
    )
    .title("Kestrel Capture")
    .decorations(false)
    .resizable(false)
    .shadow(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .background_color(Color(12, 13, 22, 255))
    .initialization_script(init_script)
    .visible(false);
    #[cfg(target_os = "windows")]
    let builder = builder.additional_browser_args(crate::platform::WEBVIEW2_ADDITIONAL_ARGS);

    let window_result = builder.build();

    let window = match window_result {
        Ok(win) => win,
        Err(err) => {
            let cleared = app.state::<CaptureSessionState>().take_and_clear();
            if let Some(frame) = cleared {
                restore_island_after_capture(app, frame.island_was_visible);
            }
            return Err(format!("failed to create screenshot overlay window: {err}"));
        }
    };

    let app_for_destroy = app.clone();
    window.on_window_event(move |event| {
        if matches!(event, WindowEvent::Destroyed) {
            let cleared = app_for_destroy
                .state::<CaptureSessionState>()
                .take_and_clear();
            if let Some(frame) = cleared {
                restore_island_after_capture(&app_for_destroy, frame.island_was_visible);
            }
            crate::platform::schedule_memory_trim(std::time::Duration::from_millis(1500), true);
            info!("screenshot overlay destroyed; capture buffer and WebView RAM released");
        }
    });

    #[cfg(target_os = "windows")]
    win::prepare_capture_overlay_bounds(
        &window,
        raw.virtual_x,
        raw.virtual_y,
        raw.width,
        raw.height,
    );
    #[cfg(not(target_os = "windows"))]
    mock::prepare_capture_overlay_bounds(
        &window,
        raw.virtual_x,
        raw.virtual_y,
        raw.width,
        raw.height,
    );

    // Safety net: if the frontend hasn't signaled reveal within 1.2s, reveal anyway so the
    // overlay can never remain invisibly stuck.
    let app_for_fallback = app.clone();
    let expected_frame_id = meta.id.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(1200)).await;
        let still_same_frame = app_for_fallback
            .state::<CaptureSessionState>()
            .current_meta()
            .is_some_and(|m| m.id == expected_frame_id);
        if still_same_frame
            && let Some(win) = app_for_fallback.get_webview_window(SCREENSHOT_WINDOW_LABEL)
            && !win.is_visible().unwrap_or(true)
        {
            reveal_capture_overlay(&app_for_fallback);
        }
    });

    info!(
        width = raw.width,
        height = raw.height,
        virtual_x = raw.virtual_x,
        virtual_y = raw.virtual_y,
        "prepared hidden lazy Kestrel Capture overlay; waiting for painted canvas reveal"
    );

    Ok(meta)
}

/// Reveals the hidden `screenshot` overlay once React has decoded and painted the frozen frame
/// onto the HTML5 `<canvas>`, eliminating the black WebView2 startup flash completely.
/// Dispatches onto the main UI thread so Win32 `AttachThreadInput` + `SetActiveWindow` +
/// `SetFocus` execute on the thread that owns the overlay HWND.
pub fn reveal_capture_overlay(app: &AppHandle) {
    let Some(window) = app.get_webview_window(SCREENSHOT_WINDOW_LABEL) else {
        return;
    };
    let Some(meta) = app.state::<CaptureSessionState>().current_meta() else {
        return;
    };
    let _ = app.run_on_main_thread(move || {
        #[cfg(target_os = "windows")]
        win::reveal_capture_overlay_window(
            &window,
            meta.virtual_x,
            meta.virtual_y,
            meta.width,
            meta.height,
        );
        #[cfg(not(target_os = "windows"))]
        mock::reveal_capture_overlay_window(
            &window,
            meta.virtual_x,
            meta.virtual_y,
            meta.width,
            meta.height,
        );
    });
}

/// Spawns `start_screen_capture` off the main UI thread so global hotkeys and tray callbacks
/// never deadlock WebView2 creation on Windows.
pub fn start_screen_capture_async(app: AppHandle) {
    tauri::async_runtime::spawn_blocking(move || {
        if let Err(err) = start_screen_capture(&app) {
            warn!(error = %err, "failed to launch screen capture overlay");
        }
    });
}

pub fn get_active_capture_frame(app: &AppHandle) -> Option<CaptureFrameMeta> {
    app.state::<CaptureSessionState>().current_meta()
}

pub fn cancel_screen_capture(app: &AppHandle) {
    close_screenshot_window_and_restore(app);
}

pub fn copy_capture_to_clipboard(
    app: &AppHandle,
    width: u32,
    height: u32,
    rgba_base64: &str,
    png_base64: &str,
) -> Result<CaptureActionResult, String> {
    let rgba = decode_base64(rgba_base64)?;
    if rgba.is_empty() || rgba.len() > MAX_CAPTURE_RGBA_BYTES {
        return Err("captured RGBA payload is empty or exceeds safety limit".to_string());
    }
    let png_bytes = decode_base64(png_base64)?;
    if png_bytes.len() > MAX_CAPTURE_PNG_BYTES {
        return Err("captured PNG exceeds 40 MB safety limit".to_string());
    }

    #[cfg(target_os = "windows")]
    win::write_image_to_clipboard(width, height, &rgba, &png_bytes)?;
    #[cfg(not(target_os = "windows"))]
    mock::write_image_to_clipboard(width, height, &rgba, &png_bytes)?;

    close_screenshot_window_and_restore(app);

    let title = format!("Copied screenshot ({width}×{height})");
    emit_island_capture_notice(
        app,
        CaptureNoticePayload {
            action: "copy".to_string(),
            title: title.clone(),
            width,
            height,
            file_path: None,
            open_shelf: false,
            url: None,
            color_hex: None,
        },
    );

    Ok(CaptureActionResult {
        action: "copy".to_string(),
        width,
        height,
        file_path: None,
        message: title,
        payload: None,
        is_url: None,
    })
}

pub fn save_capture_png(
    app: &AppHandle,
    width: u32,
    height: u32,
    png_base64: &str,
    target_path: Option<&str>,
) -> Result<CaptureActionResult, String> {
    let png_bytes = decode_base64(png_base64)?;
    if png_bytes.is_empty() || png_bytes.len() > MAX_CAPTURE_PNG_BYTES {
        return Err("captured PNG payload is empty or exceeds 40 MB limit".to_string());
    }

    let destination = match target_path.map(str::trim).filter(|s| !s.is_empty()) {
        Some(explicit) => {
            let mut p = PathBuf::from(explicit);
            if p.extension().is_none() {
                p.set_extension("png");
            }
            p
        }
        None => {
            let settings = app.state::<SettingsStore>().get();
            let dir = resolve_capture_save_dir(settings.capture_save_dir.as_deref());
            dir.join(generate_capture_filename())
        }
    };

    if let Some(parent) = destination.parent() {
        fs::create_dir_all(parent)
            .map_err(|err| format!("failed to create screenshots folder: {err}"))?;
    }

    fs::write(&destination, &png_bytes)
        .map_err(|err| format!("failed to save screenshot file: {err}"))?;

    let saved_path_str = destination.display().to_string();
    let filename = destination
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("screenshot.png");

    close_screenshot_window_and_restore(app);

    let title = format!("Saved {filename}");
    emit_island_capture_notice(
        app,
        CaptureNoticePayload {
            action: "save".to_string(),
            title: title.clone(),
            width,
            height,
            file_path: Some(saved_path_str.clone()),
            open_shelf: false,
            url: None,
            color_hex: None,
        },
    );

    Ok(CaptureActionResult {
        action: "save".to_string(),
        width,
        height,
        file_path: Some(saved_path_str),
        message: title,
        payload: None,
        is_url: None,
    })
}

pub fn send_capture_to_shelf(
    app: &AppHandle,
    width: u32,
    height: u32,
    png_base64: &str,
) -> Result<CaptureActionResult, String> {
    let png_bytes = decode_base64(png_base64)?;
    if png_bytes.is_empty() || png_bytes.len() > MAX_CAPTURE_PNG_BYTES {
        return Err("captured PNG payload is empty or exceeds 40 MB limit".to_string());
    }

    let file_name = generate_capture_filename();
    let (item, items) = app
        .state::<ShelfStore>()
        .add_captured_png(&png_bytes, &file_name)?;
    app.state::<AppState>()
        .set_has_shelf_items(!items.is_empty());

    close_screenshot_window_and_restore(app);

    let title = format!("Added to Shelf ({width}×{height})");
    emit_island_capture_notice(
        app,
        CaptureNoticePayload {
            action: "shelf".to_string(),
            title: title.clone(),
            width,
            height,
            file_path: Some(item.path.clone()),
            open_shelf: true,
            url: None,
            color_hex: None,
        },
    );

    Ok(CaptureActionResult {
        action: "shelf".to_string(),
        width,
        height,
        file_path: Some(item.path),
        message: title,
        payload: None,
        is_url: None,
    })
}

/// Extracts text offline from the selected RGBA screenshot region via Windows OCR (`Windows.Media.Ocr`),
/// copies the recognized text directly to the clipboard, and dismisses the capture overlay.
pub async fn ocr_capture_region(
    app: &AppHandle,
    width: u32,
    height: u32,
    rgba_base64: String,
) -> Result<CaptureActionResult, String> {
    let rgba = decode_base64(&rgba_base64)?;
    if rgba.is_empty() || rgba.len() > MAX_CAPTURE_RGBA_BYTES {
        return Err("captured RGBA payload is empty or exceeds safety limit".to_string());
    }

    let use_tesseract_vi = ocr::is_vietnamese_pack_ready();
    let extracted = tokio::task::spawn_blocking(move || {
        if use_tesseract_vi {
            ocr::run_tesseract_ocr(width, height, &rgba)
        } else {
            #[cfg(target_os = "windows")]
            {
                win::extract_text_from_rgba(width, height, &rgba)
            }
            #[cfg(not(target_os = "windows"))]
            {
                mock::extract_text_from_rgba(width, height, &rgba)
            }
        }
    })
    .await
    .map_err(|err| format!("OCR worker panicked: {err}"))??;

    let trimmed = extracted.trim().to_string();
    if trimmed.is_empty() {
        close_screenshot_window_and_restore(app);
        let msg = "No readable text detected in selection".to_string();
        emit_island_capture_notice(
            app,
            CaptureNoticePayload {
                action: "ocr-empty".to_string(),
                title: msg.clone(),
                width,
                height,
                file_path: None,
                open_shelf: false,
                url: None,
                color_hex: None,
            },
        );
        return Ok(CaptureActionResult {
            action: "ocr".to_string(),
            width,
            height,
            file_path: None,
            message: msg,
            payload: None,
            is_url: None,
        });
    }

    #[cfg(target_os = "windows")]
    win::write_text_to_clipboard(&trimmed)?;
    #[cfg(not(target_os = "windows"))]
    mock::write_text_to_clipboard(&trimmed)?;

    close_screenshot_window_and_restore(app);

    let char_count = trimmed.chars().count();
    let line_count = trimmed.lines().count();
    let engine_tag = if use_tesseract_vi { "VI+EN" } else { "EN" };
    let title = format!(
        "Copied OCR ({engine_tag} · {char_count} chars · {line_count} {})",
        if line_count == 1 { "line" } else { "lines" }
    );
    emit_island_capture_notice(
        app,
        CaptureNoticePayload {
            action: "ocr".to_string(),
            title: title.clone(),
            width,
            height,
            file_path: None,
            open_shelf: false,
            url: None,
            color_hex: None,
        },
    );

    Ok(CaptureActionResult {
        action: "ocr".to_string(),
        width,
        height,
        file_path: None,
        message: title,
        payload: Some(trimmed),
        is_url: None,
    })
}

/// Pins the selected RGBA screenshot as a zero-WebView always-on-top native floating window
/// right at the selected screen coordinates (scroll to zoom, Ctrl+scroll opacity, Esc/double-click to close).
pub fn pin_capture_to_screen(
    app: &AppHandle,
    rel_x: i32,
    rel_y: i32,
    width: u32,
    height: u32,
    rgba_base64: &str,
) -> Result<CaptureActionResult, String> {
    let rgba = decode_base64(rgba_base64)?;
    if rgba.is_empty() || rgba.len() > MAX_CAPTURE_RGBA_BYTES {
        return Err("captured RGBA payload is empty or exceeds safety limit".to_string());
    }

    let (vx, vy) = app
        .state::<CaptureSessionState>()
        .current_meta()
        .map(|m| (m.virtual_x, m.virtual_y))
        .unwrap_or((0, 0));
    let screen_x = vx.saturating_add(rel_x);
    let screen_y = vy.saturating_add(rel_y);

    close_screenshot_window_and_restore(app);

    #[cfg(target_os = "windows")]
    win::pin_rgba_to_screen(screen_x, screen_y, width, height, rgba)?;
    #[cfg(not(target_os = "windows"))]
    mock::pin_rgba_to_screen(screen_x, screen_y, width, height, rgba)?;

    let title = format!("Pinned ({width}×{height}) · Scroll zoom · Esc close");
    emit_island_capture_notice(
        app,
        CaptureNoticePayload {
            action: "pin".to_string(),
            title: title.clone(),
            width,
            height,
            file_path: None,
            open_shelf: false,
            url: None,
            color_hex: None,
        },
    );

    Ok(CaptureActionResult {
        action: "pin".to_string(),
        width,
        height,
        file_path: None,
        message: title,
        payload: None,
        is_url: None,
    })
}

/// Decodes a QR code 100% offline from the selected capture region, copies the payload to the
/// clipboard, and emits an Island toast (with a clickable Open Link button for HTTP(S) URLs).
pub async fn decode_capture_qr(
    app: &AppHandle,
    width: u32,
    height: u32,
    rgba_base64: String,
) -> Result<CaptureActionResult, String> {
    let rgba = decode_base64(&rgba_base64)?;
    if rgba.is_empty() || rgba.len() > MAX_CAPTURE_RGBA_BYTES {
        return Err("captured RGBA payload is empty or exceeds safety limit".to_string());
    }

    let decoded =
        tokio::task::spawn_blocking(move || qr::decode_qr_from_rgba(width, height, &rgba))
            .await
            .map_err(|err| format!("QR decoder worker panicked: {err}"))??;

    #[cfg(target_os = "windows")]
    win::write_text_to_clipboard(&decoded.payload)?;
    #[cfg(not(target_os = "windows"))]
    mock::write_text_to_clipboard(&decoded.payload)?;

    close_screenshot_window_and_restore(app);

    let preview: String = decoded.payload.chars().take(48).collect();
    let suffix = if decoded.payload.chars().count() > 48 {
        "…"
    } else {
        ""
    };
    let title = if decoded.is_url {
        format!("QR URL copied · {preview}{suffix}")
    } else {
        format!("QR copied · {preview}{suffix}")
    };

    emit_island_capture_notice(
        app,
        CaptureNoticePayload {
            action: "qr".to_string(),
            title: title.clone(),
            width,
            height,
            file_path: None,
            open_shelf: false,
            url: decoded.is_url.then(|| decoded.payload.clone()),
            color_hex: None,
        },
    );

    Ok(CaptureActionResult {
        action: "qr".to_string(),
        width,
        height,
        file_path: None,
        message: title,
        payload: Some(decoded.payload),
        is_url: Some(decoded.is_url),
    })
}

/// Copies a sampled Eyedropper color string (`#RRGGBB` or `rgb(...)`) to clipboard and closes
/// the capture overlay with a color-swatch toast on Dynamic Island.
pub fn copy_capture_color(
    app: &AppHandle,
    text: &str,
    hex: &str,
) -> Result<CaptureActionResult, String> {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Err("Empty color string".to_string());
    }

    #[cfg(target_os = "windows")]
    win::write_text_to_clipboard(trimmed)?;
    #[cfg(not(target_os = "windows"))]
    mock::write_text_to_clipboard(trimmed)?;

    close_screenshot_window_and_restore(app);

    let title = format!("Copied color {trimmed}");
    emit_island_capture_notice(
        app,
        CaptureNoticePayload {
            action: "color".to_string(),
            title: title.clone(),
            width: 1,
            height: 1,
            file_path: None,
            open_shelf: false,
            url: None,
            color_hex: Some(hex.trim().to_string()),
        },
    );

    Ok(CaptureActionResult {
        action: "color".to_string(),
        width: 1,
        height: 1,
        file_path: None,
        message: title,
        payload: Some(trimmed.to_string()),
        is_url: Some(false),
    })
}

/// Starts a screen recording (MP4 or GIF) of the selected capture region, closes the capture
/// overlay immediately, and restores Dynamic Island so it displays the live `● REC` pill.
pub fn start_region_recording(
    app: &AppHandle,
    rel_x: i32,
    rel_y: i32,
    width: u32,
    height: u32,
    format: recorder::RecordingFormat,
) -> Result<recorder::RecordingStatus, String> {
    let (vx, vy) = app
        .state::<CaptureSessionState>()
        .current_meta()
        .map(|m| (m.virtual_x, m.virtual_y))
        .unwrap_or((0, 0));
    let screen_x = vx.saturating_add(rel_x);
    let screen_y = vy.saturating_add(rel_y);

    // Validate prerequisites first so if FFmpeg is missing, the capture overlay stays open
    // and shows an actionable error banner immediately.
    recorder::ensure_can_start_recording(app)?;

    // Close the capture overlay and let DWM clear the frozen backdrop before FFmpeg grabs Frame #1.
    close_screenshot_window_and_restore(app);
    std::thread::sleep(Duration::from_millis(120));

    recorder::start_recording(app, screen_x, screen_y, width, height, format)
}

/// Reveals a saved screenshot file in Explorer / File Manager.
pub fn open_capture_file_location(path: &str) -> Result<(), String> {
    platform::open_in_file_manager(Path::new(path))
}

#[cfg(test)]
mod tests {
    use super::types::clip_rect_to_virtual_screen;
    use super::{
        ActiveCaptureFrame, CaptureFrameMeta, CaptureSessionState, civil_from_days,
        generate_capture_filename,
    };

    #[test]
    fn formats_sortable_screenshot_filenames() {
        assert_eq!(civil_from_days(0), (1970, 1, 1));
        assert_eq!(civil_from_days(20_071), (2024, 12, 14));
        let name = generate_capture_filename();
        assert!(name.starts_with("Kestrel_"));
        assert!(name.ends_with(".png"));
    }

    #[test]
    fn stores_serves_and_clears_capture_session_buffer() {
        let store = CaptureSessionState::default();
        assert!(store.current_meta().is_none());

        let meta = CaptureFrameMeta {
            id: "cap-123".to_string(),
            width: 1280,
            height: 720,
            virtual_x: 0,
            virtual_y: 0,
            frame_url: "http://127.0.0.1:47921/api/v1/capture/frame?id=cap-123&token=t".to_string(),
            default_save_dir: "/tmp/screenshots".to_string(),
            windows: Vec::new(),
            monitors: Vec::new(),
        };
        store.store(ActiveCaptureFrame {
            meta,
            bmp_bytes: vec![b'B', b'M', 1, 2],
            island_was_visible: true,
        });

        assert_eq!(
            store.frame_bmp_if_id("cap-123"),
            Some(vec![b'B', b'M', 1, 2])
        );
        assert_eq!(store.frame_bmp_if_id("wrong-id"), None);

        let cleared = store.take_and_clear();
        assert!(cleared.is_some());
        assert!(store.current_meta().is_none());
        assert!(store.frame_bmp_if_id("cap-123").is_none());
    }

    #[test]
    fn clips_window_and_monitor_rects_to_virtual_screen() {
        // Normal rect inside primary screen.
        assert_eq!(
            clip_rect_to_virtual_screen(100, 50, 900, 650, 0, 0, 1920, 1080, 32),
            Some((100, 50, 800, 600))
        );
        // Negative virtual origin (monitor left of primary).
        assert_eq!(
            clip_rect_to_virtual_screen(-1920, 0, -920, 1080, -1920, 0, 3840, 1080, 32),
            Some((0, 0, 1000, 1080))
        );
        // Partial clip extending past desktop bounds.
        assert_eq!(
            clip_rect_to_virtual_screen(-20, 200, 400, 1200, 0, 0, 1920, 1080, 32),
            Some((0, 200, 400, 880))
        );
        // Completely off-screen rect rejected.
        assert_eq!(
            clip_rect_to_virtual_screen(2000, 100, 2600, 700, 0, 0, 1920, 1080, 32),
            None
        );
        // Too small below min_extent rejected.
        assert_eq!(
            clip_rect_to_virtual_screen(10, 10, 40, 200, 0, 0, 1920, 1080, 32),
            None
        );
    }
}
