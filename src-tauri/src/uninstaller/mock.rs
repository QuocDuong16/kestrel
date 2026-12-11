use std::collections::HashSet;
use std::fs;
use std::sync::{Mutex, OnceLock};

use tracing::debug;

use super::safety::{
    create_backup_directory_path, extract_msi_product_guid, extract_search_tokens_with_location,
    is_blocked_appx_package, is_blocked_fs_path, is_blocked_registry_key,
    is_blocked_registry_value, matches_candidate_name, normalize_msi_uninstall_command,
    parse_uninstall_command, path_requires_elevation, request_requires_elevation,
};
use super::types::{
    BrokenShortcutItem, BrokenShortcutScanResult, CleanupFailure, CleanupReport, CleanupRequest,
    CloseProcessesResult, InstalledApp, LeftoverConfidence, LeftoverItem, LeftoverKind,
    LeftoverScanResult, MsiHealthStatus, RegistryHive, RestorePointResult, RunningProcessInfo,
    ScanMode, UninstallRunResult,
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
            architecture: "64-bit".to_string(),
            url_info_about: Some("https://discord.com".to_string()),
            display_icon: None,
            icon_data_url: None,
            package_full_name: None,
            package_family_name: None,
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
            architecture: "64-bit".to_string(),
            url_info_about: Some("https://www.videolan.org".to_string()),
            display_icon: None,
            icon_data_url: None,
            package_full_name: None,
            package_family_name: None,
        },
        InstalledApp {
            id: r"HKCU\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\OpenCode".to_string(),
            display_name: "OpenCode 2.4.3".to_string(),
            publisher: Some("OpenCode".to_string()),
            display_version: Some("2.4.3".to_string()),
            install_location: Some(
                r"C:\Users\dev\AppData\Local\Programs\ai.opencode.desktop".to_string(),
            ),
            uninstall_string: Some(
                r#""C:\Users\dev\AppData\Local\Programs\ai.opencode.desktop\Uninstall OpenCode.exe" /currentuser"#
                    .to_string(),
            ),
            quiet_uninstall_string: None,
            estimated_size_kb: 890_000,
            install_date: Some("20261130".to_string()),
            registry_key_path: r"HKCU\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\OpenCode"
                .to_string(),
            hive: RegistryHive::Hkcu,
            architecture: "64-bit".to_string(),
            url_info_about: Some("https://opencode.ai".to_string()),
            display_icon: None,
            icon_data_url: None,
            package_full_name: None,
            package_family_name: None,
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
            architecture: "64-bit".to_string(),
            url_info_about: Some("https://obsidian.md".to_string()),
            display_icon: None,
            icon_data_url: None,
            package_full_name: None,
            package_family_name: None,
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
            architecture: "32-bit".to_string(),
            url_info_about: Some("https://www.7-zip.org".to_string()),
            display_icon: None,
            icon_data_url: None,
            package_full_name: None,
            package_family_name: None,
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
            architecture: "64-bit".to_string(),
            url_info_about: Some("https://www.postman.com".to_string()),
            display_icon: None,
            icon_data_url: None,
            package_full_name: None,
            package_family_name: None,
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

pub fn create_restore_point_direct(app_name: &str) -> RestorePointResult {
    RestorePointResult {
        created: true,
        note: format!("Simulated System Restore Point before removing {app_name} (Linux mock)."),
    }
}

pub fn create_restore_point(app_name: &str) -> Result<RestorePointResult, String> {
    Ok(create_restore_point_direct(app_name))
}

/// Simulates running the native Windows uninstaller on Linux.
pub fn check_msi_health(app: &InstalledApp) -> MsiHealthStatus {
    let product_guid =
        extract_msi_product_guid(&app.registry_key_path, app.uninstall_string.as_deref());
    let rewrite_i_to_x = app
        .uninstall_string
        .as_deref()
        .and_then(parse_uninstall_command)
        .is_some_and(|(exe, args)| normalize_msi_uninstall_command(&exe, &args).2);
    MsiHealthStatus {
        is_msi: product_guid.is_some() || rewrite_i_to_x,
        product_guid,
        rewrite_i_to_x,
        missing_source_detected: false,
        missing_path: None,
        reason: None,
    }
}

pub fn run_native_uninstaller(app: &InstalledApp) -> Result<UninstallRunResult, String> {
    if app.hive == RegistryHive::Appx {
        if let Some(pkg) = app.package_full_name.as_deref()
            && is_blocked_appx_package(pkg)
        {
            return Err(format!(
                "Blocked by Layer 1 safety: {pkg} is a protected Windows system package."
            ));
        }
        if let Ok(mut removed) = removed_mock_ids().lock() {
            removed.insert(app.id.clone());
        }
        return Ok(UninstallRunResult {
            app_id: app.id.clone(),
            launched_command: app
                .uninstall_string
                .clone()
                .unwrap_or_else(|| format!("Remove-AppxPackage {}", app.display_name)),
            exit_code: Some(0),
            succeeded: true,
            message: format!(
                "Simulated Remove-AppxPackage for {} (Linux mock). Choose a scan mode and click Scan.",
                app.display_name
            ),
            broken_msi_detected: false,
            msi_auto_fixed_flag: false,
        });
    }

    let cmd = app
        .uninstall_string
        .clone()
        .or_else(|| app.quiet_uninstall_string.clone())
        .unwrap_or_else(|| format!("mock-uninstall {}", app.display_name));

    let parsed = parse_uninstall_command(&cmd);
    let msi_auto_fixed_flag = parsed
        .as_ref()
        .is_some_and(|(exe, args)| normalize_msi_uninstall_command(exe, args).2);
    debug!(app = %app.display_name, cmd = %cmd, parsed = ?parsed, "uninstaller/mock: simulated vendor uninstaller");
    Ok(UninstallRunResult {
        app_id: app.id.clone(),
        launched_command: cmd,
        exit_code: Some(0),
        succeeded: true,
        message: "Simulated vendor uninstaller completed (Linux mock). Choose a scan mode and click Scan."
            .to_string(),
        broken_msi_detected: false,
        msi_auto_fixed_flag,
    })
}

/// Returns realistic Registry keys/values and Files/Folders leftovers scaled by `ScanMode`.
pub fn scan_leftovers(app: &InstalledApp, mode: ScanMode) -> Result<LeftoverScanResult, String> {
    let tokens = extract_search_tokens_with_location(
        &app.display_name,
        app.publisher.as_deref(),
        app.install_location.as_deref(),
    );
    let clean_name = tokens
        .app_tokens
        .first()
        .cloned()
        .unwrap_or_else(|| app.display_name.to_ascii_lowercase());
    let slug: String = clean_name
        .chars()
        .filter(|ch| ch.is_ascii_alphanumeric() || *ch == '.' || *ch == '-')
        .collect();

    let mut items = Vec::new();
    if app.hive == RegistryHive::Appx
        && let Some(family) = app.package_family_name.as_deref()
    {
        items.push(LeftoverItem {
            id: format!("mock-appx-pkg-{slug}"),
            kind: LeftoverKind::Directory,
            path: format!(r"C:\Users\dev\AppData\Local\Packages\{family}"),
            confidence: LeftoverConfidence::High,
            reason: "Microsoft Store package state folder (%LocalAppData%\\Packages)".to_string(),
            size_bytes: 34_600_000,
            value_name: None,
            modified_at_ms: Some(1_765_000_000_000),
        });
    }
    let sample_ts = 1_764_500_000_000u64;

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
            value_name: None,
            modified_at_ms: Some(sample_ts),
        });
    }

    if !tokens.is_empty() {
        let match_reason =
            matches_candidate_name(&clean_name, &tokens).unwrap_or("Exact application name match");
        let roaming_path = format!(r"C:\Users\dev\AppData\Roaming\{slug}");
        if !is_blocked_fs_path(&roaming_path) {
            items.push(LeftoverItem {
                id: format!("mock-med-roaming-{slug}"),
                kind: LeftoverKind::Directory,
                path: roaming_path,
                confidence: LeftoverConfidence::Medium,
                reason: format!("{match_reason} in %AppData%"),
                size_bytes: 42 * 1024 * 1024,
                value_name: None,
                modified_at_ms: Some(sample_ts),
            });
        }

        let dot_config = format!(r"C:\Users\dev\.config\{slug}");
        if !is_blocked_fs_path(&dot_config) {
            items.push(LeftoverItem {
                id: format!("mock-high-dotconfig-{slug}"),
                kind: LeftoverKind::Directory,
                path: dot_config,
                confidence: LeftoverConfidence::High,
                reason: format!("{match_reason} in %UserProfile%\\.config"),
                size_bytes: 4 * 1024 * 1024,
                value_name: None,
                modified_at_ms: Some(sample_ts),
            });
        }

        let reg_key = format!(r"HKCU\Software\{slug}");
        if !is_blocked_registry_key(&reg_key) {
            items.push(LeftoverItem {
                id: format!("mock-med-reg-{slug}"),
                kind: LeftoverKind::RegistryKey,
                path: reg_key,
                confidence: LeftoverConfidence::Medium,
                reason: format!("{match_reason} in Windows Registry"),
                size_bytes: 0,
                value_name: None,
                modified_at_ms: None,
            });
        }

        if mode != ScanMode::Safe {
            let class_key = format!(r"HKCU\Software\Classes\{slug}");
            if !is_blocked_registry_key(&class_key) {
                items.push(LeftoverItem {
                    id: format!("mock-high-class-{slug}"),
                    kind: LeftoverKind::RegistryKey,
                    path: class_key,
                    confidence: LeftoverConfidence::High,
                    reason: "Orphaned URL protocol handler in HKCU\\Software\\Classes".to_string(),
                    size_bytes: 0,
                    value_name: None,
                    modified_at_ms: None,
                });
            }

            let mui_container =
                r"HKCU\Software\Classes\Local Settings\Software\Microsoft\Windows\Shell\MuiCache";
            let mui_val = format!(
                "{}\\{slug}.exe.FriendlyAppName",
                app.install_location
                    .as_deref()
                    .unwrap_or(r"C:\Users\dev\AppData\Local\Programs")
            );
            if !is_blocked_registry_value(mui_container, &mui_val) {
                items.push(LeftoverItem {
                    id: format!("mock-high-mui-{slug}"),
                    kind: LeftoverKind::RegistryValue,
                    path: mui_container.to_string(),
                    confidence: LeftoverConfidence::High,
                    reason: "Registry value pointing to previous install path".to_string(),
                    size_bytes: 0,
                    value_name: Some(mui_val),
                    modified_at_ms: None,
                });
            }
        }

        if mode == ScanMode::Advanced {
            let cache_file = format!(r"C:\Users\dev\AppData\Local\Temp\{slug}-updater.log");
            items.push(LeftoverItem {
                id: format!("mock-adv-temp-{slug}"),
                kind: LeftoverKind::File,
                path: cache_file,
                confidence: LeftoverConfidence::Medium,
                reason: "Leftover updater cache in %TEMP%".to_string(),
                size_bytes: 6 * 1024 * 1024,
                value_name: None,
                modified_at_ms: Some(sample_ts),
            });
        }
    }

    let total_reclaimable_bytes = items
        .iter()
        .fold(0u64, |acc, item| acc.saturating_add(item.size_bytes));
    let registry_key_count = items
        .iter()
        .filter(|i| i.kind == LeftoverKind::RegistryKey)
        .count();
    let registry_value_count = items
        .iter()
        .filter(|i| i.kind == LeftoverKind::RegistryValue)
        .count();
    let folder_count = items
        .iter()
        .filter(|i| i.kind == LeftoverKind::Directory)
        .count();
    let file_count = items
        .iter()
        .filter(|i| i.kind == LeftoverKind::File)
        .count();

    Ok(LeftoverScanResult {
        app_id: app.id.clone(),
        app_name: app.display_name.clone(),
        scan_mode: mode,
        items,
        skipped_blocked_count: 2,
        total_reclaimable_bytes,
        registry_key_count,
        registry_value_count,
        folder_count,
        file_count,
    })
}

/// Direct cleanup entry point (mirrors Windows' non-re-elevating worker path).
pub fn execute_cleanup_direct(request: CleanupRequest) -> Result<CleanupReport, String> {
    execute_cleanup(request)
}

/// Executes Layer 1 blocklist verification and simulates Layer 2 backup + Layer 3 Recycle Bin cleanup on Linux.
pub fn execute_cleanup(request: CleanupRequest) -> Result<CleanupReport, String> {
    let would_prompt_uac = request_requires_elevation(&request);
    debug!(
        app = %request.app_name,
        would_prompt_uac,
        "uninstaller/mock: simulating 3-layer safe cleanup"
    );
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
            LeftoverKind::RegistryValue => {
                let val_name = item.value_name.as_deref().unwrap_or_default();
                let display = format!("{} -> {}", item.path, val_name);
                if is_blocked_registry_value(&item.path, val_name) {
                    blocked_items.push(display);
                    continue;
                }
                if fs::create_dir_all(&backup_dir).is_ok() {
                    let backup_path = backup_dir.join(format!("{reg_idx:02}-mock-val-backup.reg"));
                    reg_idx += 1;
                    let content = format!(
                        "Windows Registry Editor Version 5.00\r\n\r\n; Mock value backup exported by Kestrel\r\n[{}]\r\n\"{}\"=\"\"\r\n",
                        item.path, val_name
                    );
                    if fs::write(&backup_path, content).is_ok() {
                        backup_reg_files.push(backup_path.display().to_string());
                    }
                }
                deleted_registry_keys.push(display);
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
        "System Restore Point already created before uninstall or disabled by user.".to_string()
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

fn removed_mock_shortcuts() -> &'static Mutex<HashSet<String>> {
    static REMOVED_LNKS: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
    REMOVED_LNKS.get_or_init(|| Mutex::new(HashSet::new()))
}

fn seed_mock_store_apps() -> Vec<InstalledApp> {
    vec![
        InstalledApp {
            id: "APPX::SpotifyAB.SpotifyMusic_1.252.442.0_x64__zpdnekdrzrea0".to_string(),
            display_name: "Spotify Music".to_string(),
            publisher: Some("Spotify AB".to_string()),
            display_version: Some("1.252.442.0".to_string()),
            install_location: Some(
                r"C:\Program Files\WindowsApps\SpotifyAB.SpotifyMusic_1.252.442.0_x64__zpdnekdrzrea0"
                    .to_string(),
            ),
            uninstall_string: Some(
                "Remove-AppxPackage -Package 'SpotifyAB.SpotifyMusic_1.252.442.0_x64__zpdnekdrzrea0'"
                    .to_string(),
            ),
            quiet_uninstall_string: None,
            estimated_size_kb: 248_500,
            install_date: Some("20261115".to_string()),
            registry_key_path: "APPX\\SpotifyAB.SpotifyMusic_zpdnekdrzrea0".to_string(),
            hive: RegistryHive::Appx,
            architecture: "x64".to_string(),
            url_info_about: None,
            display_icon: None,
            icon_data_url: None,
            package_full_name: Some(
                "SpotifyAB.SpotifyMusic_1.252.442.0_x64__zpdnekdrzrea0".to_string(),
            ),
            package_family_name: Some("SpotifyAB.SpotifyMusic_zpdnekdrzrea0".to_string()),
        },
        InstalledApp {
            id: "APPX::5319275A.WhatsAppDesktop_2.2449.4.0_x64__cv1g1gvanyjgm".to_string(),
            display_name: "WhatsApp".to_string(),
            publisher: Some("WhatsApp Inc.".to_string()),
            display_version: Some("2.2449.4.0".to_string()),
            install_location: Some(
                r"C:\Program Files\WindowsApps\5319275A.WhatsAppDesktop_2.2449.4.0_x64__cv1g1gvanyjgm"
                    .to_string(),
            ),
            uninstall_string: Some(
                "Remove-AppxPackage -Package '5319275A.WhatsAppDesktop_2.2449.4.0_x64__cv1g1gvanyjgm'"
                    .to_string(),
            ),
            quiet_uninstall_string: None,
            estimated_size_kb: 184_200,
            install_date: Some("20261028".to_string()),
            registry_key_path: "APPX\\5319275A.WhatsAppDesktop_cv1g1gvanyjgm".to_string(),
            hive: RegistryHive::Appx,
            architecture: "x64".to_string(),
            url_info_about: None,
            display_icon: None,
            icon_data_url: None,
            package_full_name: Some(
                "5319275A.WhatsAppDesktop_2.2449.4.0_x64__cv1g1gvanyjgm".to_string(),
            ),
            package_family_name: Some("5319275A.WhatsAppDesktop_cv1g1gvanyjgm".to_string()),
        },
        InstalledApp {
            id: "APPX::Microsoft.WindowsTerminal_1.22.3232.0_x64__8wekyb3d8bbwe".to_string(),
            display_name: "Windows Terminal".to_string(),
            publisher: Some("Microsoft Corporation".to_string()),
            display_version: Some("1.22.3232.0".to_string()),
            install_location: Some(
                r"C:\Program Files\WindowsApps\Microsoft.WindowsTerminal_1.22.3232.0_x64__8wekyb3d8bbwe"
                    .to_string(),
            ),
            uninstall_string: Some(
                "Remove-AppxPackage -Package 'Microsoft.WindowsTerminal_1.22.3232.0_x64__8wekyb3d8bbwe'"
                    .to_string(),
            ),
            quiet_uninstall_string: None,
            estimated_size_kb: 62_400,
            install_date: Some("20261102".to_string()),
            registry_key_path: "APPX\\Microsoft.WindowsTerminal_8wekyb3d8bbwe".to_string(),
            hive: RegistryHive::Appx,
            architecture: "x64".to_string(),
            url_info_about: None,
            display_icon: None,
            icon_data_url: None,
            package_full_name: Some(
                "Microsoft.WindowsTerminal_1.22.3232.0_x64__8wekyb3d8bbwe".to_string(),
            ),
            package_family_name: Some("Microsoft.WindowsTerminal_8wekyb3d8bbwe".to_string()),
        },
    ]
}

/// Lists mock Microsoft Store (Appx) applications on Linux.
pub fn list_store_apps() -> Result<Vec<InstalledApp>, String> {
    let removed = removed_mock_ids()
        .lock()
        .map(|guard| guard.clone())
        .unwrap_or_default();

    let mut apps: Vec<InstalledApp> = seed_mock_store_apps()
        .into_iter()
        .filter(|app| {
            !removed.contains(&app.id)
                && !app
                    .package_full_name
                    .as_deref()
                    .is_some_and(is_blocked_appx_package)
        })
        .collect();
    apps.sort_by(|a, b| {
        a.display_name
            .to_ascii_lowercase()
            .cmp(&b.display_name.to_ascii_lowercase())
    });
    Ok(apps)
}

/// Scans mock broken Desktop / Start Menu shortcuts on Linux.
pub fn scan_broken_shortcuts() -> Result<BrokenShortcutScanResult, String> {
    let removed = removed_mock_shortcuts()
        .lock()
        .map(|guard| guard.clone())
        .unwrap_or_default();

    let candidates = vec![
        BrokenShortcutItem {
            id: "mock-lnk-1".to_string(),
            name: "Old Game Launcher.lnk".to_string(),
            shortcut_path: r"C:\Users\dev\Desktop\Old Game Launcher.lnk".to_string(),
            target_path: r"D:\Games\OldGame\Launcher.exe".to_string(),
            location_label: "Desktop".to_string(),
            size_bytes: 1_428,
            modified_at_ms: Some(1_765_000_000_000),
            requires_elevation: path_requires_elevation(
                r"C:\Users\dev\Desktop\Old Game Launcher.lnk",
            ),
        },
        BrokenShortcutItem {
            id: "mock-lnk-2".to_string(),
            name: "Legacy Editor.lnk".to_string(),
            shortcut_path:
                r"C:\ProgramData\Microsoft\Windows\Start Menu\Programs\Legacy\Legacy Editor.lnk"
                    .to_string(),
            target_path: r"C:\Program Files\Legacy Editor\editor.exe".to_string(),
            location_label: "All Users Start Menu".to_string(),
            size_bytes: 1_964,
            modified_at_ms: Some(1_764_100_000_000),
            requires_elevation: path_requires_elevation(
                r"C:\ProgramData\Microsoft\Windows\Start Menu\Programs\Legacy\Legacy Editor.lnk",
            ),
        },
    ];

    let items: Vec<BrokenShortcutItem> = candidates
        .into_iter()
        .filter(|item| !removed.contains(&item.shortcut_path))
        .collect();

    Ok(BrokenShortcutScanResult {
        items,
        scanned_count: 42,
        skipped_count: 7,
    })
}

/// Simulates trashing selected broken shortcuts on Linux while enforcing Layer 1 blocklist.
pub fn cleanup_broken_shortcuts(items: Vec<BrokenShortcutItem>) -> Result<CleanupReport, String> {
    let req = CleanupRequest {
        app_id: "broken-shortcuts".to_string(),
        app_name: "Broken Shortcuts".to_string(),
        selected_items: items
            .iter()
            .map(|it| LeftoverItem {
                id: it.id.clone(),
                kind: LeftoverKind::File,
                path: it.shortcut_path.clone(),
                confidence: LeftoverConfidence::High,
                reason: format!("Broken shortcut targeting missing {}", it.target_path),
                size_bytes: it.size_bytes,
                value_name: None,
                modified_at_ms: it.modified_at_ms,
            })
            .collect(),
        create_restore_point: false,
    };

    let report = execute_cleanup(req)?;
    if let Ok(mut removed) = removed_mock_shortcuts().lock() {
        for trashed in &report.trashed_files {
            removed.insert(trashed.clone());
        }
    }
    Ok(report)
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
        CleanupRequest, LeftoverConfidence, LeftoverItem, LeftoverKind, ScanMode,
    };

    #[test]
    fn lists_mock_apps_and_scans_high_and_medium_leftovers() {
        let apps = list_installed_apps().unwrap_or_else(|_| unreachable!());
        assert!(!apps.is_empty());

        let scan = scan_leftovers(&apps[0], ScanMode::Moderate).unwrap_or_else(|_| unreachable!());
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
        assert!(scan.registry_value_count > 0);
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
                    value_name: None,
                    modified_at_ms: None,
                },
                LeftoverItem {
                    id: "bad-reg".to_string(),
                    kind: LeftoverKind::RegistryKey,
                    path: r"HKLM\SOFTWARE\Microsoft\Windows".to_string(),
                    confidence: LeftoverConfidence::High,
                    reason: "malicious test".to_string(),
                    size_bytes: 0,
                    value_name: None,
                    modified_at_ms: None,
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
