use std::collections::HashMap;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DriveSpaceInfo {
    pub drive_label: String,
    pub total_bytes: u64,
    pub free_bytes: u64,
    pub used_bytes: u64,
    pub used_percent: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoostResult {
    pub ram_before_bytes: u64,
    pub ram_after_bytes: u64,
    pub freed_ram_bytes: u64,
    pub trimmed_processes: usize,
    pub freed_temp_bytes: u64,
    pub deleted_temp_files: usize,
    pub skipped_locked_files: usize,
    pub note: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CleanupCategory {
    SafeTemp,
    AppCache,
    WindowsSystem,
    DevCache,
    RecycleBin,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupTargetEntry {
    pub id: String,
    pub category: CleanupCategory,
    pub title: String,
    pub description: String,
    pub path: String,
    pub size_bytes: u64,
    pub file_count: usize,
    pub requires_elevation: bool,
    pub recommended_checked: bool,
    #[serde(default)]
    pub is_running: bool,
    #[serde(default)]
    pub running_process_name: Option<String>,
    #[serde(default)]
    pub access_denied: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeepCleanScanResult {
    pub targets: Vec<CleanupTargetEntry>,
    pub total_reclaimable_bytes: u64,
    pub drive_info: Option<DriveSpaceInfo>,
    #[serde(default)]
    pub elevated_scan: bool,
    /// Internal-only Prefetch `.pf` executable last-run timestamps collected during an elevated
    /// scan pass (not serialized over WebView IPC).
    #[serde(skip)]
    pub prefetch_mtimes: HashMap<String, u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupTargetFailure {
    pub target_id: String,
    pub error: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeepCleanReport {
    pub freed_bytes: u64,
    pub deleted_files: usize,
    pub skipped_files: usize,
    pub cleared_targets: Vec<String>,
    pub failed_targets: Vec<CleanupTargetFailure>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeepCleanProgressEvent {
    pub target_id: String,
    pub target_title: String,
    pub current_index: usize,
    pub total_targets: usize,
    pub phase: String,
    pub freed_bytes_so_far: u64,
    pub deleted_files_so_far: usize,
    pub completed_target_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ElevatedCleanerOutput {
    pub report: Option<DeepCleanReport>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ElevatedScanMeasurement {
    pub target_id: String,
    pub size_bytes: u64,
    pub file_count: usize,
    pub access_denied: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ElevatedCleanerScanOutput {
    pub measurements: Option<Vec<ElevatedScanMeasurement>>,
    #[serde(default)]
    pub prefetch_mtimes: HashMap<String, u64>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DevProjectArtifact {
    pub id: String,
    pub project_name: String,
    pub kind: String,
    pub path: String,
    pub size_bytes: u64,
    pub last_modified_ms: u64,
    pub age_days: u64,
}

/// Live progress emitted on `cleaner:dev-projects-progress` while scanning workspace roots.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DevScanProgressEvent {
    /// Workspace root currently being walked.
    pub root: String,
    /// `walking` while enumerating directories, `measuring` while sizing a build folder.
    pub phase: String,
    pub scanned_dirs: u64,
    pub found_artifacts: usize,
    pub measured_bytes: u64,
    pub current_path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LargeFileItem {
    pub id: String,
    pub name: String,
    pub path: String,
    pub folder_label: String,
    pub extension: String,
    pub size_bytes: u64,
    pub modified_at_ms: Option<u64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SmartBoostEvent {
    pub ram_percent_before: f32,
    pub freed_ram_bytes: u64,
    pub freed_temp_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunningAppGroup {
    pub id: String,
    pub display_name: String,
    pub exe_name: String,
    pub exe_path: Option<String>,
    pub icon_data_url: Option<String>,
    pub memory_bytes: u64,
    pub process_count: usize,
    pub pids: Vec<u32>,
    pub has_visible_window: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EndProcessResult {
    pub display_name: String,
    pub exe_name: String,
    pub closed_count: usize,
    pub freed_bytes: u64,
    pub still_running_count: usize,
    pub note: String,
}
