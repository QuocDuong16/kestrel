pub mod io;
pub mod probe;
pub mod scheduler;
pub mod state;
#[cfg(test)]
mod tests;

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use reqwest::header::{HeaderMap, HeaderValue, RANGE, RETRY_AFTER};
use reqwest::{Client, StatusCode};
use tokio::sync::Notify;
use tracing::{debug, info, warn};
use uuid::Uuid;

use crate::download::routing::{compute_eta_seconds, compute_progress_percent};
use crate::download::types::{
    DownloadConnectionInfo, DownloadEngine, DownloadItem, DownloadStatus,
};

use self::io::{PositionalFile, finalize_partial_file};
use self::probe::{ProbeMetadata, build_request_headers, format_http_status_error, probe_download};
use self::scheduler::{DEFAULT_MIN_SPLIT_BYTES, SegmentCoordinator};
use self::state::{
    ByteRange, NativeDownloadState, STATE_FILE_VERSION, allocate_non_colliding_path, load_state,
    part_path_for, save_state_atomic, state_path_for,
};

const WRITE_BUFFER_BYTES: usize = 256 * 1024;
const FLUSH_INTERVAL: Duration = Duration::from_millis(400);
const MAX_SEGMENT_RETRIES: u32 = 5;
const STREAM_CHUNK_TIMEOUT: Duration = Duration::from_secs(30);
const CONNECT_TIMEOUT: Duration = Duration::from_secs(20);
const STATE_SAVE_INTERVAL: Duration = Duration::from_secs(1);
const DEFAULT_MAX_CONCURRENT: u32 = 3;

/// Global async Token-Bucket bandwidth limiter shared across all Kestrel Native workers.
/// Zero lock overhead on the fast path when `limit_bps == 0` (Unlimited).
struct TokenBucketState {
    available: f64,
    last_refill: Instant,
}

pub struct BandwidthLimiter {
    limit_bps: AtomicU64,
    bucket: Mutex<TokenBucketState>,
}

impl BandwidthLimiter {
    pub fn new(limit_bps: u64) -> Self {
        Self {
            limit_bps: AtomicU64::new(limit_bps),
            bucket: Mutex::new(TokenBucketState {
                available: 0.0,
                last_refill: Instant::now(),
            }),
        }
    }

    pub fn set_limit_bps(&self, limit_bps: u64) {
        self.limit_bps.store(limit_bps, Ordering::Relaxed);
        if let Ok(mut st) = self.bucket.lock() {
            st.available = 0.0;
            st.last_refill = Instant::now();
        }
    }

    #[cfg(test)]
    pub fn limit_bps(&self) -> u64 {
        self.limit_bps.load(Ordering::Relaxed)
    }

    /// Consumes `bytes` from the shared token bucket, sleeping cooperatively if throttled.
    /// Interrupts immediately when `stop_notify` fires (Pause / Cancel / Fatal error).
    pub async fn acquire(&self, bytes: usize, stop_notify: &Notify) {
        let limit = self.limit_bps.load(Ordering::Relaxed);
        if limit == 0 || bytes == 0 {
            return;
        }
        let wait_duration = {
            let Ok(mut st) = self.bucket.lock() else {
                return;
            };
            let now = Instant::now();
            let elapsed = now.saturating_duration_since(st.last_refill).as_secs_f64();
            st.last_refill = now;
            let rate = limit as f64;
            let burst = (rate * 0.25).max(65_536.0);
            st.available = (st.available + elapsed * rate).min(burst);
            st.available -= bytes as f64;
            if st.available >= 0.0 {
                Duration::ZERO
            } else {
                let deficit_secs = (-st.available) / rate;
                Duration::from_secs_f64(deficit_secs.min(2.0))
            }
        };

        if !wait_duration.is_zero() {
            tokio::select! {
                _ = tokio::time::sleep(wait_duration) => {}
                _ = stop_notify.notified() => {}
            }
        }
    }
}

struct QueueSlotGuard {
    active_slots: Arc<Mutex<usize>>,
    slot_notify: Arc<Notify>,
}

impl Drop for QueueSlotGuard {
    fn drop(&mut self) {
        if let Ok(mut count) = self.active_slots.lock() {
            *count = count.saturating_sub(1);
        }
        self.slot_notify.notify_waiters();
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
        .unwrap_or(0)
}

#[derive(Debug, Clone)]
pub struct NativeAddParams {
    pub url: String,
    pub save_dir: PathBuf,
    pub explicit_filename: Option<String>,
    pub fallback_filename: String,
    pub cookies: Option<String>,
    pub user_agent: Option<String>,
    pub referer: Option<String>,
    pub max_connections: u32,
    pub resume_existing: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ControlSignal {
    Running,
    Pause,
    Cancel,
}

struct TaskMutable {
    url: String,
    resolved_url: String,
    host: String,
    filename: String,
    save_dir: PathBuf,
    final_path: PathBuf,
    cookies: Option<String>,
    user_agent: Option<String>,
    referer: Option<String>,
    max_connections: u32,
    status: DownloadStatus,
    phase: String,
    phase_label: String,
    total_bytes: u64,
    completed_bytes: u64,
    speed_bytes_per_sec: u64,
    supports_ranges: bool,
    etag: Option<String>,
    last_modified: Option<String>,
    error_message: Option<String>,
    created_at_ms: u64,
    completed_at_ms: Option<u64>,
    control: ControlSignal,
    coordinator: Option<Arc<Mutex<SegmentCoordinator>>>,
    single_stream_server: Option<DownloadConnectionInfo>,
}

struct NativeTask {
    id: String,
    inner: RwLock<TaskMutable>,
    stop_notify: Notify,
    is_running: AtomicBool,
    throttle_limit: AtomicU32,
}

impl NativeTask {
    fn control(&self) -> ControlSignal {
        self.inner
            .read()
            .map(|g| g.control)
            .unwrap_or(ControlSignal::Cancel)
    }

    fn snapshot_item(&self) -> DownloadItem {
        let Ok(guard) = self.inner.read() else {
            return DownloadItem {
                id: self.id.clone(),
                gid: Some(self.id.clone()),
                engine: DownloadEngine::Aria2,
                url: String::new(),
                filename: "download".to_string(),
                save_dir: String::new(),
                file_path: String::new(),
                total_bytes: 0,
                completed_bytes: 0,
                speed_bytes_per_sec: 0,
                progress: 0.0,
                eta_seconds: None,
                connections: 0,
                max_connections: 1,
                status: DownloadStatus::Error,
                phase: Some("error".to_string()),
                phase_label: Some("State error".to_string()),
                num_pieces: 0,
                completed_pieces: 0,
                piece_length: 0,
                chunk_map: Vec::new(),
                error_message: Some("Internal task lock poisoned".to_string()),
                created_at_ms: 0,
                completed_at_ms: None,
                duration_secs: None,
            };
        };

        let (
            total_bytes,
            completed_bytes,
            speed,
            connections,
            chunk_map,
            num_pieces,
            completed_pieces,
        ) = if let Some(coord_arc) = guard.coordinator.as_ref()
            && let Ok(coord) = coord_arc.lock()
        {
            let total = coord.total_bytes();
            let done = coord.completed_bytes();
            let spd = if guard.status == DownloadStatus::Active {
                coord.total_speed_bytes_per_sec()
            } else {
                0
            };
            let conns = if guard.status == DownloadStatus::Active {
                coord.active_count()
            } else {
                0
            };
            let (map, pieces, done_pieces) = coord.snapshot_chunk_map();
            (total, done, spd, conns, map, pieces, done_pieces)
        } else {
            let conns = if guard.status == DownloadStatus::Active {
                u32::from(guard.single_stream_server.is_some()).max(1)
            } else {
                0
            };
            let (map, pieces, done_pieces) = if guard.status == DownloadStatus::Complete {
                (
                    vec![100u8; state::CHUNK_MAP_BUCKETS],
                    state::CHUNK_MAP_BUCKETS as u32,
                    state::CHUNK_MAP_BUCKETS as u32,
                )
            } else {
                (Vec::new(), 0, 0)
            };
            (
                guard.total_bytes,
                guard.completed_bytes,
                if guard.status == DownloadStatus::Active {
                    guard.speed_bytes_per_sec
                } else {
                    0
                },
                conns,
                map,
                pieces,
                done_pieces,
            )
        };

        let progress = if guard.status == DownloadStatus::Complete {
            100.0
        } else {
            compute_progress_percent(total_bytes, completed_bytes)
        };
        let eta_seconds = if guard.status == DownloadStatus::Active {
            compute_eta_seconds(total_bytes, completed_bytes, speed)
        } else {
            None
        };
        let duration_secs = guard.completed_at_ms.and_then(|done_ms| {
            (guard.created_at_ms > 0)
                .then(|| (done_ms.saturating_sub(guard.created_at_ms) / 1000).max(1))
        });
        let piece_length = if num_pieces > 0 && total_bytes > 0 {
            total_bytes / u64::from(num_pieces)
        } else {
            0
        };

        DownloadItem {
            id: self.id.clone(),
            gid: Some(self.id.clone()),
            engine: DownloadEngine::Aria2,
            url: guard.url.clone(),
            filename: guard.filename.clone(),
            save_dir: guard.save_dir.display().to_string(),
            file_path: guard.final_path.display().to_string(),
            total_bytes,
            completed_bytes,
            speed_bytes_per_sec: speed,
            progress,
            eta_seconds,
            connections,
            max_connections: guard.max_connections,
            status: guard.status,
            phase: Some(guard.phase.clone()),
            phase_label: Some(guard.phase_label.clone()),
            num_pieces,
            completed_pieces,
            piece_length,
            chunk_map,
            error_message: guard.error_message.clone(),
            created_at_ms: guard.created_at_ms,
            completed_at_ms: guard.completed_at_ms,
            duration_secs,
        }
    }

    fn snapshot_servers(&self) -> Vec<DownloadConnectionInfo> {
        let Ok(guard) = self.inner.read() else {
            return Vec::new();
        };
        if guard.status != DownloadStatus::Active {
            return Vec::new();
        }
        if let Some(coord_arc) = guard.coordinator.as_ref()
            && let Ok(coord) = coord_arc.lock()
        {
            return coord.snapshot_servers();
        }
        guard.single_stream_server.iter().cloned().collect()
    }

    fn persist_state_now(&self) {
        let state_snapshot = {
            let Ok(guard) = self.inner.read() else {
                return;
            };
            if guard.status == DownloadStatus::Complete || guard.status == DownloadStatus::Removed {
                return;
            }
            let completed_ranges = if let Some(coord_arc) = guard.coordinator.as_ref()
                && let Ok(coord) = coord_arc.lock()
            {
                coord.completed_ranges()
            } else if guard.completed_bytes > 0 {
                vec![ByteRange {
                    start: 0,
                    end: guard.completed_bytes,
                }]
            } else {
                Vec::new()
            };
            let state_path = state_path_for(&guard.final_path);
            let payload = NativeDownloadState {
                version: STATE_FILE_VERSION,
                id: self.id.clone(),
                url: guard.url.clone(),
                filename: guard.filename.clone(),
                total_bytes: (guard.total_bytes > 0).then_some(guard.total_bytes),
                supports_ranges: guard.supports_ranges,
                etag: guard.etag.clone(),
                last_modified: guard.last_modified.clone(),
                completed_ranges,
                created_at_ms: guard.created_at_ms,
            };
            (state_path, payload)
        };

        if let Err(err) = save_state_atomic(&state_snapshot.0, &state_snapshot.1) {
            debug!(id = %self.id, error = %err, "failed saving download state checkpoint");
        }
    }
}

/// Removes `.kestrel.part` and `.kestrel.state` fragments for `final_path`, retrying transient
/// file-lock errors on Windows so cancelling an active or historical download leaves no debris.
pub(crate) fn remove_partial_artifacts_with_retry(final_path: &Path) {
    let targets = [part_path_for(final_path), state_path_for(final_path)];
    for target in targets {
        if crate::uninstaller::safety::is_blocked_fs_path(&target.to_string_lossy()) {
            continue;
        }
        for attempt in 0..8 {
            if !target.exists() {
                break;
            }
            match std::fs::remove_file(&target) {
                Ok(()) => break,
                Err(err) if err.kind() == std::io::ErrorKind::NotFound => break,
                Err(err) if attempt + 1 < 8 => {
                    debug!(
                        path = %target.display(),
                        attempt,
                        error = %err,
                        "retrying partial artifact removal after transient lock"
                    );
                    std::thread::sleep(Duration::from_millis(100));
                }
                Err(err) => {
                    warn!(
                        path = %target.display(),
                        error = %err,
                        "could not remove partial download artifact on cancel"
                    );
                }
            }
        }
    }
}

/// Pure-Rust multi-segment HTTP/HTTPS download engine replacing external `aria2c`.
#[derive(Clone)]
pub struct NativeDownloadEngine {
    client: Client,
    no_redirect_client: Client,
    tasks: Arc<RwLock<HashMap<String, Arc<NativeTask>>>>,
    wake_notify: Arc<Notify>,
    min_split_bytes: u64,
    limiter: Arc<BandwidthLimiter>,
    max_concurrent: Arc<AtomicU32>,
    active_slots: Arc<Mutex<usize>>,
    slot_notify: Arc<Notify>,
}

impl NativeDownloadEngine {
    pub fn new() -> Result<Self, String> {
        Self::with_min_split_bytes(DEFAULT_MIN_SPLIT_BYTES)
    }

    pub fn with_min_split_bytes(min_split_bytes: u64) -> Result<Self, String> {
        let client = Client::builder()
            .connect_timeout(CONNECT_TIMEOUT)
            .tcp_keepalive(Duration::from_secs(30))
            .pool_max_idle_per_host(32)
            .redirect(reqwest::redirect::Policy::limited(10))
            .build()
            .map_err(|err| format!("Failed initializing Kestrel Native HTTP client: {err}"))?;
        let no_redirect_client = Client::builder()
            .connect_timeout(CONNECT_TIMEOUT)
            .tcp_keepalive(Duration::from_secs(30))
            .pool_max_idle_per_host(32)
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|err| format!("Failed initializing Kestrel Native probe client: {err}"))?;

        Ok(Self {
            client,
            no_redirect_client,
            tasks: Arc::new(RwLock::new(HashMap::new())),
            wake_notify: Arc::new(Notify::new()),
            min_split_bytes,
            limiter: Arc::new(BandwidthLimiter::new(0)),
            max_concurrent: Arc::new(AtomicU32::new(DEFAULT_MAX_CONCURRENT)),
            active_slots: Arc::new(Mutex::new(0)),
            slot_notify: Arc::new(Notify::new()),
        })
    }

    pub fn set_speed_limit_bps(&self, limit_bps: u64) {
        self.limiter.set_limit_bps(limit_bps);
    }

    #[cfg(test)]
    pub fn speed_limit_bps(&self) -> u64 {
        self.limiter.limit_bps()
    }

    pub fn set_max_concurrent(&self, limit: u32) {
        let clamped = limit.clamp(1, 8);
        self.max_concurrent.store(clamped, Ordering::Relaxed);
        self.slot_notify.notify_waiters();
    }

    #[cfg(test)]
    pub fn max_concurrent(&self) -> u32 {
        self.max_concurrent.load(Ordering::Relaxed)
    }

    pub fn set_wake_notify(&self) -> Arc<Notify> {
        Arc::clone(&self.wake_notify)
    }

    pub fn has_active_tasks(&self) -> bool {
        self.tasks
            .read()
            .map(|map| {
                map.values().any(|task| {
                    task.is_running.load(Ordering::Relaxed)
                        || task
                            .inner
                            .read()
                            .map(|g| {
                                matches!(g.status, DownloadStatus::Active | DownloadStatus::Queued)
                            })
                            .unwrap_or(false)
                })
            })
            .unwrap_or(false)
    }

    pub fn list_items(&self) -> Vec<DownloadItem> {
        self.tasks
            .read()
            .map(|map| {
                map.values()
                    .map(|task| task.snapshot_item())
                    .filter(|item| item.status != DownloadStatus::Removed)
                    .collect()
            })
            .unwrap_or_default()
    }

    pub fn get_servers(&self, id: &str) -> Vec<DownloadConnectionInfo> {
        self.tasks
            .read()
            .ok()
            .and_then(|map| map.get(id).map(|task| task.snapshot_servers()))
            .unwrap_or_default()
    }

    pub async fn add_download(&self, params: NativeAddParams) -> Result<DownloadItem, String> {
        let id = format!("kdl-{}", Uuid::new_v4().simple());
        let initial_name = params
            .explicit_filename
            .clone()
            .unwrap_or_else(|| params.fallback_filename.clone());
        let final_path = if params.resume_existing {
            params.save_dir.join(&initial_name)
        } else {
            allocate_non_colliding_path(&params.save_dir, &initial_name)
        };
        let actual_filename = final_path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or(&initial_name)
            .to_string();

        let created_at_ms = now_ms();
        let max_conn = params.max_connections.clamp(1, 32);

        let task = Arc::new(NativeTask {
            id: id.clone(),
            inner: RwLock::new(TaskMutable {
                url: params.url.clone(),
                resolved_url: params.url.clone(),
                host: url::Url::parse(&params.url)
                    .ok()
                    .and_then(|u| u.host_str().map(ToString::to_string))
                    .unwrap_or_else(|| "unknown".to_string()),
                filename: actual_filename,
                save_dir: params.save_dir.clone(),
                final_path,
                cookies: params.cookies.clone(),
                user_agent: params.user_agent.clone(),
                referer: params.referer.clone(),
                max_connections: max_conn,
                status: DownloadStatus::Queued,
                phase: "connecting".to_string(),
                phase_label: "Connecting...".to_string(),
                total_bytes: 0,
                completed_bytes: 0,
                speed_bytes_per_sec: 0,
                supports_ranges: false,
                etag: None,
                last_modified: None,
                error_message: None,
                created_at_ms,
                completed_at_ms: None,
                control: ControlSignal::Running,
                coordinator: None,
                single_stream_server: None,
            }),
            stop_notify: Notify::new(),
            is_running: AtomicBool::new(false),
            throttle_limit: AtomicU32::new(max_conn),
        });

        if let Ok(mut map) = self.tasks.write() {
            map.insert(id.clone(), Arc::clone(&task));
        }

        let initial_snapshot = task.snapshot_item();
        self.spawn_task_runner(
            task,
            params.explicit_filename.is_none() && !params.resume_existing,
        );
        self.wake_notify.notify_one();
        Ok(initial_snapshot)
    }

    pub async fn pause(&self, id: &str) -> Result<(), String> {
        let task = self
            .tasks
            .read()
            .ok()
            .and_then(|map| map.get(id).cloned())
            .ok_or_else(|| "Download item not found.".to_string())?;

        if let Ok(mut guard) = task.inner.write() {
            if matches!(
                guard.status,
                DownloadStatus::Complete | DownloadStatus::Removed
            ) {
                return Err("Completed downloads cannot be paused.".to_string());
            }
            guard.control = ControlSignal::Pause;
            guard.status = DownloadStatus::Paused;
            guard.phase = "paused".to_string();
            guard.phase_label = "Paused".to_string();
            guard.speed_bytes_per_sec = 0;
        }
        task.stop_notify.notify_waiters();
        // Give workers a brief window to flush local write buffers and checkpoint `.kestrel.state`.
        for _ in 0..40 {
            if !task.is_running.load(Ordering::Acquire) {
                break;
            }
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
        task.persist_state_now();
        self.wake_notify.notify_one();
        Ok(())
    }

    pub async fn resume(&self, id: &str) -> Result<(), String> {
        let task = self
            .tasks
            .read()
            .ok()
            .and_then(|map| map.get(id).cloned())
            .ok_or_else(|| "Download item not found.".to_string())?;

        if task.is_running.load(Ordering::Acquire) {
            return Ok(());
        }

        if let Ok(mut guard) = task.inner.write() {
            if guard.status == DownloadStatus::Complete {
                return Ok(());
            }
            guard.control = ControlSignal::Running;
            guard.status = DownloadStatus::Queued;
            guard.phase = "connecting".to_string();
            guard.phase_label = "Resuming...".to_string();
            guard.error_message = None;
            let max_c = guard.max_connections;
            task.throttle_limit.store(max_c, Ordering::Relaxed);
        }

        self.spawn_task_runner(task, false);
        self.wake_notify.notify_one();
        Ok(())
    }

    /// Replaces the URL & browser headers on an existing incomplete transfer and resumes seamlessly
    /// from its `.kestrel.part` + `.kestrel.state` on disk.
    #[allow(clippy::too_many_arguments)]
    pub async fn refresh_url(
        &self,
        id: &str,
        new_url: &str,
        save_dir: &Path,
        filename: &str,
        cookies: Option<String>,
        user_agent: Option<String>,
        referer: Option<String>,
        max_connections: u32,
    ) -> Result<DownloadItem, String> {
        let existing_task = self.tasks.read().ok().and_then(|map| map.get(id).cloned());
        if let Some(task) = existing_task {
            if let Ok(mut guard) = task.inner.write() {
                guard.control = ControlSignal::Pause;
            }
            task.stop_notify.notify_waiters();
            for _ in 0..40 {
                if !task.is_running.load(Ordering::Acquire) {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(25)).await;
            }
            task.persist_state_now();

            if let Ok(mut guard) = task.inner.write() {
                guard.url = new_url.to_string();
                guard.resolved_url = new_url.to_string();
                if let Some(c) = cookies {
                    guard.cookies = Some(c);
                }
                if let Some(ua) = user_agent {
                    guard.user_agent = Some(ua);
                }
                if let Some(r) = referer {
                    guard.referer = Some(r);
                }
                guard.control = ControlSignal::Running;
                guard.status = DownloadStatus::Queued;
                guard.phase = "connecting".to_string();
                guard.phase_label = "Resuming with refreshed URL...".to_string();
                guard.error_message = None;
                let max_c = guard.max_connections;
                task.throttle_limit.store(max_c, Ordering::Relaxed);
            }

            let snap = task.snapshot_item();
            self.spawn_task_runner(task, false);
            self.wake_notify.notify_one();
            return Ok(snap);
        }

        // Item came from persisted `history.json` across an app restart: re-attach directly to its
        // existing `<save_dir>/<filename>.kestrel.part` + `.kestrel.state` on disk!
        self.add_download(NativeAddParams {
            url: new_url.to_string(),
            save_dir: save_dir.to_path_buf(),
            explicit_filename: Some(filename.to_string()),
            fallback_filename: filename.to_string(),
            cookies,
            user_agent,
            referer,
            max_connections,
            resume_existing: true,
        })
        .await
    }

    pub async fn remove(&self, id: &str, delete_partial_files: bool) {
        let maybe_task = self.tasks.write().ok().and_then(|mut map| map.remove(id));
        if let Some(task) = maybe_task {
            let initial_path = {
                if let Ok(mut guard) = task.inner.write() {
                    guard.control = ControlSignal::Cancel;
                    guard.status = DownloadStatus::Removed;
                    Some(guard.final_path.clone())
                } else {
                    None
                }
            };
            task.stop_notify.notify_waiters();
            for _ in 0..120 {
                if !task.is_running.load(Ordering::Acquire) {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(25)).await;
            }
            if delete_partial_files {
                // Re-read after workers exit in case Content-Disposition updated final_path mid-probe.
                let latest_path = task.inner.read().ok().map(|guard| guard.final_path.clone());
                let mut paths = Vec::new();
                if let Some(p) = latest_path {
                    paths.push(p);
                }
                if let Some(p) = initial_path
                    && !paths.contains(&p)
                {
                    paths.push(p);
                }
                if !paths.is_empty() {
                    let _ = tokio::task::spawn_blocking(move || {
                        for path in paths {
                            remove_partial_artifacts_with_retry(&path);
                        }
                    })
                    .await;
                }
            }
        }
        self.wake_notify.notify_one();
    }

    pub fn purge_finished(&self) {
        if let Ok(mut map) = self.tasks.write() {
            map.retain(|_, task| {
                task.inner
                    .read()
                    .map(|g| {
                        !matches!(
                            g.status,
                            DownloadStatus::Complete
                                | DownloadStatus::Error
                                | DownloadStatus::Removed
                        )
                    })
                    .unwrap_or(false)
            });
        }
        self.wake_notify.notify_one();
    }

    /// Gracefully pauses all active transfers and flushes `.kestrel.state` checkpoints on shutdown.
    pub fn shutdown(&self) {
        let tasks: Vec<Arc<NativeTask>> = self
            .tasks
            .read()
            .map(|map| map.values().cloned().collect())
            .unwrap_or_default();
        for task in tasks {
            if let Ok(mut guard) = task.inner.write()
                && matches!(
                    guard.status,
                    DownloadStatus::Active | DownloadStatus::Queued
                )
            {
                guard.control = ControlSignal::Pause;
                guard.status = DownloadStatus::Paused;
            }
            task.stop_notify.notify_waiters();
            task.persist_state_now();
        }
    }

    fn spawn_task_runner(&self, task: Arc<NativeTask>, allow_server_filename: bool) {
        let client = self.client.clone();
        let no_redirect_client = self.no_redirect_client.clone();
        let wake_notify = Arc::clone(&self.wake_notify);
        let min_split_bytes = self.min_split_bytes;
        let limiter = Arc::clone(&self.limiter);
        let max_concurrent = Arc::clone(&self.max_concurrent);
        let active_slots = Arc::clone(&self.active_slots);
        let slot_notify = Arc::clone(&self.slot_notify);

        tokio::spawn(async move {
            if task.is_running.swap(true, Ordering::AcqRel) {
                return;
            }

            // Wait cooperatively for a concurrency slot (respecting Pause/Cancel immediately).
            let slot_guard = loop {
                match task.control() {
                    ControlSignal::Pause => {
                        task.is_running.store(false, Ordering::Release);
                        if let Ok(mut guard) = task.inner.write() {
                            guard.status = DownloadStatus::Paused;
                            guard.phase = "paused".to_string();
                            guard.phase_label = "Paused".to_string();
                        }
                        wake_notify.notify_one();
                        return;
                    }
                    ControlSignal::Cancel => {
                        task.is_running.store(false, Ordering::Release);
                        wake_notify.notify_one();
                        return;
                    }
                    ControlSignal::Running => {}
                }

                let limit = max_concurrent.load(Ordering::Relaxed).max(1) as usize;
                let acquired = if let Ok(mut count) = active_slots.lock() {
                    if *count < limit {
                        *count += 1;
                        true
                    } else {
                        false
                    }
                } else {
                    true
                };
                if acquired {
                    break QueueSlotGuard {
                        active_slots: Arc::clone(&active_slots),
                        slot_notify: Arc::clone(&slot_notify),
                    };
                }

                if let Ok(mut guard) = task.inner.write() {
                    guard.status = DownloadStatus::Queued;
                    guard.phase = "queued".to_string();
                    guard.phase_label = "Waiting in queue...".to_string();
                }
                wake_notify.notify_one();

                tokio::select! {
                    _ = slot_notify.notified() => {}
                    _ = task.stop_notify.notified() => {}
                }
            };

            let result = run_native_task(
                &client,
                &no_redirect_client,
                &task,
                allow_server_filename,
                min_split_bytes,
                &limiter,
                &wake_notify,
            )
            .await;
            drop(slot_guard);
            task.is_running.store(false, Ordering::Release);

            match result {
                Ok(TaskOutcome::Completed) => {
                    let done_ms = now_ms();
                    if let Ok(mut guard) = task.inner.write() {
                        guard.status = DownloadStatus::Complete;
                        guard.phase = "complete".to_string();
                        guard.phase_label = "Complete".to_string();
                        guard.speed_bytes_per_sec = 0;
                        guard.error_message = None;
                        guard.completed_at_ms = Some(done_ms);
                        if guard.total_bytes > 0 {
                            guard.completed_bytes = guard.total_bytes;
                        }
                        guard.single_stream_server = None;
                    }
                    info!(id = %task.id, "Kestrel Native download completed");
                }
                Ok(TaskOutcome::Paused) => {
                    if let Ok(mut guard) = task.inner.write() {
                        guard.status = DownloadStatus::Paused;
                        guard.phase = "paused".to_string();
                        guard.phase_label = "Paused".to_string();
                        guard.speed_bytes_per_sec = 0;
                        guard.single_stream_server = None;
                    }
                    task.persist_state_now();
                    info!(id = %task.id, "Kestrel Native download paused");
                }
                Ok(TaskOutcome::Cancelled) => {
                    let cancel_path = task.inner.read().ok().map(|guard| guard.final_path.clone());
                    if let Some(path) = cancel_path {
                        let _ = tokio::task::spawn_blocking(move || {
                            remove_partial_artifacts_with_retry(&path);
                        })
                        .await;
                    }
                    info!(id = %task.id, "Kestrel Native download cancelled and cleaned up");
                }
                Err(err) => {
                    let (was_cancelled, final_path) = match task.inner.write() {
                        Ok(mut guard) => {
                            if guard.control == ControlSignal::Cancel {
                                (true, Some(guard.final_path.clone()))
                            } else {
                                if guard.control == ControlSignal::Running {
                                    guard.status = DownloadStatus::Error;
                                    guard.phase = "error".to_string();
                                    guard.phase_label = "Download failed".to_string();
                                    guard.speed_bytes_per_sec = 0;
                                    guard.error_message = Some(err.clone());
                                    guard.single_stream_server = None;
                                }
                                (false, None)
                            }
                        }
                        Err(_) => (false, None),
                    };
                    if was_cancelled {
                        if let Some(path) = final_path {
                            let _ = tokio::task::spawn_blocking(move || {
                                remove_partial_artifacts_with_retry(&path);
                            })
                            .await;
                        }
                        info!(id = %task.id, "Kestrel Native download cancelled mid-error; artifacts cleaned");
                    } else {
                        warn!(id = %task.id, error = %err, "Kestrel Native download failed");
                        task.persist_state_now();
                    }
                }
            }

            wake_notify.notify_one();
        });
    }
}

enum TaskOutcome {
    Completed,
    Paused,
    Cancelled,
}

async fn run_native_task(
    client: &Client,
    no_redirect_client: &Client,
    task: &Arc<NativeTask>,
    allow_server_filename: bool,
    min_split_bytes: u64,
    limiter: &Arc<BandwidthLimiter>,
    wake_notify: &Arc<Notify>,
) -> Result<TaskOutcome, String> {
    let (url, cookies, user_agent, referer, save_dir, initial_final_path, max_connections) = {
        let guard = task
            .inner
            .read()
            .map_err(|_| "task lock poisoned".to_string())?;
        (
            guard.url.clone(),
            guard.cookies.clone(),
            guard.user_agent.clone(),
            guard.referer.clone(),
            guard.save_dir.clone(),
            guard.final_path.clone(),
            guard.max_connections,
        )
    };

    if task.control() == ControlSignal::Pause {
        return Ok(TaskOutcome::Paused);
    }
    if task.control() == ControlSignal::Cancel {
        return Ok(TaskOutcome::Cancelled);
    }

    let base_headers = build_request_headers(
        Some(&url),
        user_agent.as_deref(),
        referer.as_deref(),
        cookies.as_deref(),
    );

    let probe_outcome = tokio::select! {
        res = probe_download(no_redirect_client, &url, &base_headers) => res?,
        _ = task.stop_notify.notified() => {
            return Ok(match task.control() {
                ControlSignal::Pause => TaskOutcome::Paused,
                _ => TaskOutcome::Cancelled,
            });
        }
    };
    let probe = probe_outcome.metadata;
    let effective_headers = probe_outcome.effective_headers;
    let initial_stream = probe_outcome.initial_stream;

    // Adopt Content-Disposition filename on fresh downloads when the user didn't specify one.
    let final_path =
        if allow_server_filename && let Some(ref server_name) = probe.suggested_filename {
            allocate_non_colliding_path(&save_dir, server_name)
        } else {
            initial_final_path
        };
    let final_filename = final_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("download")
        .to_string();

    let part_path = part_path_for(&final_path);
    let state_path = state_path_for(&final_path);

    // Check whether we have compatible resumable partial state on disk.
    let mut prior_completed = load_resumable_ranges(&state_path, &part_path, &probe);
    if prior_completed.is_empty()
        && let Ok(guard) = task.inner.read()
        && let Some(coord_arc) = guard.coordinator.as_ref()
        && let Ok(coord) = coord_arc.lock()
        && probe.total_bytes == Some(coord.total_bytes())
        && part_path.is_file()
    {
        prior_completed = coord.completed_ranges();
    }

    let can_multi_segment = probe.supports_ranges
        && probe
            .total_bytes
            .is_some_and(|total| total >= min_split_bytes.saturating_mul(2))
        && max_connections > 1;

    if let Ok(mut guard) = task.inner.write() {
        guard.resolved_url = probe.final_url.clone();
        guard.host = probe.host.clone();
        guard.filename = final_filename;
        guard.final_path = final_path.clone();
        guard.total_bytes = probe.total_bytes.unwrap_or(0);
        guard.supports_ranges = probe.supports_ranges;
        guard.etag = probe.etag.clone();
        guard.last_modified = probe.last_modified.clone();
        guard.status = DownloadStatus::Active;
        guard.phase = "downloading".to_string();
        guard.phase_label = if can_multi_segment {
            "Multi-segment download".to_string()
        } else {
            "Downloading".to_string()
        };
    }
    wake_notify.notify_one();

    // Handle zero-byte remote files cleanly.
    if probe.total_bytes == Some(0) {
        drop(initial_stream);
        let file = PositionalFile::open_or_create(&part_path, Some(0))?;
        file.truncate_zero()?;
        file.sync_data().await?;
        drop(file);
        finalize_partial_file(&part_path, &final_path, &state_path)?;
        return Ok(TaskOutcome::Completed);
    }

    if probe.supports_ranges
        && let Some(total_bytes) = probe.total_bytes
    {
        drop(initial_stream);
        run_ranged_download(
            client,
            task,
            &probe,
            &effective_headers,
            &part_path,
            &final_path,
            &state_path,
            total_bytes,
            prior_completed,
            if can_multi_segment {
                max_connections
            } else {
                1
            },
            min_split_bytes,
            limiter,
            wake_notify,
        )
        .await
    } else {
        run_single_stream_download(
            client,
            task,
            &probe,
            &effective_headers,
            initial_stream,
            &part_path,
            &final_path,
            &state_path,
            limiter,
            wake_notify,
        )
        .await
    }
}

fn load_resumable_ranges(
    state_path: &Path,
    part_path: &Path,
    probe: &ProbeMetadata,
) -> Vec<ByteRange> {
    if !part_path.is_file() {
        return Vec::new();
    }
    let Some(saved) = load_state(state_path) else {
        return Vec::new();
    };
    if !probe.supports_ranges
        || probe.total_bytes.is_none()
        || saved.total_bytes != probe.total_bytes
    {
        return Vec::new();
    }
    // Validate ETag / Last-Modified when both sides provide them to guard against changed remote files.
    if let (Some(a), Some(b)) = (saved.etag.as_deref(), probe.etag.as_deref())
        && a != b
    {
        warn!(
            old_etag = a,
            new_etag = b,
            "remote ETag changed; restarting transfer cleanly"
        );
        return Vec::new();
    }
    if let (Some(a), Some(b)) = (
        saved.last_modified.as_deref(),
        probe.last_modified.as_deref(),
    ) && a != b
    {
        warn!(
            old_lm = a,
            new_lm = b,
            "remote Last-Modified changed; restarting transfer cleanly"
        );
        return Vec::new();
    }
    saved.completed_ranges
}

#[allow(clippy::too_many_arguments)]
async fn run_ranged_download(
    client: &Client,
    task: &Arc<NativeTask>,
    probe: &ProbeMetadata,
    base_headers: &HeaderMap,
    part_path: &Path,
    final_path: &Path,
    state_path: &Path,
    total_bytes: u64,
    prior_completed: Vec<ByteRange>,
    worker_count: u32,
    min_split_bytes: u64,
    limiter: &Arc<BandwidthLimiter>,
    wake_notify: &Arc<Notify>,
) -> Result<TaskOutcome, String> {
    let file = PositionalFile::open_or_create(part_path, Some(total_bytes))?;
    let coordinator = Arc::new(Mutex::new(SegmentCoordinator::new(
        total_bytes,
        prior_completed,
        worker_count,
        min_split_bytes,
    )));

    if let Ok(mut guard) = task.inner.write() {
        guard.coordinator = Some(Arc::clone(&coordinator));
    }

    // Already 100% downloaded on disk (e.g. crashed right before rename)?
    let already_done = coordinator.lock().map(|c| c.is_complete()).unwrap_or(false);
    if already_done {
        file.sync_data().await?;
        drop(file);
        finalize_partial_file(part_path, final_path, state_path)?;
        return Ok(TaskOutcome::Completed);
    }

    let fatal_error: Arc<Mutex<Option<String>>> = Arc::new(Mutex::new(None));
    let checkpoint_stop = Arc::new(AtomicBool::new(false));
    let task_for_ckpt = Arc::clone(task);
    let ckpt_stop_flag = Arc::clone(&checkpoint_stop);
    let checkpoint_handle = tokio::spawn(async move {
        while !ckpt_stop_flag.load(Ordering::Relaxed) {
            tokio::time::sleep(STATE_SAVE_INTERVAL).await;
            if ckpt_stop_flag.load(Ordering::Relaxed) {
                break;
            }
            task_for_ckpt.persist_state_now();
        }
    });

    let mut handles = Vec::with_capacity(worker_count as usize);
    for worker_id in 0..worker_count {
        let client_c = client.clone();
        let task_c = Arc::clone(task);
        let coord_c = Arc::clone(&coordinator);
        let file_c = file.clone();
        let url_c = probe.final_url.clone();
        let host_c = probe.host.clone();
        let headers_c = base_headers.clone();
        let fatal_c = Arc::clone(&fatal_error);
        let limiter_c = Arc::clone(limiter);
        let wake_c = Arc::clone(wake_notify);

        handles.push(tokio::spawn(async move {
            run_segment_worker(
                worker_id, &client_c, &task_c, &coord_c, &file_c, &url_c, &host_c, &headers_c,
                &fatal_c, &limiter_c, &wake_c,
            )
            .await;
        }));
    }

    for handle in handles {
        let _ = handle.await;
    }

    checkpoint_stop.store(true, Ordering::Relaxed);
    checkpoint_handle.abort();
    let _ = checkpoint_handle.await;

    if task.control() == ControlSignal::Cancel {
        drop(file);
        return Ok(TaskOutcome::Cancelled);
    }
    if task.control() == ControlSignal::Pause {
        task.persist_state_now();
        return Ok(TaskOutcome::Paused);
    }

    if let Some(err) = fatal_error.lock().ok().and_then(|g| g.clone()) {
        task.persist_state_now();
        return Err(err);
    }

    let is_complete = coordinator.lock().map(|c| c.is_complete()).unwrap_or(false);
    if !is_complete {
        let done = coordinator.lock().map(|c| c.completed_bytes()).unwrap_or(0);
        task.persist_state_now();
        return Err(format!(
            "Transfer stopped prematurely ({done}/{total_bytes} bytes downloaded)."
        ));
    }

    file.sync_data().await?;
    drop(file);
    finalize_partial_file(part_path, final_path, state_path)?;
    Ok(TaskOutcome::Completed)
}

#[allow(clippy::too_many_arguments)]
async fn run_segment_worker(
    worker_id: u32,
    client: &Client,
    task: &Arc<NativeTask>,
    coordinator: &Arc<Mutex<SegmentCoordinator>>,
    file: &PositionalFile,
    url: &str,
    host: &str,
    base_headers: &HeaderMap,
    fatal_error: &Arc<Mutex<Option<String>>>,
    limiter: &Arc<BandwidthLimiter>,
    wake_notify: &Arc<Notify>,
) {
    loop {
        if task.control() != ControlSignal::Running {
            break;
        }
        if has_fatal_error(fatal_error) {
            break;
        }
        // Respect adaptive 429 concurrency throttling cleanly.
        if worker_id >= task.throttle_limit.load(Ordering::Relaxed) {
            break;
        }

        let range = {
            let Ok(mut coord) = coordinator.lock() else {
                break;
            };
            coord.checkout_or_steal(worker_id, url, host)
        };
        let Some(initial_range) = range else {
            break;
        };

        let mut cursor = initial_range.start;
        let mut attempt = 0u32;

        loop {
            if task.control() != ControlSignal::Running || has_fatal_error(fatal_error) {
                if let Ok(mut coord) = coordinator.lock() {
                    coord.release_segment(worker_id);
                }
                return;
            }

            let target_end = coordinator
                .lock()
                .ok()
                .and_then(|c| c.current_end(worker_id))
                .unwrap_or(cursor);
            if cursor >= target_end {
                break;
            }

            let mut req_headers = base_headers.clone();
            let range_val = format!("bytes={}-{}", cursor, target_end - 1);
            if let Ok(hv) = HeaderValue::from_str(&range_val) {
                req_headers.insert(RANGE, hv);
            }

            if let Ok(mut coord) = coordinator.lock() {
                coord.set_worker_status(
                    worker_id,
                    if attempt == 0 {
                        "connecting"
                    } else {
                        "retrying"
                    },
                );
            }

            let send_res = tokio::select! {
                res = client.get(url).headers(req_headers).send() => res,
                _ = task.stop_notify.notified() => {
                    if let Ok(mut coord) = coordinator.lock() {
                        coord.release_segment(worker_id);
                    }
                    return;
                }
            };

            let mut response = match send_res {
                Ok(resp) => resp,
                Err(err) => {
                    attempt += 1;
                    if attempt > MAX_SEGMENT_RETRIES {
                        set_fatal_once(
                            task,
                            fatal_error,
                            format!("Network error after {MAX_SEGMENT_RETRIES} retries: {err}"),
                        );
                        if let Ok(mut coord) = coordinator.lock() {
                            coord.release_segment(worker_id);
                        }
                        return;
                    }
                    if !sleep_or_stop(task, backoff_delay(attempt, None)).await {
                        if let Ok(mut coord) = coordinator.lock() {
                            coord.release_segment(worker_id);
                        }
                        return;
                    }
                    continue;
                }
            };

            let status = response.status();
            if status == StatusCode::TOO_MANY_REQUESTS {
                // Adaptively halve active workers when server rate-limits connections.
                let prev_limit = task.throttle_limit.load(Ordering::Relaxed);
                let next_limit = (prev_limit / 2).max(1);
                task.throttle_limit.store(next_limit, Ordering::Relaxed);

                let retry_after_secs = response
                    .headers()
                    .get(RETRY_AFTER)
                    .and_then(|v| v.to_str().ok())
                    .and_then(|s| s.trim().parse::<u64>().ok());

                if worker_id >= next_limit {
                    if let Ok(mut coord) = coordinator.lock() {
                        coord.release_segment(worker_id);
                    }
                    return;
                }

                attempt += 1;
                if attempt > MAX_SEGMENT_RETRIES {
                    set_fatal_once(task, fatal_error, format_http_status_error(status));
                    if let Ok(mut coord) = coordinator.lock() {
                        coord.release_segment(worker_id);
                    }
                    return;
                }
                if !sleep_or_stop(task, backoff_delay(attempt, retry_after_secs)).await {
                    if let Ok(mut coord) = coordinator.lock() {
                        coord.release_segment(worker_id);
                    }
                    return;
                }
                continue;
            }

            if status.is_server_error() || status == StatusCode::REQUEST_TIMEOUT {
                attempt += 1;
                if attempt > MAX_SEGMENT_RETRIES {
                    set_fatal_once(task, fatal_error, format_http_status_error(status));
                    if let Ok(mut coord) = coordinator.lock() {
                        coord.release_segment(worker_id);
                    }
                    return;
                }
                if !sleep_or_stop(task, backoff_delay(attempt, None)).await {
                    if let Ok(mut coord) = coordinator.lock() {
                        coord.release_segment(worker_id);
                    }
                    return;
                }
                continue;
            }

            if status != StatusCode::PARTIAL_CONTENT {
                // Fatal non-retryable HTTP status (e.g. 401/403/404/410 expired signed link).
                set_fatal_once(task, fatal_error, format_http_status_error(status));
                if let Ok(mut coord) = coordinator.lock() {
                    coord.release_segment(worker_id);
                }
                return;
            }

            // Stream bytes into local 256 KiB write buffer, checking dynamic work-stealing end boundary.
            let mut local_buf: Vec<u8> = Vec::with_capacity(WRITE_BUFFER_BYTES);
            let mut last_flush = Instant::now();
            let mut speed_window_start = Instant::now();
            let mut speed_window_bytes = 0u64;
            let mut smoothed_speed = 0u64;
            let mut stream_err: Option<String> = None;

            loop {
                if task.control() != ControlSignal::Running || has_fatal_error(fatal_error) {
                    break;
                }
                let live_end = coordinator
                    .lock()
                    .ok()
                    .and_then(|c| c.current_end(worker_id))
                    .unwrap_or(cursor);
                let buffered_end = cursor.saturating_add(local_buf.len() as u64);
                if buffered_end >= live_end {
                    break;
                }

                let next_chunk = tokio::select! {
                    res = tokio::time::timeout(STREAM_CHUNK_TIMEOUT, response.chunk()) => res,
                    _ = task.stop_notify.notified() => break,
                };

                match next_chunk {
                    Ok(Ok(Some(chunk))) => {
                        attempt = 0; // Healthy data resets retry counter.
                        let live_end = coordinator
                            .lock()
                            .ok()
                            .and_then(|c| c.current_end(worker_id))
                            .unwrap_or(cursor);
                        let allowed = live_end
                            .saturating_sub(cursor.saturating_add(local_buf.len() as u64))
                            as usize;
                        if allowed == 0 {
                            break;
                        }
                        let take_len = chunk.len().min(allowed);
                        limiter.acquire(take_len, &task.stop_notify).await;
                        local_buf.extend_from_slice(&chunk[..take_len]);
                        speed_window_bytes = speed_window_bytes.saturating_add(take_len as u64);

                        let elapsed = speed_window_start.elapsed();
                        if elapsed >= Duration::from_millis(250) {
                            let inst_bps = ((speed_window_bytes as f64) / elapsed.as_secs_f64())
                                .round() as u64;
                            smoothed_speed = if smoothed_speed == 0 {
                                inst_bps
                            } else {
                                (smoothed_speed * 6 + inst_bps * 4) / 10
                            };
                            speed_window_start = Instant::now();
                            speed_window_bytes = 0;
                        }

                        if local_buf.len() >= WRITE_BUFFER_BYTES
                            || last_flush.elapsed() >= FLUSH_INTERVAL
                            || cursor.saturating_add(local_buf.len() as u64) >= live_end
                        {
                            if smoothed_speed == 0 && speed_window_bytes > 0 {
                                let secs = elapsed.as_secs_f64().max(0.05);
                                smoothed_speed =
                                    ((speed_window_bytes as f64) / secs).round() as u64;
                            }
                            let to_write = std::mem::replace(
                                &mut local_buf,
                                Vec::with_capacity(WRITE_BUFFER_BYTES),
                            );
                            let written = to_write.len() as u64;
                            if let Err(err) = file.write_all_at(cursor, to_write).await {
                                set_fatal_once(task, fatal_error, err);
                                if let Ok(mut coord) = coordinator.lock() {
                                    coord.release_segment(worker_id);
                                }
                                return;
                            }
                            cursor = cursor.saturating_add(written);
                            last_flush = Instant::now();
                            if let Ok(mut coord) = coordinator.lock() {
                                let _ = coord.commit_written(worker_id, cursor, smoothed_speed);
                            }
                            wake_notify.notify_one();
                        }
                    }
                    Ok(Ok(None)) => break,
                    Ok(Err(err)) => {
                        stream_err = Some(format!("Stream interrupted: {err}"));
                        break;
                    }
                    Err(_) => {
                        stream_err = Some("Read timed out waiting for server data".to_string());
                        break;
                    }
                }
            }

            // Flush any remaining buffered bytes cleanly before pausing, retrying, or finishing.
            if !local_buf.is_empty() {
                let live_end = coordinator
                    .lock()
                    .ok()
                    .and_then(|c| c.current_end(worker_id))
                    .unwrap_or(cursor);
                let allowed = live_end.saturating_sub(cursor) as usize;
                local_buf.truncate(allowed);
                if !local_buf.is_empty() {
                    let written = local_buf.len() as u64;
                    if let Err(err) = file.write_all_at(cursor, local_buf).await {
                        set_fatal_once(task, fatal_error, err);
                        if let Ok(mut coord) = coordinator.lock() {
                            coord.release_segment(worker_id);
                        }
                        return;
                    }
                    cursor = cursor.saturating_add(written);
                    if let Ok(mut coord) = coordinator.lock() {
                        let _ = coord.commit_written(worker_id, cursor, smoothed_speed);
                    }
                }
            }

            if task.control() != ControlSignal::Running || has_fatal_error(fatal_error) {
                if let Ok(mut coord) = coordinator.lock() {
                    coord.release_segment(worker_id);
                }
                return;
            }

            let final_end = coordinator
                .lock()
                .ok()
                .and_then(|c| c.current_end(worker_id))
                .unwrap_or(cursor);

            if cursor >= final_end {
                break;
            }

            // Stream ended early or dropped with bytes still remaining in this segment: retry!
            attempt += 1;
            if attempt > MAX_SEGMENT_RETRIES {
                set_fatal_once(
                    task,
                    fatal_error,
                    stream_err.unwrap_or_else(|| {
                        "Remote server closed the connection before completing the file."
                            .to_string()
                    }),
                );
                if let Ok(mut coord) = coordinator.lock() {
                    coord.release_segment(worker_id);
                }
                return;
            }
            if !sleep_or_stop(task, backoff_delay(attempt, None)).await {
                if let Ok(mut coord) = coordinator.lock() {
                    coord.release_segment(worker_id);
                }
                return;
            }
        }

        if let Ok(mut coord) = coordinator.lock() {
            coord.release_segment(worker_id);
        }
        wake_notify.notify_one();
    }
}

#[allow(clippy::too_many_arguments)]
async fn run_single_stream_download(
    client: &Client,
    task: &Arc<NativeTask>,
    probe: &ProbeMetadata,
    base_headers: &HeaderMap,
    initial_stream: Option<reqwest::Response>,
    part_path: &Path,
    final_path: &Path,
    state_path: &Path,
    limiter: &Arc<BandwidthLimiter>,
    wake_notify: &Arc<Notify>,
) -> Result<TaskOutcome, String> {
    let file = PositionalFile::open_or_create(part_path, probe.total_bytes)?;
    file.truncate_zero()?;
    if let Ok(mut guard) = task.inner.write() {
        guard.completed_bytes = 0;
        guard.speed_bytes_per_sec = 0;
    }

    let mut response = if let Some(open_resp) = initial_stream {
        open_resp
    } else {
        tokio::select! {
            res = client.get(&probe.final_url).headers(base_headers.clone()).send() => {
                res.map_err(|err| format!("Connection failed: {err}"))?
            }
            _ = task.stop_notify.notified() => {
                return Ok(match task.control() {
                    ControlSignal::Pause => TaskOutcome::Paused,
                    _ => TaskOutcome::Cancelled,
                });
            }
        }
    };

    if !response.status().is_success() {
        return Err(format_http_status_error(response.status()));
    }

    let expected_total = response.content_length().or(probe.total_bytes);
    if let Ok(mut guard) = task.inner.write() {
        if let Some(total) = expected_total {
            guard.total_bytes = total;
        }
        guard.single_stream_server = Some(DownloadConnectionInfo {
            index: 1,
            uri: probe.final_url.clone(),
            host: probe.host.clone(),
            speed_bytes_per_sec: 0,
            status: "receiving".to_string(),
        });
    }

    let mut offset = 0u64;
    let mut local_buf: Vec<u8> = Vec::with_capacity(WRITE_BUFFER_BYTES);
    let mut last_flush = Instant::now();
    let mut speed_window_start = Instant::now();
    let mut speed_window_bytes = 0u64;
    let mut smoothed_speed = 0u64;

    loop {
        if task.control() != ControlSignal::Running {
            break;
        }
        let next_chunk = tokio::select! {
            res = tokio::time::timeout(STREAM_CHUNK_TIMEOUT, response.chunk()) => res,
            _ = task.stop_notify.notified() => break,
        };

        match next_chunk {
            Ok(Ok(Some(chunk))) => {
                limiter.acquire(chunk.len(), &task.stop_notify).await;
                local_buf.extend_from_slice(&chunk);
                speed_window_bytes = speed_window_bytes.saturating_add(chunk.len() as u64);

                if local_buf.len() >= WRITE_BUFFER_BYTES || last_flush.elapsed() >= FLUSH_INTERVAL {
                    let to_write =
                        std::mem::replace(&mut local_buf, Vec::with_capacity(WRITE_BUFFER_BYTES));
                    let len = to_write.len() as u64;
                    file.write_all_at(offset, to_write).await?;
                    offset = offset.saturating_add(len);
                    last_flush = Instant::now();

                    let elapsed = speed_window_start.elapsed();
                    let speed = if elapsed >= Duration::from_millis(200) {
                        let inst_bps =
                            ((speed_window_bytes as f64) / elapsed.as_secs_f64()).round() as u64;
                        smoothed_speed = if smoothed_speed == 0 {
                            inst_bps
                        } else {
                            (smoothed_speed * 6 + inst_bps * 4) / 10
                        };
                        speed_window_start = Instant::now();
                        speed_window_bytes = 0;
                        Some(smoothed_speed)
                    } else if smoothed_speed == 0 && speed_window_bytes > 0 {
                        let secs = elapsed.as_secs_f64().max(0.05);
                        smoothed_speed = ((speed_window_bytes as f64) / secs).round() as u64;
                        Some(smoothed_speed)
                    } else {
                        None
                    };

                    if let Ok(mut guard) = task.inner.write() {
                        guard.completed_bytes = offset;
                        if let Some(bps) = speed {
                            guard.speed_bytes_per_sec = bps;
                            if let Some(srv) = guard.single_stream_server.as_mut() {
                                srv.speed_bytes_per_sec = bps;
                            }
                        }
                    }
                    wake_notify.notify_one();
                }
            }
            Ok(Ok(None)) => break,
            Ok(Err(err)) => return Err(format!("Stream interrupted: {err}")),
            Err(_) => return Err("Read timed out waiting for server data.".to_string()),
        }
    }

    if !local_buf.is_empty() {
        let len = local_buf.len() as u64;
        file.write_all_at(offset, local_buf).await?;
        offset = offset.saturating_add(len);
        if let Ok(mut guard) = task.inner.write() {
            guard.completed_bytes = offset;
        }
    }

    if task.control() == ControlSignal::Cancel {
        drop(response);
        drop(file);
        return Ok(TaskOutcome::Cancelled);
    }
    if task.control() == ControlSignal::Pause {
        return Ok(TaskOutcome::Paused);
    }

    if let Some(expected) = expected_total
        && offset < expected
    {
        return Err(format!(
            "Connection closed early ({offset}/{expected} bytes received)."
        ));
    }

    if let Ok(mut guard) = task.inner.write() {
        guard.total_bytes = offset;
        guard.completed_bytes = offset;
    }

    file.sync_data().await?;
    drop(file);
    finalize_partial_file(part_path, final_path, state_path)?;
    Ok(TaskOutcome::Completed)
}

fn has_fatal_error(slot: &Arc<Mutex<Option<String>>>) -> bool {
    slot.lock().map(|g| g.is_some()).unwrap_or(false)
}

fn set_fatal_once(task: &Arc<NativeTask>, slot: &Arc<Mutex<Option<String>>>, message: String) {
    let mut should_wake = false;
    if let Ok(mut guard) = slot.lock()
        && guard.is_none()
    {
        *guard = Some(message);
        should_wake = true;
    }
    if should_wake {
        task.stop_notify.notify_waiters();
    }
}

fn backoff_delay(attempt: u32, retry_after_secs: Option<u64>) -> Duration {
    if let Some(secs) = retry_after_secs {
        return Duration::from_secs(secs.clamp(1, 15));
    }
    let ms = 500u64.saturating_mul(1u64 << attempt.saturating_sub(1).min(4));
    Duration::from_millis(ms.min(8_000))
}

async fn sleep_or_stop(task: &Arc<NativeTask>, delay: Duration) -> bool {
    tokio::select! {
        _ = tokio::time::sleep(delay) => task.control() == ControlSignal::Running,
        _ = task.stop_notify.notified() => false,
    }
}
