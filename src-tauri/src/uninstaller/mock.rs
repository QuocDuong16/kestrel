use std::collections::HashSet;
use std::fs;
use std::sync::{Mutex, OnceLock};

use tracing::debug;

use super::safety::{
    create_backup_directory_path, extract_search_tokens, is_blocked_fs_path,
    is_blocked_registry_key, matches_candidate_name, parse_uninstall_command,
};
use super::types::{
    CleanupFailure, CleanupReport, CleanupRequest, CloseProcessesResult, InstalledApp,
    LeftoverConfidence, LeftoverItem, LeftoverKind, LeftoverScanResult, RegistryHive,
    RunningProcessInfo, UninstallRunResult,
};

fn removed_mock_ids() -> &'static Mutex<HashSet<String>> {
    static REMOVED: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
    REMOVED.get_or_init(|| Mutex::new(HashSet::new()))
}

fn closed_mock_pids() -> &'static Mutex<HashSet<u32>> {
    static CLOSED: OnceLock<Mutex<HashSet<u32>>> = OnceLock::new();
    CLOSED.get_or_init(|| Mutex::new(HashSet::new()))
}

fn seed_mock_apps() -> Vec<InstalledApp> {
    vec![
        InstalledApp {
            id: r"HKCU\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\Discord".to_string(),
            display_name: "Discord".to_string(),
            publisher: Some("Discord Inc.".to_string()),
            display_version: Some("1.0.9175".to_string()),
            install_location: Some(r"C:\Users\dev\AppData\Local\Discord".to_string()),
            uninstall_string: Some(
                r#""C:\Users\dev\AppData\Local\Discord\Update.exe" --uninstall"#.to_string(),
            ),
            quiet_uninstall_string: Some(
                r#""C:\Users\dev\AppData\Local\Discord\Update.exe" --uninstall -s"#.to_string(),
            ),
            estimated_size_kb: 418_200,
            install_date: Some("20260918".to_string()),
            registry_key_path: r"HKCU\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\Discord"
                .to_string(),
            hive: RegistryHive::Hkcu,
        },
        InstalledApp {
            id: r"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\VLC media player"
                .to_string(),
            display_name: "VLC media player".to_string(),
            publisher: Some("VideoLAN".to_string()),
            display_version: Some("3.0.21".to_string()),
            install_location: Some(r"C:\Program Files\VideoLAN\VLC".to_string()),
            uninstall_string: Some(r#""C:\Program Files\VideoLAN\VLC\uninstall.exe""#.to_string()),
            quiet_uninstall_string: Some(
                r#""C:\Program Files\VideoLAN\VLC\uninstall.exe" /S"#.to_string(),
            ),
            estimated_size_kb: 164_500,
            install_date: Some("20260704".to_string()),
            registry_key_path:
                r"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\VLC media player"
                    .to_string(),
            hive: RegistryHive::Hklm,
        },
        InstalledApp {
            id: r"HKCU\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\Obsidian".to_string(),
            display_name: "Obsidian".to_string(),
            publisher: Some("Dynalist Inc.".to_string()),
            display_version: Some("1.8.4".to_string()),
            install_location: Some(r"C:\Users\dev\AppData\Local\Programs\Obsidian".to_string()),
            uninstall_string: Some(
                r#""C:\Users\dev\AppData\Local\Programs\Obsidian\Uninstall Obsidian.exe""#
                    .to_string(),
            ),
            quiet_uninstall_string: None,
            estimated_size_kb: 312_800,
            install_date: Some("20261012".to_string()),
            registry_key_path: r"HKCU\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\Obsidian"
                .to_string(),
            hive: RegistryHive::Hkcu,
        },
        InstalledApp {
            id: r"HKCU\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\Figma".to_string(),
            display_name: "Figma Desktop".to_string(),
            publisher: Some("Figma, Inc.".to_string()),
            display_version: Some("124.7.4".to_string()),
            install_location: Some(r"C:\Users\dev\AppData\Local\Figma".to_string()),
            uninstall_string: Some(
                r#""C:\Users\dev\AppData\Local\Figma\Update.exe" --uninstall"#.to_string(),
            ),
            quiet_uninstall_string: None,
            estimated_size_kb: 526_400,
            install_date: Some("20260822".to_string()),
            registry_key_path: r"HKCU\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\Figma"
                .to_string(),
            hive: RegistryHive::Hkcu,
        },
        InstalledApp {
            id: r"HKLM\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\7-Zip"
                .to_string(),
            display_name: "7-Zip 24.09 (x64)".to_string(),
            publisher: Some("Igor Pavlov".to_string()),
            display_version: Some("24.09".to_string()),
            install_location: Some(r"C:\Program Files\7-Zip".to_string()),
            uninstall_string: Some(r#""C:\Program Files\7-Zip\Uninstall.exe""#.to_string()),
            quiet_uninstall_string: Some(
                r#""C:\Program Files\7-Zip\Uninstall.exe" /S"#.to_string(),
            ),
            estimated_size_kb: 5_840,
            install_date: Some("20260601".to_string()),
            registry_key_path:
                r"HKLM\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\7-Zip"
                    .to_string(),
            hive: RegistryHive::HklmWow6432,
        },
        InstalledApp {
            id: r"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\Postman".to_string(),
            display_name: "Postman".to_string(),
            publisher: Some("Postman, Inc.".to_string()),
            display_version: Some("11.21.0".to_string()),
            install_location: Some(r"C:\Users\dev\AppData\Local\Postman".to_string()),
            uninstall_string: Some(
                r#""C:\Users\dev\AppData\Local\Postman\Update.exe" --uninstall"#.to_string(),
            ),
            quiet_uninstall_string: None,
            estimated_size_kb: 642_100,
            install_date: Some("20261102".to_string()),
            registry_key_path: r"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\Postman"
                .to_string(),
            hive: RegistryHive::Hklm,
        },
    ]
}

/// Returns realistic mock installed applications on Linux so UI and tests work smoothly.
pub fn list_installed_apps() -> Result<Vec<InstalledApp>, String> {
    let removed = removed_mock_ids()
        .lock()
        .map(|guard| guard.clone())
        .unwrap_or_default();

    let mut apps: Vec<InstalledApp> = seed_mock_apps()
        .into_iter()
        .filter(|app| !removed.contains(&app.id))
        .collect();
    apps.sort_by(|a, b| {
        a.display_name
            .to_ascii_lowercase()
            .cmp(&b.display_name.to_ascii_lowercase())
    });
    Ok(apps)
}

/// Simulates running the native Windows uninstaller on Linux.
pub fn run_native_uninstaller(app: &InstalledApp) -> Result<UninstallRunResult, String> {
    let cmd = app
        .uninstall_string
        .clone()
        .or_else(|| app.quiet_uninstall_string.clone())
        .unwrap_or_else(|| format!("mock-uninstall {}", app.display_name));

    let parsed = parse_uninstall_command(&cmd);
    debug!(app = %app.display_name, cmd = %cmd, parsed = ?parsed, "uninstaller/mock: simulated vendor uninstaller");
    Ok(UninstallRunResult {
        app_id: app.id.clone(),
        launched_command: cmd,
        exit_code: Some(0),
        succeeded: true,
        message: "Simulated vendor uninstaller completed (Linux mock). Review leftovers below."
            .to_string(),
    })
}

/// Returns realistic High + Medium confidence leftovers for Linux development and dry-run testing.
pub fn scan_leftovers(app: &InstalledApp) -> Result<LeftoverScanResult, String> {
    let tokens = extract_search_tokens(&app.display_name, app.publisher.as_deref());
    let clean_name = tokens
        .app_tokens
        .first()
        .cloned()
        .unwrap_or_else(|| app.display_name.clone());

    let mut items = Vec::new();
    if let Some(loc) = app.install_location.as_deref()
        && !is_blocked_fs_path(loc)
    {
        items.push(LeftoverItem {
            id: format!("mock-high-{}", app.id),
            kind: LeftoverKind::Directory,
            path: loc.to_string(),
            confidence: LeftoverConfidence::High,
            reason: "Exact previous InstallLocation directory".to_string(),
            size_bytes: 18 * 1024 * 1024,
        });
    }

    if !tokens.is_empty() {
        let match_reason =
            matches_candidate_name(&clean_name, &tokens).unwrap_or("Exact application name match");
        let roaming_path = format!(r"C:\Users\dev\AppData\Roaming\{clean_name}");
        if !is_blocked_fs_path(&roaming_path) {
            items.push(LeftoverItem {
                id: format!("mock-med-roaming-{clean_name}"),
                kind: LeftoverKind::Directory,
                path: roaming_path,
                confidence: LeftoverConfidence::Medium,
                reason: format!("{match_reason} in %AppData%"),
                size_bytes: 42 * 1024 * 1024,
            });
        }

        let cache_file = format!(r"C:\Users\dev\AppData\Local\{clean_name}\cache.db");
        if !is_blocked_fs_path(&cache_file) {
            items.push(LeftoverItem {
                id: format!("mock-med-cache-{clean_name}"),
                kind: LeftoverKind::File,
                path: cache_file,
                confidence: LeftoverConfidence::Medium,
                reason: format!("{match_reason} in %LocalAppData%"),
                size_bytes: 6 * 1024 * 1024,
            });
        }

        let reg_key = format!(r"HKCU\Software\{clean_name}");
        if !is_blocked_registry_key(&reg_key) {
            items.push(LeftoverItem {
                id: format!("mock-med-reg-{clean_name}"),
                kind: LeftoverKind::RegistryKey,
                path: reg_key,
                confidence: LeftoverConfidence::Medium,
                reason: format!("{match_reason} in Windows Registry"),
                size_bytes: 0,
            });
        }
    }

    let total_reclaimable_bytes = items
        .iter()
        .fold(0u64, |acc, item| acc.saturating_add(item.size_bytes));
    Ok(LeftoverScanResult {
        app_id: app.id.clone(),
        app_name: app.display_name.clone(),
        items,
        skipped_blocked_count: 2,
        total_reclaimable_bytes,
    })
}

/// Executes Layer 1 blocklist verification and simulates Layer 2 backup + Layer 3 Recycle Bin cleanup on Linux.
pub fn execute_cleanup(request: CleanupRequest) -> Result<CleanupReport, String> {
    let mut backup_reg_files = Vec::new();
    let mut trashed_files = Vec::new();
    let mut deleted_registry_keys = Vec::new();
    let mut blocked_items = Vec::new();
    let mut failed_items = Vec::new();

    let backup_dir = create_backup_directory_path(&request.app_name);
    let mut reg_idx = 1usize;

    for item in &request.selected_items {
        match item.kind {
            LeftoverKind::File | LeftoverKind::Directory => {
                if is_blocked_fs_path(&item.path) {
                    blocked_items.push(item.path.clone());
                    continue;
                }
                let path_obj = std::path::Path::new(&item.path);
                if path_obj.exists()
                    && let Err(err) = trash::delete(path_obj)
                {
                    failed_items.push(CleanupFailure {
                        path: item.path.clone(),
                        error: format!("Trash move failed: {err}"),
                    });
                    continue;
                }
                trashed_files.push(item.path.clone());
            }
            LeftoverKind::RegistryKey => {
                if is_blocked_registry_key(&item.path) {
                    blocked_items.push(item.path.clone());
                    continue;
                }
                if fs::create_dir_all(&backup_dir).is_ok() {
                    let backup_path = backup_dir.join(format!("{reg_idx:02}-mock-backup.reg"));
                    reg_idx += 1;
                    let content = format!(
                        "Windows Registry Editor Version 5.00\r\n\r\n; Mock backup exported by Kestrel\r\n[{}]\r\n",
                        item.path
                    );
                    if fs::write(&backup_path, content).is_ok() {
                        backup_reg_files.push(backup_path.display().to_string());
                    }
                }
                deleted_registry_keys.push(item.path.clone());
            }
        }
    }

    if let Ok(mut removed) = removed_mock_ids().lock() {
        removed.insert(request.app_id);
    }

    let restore_point_note = if request.create_restore_point {
        "System Restore Point simulated on Linux mock (runs PowerShell Checkpoint-Computer on Windows)."
            .to_string()
    } else {
        "System Restore Point creation disabled by user.".to_string()
    };

    Ok(CleanupReport {
        backup_reg_files,
        restore_point_created: false,
        restore_point_note,
        trashed_files,
        deleted_registry_keys,
        blocked_items,
        failed_items,
    })
}

/// Simulates detecting running background processes for selected mock apps on Linux.
pub fn find_running_processes(app: &InstalledApp) -> Result<Vec<RunningProcessInfo>, String> {
    let closed = closed_mock_pids()
        .lock()
        .map(|g| g.clone())
        .unwrap_or_default();

    if app.display_name.eq_ignore_ascii_case("Discord") {
        let candidates = vec![
            RunningProcessInfo {
                pid: 14208,
                name: "Discord.exe".to_string(),
                exe_path: Some(
                    r"C:\Users\dev\AppData\Local\Discord\app-1.0.9175\Discord.exe".to_string(),
                ),
            },
            RunningProcessInfo {
                pid: 14244,
                name: "DiscordHelper.exe".to_string(),
                exe_path: Some(
                    r"C:\Users\dev\AppData\Local\Discord\app-1.0.9175\DiscordHelper.exe"
                        .to_string(),
                ),
            },
        ];
        return Ok(candidates
            .into_iter()
            .filter(|p| !closed.contains(&p.pid))
            .collect());
    }

    Ok(Vec::new())
}

/// Simulates closing confirmed mock processes on Linux.
pub fn close_running_processes(pids: &[u32]) -> Result<CloseProcessesResult, String> {
    if let Ok(mut closed) = closed_mock_pids().lock() {
        for &pid in pids {
            closed.insert(pid);
        }
    }
    Ok(CloseProcessesResult {
        closed_pids: pids.to_vec(),
        failed_pids: Vec::new(),
    })
}

#[cfg(test)]
mod tests {
    use super::{execute_cleanup, list_installed_apps, scan_leftovers};
    use crate::uninstaller::types::{
        CleanupRequest, LeftoverConfidence, LeftoverItem, LeftoverKind,
    };

    #[test]
    fn lists_mock_apps_and_scans_high_and_medium_leftovers() {
        let apps = list_installed_apps().unwrap_or_else(|_| unreachable!());
        assert!(!apps.is_empty());

        let scan = scan_leftovers(&apps[0]).unwrap_or_else(|_| unreachable!());
        assert!(
            scan.items
                .iter()
                .any(|i| i.confidence == LeftoverConfidence::High)
        );
        assert!(
            scan.items
                .iter()
                .any(|i| i.confidence == LeftoverConfidence::Medium)
        );
    }

    #[test]
    fn cleanup_enforces_layer1_blocklist_even_on_mock_host() {
        let report = execute_cleanup(CleanupRequest {
            app_id: "test-blocklist-app".to_string(),
            app_name: "TestApp".to_string(),
            selected_items: vec![
                LeftoverItem {
                    id: "bad-fs".to_string(),
                    kind: LeftoverKind::Directory,
                    path: r"C:\Windows\System32".to_string(),
                    confidence: LeftoverConfidence::High,
                    reason: "malicious test".to_string(),
                    size_bytes: 0,
                },
                LeftoverItem {
                    id: "bad-reg".to_string(),
                    kind: LeftoverKind::RegistryKey,
                    path: r"HKLM\SOFTWARE\Microsoft\Windows".to_string(),
                    confidence: LeftoverConfidence::High,
                    reason: "malicious test".to_string(),
                    size_bytes: 0,
                },
            ],
            create_restore_point: false,
        })
        .unwrap_or_else(|_| unreachable!());

        assert_eq!(report.blocked_items.len(), 2);
        assert!(report.trashed_files.is_empty());
        assert!(report.deleted_registry_keys.is_empty());
    }
}
