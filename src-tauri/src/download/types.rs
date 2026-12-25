use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DownloadEngine {
    Aria2,
    YtDlp,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DownloadStatus {
    Queued,
    Active,
    Paused,
    Complete,
    Error,
    Removed,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadItem {
    pub id: String,
    pub gid: Option<String>,
    pub engine: DownloadEngine,
    pub url: String,
    pub filename: String,
    pub save_dir: String,
    pub file_path: String,
    pub total_bytes: u64,
    pub completed_bytes: u64,
    pub speed_bytes_per_sec: u64,
    pub progress: f64,
    pub eta_seconds: Option<u64>,
    pub connections: u32,
    #[serde(default)]
    pub max_connections: u32,
    pub status: DownloadStatus,
    #[serde(default)]
    pub phase: Option<String>,
    #[serde(default)]
    pub phase_label: Option<String>,
    #[serde(default)]
    pub num_pieces: u32,
    #[serde(default)]
    pub completed_pieces: u32,
    #[serde(default)]
    pub piece_length: u64,
    #[serde(default)]
    pub chunk_map: Vec<u8>,
    pub error_message: Option<String>,
    pub created_at_ms: u64,
    #[serde(default)]
    pub completed_at_ms: Option<u64>,
    #[serde(default)]
    pub duration_secs: Option<u64>,
}

/// Live per-connection status returned on-demand by `aria2.getServers`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadConnectionInfo {
    pub index: u32,
    pub uri: String,
    pub host: String,
    pub speed_bytes_per_sec: u64,
    pub status: String,
}

/// Detailed IDM-style transfer inspection payload fetched only when the user opens Details.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadTransferDetails {
    pub id: String,
    pub engine: DownloadEngine,
    pub status: DownloadStatus,
    pub phase: String,
    pub phase_label: String,
    pub assembly_mode: String,
    pub active_connections: u32,
    pub max_connections: u32,
    pub num_pieces: u32,
    pub completed_pieces: u32,
    pub piece_length: u64,
    pub chunk_map: Vec<u8>,
    pub servers: Vec<DownloadConnectionInfo>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AddDownloadRequest {
    pub url: String,
    pub filename: Option<String>,
    pub save_dir: Option<String>,
    pub cookies: Option<String>,
    pub user_agent: Option<String>,
    pub referer: Option<String>,
    pub force_engine: Option<DownloadEngine>,
    #[serde(default)]
    pub quality_preset: Option<String>,
}

/// Request to replace an expired/broken download URL while resuming the existing partial file on disk.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RefreshDownloadUrlRequest {
    pub id: String,
    pub new_url: String,
    #[serde(default)]
    pub cookies: Option<String>,
    #[serde(default)]
    pub user_agent: Option<String>,
    #[serde(default)]
    pub referer: Option<String>,
}

/// Armed state when Kestrel is waiting for Chrome Extension to capture a fresh replacement URL
/// for a paused/errored download instead of starting a new queue item.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingUrlRefresh {
    pub id: String,
    pub filename: String,
    pub old_url: String,
    pub save_dir: String,
    pub armed_at_ms: u64,
}

/// Active browser media tab reported by the Kestrel Chrome Extension over `127.0.0.1`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaTabReport {
    pub tab_id: i64,
    pub url: String,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub audible: bool,
    #[serde(default)]
    pub cookies: Option<String>,
    #[serde(default)]
    pub user_agent: Option<String>,
    #[serde(default)]
    pub removed: bool,
}

/// Pre-filled download target passed from Dynamic Island into the Dashboard options dialog.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadPrefill {
    pub url: Option<String>,
    pub title: Option<String>,
    pub artist: Option<String>,
    pub source_app: Option<String>,
    pub thumbnail_data_url: Option<String>,
    pub cookies: Option<String>,
    pub referer: Option<String>,
    pub user_agent: Option<String>,
    pub url_source: Option<String>,
    #[serde(default)]
    pub engine: Option<DownloadEngine>,
    #[serde(default)]
    pub file_size_bytes: Option<u64>,
}

/// Incoming download intercept request sent by the Chrome Extension or Island drop/paste.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InterceptDownloadRequest {
    pub url: String,
    #[serde(default)]
    pub filename: Option<String>,
    #[serde(default)]
    pub file_size_bytes: Option<u64>,
    #[serde(default)]
    pub cookies: Option<String>,
    #[serde(default)]
    pub user_agent: Option<String>,
    #[serde(default)]
    pub referer: Option<String>,
    #[serde(default)]
    pub source: Option<String>,
}

/// Notification sent by the Chrome Extension after Chrome finishes downloading a
/// browser-session-bound or client-generated `blob:` file so Kestrel can auto-categorize it,
/// log it in Downloads history, and surface the Dynamic Island completion toast.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserCompletedDownloadRequest {
    pub file_path: String,
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub filename: Option<String>,
    #[serde(default)]
    pub file_size_bytes: Option<u64>,
    #[serde(default)]
    pub source: Option<String>,
}

/// Sanitized pending download intercept awaiting user confirmation inside the Dynamic Island.
/// Sensitive headers (`cookies`, `user_agent`, `referer`) remain server-side in Rust until confirmed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingIntercept {
    pub id: String,
    pub url: String,
    pub filename: String,
    pub host: String,
    pub file_size_bytes: Option<u64>,
    pub engine: DownloadEngine,
    pub save_dir: String,
    pub source: String,
    #[serde(skip_serializing)]
    pub cookies: Option<String>,
    #[serde(skip_serializing)]
    pub user_agent: Option<String>,
    #[serde(skip_serializing)]
    pub referer: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadsSnapshot {
    pub items: Vec<DownloadItem>,
    pub active_count: usize,
    pub total_speed_bytes_per_sec: u64,
    pub overall_progress: f64,
    pub primary_item: Option<DownloadItem>,
    pub aria2_ready: bool,
    pub aria2_error: Option<String>,
}

impl Default for DownloadsSnapshot {
    fn default() -> Self {
        Self {
            items: Vec::new(),
            active_count: 0,
            total_speed_bytes_per_sec: 0,
            overall_progress: 0.0,
            primary_item: None,
            aria2_ready: false,
            aria2_error: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BridgeInfo {
    pub bridge_url: String,
    pub ws_url: String,
    pub token: String,
    pub port: u16,
    pub aria2_ready: bool,
    pub default_download_dir: String,
}
