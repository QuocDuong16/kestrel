#[cfg(not(target_os = "windows"))]
mod mock;
pub mod rules;
pub mod traces;
pub mod types;
#[cfg(any(target_os = "windows", test))]
pub mod unused;
#[cfg(target_os = "windows")]
mod win;

use std::collections::HashMap;
use std::fs;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, RwLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use tauri::{AppHandle, Emitter};

use crate::cleaner::{self, DeepCleanScanResult, DriveSpaceInfo};
use crate::uninstaller::{self, BrokenShortcutScanResult};

#[cfg(not(target_os = "windows"))]
pub use mock::{
    check_network, check_security_status, clean_usage_traces_direct,
    close_browsers_and_clean_traces, detect_unused_apps, flush_dns_cache, list_startup_apps,
    open_windows_security, read_pc_info, scan_usage_traces, set_startup_app_enabled,
    set_startup_app_enabled_direct, set_startup_apps_enabled_batch,
};
#[cfg(target_os = "windows")]
pub use win::{
    check_network, check_security_status, clean_usage_traces_direct,
    close_browsers_and_clean_traces, detect_unused_apps, flush_dns_cache, list_startup_apps,
    open_windows_security, read_pc_info, scan_usage_traces, set_startup_app_enabled,
    set_startup_app_enabled_direct, set_startup_apps_enabled_batch,
};

pub use types::{
    ElevatedStartupOutput, ElevatedStartupResultEntry, ElevatedStartupToggleEntry,
    HealthCheckReport, HealthOptimizeReport, HealthOptimizeRequest, HealthProgressEvent,
    HealthStageId, HealthStatus, NetworkHealthSummary, PcHealthSummary, SecurityHealthSummary,
    StartupAppItem, UsageTraceCleanReport,
};

pub const HEALTH_PROGRESS_EVENT: &str = "health:progress";

#[derive(Default)]
pub struct HealthCheckState {
    cancel_flag: Arc<AtomicBool>,
    last_report: RwLock<Option<HealthCheckReport>>,
}

impl HealthCheckState {
    pub fn reset_cancel(&self) -> Arc<AtomicBool> {
        self.cancel_flag.store(false, Ordering::SeqCst);
        Arc::clone(&self.cancel_flag)
    }

    pub fn request_cancel(&self) {
        self.cancel_flag.store(true, Ordering::SeqCst);
    }

    pub fn last_report(&self) -> Option<HealthCheckReport> {
        self.last_report.read().ok().and_then(|g| g.clone())
    }

    pub fn set_last_report(&self, report: HealthCheckReport) {
        if let Ok(mut guard) = self.last_report.write() {
            *guard = Some(report);
        }
    }

    pub fn sync_startup_toggle(&self, updated: &StartupAppItem) {
        if let Ok(mut guard) = self.last_report.write()
            && let Some(report) = guard.as_mut()
        {
            if let Some(entry) = report
                .startup_apps
                .iter_mut()
                .find(|item| item.id == updated.id)
            {
                entry.enabled = updated.enabled;
            }
            report.score = rules::compute_health_score(
                &report.pc,
                &report.network,
                &report.space_cleanup,
                &report.startup_apps,
                &report.broken_shortcuts,
                &report.security,
            );
        }
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
        .unwrap_or(0)
}

fn format_bytes_short(bytes: u64) -> String {
    const GIB: f64 = 1024.0 * 1024.0 * 1024.0;
    const MIB: f64 = 1024.0 * 1024.0;
    if bytes as f64 >= GIB {
        format!("{:.2} GB", bytes as f64 / GIB)
    } else if bytes as f64 >= MIB {
        format!("{:.1} MB", bytes as f64 / MIB)
    } else if bytes > 0 {
        format!("{} KB", (bytes / 1024).max(1))
    } else {
        "Clean".to_string()
    }
}

fn emit_progress(
    app: &AppHandle,
    current_stage: HealthStageId,
    current_label: &str,
    detail: &str,
    completed: &[HealthStageId],
    stage_badges: &HashMap<HealthStageId, String>,
    percent: u8,
) {
    let _ = app.emit(
        HEALTH_PROGRESS_EVENT,
        HealthProgressEvent {
            current_stage,
            current_label: current_label.to_string(),
            detail: detail.to_string(),
            completed_stages: completed.to_vec(),
            stage_badges: stage_badges.clone(),
            percent,
        },
    );
}

fn empty_space_cleanup(drive: DriveSpaceInfo) -> DeepCleanScanResult {
    DeepCleanScanResult {
        targets: Vec::new(),
        total_reclaimable_bytes: 0,
        drive_info: Some(drive),
        elevated_scan: false,
        prefetch_mtimes: HashMap::new(),
    }
}

/// Runs the guided 6-stage PC Health Check sequentially, emitting live stage events and
/// honoring mid-scan cancellation cleanly. When `allow_elevated` is true, Stage 3 invokes the
/// read-only elevated UAC scan helper so protected Windows System Junk folders are measured
/// accurately (falling back silently to standard Zero-UAC scan if UAC is declined).
pub fn run_health_check_sync(
    app: &AppHandle,
    cancel: &AtomicBool,
    allow_elevated: bool,
) -> Result<HealthCheckReport, String> {
    let mut completed: Vec<HealthStageId> = Vec::with_capacity(6);
    let mut badges: HashMap<HealthStageId, String> = HashMap::new();

    // Stage 1: PC Information & Resources
    emit_progress(
        app,
        HealthStageId::PcInfo,
        "PC Information",
        "Checking memory pressure, system drive & uptime...",
        &completed,
        &badges,
        8,
    );
    let pc = read_pc_info();
    let pc_badge = match pc.status {
        HealthStatus::Normal => "Normal".to_string(),
        HealthStatus::Attention => format!("RAM {}%", pc.memory_percent.round() as u32),
        HealthStatus::Warning => format!("RAM {}% · Attention", pc.memory_percent.round() as u32),
    };
    badges.insert(HealthStageId::PcInfo, pc_badge);
    completed.push(HealthStageId::PcInfo);
    std::thread::sleep(Duration::from_millis(140));

    if cancel.load(Ordering::SeqCst) {
        return Ok(build_cancelled_report(pc));
    }

    // Stage 2: Network Check
    emit_progress(
        app,
        HealthStageId::Network,
        "Network Check",
        "Diagnosing DNS resolution, latency & system proxy...",
        &completed,
        &badges,
        25,
    );
    let network = check_network();
    let net_badge = if !network.connected {
        "Offline".to_string()
    } else if let Some(ms) = network.latency_ms {
        if network.status == HealthStatus::Normal {
            format!("Normal · {ms} ms")
        } else {
            format!("{ms} ms")
        }
    } else {
        "Attention".to_string()
    };
    badges.insert(HealthStageId::Network, net_badge);
    completed.push(HealthStageId::Network);
    std::thread::sleep(Duration::from_millis(120));

    if cancel.load(Ordering::SeqCst) {
        return Ok(HealthCheckReport {
            network,
            ..build_cancelled_report(pc)
        });
    }

    // Stage 3: Space Cleanup
    emit_progress(
        app,
        HealthStageId::SpaceCleanup,
        "Space Cleanup",
        if allow_elevated {
            "Scanning system junk (Admin UAC), temporary files & app caches..."
        } else {
            "Scanning temporary files, browser & app caches..."
        },
        &completed,
        &badges,
        45,
    );
    let space_cleanup_res = if allow_elevated {
        cleaner::scan_deep_cleanup_elevated().or_else(|_| cleaner::scan_deep_cleanup())
    } else {
        cleaner::scan_deep_cleanup()
    };
    let space_cleanup = space_cleanup_res.unwrap_or_else(|_| {
        empty_space_cleanup(DriveSpaceInfo {
            drive_label: pc.drive_letter.clone(),
            total_bytes: pc.drive_total_bytes,
            free_bytes: pc.drive_free_bytes,
            used_bytes: pc.drive_total_bytes.saturating_sub(pc.drive_free_bytes),
            used_percent: pc.drive_used_percent as f32,
        })
    });
    badges.insert(
        HealthStageId::SpaceCleanup,
        format_bytes_short(space_cleanup.total_reclaimable_bytes),
    );
    completed.push(HealthStageId::SpaceCleanup);

    if cancel.load(Ordering::SeqCst) {
        return Ok(HealthCheckReport {
            network,
            space_cleanup,
            ..build_cancelled_report(pc)
        });
    }

    // Stage 4: Startup Apps
    emit_progress(
        app,
        HealthStageId::StartupApps,
        "Startup Apps",
        "Inspecting auto-launch programs & boot impact...",
        &completed,
        &badges,
        66,
    );
    let startup_apps = list_startup_apps();
    let active_startup_count = startup_apps
        .iter()
        .filter(|a| a.enabled && !a.protected)
        .count();
    badges.insert(
        HealthStageId::StartupApps,
        if active_startup_count == 0 {
            "Optimized".to_string()
        } else {
            format!("{active_startup_count} active")
        },
    );
    completed.push(HealthStageId::StartupApps);
    std::thread::sleep(Duration::from_millis(120));

    if cancel.load(Ordering::SeqCst) {
        return Ok(HealthCheckReport {
            network,
            space_cleanup,
            startup_apps,
            ..build_cancelled_report(pc)
        });
    }

    // Stage 5: Broken Shortcuts
    emit_progress(
        app,
        HealthStageId::BrokenShortcuts,
        "Broken Shortcuts",
        "Checking Desktop & Start Menu for dead shortcuts...",
        &completed,
        &badges,
        82,
    );
    let broken_shortcuts =
        uninstaller::scan_broken_shortcuts().unwrap_or(BrokenShortcutScanResult {
            items: Vec::new(),
            scanned_count: 0,
            skipped_count: 0,
        });
    badges.insert(
        HealthStageId::BrokenShortcuts,
        if broken_shortcuts.items.is_empty() {
            "Clean".to_string()
        } else {
            format!("{} found", broken_shortcuts.items.len())
        },
    );
    completed.push(HealthStageId::BrokenShortcuts);

    if cancel.load(Ordering::SeqCst) {
        return Ok(HealthCheckReport {
            network,
            space_cleanup,
            startup_apps,
            broken_shortcuts,
            ..build_cancelled_report(pc)
        });
    }

    // Stage 6: Windows Security (read-only)
    emit_progress(
        app,
        HealthStageId::Security,
        "Windows Security",
        "Verifying Windows Defender & Firewall status...",
        &completed,
        &badges,
        94,
    );
    let security = check_security_status();
    let unused_apps = detect_unused_apps(&space_cleanup.prefetch_mtimes, &startup_apps);
    let usage_traces = scan_usage_traces();
    badges.insert(
        HealthStageId::Security,
        if security.status == HealthStatus::Normal {
            "Protected".to_string()
        } else {
            "Review".to_string()
        },
    );
    completed.push(HealthStageId::Security);

    emit_progress(
        app,
        HealthStageId::Security,
        "Health Check Complete",
        "Diagnostic report ready.",
        &completed,
        &badges,
        100,
    );

    let score = rules::compute_health_score(
        &pc,
        &network,
        &space_cleanup,
        &startup_apps,
        &broken_shortcuts,
        &security,
    );

    Ok(HealthCheckReport {
        checked_at_ms: now_ms(),
        score,
        pc,
        network,
        space_cleanup,
        startup_apps,
        broken_shortcuts,
        security,
        unused_apps,
        usage_traces,
        cancelled: false,
    })
}

fn build_cancelled_report(pc: PcHealthSummary) -> HealthCheckReport {
    let drive = DriveSpaceInfo {
        drive_label: pc.drive_letter.clone(),
        total_bytes: pc.drive_total_bytes,
        free_bytes: pc.drive_free_bytes,
        used_bytes: pc.drive_total_bytes.saturating_sub(pc.drive_free_bytes),
        used_percent: pc.drive_used_percent as f32,
    };
    HealthCheckReport {
        checked_at_ms: now_ms(),
        score: 0,
        pc,
        network: NetworkHealthSummary {
            connected: true,
            latency_ms: None,
            dns_ok: true,
            proxy_enabled: false,
            proxy_server: None,
            summary: "Cancelled".to_string(),
            recommend_dns_flush: false,
            status: HealthStatus::Normal,
            adapter_name: None,
            connection_type: None,
            ipv4_address: None,
            ipv6_address: None,
            subnet_mask: None,
            default_gateway: None,
            dns_servers: Vec::new(),
            link_speed_mbps: None,
        },
        space_cleanup: empty_space_cleanup(drive),
        startup_apps: Vec::new(),
        broken_shortcuts: BrokenShortcutScanResult {
            items: Vec::new(),
            scanned_count: 0,
            skipped_count: 0,
        },
        security: SecurityHealthSummary {
            defender_realtime_enabled: None,
            firewall_enabled: None,
            summary: "Cancelled".to_string(),
            status: HealthStatus::Normal,
        },
        unused_apps: Vec::new(),
        usage_traces: Vec::new(),
        cancelled: true,
    }
}

/// Executes all user-confirmed optimizations from a Health Check report.
pub fn execute_health_optimize_sync(
    app: &AppHandle,
    req: HealthOptimizeRequest,
) -> HealthOptimizeReport {
    let mut freed_ram_bytes = 0u64;
    let mut trimmed_processes = 0usize;
    let mut dns_flushed = false;
    let mut cleanup_freed_bytes = 0u64;
    let mut cleanup_deleted_files = 0usize;
    let mut disabled_startup_count = 0usize;
    let mut removed_shortcuts_count = 0usize;
    let mut cleaned_traces_count = 0usize;
    let mut errors = Vec::new();

    if req.run_ram_boost {
        match cleaner::run_pc_boost(None) {
            Ok(res) => {
                freed_ram_bytes = res.freed_ram_bytes;
                trimmed_processes = res.trimmed_processes;
            }
            Err(err) => errors.push(format!("RAM Boost: {err}")),
        }
    }

    if req.flush_dns {
        match flush_dns_cache() {
            Ok(()) => dns_flushed = true,
            Err(err) => errors.push(format!("DNS Flush: {err}")),
        }
    }

    if !req.cleanup_target_ids.is_empty() {
        match cleaner::execute_deep_cleanup_with_progress(&req.cleanup_target_ids, |evt| {
            let _ = app.emit(cleaner::CLEANER_PROGRESS_EVENT, &evt);
        }) {
            Ok(report) => {
                cleanup_freed_bytes = report.freed_bytes;
                cleanup_deleted_files = report.deleted_files;
                for fail in report.failed_targets.into_iter().take(4) {
                    errors.push(format!("{}: {}", fail.target_id, fail.error));
                }
            }
            Err(err) => errors.push(format!("Space Cleanup: {err}")),
        }
    }

    if !req.disable_startup_ids.is_empty() {
        let batch: Vec<(String, bool)> = req
            .disable_startup_ids
            .iter()
            .map(|id| (id.clone(), false))
            .collect();
        let (count, startup_errors) = set_startup_apps_enabled_batch(&batch);
        disabled_startup_count = count;
        errors.extend(startup_errors);
    }

    if !req.broken_shortcuts.is_empty() {
        match uninstaller::cleanup_broken_shortcuts(req.broken_shortcuts) {
            Ok(report) => {
                removed_shortcuts_count = report.trashed_files.len();
                for fail in report.failed_items.into_iter().take(3) {
                    errors.push(format!("{}: {}", fail.path, fail.error));
                }
            }
            Err(err) => errors.push(format!("Broken Shortcuts: {err}")),
        }
    }

    if !req.clean_usage_trace_ids.is_empty() {
        let trace_report = clean_usage_traces_direct(&req.clean_usage_trace_ids);
        cleaned_traces_count = trace_report.cleaned_items;
        cleanup_freed_bytes = cleanup_freed_bytes.saturating_add(trace_report.freed_bytes);
        errors.extend(trace_report.errors);
    }

    HealthOptimizeReport {
        freed_ram_bytes,
        trimmed_processes,
        dns_flushed,
        cleanup_freed_bytes,
        cleanup_deleted_files,
        disabled_startup_count,
        removed_shortcuts_count,
        cleaned_traces_count,
        errors,
    }
}

/// Short-lived elevated CLI worker invoked via
/// `kestrel.exe --elevated-startup <request.json> <output.json>`.
/// Strictly toggles `StartupApproved\Run` / `Run32` binary flags for non-protected entries.
pub fn run_elevated_startup_job(req_path: &Path, out_path: &Path) -> i32 {
    let outcome = fs::read_to_string(req_path)
        .map_err(|err| format!("Failed to read elevated startup request: {err}"))
        .and_then(|raw| {
            serde_json::from_str::<Vec<ElevatedStartupToggleEntry>>(&raw)
                .map_err(|err| format!("Failed to parse elevated startup request: {err}"))
        })
        .map(|entries| {
            entries
                .into_iter()
                .map(
                    |entry| match set_startup_app_enabled_direct(&entry.id, entry.enabled) {
                        Ok(updated) => ElevatedStartupResultEntry {
                            id: entry.id,
                            updated: Some(updated),
                            error: None,
                        },
                        Err(err) => ElevatedStartupResultEntry {
                            id: entry.id,
                            updated: None,
                            error: Some(err),
                        },
                    },
                )
                .collect::<Vec<_>>()
        });

    let payload = match outcome {
        Ok(results) => ElevatedStartupOutput {
            results,
            error: None,
        },
        Err(err) => ElevatedStartupOutput {
            results: Vec::new(),
            error: Some(err),
        },
    };

    if let Ok(json) = serde_json::to_string_pretty(&payload) {
        let _ = fs::write(out_path, json);
    }

    if payload.error.is_none() { 0 } else { 1 }
}

#[cfg(all(test, not(target_os = "windows")))]
mod tests {
    use super::{list_startup_apps, set_startup_app_enabled};

    #[test]
    fn mock_startup_toggle_is_reversible_and_protects_system_entries() {
        let items = list_startup_apps();
        assert!(items.iter().any(|i| i.id == "hkcu:Discord"));
        assert!(
            items
                .iter()
                .any(|i| i.id == "hklm:SecurityHealth" && i.protected)
        );

        // Protected item must refuse toggling.
        assert!(set_startup_app_enabled("hklm:SecurityHealth", false).is_err());

        // User app toggles cleanly off and back on.
        let off = set_startup_app_enabled("hkcu:Discord", false).unwrap_or_else(|_| unreachable!());
        assert!(!off.enabled);
        let on = set_startup_app_enabled("hkcu:Discord", true).unwrap_or_else(|_| unreachable!());
        assert!(on.enabled);

        // Elevated startup CLI worker round-trips JSON and rejects protected entries.
        let dir = std::env::temp_dir().join(format!("kestrel-test-{}", uuid::Uuid::new_v4()));
        let _ = std::fs::create_dir_all(&dir);
        let req_path = dir.join("req.json");
        let out_path = dir.join("out.json");
        let req = vec![
            super::ElevatedStartupToggleEntry {
                id: "hkcu:Discord".to_string(),
                enabled: false,
            },
            super::ElevatedStartupToggleEntry {
                id: "hklm:SecurityHealth".to_string(),
                enabled: false,
            },
        ];
        assert!(
            std::fs::write(
                &req_path,
                serde_json::to_string(&req).unwrap_or_else(|_| unreachable!())
            )
            .is_ok()
        );
        let code = super::run_elevated_startup_job(&req_path, &out_path);
        assert_eq!(code, 0);
        let raw = std::fs::read_to_string(&out_path).unwrap_or_else(|_| unreachable!());
        let parsed: super::ElevatedStartupOutput =
            serde_json::from_str(&raw).unwrap_or_else(|_| unreachable!());
        assert_eq!(parsed.results.len(), 2);
        assert!(
            parsed.results[0]
                .updated
                .as_ref()
                .is_some_and(|u| !u.enabled)
        );
        assert!(parsed.results[1].error.is_some());
        let _ = set_startup_app_enabled("hkcu:Discord", true);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
