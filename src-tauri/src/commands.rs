use serde::Serialize;
use tauri::{AppHandle, State};

use crate::download::{
    AddDownloadRequest, BridgeInfo, DownloadItem, DownloadManager, DownloadsSnapshot, FfmpegStatus,
    current_ffmpeg_status, install_ffmpeg_on_demand,
};
use crate::state::{AppState, IslandMode};
use crate::uninstaller::{
    CleanupReport, CleanupRequest, InstalledApp, LeftoverScanResult, UninstallRunResult,
};
use crate::{dashboard, island, platform, uninstaller};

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
pub fn set_island_mode(app: AppHandle, mode: String) -> Result<(), String> {
    island::set_island_mode(&app, IslandMode::from_str_mode(&mode))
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

#[tauri::command]
pub fn get_downloads_snapshot(manager: State<'_, DownloadManager>) -> DownloadsSnapshot {
    manager.snapshot()
}

#[tauri::command]
pub fn get_bridge_info(manager: State<'_, DownloadManager>) -> BridgeInfo {
    manager.bridge_info()
}

#[tauri::command]
pub fn regenerate_bridge_token(manager: State<'_, DownloadManager>) -> Result<BridgeInfo, String> {
    manager.regenerate_bridge_token()
}

#[tauri::command]
pub async fn add_download(
    manager: State<'_, DownloadManager>,
    request: AddDownloadRequest,
) -> Result<DownloadItem, String> {
    manager.add_download(request).await
}

#[tauri::command]
pub async fn pause_download(manager: State<'_, DownloadManager>, id: String) -> Result<(), String> {
    manager.pause_download(&id).await
}

#[tauri::command]
pub async fn resume_download(
    manager: State<'_, DownloadManager>,
    id: String,
) -> Result<(), String> {
    manager.resume_download(&id).await
}

#[tauri::command]
pub async fn cancel_download(
    manager: State<'_, DownloadManager>,
    id: String,
) -> Result<(), String> {
    manager.cancel_download(&id).await
}

#[tauri::command]
pub fn open_download_folder(
    manager: State<'_, DownloadManager>,
    id: Option<String>,
) -> Result<(), String> {
    manager.open_download_folder(id.as_deref())
}

#[tauri::command]
pub fn get_ffmpeg_status() -> FfmpegStatus {
    current_ffmpeg_status()
}

#[tauri::command]
pub async fn install_ffmpeg(app: AppHandle) -> Result<FfmpegStatus, String> {
    install_ffmpeg_on_demand(app).await
}

#[tauri::command]
pub async fn list_installed_apps() -> Result<Vec<InstalledApp>, String> {
    tokio::task::spawn_blocking(uninstaller::list_installed_apps)
        .await
        .map_err(|err| format!("installed app scan task failed: {err}"))?
}

#[tauri::command]
pub async fn run_native_uninstaller(app: InstalledApp) -> Result<UninstallRunResult, String> {
    tokio::task::spawn_blocking(move || uninstaller::run_native_uninstaller(&app))
        .await
        .map_err(|err| format!("native uninstaller task failed: {err}"))?
}

#[tauri::command]
pub async fn scan_app_leftovers(app: InstalledApp) -> Result<LeftoverScanResult, String> {
    tokio::task::spawn_blocking(move || uninstaller::scan_leftovers(&app))
        .await
        .map_err(|err| format!("leftover scan task failed: {err}"))?
}

#[tauri::command]
pub async fn execute_leftover_cleanup(request: CleanupRequest) -> Result<CleanupReport, String> {
    tokio::task::spawn_blocking(move || uninstaller::execute_cleanup(request))
        .await
        .map_err(|err| format!("leftover cleanup task failed: {err}"))?
}
