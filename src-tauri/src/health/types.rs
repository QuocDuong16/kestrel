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
    #[serde(default)]
    pub adapter_name: Option<String>,
    #[serde(default)]
    pub connection_type: Option<String>,
    #[serde(default)]
    pub ipv4_address: Option<String>,
    #[serde(default)]
    pub ipv6_address: Option<String>,
    #[serde(default)]
    pub subnet_mask: Option<String>,
    #[serde(default)]
    pub default_gateway: Option<String>,
    #[serde(default)]
    pub dns_servers: Vec<String>,
    #[serde(default)]
    pub link_speed_mbps: Option<u64>,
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
pub struct UnusedAppSuggestion {
    pub app_id: String,
    pub display_name: String,
    pub publisher: Option<String>,
    pub display_version: Option<String>,
    pub estimated_size_bytes: u64,
    pub unused_days: u64,
    pub last_used_source: String,
    #[serde(default)]
    pub icon_data_url: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum UsageTraceCategory {
    System,
    Browser,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageTraceItem {
    pub id: String,
    pub category: UsageTraceCategory,
    pub title: String,
    pub description: String,
    pub item_count: usize,
    pub size_bytes: u64,
    #[serde(default)]
    pub warning_note: Option<String>,
    #[serde(default)]
    pub is_browser_running: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UsageTraceCleanReport {
    pub cleaned_items: usize,
    pub freed_bytes: u64,
    pub cleared_ids: Vec<String>,
    pub errors: Vec<String>,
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
    #[serde(default)]
    pub unused_apps: Vec<UnusedAppSuggestion>,
    #[serde(default)]
    pub usage_traces: Vec<UsageTraceItem>,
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
    #[serde(default)]
    pub clean_usage_trace_ids: Vec<String>,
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
    #[serde(default)]
    pub cleaned_traces_count: usize,
    pub errors: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ElevatedStartupToggleEntry {
    pub id: String,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ElevatedStartupResultEntry {
    pub id: String,
    pub updated: Option<StartupAppItem>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ElevatedStartupOutput {
    pub results: Vec<ElevatedStartupResultEntry>,
    pub error: Option<String>,
}
