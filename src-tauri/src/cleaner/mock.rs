use std::collections::HashMap;

use super::rules::is_allowed_elevated_target;
use super::types::{
    BoostResult, CleanupCategory, CleanupTargetEntry, CleanupTargetFailure, DeepCleanProgressEvent,
    DeepCleanReport, DeepCleanScanResult, DriveSpaceInfo, ElevatedScanMeasurement,
};

pub fn get_system_drive_info() -> Option<DriveSpaceInfo> {
    let total = 237_297_000_000u64; // ~221 GB
    let used = 219_400_000_000u64;
    let free = total.saturating_sub(used);
    Some(DriveSpaceInfo {
        drive_label: "C:".to_string(),
        total_bytes: total,
        free_bytes: free,
        used_bytes: used,
        used_percent: ((used as f64 / total as f64) * 100.0) as f32,
    })
}

pub fn run_pc_boost(_active_media_app: Option<&str>) -> Result<BoostResult, String> {
    let before = 14_200_000_000u64;
    let after = 12_850_000_000u64;
    Ok(BoostResult {
        ram_before_bytes: before,
        ram_after_bytes: after,
        freed_ram_bytes: before.saturating_sub(after),
        trimmed_processes: 7,
        freed_temp_bytes: 342_500_000,
        deleted_temp_files: 184,
        skipped_locked_files: 6,
        note: "Trimmed 7 background apps (Linux dev mock — skipped foreground & audio processes)."
            .to_string(),
    })
}

pub fn scan_deep_cleanup() -> Result<DeepCleanScanResult, String> {
    let targets = vec![
        CleanupTargetEntry {
            id: "user-temp".to_string(),
            category: CleanupCategory::SafeTemp,
            title: "User Temporary Files".to_string(),
            description: "Temporary installer & app files older than 15 minutes.".to_string(),
            path: r"C:\Users\dev\AppData\Local\Temp".to_string(),
            size_bytes: 418_200_000,
            file_count: 312,
            requires_elevation: false,
            recommended_checked: true,
            is_running: false,
            running_process_name: None,
            access_denied: false,
        },
        CleanupTargetEntry {
            id: "crash-dumps".to_string(),
            category: CleanupCategory::SafeTemp,
            title: "Application Crash Dumps".to_string(),
            description: "Diagnostic crash dump files from closed apps.".to_string(),
            path: r"C:\Users\dev\AppData\Local\CrashDumps".to_string(),
            size_bytes: 164_000_000,
            file_count: 4,
            requires_elevation: false,
            recommended_checked: true,
            is_running: false,
            running_process_name: None,
            access_denied: false,
        },
        CleanupTargetEntry {
            id: "gpu-shader-cache".to_string(),
            category: CleanupCategory::SafeTemp,
            title: "GPU Driver Shader Cache (NVIDIA / AMD / Intel)".to_string(),
            description: "Compiled graphics driver shaders (safely rebuilt on next launch)."
                .to_string(),
            path: r"C:\Users\dev\AppData\Local\NVIDIA\DXCache".to_string(),
            size_bytes: 612_000_000,
            file_count: 148,
            requires_elevation: false,
            recommended_checked: true,
            is_running: false,
            running_process_name: None,
            access_denied: false,
        },
        CleanupTargetEntry {
            id: "win-thumb-cache".to_string(),
            category: CleanupCategory::SafeTemp,
            title: "Windows Explorer Thumbnail Cache".to_string(),
            description: "Cached image/video preview databases (thumbcache_*.db).".to_string(),
            path: r"C:\Users\dev\AppData\Local\Microsoft\Windows\Explorer".to_string(),
            size_bytes: 94_500_000,
            file_count: 14,
            requires_elevation: false,
            recommended_checked: true,
            is_running: false,
            running_process_name: None,
            access_denied: false,
        },
        CleanupTargetEntry {
            id: "win-inet-cache".to_string(),
            category: CleanupCategory::SafeTemp,
            title: "Windows Temporary Internet Cache".to_string(),
            description: "Cached WinINet / WebView system web assets (INetCache).".to_string(),
            path: r"C:\Users\dev\AppData\Local\Microsoft\Windows\INetCache".to_string(),
            size_bytes: 48_200_000,
            file_count: 230,
            requires_elevation: false,
            recommended_checked: true,
            is_running: false,
            running_process_name: None,
            access_denied: false,
        },
        CleanupTargetEntry {
            id: "chrome-cache".to_string(),
            category: CleanupCategory::AppCache,
            title: "Google Chrome Cache (All Profiles)".to_string(),
            description: "Web, Service Worker, GPU shaders, metrics & crash caches — never touches Cookies, logins, or history."
                .to_string(),
            path: r"C:\Users\dev\AppData\Local\Google\Chrome\User Data".to_string(),
            size_bytes: 1_240_000_000,
            file_count: 3820,
            requires_elevation: false,
            recommended_checked: true,
            is_running: true,
            running_process_name: Some("chrome.exe".to_string()),
            access_denied: false,
        },
        CleanupTargetEntry {
            id: "spotify-cache".to_string(),
            category: CleanupCategory::AppCache,
            title: "Spotify Media Cache (Desktop & Store)".to_string(),
            description: "Cached streaming audio chunks across Win32 & Microsoft Store Spotify (does not log you out).".to_string(),
            path: r"C:\Users\dev\AppData\Local\Packages\SpotifyAB.SpotifyMusic_zpdnekdrzrea0\LocalCache\Spotify\Data".to_string(),
            size_bytes: 14_800_000,
            file_count: 42,
            requires_elevation: false,
            recommended_checked: true,
            is_running: false,
            running_process_name: None,
            access_denied: false,
        },
        CleanupTargetEntry {
            id: "discord-cache".to_string(),
            category: CleanupCategory::AppCache,
            title: "Discord Cache".to_string(),
            description: "Cached images, avatars, Dawn/GPU shaders, logs, and crash dumps (keeps your session).".to_string(),
            path: r"C:\Users\dev\AppData\Roaming\discord\Cache".to_string(),
            size_bytes: 512_800_000,
            file_count: 1180,
            requires_elevation: false,
            recommended_checked: true,
            is_running: false,
            running_process_name: None,
            access_denied: false,
        },
        CleanupTargetEntry {
            id: "vscode-cache".to_string(),
            category: CleanupCategory::AppCache,
            title: "VS Code Cache".to_string(),
            description: "Cached V8 bytecode, GPU shaders, old extension VSIXs, and logs (keeps extensions & settings)."
                .to_string(),
            path: r"C:\Users\dev\AppData\Roaming\Code\CachedData".to_string(),
            size_bytes: 286_000_000,
            file_count: 420,
            requires_elevation: false,
            recommended_checked: true,
            is_running: false,
            running_process_name: None,
            access_denied: false,
        },
        CleanupTargetEntry {
            id: "win-update-cache".to_string(),
            category: CleanupCategory::WindowsSystem,
            title: "Windows Update Download Cache".to_string(),
            description: "Old downloaded Windows Update packages already installed (Admin)."
                .to_string(),
            path: r"C:\Windows\SoftwareDistribution\Download".to_string(),
            size_bytes: 3_120_000_000,
            file_count: 580,
            requires_elevation: true,
            recommended_checked: true,
            is_running: false,
            running_process_name: None,
            access_denied: false,
        },
        CleanupTargetEntry {
            id: "win-temp".to_string(),
            category: CleanupCategory::WindowsSystem,
            title: "Windows System Temp".to_string(),
            description: "System-wide temporary files older than 15 minutes (Admin).".to_string(),
            path: r"C:\Windows\Temp".to_string(),
            size_bytes: 245_000_000,
            file_count: 92,
            requires_elevation: true,
            recommended_checked: true,
            is_running: false,
            running_process_name: None,
            access_denied: false,
        },
        CleanupTargetEntry {
            id: "win-prefetch".to_string(),
            category: CleanupCategory::WindowsSystem,
            title: "Windows Prefetch Cache".to_string(),
            description: "Stale `.pf` app launch prefetch traces (safely rebuilt by Windows, Admin)."
                .to_string(),
            path: r"C:\Windows\Prefetch".to_string(),
            size_bytes: 0,
            file_count: 0,
            requires_elevation: true,
            recommended_checked: false,
            is_running: false,
            running_process_name: None,
            access_denied: true,
        },
        CleanupTargetEntry {
            id: "win-cbs-logs".to_string(),
            category: CleanupCategory::WindowsSystem,
            title: "Windows Servicing Logs (CBS)".to_string(),
            description: "Rotated `.log` & `.cab` servicing archives older than 15 minutes (Admin)."
                .to_string(),
            path: r"C:\Windows\Logs\CBS".to_string(),
            size_bytes: 0,
            file_count: 0,
            requires_elevation: true,
            recommended_checked: false,
            is_running: false,
            running_process_name: None,
            access_denied: true,
        },
        CleanupTargetEntry {
            id: "dev-pnpm".to_string(),
            category: CleanupCategory::DevCache,
            title: "pnpm Global Store".to_string(),
            description: "Content-addressable package cache for pnpm.".to_string(),
            path: r"C:\Users\dev\AppData\Local\pnpm\store".to_string(),
            size_bytes: 4_680_000_000,
            file_count: 9420,
            requires_elevation: false,
            recommended_checked: false,
            is_running: false,
            running_process_name: None,
            access_denied: false,
        },
        CleanupTargetEntry {
            id: "dev-cargo".to_string(),
            category: CleanupCategory::DevCache,
            title: "Cargo Registry Cache".to_string(),
            description: "Downloaded `.crate` archives from crates.io.".to_string(),
            path: r"C:\Users\dev\.cargo\registry\cache".to_string(),
            size_bytes: 1_940_000_000,
            file_count: 1450,
            requires_elevation: false,
            recommended_checked: false,
            is_running: false,
            running_process_name: None,
            access_denied: false,
        },
        CleanupTargetEntry {
            id: "recycle-bin".to_string(),
            category: CleanupCategory::RecycleBin,
            title: "Windows Recycle Bin".to_string(),
            description: "Permanently empties items currently sitting in the Recycle Bin."
                .to_string(),
            path: "Recycle Bin".to_string(),
            size_bytes: 734_000_000,
            file_count: 19,
            requires_elevation: false,
            recommended_checked: true,
            is_running: false,
            running_process_name: None,
            access_denied: false,
        },
    ];

    let total_reclaimable_bytes = targets
        .iter()
        .fold(0u64, |acc, item| acc.saturating_add(item.size_bytes));

    Ok(DeepCleanScanResult {
        targets,
        total_reclaimable_bytes,
        drive_info: get_system_drive_info(),
        elevated_scan: false,
        prefetch_mtimes: HashMap::new(),
    })
}

pub fn collect_elevated_prefetch_mtimes() -> HashMap<String, u64> {
    HashMap::new()
}

pub fn scan_elevated_system_targets_direct() -> Result<Vec<ElevatedScanMeasurement>, String> {
    Ok(vec![
        ElevatedScanMeasurement {
            target_id: "win-temp".to_string(),
            size_bytes: 312_000_000,
            file_count: 148,
            access_denied: false,
        },
        ElevatedScanMeasurement {
            target_id: "win-update-cache".to_string(),
            size_bytes: 3_120_000_000,
            file_count: 580,
            access_denied: false,
        },
        ElevatedScanMeasurement {
            target_id: "win-prefetch".to_string(),
            size_bytes: 14_600_000,
            file_count: 218,
            access_denied: false,
        },
        ElevatedScanMeasurement {
            target_id: "win-cbs-logs".to_string(),
            size_bytes: 186_400_000,
            file_count: 16,
            access_denied: false,
        },
    ])
}

pub fn scan_deep_cleanup_elevated() -> Result<DeepCleanScanResult, String> {
    let mut base = scan_deep_cleanup()?;
    let measurements = scan_elevated_system_targets_direct()?;
    let mut total = 0u64;
    for target in &mut base.targets {
        if let Some(m) = measurements.iter().find(|m| m.target_id == target.id) {
            target.size_bytes = m.size_bytes;
            target.file_count = m.file_count;
            target.access_denied = m.access_denied;
            if target.category == CleanupCategory::WindowsSystem {
                target.recommended_checked = m.size_bytes > 0;
            }
        }
        total = total.saturating_add(target.size_bytes);
    }
    base.total_reclaimable_bytes = total;
    base.elevated_scan = true;
    Ok(base)
}

pub fn execute_deep_cleanup_direct(
    target_ids: &[String],
    elevated_only: bool,
) -> Result<DeepCleanReport, String> {
    let scan = scan_deep_cleanup()?;
    let mut report = DeepCleanReport::default();

    for raw_id in target_ids {
        let id = raw_id.trim();
        if elevated_only && !is_allowed_elevated_target(id) {
            report.failed_targets.push(CleanupTargetFailure {
                target_id: id.to_string(),
                error: "Rejected: target is not in the static Windows System Junk allowlist."
                    .to_string(),
            });
            continue;
        }
        if let Some(entry) = scan.targets.iter().find(|t| t.id == id) {
            report.freed_bytes = report.freed_bytes.saturating_add(entry.size_bytes);
            report.deleted_files += entry.file_count;
            report.cleared_targets.push(id.to_string());
        } else {
            report.failed_targets.push(CleanupTargetFailure {
                target_id: id.to_string(),
                error: "Unknown cleanup target.".to_string(),
            });
        }
    }

    Ok(report)
}

pub fn execute_deep_cleanup_with_progress<F>(
    target_ids: &[String],
    mut on_progress: F,
) -> Result<DeepCleanReport, String>
where
    F: FnMut(DeepCleanProgressEvent),
{
    let scan = scan_deep_cleanup()?;
    let mut report = DeepCleanReport::default();
    let mut completed_target_ids: Vec<String> = Vec::new();
    let total_targets = target_ids.len();

    for (idx, raw_id) in target_ids.iter().enumerate() {
        let id = raw_id.trim();
        let entry = scan.targets.iter().find(|t| t.id == id);
        let title = entry.map_or_else(|| id.to_string(), |t| t.title.clone());
        let phase = if entry.is_some_and(|t| t.requires_elevation) {
            "elevating"
        } else {
            "cleaning"
        };

        on_progress(DeepCleanProgressEvent {
            target_id: id.to_string(),
            target_title: title.clone(),
            current_index: idx + 1,
            total_targets,
            phase: phase.to_string(),
            freed_bytes_so_far: report.freed_bytes,
            deleted_files_so_far: report.deleted_files,
            completed_target_ids: completed_target_ids.clone(),
        });

        if let Some(found) = entry {
            report.freed_bytes = report.freed_bytes.saturating_add(found.size_bytes);
            report.deleted_files += found.file_count;
            report.cleared_targets.push(id.to_string());
            completed_target_ids.push(id.to_string());
        } else {
            report.failed_targets.push(CleanupTargetFailure {
                target_id: id.to_string(),
                error: "Unknown cleanup target.".to_string(),
            });
        }
    }

    on_progress(DeepCleanProgressEvent {
        target_id: String::new(),
        target_title: "Cleanup complete".to_string(),
        current_index: total_targets,
        total_targets,
        phase: "done".to_string(),
        freed_bytes_so_far: report.freed_bytes,
        deleted_files_so_far: report.deleted_files,
        completed_target_ids,
    });

    Ok(report)
}

pub fn close_and_clean_target(target_id: &str) -> Result<DeepCleanReport, String> {
    execute_deep_cleanup_direct(&[target_id.trim().to_string()], false)
}
