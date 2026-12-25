use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::{Notify, broadcast, oneshot};
use tracing::{info, warn};
use uuid::Uuid;

use crate::settings::{
    DEFAULT_AUTO_CATEGORIZE_DOWNLOADS, DEFAULT_DOWNLOAD_CONNECTIONS, normalize_download_connections,
};
use crate::state::AppState;
use crate::{island, platform};

use super::checksum::{DownloadChecksum, compute_file_checksums};
use super::ffmpeg::resolve_ffmpeg_location;
use super::history::{default_history_path, load_history, merge_and_persist_history, save_history};
use super::native::state::allocate_non_colliding_path;
use super::native::{NativeAddParams, NativeDownloadEngine};
use super::routing::{
    infer_filename_from_url, is_video_platform_url, resolve_target_save_dir, sanitize_filename,
    validate_download_url,
};
use super::types::{
    AddDownloadRequest, BridgeInfo, BrowserCompletedDownloadRequest, DownloadEngine, DownloadItem,
    DownloadStatus, DownloadTransferDetails, DownloadsSnapshot, InterceptDownloadRequest,
    MediaTabReport, PendingIntercept, PendingUrlRefresh, RefreshDownloadUrlRequest,
};
use super::ytdlp::{
    YtDlpTaskHandle, build_ytdlp_args, parse_ytdlp_destination_line, parse_ytdlp_phase_line,
    parse_ytdlp_progress_line, spawn_ytdlp,
};

pub const DOWNLOADS_PROGRESS_EVENT: &str = "downloads:progress";
pub const DOWNLOAD_URL_REFRESHED_EVENT: &str = "downloads:url-refreshed";
pub const POST_ACTION_COUNTDOWN_EVENT: &str = "downloads:post-action-countdown";
pub const ACTIVE_POLL_INTERVAL: Duration = Duration::from_millis(350);
pub const IDLE_POLL_INTERVAL: Duration = Duration::from_secs(5);
pub const DEFAULT_BRIDGE_PORT: u16 = 47921;
const URL_REFRESH_ARM_TTL_MS: u64 = 5 * 60 * 1000;
const POST_ACTION_COUNTDOWN_SECS: u32 = 15;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PostDownloadAction {
    #[default]
    None,
    Sleep,
    Shutdown,
}

impl PostDownloadAction {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::None => "none",
            Self::Sleep => "sleep",
            Self::Shutdown => "shutdown",
        }
    }

    pub fn parse(raw: &str) -> Self {
        match raw.trim().to_ascii_lowercase().as_str() {
            "sleep" => Self::Sleep,
            "shutdown" => Self::Shutdown,
            _ => Self::None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PostActionCountdownEvent {
    pub action: PostDownloadAction,
    pub remaining_secs: u32,
    pub active: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchDownloadResult {
    pub added: usize,
    pub skipped: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionCommand {
    #[serde(rename = "type")]
    pub kind: String,
    pub request_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tab_id: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionCommandAck {
    pub request_id: String,
    pub ok: bool,
    #[serde(default)]
    pub message: Option<String>,
}

#[derive(Clone)]
struct TrackedMediaTab {
    report: MediaTabReport,
    updated_at_ms: u64,
}

struct ManagerInner {
    native: NativeDownloadEngine,
    default_download_dir: RwLock<PathBuf>,
    max_connections: RwLock<u32>,
    auto_categorize: RwLock<bool>,
    history_path: PathBuf,
    history_items: RwLock<HashMap<String, DownloadItem>>,
    bridge_token_path: PathBuf,
    bridge_token: RwLock<String>,
    bridge_port: RwLock<u16>,
    ytdlp_items: RwLock<HashMap<String, DownloadItem>>,
    ytdlp_tasks: Mutex<HashMap<String, YtDlpTaskHandle>>,
    ytdlp_destinations: Mutex<HashMap<String, Vec<PathBuf>>>,
    media_tabs: RwLock<HashMap<i64, TrackedMediaTab>>,
    pending_url_refresh: RwLock<Option<PendingUrlRefresh>>,
    post_action: RwLock<PostDownloadAction>,
    post_action_cancel: Arc<AtomicBool>,
    prev_active_count: AtomicUsize,
    prev_completed_count: AtomicUsize,
    snapshot: RwLock<DownloadsSnapshot>,
    broadcast_tx: broadcast::Sender<DownloadsSnapshot>,
    extension_cmd_tx: broadcast::Sender<ExtensionCommand>,
    extension_ws_clients: AtomicUsize,
    pending_ext_acks: Mutex<HashMap<String, oneshot::Sender<ExtensionCommandAck>>>,
    wake_poll: Notify,
    app_handle: RwLock<Option<AppHandle>>,
}

#[derive(Clone)]
pub struct DownloadManager {
    inner: Arc<ManagerInner>,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
        .unwrap_or(0)
}

fn resolve_default_download_dir() -> PathBuf {
    dirs::download_dir()
        .or_else(dirs::home_dir)
        .unwrap_or_else(|| PathBuf::from("."))
}

fn resolve_bridge_token_path() -> PathBuf {
    dirs::data_local_dir()
        .or_else(dirs::home_dir)
        .unwrap_or_else(|| PathBuf::from("."))
        .join("kestrel")
        .join("bridge_token")
}

pub fn generate_bridge_token() -> String {
    format!("kst_{}{}", Uuid::new_v4().simple(), Uuid::new_v4().simple())
}

pub fn save_bridge_token(path: &Path, token: &str) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|err| format!("failed to create token directory: {err}"))?;
    }
    fs::write(path, token).map_err(|err| format!("failed to persist bridge token: {err}"))?;

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let perms = fs::Permissions::from_mode(0o600);
        fs::set_permissions(path, perms)
            .map_err(|err| format!("failed to restrict bridge token permissions: {err}"))?;
    }

    Ok(())
}

pub fn load_or_create_bridge_token(path: &Path) -> Result<String, String> {
    if let Ok(existing) = fs::read_to_string(path) {
        let trimmed = existing.trim();
        if !trimmed.is_empty() {
            return Ok(trimmed.to_string());
        }
    }

    let fresh = generate_bridge_token();
    save_bridge_token(path, &fresh)?;
    Ok(fresh)
}

impl DownloadManager {
    pub fn new(
        configured_download_dir: Option<&str>,
        configured_max_connections: u32,
        auto_categorize: bool,
    ) -> Result<Self, String> {
        let max_connections = normalize_download_connections(configured_max_connections);
        let default_download_dir = configured_download_dir
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(PathBuf::from)
            .filter(|p| p.is_dir())
            .unwrap_or_else(resolve_default_download_dir);
        let native = NativeDownloadEngine::new()?;
        let history_path = default_history_path();
        let initial_history = load_history(&history_path);
        let history_map: HashMap<String, DownloadItem> = initial_history
            .iter()
            .cloned()
            .map(|item| (item.id.clone(), item))
            .collect();
        let initial_snapshot = build_snapshot(initial_history, true, None);

        let bridge_token_path = resolve_bridge_token_path();
        let bridge_token = match load_or_create_bridge_token(&bridge_token_path) {
            Ok(token) => token,
            Err(err) => {
                warn!(error = %err, "could not persist bridge token to disk; using ephemeral token");
                generate_bridge_token()
            }
        };
        let (broadcast_tx, _) = broadcast::channel(32);
        let (extension_cmd_tx, _) = broadcast::channel(16);

        let initial_completed_count = initial_snapshot
            .items
            .iter()
            .filter(|item| item.status == DownloadStatus::Complete)
            .count();

        Ok(Self {
            inner: Arc::new(ManagerInner {
                native,
                default_download_dir: RwLock::new(default_download_dir),
                max_connections: RwLock::new(max_connections),
                auto_categorize: RwLock::new(auto_categorize),
                history_path,
                history_items: RwLock::new(history_map),
                bridge_token_path,
                bridge_token: RwLock::new(bridge_token),
                bridge_port: RwLock::new(DEFAULT_BRIDGE_PORT),
                ytdlp_items: RwLock::new(HashMap::new()),
                ytdlp_tasks: Mutex::new(HashMap::new()),
                ytdlp_destinations: Mutex::new(HashMap::new()),
                media_tabs: RwLock::new(HashMap::new()),
                pending_url_refresh: RwLock::new(None),
                post_action: RwLock::new(PostDownloadAction::None),
                post_action_cancel: Arc::new(AtomicBool::new(false)),
                prev_active_count: AtomicUsize::new(0),
                prev_completed_count: AtomicUsize::new(initial_completed_count),
                snapshot: RwLock::new(initial_snapshot),
                broadcast_tx,
                extension_cmd_tx,
                extension_ws_clients: AtomicUsize::new(0),
                pending_ext_acks: Mutex::new(HashMap::new()),
                wake_poll: Notify::new(),
                app_handle: RwLock::new(None),
            }),
        })
    }

    pub fn default_download_dir(&self) -> PathBuf {
        self.inner
            .default_download_dir
            .read()
            .map(|p| p.clone())
            .unwrap_or_else(|_| resolve_default_download_dir())
    }

    pub fn set_default_download_dir(&self, dir: PathBuf) -> Result<String, String> {
        if !dir.is_dir() {
            return Err(format!("Selected folder does not exist: {}", dir.display()));
        }
        let text = dir.display().to_string();
        if let Ok(mut guard) = self.inner.default_download_dir.write() {
            *guard = dir;
        }
        info!(dir = %text, "updated default download directory");
        Ok(text)
    }

    pub fn max_connections(&self) -> u32 {
        self.inner
            .max_connections
            .read()
            .map(|v| *v)
            .unwrap_or(DEFAULT_DOWNLOAD_CONNECTIONS)
    }

    pub fn auto_categorize(&self) -> bool {
        self.inner
            .auto_categorize
            .read()
            .map(|v| *v)
            .unwrap_or(DEFAULT_AUTO_CATEGORIZE_DOWNLOADS)
    }

    pub fn set_auto_categorize(&self, enabled: bool) {
        if let Ok(mut guard) = self.inner.auto_categorize.write() {
            *guard = enabled;
        }
        info!(
            auto_categorize = enabled,
            "updated automatic download folder categorization"
        );
    }

    /// Updates the configured parallel stream limit for new Kestrel Native transfers.
    pub async fn set_max_connections(&self, connections: u32) -> Result<u32, String> {
        let normalized = normalize_download_connections(connections);
        if let Ok(mut guard) = self.inner.max_connections.write() {
            *guard = normalized;
        }
        info!(
            max_connections = normalized,
            "updated max parallel download connections"
        );
        self.inner.wake_poll.notify_one();
        Ok(normalized)
    }

    pub fn set_speed_limit_bps(&self, limit_bps: u64) -> u64 {
        self.inner.native.set_speed_limit_bps(limit_bps);
        info!(limit_bps, "updated global Kestrel Native speed limit");
        limit_bps
    }

    pub fn set_max_concurrent(&self, max_concurrent: u32) -> u32 {
        let clamped = max_concurrent.clamp(1, 8);
        self.inner.native.set_max_concurrent(clamped);
        info!(
            max_concurrent = clamped,
            "updated max concurrent downloads queue limit"
        );
        self.inner.wake_poll.notify_one();
        clamped
    }

    pub fn post_download_action(&self) -> PostDownloadAction {
        self.inner
            .post_action
            .read()
            .map(|v| *v)
            .unwrap_or(PostDownloadAction::None)
    }

    pub fn set_post_download_action(&self, action: PostDownloadAction) -> PostDownloadAction {
        if let Ok(mut guard) = self.inner.post_action.write() {
            *guard = action;
        }
        info!(?action, "updated post-download queue completion action");
        action
    }

    pub fn cancel_post_download_action(&self) {
        self.inner.post_action_cancel.store(true, Ordering::SeqCst);
        if let Ok(mut guard) = self.inner.post_action.write() {
            *guard = PostDownloadAction::None;
        }
        if let Ok(guard) = self.inner.app_handle.read()
            && let Some(app) = guard.as_ref()
        {
            let _ = app.emit(
                POST_ACTION_COUNTDOWN_EVENT,
                PostActionCountdownEvent {
                    action: PostDownloadAction::None,
                    remaining_secs: 0,
                    active: false,
                },
            );
        }
        info!("cancelled post-download power action countdown");
    }

    pub async fn add_batch_downloads(
        &self,
        urls: Vec<String>,
        save_dir: Option<String>,
    ) -> BatchDownloadResult {
        let mut seen: HashSet<String> = HashSet::new();
        let mut added = 0usize;
        let mut skipped = 0usize;

        for raw in urls.into_iter().take(50) {
            let trimmed = raw.trim();
            if trimmed.is_empty() || !seen.insert(trimmed.to_string()) {
                continue;
            }
            let req = AddDownloadRequest {
                url: trimmed.to_string(),
                filename: None,
                save_dir: save_dir.clone(),
                cookies: None,
                user_agent: None,
                referer: None,
                force_engine: None,
                quality_preset: None,
            };
            if self.add_download(req).await.is_ok() {
                added += 1;
            } else {
                skipped += 1;
            }
        }

        BatchDownloadResult { added, skipped }
    }

    pub async fn compute_download_checksum(&self, id: &str) -> Result<DownloadChecksum, String> {
        let item = self
            .snapshot()
            .items
            .into_iter()
            .find(|entry| entry.id == id)
            .ok_or_else(|| "Download item not found.".to_string())?;
        if item.status != DownloadStatus::Complete {
            return Err("Checksums can only be computed for completed downloads.".to_string());
        }
        let path = PathBuf::from(&item.file_path);
        tokio::task::spawn_blocking(move || compute_file_checksums(&path))
            .await
            .map_err(|err| format!("Checksum worker panicked: {err}"))?
    }

    pub fn set_bridge_port(&self, port: u16) {
        if let Ok(mut guard) = self.inner.bridge_port.write() {
            *guard = port;
        }
    }

    pub fn bridge_token(&self) -> String {
        self.inner
            .bridge_token
            .read()
            .map(|guard| guard.clone())
            .unwrap_or_default()
    }

    /// Generates a new bridge token, updates in-memory auth state, and persists it to disk.
    pub fn regenerate_bridge_token(&self) -> Result<BridgeInfo, String> {
        let fresh = generate_bridge_token();
        save_bridge_token(&self.inner.bridge_token_path, &fresh)?;
        if let Ok(mut guard) = self.inner.bridge_token.write() {
            *guard = fresh;
        }
        info!("regenerated and persisted Kestrel bridge token");
        Ok(self.bridge_info())
    }

    pub fn subscribe(&self) -> broadcast::Receiver<DownloadsSnapshot> {
        self.inner.broadcast_tx.subscribe()
    }

    pub fn subscribe_extension_commands(&self) -> broadcast::Receiver<ExtensionCommand> {
        self.inner.extension_cmd_tx.subscribe()
    }

    pub fn register_extension_ws_client(&self) {
        self.inner
            .extension_ws_clients
            .fetch_add(1, Ordering::Relaxed);
    }

    pub fn unregister_extension_ws_client(&self) {
        let _ = self.inner.extension_ws_clients.try_update(
            Ordering::Relaxed,
            Ordering::Relaxed,
            |cur| Some(cur.saturating_sub(1)),
        );
    }

    pub fn has_extension_ws_client(&self) -> bool {
        self.inner.extension_ws_clients.load(Ordering::Relaxed) > 0
    }

    pub fn resolve_extension_ack(&self, ack: ExtensionCommandAck) {
        if let Ok(mut pending) = self.inner.pending_ext_acks.lock()
            && let Some(tx) = pending.remove(&ack.request_id)
        {
            let _ = tx.send(ack);
        }
    }

    /// Asks a connected Kestrel Chrome Extension over `/ws` to jump the active browser livestream
    /// (YouTube, Twitch, Facebook Live, etc.) back to the live edge.
    pub async fn request_extension_seek_to_live(&self, title: &str) -> Result<(), String> {
        if !self.has_extension_ws_client() {
            return Err("NO_EXTENSION_CLIENT".to_string());
        }

        let matched_tab_id = self.find_matching_media_tab(title).map(|tab| tab.tab_id);
        let request_id = Uuid::new_v4().to_string();
        let (tx, rx) = oneshot::channel();
        if let Ok(mut pending) = self.inner.pending_ext_acks.lock() {
            pending.insert(request_id.clone(), tx);
        }

        let clean_title = title.trim();
        let cmd = ExtensionCommand {
            kind: "kestrel:media-seek-to-live".to_string(),
            request_id: request_id.clone(),
            tab_id: matched_tab_id,
            title: (!clean_title.is_empty()).then(|| clean_title.to_string()),
        };

        if self.inner.extension_cmd_tx.send(cmd).is_err() {
            if let Ok(mut pending) = self.inner.pending_ext_acks.lock() {
                pending.remove(&request_id);
            }
            return Err("NO_EXTENSION_CLIENT".to_string());
        }

        match tokio::time::timeout(Duration::from_millis(1_500), rx).await {
            Ok(Ok(ack)) if ack.ok => Ok(()),
            Ok(Ok(ack)) => Err(ack.message.unwrap_or_else(|| {
                "Extension could not jump this livestream to live.".to_string()
            })),
            _ => {
                if let Ok(mut pending) = self.inner.pending_ext_acks.lock() {
                    pending.remove(&request_id);
                }
                Err("Kestrel Chrome Extension did not reply in time.".to_string())
            }
        }
    }

    pub fn bridge_info(&self) -> BridgeInfo {
        let port = self
            .inner
            .bridge_port
            .read()
            .map(|p| *p)
            .unwrap_or(DEFAULT_BRIDGE_PORT);
        BridgeInfo {
            bridge_url: format!("http://127.0.0.1:{port}"),
            ws_url: format!("ws://127.0.0.1:{port}/ws"),
            token: self.bridge_token(),
            port,
            aria2_ready: true,
            default_download_dir: self.default_download_dir().display().to_string(),
        }
    }

    pub fn snapshot(&self) -> DownloadsSnapshot {
        self.inner
            .snapshot
            .read()
            .map(|s| s.clone())
            .unwrap_or_default()
    }

    fn has_active_transfers(&self) -> bool {
        if self.inner.native.has_active_tasks() {
            return true;
        }
        let has_ytdlp = self
            .inner
            .ytdlp_tasks
            .lock()
            .map(|tasks| !tasks.is_empty())
            .unwrap_or(false);
        if has_ytdlp {
            return true;
        }
        self.inner
            .snapshot
            .read()
            .map(|snap| snap.active_count > 0)
            .unwrap_or(false)
    }

    /// Launches the reactive progress emitter loop for Kestrel Native Engine and `yt-dlp` streams.
    pub fn start_services(&self, app: AppHandle) {
        if let Ok(mut guard) = self.inner.app_handle.write() {
            *guard = Some(app.clone());
        }

        let manager = self.clone();
        let native_wake = self.inner.native.set_wake_notify();
        tauri::async_runtime::spawn(async move {
            manager.refresh_and_emit(&app, true).await;

            loop {
                let interval = if manager.has_active_transfers() {
                    ACTIVE_POLL_INTERVAL
                } else {
                    IDLE_POLL_INTERVAL
                };

                tokio::select! {
                    _ = tokio::time::sleep(interval) => {}
                    _ = manager.inner.wake_poll.notified() => {}
                    _ = native_wake.notified() => {
                        // Coalesce rapid chunk flushes into smooth ~200ms UI updates.
                        tokio::time::sleep(Duration::from_millis(200)).await;
                    }
                }

                manager.refresh_and_emit(&app, false).await;
            }
        });
    }

    pub async fn refresh_and_emit(&self, app: &AppHandle, force_emit: bool) {
        let mut combined_items: Vec<DownloadItem> = self.inner.native.list_items();

        if let Ok(yt_map) = self.inner.ytdlp_items.read() {
            combined_items.extend(
                yt_map
                    .values()
                    .filter(|item| item.status != DownloadStatus::Removed)
                    .cloned(),
            );
        }

        // Persist newly completed / errored transfers and include historical items from previous sessions.
        if let Ok(mut history_map) = self.inner.history_items.write() {
            merge_and_persist_history(&self.inner.history_path, &mut history_map, &combined_items);
            let live_ids: std::collections::HashSet<&str> =
                combined_items.iter().map(|i| i.id.as_str()).collect();
            let historical: Vec<DownloadItem> = history_map
                .values()
                .filter(|item| !live_ids.contains(item.id.as_str()))
                .cloned()
                .collect();
            combined_items.extend(historical);
        }

        combined_items.sort_by_key(|item| std::cmp::Reverse(item.created_at_ms));

        let snapshot = build_snapshot(combined_items, true, None);

        let changed = self
            .inner
            .snapshot
            .write()
            .map(|mut slot| {
                let is_different = *slot != snapshot;
                *slot = snapshot.clone();
                is_different
            })
            .unwrap_or(true);

        if force_emit || changed {
            let _ = self.inner.broadcast_tx.send(snapshot.clone());
            let _ = app.emit(DOWNLOADS_PROGRESS_EVENT, &snapshot);
        }

        // Trigger one-shot cancellable post-download power countdown ONLY when active queue drains
        // to 0 AND at least one transfer genuinely completed on this transition (never on Pause/Cancel).
        let completed_count = snapshot
            .items
            .iter()
            .filter(|item| item.status == DownloadStatus::Complete)
            .count();
        let prev_active = self
            .inner
            .prev_active_count
            .swap(snapshot.active_count, Ordering::AcqRel);
        let prev_completed = self
            .inner
            .prev_completed_count
            .swap(completed_count, Ordering::AcqRel);
        if prev_active > 0 && snapshot.active_count == 0 && completed_count > prev_completed {
            let armed = self.post_download_action();
            if armed != PostDownloadAction::None {
                self.set_post_download_action(PostDownloadAction::None);
                self.spawn_post_action_countdown(app.clone(), armed);
            }
        }
    }

    fn spawn_post_action_countdown(&self, app: AppHandle, action: PostDownloadAction) {
        let cancel_flag = Arc::clone(&self.inner.post_action_cancel);
        cancel_flag.store(false, Ordering::SeqCst);

        tauri::async_runtime::spawn(async move {
            for remaining in (1..=POST_ACTION_COUNTDOWN_SECS).rev() {
                if cancel_flag.load(Ordering::SeqCst) {
                    return;
                }
                let _ = app.emit(
                    POST_ACTION_COUNTDOWN_EVENT,
                    PostActionCountdownEvent {
                        action,
                        remaining_secs: remaining,
                        active: true,
                    },
                );
                tokio::time::sleep(Duration::from_secs(1)).await;
            }

            if cancel_flag.load(Ordering::SeqCst) {
                return;
            }

            let _ = app.emit(
                POST_ACTION_COUNTDOWN_EVENT,
                PostActionCountdownEvent {
                    action,
                    remaining_secs: 0,
                    active: false,
                },
            );
            info!(?action, "executing post-download power action");
            if let Err(err) = platform::execute_power_action(action.as_str()) {
                warn!(?action, error = %err, "post-download power action failed");
            }
        });
    }

    pub async fn add_download(&self, req: AddDownloadRequest) -> Result<DownloadItem, String> {
        let parsed_url = validate_download_url(&req.url)?;

        let sanitized_name = req.filename.as_deref().and_then(sanitize_filename);
        let fallback_name = sanitized_name
            .clone()
            .unwrap_or_else(|| infer_filename_from_url(&parsed_url));

        let engine = req.force_engine.unwrap_or_else(|| {
            if is_video_platform_url(&parsed_url) {
                DownloadEngine::YtDlp
            } else {
                DownloadEngine::Aria2
            }
        });

        let save_dir = match req
            .save_dir
            .as_deref()
            .map(str::trim)
            .filter(|v| !v.is_empty())
        {
            Some(explicit) => PathBuf::from(explicit),
            None => resolve_target_save_dir(
                &self.default_download_dir(),
                self.auto_categorize(),
                &fallback_name,
                engine,
                req.quality_preset.as_deref(),
            ),
        };
        if let Err(err) = fs::create_dir_all(&save_dir) {
            warn!(dir = %save_dir.display(), error = %err, "failed to create download destination directory");
        }

        let item = match engine {
            DownloadEngine::Aria2 => {
                self.start_native_download(
                    parsed_url.as_str(),
                    &save_dir,
                    sanitized_name.as_deref(),
                    &fallback_name,
                    req.cookies.as_deref(),
                    req.user_agent.as_deref(),
                    req.referer.as_deref(),
                    false,
                )
                .await?
            }
            DownloadEngine::YtDlp => self.start_ytdlp_download(
                parsed_url.as_str(),
                &save_dir,
                sanitized_name.as_deref(),
                &fallback_name,
                req.cookies.as_deref(),
                req.user_agent.as_deref(),
                req.referer.as_deref(),
                req.quality_preset.as_deref(),
            )?,
        };

        self.inner.wake_poll.notify_one();
        Ok(item)
    }

    #[allow(clippy::too_many_arguments)]
    async fn start_native_download(
        &self,
        url: &str,
        save_dir: &Path,
        out_filename: Option<&str>,
        fallback_filename: &str,
        cookies: Option<&str>,
        user_agent: Option<&str>,
        referer: Option<&str>,
        resume_existing: bool,
    ) -> Result<DownloadItem, String> {
        let max_connections = self.max_connections();
        let item = self
            .inner
            .native
            .add_download(NativeAddParams {
                url: url.to_string(),
                save_dir: save_dir.to_path_buf(),
                explicit_filename: out_filename.map(ToString::to_string),
                fallback_filename: fallback_filename.to_string(),
                cookies: cookies.map(ToString::to_string),
                user_agent: user_agent.map(ToString::to_string),
                referer: referer.map(ToString::to_string),
                max_connections,
                resume_existing,
            })
            .await?;

        info!(
            id = %item.id,
            filename = %item.filename,
            max_connections,
            "queued Kestrel Native multi-segment download"
        );
        Ok(item)
    }

    #[allow(clippy::too_many_arguments)]
    fn start_ytdlp_download(
        &self,
        url: &str,
        save_dir: &Path,
        out_filename: Option<&str>,
        fallback_filename: &str,
        cookies: Option<&str>,
        user_agent: Option<&str>,
        referer: Option<&str>,
        quality_preset: Option<&str>,
    ) -> Result<DownloadItem, String> {
        let app = self
            .inner
            .app_handle
            .read()
            .ok()
            .and_then(|g| g.clone())
            .ok_or_else(|| "application handle not initialized".to_string())?;

        let id = format!("ytdlp-{}", Uuid::new_v4().simple());
        let created_at_ms = now_ms();
        let file_path = save_dir.join(fallback_filename).display().to_string();
        let initial_item = DownloadItem {
            id: id.clone(),
            gid: None,
            engine: DownloadEngine::YtDlp,
            url: url.to_string(),
            filename: fallback_filename.to_string(),
            save_dir: save_dir.display().to_string(),
            file_path,
            total_bytes: 0,
            completed_bytes: 0,
            speed_bytes_per_sec: 0,
            progress: 0.0,
            eta_seconds: None,
            connections: 1,
            max_connections: 1,
            status: DownloadStatus::Active,
            phase: Some("connecting".to_string()),
            phase_label: Some("Resolving media streams...".to_string()),
            num_pieces: 0,
            completed_pieces: 0,
            piece_length: 0,
            chunk_map: Vec::new(),
            error_message: None,
            created_at_ms,
            completed_at_ms: None,
            duration_secs: None,
        };

        if let Ok(mut map) = self.inner.ytdlp_items.write() {
            map.insert(id.clone(), initial_item.clone());
        }

        let resolved_ffmpeg = resolve_ffmpeg_location();
        let ffmpeg_present = resolved_ffmpeg.is_some();
        let args = build_ytdlp_args(
            url,
            save_dir,
            out_filename,
            cookies,
            user_agent,
            referer,
            resolved_ffmpeg.as_ref().map(|f| f.dir.as_path()),
            quality_preset,
        );

        let inner_for_line = Arc::clone(&self.inner);
        let id_for_line = id.clone();
        let stream_counter = Arc::new(AtomicUsize::new(0));
        let inner_for_done = Arc::clone(&self.inner);
        let id_for_done = id.clone();

        let task_handle = spawn_ytdlp(
            &app,
            args,
            move |line| {
                if line.trim().starts_with("[download] Destination:") {
                    stream_counter.fetch_add(1, Ordering::Relaxed);
                }
                let seen_streams = stream_counter.load(Ordering::Relaxed);
                if let Some((phase, phase_label)) = parse_ytdlp_phase_line(line, seen_streams)
                    && let Ok(mut map) = inner_for_line.ytdlp_items.write()
                    && let Some(item) = map.get_mut(&id_for_line)
                {
                    item.phase = Some(phase.clone());
                    item.phase_label = Some(phase_label);
                    if phase == "merging" {
                        item.speed_bytes_per_sec = 0;
                        item.eta_seconds = None;
                        item.progress = item.progress.max(99.0);
                    }
                }
                if let Some(dest) = parse_ytdlp_destination_line(line) {
                    let dest_path = PathBuf::from(&dest);
                    if let Ok(mut dests) = inner_for_line.ytdlp_destinations.lock() {
                        let list = dests.entry(id_for_line.clone()).or_default();
                        if !list.contains(&dest_path) {
                            list.push(dest_path);
                        }
                    }
                    if let Ok(mut map) = inner_for_line.ytdlp_items.write()
                        && let Some(item) = map.get_mut(&id_for_line)
                    {
                        item.file_path = dest.clone();
                        if let Some(name) = Path::new(&dest).file_name().and_then(|n| n.to_str()) {
                            item.filename = name.to_string();
                        }
                    }
                }
                if let Some(prog) = parse_ytdlp_progress_line(line)
                    && let Ok(mut map) = inner_for_line.ytdlp_items.write()
                    && let Some(item) = map.get_mut(&id_for_line)
                {
                    item.progress = prog.percent;
                    if let Some(total) = prog.total_bytes {
                        item.total_bytes = total;
                        item.completed_bytes =
                            ((total as f64) * (prog.percent / 100.0)).round() as u64;
                    }
                    if let Some(speed) = prog.speed_bytes_per_sec {
                        item.speed_bytes_per_sec = speed;
                    }
                    item.eta_seconds = prog.eta_seconds;
                    item.status = DownloadStatus::Active;
                    if item.phase.as_deref() == Some("connecting") || item.phase.is_none() {
                        item.phase = Some("downloading_video".to_string());
                        item.phase_label = Some("Downloading media stream".to_string());
                    }
                }
            },
            move |outcome| {
                if let Ok(mut tasks) = inner_for_done.ytdlp_tasks.lock() {
                    tasks.remove(&id_for_done);
                }
                if let Ok(mut map) = inner_for_done.ytdlp_items.write()
                    && let Some(item) = map.get_mut(&id_for_done)
                {
                    item.speed_bytes_per_sec = 0;
                    item.eta_seconds = None;
                    match outcome {
                        Ok(()) => {
                            if let Ok(mut dests) = inner_for_done.ytdlp_destinations.lock() {
                                dests.remove(&id_for_done);
                            }
                            let done_ms = now_ms();
                            item.status = DownloadStatus::Complete;
                            item.progress = 100.0;
                            item.phase = Some("complete".to_string());
                            item.phase_label = Some("Merged & ready".to_string());
                            if item.total_bytes > 0 {
                                item.completed_bytes = item.total_bytes;
                            }
                            item.error_message = None;
                            item.completed_at_ms = Some(done_ms);
                            if item.created_at_ms > 0 {
                                item.duration_secs = Some(
                                    (done_ms.saturating_sub(item.created_at_ms) / 1000).max(1),
                                );
                            }
                        }
                        Err(err) => {
                            if item.status != DownloadStatus::Removed {
                                item.status = DownloadStatus::Error;
                                item.phase = Some("error".to_string());
                                item.phase_label = Some("Download failed".to_string());
                                item.error_message = Some(err);
                            }
                        }
                    }
                }
                inner_for_done.wake_poll.notify_one();
            },
        )?;

        if let Ok(mut tasks) = self.inner.ytdlp_tasks.lock() {
            tasks.insert(id.clone(), task_handle);
        }

        info!(
            id = %id,
            url = %url,
            ffmpeg_present,
            "started yt-dlp video download"
        );
        Ok(initial_item)
    }

    pub async fn get_download_details(&self, id: &str) -> Result<DownloadTransferDetails, String> {
        let snapshot = self.snapshot();
        let item = snapshot
            .items
            .iter()
            .find(|entry| entry.id == id)
            .cloned()
            .ok_or_else(|| "Download item not found.".to_string())?;

        let servers = if item.engine == DownloadEngine::Aria2
            && matches!(
                item.status,
                DownloadStatus::Active | DownloadStatus::Paused | DownloadStatus::Queued
            ) {
            self.inner.native.get_servers(&item.id)
        } else {
            Vec::new()
        };

        let assembly_mode = match item.engine {
            DownloadEngine::Aria2 => {
                "Direct-offset Rust I/O · work-stealing segments assemble in place (0 ms merge)"
                    .to_string()
            }
            DownloadEngine::YtDlp => {
                "Adaptive streams · FFmpeg muxes video + audio upon completion".to_string()
            }
        };

        let phase = item
            .phase
            .clone()
            .unwrap_or_else(|| format!("{:?}", item.status).to_ascii_lowercase());
        let phase_label = item
            .phase_label
            .clone()
            .unwrap_or_else(|| match item.status {
                DownloadStatus::Complete => "Complete".to_string(),
                DownloadStatus::Paused => "Paused".to_string(),
                DownloadStatus::Error => "Error".to_string(),
                DownloadStatus::Queued => "Queued".to_string(),
                DownloadStatus::Active => "Downloading".to_string(),
                DownloadStatus::Removed => "Removed".to_string(),
            });

        let active_connections = if !servers.is_empty() {
            servers.len() as u32
        } else {
            item.connections
        };

        Ok(DownloadTransferDetails {
            id: item.id,
            engine: item.engine,
            status: item.status,
            phase,
            phase_label,
            assembly_mode,
            active_connections,
            max_connections: if item.max_connections > 0 {
                item.max_connections
            } else if item.engine == DownloadEngine::Aria2 {
                self.max_connections()
            } else {
                1
            },
            num_pieces: item.num_pieces,
            completed_pieces: item.completed_pieces,
            piece_length: item.piece_length,
            chunk_map: item.chunk_map,
            servers,
        })
    }

    pub async fn pause_download(&self, id: &str) -> Result<(), String> {
        if id.starts_with("ytdlp-") {
            return Err(
                "yt-dlp streams cannot be paused mid-stream; cancel and restart with --continue."
                    .to_string(),
            );
        }
        self.inner.native.pause(id).await?;
        self.inner.wake_poll.notify_one();
        Ok(())
    }

    pub async fn resume_download(&self, id: &str) -> Result<(), String> {
        if id.starts_with("ytdlp-") {
            return Err("yt-dlp stream resume is not supported for active handles.".to_string());
        }
        if self.inner.native.resume(id).await.is_err() {
            // If the item was persisted from a previous session, re-attach directly to its
            // `.kestrel.part` + `.kestrel.state` on disk.
            let historical = self
                .snapshot()
                .items
                .into_iter()
                .find(|entry| entry.id == id)
                .ok_or_else(|| "Download item not found.".to_string())?;
            let save_dir = if !historical.save_dir.trim().is_empty() {
                PathBuf::from(&historical.save_dir)
            } else {
                self.default_download_dir()
            };
            self.remove_from_history(id);
            let _ = self
                .inner
                .native
                .refresh_url(
                    id,
                    &historical.url,
                    &save_dir,
                    &historical.filename,
                    None,
                    None,
                    None,
                    self.max_connections(),
                )
                .await?;
        }
        self.inner.wake_poll.notify_one();
        Ok(())
    }

    pub async fn cancel_download(&self, id: &str) -> Result<(), String> {
        // Snapshot metadata BEFORE removing from live/history maps so we can clean fragments cleanly.
        let existing_item = if id.starts_with("ytdlp-") {
            self.inner
                .ytdlp_items
                .read()
                .ok()
                .and_then(|map| map.get(id).cloned())
        } else {
            self.inner
                .history_items
                .read()
                .ok()
                .and_then(|map| map.get(id).cloned())
        }
        .or_else(|| {
            self.snapshot()
                .items
                .into_iter()
                .find(|entry| entry.id == id)
        });

        if id.starts_with("ytdlp-") {
            if let Ok(mut tasks) = self.inner.ytdlp_tasks.lock()
                && let Some(mut handle) = tasks.remove(id)
            {
                handle.cancel();
            }
            if let Ok(mut map) = self.inner.ytdlp_items.write() {
                map.remove(id);
            }
            let mut tracked_paths = self
                .inner
                .ytdlp_destinations
                .lock()
                .ok()
                .and_then(|mut map| map.remove(id))
                .unwrap_or_default();

            if let Some(item) = existing_item.as_ref()
                && item.status != DownloadStatus::Complete
            {
                if !item.file_path.trim().is_empty() {
                    let p = PathBuf::from(&item.file_path);
                    if !tracked_paths.contains(&p) {
                        tracked_paths.push(p);
                    }
                }
                let save_dir = if !item.save_dir.trim().is_empty() {
                    PathBuf::from(&item.save_dir)
                } else {
                    self.default_download_dir()
                };
                if !tracked_paths.is_empty() {
                    // Wait briefly for yt-dlp/ffmpeg child process to release Windows file handles.
                    tokio::time::sleep(Duration::from_millis(200)).await;
                    let _ = tokio::task::spawn_blocking(move || {
                        cleanup_ytdlp_cancel_artifacts(&save_dir, &tracked_paths);
                    })
                    .await;
                }
            }
        } else {
            self.inner.native.remove(id, true).await;
            // Clean orphaned `.kestrel.part`/`.kestrel.state` for historical paused/errored items.
            if let Some(item) = existing_item.as_ref()
                && item.status != DownloadStatus::Complete
                && !item.file_path.trim().is_empty()
            {
                let path = PathBuf::from(&item.file_path);
                let _ = tokio::task::spawn_blocking(move || {
                    crate::download::native::remove_partial_artifacts_with_retry(&path);
                })
                .await;
            }
        }

        if let Ok(mut history) = self.inner.history_items.write()
            && history.remove(id).is_some()
        {
            let mut ordered: Vec<DownloadItem> = history.values().cloned().collect();
            ordered.sort_by_key(|item| std::cmp::Reverse(item.created_at_ms));
            let _ = save_history(&self.inner.history_path, &ordered);
        }

        self.inner.wake_poll.notify_one();
        Ok(())
    }

    /// Arms Kestrel to capture the next intercepted Chrome download as a fresh replacement URL
    /// for `id`, preserving its existing partial file and `.aria2` control state on disk.
    pub fn arm_url_refresh(&self, id: &str) -> Result<PendingUrlRefresh, String> {
        let item = self
            .snapshot()
            .items
            .into_iter()
            .find(|entry| entry.id == id)
            .ok_or_else(|| "Download item not found.".to_string())?;

        if item.status == DownloadStatus::Complete {
            return Err("Completed downloads do not need a refreshed URL.".to_string());
        }

        let armed = PendingUrlRefresh {
            id: item.id,
            filename: item.filename,
            old_url: item.url,
            save_dir: item.save_dir,
            armed_at_ms: now_ms(),
        };
        if let Ok(mut guard) = self.inner.pending_url_refresh.write() {
            *guard = Some(armed.clone());
        }
        info!(id = %armed.id, filename = %armed.filename, "armed Chrome capture for expired URL refresh");
        Ok(armed)
    }

    pub fn cancel_url_refresh(&self) {
        if let Ok(mut guard) = self.inner.pending_url_refresh.write() {
            *guard = None;
        }
    }

    pub fn pending_url_refresh(&self) -> Option<PendingUrlRefresh> {
        let now = now_ms();
        let mut guard = self.inner.pending_url_refresh.write().ok()?;
        if let Some(ref armed) = *guard
            && now.saturating_sub(armed.armed_at_ms) > URL_REFRESH_ARM_TTL_MS
        {
            *guard = None;
            return None;
        }
        guard.clone()
    }

    /// If Kestrel is currently armed to refresh an expired download URL, consumes that armed slot
    /// and resumes the existing partial file using the freshly captured Chrome URL & cookies.
    pub async fn try_consume_url_refresh(
        &self,
        req: &InterceptDownloadRequest,
    ) -> Option<Result<DownloadItem, String>> {
        let armed = self.pending_url_refresh()?;
        self.cancel_url_refresh();
        Some(
            self.refresh_download_url(RefreshDownloadUrlRequest {
                id: armed.id,
                new_url: req.url.clone(),
                cookies: req.cookies.clone(),
                user_agent: req.user_agent.clone(),
                referer: req.referer.clone(),
            })
            .await,
        )
    }

    /// Replaces an expired/failed download URL while resuming from the existing partial file
    /// (and `.aria2` control map) on disk instead of starting over from 0%.
    pub async fn refresh_download_url(
        &self,
        req: RefreshDownloadUrlRequest,
    ) -> Result<DownloadItem, String> {
        let parsed_url = validate_download_url(&req.new_url)?;
        let existing = self
            .snapshot()
            .items
            .into_iter()
            .find(|entry| entry.id == req.id)
            .ok_or_else(|| "Download item not found.".to_string())?;

        if existing.status == DownloadStatus::Complete {
            return Err("This transfer is already complete.".to_string());
        }

        let save_dir = if !existing.save_dir.trim().is_empty() {
            PathBuf::from(&existing.save_dir)
        } else if let Some(parent) = Path::new(&existing.file_path).parent()
            && !parent.as_os_str().is_empty()
        {
            parent.to_path_buf()
        } else {
            self.default_download_dir()
        };

        let existing_filename = Path::new(&existing.file_path)
            .file_name()
            .and_then(|n| n.to_str())
            .filter(|n| !n.trim().is_empty())
            .unwrap_or(&existing.filename)
            .to_string();

        let new_item = match existing.engine {
            DownloadEngine::Aria2 => {
                self.remove_from_history(&existing.id);
                self.inner
                    .native
                    .refresh_url(
                        &existing.id,
                        parsed_url.as_str(),
                        &save_dir,
                        &existing_filename,
                        req.cookies,
                        req.user_agent,
                        req.referer,
                        self.max_connections(),
                    )
                    .await?
            }
            DownloadEngine::YtDlp => {
                if let Ok(mut tasks) = self.inner.ytdlp_tasks.lock()
                    && let Some(mut handle) = tasks.remove(&existing.id)
                {
                    handle.cancel();
                }
                if let Ok(mut map) = self.inner.ytdlp_items.write() {
                    map.remove(&existing.id);
                }
                self.remove_from_history(&existing.id);

                self.start_ytdlp_download(
                    parsed_url.as_str(),
                    &save_dir,
                    Some(&existing_filename),
                    &existing_filename,
                    req.cookies.as_deref(),
                    req.user_agent.as_deref(),
                    req.referer.as_deref(),
                    None,
                )?
            }
        };

        self.cancel_url_refresh();
        self.inner.wake_poll.notify_one();

        if let Ok(guard) = self.inner.app_handle.read()
            && let Some(app) = guard.as_ref()
        {
            let _ = app.emit(
                DOWNLOAD_URL_REFRESHED_EVENT,
                serde_json::json!({
                    "oldId": existing.id,
                    "newId": new_item.id,
                    "filename": new_item.filename,
                    "url": new_item.url,
                }),
            );
        }

        info!(
            old_id = %existing.id,
            new_id = %new_item.id,
            filename = %new_item.filename,
            "refreshed expired download URL and resumed transfer"
        );
        Ok(new_item)
    }

    fn remove_from_history(&self, id: &str) {
        if let Ok(mut history) = self.inner.history_items.write()
            && history.remove(id).is_some()
        {
            let mut ordered: Vec<DownloadItem> = history.values().cloned().collect();
            ordered.sort_by_key(|item| std::cmp::Reverse(item.created_at_ms));
            let _ = save_history(&self.inner.history_path, &ordered);
        }
    }

    /// Clears all completed and errored items from both live engines and persisted `history.json`,
    /// preserving any paused transfers so they remain resumable.
    pub async fn clear_completed(&self) -> Result<usize, String> {
        let mut removed_count = 0usize;
        if let Ok(mut history) = self.inner.history_items.write() {
            let before = history.len();
            history.retain(|_, item| item.status == DownloadStatus::Paused);
            removed_count += before.saturating_sub(history.len());
            let mut remaining: Vec<DownloadItem> = history.values().cloned().collect();
            remaining.sort_by_key(|item| std::cmp::Reverse(item.created_at_ms));
            save_history(&self.inner.history_path, &remaining)?;
        }
        if let Ok(mut yt_map) = self.inner.ytdlp_items.write() {
            let before = yt_map.len();
            yt_map.retain(|_, item| {
                !matches!(
                    item.status,
                    DownloadStatus::Complete | DownloadStatus::Error | DownloadStatus::Removed
                )
            });
            removed_count = removed_count.max(before.saturating_sub(yt_map.len()));
        }
        self.inner.native.purge_finished();
        self.inner.wake_poll.notify_one();
        Ok(removed_count)
    }

    pub fn open_download_folder(&self, id: Option<&str>) -> Result<(), String> {
        let target_path = if let Some(target_id) = id {
            let snapshot = self.snapshot();
            snapshot
                .items
                .iter()
                .find(|item| item.id == target_id)
                .map(|item| {
                    let file_path = PathBuf::from(&item.file_path);
                    if file_path.exists() {
                        return file_path;
                    }
                    let save_dir = PathBuf::from(&item.save_dir);
                    if !item.save_dir.trim().is_empty() && save_dir.exists() {
                        return save_dir;
                    }
                    self.default_download_dir()
                })
                .unwrap_or_else(|| self.default_download_dir())
        } else {
            self.default_download_dir()
        };

        platform::open_in_file_manager(&target_path)
    }

    pub fn open_downloaded_file(&self, id: &str) -> Result<(), String> {
        let snapshot = self.snapshot();
        let item = snapshot
            .items
            .iter()
            .find(|entry| entry.id == id)
            .ok_or_else(|| "Download item not found.".to_string())?;
        let file_path = PathBuf::from(&item.file_path);
        platform::open_file_default(&file_path)
    }

    /// Soft-deletes a downloaded file into the OS Recycle Bin and removes the record from Kestrel's queue/history.
    pub async fn delete_downloaded_file(&self, id: &str) -> Result<bool, String> {
        let maybe_path = self
            .snapshot()
            .items
            .into_iter()
            .find(|entry| entry.id == id)
            .map(|entry| PathBuf::from(entry.file_path));

        let mut moved_to_trash = false;
        if let Some(path) = maybe_path
            && path.is_file()
        {
            if crate::uninstaller::safety::is_blocked_fs_path(&path.to_string_lossy()) {
                return Err(format!(
                    "Refused to delete protected system path: {}",
                    path.display()
                ));
            }
            trash::delete(&path).map_err(|err| {
                format!("Failed to move {} to Recycle Bin: {err}", path.display())
            })?;
            moved_to_trash = true;
        }

        self.cancel_download(id).await?;
        Ok(moved_to_trash)
    }

    /// Validates an incoming download intercept (from Chrome Extension or Island drop/paste),
    /// queues it in `AppState`, and springs the Dynamic Island open for IDM-style confirmation.
    pub fn stage_intercept(
        &self,
        req: InterceptDownloadRequest,
    ) -> Result<PendingIntercept, String> {
        let parsed_url = validate_download_url(&req.url)?;
        let filename = req
            .filename
            .as_deref()
            .and_then(sanitize_filename)
            .unwrap_or_else(|| infer_filename_from_url(&parsed_url));
        let host = parsed_url.host_str().unwrap_or("unknown").to_string();
        let engine = if is_video_platform_url(&parsed_url) {
            DownloadEngine::YtDlp
        } else {
            DownloadEngine::Aria2
        };

        let target_save_dir = resolve_target_save_dir(
            &self.default_download_dir(),
            self.auto_categorize(),
            &filename,
            engine,
            None,
        );
        let intercept = PendingIntercept {
            id: format!("icpt-{}", Uuid::new_v4().simple()),
            url: parsed_url.to_string(),
            filename,
            host,
            file_size_bytes: req.file_size_bytes.filter(|&size| size > 0),
            engine,
            save_dir: target_save_dir.display().to_string(),
            source: req
                .source
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "browser".to_string()),
            cookies: req.cookies,
            user_agent: req.user_agent,
            referer: req.referer,
        };

        if let Ok(guard) = self.inner.app_handle.read()
            && let Some(app) = guard.as_ref()
        {
            let queue = app
                .state::<AppState>()
                .push_pending_intercept(intercept.clone());
            island::present_download_intercept(app, &queue);
        }

        info!(
            id = %intercept.id,
            filename = %intercept.filename,
            source = %intercept.source,
            "staged download intercept for Dynamic Island confirmation"
        );
        Ok(intercept)
    }

    /// Ingests a file that Chrome finished downloading natively (for browser-session-bound or
    /// `blob:` downloads like Gemini chat exports): moves it into Kestrel's auto-categorized
    /// folder (`Documents/`, `Compressed/`, `Images/`, etc.), persists it to `history.json`,
    /// and emits a snapshot update so Dynamic Island surfaces the completed toast right away.
    pub async fn ingest_browser_download(
        &self,
        req: BrowserCompletedDownloadRequest,
    ) -> Result<(DownloadItem, bool), String> {
        let raw_path = req.file_path.trim();
        if raw_path.is_empty() {
            return Err("Missing downloaded file path.".to_string());
        }
        let src_path = PathBuf::from(raw_path);
        if crate::uninstaller::safety::is_blocked_fs_path(&src_path.to_string_lossy()) {
            return Err(format!(
                "Refused to touch protected system path: {}",
                src_path.display()
            ));
        }
        if !src_path.is_file() {
            return Err(format!(
                "Downloaded file not found on disk: {}",
                src_path.display()
            ));
        }

        let raw_name = req
            .filename
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .or_else(|| src_path.file_name().and_then(|n| n.to_str()))
            .unwrap_or("download");
        let filename = sanitize_filename(raw_name).unwrap_or_else(|| "download".to_string());

        let target_dir = resolve_target_save_dir(
            &self.default_download_dir(),
            self.auto_categorize(),
            &filename,
            DownloadEngine::Aria2,
            None,
        );
        std::fs::create_dir_all(&target_dir).map_err(|err| {
            format!(
                "Failed creating target folder {}: {err}",
                target_dir.display()
            )
        })?;

        let src_parent = src_path.parent().unwrap_or_else(|| Path::new(""));
        let already_in_target = paths_refer_to_same_dir(src_parent, &target_dir);

        let (final_path, moved) = if already_in_target {
            (src_path.clone(), false)
        } else {
            let dest = allocate_non_colliding_path(&target_dir, &filename);
            let src_move = src_path.clone();
            let dst_move = dest.clone();
            tokio::task::spawn_blocking(move || {
                move_downloaded_file_with_retry(&src_move, &dst_move)
            })
            .await
            .map_err(|err| format!("File move task failed: {err}"))??;
            (dest, true)
        };

        let final_filename = final_path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or(&filename)
            .to_string();
        let size_bytes = std::fs::metadata(&final_path)
            .map(|m| m.len())
            .ok()
            .or(req.file_size_bytes.filter(|&s| s > 0))
            .unwrap_or(0);

        let now = now_ms();
        let item = DownloadItem {
            id: format!("browser-{}", Uuid::new_v4().simple()),
            gid: None,
            engine: DownloadEngine::Aria2,
            url: req
                .url
                .map(|u| u.trim().to_string())
                .filter(|u| !u.is_empty())
                .unwrap_or_else(|| "chrome://downloads".to_string()),
            filename: final_filename,
            save_dir: target_dir.display().to_string(),
            file_path: final_path.display().to_string(),
            total_bytes: size_bytes,
            completed_bytes: size_bytes,
            speed_bytes_per_sec: 0,
            progress: 100.0,
            eta_seconds: None,
            connections: 0,
            max_connections: 0,
            status: DownloadStatus::Complete,
            phase: Some("complete".to_string()),
            phase_label: Some(if moved {
                "Organized from Chrome".to_string()
            } else {
                "Downloaded in Chrome".to_string()
            }),
            num_pieces: 0,
            completed_pieces: 0,
            piece_length: 0,
            chunk_map: Vec::new(),
            error_message: None,
            created_at_ms: now,
            completed_at_ms: Some(now),
            duration_secs: Some(0),
        };

        if let Ok(mut history_map) = self.inner.history_items.write() {
            history_map.insert(item.id.clone(), item.clone());
            let mut ordered: Vec<DownloadItem> = history_map.values().cloned().collect();
            ordered.sort_by_key(|entry| std::cmp::Reverse(entry.created_at_ms));
            let _ = save_history(&self.inner.history_path, &ordered);
        }

        // Refresh snapshot immediately so both Dashboard and Island observe the new completed item.
        let maybe_app = self
            .inner
            .app_handle
            .read()
            .ok()
            .and_then(|guard| guard.as_ref().cloned());
        if let Some(app) = maybe_app {
            self.refresh_and_emit(&app, true).await;
        } else {
            let mut combined: Vec<DownloadItem> = self.inner.native.list_items();
            if let Ok(history_map) = self.inner.history_items.read() {
                let live_ids: std::collections::HashSet<&str> =
                    combined.iter().map(|i| i.id.as_str()).collect();
                let historical: Vec<DownloadItem> = history_map
                    .values()
                    .filter(|h| !live_ids.contains(h.id.as_str()))
                    .cloned()
                    .collect();
                combined.extend(historical);
            }
            combined.sort_by_key(|entry| std::cmp::Reverse(entry.created_at_ms));
            let snap = build_snapshot(combined, true, None);
            if let Ok(mut slot) = self.inner.snapshot.write() {
                *slot = snap;
            }
            self.inner.wake_poll.notify_one();
        }

        info!(
            id = %item.id,
            filename = %item.filename,
            save_dir = %item.save_dir,
            moved,
            source = req.source.as_deref().unwrap_or("Chrome"),
            "ingested browser-completed download into Kestrel"
        );
        Ok((item, moved))
    }

    /// Records or removes an active browser media tab reported by the Chrome Extension.
    pub fn record_media_tab(&self, report: MediaTabReport) {
        if let Ok(mut tabs) = self.inner.media_tabs.write() {
            if report.removed || report.url.trim().is_empty() {
                tabs.remove(&report.tab_id);
                return;
            }
            tabs.insert(
                report.tab_id,
                TrackedMediaTab {
                    report,
                    updated_at_ms: now_ms(),
                },
            );
            // Keep memory bounded if many tabs open/close.
            if tabs.len() > 24
                && let Some(oldest_id) = tabs
                    .iter()
                    .min_by_key(|(_, entry)| entry.updated_at_ms)
                    .map(|(id, _)| *id)
            {
                tabs.remove(&oldest_id);
            }
        }
    }

    /// Finds the best matching browser media tab for an SMTC media title (exact/substring title match
    /// first, then most recently audible tab).
    pub fn find_matching_media_tab(&self, title: &str) -> Option<MediaTabReport> {
        let tabs = self.inner.media_tabs.read().ok()?;
        let normalized_title = title.trim().to_lowercase();

        if !normalized_title.is_empty()
            && let Some(matched) = tabs
                .values()
                .filter(|entry| {
                    let tab_title = entry.report.title.trim().to_lowercase();
                    !tab_title.is_empty()
                        && (tab_title.contains(&normalized_title)
                            || normalized_title.contains(&tab_title))
                })
                .max_by_key(|entry| (entry.report.audible, entry.updated_at_ms))
        {
            return Some(matched.report.clone());
        }

        tabs.values()
            .filter(|entry| entry.report.audible)
            .max_by_key(|entry| entry.updated_at_ms)
            .or_else(|| tabs.values().max_by_key(|entry| entry.updated_at_ms))
            .map(|entry| entry.report.clone())
    }

    pub fn shutdown(&self) {
        if let Ok(mut tasks) = self.inner.ytdlp_tasks.lock() {
            for (_, mut handle) in tasks.drain() {
                handle.cancel();
            }
        }
        self.inner.native.shutdown();
        let paused_or_finished = self.inner.native.list_items();
        if let Ok(mut history_map) = self.inner.history_items.write() {
            merge_and_persist_history(
                &self.inner.history_path,
                &mut history_map,
                &paused_or_finished,
            );
        }
    }
}

pub fn build_snapshot(
    items: Vec<DownloadItem>,
    aria2_ready: bool,
    aria2_error: Option<String>,
) -> DownloadsSnapshot {
    let mut active_count = 0usize;
    let mut total_speed = 0u64;
    let mut active_total_bytes = 0u64;
    let mut active_completed_bytes = 0u64;
    let mut progress_sum = 0.0f64;

    let mut primary_item: Option<DownloadItem> = None;

    for item in &items {
        if item.status == DownloadStatus::Active || item.status == DownloadStatus::Queued {
            active_count += 1;
            total_speed = total_speed.saturating_add(item.speed_bytes_per_sec);
            active_total_bytes = active_total_bytes.saturating_add(item.total_bytes);
            active_completed_bytes = active_completed_bytes.saturating_add(item.completed_bytes);
            progress_sum += item.progress;

            let replace_primary = match &primary_item {
                None => true,
                Some(current) => item.speed_bytes_per_sec > current.speed_bytes_per_sec,
            };
            if replace_primary {
                primary_item = Some(item.clone());
            }
        }
    }

    if primary_item.is_none() {
        primary_item = items
            .iter()
            .find(|item| item.status == DownloadStatus::Paused)
            .cloned();
    }

    let overall_progress = if active_count == 0 {
        0.0
    } else if active_total_bytes > 0 {
        ((active_completed_bytes as f64 / active_total_bytes as f64) * 100.0).clamp(0.0, 100.0)
    } else {
        (progress_sum / active_count as f64).clamp(0.0, 100.0)
    };

    DownloadsSnapshot {
        items,
        active_count,
        total_speed_bytes_per_sec: total_speed,
        overall_progress,
        primary_item,
        aria2_ready,
        aria2_error,
    }
}

/// Extracts the base media stem from a `yt-dlp` output/temp path, stripping `.part`, `.ytdl`,
/// `.temp`, the media extension, and any trailing `.f<digits>` format selector (e.g.
/// `My Video.f137.mp4.part` -> `Some("My Video")`).
fn extract_ytdlp_base_stem(path: &Path) -> Option<String> {
    let mut name = path.file_name()?.to_str()?.trim().to_string();
    for _ in 0..3 {
        let lower = name.to_ascii_lowercase();
        if let Some(stripped_len) = [".part", ".ytdl", ".temp"]
            .iter()
            .find(|ext| lower.ends_with(*ext))
            .map(|ext| name.len() - ext.len())
        {
            name.truncate(stripped_len);
        } else {
            break;
        }
    }

    if let Some((stem, ext)) = name.rsplit_once('.') {
        let ext_lower = ext.to_ascii_lowercase();
        if matches!(
            ext_lower.as_str(),
            "mp4"
                | "mkv"
                | "webm"
                | "m4a"
                | "mp3"
                | "opus"
                | "ogg"
                | "flac"
                | "wav"
                | "mov"
                | "avi"
                | "flv"
        ) {
            name = stem.to_string();
        }
    }

    if let Some((stem, suffix)) = name.rsplit_once('.')
        && let Some(digits) = suffix
            .strip_prefix('f')
            .or_else(|| suffix.strip_prefix('F'))
        && !digits.is_empty()
        && digits.chars().all(|c| c.is_ascii_digit())
    {
        name = stem.to_string();
    }

    let trimmed = name.trim();
    if trimmed.len() < 2 {
        return None;
    }
    let lower = trimmed.to_ascii_lowercase();
    if matches!(lower.as_str(), "video" | "download" | "media" | "audio") {
        return None;
    }
    Some(trimmed.to_string())
}

/// Returns `true` when `filename` is a `yt-dlp` partial/format/temp artifact belonging to `stem`.
fn is_ytdlp_fragment_for_stem(filename: &str, stem: &str) -> bool {
    let name_lower = filename.to_ascii_lowercase();
    let stem_lower = stem.to_ascii_lowercase();
    let Some(rest) = name_lower.strip_prefix(&stem_lower) else {
        return false;
    };
    if rest.is_empty() || !rest.starts_with('.') {
        return false;
    }
    if rest == ".part"
        || rest == ".ytdl"
        || rest.ends_with(".part")
        || rest.ends_with(".ytdl")
        || rest.contains(".part-frag")
        || rest.starts_with(".temp.")
    {
        return true;
    }
    // Format-specific temp files like `<stem>.f137.mp4` or `<stem>.f251.webm`.
    if let Some(after_dot) = rest.strip_prefix('.')
        && let Some((fmt_seg, _)) = after_dot.split_once('.')
        && let Some(digits) = fmt_seg.strip_prefix('f')
        && !digits.is_empty()
        && digits.chars().all(|c| c.is_ascii_digit())
    {
        return true;
    }
    false
}

/// Removes tracked `yt-dlp` temp paths and matching `.part`/`.ytdl`/`.temp`/`.f<id>.*` fragments
/// inside `save_dir` (non-recursive), retrying transient Windows file locks.
fn cleanup_ytdlp_cancel_artifacts(save_dir: &Path, tracked_paths: &[PathBuf]) {
    let stems: Vec<String> = tracked_paths
        .iter()
        .filter_map(|p| extract_ytdlp_base_stem(p))
        .collect();

    let mut targets: Vec<PathBuf> = Vec::new();
    let mut push_unique = |candidate: PathBuf| {
        if !crate::uninstaller::safety::is_blocked_fs_path(&candidate.to_string_lossy())
            && !targets.contains(&candidate)
        {
            targets.push(candidate);
        }
    };

    for path in tracked_paths {
        push_unique(path.clone());
        let text = path.to_string_lossy();
        push_unique(PathBuf::from(format!("{text}.part")));
        push_unique(PathBuf::from(format!("{text}.ytdl")));
    }

    if !stems.is_empty()
        && let Ok(entries) = std::fs::read_dir(save_dir)
    {
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            if let Some(fname) = path.file_name().and_then(|n| n.to_str())
                && stems
                    .iter()
                    .any(|stem| is_ytdlp_fragment_for_stem(fname, stem))
            {
                push_unique(path);
            }
        }
    }

    for target in targets {
        for attempt in 0..6 {
            if !target.exists() {
                break;
            }
            match std::fs::remove_file(&target) {
                Ok(()) => break,
                Err(err) if err.kind() == std::io::ErrorKind::NotFound => break,
                Err(_) if attempt + 1 < 6 => {
                    std::thread::sleep(Duration::from_millis(150));
                }
                Err(err) => {
                    warn!(
                        path = %target.display(),
                        error = %err,
                        "could not remove yt-dlp fragment artifact on cancel"
                    );
                }
            }
        }
    }
}

fn paths_refer_to_same_dir(a: &Path, b: &Path) -> bool {
    if let (Ok(ca), Ok(cb)) = (std::fs::canonicalize(a), std::fs::canonicalize(b)) {
        return if cfg!(target_os = "windows") {
            ca.to_string_lossy()
                .eq_ignore_ascii_case(&cb.to_string_lossy())
        } else {
            ca == cb
        };
    }
    if cfg!(target_os = "windows") {
        a.to_string_lossy()
            .trim_end_matches(['\\', '/'])
            .eq_ignore_ascii_case(b.to_string_lossy().trim_end_matches(['\\', '/']))
    } else {
        a == b
    }
}

/// Moves a Chrome-finished file into Kestrel's categorized folder, retrying transient file locks
/// (Chrome/Windows Defender) and falling back to copy+remove across drives.
fn move_downloaded_file_with_retry(src: &Path, dst: &Path) -> Result<(), String> {
    const MAX_ATTEMPTS: usize = 5;
    let mut last_err = String::new();

    for attempt in 0..MAX_ATTEMPTS {
        match std::fs::rename(src, dst) {
            Ok(()) => return Ok(()),
            Err(rename_err) => {
                // Attempt copy + delete fallback (handles cross-volume moves like C:\ -> D:\).
                match std::fs::copy(src, dst) {
                    Ok(_) => match std::fs::remove_file(src) {
                        Ok(()) => return Ok(()),
                        Err(rm_err) => {
                            last_err = format!(
                                "Copied to {} but could not remove source {}: {rm_err}",
                                dst.display(),
                                src.display()
                            );
                        }
                    },
                    Err(copy_err) => {
                        let _ = std::fs::remove_file(dst);
                        last_err = format!(
                            "Failed moving {} to {} (rename: {rename_err}; copy: {copy_err})",
                            src.display(),
                            dst.display()
                        );
                    }
                }
            }
        }
        if attempt + 1 < MAX_ATTEMPTS {
            std::thread::sleep(Duration::from_millis(150));
        }
    }

    Err(last_err)
}

#[cfg(test)]
mod tests {
    use std::fs;

    use uuid::Uuid;

    use super::{
        build_snapshot, generate_bridge_token, load_or_create_bridge_token, save_bridge_token,
    };
    use crate::download::types::{DownloadEngine, DownloadItem, DownloadStatus};

    fn sample_item(
        id: &str,
        status: DownloadStatus,
        total: u64,
        done: u64,
        speed: u64,
    ) -> DownloadItem {
        DownloadItem {
            id: id.to_string(),
            gid: Some(id.to_string()),
            engine: DownloadEngine::Aria2,
            url: format!("https://example.com/{id}.zip"),
            filename: format!("{id}.zip"),
            save_dir: "/tmp".to_string(),
            file_path: format!("/tmp/{id}.zip"),
            total_bytes: total,
            completed_bytes: done,
            speed_bytes_per_sec: speed,
            progress: if total > 0 {
                (done as f64 / total as f64) * 100.0
            } else {
                0.0
            },
            eta_seconds: None,
            connections: 16,
            max_connections: 16,
            status,
            phase: None,
            phase_label: None,
            num_pieces: 0,
            completed_pieces: 0,
            piece_length: 0,
            chunk_map: Vec::new(),
            error_message: None,
            created_at_ms: 1,
            completed_at_ms: None,
            duration_secs: None,
        }
    }

    #[test]
    fn computes_aggregate_speed_progress_and_primary_item() {
        let items = vec![
            sample_item("slow", DownloadStatus::Active, 1000, 200, 100),
            sample_item("fast", DownloadStatus::Active, 1000, 800, 500),
            sample_item("done", DownloadStatus::Complete, 500, 500, 0),
        ];

        let snap = build_snapshot(items, true, None);
        assert_eq!(snap.active_count, 2);
        assert_eq!(snap.total_speed_bytes_per_sec, 600);
        assert!((snap.overall_progress - 50.0).abs() < f64::EPSILON);
        assert_eq!(
            snap.primary_item.as_ref().map(|i| i.id.as_str()),
            Some("fast")
        );
    }

    #[test]
    fn persists_reloads_and_regenerates_bridge_token_with_restricted_permissions() {
        let dir = std::env::temp_dir().join(format!("kestrel-tok-test-{}", Uuid::new_v4()));
        let token_file = dir.join("bridge_token");

        let first = load_or_create_bridge_token(&token_file).unwrap_or_else(|_| unreachable!());
        assert!(first.starts_with("kst_"));
        assert!(token_file.exists());

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = fs::metadata(&token_file)
                .unwrap_or_else(|_| unreachable!())
                .permissions()
                .mode()
                & 0o777;
            assert_eq!(mode, 0o600);
        }

        // Subsequent load returns the exact same token instead of regenerating.
        let reloaded = load_or_create_bridge_token(&token_file).unwrap_or_else(|_| unreachable!());
        assert_eq!(reloaded, first);

        // Overwriting with a regenerated token persists cleanly.
        let regenerated = generate_bridge_token();
        assert_ne!(regenerated, first);
        save_bridge_token(&token_file, &regenerated).unwrap_or_else(|_| unreachable!());
        let after_regen =
            load_or_create_bridge_token(&token_file).unwrap_or_else(|_| unreachable!());
        assert_eq!(after_regen, regenerated);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn arms_and_cancels_pending_url_refresh_for_incomplete_items() {
        let manager =
            super::DownloadManager::new(None, 16, true).unwrap_or_else(|_| unreachable!());
        let snap = build_snapshot(
            vec![
                sample_item("gid-err", DownloadStatus::Error, 1000, 750, 0),
                sample_item("gid-done", DownloadStatus::Complete, 500, 500, 0),
            ],
            false,
            None,
        );
        if let Ok(mut slot) = manager.inner.snapshot.write() {
            *slot = snap;
        }

        assert!(manager.arm_url_refresh("gid-done").is_err());

        let armed = manager
            .arm_url_refresh("gid-err")
            .unwrap_or_else(|_| unreachable!());
        assert_eq!(armed.id, "gid-err");
        assert_eq!(armed.filename, "gid-err.zip");
        assert_eq!(manager.pending_url_refresh(), Some(armed));

        manager.cancel_url_refresh();
        assert_eq!(manager.pending_url_refresh(), None);
    }

    #[tokio::test]
    async fn extension_seek_to_live_roundtrips_ws_command_and_ack() {
        let manager =
            super::DownloadManager::new(None, 16, true).unwrap_or_else(|_| unreachable!());

        // Without a connected WS client it returns NO_EXTENSION_CLIENT immediately.
        assert_eq!(
            manager
                .request_extension_seek_to_live("Lofi Girl live")
                .await,
            Err("NO_EXTENSION_CLIENT".to_string())
        );

        manager.register_extension_ws_client();
        let mut rx = manager.subscribe_extension_commands();
        let mgr_clone = manager.clone();
        let responder = tokio::spawn(async move {
            let cmd = rx.recv().await.unwrap_or_else(|_| unreachable!());
            assert_eq!(cmd.kind, "kestrel:media-seek-to-live");
            assert_eq!(cmd.title.as_deref(), Some("Lofi Girl live"));
            mgr_clone.resolve_extension_ack(super::ExtensionCommandAck {
                request_id: cmd.request_id,
                ok: true,
                message: None,
            });
        });

        let result = manager
            .request_extension_seek_to_live("Lofi Girl live")
            .await;
        assert!(result.is_ok());
        let _ = responder.await;
        manager.unregister_extension_ws_client();
        assert!(!manager.has_extension_ws_client());
    }

    #[tokio::test]
    async fn ingests_and_auto_categorizes_browser_completed_download() {
        let base =
            std::env::temp_dir().join(format!("kestrel-browser-ingest-{}", uuid::Uuid::new_v4()));
        let chrome_dir = base.join("chrome-downloads");
        let kestrel_dir = base.join("kestrel-downloads");
        std::fs::create_dir_all(&chrome_dir).unwrap_or_else(|_| unreachable!());
        std::fs::create_dir_all(&kestrel_dir).unwrap_or_else(|_| unreachable!());

        let src_file = chrome_dir.join("BaoCao_Azure.docx");
        std::fs::write(&src_file, b"docx-payload-bytes").unwrap_or_else(|_| unreachable!());

        let kestrel_dir_str = kestrel_dir.display().to_string();
        let manager = super::DownloadManager::new(Some(&kestrel_dir_str), 16, true)
            .unwrap_or_else(|_| unreachable!());

        // Refuses protected system paths (Windows path check).
        #[cfg(target_os = "windows")]
        assert!(
            manager
                .ingest_browser_download(super::BrowserCompletedDownloadRequest {
                    file_path: r"C:\Windows\System32\kernel32.dll".to_string(),
                    url: None,
                    filename: None,
                    file_size_bytes: None,
                    source: Some("Chrome".to_string()),
                })
                .await
                .is_err()
        );

        let (item, moved) = manager
            .ingest_browser_download(super::BrowserCompletedDownloadRequest {
                file_path: src_file.display().to_string(),
                url: Some("https://contribution.usercontent.google.com/download?c=abc".to_string()),
                filename: Some("BaoCao_Azure.docx".to_string()),
                file_size_bytes: Some(18),
                source: Some("Chrome (Session)".to_string()),
            })
            .await
            .unwrap_or_else(|_| unreachable!());

        assert!(moved);
        assert!(!src_file.exists());
        let expected_dest = kestrel_dir.join("Documents").join("BaoCao_Azure.docx");
        assert!(expected_dest.is_file());
        assert_eq!(item.status, DownloadStatus::Complete);
        assert_eq!(item.progress, 100.0);
        assert_eq!(item.file_path, expected_dest.display().to_string());
        assert_eq!(item.total_bytes, 18);
        assert!(
            manager
                .snapshot()
                .items
                .iter()
                .any(|entry| entry.id == item.id)
        );

        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn cleans_up_ytdlp_fragment_files_without_touching_unrelated_files() {
        let dir =
            std::env::temp_dir().join(format!("kestrel-ytdlp-clean-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap_or_else(|_| unreachable!());

        let tracked = dir.join("My Demo Clip.f137.mp4");
        let fragments = [
            dir.join("My Demo Clip.f137.mp4.part"),
            dir.join("My Demo Clip.f137.mp4.ytdl"),
            dir.join("My Demo Clip.f251.webm.part"),
            dir.join("My Demo Clip.mp4.part-Frag3"),
            dir.join("My Demo Clip.temp.mp4"),
            dir.join("My Demo Clip.f251.webm"),
        ];
        for path in &fragments {
            std::fs::write(path, b"fragment").unwrap_or_else(|_| unreachable!());
        }
        let unrelated = dir.join("Other Video.mp4");
        std::fs::write(&unrelated, b"keep-me").unwrap_or_else(|_| unreachable!());

        super::cleanup_ytdlp_cancel_artifacts(&dir, &[tracked]);

        for path in &fragments {
            assert!(
                !path.exists(),
                "expected fragment removed: {}",
                path.display()
            );
        }
        assert!(unrelated.is_file(), "unrelated file must be preserved");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn cancelling_historical_paused_download_removes_orphaned_part_and_state() {
        let dir =
            std::env::temp_dir().join(format!("kestrel-hist-cancel-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap_or_else(|_| unreachable!());

        let target = dir.join("installer.exe");
        let part = crate::download::native::state::part_path_for(&target);
        let state = crate::download::native::state::state_path_for(&target);
        std::fs::write(&part, b"partial-bytes").unwrap_or_else(|_| unreachable!());
        std::fs::write(&state, b"{}").unwrap_or_else(|_| unreachable!());

        let dir_str = dir.display().to_string();
        let manager = super::DownloadManager::new(Some(&dir_str), 16, true)
            .unwrap_or_else(|_| unreachable!());

        let mut paused = sample_item("hist-paused-1", DownloadStatus::Paused, 1024, 512, 0);
        paused.file_path = target.display().to_string();
        paused.save_dir = dir_str;
        if let Ok(mut history) = manager.inner.history_items.write() {
            history.insert(paused.id.clone(), paused);
        }

        manager
            .cancel_download("hist-paused-1")
            .await
            .unwrap_or_else(|_| unreachable!());

        assert!(!part.exists(), ".kestrel.part must be deleted on cancel");
        assert!(!state.exists(), ".kestrel.state must be deleted on cancel");

        let _ = std::fs::remove_dir_all(&dir);
    }
}
