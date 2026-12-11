use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RegistryHive {
    Hklm,
    HklmWow6432,
    Hkcu,
    Appx,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ScanMode {
    Safe,
    #[default]
    Moderate,
    Advanced,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledApp {
    pub id: String,
    pub display_name: String,
    pub publisher: Option<String>,
    pub display_version: Option<String>,
    pub install_location: Option<String>,
    pub uninstall_string: Option<String>,
    pub quiet_uninstall_string: Option<String>,
    pub estimated_size_kb: u64,
    pub install_date: Option<String>,
    pub registry_key_path: String,
    pub hive: RegistryHive,
    #[serde(default)]
    pub architecture: String,
    #[serde(default)]
    pub url_info_about: Option<String>,
    #[serde(default)]
    pub display_icon: Option<String>,
    #[serde(default)]
    pub icon_data_url: Option<String>,
    #[serde(default)]
    pub package_full_name: Option<String>,
    #[serde(default)]
    pub package_family_name: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum LeftoverKind {
    File,
    Directory,
    RegistryKey,
    RegistryValue,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum LeftoverConfidence {
    High,
    Medium,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LeftoverItem {
    pub id: String,
    pub kind: LeftoverKind,
    pub path: String,
    pub confidence: LeftoverConfidence,
    pub reason: String,
    pub size_bytes: u64,
    #[serde(default)]
    pub value_name: Option<String>,
    #[serde(default)]
    pub modified_at_ms: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LeftoverScanResult {
    pub app_id: String,
    pub app_name: String,
    pub scan_mode: ScanMode,
    pub items: Vec<LeftoverItem>,
    pub skipped_blocked_count: usize,
    pub total_reclaimable_bytes: u64,
    pub registry_key_count: usize,
    pub registry_value_count: usize,
    pub folder_count: usize,
    pub file_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MsiHealthStatus {
    pub is_msi: bool,
    pub product_guid: Option<String>,
    pub rewrite_i_to_x: bool,
    pub missing_source_detected: bool,
    pub missing_path: Option<String>,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UninstallRunResult {
    pub app_id: String,
    pub launched_command: String,
    pub exit_code: Option<i32>,
    pub succeeded: bool,
    pub message: String,
    #[serde(default)]
    pub broken_msi_detected: bool,
    #[serde(default)]
    pub msi_auto_fixed_flag: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RestorePointResult {
    pub created: bool,
    pub note: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingUninstallSession {
    pub id: String,
    pub app: InstalledApp,
    pub scan_mode: ScanMode,
    pub restore_point_created: bool,
    pub restore_point_note: String,
    pub started_at_ms: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupRequest {
    pub app_id: String,
    pub app_name: String,
    pub selected_items: Vec<LeftoverItem>,
    pub create_restore_point: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ElevatedCleanupOutput {
    pub report: Option<CleanupReport>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupFailure {
    pub path: String,
    pub error: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupReport {
    pub backup_reg_files: Vec<String>,
    pub restore_point_created: bool,
    pub restore_point_note: String,
    pub trashed_files: Vec<String>,
    pub deleted_registry_keys: Vec<String>,
    pub blocked_items: Vec<String>,
    pub failed_items: Vec<CleanupFailure>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrokenShortcutItem {
    pub id: String,
    pub name: String,
    pub shortcut_path: String,
    pub target_path: String,
    pub location_label: String,
    pub size_bytes: u64,
    pub modified_at_ms: Option<u64>,
    pub requires_elevation: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BrokenShortcutScanResult {
    pub items: Vec<BrokenShortcutItem>,
    pub scanned_count: usize,
    pub skipped_count: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RunningProcessInfo {
    pub pid: u32,
    pub name: String,
    pub exe_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CloseProcessesResult {
    pub closed_pids: Vec<u32>,
    pub failed_pids: Vec<u32>,
}
