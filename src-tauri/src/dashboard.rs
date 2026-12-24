use std::path::PathBuf;
use std::time::Duration;

use tauri::window::Color;
use tauri::{
    AppHandle, Emitter, Manager, Monitor, PhysicalPosition, Theme, WebviewUrl,
    WebviewWindowBuilder, WindowEvent,
};
use tracing::{info, warn};

use crate::cleaner::disk::DiskAnalyzerState;
use crate::download::DownloadPrefill;
use crate::platform;
use crate::settings::{SettingsStore, normalize_language, normalize_theme};
use crate::state::AppState;

pub const DASHBOARD_LABEL: &str = "dashboard";
pub const DASHBOARD_NAVIGATE_EVENT: &str = "dashboard:navigate";
pub const DASHBOARD_PREFILL_EVENT: &str = "dashboard:prefill-download";

const DEFAULT_DASHBOARD_WIDTH: f64 = 980.0;
const DEFAULT_DASHBOARD_HEIGHT: f64 = 640.0;
const DEFAULT_DASHBOARD_MIN_WIDTH: f64 = 720.0;
const DEFAULT_DASHBOARD_MIN_HEIGHT: f64 = 460.0;
const WORK_AREA_FILL_RATIO: f64 = 0.86;
const WORK_AREA_OUTER_MARGIN: f64 = 24.0;
const WORK_AREA_MIN_MARGIN: f64 = 48.0;
const ABS_MIN_WIDTH: f64 = 480.0;
const ABS_MIN_HEIGHT: f64 = 360.0;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct DashboardWindowBounds {
    pub width: f64,
    pub height: f64,
    pub min_width: f64,
    pub min_height: f64,
}

fn sanitize_scale(scale_factor: f64) -> f64 {
    if scale_factor.is_finite() && scale_factor > 0.0 {
        scale_factor
    } else {
        1.0
    }
}

/// Computes responsive default and minimum logical Dashboard dimensions that fit comfortably
/// inside the active monitor's usable work area (excluding taskbar and accounting for DPI scaling).
pub fn compute_dashboard_window_bounds(work_w: f64, work_h: f64) -> DashboardWindowBounds {
    if !work_w.is_finite() || !work_h.is_finite() || work_w <= 0.0 || work_h <= 0.0 {
        return DashboardWindowBounds {
            width: DEFAULT_DASHBOARD_WIDTH,
            height: DEFAULT_DASHBOARD_HEIGHT,
            min_width: DEFAULT_DASHBOARD_MIN_WIDTH,
            min_height: DEFAULT_DASHBOARD_MIN_HEIGHT,
        };
    }

    let max_fit_w = (work_w - WORK_AREA_OUTER_MARGIN)
        .max(ABS_MIN_WIDTH)
        .min(work_w);
    let max_fit_h = (work_h - WORK_AREA_OUTER_MARGIN)
        .max(ABS_MIN_HEIGHT)
        .min(work_h);

    let min_width = DEFAULT_DASHBOARD_MIN_WIDTH
        .min((work_w - WORK_AREA_MIN_MARGIN).max(ABS_MIN_WIDTH))
        .min(max_fit_w)
        .round();
    let min_height = DEFAULT_DASHBOARD_MIN_HEIGHT
        .min((work_h - WORK_AREA_MIN_MARGIN).max(ABS_MIN_HEIGHT))
        .min(max_fit_h)
        .round();

    let width = (work_w * WORK_AREA_FILL_RATIO)
        .min(DEFAULT_DASHBOARD_WIDTH)
        .min(max_fit_w)
        .max(min_width)
        .round();
    let height = (work_h * WORK_AREA_FILL_RATIO)
        .min(DEFAULT_DASHBOARD_HEIGHT)
        .min(max_fit_h)
        .max(min_height)
        .round();

    DashboardWindowBounds {
        width,
        height,
        min_width,
        min_height,
    }
}

/// Computes the physical top-left coordinate that centers a window of logical size
/// `(win_w_log, win_h_log)` strictly inside the given monitor work area rectangle.
pub fn compute_centered_work_area_position(
    work_x: i32,
    work_y: i32,
    work_w_phys: u32,
    work_h_phys: u32,
    win_w_log: f64,
    win_h_log: f64,
    scale_factor: f64,
) -> (i32, i32) {
    let scale = sanitize_scale(scale_factor);
    let win_w_phys = (win_w_log * scale).round() as i32;
    let win_h_phys = (win_h_log * scale).round() as i32;
    let area_w = i32::try_from(work_w_phys).unwrap_or(i32::MAX);
    let area_h = i32::try_from(work_h_phys).unwrap_or(i32::MAX);

    let x = work_x.saturating_add(area_w.saturating_sub(win_w_phys).max(0) / 2);
    let y = work_y.saturating_add(area_h.saturating_sub(win_h_phys).max(0) / 2);
    (x, y)
}

fn active_monitor_for_dashboard(app: &AppHandle) -> Option<Monitor> {
    if let Some((cx, cy)) = platform::cursor_position()
        && let Ok(monitors) = app.available_monitors()
    {
        for mon in monitors {
            let p = mon.position();
            let s = mon.size();
            let right =
                p.x.saturating_add(i32::try_from(s.width).unwrap_or(i32::MAX));
            let bottom =
                p.y.saturating_add(i32::try_from(s.height).unwrap_or(i32::MAX));
            if cx >= p.x && cx < right && cy >= p.y && cy < bottom {
                return Some(mon);
            }
        }
    }
    app.primary_monitor().ok().flatten()
}

/// Normalizes a requested Dashboard tab identifier into a supported route value.
pub fn normalize_dashboard_tab(tab: Option<&str>) -> &'static str {
    match tab {
        Some("uninstaller") => "uninstaller",
        Some("cleaner") => "cleaner",
        Some("cleaner:processes") => "cleaner:processes",
        Some("settings") => "settings",
        _ => "downloads",
    }
}

/// Lazily creates the Dashboard WebView when requested, or focuses and navigates the existing one.
/// Closing the Dashboard destroys the WebviewWindow completely to reclaim WebView2 RAM.
pub fn open_dashboard(app: &AppHandle, tab: Option<&str>) -> Result<(), String> {
    let normalized_tab = normalize_dashboard_tab(tab);

    if let Some(existing) = app.get_webview_window(DASHBOARD_LABEL) {
        platform::bring_window_to_front(&existing);
        let _ = existing.emit(DASHBOARD_NAVIGATE_EVENT, normalized_tab);
        info!(tab = normalized_tab, "focused existing dashboard window");
        return Ok(());
    }

    let current_settings = app.state::<SettingsStore>().get();
    let saved_theme = normalize_theme(&current_settings.theme);
    let saved_lang = normalize_language(&current_settings.language);
    let is_dark = saved_theme == "dark";
    let (native_theme, bg_color) = if is_dark {
        (Theme::Dark, Color(18, 19, 30, 255))
    } else {
        (Theme::Light, Color(233, 232, 248, 255))
    };

    let monitor_opt = active_monitor_for_dashboard(app);
    let (bounds, centered_pos) = if let Some(ref monitor) = monitor_opt {
        let scale = sanitize_scale(monitor.scale_factor());
        let area = monitor.work_area();
        let work_w_log = f64::from(area.size.width) / scale;
        let work_h_log = f64::from(area.size.height) / scale;
        let bounds = compute_dashboard_window_bounds(work_w_log, work_h_log);
        let pos = compute_centered_work_area_position(
            area.position.x,
            area.position.y,
            area.size.width,
            area.size.height,
            bounds.width,
            bounds.height,
            scale,
        );
        (bounds, Some(pos))
    } else {
        (compute_dashboard_window_bounds(0.0, 0.0), None)
    };

    let init_script = format!(
        "window.__KESTREL_WINDOW__ = 'dashboard'; window.__KESTREL_INITIAL_TAB__ = '{normalized_tab}'; window.__KESTREL_THEME__ = '{saved_theme}'; window.__KESTREL_LANG__ = '{saved_lang}'; document.documentElement.dataset.theme = '{saved_theme}';"
    );
    let mut builder = WebviewWindowBuilder::new(
        app,
        DASHBOARD_LABEL,
        WebviewUrl::App(PathBuf::from("index.html")),
    )
    .title("Kestrel")
    .inner_size(bounds.width, bounds.height)
    .min_inner_size(bounds.min_width, bounds.min_height)
    .decorations(false)
    .shadow(true)
    .theme(Some(native_theme))
    .background_color(bg_color)
    .initialization_script(init_script)
    .resizable(true)
    .visible(true);
    if centered_pos.is_none() {
        builder = builder.center();
    }
    #[cfg(target_os = "windows")]
    let builder = builder.additional_browser_args(platform::WEBVIEW2_ADDITIONAL_ARGS);

    let window = builder
        .build()
        .map_err(|err| format!("failed to build lazy dashboard window: {err}"))?;

    if let Some((x, y)) = centered_pos {
        let _ = window.set_position(PhysicalPosition::new(x, y));
    }

    // Suppress Win32 SC_KEYMENU modal loops on the frameless Dashboard HWND so global Alt+*
    // hotkeys (Alt+S, Alt+K) pressed while Dashboard is focused never freeze Kestrel's UI thread.
    let win_for_subclass = window.clone();
    let _ = app.run_on_main_thread(move || {
        platform::suppress_sys_keymenu(&win_for_subclass);
    });

    // Do not call `prevent_close()` on CloseRequested: letting the window destroy itself
    // completely tears down the WebView2 process and returns its RAM to the OS.
    let app_for_destroy = app.clone();
    window.on_window_event(move |event| {
        if matches!(event, WindowEvent::Destroyed) {
            info!(
                "dashboard window destroyed; releasing disk scan cache and scheduling WebView2 trim"
            );
            app_for_destroy.state::<DiskAnalyzerState>().clear_cache();
            platform::schedule_memory_trim(Duration::from_millis(1500), true);
        }
    });

    platform::bring_window_to_front(&window);

    info!(
        tab = normalized_tab,
        width = bounds.width,
        height = bounds.height,
        "created lazy dashboard window"
    );
    Ok(())
}

/// Opens (or focuses) the Dashboard on the Downloads tab and delivers a pre-filled media download
/// payload so the user can review quality options and confirm with one click.
pub fn open_dashboard_with_prefill(
    app: &AppHandle,
    prefill: DownloadPrefill,
) -> Result<(), String> {
    if let Some(existing) = app.get_webview_window(DASHBOARD_LABEL) {
        platform::bring_window_to_front(&existing);
        let _ = existing.emit(DASHBOARD_NAVIGATE_EVENT, "downloads");
        let _ = existing.emit(DASHBOARD_PREFILL_EVENT, &prefill);
        info!("focused existing dashboard window with media download prefill");
        return Ok(());
    }

    app.state::<AppState>()
        .set_pending_download_prefill(Some(prefill));
    open_dashboard(app, Some("downloads"))
}

/// Spawns `open_dashboard` off the main UI thread so Win32 tray / single-instance callbacks
/// never deadlock WebView2's `CreateCoreWebView2Controller` on Windows.
pub fn open_dashboard_async(app: AppHandle, tab: Option<&'static str>) {
    tauri::async_runtime::spawn_blocking(move || {
        if let Err(err) = open_dashboard(&app, tab) {
            warn!(error = %err, ?tab, "failed to open lazy dashboard window");
        }
    });
}

/// Returns whether the lazy Dashboard window is currently instantiated.
pub fn is_dashboard_open(app: &AppHandle) -> bool {
    app.get_webview_window(DASHBOARD_LABEL).is_some()
}

#[cfg(test)]
mod tests {
    use super::{
        compute_centered_work_area_position, compute_dashboard_window_bounds,
        normalize_dashboard_tab,
    };

    #[test]
    fn normalizes_known_and_unknown_dashboard_tabs() {
        assert_eq!(normalize_dashboard_tab(Some("downloads")), "downloads");
        assert_eq!(normalize_dashboard_tab(Some("uninstaller")), "uninstaller");
        assert_eq!(normalize_dashboard_tab(Some("cleaner")), "cleaner");
        assert_eq!(
            normalize_dashboard_tab(Some("cleaner:processes")),
            "cleaner:processes"
        );
        assert_eq!(normalize_dashboard_tab(Some("settings")), "settings");
        assert_eq!(normalize_dashboard_tab(Some("unknown")), "downloads");
        assert_eq!(normalize_dashboard_tab(None), "downloads");
    }

    #[test]
    fn computes_responsive_dashboard_bounds_for_common_screens_and_dpi() {
        // Large 1440p monitor at 100%
        let qhd = compute_dashboard_window_bounds(2560.0, 1400.0);
        assert_eq!((qhd.width, qhd.height), (980.0, 640.0));
        assert_eq!((qhd.min_width, qhd.min_height), (720.0, 460.0));

        // 1920x1080 at 150% DPI -> logical work area 1280x672
        let fhd_150 = compute_dashboard_window_bounds(1280.0, 672.0);
        assert_eq!((fhd_150.width, fhd_150.height), (980.0, 578.0));
        assert_eq!((fhd_150.min_width, fhd_150.min_height), (720.0, 460.0));

        // 1920x1080 at 175% DPI -> logical work area 1097x576
        let fhd_175 = compute_dashboard_window_bounds(1097.0, 576.0);
        assert_eq!((fhd_175.width, fhd_175.height), (943.0, 495.0));
        assert_eq!((fhd_175.min_width, fhd_175.min_height), (720.0, 460.0));

        // 1366x768 laptop at 100% -> work area 1366x728
        let laptop = compute_dashboard_window_bounds(1366.0, 728.0);
        assert_eq!((laptop.width, laptop.height), (980.0, 626.0));
        assert_eq!((laptop.min_width, laptop.min_height), (720.0, 460.0));

        // 1280x720 at 125% DPI -> logical work area 1024x536
        let hd_125 = compute_dashboard_window_bounds(1024.0, 536.0);
        assert_eq!((hd_125.width, hd_125.height), (881.0, 461.0));
        assert_eq!((hd_125.min_width, hd_125.min_height), (720.0, 460.0));

        // Ultra-small logical screen never overflows work area and keeps min <= default
        let tiny = compute_dashboard_window_bounds(800.0, 460.0);
        assert!(tiny.width <= 800.0 && tiny.height <= 460.0);
        assert!(tiny.min_width <= tiny.width && tiny.min_height <= tiny.height);
        assert_eq!((tiny.width, tiny.height), (720.0, 412.0));
        assert_eq!((tiny.min_width, tiny.min_height), (720.0, 412.0));

        // Invalid/zero work area falls back safely to defaults
        let fallback = compute_dashboard_window_bounds(0.0, f64::NAN);
        assert_eq!((fallback.width, fallback.height), (980.0, 640.0));
        assert_eq!((fallback.min_width, fallback.min_height), (720.0, 460.0));
    }

    #[test]
    fn centers_dashboard_inside_offset_work_area() {
        // Secondary monitor at x=-1920, y=40 (top taskbar), 1920x1040 @ 150% DPI
        let (x, y) = compute_centered_work_area_position(-1920, 40, 1920, 1040, 980.0, 578.0, 1.5);
        assert_eq!(x, -1920 + (1920 - 1470) / 2);
        assert_eq!(y, 40 + (1040 - 867) / 2);
    }
}
