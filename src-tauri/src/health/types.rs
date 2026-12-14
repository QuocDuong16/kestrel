use std::collections::HashMap;

use serde::{Deserialize, Serialize};

use crate::cleaner::DeepCleanScanResult;
use crate::uninstaller::{BrokenShortcutItem, BrokenShortcutScanResult};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum HealthStatus {
    Normal,
    Attention,
    Warning,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum HealthStageId {
    PcInfo,
    Network,
    SpaceCleanup,
    StartupApps,
    BrokenShortcuts,
    Security,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthProgressEvent {
    pub current_stage: HealthStageId,
    pub current_label: String,
    pub detail: String,
    pub completed_stages: Vec<HealthStageId>,
    pub stage_badges: HashMap<HealthStageId, String>,
    pub percent: u8,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PcHealthSummary {
    pub os_name: String,
    pub uptime_seconds: u64,
    pub memory_percent: f32,
    pub memory_used_bytes: u64,
    pub memory_total_bytes: u64,
    pub drive_letter: String,
    pub drive_used_percent: f64,
    pub drive_free_bytes: u64,
    pub drive_total_bytes: u64,
    pub pending_reboot: bool,
    pub recommend_ram_boost: bool,
    pub status: HealthStatus,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NetworkHealthSummary {
    pub connected: bool,
    pub latency_ms: Option<u64>,
    pub dns_ok: bool,
    pub proxy_enabled: bool,
    pub proxy_server: Option<String>,
    pub summary: String,
    pub recommend_dns_flush: bool,
    pub status: HealthStatus,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum StartupImpact {
    High,
    Medium,
    Low,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StartupAppItem {
    pub id: String,
    pub name: String,
    pub command: String,
    pub scope: String,
    pub registry_value_name: String,
    pub enabled: bool,
    pub protected: bool,
    pub impact: StartupImpact,
    pub toggleable: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SecurityHealthSummary {
    pub defender_realtime_enabled: Option<bool>,
    pub firewall_enabled: Option<bool>,
    pub summary: String,
    pub status: HealthStatus,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthCheckReport {
    pub checked_at_ms: u64,
    pub score: u8,
    pub pc: PcHealthSummary,
    pub network: NetworkHealthSummary,
    pub space_cleanup: DeepCleanScanResult,
    pub startup_apps: Vec<StartupAppItem>,
    pub broken_shortcuts: BrokenShortcutScanResult,
    pub security: SecurityHealthSummary,
    pub cancelled: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthOptimizeRequest {
    #[serde(default)]
    pub run_ram_boost: bool,
    #[serde(default)]
    pub flush_dns: bool,
    #[serde(default)]
    pub cleanup_target_ids: Vec<String>,
    #[serde(default)]
    pub disable_startup_ids: Vec<String>,
    #[serde(default)]
    pub broken_shortcuts: Vec<BrokenShortcutItem>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HealthOptimizeReport {
    pub freed_ram_bytes: u64,
    pub trimmed_processes: usize,
    pub dns_flushed: bool,
    pub cleanup_freed_bytes: u64,
    pub cleanup_deleted_files: usize,
    pub disabled_startup_count: usize,
    pub removed_shortcuts_count: usize,
    pub errors: Vec<String>,
}
