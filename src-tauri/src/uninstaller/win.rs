use std::collections::HashSet;
use std::env;
use std::fs;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;

use tracing::{debug, info, warn};
use uuid::Uuid;
use windows::Win32::Foundation::{
    CloseHandle, ERROR_ACCESS_DENIED, ERROR_MORE_DATA, ERROR_NO_MORE_ITEMS, ERROR_SUCCESS, HANDLE,
};
use windows::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW, TH32CS_SNAPPROCESS,
};
use windows::Win32::System::Registry::{
    HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_ENUMERATE_SUB_KEYS, KEY_QUERY_VALUE, KEY_READ,
    KEY_WRITE, REG_DWORD, REG_EXPAND_SZ, REG_SZ, REG_VALUE_TYPE, RegCloseKey, RegDeleteTreeW,
    RegEnumKeyExW, RegOpenKeyExW, RegQueryValueExW,
};
use windows::Win32::System::Threading::{
    GetExitCodeProcess, INFINITE, OpenProcess, PROCESS_NAME_WIN32,
    PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE, PROCESS_TERMINATE,
    QueryFullProcessImageNameW, TerminateProcess, WaitForSingleObject,
};
use windows::Win32::UI::Shell::{SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW, ShellExecuteExW};
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
use windows::core::PCWSTR;

use super::safety::{
    create_backup_directory_path, extract_search_tokens, is_blocked_fs_path,
    is_blocked_registry_key, matches_candidate_name, normalize_registry_key,
    normalize_windows_path, parse_uninstall_command,
};
use super::types::{
    CleanupFailure, CleanupReport, CleanupRequest, CloseProcessesResult, InstalledApp,
    LeftoverConfidence, LeftoverItem, LeftoverKind, LeftoverScanResult, RegistryHive,
    RunningProcessInfo, UninstallRunResult,
};

/// Prevents background `reg.exe` / `powershell.exe` child processes from flashing a black console window.
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

const UNINSTALL_BRANCHES: &[(HKEY, &str, &str, RegistryHive)] = &[
    (
        HKEY_LOCAL_MACHINE,
        r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall",
        "HKLM",
        RegistryHive::Hklm,
    ),
    (
        HKEY_LOCAL_MACHINE,
        r"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall",
        "HKLM",
        RegistryHive::HklmWow6432,
    ),
    (
        HKEY_CURRENT_USER,
        r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall",
        "HKCU",
        RegistryHive::Hkcu,
    ),
];

const MAX_DIR_WALK_ENTRIES: usize = 4_000;
const MAX_DIR_WALK_DEPTH: usize = 6;

struct OwnedHkey(HKEY);

impl Drop for OwnedHkey {
    fn drop(&mut self) {
        // SAFETY: `self.0` was opened via `RegOpenKeyExW` and is owned exclusively by this guard.
        unsafe {
            let _ = RegCloseKey(self.0);
        }
    }
}

fn to_wide_null(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn open_subkey_status(
    root: HKEY,
    subkey: &str,
    access: u32,
) -> Result<OwnedHkey, windows::Win32::Foundation::WIN32_ERROR> {
    let wide = to_wide_null(subkey);
    let mut handle = HKEY::default();
    // SAFETY: `wide` is NUL-terminated UTF-16 and `handle` is stack-allocated.
    let status = unsafe {
        RegOpenKeyExW(
            root,
            PCWSTR(wide.as_ptr()),
            Some(0),
            windows::Win32::System::Registry::REG_SAM_FLAGS(access),
            &mut handle,
        )
    };
    if status == ERROR_SUCCESS {
        Ok(OwnedHkey(handle))
    } else {
        Err(status)
    }
}

fn open_subkey(root: HKEY, subkey: &str, access: u32) -> Option<OwnedHkey> {
    open_subkey_status(root, subkey, access).ok()
}

fn enum_subkey_names(key: HKEY) -> Vec<String> {
    let mut names = Vec::new();
    let mut index: u32 = 0;

    loop {
        let mut buf = [0u16; 512];
        let mut len = u32::try_from(buf.len()).unwrap_or(512);
        // SAFETY: `buf` is a valid mutable UTF-16 buffer of length `len`.
        let status = unsafe {
            RegEnumKeyExW(
                key,
                index,
                Some(windows::core::PWSTR(buf.as_mut_ptr())),
                &mut len,
                None,
                None,
                None,
                None,
            )
        };

        if status == ERROR_NO_MORE_ITEMS {
            break;
        }
        if status == ERROR_SUCCESS {
            let name = String::from_utf16_lossy(&buf[..len as usize]);
            if !name.is_empty() {
                names.push(name);
            }
        } else if status != ERROR_MORE_DATA {
            break;
        }
        index = index.saturating_add(1);
    }

    names
}

fn query_reg_string(key: HKEY, value_name: &str) -> Option<String> {
    let wide_name = to_wide_null(value_name);
    let mut reg_type = REG_VALUE_TYPE::default();
    let mut byte_len: u32 = 0;

    // SAFETY: First call queries required buffer byte length.
    let status = unsafe {
        RegQueryValueExW(
            key,
            PCWSTR(wide_name.as_ptr()),
            None,
            Some(&mut reg_type),
            None,
            Some(&mut byte_len),
        )
    };
    if status != ERROR_SUCCESS || byte_len == 0 {
        return None;
    }
    if reg_type != REG_SZ && reg_type != REG_EXPAND_SZ {
        return None;
    }

    let mut data = vec![0u8; byte_len as usize];
    // SAFETY: `data` has exact byte capacity reported by Win32.
    let status = unsafe {
        RegQueryValueExW(
            key,
            PCWSTR(wide_name.as_ptr()),
            None,
            Some(&mut reg_type),
            Some(data.as_mut_ptr()),
            Some(&mut byte_len),
        )
    };
    if status != ERROR_SUCCESS {
        return None;
    }

    let u16_slice: Vec<u16> = data
        .as_chunks::<2>()
        .0
        .iter()
        .map(|pair| u16::from_le_bytes(*pair))
        .collect();
    let trimmed = String::from_utf16_lossy(&u16_slice)
        .trim_end_matches('\0')
        .trim()
        .to_string();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed)
    }
}

fn query_reg_dword(key: HKEY, value_name: &str) -> Option<u32> {
    let wide_name = to_wide_null(value_name);
    let mut reg_type = REG_VALUE_TYPE::default();
    let mut buf = [0u8; 4];
    let mut byte_len = 4u32;

    // SAFETY: `buf` is a 4-byte stack buffer for a REG_DWORD value.
    let status = unsafe {
        RegQueryValueExW(
            key,
            PCWSTR(wide_name.as_ptr()),
            None,
            Some(&mut reg_type),
            Some(buf.as_mut_ptr()),
            Some(&mut byte_len),
        )
    };
    if status == ERROR_SUCCESS && reg_type == REG_DWORD && byte_len == 4 {
        Some(u32::from_le_bytes(buf))
    } else {
        None
    }
}

/// Reads installed Windows applications from the 3 standard Uninstall registry branches.
pub fn list_installed_apps() -> Result<Vec<InstalledApp>, String> {
    let mut apps = Vec::new();
    let mut seen = HashSet::new();

    for &(root, branch, hive_label, hive) in UNINSTALL_BRANCHES {
        let Some(parent) = open_subkey(root, branch, (KEY_READ | KEY_ENUMERATE_SUB_KEYS).0) else {
            continue;
        };

        for subkey_name in enum_subkey_names(parent.0) {
            let full_subpath = format!("{branch}\\{subkey_name}");
            let Some(app_key) = open_subkey(root, &full_subpath, KEY_QUERY_VALUE.0) else {
                continue;
            };

            if query_reg_dword(app_key.0, "SystemComponent") == Some(1) {
                continue;
            }
            if query_reg_string(app_key.0, "ParentKeyName").is_some() {
                continue;
            }

            let Some(display_name) = query_reg_string(app_key.0, "DisplayName") else {
                continue;
            };
            let uninstall_string = query_reg_string(app_key.0, "UninstallString");
            let quiet_uninstall_string = query_reg_string(app_key.0, "QuietUninstallString");
            if uninstall_string.is_none() && quiet_uninstall_string.is_none() {
                continue;
            }

            let publisher = query_reg_string(app_key.0, "Publisher");
            let display_version = query_reg_string(app_key.0, "DisplayVersion");
            let install_location = query_reg_string(app_key.0, "InstallLocation");
            let estimated_size_kb =
                u64::from(query_reg_dword(app_key.0, "EstimatedSize").unwrap_or(0));
            let install_date = query_reg_string(app_key.0, "InstallDate");

            let dedup_key = format!(
                "{}|{}",
                display_name.to_ascii_lowercase(),
                display_version
                    .as_deref()
                    .unwrap_or_default()
                    .to_ascii_lowercase()
            );
            if !seen.insert(dedup_key) {
                continue;
            }

            let registry_key_path = format!("{hive_label}\\{full_subpath}");
            apps.push(InstalledApp {
                id: registry_key_path.clone(),
                display_name,
                publisher,
                display_version,
                install_location,
                uninstall_string,
                quiet_uninstall_string,
                estimated_size_kb,
                install_date,
                registry_key_path,
                hive,
            });
        }
    }

    apps.sort_by(|a, b| {
        a.display_name
            .to_ascii_lowercase()
            .cmp(&b.display_name.to_ascii_lowercase())
    });

    Ok(apps)
}

/// Runs the application's native vendor uninstaller via `ShellExecuteExW` (`SEE_MASK_NOCLOSEPROCESS`,
/// verb `"open"`) so Windows handles complex quoting cleanly and displays the UAC prompt natively
/// whenever the vendor uninstaller requires elevation.
pub fn run_native_uninstaller(app: &InstalledApp) -> Result<UninstallRunResult, String> {
    let raw_cmd = app
        .uninstall_string
        .as_deref()
        .or(app.quiet_uninstall_string.as_deref())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| format!("{} does not register an UninstallString.", app.display_name))?;

    let (exe, args) = parse_uninstall_command(raw_cmd)
        .ok_or_else(|| format!("Could not parse UninstallString: {raw_cmd}"))?;

    info!(app = %app.display_name, exe = %exe, args = %args, "launching native uninstaller via ShellExecuteExW");

    let verb_w = to_wide_null("open");
    let exe_w = to_wide_null(&exe);
    let args_w = if args.is_empty() {
        None
    } else {
        Some(to_wide_null(&args))
    };

    let mut info_struct = SHELLEXECUTEINFOW {
        cbSize: u32::try_from(size_of::<SHELLEXECUTEINFOW>()).unwrap_or_default(),
        fMask: SEE_MASK_NOCLOSEPROCESS,
        lpVerb: PCWSTR(verb_w.as_ptr()),
        lpFile: PCWSTR(exe_w.as_ptr()),
        lpParameters: args_w
            .as_ref()
            .map_or(PCWSTR::null(), |buf| PCWSTR(buf.as_ptr())),
        nShow: SW_SHOWNORMAL.0,
        ..Default::default()
    };

    // SAFETY: All wide string pointers remain valid for the duration of `ShellExecuteExW`.
    unsafe {
        ShellExecuteExW(&mut info_struct).map_err(|err| {
            format!("Failed to launch vendor uninstaller (UAC may have been cancelled): {err}")
        })?;
    }

    let mut exit_code: Option<i32> = None;
    let process_handle = info_struct.hProcess;
    if !process_handle.is_invalid() {
        // SAFETY: `process_handle` was returned by `ShellExecuteExW` with `SEE_MASK_NOCLOSEPROCESS`.
        unsafe {
            let _ = WaitForSingleObject(process_handle, INFINITE);
            let mut raw_exit: u32 = 0;
            if GetExitCodeProcess(process_handle, &mut raw_exit).is_ok() {
                exit_code = Some(raw_exit as i32);
            }
            let _ = CloseHandle(process_handle);
        }
    }

    let succeeded = matches!(exit_code, None | Some(0) | Some(3010));
    let message = if succeeded {
        "Vendor uninstaller completed. Ready to scan for leftover files and registry entries."
            .to_string()
    } else {
        format!(
            "Vendor uninstaller exited with code {}. You can still review leftover items safely.",
            exit_code.map_or_else(|| "unknown".to_string(), |c| c.to_string())
        )
    };

    Ok(UninstallRunResult {
        app_id: app.id.clone(),
        launched_command: raw_cmd.to_string(),
        exit_code,
        succeeded,
        message,
    })
}

fn bounded_dir_size(path: &Path) -> u64 {
    if path.is_file() {
        return fs::metadata(path).map(|m| m.len()).unwrap_or(0);
    }
    let mut total = 0u64;
    let mut visited = 0usize;
    let mut stack = vec![(path.to_path_buf(), 0usize)];

    while let Some((dir, depth)) = stack.pop() {
        if visited >= MAX_DIR_WALK_ENTRIES || depth > MAX_DIR_WALK_DEPTH {
            break;
        }
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            visited += 1;
            if visited >= MAX_DIR_WALK_ENTRIES {
                break;
            }
            let Ok(meta) = fs::symlink_metadata(entry.path()) else {
                continue;
            };
            if meta.file_type().is_symlink() {
                continue;
            }
            if meta.is_dir() {
                stack.push((entry.path(), depth + 1));
            } else {
                total = total.saturating_add(meta.len());
            }
        }
    }
    total
}

/// Scans standard Windows user/program directories and Software registry hives for leftovers,
/// filtering every candidate through Layer 1 safety blocklists.
pub fn scan_leftovers(app: &InstalledApp) -> Result<LeftoverScanResult, String> {
    let mut items = Vec::new();
    let mut seen_paths = HashSet::new();
    let mut skipped_blocked_count = 0usize;

    if let Some(install_loc) = app
        .install_location
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let loc_path = PathBuf::from(install_loc);
        if loc_path.exists() {
            if is_blocked_fs_path(install_loc) {
                skipped_blocked_count += 1;
            } else {
                let norm = normalize_windows_path(install_loc);
                if seen_paths.insert(norm) {
                    let kind = if loc_path.is_dir() {
                        LeftoverKind::Directory
                    } else {
                        LeftoverKind::File
                    };
                    items.push(LeftoverItem {
                        id: Uuid::new_v4().to_string(),
                        kind,
                        path: loc_path.display().to_string(),
                        confidence: LeftoverConfidence::High,
                        reason: "Exact previous InstallLocation directory".to_string(),
                        size_bytes: bounded_dir_size(&loc_path),
                    });
                }
            }
        }
    }

    let tokens = extract_search_tokens(&app.display_name, app.publisher.as_deref());
    if !tokens.is_empty() {
        let roots: Vec<(&str, PathBuf)> = [
            ("%AppData%", env::var_os("APPDATA")),
            ("%LocalAppData%", env::var_os("LOCALAPPDATA")),
            ("%ProgramData%", env::var_os("PROGRAMDATA")),
            ("Program Files", env::var_os("ProgramFiles")),
            ("Program Files (x86)", env::var_os("ProgramFiles(x86)")),
        ]
        .into_iter()
        .filter_map(|(label, val)| val.map(|v| (label, PathBuf::from(v))))
        .collect();

        for (root_label, root_dir) in roots {
            let Ok(entries) = fs::read_dir(&root_dir) else {
                continue;
            };
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().to_string();
                let Some(match_reason) = matches_candidate_name(&name, &tokens) else {
                    continue;
                };
                let full_path = entry.path();
                let full_str = full_path.display().to_string();
                if is_blocked_fs_path(&full_str) {
                    skipped_blocked_count += 1;
                    continue;
                }
                let norm = normalize_windows_path(&full_str);
                if !seen_paths.insert(norm) {
                    continue;
                }

                let kind = if full_path.is_dir() {
                    LeftoverKind::Directory
                } else {
                    LeftoverKind::File
                };
                items.push(LeftoverItem {
                    id: Uuid::new_v4().to_string(),
                    kind,
                    path: full_str,
                    confidence: LeftoverConfidence::Medium,
                    reason: format!("{match_reason} in {root_label}"),
                    size_bytes: bounded_dir_size(&full_path),
                });
            }
        }

        let reg_roots: &[(HKEY, &str, &str)] = &[
            (HKEY_CURRENT_USER, "Software", "HKCU\\Software"),
            (HKEY_LOCAL_MACHINE, "SOFTWARE", "HKLM\\SOFTWARE"),
            (
                HKEY_LOCAL_MACHINE,
                "SOFTWARE\\WOW6432Node",
                "HKLM\\SOFTWARE\\WOW6432Node",
            ),
        ];

        let mut seen_reg = HashSet::new();
        for &(root, subpath, display_prefix) in reg_roots {
            let Some(handle) = open_subkey(root, subpath, (KEY_READ | KEY_ENUMERATE_SUB_KEYS).0)
            else {
                continue;
            };
            for subkey_name in enum_subkey_names(handle.0) {
                let Some(match_reason) = matches_candidate_name(&subkey_name, &tokens) else {
                    continue;
                };
                let full_key = format!("{display_prefix}\\{subkey_name}");
                if is_blocked_registry_key(&full_key) {
                    skipped_blocked_count += 1;
                    continue;
                }
                let norm_key = normalize_registry_key(&full_key);
                if !seen_reg.insert(norm_key) {
                    continue;
                }
                items.push(LeftoverItem {
                    id: Uuid::new_v4().to_string(),
                    kind: LeftoverKind::RegistryKey,
                    path: full_key,
                    confidence: LeftoverConfidence::Medium,
                    reason: format!("{match_reason} in Windows Registry"),
                    size_bytes: 0,
                });
            }
        }
    }

    items.sort_by(|a, b| {
        a.confidence
            .cmp(&b.confidence)
            .then_with(|| a.path.cmp(&b.path))
    });
    let total_reclaimable_bytes = items
        .iter()
        .fold(0u64, |acc, item| acc.saturating_add(item.size_bytes));

    Ok(LeftoverScanResult {
        app_id: app.id.clone(),
        app_name: app.display_name.clone(),
        items,
        skipped_blocked_count,
        total_reclaimable_bytes,
    })
}

fn export_registry_backup(
    key_path: &str,
    backup_dir: &Path,
    index: usize,
) -> Result<PathBuf, String> {
    fs::create_dir_all(backup_dir)
        .map_err(|err| format!("failed to create registry backup directory: {err}"))?;
    let slug: String = key_path
        .chars()
        .map(|ch| if ch.is_ascii_alphanumeric() { ch } else { '_' })
        .take(48)
        .collect();
    let out_file = backup_dir.join(format!("{index:02}-{slug}.reg"));

    let output = Command::new("reg.exe")
        .creation_flags(CREATE_NO_WINDOW)
        .args(["export", key_path, &out_file.display().to_string(), "/y"])
        .output()
        .map_err(|err| format!("failed to run reg.exe export: {err}"))?;

    if !output.status.success() || !out_file.exists() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(format!(
            "reg.exe export failed for {key_path}: {}",
            if stderr.is_empty() {
                "unknown error"
            } else {
                &stderr
            }
        ));
    }

    Ok(out_file)
}

fn delete_registry_key_tree(key_path: &str) -> Result<(), String> {
    let norm = normalize_registry_key(key_path);
    let (root, subpath) = if let Some(rest) = norm.strip_prefix("HKCU\\") {
        (HKEY_CURRENT_USER, rest)
    } else if let Some(rest) = norm.strip_prefix("HKLM\\") {
        (HKEY_LOCAL_MACHINE, rest)
    } else {
        return Err(format!(
            "refusing to delete unsupported registry hive: {key_path}"
        ));
    };

    let (parent_path, child_name) = subpath
        .rsplit_once('\\')
        .ok_or_else(|| format!("refusing to delete top-level registry branch: {key_path}"))?;

    let parent_handle = match open_subkey_status(root, parent_path, KEY_WRITE.0) {
        Ok(handle) => handle,
        Err(status) if status == ERROR_ACCESS_DENIED => {
            return Err(format!(
                "UAC / Administrator privileges required (Access Denied) to remove {key_path}. Relaunch Kestrel as Administrator and retry."
            ));
        }
        Err(status) => {
            return Err(format!(
                "could not open parent key {parent_path} for write: Win32 error {}",
                status.0
            ));
        }
    };

    let wide_child = to_wide_null(child_name);
    // SAFETY: `parent_handle.0` is an open HKEY with KEY_WRITE access and `wide_child` is NUL-terminated.
    let status = unsafe { RegDeleteTreeW(parent_handle.0, PCWSTR(wide_child.as_ptr())) };
    if status == ERROR_SUCCESS {
        Ok(())
    } else if status == ERROR_ACCESS_DENIED {
        Err(format!(
            "UAC / Administrator privileges required (Access Denied) to delete {key_path}. Relaunch Kestrel as Administrator and retry."
        ))
    } else {
        Err(format!(
            "RegDeleteTreeW failed for {key_path}: code {}",
            status.0
        ))
    }
}

fn is_likely_uac_fs_error(path: &str, err_text: &str) -> bool {
    let lower_err = err_text.to_ascii_lowercase();
    let lower_path = normalize_windows_path(path);
    lower_err.contains("access is denied")
        || lower_err.contains("permission denied")
        || lower_err.contains("privilege")
        || lower_err.contains("0x80070005")
        || (lower_path.contains("\\program files") && lower_err.contains("denied"))
}

fn try_create_system_restore_point(app_name: &str) -> (bool, String) {
    let safe_name: String = app_name
        .chars()
        .filter(|ch| ch.is_ascii_alphanumeric() || *ch == ' ' || *ch == '-' || *ch == '_')
        .take(48)
        .collect();
    let description = format!("Kestrel before cleaning {}", safe_name.trim());
    let ps_cmd = format!(
        "Checkpoint-Computer -Description '{description}' -RestorePointType 'APPLICATION_UNINSTALL'"
    );

    match Command::new("powershell.exe")
        .creation_flags(CREATE_NO_WINDOW)
        .args(["-NoProfile", "-NonInteractive", "-Command", &ps_cmd])
        .output()
    {
        Ok(out) if out.status.success() => (
            true,
            format!("System Restore Point created: \"{description}\"."),
        ),
        Ok(out) => {
            let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
            debug!(stderr = %stderr, "Checkpoint-Computer did not create restore point");
            (
                false,
                "UAC / Administrator privileges required for System Restore Point (skipped; .reg backups were still exported)."
                    .to_string(),
            )
        }
        Err(err) => (
            false,
            format!("Could not invoke PowerShell for System Restore Point: {err}"),
        ),
    }
}

/// Executes 3-layer safe cleanup strictly on the user's confirmed selection:
/// Layer 1: Hardcoded Blocklist validation on every path/key.
/// Layer 2: Automatic `.reg` backup export + optional System Restore Point.
/// Layer 3: Soft-delete files/folders to the Windows Recycle Bin (`trash::delete`).
pub fn execute_cleanup(request: CleanupRequest) -> Result<CleanupReport, String> {
    info!(
        app_id = %request.app_id,
        app_name = %request.app_name,
        selected_count = request.selected_items.len(),
        "starting 3-layer safe leftover cleanup"
    );
    let mut backup_reg_files = Vec::new();
    let mut trashed_files = Vec::new();
    let mut deleted_registry_keys = Vec::new();
    let mut blocked_items = Vec::new();
    let mut failed_items = Vec::new();

    if request.selected_items.is_empty() {
        return Ok(CleanupReport {
            backup_reg_files,
            restore_point_created: false,
            restore_point_note: "No items selected.".to_string(),
            trashed_files,
            deleted_registry_keys,
            blocked_items,
            failed_items,
        });
    }

    let (restore_point_created, restore_point_note) = if request.create_restore_point {
        try_create_system_restore_point(&request.app_name)
    } else {
        (
            false,
            "System Restore Point creation disabled by user.".to_string(),
        )
    };

    let backup_dir = create_backup_directory_path(&request.app_name);
    let mut reg_export_idx = 1usize;

    for item in &request.selected_items {
        match item.kind {
            LeftoverKind::File | LeftoverKind::Directory => {
                if is_blocked_fs_path(&item.path) {
                    warn!(path = %item.path, "blocked deletion of protected system path");
                    blocked_items.push(item.path.clone());
                    continue;
                }

                let target = Path::new(&item.path);
                if !target.exists() {
                    continue;
                }
                match trash::delete(target) {
                    Ok(()) => {
                        info!(path = %item.path, "moved leftover path to Recycle Bin");
                        trashed_files.push(item.path.clone());
                    }
                    Err(err) => {
                        let err_str = err.to_string();
                        let message = if is_likely_uac_fs_error(&item.path, &err_str) {
                            format!(
                                "UAC / Administrator privileges required (Access Denied) to remove {}. Relaunch Kestrel as Administrator and retry.",
                                item.path
                            )
                        } else {
                            format!("Recycle Bin move failed: {err_str}")
                        };
                        failed_items.push(CleanupFailure {
                            path: item.path.clone(),
                            error: message,
                        });
                    }
                }
            }
            LeftoverKind::RegistryKey => {
                if is_blocked_registry_key(&item.path) {
                    warn!(key = %item.path, "blocked deletion of protected registry key");
                    blocked_items.push(item.path.clone());
                    continue;
                }

                match export_registry_backup(&item.path, &backup_dir, reg_export_idx) {
                    Ok(backup_path) => {
                        reg_export_idx += 1;
                        backup_reg_files.push(backup_path.display().to_string());
                    }
                    Err(err) => {
                        failed_items.push(CleanupFailure {
                            path: item.path.clone(),
                            error: format!("Backup failed; key preserved ({err})"),
                        });
                        continue;
                    }
                }

                match delete_registry_key_tree(&item.path) {
                    Ok(()) => {
                        info!(key = %item.path, "removed backed-up leftover registry key");
                        deleted_registry_keys.push(item.path.clone());
                    }
                    Err(err) => {
                        failed_items.push(CleanupFailure {
                            path: item.path.clone(),
                            error: err,
                        });
                    }
                }
            }
        }
    }

    Ok(CleanupReport {
        backup_reg_files,
        restore_point_created,
        restore_point_note,
        trashed_files,
        deleted_registry_keys,
        blocked_items,
        failed_items,
    })
}

struct OwnedHandle(HANDLE);

impl Drop for OwnedHandle {
    fn drop(&mut self) {
        if !self.0.is_invalid() {
            // SAFETY: `self.0` was opened via Win32 snapshot/process handle APIs.
            unsafe {
                let _ = CloseHandle(self.0);
            }
        }
    }
}

fn query_process_image_path(pid: u32) -> Option<String> {
    // SAFETY: Read-only limited query on an active process ID.
    let handle = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()? };
    let guard = OwnedHandle(handle);

    let mut buf = [0u16; 1024];
    let mut len = u32::try_from(buf.len()).unwrap_or(1024);
    // SAFETY: `buf` is a mutable UTF-16 buffer of length `len`.
    let ok = unsafe {
        QueryFullProcessImageNameW(
            guard.0,
            PROCESS_NAME_WIN32,
            windows::core::PWSTR(buf.as_mut_ptr()),
            &mut len,
        )
        .is_ok()
    };
    if !ok || len == 0 {
        return None;
    }
    Some(String::from_utf16_lossy(&buf[..len as usize]))
}

/// Detects running background processes belonging to `app` (strictly excluding Windows system
/// processes and Kestrel itself) so the user can close them before uninstalling.
pub fn find_running_processes(app: &InstalledApp) -> Result<Vec<RunningProcessInfo>, String> {
    let own_pid = std::process::id();
    let install_prefix = app
        .install_location
        .as_deref()
        .map(normalize_windows_path)
        .filter(|p| !p.is_empty() && !is_blocked_fs_path(p));
    let tokens = extract_search_tokens(&app.display_name, None);

    // SAFETY: Snapshot of running Windows processes.
    let snapshot = unsafe {
        CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0)
            .map_err(|err| format!("failed to enumerate Windows processes: {err}"))?
    };
    let snap_guard = OwnedHandle(snapshot);

    let mut entry = PROCESSENTRY32W {
        dwSize: u32::try_from(size_of::<PROCESSENTRY32W>()).unwrap_or_default(),
        ..Default::default()
    };

    let mut matches = Vec::new();
    // SAFETY: `entry.dwSize` is initialized before calling `Process32FirstW`.
    if unsafe { Process32FirstW(snap_guard.0, &mut entry).is_err() } {
        return Ok(matches);
    }

    loop {
        let pid = entry.th32ProcessID;
        if pid > 4 && pid != own_pid {
            let nul_pos = entry
                .szExeFile
                .iter()
                .position(|&ch| ch == 0)
                .unwrap_or(entry.szExeFile.len());
            let exe_name = String::from_utf16_lossy(&entry.szExeFile[..nul_pos]);
            let exe_path = query_process_image_path(pid);

            let is_system_binary = exe_path.as_deref().is_some_and(is_blocked_fs_path);

            if !is_system_binary {
                let matched_by_dir = install_prefix.as_deref().is_some_and(|prefix| {
                    exe_path
                        .as_deref()
                        .map(normalize_windows_path)
                        .is_some_and(|norm| {
                            norm == prefix || norm.starts_with(&format!("{prefix}\\"))
                        })
                });
                let stem = exe_name
                    .strip_suffix(".exe")
                    .or_else(|| exe_name.strip_suffix(".EXE"))
                    .unwrap_or(&exe_name);
                let matched_by_name = !tokens.app_tokens.is_empty()
                    && matches_candidate_name(stem, &tokens).is_some();

                if matched_by_dir || matched_by_name {
                    matches.push(RunningProcessInfo {
                        pid,
                        name: exe_name,
                        exe_path,
                    });
                }
            }
        }

        // SAFETY: Advancing process snapshot iterator.
        if unsafe { Process32NextW(snap_guard.0, &mut entry).is_err() } {
            break;
        }
    }

    Ok(matches)
}

/// Closes explicitly confirmed running application processes before uninstalling,
/// re-verifying each PID is not a protected Windows system executable.
pub fn close_running_processes(pids: &[u32]) -> Result<CloseProcessesResult, String> {
    let own_pid = std::process::id();
    let mut closed_pids = Vec::new();
    let mut failed_pids = Vec::new();

    for &pid in pids {
        if pid <= 4 || pid == own_pid {
            failed_pids.push(pid);
            continue;
        }
        if query_process_image_path(pid)
            .as_deref()
            .is_some_and(is_blocked_fs_path)
        {
            warn!(
                pid,
                "refusing to terminate protected Windows system process"
            );
            failed_pids.push(pid);
            continue;
        }

        // SAFETY: User explicitly confirmed terminating this non-system application PID.
        let handle = unsafe { OpenProcess(PROCESS_TERMINATE | PROCESS_SYNCHRONIZE, false, pid) };
        match handle {
            Ok(proc_handle) => {
                let guard = OwnedHandle(proc_handle);
                // SAFETY: Valid process handle with PROCESS_TERMINATE | PROCESS_SYNCHRONIZE.
                let term_ok = unsafe { TerminateProcess(guard.0, 0).is_ok() };
                if term_ok {
                    // Wait up to 3 seconds for OS handle teardown before vendor uninstaller runs.
                    unsafe {
                        let _ = WaitForSingleObject(guard.0, 3_000);
                    }
                    closed_pids.push(pid);
                } else {
                    failed_pids.push(pid);
                }
            }
            Err(_) => failed_pids.push(pid),
        }
    }

    Ok(CloseProcessesResult {
        closed_pids,
        failed_pids,
    })
}
