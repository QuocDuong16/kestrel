use serde::Serialize;
use tauri::{AppHandle, State};

use crate::state::AppState;
use crate::{dashboard, island, platform};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemStatus {
    pub app_version: &'static str,
    pub platform: &'static str,
    pub island_visible: bool,
    pub fullscreen_suppressed: bool,
    pub dashboard_open: bool,
}

#[tauri::command]
pub fn open_dashboard(app: AppHandle, tab: Option<String>) -> Result<(), String> {
    dashboard::open_dashboard(&app, tab.as_deref())
}

#[tauri::command]
pub fn set_island_expanded(app: AppHandle, expanded: bool) -> Result<(), String> {
    island::set_island_expanded(&app, expanded)
}

#[tauri::command]
pub fn toggle_island_visibility(app: AppHandle) -> Result<bool, String> {
    island::toggle_island_visibility(&app)
}

#[tauri::command]
pub fn get_system_status(app: AppHandle, state: State<'_, AppState>) -> SystemStatus {
    SystemStatus {
        app_version: env!("CARGO_PKG_VERSION"),
        platform: platform::platform_name(),
        island_visible: state.is_island_visible(),
        fullscreen_suppressed: state.is_fullscreen_hidden(),
        dashboard_open: dashboard::is_dashboard_open(&app),
    }
}
