use std::path::PathBuf;

use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use tracing::info;

pub const DASHBOARD_LABEL: &str = "dashboard";
pub const DASHBOARD_NAVIGATE_EVENT: &str = "dashboard:navigate";

/// Normalizes a requested Dashboard tab identifier into a supported route value.
pub fn normalize_dashboard_tab(tab: Option<&str>) -> &'static str {
    match tab {
        Some("uninstaller") => "uninstaller",
        _ => "downloads",
    }
}

/// Lazily creates the Dashboard WebView when requested, or focuses and navigates the existing one.
/// Closing the Dashboard destroys the WebviewWindow completely to reclaim WebView2 RAM.
pub fn open_dashboard(app: &AppHandle, tab: Option<&str>) -> Result<(), String> {
    let normalized_tab = normalize_dashboard_tab(tab);

    if let Some(existing) = app.get_webview_window(DASHBOARD_LABEL) {
        let _ = existing.unminimize();
        let _ = existing.show();
        let _ = existing.set_focus();
        let _ = existing.emit(DASHBOARD_NAVIGATE_EVENT, normalized_tab);
        info!(tab = normalized_tab, "focused existing dashboard window");
        return Ok(());
    }

    let url = PathBuf::from(format!("index.html?window=dashboard&tab={normalized_tab}"));
    let window = WebviewWindowBuilder::new(app, DASHBOARD_LABEL, WebviewUrl::App(url))
        .title("Kestrel")
        .inner_size(1040.0, 680.0)
        .min_inner_size(820.0, 560.0)
        .center()
        .resizable(true)
        .visible(true)
        .build()
        .map_err(|err| format!("failed to build lazy dashboard window: {err}"))?;

    // Do not call `prevent_close()` on CloseRequested: letting the window destroy itself
    // completely tears down the WebView2 process and returns its RAM to the OS.
    window.on_window_event(|event| {
        if matches!(event, WindowEvent::Destroyed) {
            info!("dashboard window destroyed; WebView resources released");
        }
    });

    info!(tab = normalized_tab, "created lazy dashboard window");
    Ok(())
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
        assert_eq!(normalize_dashboard_tab(Some("unknown")), "downloads");
        assert_eq!(normalize_dashboard_tab(None), "downloads");
    }
}
