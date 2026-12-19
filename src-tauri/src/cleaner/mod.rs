pub mod disk;
#[cfg(not(target_os = "windows"))]
mod mock;
pub mod processes;
pub mod rules;
pub mod scanner;
pub mod smart_boost;
pub mod types;
#[cfg(target_os = "windows")]
mod win;

use std::fs;
use std::path::Path;

use types::{ElevatedCleanerOutput, ElevatedCleanerScanOutput};

pub const CLEANER_PROGRESS_EVENT: &str = "cleaner:progress";
pub const DEV_PROJECTS_PROGRESS_EVENT: &str = "cleaner:dev-projects-progress";

#[cfg(not(target_os = "windows"))]
pub use mock::{
    close_and_clean_target, collect_elevated_prefetch_mtimes, execute_deep_cleanup_direct,
    execute_deep_cleanup_with_progress, get_system_drive_info, run_pc_boost, scan_deep_cleanup,
    scan_deep_cleanup_elevated, scan_elevated_system_targets_direct,
};
#[cfg(target_os = "windows")]
pub use win::{
    close_and_clean_target, collect_elevated_prefetch_mtimes, execute_deep_cleanup_direct,
    execute_deep_cleanup_with_progress, get_system_drive_info, run_pc_boost, scan_deep_cleanup,
    scan_deep_cleanup_elevated, scan_elevated_system_targets_direct,
};
#[cfg(target_os = "windows")]
pub(crate) use win::{
    empty_recycle_bin_direct, is_process_elevated, query_recycle_bin_stats,
    terminate_processes_by_exe,
};

pub use processes::{end_running_app, list_running_apps};
pub use scanner::{scan_dev_projects_with_progress, scan_large_files, trash_cleaner_paths};
pub use types::{
    BoostResult, DeepCleanReport, DeepCleanScanResult, DevProjectArtifact, DriveSpaceInfo,
    EndProcessResult, LargeFileItem, RunningAppGroup,
};

/// Short-lived CLI entry point invoked by `--elevated-cleaner <request.json> <output.json>`.
/// Strictly executes ONLY static allowlisted Windows System Junk target IDs.
pub fn run_elevated_cleaner_job(req_path: &Path, out_path: &Path) -> i32 {
    let outcome = fs::read_to_string(req_path)
        .map_err(|err| format!("Failed to read elevated cleaner request: {err}"))
        .and_then(|raw| {
            serde_json::from_str::<Vec<String>>(&raw)
                .map_err(|err| format!("Failed to parse elevated cleaner request: {err}"))
        })
        .and_then(|target_ids| execute_deep_cleanup_direct(&target_ids, true));

    let payload = match outcome {
        Ok(report) => ElevatedCleanerOutput {
            report: Some(report),
            error: None,
        },
        Err(err) => ElevatedCleanerOutput {
            report: None,
            error: Some(err),
        },
    };

    if let Ok(json) = serde_json::to_string_pretty(&payload) {
        let _ = fs::write(out_path, json);
    }

    if payload.report.is_some() { 0 } else { 1 }
}

/// Short-lived read-only CLI entry point invoked by `--elevated-cleaner-scan <output.json>`.
/// Strictly measures ONLY static allowlisted Windows System Junk folders and deletes nothing.
pub fn run_elevated_cleaner_scan_job(out_path: &Path) -> i32 {
    let payload = match scan_elevated_system_targets_direct() {
        Ok(measurements) => ElevatedCleanerScanOutput {
            measurements: Some(measurements),
            prefetch_mtimes: collect_elevated_prefetch_mtimes(),
            error: None,
        },
        Err(err) => ElevatedCleanerScanOutput {
            measurements: None,
            prefetch_mtimes: std::collections::HashMap::new(),
            error: Some(err),
        },
    };

    if let Ok(json) = serde_json::to_string_pretty(&payload) {
        let _ = fs::write(out_path, json);
    }

    if payload.measurements.is_some() { 0 } else { 1 }
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use std::fs;

    use uuid::Uuid;

    use super::{get_system_drive_info, run_elevated_cleaner_job, run_elevated_cleaner_scan_job};
    use crate::cleaner::types::{ElevatedCleanerOutput, ElevatedCleanerScanOutput};

    #[test]
    fn get_system_drive_info_returns_valid_capacity() {
        let drive = get_system_drive_info().expect("drive info");
        assert!(drive.total_bytes > 0);
        assert!((0.0..=100.0).contains(&drive.used_percent));
    }

    #[cfg(not(target_os = "windows"))]
    #[test]
    fn mock_boost_and_deep_cleanup_work_on_linux() {
        let boost = super::run_pc_boost(Some("Spotify")).expect("pc boost");
        assert!(boost.freed_ram_bytes > 0);
        assert!(boost.trimmed_processes > 0);

        let scan = super::scan_deep_cleanup().expect("scan");
        assert!(!scan.targets.is_empty());
        assert!(scan.total_reclaimable_bytes > 0);

        let mut progress_events = Vec::new();
        let report = super::execute_deep_cleanup_with_progress(
            &["user-temp".to_string(), "chrome-cache".to_string()],
            |evt| progress_events.push(evt),
        )
        .expect("execute cleanup");
        assert_eq!(report.cleared_targets.len(), 2);
        assert!(report.freed_bytes > 0);
        assert!(progress_events.len() >= 3);
        assert_eq!(
            progress_events.last().map(|e| e.phase.as_str()),
            Some("done")
        );
    }

    #[test]
    fn elevated_cleaner_job_enforces_static_allowlist() {
        let dir = std::env::temp_dir().join(format!("kestrel-elev-clean-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).expect("create dir");
        let req = dir.join("req.json");
        let out = dir.join("out.json");

        // On Windows CI, test only rejected targets so `cargo test` never modifies `C:\Windows\Temp`.
        #[cfg(not(target_os = "windows"))]
        let payload = r#"["win-temp", "chrome-cache", "C:\\Windows\\System32"]"#;
        #[cfg(target_os = "windows")]
        let payload = r#"["chrome-cache", "C:\\Windows\\System32"]"#;

        fs::write(&req, payload).expect("write req");
        let code = run_elevated_cleaner_job(&req, &out);
        assert_eq!(code, 0);

        let raw = fs::read_to_string(&out).expect("read out");
        let parsed: ElevatedCleanerOutput = serde_json::from_str(&raw).expect("parse out");
        let report = parsed.report.expect("report");
        #[cfg(not(target_os = "windows"))]
        assert_eq!(report.cleared_targets, vec!["win-temp".to_string()]);
        #[cfg(target_os = "windows")]
        assert!(report.cleared_targets.is_empty());
        assert_eq!(report.failed_targets.len(), 2);

        // Read-only elevated scan worker writes measurements for allowlisted system targets.
        let scan_out = dir.join("scan-out.json");
        let scan_code = run_elevated_cleaner_scan_job(&scan_out);
        assert_eq!(scan_code, 0);
        let scan_raw = fs::read_to_string(&scan_out).expect("read scan out");
        let scan_parsed: ElevatedCleanerScanOutput =
            serde_json::from_str(&scan_raw).expect("parse scan out");
        let measurements = scan_parsed.measurements.expect("measurements");
        assert!(!measurements.is_empty());

        let _ = fs::remove_dir_all(&dir);
    }
}
