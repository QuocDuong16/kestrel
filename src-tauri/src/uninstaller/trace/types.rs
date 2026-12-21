use serde::{Deserialize, Serialize};

pub const TRACE_PROGRESS_EVENT: &str = "uninstaller:trace-progress";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TraceMode {
    #[default]
    Installer,
    Manual,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceStartRequest {
    #[serde(default)]
    pub mode: TraceMode,
    #[serde(default)]
    pub installer_path: Option<String>,
    #[serde(default)]
    pub custom_name: Option<String>,
    #[serde(default)]
    pub extra_drives: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TraceStatusSnapshot {
    pub active: bool,
    pub session_id: Option<String>,
    pub app_name: String,
    pub installer_path: Option<String>,
    pub mode: TraceMode,
    pub started_at_ms: u64,
    pub elapsed_secs: u64,
    pub files_detected: usize,
    pub dirs_detected: usize,
    pub watched_roots: Vec<String>,
    pub installer_exited: bool,
}

impl Default for TraceStatusSnapshot {
    fn default() -> Self {
        Self {
            active: false,
            session_id: None,
            app_name: String::new(),
            installer_path: None,
            mode: TraceMode::Installer,
            started_at_ms: 0,
            elapsed_secs: 0,
            files_detected: 0,
            dirs_detected: 0,
            watched_roots: Vec::new(),
            installer_exited: false,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TracedFileEntry {
    pub path: String,
    pub is_dir: bool,
    pub size_bytes: u64,
    #[serde(default)]
    pub child_count: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TracedRegistryEntry {
    pub path: String,
    #[serde(default)]
    pub value_name: Option<String>,
    pub is_key: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TracedProgram {
    pub id: String,
    pub display_name: String,
    #[serde(default)]
    pub publisher: Option<String>,
    #[serde(default)]
    pub display_version: Option<String>,
    #[serde(default)]
    pub installer_path: Option<String>,
    #[serde(default)]
    pub icon_data_url: Option<String>,
    #[serde(default)]
    pub matched_app_id: Option<String>,
    #[serde(default)]
    pub install_location: Option<String>,
    #[serde(default)]
    pub uninstall_string: Option<String>,
    pub traced_at_ms: u64,
    pub duration_secs: u64,
    #[serde(default)]
    pub files: Vec<TracedFileEntry>,
    #[serde(default)]
    pub registry_entries: Vec<TracedRegistryEntry>,
    #[serde(default)]
    pub total_size_bytes: u64,
}
