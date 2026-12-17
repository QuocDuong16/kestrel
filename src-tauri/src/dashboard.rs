use std::path::PathBuf;
use std::time::Duration;

use tauri::window::Color;
use tauri::{AppHandle, Emitter, Manager, Theme, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tracing::{info, warn};

use crate::cleaner::disk::DiskAnalyzerState;
use crate::download::DownloadPrefill;
use crate::platform;
use crate::settings::{SettingsStore, normalize_language, normalize_theme};
use crate::state::AppState;

pub const DASHBOARD_LABEL: &str = "dashboard";
pub const DASHBOARD_NAVIGATE_EVENT: &str = "dashboard:navigate";
pub const DASHBOARD_PREFILL_EVENT: &str = "dashboard:prefill-download";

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

    let init_script = format!(
        "window.__KESTREL_WINDOW__ = 'dashboard'; window.__KESTREL_INITIAL_TAB__ = '{normalized_tab}'; window.__KESTREL_THEME__ = '{saved_theme}'; window.__KESTREL_LANG__ = '{saved_lang}'; document.documentElement.dataset.theme = '{saved_theme}';"
    );
    let builder = WebviewWindowBuilder::new(
        app,
        DASHBOARD_LABEL,
        WebviewUrl::App(PathBuf::from("index.html")),
    )
    .title("Kestrel")
    .inner_size(1100.0, 720.0)
    .min_inner_size(860.0, 580.0)
    .decorations(false)
    .shadow(true)
    .theme(Some(native_theme))
    .background_color(bg_color)
    .initialization_script(init_script)
    .center()
    .resizable(true)
    .visible(true);
    #[cfg(target_os = "windows")]
    let builder = builder.additional_browser_args(platform::WEBVIEW2_ADDITIONAL_ARGS);

    let window = builder
        .build()
        .map_err(|err| format!("failed to build lazy dashboard window: {err}"))?;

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

    info!(tab = normalized_tab, "created lazy dashboard window");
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
    use super::normalize_dashboard_tab;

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
}
