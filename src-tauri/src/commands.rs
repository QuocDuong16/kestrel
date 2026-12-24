use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State, Theme};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_global_shortcut::GlobalShortcutExt;

use crate::capture::{CaptureActionResult, CaptureFrameMeta};
use crate::cleaner::{
    BoostResult, DeepCleanReport, DeepCleanScanResult, DevProjectArtifact, DriveSpaceInfo,
    EndProcessResult, LargeFileItem, RunningAppGroup,
};
use crate::download::{
    AddDownloadRequest, BridgeInfo, DownloadEngine, DownloadItem, DownloadManager, DownloadPrefill,
    DownloadTransferDetails, DownloadsSnapshot, FfmpegStatus, InterceptDownloadRequest,
    PendingIntercept, PendingUrlRefresh, RefreshDownloadUrlRequest, current_ffmpeg_status,
    install_ffmpeg_on_demand, remove_managed_ffmpeg, ytdlp,
};
use crate::health::{
    HealthCheckReport, HealthCheckState, HealthOptimizeReport, HealthOptimizeRequest,
    StartupAppItem, UsageTraceCleanReport,
};
use crate::media::{
    MediaPlaybackState, MediaSessionInfo, media_next, media_play_pause, media_previous, media_seek,
    media_seek_to_live, query_media_session,
};
use crate::settings::{
    AppSettings, IslandPosition, SettingsStore, normalize_capture_shortcut,
    normalize_download_connections, normalize_island_theme, normalize_language, normalize_theme,
};
use crate::shelf::{ConvertAction, ShelfItem, ShelfItemKind, ShelfStore};
use crate::state::{AppState, IslandMode};
use crate::telemetry::SystemGlance;
use crate::uninstaller::trace::{
    InstallMonitorState, TraceStartRequest, TraceStatusSnapshot, TracedFileEntry, TracedProgram,
    TracedRegistryEntry,
};
use crate::uninstaller::{
    BrokenShortcutItem, BrokenShortcutScanResult, CleanupReport, CleanupRequest,
    CloseProcessesResult, InstalledApp, LeftoverScanResult, MsiHealthStatus,
    PendingUninstallSession, RestorePointResult, RunningProcessInfo, ScanMode, UninstallRunResult,
};
use crate::updater::{UpdateCheckResult, UpdaterState, WhatsNewNotice};
use crate::{
    capture, cleaner, dashboard, health, island, platform, shelf, telemetry, uninstaller, updater,
};

pub const APP_THEME_CHANGED_EVENT: &str = "app:theme-changed";
pub const APP_LANGUAGE_CHANGED_EVENT: &str = "app:language-changed";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ThemeChangedPayload {
    pub theme: String,
    pub island_theme: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemStatus {
    pub app_version: &'static str,
    pub platform: &'static str,
    pub island_visible: bool,
    pub fullscreen_suppressed: bool,
    pub dashboard_open: bool,
    pub autostart_enabled: bool,
    pub auto_hide_when_idle: bool,
    pub global_shortcut: String,
    pub theme: String,
}

#[tauri::command]
pub async fn open_dashboard(app: AppHandle, tab: Option<String>) -> Result<(), String> {
    tokio::task::spawn_blocking(move || dashboard::open_dashboard(&app, tab.as_deref()))
        .await
        .map_err(|err| format!("dashboard open task failed: {err}"))?
}

#[tauri::command]
pub async fn open_media_download_options(
    app: AppHandle,
    manager: State<'_, DownloadManager>,
    media: MediaSessionInfo,
) -> Result<(), String> {
    let matched_tab = manager.find_matching_media_tab(&media.title);
    let prefill = DownloadPrefill {
        url: matched_tab.as_ref().map(|t| t.url.clone()),
        title: (!media.title.trim().is_empty()).then_some(media.title),
        artist: (!media.artist.trim().is_empty()).then_some(media.artist),
        source_app: (!media.source_app.trim().is_empty()).then_some(media.source_app),
        thumbnail_data_url: media.thumbnail_data_url,
        cookies: matched_tab.as_ref().and_then(|t| t.cookies.clone()),
        referer: matched_tab.as_ref().map(|t| t.url.clone()),
        user_agent: matched_tab.as_ref().and_then(|t| t.user_agent.clone()),
        url_source: matched_tab.map(|_| "extension".to_string()),
        engine: Some(DownloadEngine::YtDlp),
        file_size_bytes: None,
    };

    tokio::task::spawn_blocking(move || dashboard::open_dashboard_with_prefill(&app, prefill))
        .await
        .map_err(|err| format!("dashboard media prefill task failed: {err}"))?
}

#[tauri::command]
pub fn take_pending_download_prefill(state: State<'_, AppState>) -> Option<DownloadPrefill> {
    state.take_pending_download_prefill()
}

#[tauri::command]
pub async fn resolve_media_url(
    app: AppHandle,
    title: String,
    artist: Option<String>,
) -> Result<String, String> {
    let query = match artist.as_deref().map(str::trim).filter(|a| !a.is_empty()) {
        Some(artist_name) => format!("{} {}", title.trim(), artist_name),
        None => title.trim().to_string(),
    };
    ytdlp::resolve_video_url_by_query(&app, &query).await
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
pub fn set_island_ignore_cursor(app: AppHandle, ignore: bool) -> Result<(), String> {
    island::set_island_ignore_cursor(&app, ignore)
}

#[tauri::command]
pub fn set_island_toast_active(state: State<'_, AppState>, active: bool) {
    state.set_has_active_toast(active);
}

#[tauri::command]
pub fn toggle_island_visibility(app: AppHandle) -> Result<bool, String> {
    island::toggle_island_visibility(&app)
}

#[tauri::command]
pub fn get_island_position(state: State<'_, AppState>) -> IslandPosition {
    state.island_position()
}

#[tauri::command]
pub fn start_island_drag(app: AppHandle) -> Result<(), String> {
    island::start_island_drag(&app)
}

#[tauri::command]
pub fn begin_island_drag(app: AppHandle) -> Result<(), String> {
    island::begin_island_drag(&app)
}

#[tauri::command]
pub fn finish_island_drag(app: AppHandle) -> Result<IslandPosition, String> {
    island::finish_island_drag(&app)
}

#[tauri::command]
pub fn set_island_position(
    app: AppHandle,
    position: IslandPosition,
) -> Result<IslandPosition, String> {
    island::set_island_position(&app, position)
}

#[tauri::command]
pub fn reset_island_position(app: AppHandle) -> Result<IslandPosition, String> {
    island::reset_island_position(&app)
}

#[tauri::command]
pub fn get_system_status(
    app: AppHandle,
    state: State<'_, AppState>,
    settings: State<'_, SettingsStore>,
) -> SystemStatus {
    let current_settings = settings.get();
    let autostart_enabled = app.autolaunch().is_enabled().unwrap_or(false);
    SystemStatus {
        app_version: env!("CARGO_PKG_VERSION"),
        platform: platform::platform_name(),
        island_visible: state.is_island_visible(),
        fullscreen_suppressed: state.is_fullscreen_hidden(),
        dashboard_open: dashboard::is_dashboard_open(&app),
        autostart_enabled,
        auto_hide_when_idle: current_settings.auto_hide_when_idle,
        global_shortcut: current_settings.global_shortcut,
        theme: normalize_theme(&current_settings.theme).to_string(),
    }
}

#[tauri::command]
pub fn get_app_settings(settings: State<'_, SettingsStore>) -> AppSettings {
    settings.get()
}

#[tauri::command]
pub fn set_app_theme(
    app: AppHandle,
    settings: State<'_, SettingsStore>,
    theme: String,
) -> Result<AppSettings, String> {
    let normalized = normalize_theme(&theme);
    let updated = settings.update(|s| s.theme = normalized.to_string())?;
    if let Some(dashboard_window) = app.get_webview_window(dashboard::DASHBOARD_LABEL) {
        let native_theme = if normalized == "dark" {
            Theme::Dark
        } else {
            Theme::Light
        };
        let _ = dashboard_window.set_theme(Some(native_theme));
    }
    let _ = app.emit(
        APP_THEME_CHANGED_EVENT,
        ThemeChangedPayload {
            theme: updated.theme.clone(),
            island_theme: normalize_island_theme(&updated.island_theme).to_string(),
        },
    );
    Ok(updated)
}

#[tauri::command]
pub fn set_island_theme(
    app: AppHandle,
    settings: State<'_, SettingsStore>,
    island_theme: String,
) -> Result<AppSettings, String> {
    let normalized = normalize_island_theme(&island_theme);
    let updated = settings.update(|s| s.island_theme = normalized.to_string())?;
    let _ = app.emit(
        APP_THEME_CHANGED_EVENT,
        ThemeChangedPayload {
            theme: normalize_theme(&updated.theme).to_string(),
            island_theme: updated.island_theme.clone(),
        },
    );
    Ok(updated)
}

#[tauri::command]
pub fn set_auto_hide_when_idle(
    app: AppHandle,
    settings: State<'_, SettingsStore>,
    enabled: bool,
) -> Result<AppSettings, String> {
    let updated = settings.update(|s| s.auto_hide_when_idle = enabled)?;
    island::apply_auto_hide_setting(&app, enabled);
    Ok(updated)
}

#[tauri::command]
pub fn set_autostart_enabled(app: AppHandle, enabled: bool) -> Result<bool, String> {
    let manager = app.autolaunch();
    if enabled {
        manager
            .enable()
            .map_err(|err| format!("failed to enable autostart: {err}"))?;
    } else {
        manager
            .disable()
            .map_err(|err| format!("failed to disable autostart: {err}"))?;
    }
    Ok(manager.is_enabled().unwrap_or(enabled))
}

#[tauri::command]
pub fn get_downloads_snapshot(manager: State<'_, DownloadManager>) -> DownloadsSnapshot {
    manager.snapshot()
}

#[tauri::command]
pub async fn get_download_details(
    manager: State<'_, DownloadManager>,
    id: String,
) -> Result<DownloadTransferDetails, String> {
    manager.get_download_details(&id).await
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
pub fn stage_download_intercept(
    manager: State<'_, DownloadManager>,
    request: InterceptDownloadRequest,
) -> Result<PendingIntercept, String> {
    manager.stage_intercept(request)
}

#[tauri::command]
pub fn get_pending_intercepts(state: State<'_, AppState>) -> Vec<PendingIntercept> {
    state.list_pending_intercepts()
}

#[tauri::command]
pub async fn confirm_intercept_download(
    app: AppHandle,
    state: State<'_, AppState>,
    manager: State<'_, DownloadManager>,
    id: String,
    quality_preset: Option<String>,
) -> Result<DownloadItem, String> {
    let (taken, remaining) = state.take_pending_intercept(&id);
    island::emit_intercept_queue(&app, &remaining);

    let intercept = taken.ok_or_else(|| "Download prompt is no longer pending.".to_string())?;
    manager
        .add_download(AddDownloadRequest {
            url: intercept.url,
            filename: Some(intercept.filename),
            save_dir: None,
            cookies: intercept.cookies,
            user_agent: intercept.user_agent,
            referer: intercept.referer,
            force_engine: Some(intercept.engine),
            quality_preset,
        })
        .await
}

#[tauri::command]
pub async fn open_intercept_in_dashboard(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<(), String> {
    let (taken, remaining) = state.take_pending_intercept(&id);
    island::emit_intercept_queue(&app, &remaining);

    let intercept = taken.ok_or_else(|| "Download prompt is no longer pending.".to_string())?;
    let prefill = DownloadPrefill {
        url: Some(intercept.url.clone()),
        title: Some(intercept.filename),
        artist: Some(intercept.host),
        source_app: Some(intercept.source),
        thumbnail_data_url: None,
        cookies: intercept.cookies,
        referer: intercept.referer.or(Some(intercept.url)),
        user_agent: intercept.user_agent,
        url_source: Some("extension".to_string()),
        engine: Some(intercept.engine),
        file_size_bytes: intercept.file_size_bytes,
    };

    tokio::task::spawn_blocking(move || dashboard::open_dashboard_with_prefill(&app, prefill))
        .await
        .map_err(|err| format!("dashboard intercept handoff failed: {err}"))?
}

#[tauri::command]
pub fn dismiss_intercept_download(app: AppHandle, state: State<'_, AppState>, id: String) {
    let (_removed, remaining) = state.take_pending_intercept(&id);
    island::emit_intercept_queue(&app, &remaining);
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
pub async fn refresh_download_url(
    manager: State<'_, DownloadManager>,
    request: RefreshDownloadUrlRequest,
) -> Result<DownloadItem, String> {
    manager.refresh_download_url(request).await
}

#[tauri::command]
pub fn arm_download_url_refresh(
    manager: State<'_, DownloadManager>,
    id: String,
) -> Result<PendingUrlRefresh, String> {
    manager.arm_url_refresh(&id)
}

#[tauri::command]
pub fn cancel_download_url_refresh(manager: State<'_, DownloadManager>) {
    manager.cancel_url_refresh();
}

#[tauri::command]
pub fn get_pending_url_refresh(manager: State<'_, DownloadManager>) -> Option<PendingUrlRefresh> {
    manager.pending_url_refresh()
}

#[tauri::command]
pub async fn clear_completed_downloads(
    manager: State<'_, DownloadManager>,
) -> Result<usize, String> {
    manager.clear_completed().await
}

#[tauri::command]
pub fn open_download_folder(
    manager: State<'_, DownloadManager>,
    id: Option<String>,
) -> Result<(), String> {
    manager.open_download_folder(id.as_deref())
}

#[tauri::command]
pub fn open_downloaded_file(manager: State<'_, DownloadManager>, id: String) -> Result<(), String> {
    manager.open_downloaded_file(&id)
}

#[tauri::command]
pub async fn delete_downloaded_file(
    manager: State<'_, DownloadManager>,
    id: String,
) -> Result<bool, String> {
    manager.delete_downloaded_file(&id).await
}

pub fn chrome_extension_download_url(version: &str) -> String {
    let clean = version.trim().trim_start_matches('v');
    format!(
        "https://github.com/QuocDuong16/kestrel/releases/download/v{clean}/kestrel-extension-v{clean}.zip"
    )
}

#[tauri::command]
pub fn open_chrome_extension_download() -> Result<String, String> {
    let url = chrome_extension_download_url(env!("CARGO_PKG_VERSION"));
    platform::open_external_url(&url)?;
    Ok(url)
}

#[tauri::command]
pub async fn pick_download_folder(
    app: AppHandle,
    manager: State<'_, DownloadManager>,
    settings: State<'_, SettingsStore>,
) -> Result<Option<BridgeInfo>, String> {
    let current_dir = manager.default_download_dir();
    let picked = tokio::task::spawn_blocking(move || {
        app.dialog()
            .file()
            .set_title("Choose default download folder")
            .set_directory(current_dir)
            .blocking_pick_folder()
    })
    .await
    .map_err(|err| format!("folder dialog task failed: {err}"))?;

    let Some(file_path) = picked else {
        return Ok(None);
    };
    let path_buf = file_path
        .into_path()
        .map_err(|err| format!("selected path is not a filesystem directory: {err}"))?;
    let updated_dir = manager.set_default_download_dir(path_buf)?;
    let _ = settings.update(|s| s.default_download_dir = Some(updated_dir.clone()));
    Ok(Some(manager.bridge_info()))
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
pub fn remove_ffmpeg(app: AppHandle) -> Result<FfmpegStatus, String> {
    remove_managed_ffmpeg(&app)
}

#[tauri::command]
pub async fn get_media_status() -> MediaSessionInfo {
    tokio::task::spawn_blocking(query_media_session)
        .await
        .unwrap_or_default()
}

#[tauri::command]
pub async fn control_media_play_pause(app: AppHandle) -> Result<MediaSessionInfo, String> {
    let updated = tokio::task::spawn_blocking(media_play_pause)
        .await
        .map_err(|err| format!("media play/pause task failed: {err}"))??;
    crate::media::emit_media_snapshot(&app, &updated);
    Ok(updated)
}

#[tauri::command]
pub async fn control_media_seek(
    app: AppHandle,
    position_secs: u64,
) -> Result<MediaSessionInfo, String> {
    let updated = tokio::task::spawn_blocking(move || media_seek(position_secs))
        .await
        .map_err(|err| format!("media seek task failed: {err}"))??;
    crate::media::emit_media_snapshot(&app, &updated);
    Ok(updated)
}

#[tauri::command]
pub async fn control_media_seek_to_live(
    app: AppHandle,
    manager: State<'_, DownloadManager>,
) -> Result<MediaSessionInfo, String> {
    let current = tokio::task::spawn_blocking(query_media_session)
        .await
        .unwrap_or_default();

    // Tier 1: Direct browser command via Kestrel Chrome Extension WebSocket (handles YouTube,
    // Twitch, and HTML5 livestreams reliably even in background tabs where SMTC has EndTime = 0).
    let ext_result = manager.request_extension_seek_to_live(&current.title).await;
    if ext_result.is_ok() {
        tokio::time::sleep(std::time::Duration::from_millis(140)).await;
        let updated = tokio::task::spawn_blocking(query_media_session)
            .await
            .unwrap_or(current);
        crate::media::emit_media_snapshot(&app, &updated);
        return Ok(updated);
    }

    // Tier 2: Windows SMTC fallback (MaxSeekTime / EndTime) for native players or non-extension use.
    match tokio::task::spawn_blocking(media_seek_to_live)
        .await
        .map_err(|err| format!("media live seek task failed: {err}"))?
    {
        Ok(updated) => {
            crate::media::emit_media_snapshot(&app, &updated);
            Ok(updated)
        }
        Err(smtc_err) => {
            if let Err(ext_err) = ext_result
                && ext_err != "NO_EXTENSION_CLIENT"
            {
                return Err(ext_err);
            }
            Err(smtc_err)
        }
    }
}

#[tauri::command]
pub async fn control_media_next(app: AppHandle) -> Result<MediaSessionInfo, String> {
    let updated = tokio::task::spawn_blocking(media_next)
        .await
        .map_err(|err| format!("media next task failed: {err}"))??;
    crate::media::emit_media_snapshot(&app, &updated);
    Ok(updated)
}

#[tauri::command]
pub async fn control_media_previous(app: AppHandle) -> Result<MediaSessionInfo, String> {
    let updated = tokio::task::spawn_blocking(media_previous)
        .await
        .map_err(|err| format!("media previous task failed: {err}"))??;
    crate::media::emit_media_snapshot(&app, &updated);
    Ok(updated)
}

#[tauri::command]
pub async fn list_installed_apps() -> Result<Vec<InstalledApp>, String> {
    tokio::task::spawn_blocking(uninstaller::list_installed_apps)
        .await
        .map_err(|err| format!("installed app scan task failed: {err}"))?
}

#[tauri::command]
pub async fn check_running_processes(app: InstalledApp) -> Result<Vec<RunningProcessInfo>, String> {
    tokio::task::spawn_blocking(move || uninstaller::find_running_processes(&app))
        .await
        .map_err(|err| format!("process check task failed: {err}"))?
}

#[tauri::command]
pub async fn close_running_processes(pids: Vec<u32>) -> Result<CloseProcessesResult, String> {
    tokio::task::spawn_blocking(move || uninstaller::close_running_processes(&pids))
        .await
        .map_err(|err| format!("close process task failed: {err}"))?
}

#[tauri::command]
pub async fn create_pre_uninstall_restore_point(
    app_name: String,
) -> Result<RestorePointResult, String> {
    tokio::task::spawn_blocking(move || uninstaller::create_restore_point(&app_name))
        .await
        .map_err(|err| format!("restore point task failed: {err}"))?
}

#[tauri::command]
pub fn list_pending_uninstall_sessions() -> Vec<PendingUninstallSession> {
    uninstaller::sessions::list_pending_sessions()
}

#[tauri::command]
pub fn save_pending_uninstall_session(
    app: AppHandle,
    session: PendingUninstallSession,
) -> Result<Vec<PendingUninstallSession>, String> {
    let sessions = uninstaller::sessions::upsert_pending_session(session)?;
    crate::tray::sync_pending_uninstall_item(&app, sessions.first());
    Ok(sessions)
}

#[tauri::command]
pub fn clear_pending_uninstall_session(
    app: AppHandle,
    session_id: String,
) -> Result<Vec<PendingUninstallSession>, String> {
    let sessions = uninstaller::sessions::remove_pending_session(&session_id)?;
    crate::tray::sync_pending_uninstall_item(&app, sessions.first());
    Ok(sessions)
}

#[tauri::command]
pub fn open_app_install_folder(path: String) -> Result<(), String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("No install location recorded for this application.".to_string());
    }
    platform::open_in_file_manager(std::path::Path::new(trimmed))
}

#[tauri::command]
pub async fn check_msi_health(app: InstalledApp) -> Result<MsiHealthStatus, String> {
    tokio::task::spawn_blocking(move || uninstaller::check_msi_health(&app))
        .await
        .map_err(|err| format!("MSI health check task failed: {err}"))
}

#[tauri::command]
pub async fn run_native_uninstaller(app: InstalledApp) -> Result<UninstallRunResult, String> {
    tokio::task::spawn_blocking(move || uninstaller::run_native_uninstaller(&app))
        .await
        .map_err(|err| format!("native uninstaller task failed: {err}"))?
}

#[tauri::command]
pub async fn scan_app_leftovers(
    app: InstalledApp,
    mode: Option<ScanMode>,
) -> Result<LeftoverScanResult, String> {
    let resolved_mode = mode.unwrap_or_default();
    tokio::task::spawn_blocking(move || uninstaller::scan_leftovers(&app, resolved_mode))
        .await
        .map_err(|err| format!("leftover scan task failed: {err}"))?
}

#[tauri::command]
pub async fn list_store_apps() -> Result<Vec<InstalledApp>, String> {
    tokio::task::spawn_blocking(uninstaller::list_store_apps)
        .await
        .map_err(|err| format!("store app scan task failed: {err}"))?
}

#[tauri::command]
pub async fn scan_broken_shortcuts() -> Result<BrokenShortcutScanResult, String> {
    tokio::task::spawn_blocking(uninstaller::scan_broken_shortcuts)
        .await
        .map_err(|err| format!("shortcut scan task failed: {err}"))?
}

#[tauri::command]
pub async fn cleanup_broken_shortcuts(
    items: Vec<BrokenShortcutItem>,
) -> Result<CleanupReport, String> {
    tokio::task::spawn_blocking(move || uninstaller::cleanup_broken_shortcuts(items))
        .await
        .map_err(|err| format!("shortcut cleanup task failed: {err}"))?
}

#[tauri::command]
pub async fn execute_leftover_cleanup(request: CleanupRequest) -> Result<CleanupReport, String> {
    tokio::task::spawn_blocking(move || uninstaller::execute_cleanup(request))
        .await
        .map_err(|err| format!("leftover cleanup task failed: {err}"))?
}

#[tauri::command]
pub fn get_cached_update_info(state: State<'_, UpdaterState>) -> Option<UpdateCheckResult> {
    state.get()
}

#[tauri::command]
pub async fn check_for_updates(app: AppHandle) -> UpdateCheckResult {
    updater::check_for_updates(&app, false).await
}

#[tauri::command]
pub async fn install_update(app: AppHandle) -> Result<(), String> {
    updater::install_update(&app).await
}

#[tauri::command]
pub fn get_whats_new_notice(settings: State<'_, SettingsStore>) -> Option<WhatsNewNotice> {
    updater::resolve_whats_new_notice(&settings, env!("CARGO_PKG_VERSION"))
}

#[tauri::command]
pub fn dismiss_whats_new_notice(settings: State<'_, SettingsStore>) -> Result<(), String> {
    updater::dismiss_whats_new_notice(&settings, env!("CARGO_PKG_VERSION"))
}

#[tauri::command]
pub fn get_system_glance() -> SystemGlance {
    telemetry::sample_system_glance()
}

#[tauri::command]
pub fn list_shelf_items(shelf_store: State<'_, ShelfStore>) -> Vec<ShelfItem> {
    shelf_store.list()
}

#[tauri::command]
pub fn add_shelf_paths(
    paths: Vec<String>,
    state: State<'_, AppState>,
    shelf_store: State<'_, ShelfStore>,
) -> Vec<ShelfItem> {
    let items = shelf_store.add_paths(&paths);
    state.set_has_shelf_items(!items.is_empty());
    items
}

#[tauri::command]
pub fn add_shelf_text(
    text: String,
    state: State<'_, AppState>,
    shelf_store: State<'_, ShelfStore>,
) -> Result<Vec<ShelfItem>, String> {
    let (_item, items) = shelf_store.add_text_snippet(&text)?;
    state.set_has_shelf_items(!items.is_empty());
    Ok(items)
}

#[tauri::command]
pub fn add_shelf_image(
    base64_data: String,
    ext_hint: String,
    state: State<'_, AppState>,
    shelf_store: State<'_, ShelfStore>,
) -> Result<Vec<ShelfItem>, String> {
    let (_item, items) = shelf_store.add_pasted_image(&base64_data, &ext_hint)?;
    state.set_has_shelf_items(!items.is_empty());
    Ok(items)
}

#[tauri::command]
pub fn remove_shelf_item(
    id: String,
    state: State<'_, AppState>,
    shelf_store: State<'_, ShelfStore>,
) -> Vec<ShelfItem> {
    let items = shelf_store.remove(&id);
    state.set_has_shelf_items(!items.is_empty());
    items
}

#[tauri::command]
pub fn clear_shelf(
    state: State<'_, AppState>,
    shelf_store: State<'_, ShelfStore>,
) -> Vec<ShelfItem> {
    let items = shelf_store.clear();
    state.set_has_shelf_items(false);
    items
}

#[tauri::command]
pub fn start_shelf_drag(
    app: AppHandle,
    ids: Vec<String>,
    shelf_store: State<'_, ShelfStore>,
) -> Result<(), String> {
    let window = app
        .get_webview_window(island::ISLAND_LABEL)
        .ok_or_else(|| "island window is not available".to_string())?;
    let selected = shelf_store.items_for_ids(&ids);
    let paths: Vec<std::path::PathBuf> = selected
        .into_iter()
        .map(|item| std::path::PathBuf::from(item.path))
        .collect();
    shelf::start_native_file_drag(&window, &paths)
}

#[tauri::command]
pub fn copy_shelf_items(
    ids: Vec<String>,
    shelf_store: State<'_, ShelfStore>,
) -> Result<(), String> {
    let selected = shelf_store.items_for_ids(&ids);
    if selected.is_empty() {
        return Err("No items available to copy".to_string());
    }
    if selected.len() == 1 && selected[0].kind == ShelfItemKind::Text && selected[0].is_temp {
        let content = std::fs::read_to_string(&selected[0].path)
            .map_err(|err| format!("failed to read shelf snippet: {err}"))?;
        return shelf::copy_text_to_clipboard(&content);
    }
    let paths: Vec<std::path::PathBuf> = selected
        .into_iter()
        .map(|item| std::path::PathBuf::from(item.path))
        .collect();
    shelf::copy_files_to_clipboard(&paths)
}

#[tauri::command]
pub async fn convert_shelf_items(
    app: AppHandle,
    ids: Vec<String>,
    action: ConvertAction,
    state: State<'_, AppState>,
    shelf_store: State<'_, ShelfStore>,
) -> Result<ShelfItem, String> {
    let out = shelf::run_convert_action(&app, &shelf_store, ids, action).await?;
    state.set_has_shelf_items(!shelf_store.is_empty());
    Ok(out)
}

#[tauri::command]
pub fn open_shelf_item_folder(
    id: String,
    shelf_store: State<'_, ShelfStore>,
) -> Result<(), String> {
    let selected = shelf_store.items_for_ids(&[id]);
    let item = selected
        .first()
        .ok_or_else(|| "Shelf item not found".to_string())?;
    platform::open_in_file_manager(std::path::Path::new(&item.path))
}

#[tauri::command]
pub async fn run_pc_boost() -> Result<BoostResult, String> {
    tokio::task::spawn_blocking(|| {
        let session = query_media_session();
        let active_media =
            if session.active && session.playback_state == MediaPlaybackState::Playing {
                Some(session.source_app)
            } else {
                None
            };
        cleaner::run_pc_boost(active_media.as_deref())
    })
    .await
    .map_err(|err| format!("PC Boost task failed: {err}"))?
}

#[tauri::command]
pub async fn get_system_drive_info() -> Option<DriveSpaceInfo> {
    tokio::task::spawn_blocking(cleaner::get_system_drive_info)
        .await
        .ok()
        .flatten()
}

#[tauri::command]
pub async fn scan_deep_cleanup() -> Result<DeepCleanScanResult, String> {
    tokio::task::spawn_blocking(cleaner::scan_deep_cleanup)
        .await
        .map_err(|err| format!("Deep cleanup scan task failed: {err}"))?
}

#[tauri::command]
pub async fn scan_deep_cleanup_elevated() -> Result<DeepCleanScanResult, String> {
    tokio::task::spawn_blocking(cleaner::scan_deep_cleanup_elevated)
        .await
        .map_err(|err| format!("Elevated deep cleanup scan task failed: {err}"))?
}

#[tauri::command]
pub async fn execute_deep_cleanup(
    app: AppHandle,
    target_ids: Vec<String>,
) -> Result<DeepCleanReport, String> {
    tokio::task::spawn_blocking(move || {
        cleaner::execute_deep_cleanup_with_progress(&target_ids, |evt| {
            let _ = app.emit(cleaner::CLEANER_PROGRESS_EVENT, evt);
        })
    })
    .await
    .map_err(|err| format!("Deep cleanup execution task failed: {err}"))?
}

#[tauri::command]
pub async fn close_and_clean_target(target_id: String) -> Result<DeepCleanReport, String> {
    tokio::task::spawn_blocking(move || cleaner::close_and_clean_target(&target_id))
        .await
        .map_err(|err| format!("Close & Clean task failed: {err}"))?
}

#[tauri::command]
pub async fn scan_dev_projects(
    app: AppHandle,
    roots: Vec<String>,
    min_age_days: u64,
) -> Result<Vec<DevProjectArtifact>, String> {
    tokio::task::spawn_blocking(move || {
        cleaner::scan_dev_projects_with_progress(&roots, min_age_days, |evt| {
            let _ = app.emit(cleaner::DEV_PROJECTS_PROGRESS_EVENT, evt);
        })
    })
    .await
    .map_err(|err| format!("Dev projects scan task failed: {err}"))?
}

#[tauri::command]
pub async fn scan_large_files(min_size_mb: u64) -> Result<Vec<LargeFileItem>, String> {
    tokio::task::spawn_blocking(move || cleaner::scan_large_files(min_size_mb))
        .await
        .map_err(|err| format!("Large files scan task failed: {err}"))?
}

#[tauri::command]
pub async fn trash_cleaner_paths(paths: Vec<String>) -> Result<DeepCleanReport, String> {
    tokio::task::spawn_blocking(move || cleaner::trash_cleaner_paths(&paths))
        .await
        .map_err(|err| format!("Recycle Bin move task failed: {err}"))?
}

#[tauri::command]
pub fn reveal_cleaner_path(path: String) -> Result<(), String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("Path is empty".to_string());
    }
    platform::open_in_file_manager(std::path::Path::new(trimmed))
}

#[tauri::command]
pub async fn list_running_apps() -> Result<Vec<RunningAppGroup>, String> {
    tokio::task::spawn_blocking(cleaner::list_running_apps)
        .await
        .map_err(|err| format!("Running apps enumeration task failed: {err}"))?
}

#[tauri::command]
pub async fn end_running_app(
    exe_name: String,
    exe_path: Option<String>,
    display_name: Option<String>,
) -> Result<EndProcessResult, String> {
    tokio::task::spawn_blocking(move || {
        cleaner::end_running_app(&exe_name, exe_path.as_deref(), display_name.as_deref())
    })
    .await
    .map_err(|err| format!("End process task failed: {err}"))?
}

#[tauri::command]
pub async fn pick_workspace_folder(app: AppHandle) -> Result<Option<String>, String> {
    let picked = tokio::task::spawn_blocking(move || {
        let mut dialog = app
            .dialog()
            .file()
            .set_title("Choose developer workspace folder to scan");
        if let Some(home) = dirs::home_dir() {
            dialog = dialog.set_directory(home);
        }
        dialog.blocking_pick_folder()
    })
    .await
    .map_err(|err| format!("workspace folder dialog failed: {err}"))?;

    let Some(file_path) = picked else {
        return Ok(None);
    };
    let path_buf = file_path
        .into_path()
        .map_err(|err| format!("selected path is not a filesystem directory: {err}"))?;
    Ok(Some(path_buf.display().to_string()))
}

#[tauri::command]
pub fn set_smart_boost_settings(
    settings: State<'_, SettingsStore>,
    enabled: bool,
    threshold_percent: u8,
) -> Result<AppSettings, String> {
    let clamped = threshold_percent.clamp(70, 95);
    settings.update(|s| {
        s.smart_boost_enabled = enabled;
        s.smart_boost_threshold_percent = clamped;
    })
}

#[tauri::command]
pub async fn set_download_connections(
    settings: State<'_, SettingsStore>,
    manager: State<'_, DownloadManager>,
    connections: u32,
) -> Result<AppSettings, String> {
    let normalized = normalize_download_connections(connections);
    let updated = settings.update(|s| {
        s.download_connections = normalized;
    })?;
    let _ = manager.set_max_connections(normalized).await?;
    Ok(updated)
}

#[tauri::command]
pub fn set_auto_categorize_downloads(
    settings: State<'_, SettingsStore>,
    manager: State<'_, DownloadManager>,
    enabled: bool,
) -> Result<AppSettings, String> {
    let updated = settings.update(|s| {
        s.auto_categorize_downloads = enabled;
    })?;
    manager.set_auto_categorize(enabled);
    Ok(updated)
}

#[tauri::command]
pub fn set_download_speed_limit(
    settings: State<'_, SettingsStore>,
    manager: State<'_, DownloadManager>,
    limit_bps: u64,
) -> Result<AppSettings, String> {
    let applied = manager.set_speed_limit_bps(limit_bps);
    settings.update(|s| {
        s.download_speed_limit_bps = applied;
    })
}

#[tauri::command]
pub fn set_max_concurrent_downloads(
    settings: State<'_, SettingsStore>,
    manager: State<'_, DownloadManager>,
    max_concurrent: u32,
) -> Result<AppSettings, String> {
    let applied = manager.set_max_concurrent(max_concurrent);
    settings.update(|s| {
        s.max_concurrent_downloads = applied;
    })
}

#[tauri::command]
pub async fn add_batch_downloads(
    manager: State<'_, DownloadManager>,
    urls: Vec<String>,
    save_dir: Option<String>,
) -> Result<crate::download::BatchDownloadResult, String> {
    Ok(manager.add_batch_downloads(urls, save_dir).await)
}

#[tauri::command]
pub fn get_post_download_action(
    manager: State<'_, DownloadManager>,
) -> crate::download::PostDownloadAction {
    manager.post_download_action()
}

#[tauri::command]
pub fn set_post_download_action(
    manager: State<'_, DownloadManager>,
    action: String,
) -> crate::download::PostDownloadAction {
    manager.set_post_download_action(crate::download::PostDownloadAction::parse(&action))
}

#[tauri::command]
pub fn cancel_post_download_action(manager: State<'_, DownloadManager>) {
    manager.cancel_post_download_action();
}

#[tauri::command]
pub async fn compute_download_checksum(
    manager: State<'_, DownloadManager>,
    id: String,
) -> Result<crate::download::DownloadChecksum, String> {
    manager.compute_download_checksum(&id).await
}

#[tauri::command]
pub fn get_last_health_report(
    health_state: State<'_, HealthCheckState>,
) -> Option<HealthCheckReport> {
    health_state.last_report()
}

#[tauri::command]
pub async fn run_health_check(
    app: AppHandle,
    health_state: State<'_, HealthCheckState>,
    allow_elevated: Option<bool>,
) -> Result<HealthCheckReport, String> {
    let cancel_flag = health_state.reset_cancel();
    let app_clone = app.clone();
    let elevated = allow_elevated.unwrap_or(true);
    let report = tokio::task::spawn_blocking(move || {
        health::run_health_check_sync(&app_clone, &cancel_flag, elevated)
    })
    .await
    .map_err(|err| format!("health check worker failed: {err}"))??;
    if !report.cancelled {
        health_state.set_last_report(report.clone());
    }
    Ok(report)
}

#[tauri::command]
pub fn cancel_health_check(health_state: State<'_, HealthCheckState>) {
    health_state.request_cancel();
}

#[tauri::command]
pub async fn execute_health_optimize(
    app: AppHandle,
    request: HealthOptimizeRequest,
) -> Result<HealthOptimizeReport, String> {
    let app_clone = app.clone();
    tokio::task::spawn_blocking(move || health::execute_health_optimize_sync(&app_clone, request))
        .await
        .map_err(|err| format!("health optimize worker failed: {err}"))
}

#[tauri::command]
pub async fn toggle_startup_app(
    health_state: State<'_, HealthCheckState>,
    id: String,
    enabled: bool,
) -> Result<StartupAppItem, String> {
    let updated =
        tokio::task::spawn_blocking(move || health::set_startup_app_enabled(&id, enabled))
            .await
            .map_err(|err| format!("startup toggle worker failed: {err}"))??;
    health_state.sync_startup_toggle(&updated);
    Ok(updated)
}

#[tauri::command]
pub fn open_windows_security() -> Result<(), String> {
    health::open_windows_security()
}

#[tauri::command]
pub async fn clean_usage_traces(trace_ids: Vec<String>) -> Result<UsageTraceCleanReport, String> {
    tokio::task::spawn_blocking(move || health::clean_usage_traces_direct(&trace_ids))
        .await
        .map_err(|err| format!("usage trace cleanup task failed: {err}"))
}

#[tauri::command]
pub async fn close_browsers_and_clean_traces(
    trace_ids: Vec<String>,
) -> Result<UsageTraceCleanReport, String> {
    tokio::task::spawn_blocking(move || health::close_browsers_and_clean_traces(&trace_ids))
        .await
        .map_err(|err| format!("close browser and trace cleanup task failed: {err}"))
}

#[tauri::command]
pub async fn start_screen_capture(app: AppHandle) -> Result<CaptureFrameMeta, String> {
    tokio::task::spawn_blocking(move || capture::start_screen_capture(&app))
        .await
        .map_err(|err| format!("screen capture task failed: {err}"))?
}

#[tauri::command]
pub fn get_active_capture_frame(app: AppHandle) -> Option<CaptureFrameMeta> {
    capture::get_active_capture_frame(&app)
}

#[tauri::command]
pub fn get_capture_frame_bytes(app: AppHandle) -> Result<tauri::ipc::Response, String> {
    let bytes = app
        .state::<crate::capture::CaptureSessionState>()
        .current_bmp_bytes()
        .ok_or_else(|| "no active screenshot frame in memory".to_string())?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
pub fn reveal_capture_overlay(app: AppHandle) {
    capture::reveal_capture_overlay(&app);
}

#[tauri::command]
pub fn cancel_screen_capture(app: AppHandle) {
    capture::cancel_screen_capture(&app);
}

#[tauri::command]
pub async fn copy_capture_to_clipboard(
    app: AppHandle,
    width: u32,
    height: u32,
    rgba_base64: String,
    png_base64: String,
) -> Result<CaptureActionResult, String> {
    tokio::task::spawn_blocking(move || {
        capture::copy_capture_to_clipboard(&app, width, height, &rgba_base64, &png_base64)
    })
    .await
    .map_err(|err| format!("copy capture task failed: {err}"))?
}

#[tauri::command]
pub async fn save_capture_png(
    app: AppHandle,
    width: u32,
    height: u32,
    png_base64: String,
    target_path: Option<String>,
) -> Result<CaptureActionResult, String> {
    tokio::task::spawn_blocking(move || {
        capture::save_capture_png(&app, width, height, &png_base64, target_path.as_deref())
    })
    .await
    .map_err(|err| format!("save capture task failed: {err}"))?
}

#[tauri::command]
pub async fn save_capture_png_as(
    app: AppHandle,
    settings: State<'_, SettingsStore>,
    width: u32,
    height: u32,
    png_base64: String,
) -> Result<Option<CaptureActionResult>, String> {
    let default_dir = capture::resolve_capture_save_dir(settings.get().capture_save_dir.as_deref());
    let _ = std::fs::create_dir_all(&default_dir);
    let default_name = capture::generate_capture_filename();

    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_title("Save Screenshot As")
        .set_directory(&default_dir)
        .set_file_name(&default_name)
        .add_filter("PNG Image", &["png"])
        .save_file(move |picked| {
            let _ = tx.send(picked);
        });

    let picked = rx
        .await
        .map_err(|_| "save screenshot dialog closed unexpectedly".to_string())?;
    let Some(file_path) = picked else {
        return Ok(None);
    };
    let path_str = file_path
        .into_path()
        .map_err(|err| format!("invalid screenshot destination path: {err}"))?
        .display()
        .to_string();

    let result = tokio::task::spawn_blocking(move || {
        capture::save_capture_png(&app, width, height, &png_base64, Some(&path_str))
    })
    .await
    .map_err(|err| format!("save-as capture task failed: {err}"))??;
    Ok(Some(result))
}

#[tauri::command]
pub async fn send_capture_to_shelf(
    app: AppHandle,
    width: u32,
    height: u32,
    png_base64: String,
) -> Result<CaptureActionResult, String> {
    tokio::task::spawn_blocking(move || {
        capture::send_capture_to_shelf(&app, width, height, &png_base64)
    })
    .await
    .map_err(|err| format!("send capture to shelf task failed: {err}"))?
}

#[tauri::command]
pub async fn ocr_capture_region(
    app: AppHandle,
    width: u32,
    height: u32,
    rgba_base64: String,
) -> Result<CaptureActionResult, String> {
    capture::ocr_capture_region(&app, width, height, rgba_base64).await
}

#[tauri::command]
pub fn get_ocr_pack_status() -> capture::ocr::OcrPackStatus {
    capture::ocr::current_ocr_pack_status()
}

#[tauri::command]
pub async fn install_vietnamese_ocr_pack(
    app: AppHandle,
) -> Result<capture::ocr::OcrPackStatus, String> {
    capture::ocr::install_vietnamese_ocr_pack(app).await
}

#[tauri::command]
pub async fn remove_vietnamese_ocr_pack(
    app: AppHandle,
) -> Result<capture::ocr::OcrPackStatus, String> {
    capture::ocr::remove_vietnamese_ocr_pack(app).await
}

#[tauri::command]
pub async fn pin_capture_to_screen(
    app: AppHandle,
    rel_x: i32,
    rel_y: i32,
    width: u32,
    height: u32,
    rgba_base64: String,
) -> Result<CaptureActionResult, String> {
    tokio::task::spawn_blocking(move || {
        capture::pin_capture_to_screen(&app, rel_x, rel_y, width, height, &rgba_base64)
    })
    .await
    .map_err(|err| format!("pin capture task failed: {err}"))?
}

#[tauri::command]
pub async fn decode_capture_qr(
    app: AppHandle,
    width: u32,
    height: u32,
    rgba_base64: String,
) -> Result<CaptureActionResult, String> {
    capture::decode_capture_qr(&app, width, height, rgba_base64).await
}

#[tauri::command]
pub fn copy_capture_color(
    app: AppHandle,
    text: String,
    hex: String,
) -> Result<CaptureActionResult, String> {
    capture::copy_capture_color(&app, &text, &hex)
}

#[tauri::command]
pub fn open_external_url(url: String) -> Result<(), String> {
    let trimmed = url.trim();
    let lower = trimmed.to_ascii_lowercase();
    if !lower.starts_with("http://") && !lower.starts_with("https://") {
        return Err("Only HTTP(S) URLs can be opened externally".to_string());
    }
    platform::open_external_url(trimmed)
}

#[tauri::command]
pub async fn start_region_recording(
    app: AppHandle,
    rel_x: i32,
    rel_y: i32,
    width: u32,
    height: u32,
    format: String,
) -> Result<capture::recorder::RecordingStatus, String> {
    let fmt = capture::recorder::RecordingFormat::parse(&format);
    tokio::task::spawn_blocking(move || {
        capture::start_region_recording(&app, rel_x, rel_y, width, height, fmt)
    })
    .await
    .map_err(|err| format!("screen recording task failed: {err}"))?
}

#[tauri::command]
pub fn stop_screen_recording(app: AppHandle) -> capture::recorder::RecordingStatus {
    capture::recorder::stop_recording(&app)
}

#[tauri::command]
pub fn get_recording_status(
    recorder: State<'_, capture::recorder::ScreenRecorderState>,
) -> capture::recorder::RecordingStatus {
    recorder.current_status()
}

#[tauri::command]
pub fn get_privacy_snapshot() -> crate::hud::PrivacySnapshot {
    crate::hud::get_privacy_snapshot()
}

#[tauri::command]
pub fn toggle_mic_mute(app: AppHandle) -> Result<crate::hud::PrivacySnapshot, String> {
    crate::hud::toggle_mic_mute(&app)
}

#[tauri::command]
pub fn set_app_language(
    app: AppHandle,
    settings: State<'_, SettingsStore>,
    language: String,
) -> Result<AppSettings, String> {
    let normalized = normalize_language(&language);
    let updated = settings.update(|s| s.language = normalized.to_string())?;
    if updated.context_menu_trace_enabled {
        let _ = uninstaller::trace::sync_context_menu(true, normalized);
    }
    let _ = app.emit(APP_LANGUAGE_CHANGED_EVENT, normalized);
    Ok(updated)
}

#[tauri::command]
pub fn set_context_menu_trace_enabled(
    settings: State<'_, SettingsStore>,
    enabled: bool,
) -> Result<AppSettings, String> {
    let lang = settings.get().language;
    uninstaller::trace::sync_context_menu(enabled, &lang)?;
    settings.update(|s| s.context_menu_trace_enabled = enabled)
}

#[tauri::command]
pub fn set_onboarding_completed(
    settings: State<'_, SettingsStore>,
    completed: bool,
) -> Result<AppSettings, String> {
    settings.update(|s| s.onboarding_completed = completed)
}

#[tauri::command]
pub fn open_capture_file_location(path: String) -> Result<(), String> {
    capture::open_capture_file_location(&path)
}

#[tauri::command]
pub fn get_system_audio_snapshot() -> crate::hud::AudioSnapshot {
    crate::hud::get_audio_snapshot()
}

#[tauri::command]
pub fn set_system_volume(percent: u8) -> Result<crate::hud::AudioSnapshot, String> {
    crate::hud::set_system_volume(percent)
}

#[tauri::command]
pub fn toggle_system_mute() -> Result<crate::hud::AudioSnapshot, String> {
    crate::hud::toggle_system_mute()
}

#[tauri::command]
pub fn set_capture_shortcut(
    app: AppHandle,
    settings: State<'_, SettingsStore>,
    shortcut: String,
) -> Result<AppSettings, String> {
    let normalized = normalize_capture_shortcut(&shortcut);
    let prev = settings.get();
    if prev.capture_shortcut != normalized {
        let gs = app.global_shortcut();
        if prev.capture_shortcut != prev.global_shortcut {
            let _ = gs.unregister(prev.capture_shortcut.as_str());
        }
        gs.register(normalized).map_err(|err| {
            // Restore old shortcut on failure (e.g. PrintScreen reserved by Windows Snipping Tool).
            let _ = gs.register(prev.capture_shortcut.as_str());
            format!(
                "Could not register '{normalized}' ({err}). On Windows 11, disable 'Use the Print screen key to open screen capture' in Windows Accessibility settings first."
            )
        })?;
    }
    settings.update(|s| s.capture_shortcut = normalized.to_string())
}

#[tauri::command]
pub async fn pick_capture_save_folder(
    app: AppHandle,
    settings: State<'_, SettingsStore>,
) -> Result<Option<AppSettings>, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_title("Choose Kestrel Screenshots Folder")
        .pick_folder(move |folder| {
            let _ = tx.send(folder);
        });

    let picked = rx
        .await
        .map_err(|_| "folder picker closed unexpectedly".to_string())?;
    let Some(folder) = picked else {
        return Ok(None);
    };
    let folder_path = folder
        .into_path()
        .map_err(|err| format!("invalid screenshots folder path: {err}"))?
        .display()
        .to_string();

    let updated = settings.update(|s| s.capture_save_dir = Some(folder_path))?;
    Ok(Some(updated))
}

#[tauri::command]
pub async fn list_disk_volumes() -> Result<Vec<crate::cleaner::disk::types::DriveVolumeInfo>, String>
{
    tokio::task::spawn_blocking(crate::cleaner::disk::list_disk_volumes)
        .await
        .map_err(|err| format!("disk volume list task failed: {err}"))
}

#[tauri::command]
pub async fn scan_disk_space(
    app: AppHandle,
    target_path: String,
    prefer_mft: Option<bool>,
) -> Result<crate::cleaner::disk::types::DiskScanSummary, String> {
    let app_for_task = app.clone();
    let use_mft = prefer_mft.unwrap_or(true);
    tokio::task::spawn_blocking(move || {
        let state = app_for_task.state::<crate::cleaner::disk::DiskAnalyzerState>();
        state.scan_target(&target_path, use_mft, |evt| {
            let _ = app_for_task.emit(crate::cleaner::disk::types::DISK_PROGRESS_EVENT, &evt);
        })
    })
    .await
    .map_err(|err| format!("disk space scan task failed: {err}"))?
}

#[tauri::command]
pub fn cancel_disk_scan(
    disk_state: State<'_, crate::cleaner::disk::DiskAnalyzerState>,
) -> Result<(), String> {
    disk_state.cancel_active_scan();
    Ok(())
}

#[tauri::command]
pub fn get_disk_children(
    disk_state: State<'_, crate::cleaner::disk::DiskAnalyzerState>,
    node_id: u32,
    sort_by: Option<String>,
    desc: Option<bool>,
    offset: Option<usize>,
    limit: Option<usize>,
) -> Result<crate::cleaner::disk::types::DiskChildrenPage, String> {
    disk_state.get_children(
        node_id,
        sort_by.as_deref().unwrap_or("size"),
        desc.unwrap_or(true),
        offset.unwrap_or(0),
        limit.unwrap_or(150),
    )
}

#[tauri::command]
pub fn get_disk_treemap(
    disk_state: State<'_, crate::cleaner::disk::DiskAnalyzerState>,
    node_id: u32,
    max_rects: Option<usize>,
) -> Result<Vec<crate::cleaner::disk::types::TreemapRect>, String> {
    disk_state.get_treemap(node_id, max_rects.unwrap_or(240))
}

#[tauri::command]
pub fn search_disk_files(
    disk_state: State<'_, crate::cleaner::disk::DiskAnalyzerState>,
    query: Option<String>,
    min_bytes: Option<u64>,
    category: Option<String>,
    extension: Option<String>,
    older_than_days: Option<u32>,
    limit: Option<usize>,
) -> Result<Vec<crate::cleaner::disk::types::DiskNodeItem>, String> {
    disk_state.search_files(
        query.as_deref().unwrap_or(""),
        min_bytes.unwrap_or(0),
        category.as_deref(),
        extension.as_deref(),
        older_than_days,
        limit.unwrap_or(200),
    )
}

#[tauri::command]
pub async fn find_disk_duplicates(
    app: AppHandle,
    min_bytes: Option<u64>,
    max_groups: Option<usize>,
) -> Result<crate::cleaner::disk::types::DuplicateScanResult, String> {
    let app_for_task = app.clone();
    let min_b = min_bytes.unwrap_or(1_048_576);
    let max_g = max_groups.unwrap_or(150);
    tokio::task::spawn_blocking(move || {
        let state = app_for_task.state::<crate::cleaner::disk::DiskAnalyzerState>();
        state.find_duplicates(min_b, max_g, |evt| {
            let _ = app_for_task.emit(crate::cleaner::disk::types::DISK_DUP_PROGRESS_EVENT, &evt);
        })
    })
    .await
    .map_err(|err| format!("duplicate scan task failed: {err}"))?
}

#[tauri::command]
pub async fn export_disk_csv(
    app: AppHandle,
    folder_id: Option<u32>,
) -> Result<Option<String>, String> {
    let csv = app
        .state::<crate::cleaner::disk::DiskAnalyzerState>()
        .export_csv(folder_id, 5_000)?;

    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_title("Export Kestrel Disk Report (CSV)")
        .set_file_name("kestrel-disk-report.csv")
        .add_filter("CSV Spreadsheet", &["csv"])
        .save_file(move |file_path| {
            let _ = tx.send(file_path);
        });

    let picked = rx
        .await
        .map_err(|_| "CSV save dialog closed unexpectedly".to_string())?;
    let Some(fp) = picked else {
        return Ok(None);
    };
    let dest = fp
        .into_path()
        .map_err(|err| format!("invalid export path: {err}"))?;
    std::fs::write(&dest, csv.as_bytes())
        .map_err(|err| format!("Failed to write CSV report: {err}"))?;
    Ok(Some(dest.display().to_string()))
}

#[tauri::command]
pub async fn trash_disk_paths(
    app: AppHandle,
    paths: Vec<String>,
) -> Result<crate::cleaner::disk::types::DiskTrashResult, String> {
    let app_for_task = app.clone();
    tokio::task::spawn_blocking(move || {
        let state = app_for_task.state::<crate::cleaner::disk::DiskAnalyzerState>();
        state.trash_paths(&paths)
    })
    .await
    .map_err(|err| format!("trash disk paths task failed: {err}"))?
}

#[tauri::command]
pub fn clear_disk_scan_cache(
    disk_state: State<'_, crate::cleaner::disk::DiskAnalyzerState>,
) -> Result<(), String> {
    disk_state.clear_cache();
    Ok(())
}

#[tauri::command]
pub async fn get_recycle_bin_info() -> Result<crate::cleaner::disk::types::RecycleBinInfo, String> {
    tokio::task::spawn_blocking(crate::cleaner::disk::get_recycle_bin_info)
        .await
        .map_err(|err| format!("recycle bin info task failed: {err}"))
}

#[tauri::command]
pub async fn empty_recycle_bin_now()
-> Result<crate::cleaner::disk::types::EmptyRecycleBinResult, String> {
    tokio::task::spawn_blocking(crate::cleaner::disk::empty_recycle_bin_now)
        .await
        .map_err(|err| format!("empty recycle bin task failed: {err}"))?
}

#[tauri::command]
pub async fn pick_installer_file(app: AppHandle) -> Result<Option<String>, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    let mut dialog = app
        .dialog()
        .file()
        .set_title("Choose an installer to trace (.exe / .msi)")
        .add_filter("Windows Installers", &["exe", "msi"]);
    if let Some(downloads) = dirs::download_dir().or_else(dirs::home_dir) {
        dialog = dialog.set_directory(downloads);
    }
    dialog.pick_file(move |file_path| {
        let _ = tx.send(file_path);
    });

    let picked = rx
        .await
        .map_err(|_| "Installer picker dialog closed unexpectedly".to_string())?;
    let Some(fp) = picked else {
        return Ok(None);
    };
    let path_buf = fp
        .into_path()
        .map_err(|err| format!("selected installer is not a local file path: {err}"))?;
    Ok(Some(path_buf.display().to_string()))
}

#[tauri::command]
pub fn get_active_trace_status(monitor: State<'_, InstallMonitorState>) -> TraceStatusSnapshot {
    monitor.status()
}

#[tauri::command]
pub async fn start_install_trace(
    app: AppHandle,
    monitor: State<'_, InstallMonitorState>,
    request: TraceStartRequest,
) -> Result<TraceStatusSnapshot, String> {
    let state = monitor.inner().clone();
    let app_clone = app.clone();
    tokio::task::spawn_blocking(move || state.start(Some(app_clone), request))
        .await
        .map_err(|err| format!("start install trace task failed: {err}"))?
}

#[tauri::command]
pub async fn finish_install_trace(
    app: AppHandle,
    monitor: State<'_, InstallMonitorState>,
) -> Result<TracedProgram, String> {
    let state = monitor.inner().clone();
    let app_clone = app.clone();
    tokio::task::spawn_blocking(move || state.finish(Some(&app_clone)))
        .await
        .map_err(|err| format!("finish install trace task failed: {err}"))?
}

#[tauri::command]
pub async fn cancel_install_trace(
    app: AppHandle,
    monitor: State<'_, InstallMonitorState>,
) -> Result<(), String> {
    let state = monitor.inner().clone();
    let app_clone = app.clone();
    tokio::task::spawn_blocking(move || state.cancel(Some(&app_clone)))
        .await
        .map_err(|err| format!("cancel install trace task failed: {err}"))?
}

#[tauri::command]
pub async fn list_traced_programs() -> Result<Vec<TracedProgram>, String> {
    tokio::task::spawn_blocking(uninstaller::trace::list_traced_programs)
        .await
        .map_err(|err| format!("list traced programs task failed: {err}"))
}

#[tauri::command]
pub async fn update_traced_program_items(
    trace_id: String,
    files: Vec<TracedFileEntry>,
    registry_entries: Vec<TracedRegistryEntry>,
) -> Result<TracedProgram, String> {
    tokio::task::spawn_blocking(move || {
        uninstaller::trace::update_traced_program_items(&trace_id, files, registry_entries)
    })
    .await
    .map_err(|err| format!("update traced program task failed: {err}"))?
}

#[tauri::command]
pub async fn delete_traced_program(trace_id: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || uninstaller::trace::delete_traced_program(&trace_id))
        .await
        .map_err(|err| format!("delete traced program task failed: {err}"))?
}

#[tauri::command]
pub async fn export_traced_program_json(
    app: AppHandle,
    trace_id: String,
    suggested_name: Option<String>,
) -> Result<Option<String>, String> {
    let safe_slug: String = suggested_name
        .as_deref()
        .unwrap_or("kestrel-trace")
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' {
                ch
            } else {
                '-'
            }
        })
        .take(48)
        .collect();
    let filename = format!("{}-trace.json", safe_slug.trim_matches('-'));

    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_title("Export Kestrel Trace Log (JSON)")
        .set_file_name(&filename)
        .add_filter("Kestrel Trace Log (JSON)", &["json"])
        .save_file(move |file_path| {
            let _ = tx.send(file_path);
        });

    let picked = rx
        .await
        .map_err(|_| "Trace export dialog closed unexpectedly".to_string())?;
    let Some(fp) = picked else {
        return Ok(None);
    };
    let dest = fp
        .into_path()
        .map_err(|err| format!("invalid export path: {err}"))?;
    let saved_path = tokio::task::spawn_blocking(move || {
        uninstaller::trace::export_traced_program_json(&trace_id, &dest)
    })
    .await
    .map_err(|err| format!("export traced program task failed: {err}"))??;
    Ok(Some(saved_path))
}

#[tauri::command]
pub async fn import_traced_program_json(app: AppHandle) -> Result<Option<TracedProgram>, String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_title("Import Kestrel Trace Log (JSON)")
        .add_filter("Kestrel Trace Log (JSON)", &["json"])
        .pick_file(move |file_path| {
            let _ = tx.send(file_path);
        });

    let picked = rx
        .await
        .map_err(|_| "Trace import dialog closed unexpectedly".to_string())?;
    let Some(fp) = picked else {
        return Ok(None);
    };
    let src = fp
        .into_path()
        .map_err(|err| format!("invalid import path: {err}"))?;
    let imported =
        tokio::task::spawn_blocking(move || uninstaller::trace::import_traced_program_json(&src))
            .await
            .map_err(|err| format!("import traced program task failed: {err}"))??;
    Ok(Some(imported))
}

#[tauri::command]
pub async fn scan_traced_leftovers(
    trace_id: String,
    include_heuristic: Option<bool>,
    scan_mode: Option<ScanMode>,
    matched_app: Option<InstalledApp>,
) -> Result<LeftoverScanResult, String> {
    let merge = include_heuristic.unwrap_or(false);
    let mode = scan_mode.unwrap_or(ScanMode::Moderate);
    tokio::task::spawn_blocking(move || {
        uninstaller::trace::scan_traced_leftovers(&trace_id, merge, mode, matched_app)
    })
    .await
    .map_err(|err| format!("scan traced leftovers task failed: {err}"))?
}

#[cfg(test)]
mod tests {
    use super::chrome_extension_download_url;

    #[test]
    fn builds_versioned_chrome_extension_release_url() {
        assert_eq!(
            chrome_extension_download_url("0.1.0"),
            "https://github.com/QuocDuong16/kestrel/releases/download/v0.1.0/kestrel-extension-v0.1.0.zip"
        );
        assert_eq!(
            chrome_extension_download_url("v0.2.1"),
            "https://github.com/QuocDuong16/kestrel/releases/download/v0.2.1/kestrel-extension-v0.2.1.zip"
        );
    }
}
