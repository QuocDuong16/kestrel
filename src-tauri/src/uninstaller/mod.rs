#[cfg(any(target_os = "windows", test))]
pub mod lnk;
pub mod safety;
pub mod sessions;
pub mod trace;
pub mod types;

#[cfg(not(target_os = "windows"))]
mod mock;
#[cfg(target_os = "windows")]
mod win;

use std::fs;
use std::path::Path;

#[cfg(not(target_os = "windows"))]
pub use mock::{
    check_msi_health, cleanup_broken_shortcuts, close_running_processes, create_restore_point,
    create_restore_point_direct, execute_cleanup, execute_cleanup_direct, find_running_processes,
    list_installed_apps, list_store_apps, run_native_uninstaller, scan_broken_shortcuts,
    scan_leftovers,
};
#[cfg(target_os = "windows")]
pub use win::{
    check_msi_health, cleanup_broken_shortcuts, close_running_processes, create_restore_point,
    create_restore_point_direct, execute_cleanup, execute_cleanup_direct, find_running_processes,
    list_installed_apps, list_store_apps, run_native_uninstaller, scan_broken_shortcuts,
    scan_leftovers,
};

#[cfg(target_os = "windows")]
pub(crate) use win::extract_icon_data_url;

pub use types::{
    BrokenShortcutItem, BrokenShortcutScanResult, CleanupReport, CleanupRequest,
    CloseProcessesResult, ElevatedCleanupOutput, InstalledApp, LeftoverScanResult, MsiHealthStatus,
    PendingUninstallSession, RestorePointResult, RunningProcessInfo, ScanMode, UninstallRunResult,
};

/// Executes a single serialized `CleanupRequest` from disk and writes the resulting
/// `ElevatedCleanupOutput` JSON back to `output_path`. Used by the short-lived elevated UAC
/// worker (`kestrel.exe --elevated-cleanup <req.json> <out.json>`).
pub fn run_elevated_worker_job(request_path: &Path, output_path: &Path) -> i32 {
    let output = match fs::read_to_string(request_path) {
        Ok(raw) => match serde_json::from_str::<CleanupRequest>(&raw) {
            Ok(req) => match execute_cleanup_direct(req) {
                Ok(report) => ElevatedCleanupOutput {
                    report: Some(report),
                    error: None,
                },
                Err(err) => ElevatedCleanupOutput {
                    report: None,
                    error: Some(err),
                },
            },
            Err(err) => ElevatedCleanupOutput {
                report: None,
                error: Some(format!("Failed to parse cleanup request JSON: {err}")),
            },
        },
        Err(err) => ElevatedCleanupOutput {
            report: None,
            error: Some(format!("Failed to read cleanup request file: {err}")),
        },
    };

    let succeeded = output.report.is_some();
    if let Ok(serialized) = serde_json::to_string_pretty(&output) {
        let _ = fs::write(output_path, serialized);
    }
    if succeeded { 0 } else { 1 }
}

/// Runs a short-lived elevated UAC helper to create a pre-uninstall Windows System Restore Point
/// and writes the resulting `RestorePointResult` JSON to `output_path`.
pub fn run_elevated_restore_point_job(app_name: &str, output_path: &Path) -> i32 {
    let result = create_restore_point_direct(app_name);
    if let Ok(serialized) = serde_json::to_string_pretty(&result) {
        let _ = fs::write(output_path, serialized);
    }
    if result.created { 0 } else { 1 }
}

#[cfg(test)]
mod tests {
    use std::fs;

    use uuid::Uuid;

    use super::{
        CleanupRequest, ElevatedCleanupOutput, run_elevated_worker_job,
        types::{LeftoverConfidence, LeftoverItem, LeftoverKind},
    };

    #[test]
    fn elevated_worker_job_round_trips_request_and_enforces_blocklist() {
        let dir = std::env::temp_dir().join(format!("kestrel-uac-worker-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap_or_else(|_| unreachable!());
        let req_path = dir.join("request.json");
        let out_path = dir.join("output.json");

        let req = CleanupRequest {
            app_id: "worker-test".to_string(),
            app_name: "WorkerTest".to_string(),
            selected_items: vec![LeftoverItem {
                id: "sys".to_string(),
                kind: LeftoverKind::Directory,
                path: r"C:\Windows\System32".to_string(),
                confidence: LeftoverConfidence::High,
                reason: "test".to_string(),
                size_bytes: 0,
                value_name: None,
                modified_at_ms: None,
            }],
            create_restore_point: false,
        };
        let payload = serde_json::to_string(&req).unwrap_or_else(|_| unreachable!());
        fs::write(&req_path, payload).unwrap_or_else(|_| unreachable!());

        let code = run_elevated_worker_job(&req_path, &out_path);
        assert_eq!(code, 0);

        let raw_out = fs::read_to_string(&out_path).unwrap_or_else(|_| unreachable!());
        let parsed: ElevatedCleanupOutput =
            serde_json::from_str(&raw_out).unwrap_or_else(|_| unreachable!());
        assert!(parsed.error.is_none());
        let report = parsed.report.unwrap_or_else(|| unreachable!());
        assert_eq!(report.blocked_items.len(), 1);

        let _ = fs::remove_dir_all(&dir);
    }
}
