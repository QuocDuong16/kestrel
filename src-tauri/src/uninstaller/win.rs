use std::collections::{HashMap, HashSet};
use std::env;
use std::ffi::c_void;
use std::fs;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::UNIX_EPOCH;

use tracing::{debug, info, warn};
use uuid::Uuid;
use windows::Win32::Foundation::{
    CloseHandle, ERROR_ACCESS_DENIED, ERROR_CANCELLED, ERROR_MORE_DATA, ERROR_NO_MORE_ITEMS,
    ERROR_SUCCESS, GetLastError, HANDLE,
};
use windows::Win32::Graphics::Gdi::{
    BI_RGB, BITMAP, BITMAPINFO, BITMAPINFOHEADER, CreateCompatibleDC, DIB_RGB_COLORS, DeleteDC,
    DeleteObject, GetDIBits, GetObjectW, HGDIOBJ,
};
use windows::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW, TH32CS_SNAPPROCESS,
};
use windows::Win32::System::Registry::{
    HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_ENUMERATE_SUB_KEYS, KEY_QUERY_VALUE, KEY_READ,
    KEY_WRITE, REG_DWORD, REG_EXPAND_SZ, REG_SZ, REG_VALUE_TYPE, RegCloseKey, RegDeleteTreeW,
    RegDeleteValueW, RegEnumKeyExW, RegEnumValueW, RegOpenKeyExW, RegQueryValueExW,
};
use windows::Win32::System::Threading::{
    GetExitCodeProcess, INFINITE, OpenProcess, PROCESS_NAME_WIN32,
    PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE, PROCESS_TERMINATE,
    QueryFullProcessImageNameW, TerminateProcess, WaitForSingleObject,
};
use windows::Win32::UI::Shell::{
    ExtractIconExW, IsUserAnAdmin, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW, ShellExecuteExW,
};
use windows::Win32::UI::WindowsAndMessaging::{
    DestroyIcon, GetIconInfo, HICON, ICONINFO, SW_HIDE, SW_SHOWNORMAL,
};
use windows::core::{PCWSTR, PWSTR, w};

use super::lnk::{LnkTarget, extract_local_drive_root, parse_lnk_file};
use super::safety::{
    ELEVATED_CLEANUP_FLAG, ELEVATED_RESTORE_POINT_FLAG, clean_msi_source_path,
    create_backup_directory_path, encode_base64, encode_rgba_to_png_data_url,
    extract_msi_product_guid, extract_search_tokens, extract_search_tokens_with_location,
    is_blocked_appx_package, is_blocked_fs_path, is_blocked_registry_key,
    is_blocked_registry_value, is_broken_msi_exit_code, matches_candidate_name,
    normalize_msi_uninstall_command, normalize_registry_key, normalize_windows_path,
    pack_msi_product_guid, parse_display_icon_location, parse_uninstall_command,
    path_requires_elevation, request_requires_elevation,
};
use super::types::{
    BrokenShortcutItem, BrokenShortcutScanResult, CleanupFailure, CleanupReport, CleanupRequest,
    CloseProcessesResult, ElevatedCleanupOutput, InstalledApp, LeftoverConfidence, LeftoverItem,
    LeftoverKind, LeftoverScanResult, MsiHealthStatus, RegistryHive, RestorePointResult,
    RunningProcessInfo, ScanMode, UninstallRunResult,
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

fn enum_value_names_and_strings(key: HKEY) -> Vec<(String, Option<String>)> {
    let mut values = Vec::new();
    let mut index: u32 = 0;

    loop {
        let mut name_buf = [0u16; 512];
        let mut name_len = u32::try_from(name_buf.len()).unwrap_or(512);
        let mut reg_type: u32 = 0;
        let mut data_buf = [0u8; 1024];
        let mut data_len = u32::try_from(data_buf.len()).unwrap_or(1024);

        // SAFETY: Buffers are stack-allocated with exact lengths provided.
        let status = unsafe {
            RegEnumValueW(
                key,
                index,
                Some(PWSTR(name_buf.as_mut_ptr())),
                &mut name_len,
                None,
                Some(&mut reg_type),
                Some(data_buf.as_mut_ptr()),
                Some(&mut data_len),
            )
        };
        if status == ERROR_NO_MORE_ITEMS {
            break;
        }
        if status == ERROR_SUCCESS {
            let name = String::from_utf16_lossy(&name_buf[..name_len as usize]);
            let value_str = if (REG_VALUE_TYPE(reg_type) == REG_SZ
                || REG_VALUE_TYPE(reg_type) == REG_EXPAND_SZ)
                && data_len >= 2
            {
                let u16_slice: Vec<u16> = data_buf[..data_len as usize]
                    .as_chunks::<2>()
                    .0
                    .iter()
                    .map(|pair| u16::from_le_bytes(*pair))
                    .collect();
                Some(
                    String::from_utf16_lossy(&u16_slice)
                        .trim_end_matches('\0')
                        .trim()
                        .to_string(),
                )
            } else {
                None
            };
            if !name.is_empty() {
                values.push((name, value_str));
            }
        } else if status != ERROR_MORE_DATA {
            break;
        }
        index = index.saturating_add(1);
    }

    values
}

pub(crate) fn extract_icon_data_url(raw_icon: &str) -> Option<String> {
    let (icon_path, icon_index) = parse_display_icon_location(raw_icon)?;
    if !Path::new(&icon_path).exists() {
        return None;
    }

    let wide_path = to_wide_null(&icon_path);
    let mut large_icon = HICON::default();
    // SAFETY: `wide_path` is NUL-terminated UTF-16; `large_icon` receives an owned HICON on success.
    let extracted = unsafe {
        ExtractIconExW(
            PCWSTR(wide_path.as_ptr()),
            icon_index,
            Some(&mut large_icon),
            None,
            1,
        )
    };
    if extracted == 0 || large_icon.is_invalid() {
        return None;
    }

    let mut icon_info = ICONINFO::default();
    // SAFETY: `large_icon` is a valid extracted HICON.
    let info_ok = unsafe { GetIconInfo(large_icon, &mut icon_info).is_ok() };
    unsafe {
        let _ = DestroyIcon(large_icon);
    }
    if !info_ok {
        return None;
    }

    let result = (|| -> Option<String> {
        let hbm_color = icon_info.hbmColor;
        if hbm_color.is_invalid() {
            return None;
        }
        let mut bmp = BITMAP::default();
        // SAFETY: Querying dimensions of a valid GDI bitmap handle.
        let got_obj = unsafe {
            GetObjectW(
                HGDIOBJ(hbm_color.0),
                i32::try_from(size_of::<BITMAP>()).ok()?,
                Some((&mut bmp as *mut BITMAP).cast::<c_void>()),
            )
        };
        if got_obj == 0 || bmp.bmWidth <= 0 || bmp.bmHeight <= 0 {
            return None;
        }

        let width = u32::try_from(bmp.bmWidth).ok()?;
        let height = u32::try_from(bmp.bmHeight).ok()?;
        if width > 128 || height > 128 {
            return None;
        }

        let hdc = unsafe { CreateCompatibleDC(None) };
        if hdc.is_invalid() {
            return None;
        }

        let mut bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: u32::try_from(size_of::<BITMAPINFOHEADER>()).unwrap_or(40),
                biWidth: bmp.bmWidth,
                biHeight: -bmp.bmHeight, // top-down DIB
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };

        let pixel_bytes = usize::try_from(width)
            .ok()?
            .checked_mul(usize::try_from(height).ok()?)?
            .checked_mul(4)?;
        let mut bgra = vec![0u8; pixel_bytes];
        // SAFETY: `bgra` matches the 32-bit RGBA size declared in `bmi`.
        let lines = unsafe {
            GetDIBits(
                hdc,
                hbm_color,
                0,
                height,
                Some(bgra.as_mut_ptr().cast::<c_void>()),
                &mut bmi,
                DIB_RGB_COLORS,
            )
        };
        unsafe {
            let _ = DeleteDC(hdc);
        }
        if lines == 0 {
            return None;
        }

        let has_nonzero_alpha = bgra.as_chunks::<4>().0.iter().any(|px| px[3] != 0);
        let mut rgba = vec![0u8; pixel_bytes];
        for (src, dst) in bgra
            .as_chunks::<4>()
            .0
            .iter()
            .zip(rgba.as_chunks_mut::<4>().0.iter_mut())
        {
            dst[0] = src[2]; // R
            dst[1] = src[1]; // G
            dst[2] = src[0]; // B
            dst[3] = if has_nonzero_alpha {
                src[3]
            } else if src[0] != 0 || src[1] != 0 || src[2] != 0 {
                255
            } else {
                0
            };
        }

        encode_rgba_to_png_data_url(width, height, &rgba)
    })();

    // SAFETY: `GetIconInfo` creates owned copies of `hbmColor` and `hbmMask` that must be freed.
    unsafe {
        if !icon_info.hbmColor.is_invalid() {
            let _ = DeleteObject(HGDIOBJ(icon_info.hbmColor.0));
        }
        if !icon_info.hbmMask.is_invalid() {
            let _ = DeleteObject(HGDIOBJ(icon_info.hbmMask.0));
        }
    }

    result
}

/// Reads installed Windows applications from the 3 standard Uninstall registry branches,
/// including real application icons (`DisplayIcon`), architecture (`64-bit`/`32-bit`), and metadata.
pub fn list_installed_apps() -> Result<Vec<InstalledApp>, String> {
    let mut apps = Vec::new();
    let mut seen = HashSet::new();
    let mut icon_cache: HashMap<String, Option<String>> = HashMap::new();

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
            let url_info_about = query_reg_string(app_key.0, "URLInfoAbout");
            let display_icon = query_reg_string(app_key.0, "DisplayIcon");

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

            let architecture = if hive == RegistryHive::HklmWow6432 {
                "32-bit".to_string()
            } else {
                "64-bit".to_string()
            };

            let icon_source = display_icon.clone().or_else(|| {
                uninstall_string
                    .as_deref()
                    .and_then(parse_uninstall_command)
                    .map(|(exe, _)| exe)
                    .filter(|exe| {
                        !exe.eq_ignore_ascii_case("msiexec")
                            && !exe.to_ascii_lowercase().ends_with("msiexec.exe")
                    })
            });
            let icon_data_url = icon_source.and_then(|src| {
                icon_cache
                    .entry(src.clone())
                    .or_insert_with(|| extract_icon_data_url(&src))
                    .clone()
            });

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
                architecture,
                url_info_about,
                display_icon,
                icon_data_url,
                package_full_name: None,
                package_family_name: None,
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

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "PascalCase")]
struct RawAppxRecord {
    #[serde(default)]
    name: String,
    #[serde(default)]
    display_name: String,
    #[serde(default)]
    publisher_display_name: String,
    #[serde(default)]
    version: String,
    #[serde(default)]
    architecture: String,
    #[serde(default)]
    package_full_name: String,
    #[serde(default)]
    package_family_name: String,
    #[serde(default)]
    install_location: String,
    #[serde(default)]
    logo_rel: String,
}

fn humanize_appx_name(raw_name: &str) -> String {
    let trimmed = raw_name.trim();
    if let Some((_, suffix)) = trimmed.rsplit_once('.')
        && suffix.len() >= 3
    {
        return suffix.to_string();
    }
    trimmed.to_string()
}

fn load_appx_logo_data_url(install_location: &str, logo_rel: &str) -> Option<String> {
    let base_dir = Path::new(install_location.trim());
    let rel = logo_rel.trim().trim_start_matches(['\\', '/']);
    if rel.is_empty() || !base_dir.is_dir() {
        return None;
    }

    let exact = base_dir.join(rel);
    let mut candidates = vec![exact.clone()];

    // Windows Store packages frequently store MRT scale-qualified PNGs (e.g. `Logo.scale-100.png`).
    if let (Some(parent), Some(stem), Some(ext)) = (
        exact.parent(),
        exact.file_stem().and_then(|s| s.to_str()),
        exact.extension().and_then(|e| e.to_str()),
    ) {
        for suffix in [
            ".scale-100",
            ".scale-125",
            ".scale-150",
            ".scale-200",
            ".targetsize-48",
            ".targetsize-32",
            ".targetsize-48_altform-unplated",
        ] {
            candidates.push(parent.join(format!("{stem}{suffix}.{ext}")));
        }
    }

    for candidate in candidates {
        let Ok(meta) = fs::metadata(&candidate) else {
            continue;
        };
        if !meta.is_file() || meta.len() == 0 || meta.len() > 256 * 1024 {
            continue;
        }
        let Ok(bytes) = fs::read(&candidate) else {
            continue;
        };
        if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
            return Some(format!("data:image/png;base64,{}", encode_base64(&bytes)));
        }
    }
    None
}

/// Lists user-removable Microsoft Store (Appx / MSIX) applications, hiding protected Windows
/// core components & runtime frameworks via Layer 1 safety.
pub fn list_store_apps() -> Result<Vec<InstalledApp>, String> {
    let ps_script = r#"
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$pkgs = Get-AppxPackage | Where-Object { -not $_.IsFramework -and -not $_.NonRemovable -and $_.SignatureKind -ne 'System' }
$out = foreach ($p in $pkgs) {
    $disp = ''
    $pub = ''
    $logo = ''
    if ($p.InstallLocation) {
        $mf = Join-Path $p.InstallLocation 'AppxManifest.xml'
        if (Test-Path -LiteralPath $mf) {
            try {
                [xml]$xml = Get-Content -LiteralPath $mf -Raw -ErrorAction Stop
                $props = $xml.Package.Properties
                if ($props) {
                    if ($props.DisplayName -and -not ($props.DisplayName -like 'ms-resource:*')) { $disp = [string]$props.DisplayName }
                    if ($props.PublisherDisplayName -and -not ($props.PublisherDisplayName -like 'ms-resource:*')) { $pub = [string]$props.PublisherDisplayName }
                    if ($props.Logo) { $logo = [string]$props.Logo }
                }
            } catch {}
        }
    }
    [PSCustomObject]@{
        Name = [string]$p.Name
        DisplayName = $disp
        PublisherDisplayName = $pub
        Version = [string]$p.Version
        Architecture = [string]$p.Architecture
        PackageFullName = [string]$p.PackageFullName
        PackageFamilyName = [string]$p.PackageFamilyName
        InstallLocation = [string]$p.InstallLocation
        LogoRel = $logo
    }
}
@($out) | ConvertTo-Json -Compress -Depth 3
"#;

    let output = Command::new("powershell.exe")
        .creation_flags(CREATE_NO_WINDOW)
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            ps_script,
        ])
        .output()
        .map_err(|err| format!("Failed to query Microsoft Store packages: {err}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            "PowerShell Get-AppxPackage failed".to_string()
        } else {
            stderr
        });
    }

    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if stdout.is_empty() || stdout == "null" {
        return Ok(Vec::new());
    }

    let records: Vec<RawAppxRecord> = if stdout.starts_with('[') {
        serde_json::from_str(&stdout)
            .map_err(|err| format!("Failed to parse Appx package JSON: {err}"))?
    } else {
        let single: RawAppxRecord = serde_json::from_str(&stdout)
            .map_err(|err| format!("Failed to parse single Appx package JSON: {err}"))?;
        vec![single]
    };

    let local_packages_dir = env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .map(|base| base.join("Packages"));

    let mut apps = Vec::new();
    for rec in records {
        if rec.package_full_name.trim().is_empty()
            || is_blocked_appx_package(&rec.name)
            || is_blocked_appx_package(&rec.package_full_name)
        {
            continue;
        }

        let display_name = if !rec.display_name.trim().is_empty() {
            rec.display_name.trim().to_string()
        } else {
            humanize_appx_name(&rec.name)
        };
        let publisher = (!rec.publisher_display_name.trim().is_empty())
            .then(|| rec.publisher_display_name.trim().to_string());
        let display_version =
            (!rec.version.trim().is_empty()).then(|| rec.version.trim().to_string());
        let install_location = (!rec.install_location.trim().is_empty())
            .then(|| rec.install_location.trim().to_string());
        let icon_data_url = install_location
            .as_deref()
            .and_then(|loc| load_appx_logo_data_url(loc, &rec.logo_rel));

        let mut total_bytes = 0u64;
        if let Some(loc) = install_location.as_deref() {
            total_bytes = total_bytes.saturating_add(bounded_dir_size(Path::new(loc)));
        }
        if let Some(ref pkg_dir) = local_packages_dir
            && !rec.package_family_name.trim().is_empty()
        {
            let state_dir = pkg_dir.join(rec.package_family_name.trim());
            if state_dir.exists() {
                total_bytes = total_bytes.saturating_add(bounded_dir_size(&state_dir));
            }
        }

        let escaped_pkg = rec.package_full_name.replace('\'', "''");
        let uninstall_cmd = format!("Remove-AppxPackage -Package '{escaped_pkg}'");

        apps.push(InstalledApp {
            id: format!("APPX::{}", rec.package_full_name),
            display_name,
            publisher,
            display_version,
            install_location,
            uninstall_string: Some(uninstall_cmd),
            quiet_uninstall_string: None,
            estimated_size_kb: total_bytes / 1024,
            install_date: None,
            registry_key_path: format!("APPX\\{}", rec.package_family_name),
            hive: RegistryHive::Appx,
            architecture: if rec.architecture.trim().is_empty() {
                "Store".to_string()
            } else {
                rec.architecture.trim().to_string()
            },
            url_info_about: None,
            display_icon: None,
            icon_data_url,
            package_full_name: Some(rec.package_full_name),
            package_family_name: (!rec.package_family_name.trim().is_empty())
                .then_some(rec.package_family_name),
        });
    }

    apps.sort_by(|a, b| {
        a.display_name
            .to_ascii_lowercase()
            .cmp(&b.display_name.to_ascii_lowercase())
    });

    Ok(apps)
}

/// Pre-flight check for Windows Installer (MSI) apps:
/// 1. Detects whether `UninstallString` uses `/I{GUID}` (which Kestrel auto-rewrites to `/X{GUID}`).
/// 2. Verifies whether the cached `LocalPackage` (`C:\Windows\Installer\*.msi`) or original
///    `InstallSource` / `LastUsedSource` (e.g. `%TEMP%\WinGet\...`) is missing on disk so Kestrel
///    can warn proactively and offer 1-click Force Uninstall before MsiExec pops error 1612.
pub fn check_msi_health(app: &InstalledApp) -> MsiHealthStatus {
    let product_guid =
        extract_msi_product_guid(&app.registry_key_path, app.uninstall_string.as_deref());
    let rewrite_i_to_x = app
        .uninstall_string
        .as_deref()
        .and_then(parse_uninstall_command)
        .is_some_and(|(exe, args)| normalize_msi_uninstall_command(&exe, &args).2);

    let Some(guid) = product_guid else {
        return MsiHealthStatus {
            is_msi: rewrite_i_to_x,
            product_guid: None,
            rewrite_i_to_x,
            missing_source_detected: false,
            missing_path: None,
            reason: None,
        };
    };

    let mut missing_source_detected = false;
    let mut missing_path: Option<String> = None;
    let mut reason: Option<String> = None;

    if let Some(packed) = pack_msi_product_guid(&guid) {
        // 1. Check Windows Installer's LocalPackage & InstallSource in Machine UserData
        let install_props_subkey = format!(
            r"SOFTWARE\Microsoft\Windows\CurrentVersion\Installer\UserData\S-1-5-18\Products\{packed}\InstallProperties"
        );
        if let Some(key) = open_subkey(HKEY_LOCAL_MACHINE, &install_props_subkey, KEY_QUERY_VALUE.0)
        {
            if let Some(local_pkg) = query_reg_string(key.0, "LocalPackage") {
                let trimmed = local_pkg.trim();
                if !trimmed.is_empty() && !Path::new(trimmed).exists() {
                    missing_source_detected = true;
                    missing_path = Some(trimmed.to_string());
                    reason = Some(
                        "Cached Windows Installer package (LocalPackage) is missing from disk. Standard MsiExec will fail with error 1612."
                            .to_string(),
                    );
                }
            }
            if !missing_source_detected && let Some(src) = query_reg_string(key.0, "InstallSource")
            {
                let trimmed = src.trim();
                let lower = trimmed.to_ascii_lowercase();
                if !trimmed.is_empty()
                    && (lower.contains("\\temp\\") || lower.contains("\\winget\\"))
                    && !Path::new(trimmed).exists()
                {
                    missing_source_detected = true;
                    missing_path = Some(trimmed.to_string());
                    reason = Some(
                        "Original MSI installer folder in %TEMP% (e.g. WinGet) was deleted. Standard MsiExec may ask for the missing .msi package."
                            .to_string(),
                    );
                }
            }
        }

        // 2. Check SourceList\LastUsedSource in HKLM\SOFTWARE\Classes\Installer\Products and HKCU
        if !missing_source_detected {
            let source_list_candidates = [
                (
                    HKEY_LOCAL_MACHINE,
                    format!(r"SOFTWARE\Classes\Installer\Products\{packed}\SourceList"),
                ),
                (
                    HKEY_CURRENT_USER,
                    format!(r"SOFTWARE\Microsoft\Installer\Products\{packed}\SourceList"),
                ),
            ];
            for (hive, subkey) in source_list_candidates {
                if let Some(key) = open_subkey(hive, &subkey, KEY_QUERY_VALUE.0)
                    && let Some(raw_last) = query_reg_string(key.0, "LastUsedSource")
                    && let Some(cleaned) = clean_msi_source_path(&raw_last)
                {
                    let lower = cleaned.to_ascii_lowercase();
                    if (lower.contains("\\temp\\") || lower.contains("\\winget\\"))
                        && !Path::new(&cleaned).exists()
                    {
                        missing_source_detected = true;
                        missing_path = Some(cleaned);
                        reason = Some(
                            "MSI LastUsedSource points to a deleted temporary folder. Standard MsiExec may fail with error 1612."
                                .to_string(),
                        );
                        break;
                    }
                }
            }
        }
    }

    MsiHealthStatus {
        is_msi: true,
        product_guid: Some(guid),
        rewrite_i_to_x,
        missing_source_detected,
        missing_path,
        reason,
    }
}

/// Runs the application's native vendor uninstaller via `ShellExecuteExW` (`SEE_MASK_NOCLOSEPROCESS`,
/// verb `"open"`) so Windows handles complex quoting cleanly and displays the UAC prompt natively
/// whenever the vendor uninstaller requires elevation.
pub fn run_native_uninstaller(app: &InstalledApp) -> Result<UninstallRunResult, String> {
    if app.hive == RegistryHive::Appx {
        let pkg_full = app
            .package_full_name
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| format!("{} is missing its Appx PackageFullName.", app.display_name))?;
        if is_blocked_appx_package(pkg_full) {
            return Err(format!(
                "Blocked by Layer 1 safety: {pkg_full} is a protected Windows system package."
            ));
        }

        let escaped = pkg_full.replace('\'', "''");
        let cmd_str = format!("Remove-AppxPackage -Package '{escaped}' -ErrorAction Stop");
        info!(app = %app.display_name, package = %pkg_full, "removing Microsoft Store Appx package");

        let output = Command::new("powershell.exe")
            .creation_flags(CREATE_NO_WINDOW)
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-ExecutionPolicy",
                "Bypass",
                "-Command",
                &cmd_str,
            ])
            .output()
            .map_err(|err| format!("Failed to invoke Remove-AppxPackage: {err}"))?;

        let exit_code = output.status.code();
        let succeeded = output.status.success();
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let message = if succeeded {
            format!(
                "Microsoft Store package {} removed. Choose a scan mode and click Scan for leftovers.",
                app.display_name
            )
        } else if stderr.is_empty() {
            format!("Remove-AppxPackage exited with code {:?}.", exit_code)
        } else {
            stderr
        };

        return Ok(UninstallRunResult {
            app_id: app.id.clone(),
            launched_command: cmd_str,
            exit_code,
            succeeded,
            message,
            broken_msi_detected: false,
            msi_auto_fixed_flag: false,
        });
    }

    let raw_cmd = app
        .uninstall_string
        .as_deref()
        .or(app.quiet_uninstall_string.as_deref())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| format!("{} does not register an UninstallString.", app.display_name))?;

    let (parsed_exe, parsed_args) = parse_uninstall_command(raw_cmd)
        .ok_or_else(|| format!("Could not parse UninstallString: {raw_cmd}"))?;
    let (exe, args, msi_auto_fixed_flag) =
        normalize_msi_uninstall_command(&parsed_exe, &parsed_args);
    let is_msi = msi_auto_fixed_flag
        || extract_msi_product_guid(&app.registry_key_path, Some(raw_cmd)).is_some();

    let launched_command = if args.is_empty() {
        exe.clone()
    } else {
        format!("{exe} {args}")
    };

    info!(
        app = %app.display_name,
        exe = %exe,
        args = %args,
        msi_auto_fixed_flag,
        "launching native uninstaller via ShellExecuteExW"
    );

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
    let broken_msi_detected = is_broken_msi_exit_code(is_msi, exit_code);
    let message = if succeeded {
        if msi_auto_fixed_flag {
            "Vendor MSI uninstaller completed (Kestrel auto-corrected /I to /X). Ready to scan for leftovers."
                .to_string()
        } else {
            "Vendor uninstaller completed. Ready to scan for leftover files and registry entries."
                .to_string()
        }
    } else if broken_msi_detected {
        format!(
            "Broken MSI uninstaller detected (exit code {} — missing cached .msi source). Kestrel can force-clean its files, Uninstall entry, and MSI registration safely.",
            exit_code.map_or_else(|| "unknown".to_string(), |c| c.to_string())
        )
    } else {
        format!(
            "Vendor uninstaller exited with code {}. You can still review leftover items safely.",
            exit_code.map_or_else(|| "unknown".to_string(), |c| c.to_string())
        )
    };

    Ok(UninstallRunResult {
        app_id: app.id.clone(),
        launched_command,
        exit_code,
        succeeded,
        message,
        broken_msi_detected,
        msi_auto_fixed_flag,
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

fn path_modified_ms(path: &Path) -> Option<u64> {
    fs::metadata(path)
        .ok()?
        .modified()
        .ok()?
        .duration_since(UNIX_EPOCH)
        .ok()
        .and_then(|d| u64::try_from(d.as_millis()).ok())
}

fn registry_key_exists(key_path: &str) -> bool {
    let norm = normalize_registry_key(key_path);
    let Some((root, subpath)) = norm
        .strip_prefix("HKCU\\")
        .map(|rest| (HKEY_CURRENT_USER, rest))
        .or_else(|| {
            norm.strip_prefix("HKLM\\")
                .map(|rest| (HKEY_LOCAL_MACHINE, rest))
        })
    else {
        return false;
    };
    open_subkey(root, subpath, KEY_QUERY_VALUE.0).is_some()
}

/// Scans Windows user/program directories, Start Menu/Desktop shortcuts, and Registry keys/values
/// at the requested depth (`Safe`, `Moderate`, or `Advanced`), filtering every candidate through Layer 1 safety.
pub fn scan_leftovers(app: &InstalledApp, mode: ScanMode) -> Result<LeftoverScanResult, String> {
    let mut items = Vec::new();
    let mut seen_paths = HashSet::new();
    let mut seen_reg = HashSet::new();
    let mut skipped_blocked_count = 0usize;

    let install_prefix = app
        .install_location
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(normalize_windows_path);

    // 1b. Microsoft Store package state folder (`%LocalAppData%\Packages\<PackageFamilyName>`)
    if app.hive == RegistryHive::Appx
        && let Some(family) = app
            .package_family_name
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        && let Some(local_appdata) = env::var_os("LOCALAPPDATA").map(PathBuf::from)
    {
        let pkg_state = local_appdata.join("Packages").join(family);
        if pkg_state.exists() {
            let pkg_str = pkg_state.display().to_string();
            if is_blocked_fs_path(&pkg_str) {
                skipped_blocked_count += 1;
            } else if seen_paths.insert(normalize_windows_path(&pkg_str)) {
                items.push(LeftoverItem {
                    id: Uuid::new_v4().to_string(),
                    kind: LeftoverKind::Directory,
                    path: pkg_str,
                    confidence: LeftoverConfidence::High,
                    reason: "Microsoft Store package state folder (%LocalAppData%\\Packages)"
                        .to_string(),
                    size_bytes: bounded_dir_size(&pkg_state),
                    value_name: None,
                    modified_at_ms: path_modified_ms(&pkg_state),
                });
            }
        }
    }

    // 1. Exact InstallLocation directory (High confidence)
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
                        value_name: None,
                        modified_at_ms: path_modified_ms(&loc_path),
                    });
                }
            }
        }
    }

    // 2. Lingering Uninstall registry key if the vendor uninstaller failed to clean it (High)
    if !app.registry_key_path.trim().is_empty()
        && !is_blocked_registry_key(&app.registry_key_path)
        && registry_key_exists(&app.registry_key_path)
    {
        let norm_key = normalize_registry_key(&app.registry_key_path);
        if seen_reg.insert(norm_key) {
            items.push(LeftoverItem {
                id: Uuid::new_v4().to_string(),
                kind: LeftoverKind::RegistryKey,
                path: app.registry_key_path.clone(),
                confidence: LeftoverConfidence::High,
                reason: "Lingering Windows Uninstall entry".to_string(),
                size_bytes: 0,
                value_name: None,
                modified_at_ms: None,
            });
        }
    }

    // 2b. Broken MSI Product registration keys (`Installer\Products\<32-HEX-PACKED-GUID>`)
    if let Some(guid) =
        extract_msi_product_guid(&app.registry_key_path, app.uninstall_string.as_deref())
        && let Some(packed) = pack_msi_product_guid(&guid)
    {
        let msi_product_keys = [
            format!(r"HKLM\SOFTWARE\Classes\Installer\Products\{packed}"),
            format!(r"HKCU\SOFTWARE\Microsoft\Installer\Products\{packed}"),
        ];
        for key_path in msi_product_keys {
            if !is_blocked_registry_key(&key_path) && registry_key_exists(&key_path) {
                let norm_key = normalize_registry_key(&key_path);
                if seen_reg.insert(norm_key) {
                    items.push(LeftoverItem {
                        id: Uuid::new_v4().to_string(),
                        kind: LeftoverKind::RegistryKey,
                        path: key_path,
                        confidence: LeftoverConfidence::High,
                        reason: format!(
                            "Windows Installer (MSI) product registration key for {guid}"
                        ),
                        size_bytes: 0,
                        value_name: None,
                        modified_at_ms: None,
                    });
                }
            }
        }
    }

    let tokens = extract_search_tokens_with_location(
        &app.display_name,
        app.publisher.as_deref(),
        app.install_location.as_deref(),
    );

    if !tokens.is_empty() {
        // 3. Filesystem roots scaled by ScanMode
        let mut roots: Vec<(&str, PathBuf)> = Vec::new();
        if let Some(v) = env::var_os("APPDATA") {
            roots.push(("%AppData%", PathBuf::from(v)));
        }
        if let Some(v) = env::var_os("LOCALAPPDATA") {
            let local = PathBuf::from(v);
            roots.push(("%LocalAppData%", local.clone()));
            if mode == ScanMode::Advanced
                && let Some(parent) = local.parent()
            {
                let locallow = parent.join("LocalLow");
                if locallow.is_dir() {
                    roots.push(("%LocalAppData%Low", locallow));
                }
            }
        }
        if let Some(profile) = env::var_os("USERPROFILE").map(PathBuf::from) {
            let dot_config = profile.join(".config");
            if dot_config.is_dir() {
                roots.push(("%UserProfile%\\.config", dot_config));
            }
            if let Ok(entries) = fs::read_dir(&profile) {
                for entry in entries.flatten() {
                    let name = entry.file_name().to_string_lossy().to_string();
                    let Some(dot_trimmed) = name.strip_prefix('.') else {
                        continue;
                    };
                    let Some(match_reason) = matches_candidate_name(dot_trimmed, &tokens) else {
                        continue;
                    };
                    let full_path = entry.path();
                    let full_str = full_path.display().to_string();
                    if is_blocked_fs_path(&full_str) {
                        skipped_blocked_count += 1;
                        continue;
                    }
                    if !seen_paths.insert(normalize_windows_path(&full_str)) {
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
                        confidence: LeftoverConfidence::High,
                        reason: format!("{match_reason} in %UserProfile%"),
                        size_bytes: bounded_dir_size(&full_path),
                        value_name: None,
                        modified_at_ms: path_modified_ms(&full_path),
                    });
                }
            }
        }

        if mode != ScanMode::Safe {
            if let Some(v) = env::var_os("PROGRAMDATA") {
                roots.push(("%ProgramData%", PathBuf::from(v)));
            }
            if let Some(v) = env::var_os("ProgramFiles") {
                roots.push(("Program Files", PathBuf::from(v)));
            }
            if let Some(v) = env::var_os("ProgramFiles(x86)") {
                roots.push(("Program Files (x86)", PathBuf::from(v)));
            }
        }
        if mode == ScanMode::Advanced
            && let Some(v) = env::var_os("TEMP")
        {
            roots.push(("%TEMP%", PathBuf::from(v)));
        }

        for (root_label, root_dir) in &roots {
            let Ok(entries) = fs::read_dir(root_dir) else {
                continue;
            };
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().to_string();
                let Some(match_reason) = matches_candidate_name(&name, &tokens) else {
                    continue;
                };
                if mode == ScanMode::Safe && match_reason.starts_with("Publisher") {
                    continue;
                }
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
                let confidence = if match_reason.starts_with("Exact") {
                    LeftoverConfidence::High
                } else {
                    LeftoverConfidence::Medium
                };
                items.push(LeftoverItem {
                    id: Uuid::new_v4().to_string(),
                    kind,
                    path: full_str,
                    confidence,
                    reason: format!("{match_reason} in {root_label}"),
                    size_bytes: bounded_dir_size(&full_path),
                    value_name: None,
                    modified_at_ms: path_modified_ms(&full_path),
                });
            }
        }

        // 4. Orphaned Start Menu, Desktop, Public Desktop, and Taskbar shortcuts (recursive + `.lnk` target resolution)
        let shortcut_roots = collect_shortcut_roots();
        for (label, dir, max_depth) in shortcut_roots {
            let mut stack = vec![(dir, 0usize)];
            let mut visited = 0usize;
            while let Some((current_dir, depth)) = stack.pop() {
                let Ok(entries) = fs::read_dir(&current_dir) else {
                    continue;
                };
                for entry in entries.flatten() {
                    visited += 1;
                    if visited > 1_500 {
                        break;
                    }
                    let full_path = entry.path();
                    let full_str = full_path.display().to_string();
                    let fname = entry.file_name().to_string_lossy().to_string();
                    let is_dir = full_path.is_dir();

                    if is_dir {
                        if mode != ScanMode::Safe
                            && let Some(match_reason) = matches_candidate_name(&fname, &tokens)
                            && !match_reason.starts_with("Publisher")
                        {
                            if is_blocked_fs_path(&full_str) {
                                skipped_blocked_count += 1;
                            } else if seen_paths.insert(normalize_windows_path(&full_str)) {
                                items.push(LeftoverItem {
                                    id: Uuid::new_v4().to_string(),
                                    kind: LeftoverKind::Directory,
                                    path: full_str,
                                    confidence: LeftoverConfidence::Medium,
                                    reason: format!(
                                        "Orphaned shortcut folder ({match_reason}) in {label}"
                                    ),
                                    size_bytes: bounded_dir_size(&full_path),
                                    value_name: None,
                                    modified_at_ms: path_modified_ms(&full_path),
                                });
                            }
                            continue;
                        }
                        if depth < max_depth {
                            stack.push((full_path, depth + 1));
                        }
                        continue;
                    }

                    let is_lnk = fname
                        .rsplit_once('.')
                        .is_some_and(|(_, ext)| ext.eq_ignore_ascii_case("lnk"));
                    if !is_lnk {
                        continue;
                    }

                    // 4a. Exact `.lnk` target inside removed `InstallLocation` -> High confidence!
                    let target_matches_install = install_prefix.as_deref().is_some_and(|prefix| {
                        matches!(
                            parse_lnk_file(&full_path),
                            Some(LnkTarget::LocalPath(ref target))
                                if normalize_windows_path(target).starts_with(prefix)
                        )
                    });

                    let match_info: Option<(LeftoverConfidence, String)> = if target_matches_install
                    {
                        Some((
                            LeftoverConfidence::High,
                            format!("Orphaned shortcut targeting removed install folder ({label})"),
                        ))
                    } else if mode != ScanMode::Safe {
                        let stem = fname
                            .strip_suffix(".lnk")
                            .or_else(|| fname.strip_suffix(".LNK"))
                            .unwrap_or(&fname);
                        matches_candidate_name(stem, &tokens)
                            .filter(|reason| !reason.starts_with("Publisher"))
                            .map(|reason| {
                                (
                                    LeftoverConfidence::Medium,
                                    format!("Orphaned shortcut ({reason}) in {label}"),
                                )
                            })
                    } else {
                        None
                    };

                    let Some((confidence, reason)) = match_info else {
                        continue;
                    };
                    if is_blocked_fs_path(&full_str) {
                        skipped_blocked_count += 1;
                        continue;
                    }
                    if !seen_paths.insert(normalize_windows_path(&full_str)) {
                        continue;
                    }
                    items.push(LeftoverItem {
                        id: Uuid::new_v4().to_string(),
                        kind: LeftoverKind::File,
                        path: full_str,
                        confidence,
                        reason,
                        size_bytes: fs::metadata(&full_path).map(|m| m.len()).unwrap_or(0),
                        value_name: None,
                        modified_at_ms: path_modified_ms(&full_path),
                    });
                }
            }
        }

        // 5. Registry Key branches
        let mut reg_roots: Vec<(HKEY, &str, &str, bool)> = vec![
            (HKEY_CURRENT_USER, "Software", "HKCU\\Software", false),
            (HKEY_LOCAL_MACHINE, "SOFTWARE", "HKLM\\SOFTWARE", false),
            (
                HKEY_LOCAL_MACHINE,
                "SOFTWARE\\WOW6432Node",
                "HKLM\\SOFTWARE\\WOW6432Node",
                false,
            ),
        ];
        if mode != ScanMode::Safe {
            reg_roots.push((
                HKEY_CURRENT_USER,
                "Software\\Classes",
                "HKCU\\Software\\Classes",
                true,
            ));
            reg_roots.push((
                HKEY_LOCAL_MACHINE,
                r"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths",
                r"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths",
                true,
            ));
        }

        for &(root, subpath, display_prefix, app_tokens_only) in &reg_roots {
            let Some(handle) = open_subkey(root, subpath, (KEY_READ | KEY_ENUMERATE_SUB_KEYS).0)
            else {
                continue;
            };
            for subkey_name in enum_subkey_names(handle.0) {
                let candidate_stem = subkey_name
                    .strip_suffix(".exe")
                    .or_else(|| subkey_name.strip_suffix(".EXE"))
                    .unwrap_or(&subkey_name);
                let Some(match_reason) = matches_candidate_name(candidate_stem, &tokens) else {
                    continue;
                };
                if (app_tokens_only || mode == ScanMode::Safe)
                    && match_reason.starts_with("Publisher")
                {
                    continue;
                }
                let full_key = format!("{display_prefix}\\{subkey_name}");
                if is_blocked_registry_key(&full_key) {
                    skipped_blocked_count += 1;
                    continue;
                }
                let norm_key = normalize_registry_key(&full_key);
                if !seen_reg.insert(norm_key) {
                    continue;
                }
                let confidence = if match_reason.starts_with("Exact") {
                    LeftoverConfidence::High
                } else {
                    LeftoverConfidence::Medium
                };
                items.push(LeftoverItem {
                    id: Uuid::new_v4().to_string(),
                    kind: LeftoverKind::RegistryKey,
                    path: full_key,
                    confidence,
                    reason: format!("{match_reason} in Windows Registry"),
                    size_bytes: 0,
                    value_name: None,
                    modified_at_ms: None,
                });
            }
        }

        // 6. Individual Registry Values inside safe container keys (MuiCache, Run, Compatibility Store)
        if mode != ScanMode::Safe {
            let mut value_containers: Vec<(HKEY, &str, &str)> = vec![
                (
                    HKEY_CURRENT_USER,
                    r"Software\Classes\Local Settings\Software\Microsoft\Windows\Shell\MuiCache",
                    r"HKCU\Software\Classes\Local Settings\Software\Microsoft\Windows\Shell\MuiCache",
                ),
                (
                    HKEY_CURRENT_USER,
                    r"Software\Microsoft\Windows\CurrentVersion\Run",
                    r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run",
                ),
                (
                    HKEY_LOCAL_MACHINE,
                    r"SOFTWARE\Microsoft\Windows\CurrentVersion\Run",
                    r"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Run",
                ),
                (
                    HKEY_LOCAL_MACHINE,
                    r"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Run",
                    r"HKLM\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Run",
                ),
            ];
            if mode == ScanMode::Advanced {
                value_containers.push((
                    HKEY_CURRENT_USER,
                    r"Software\Microsoft\Windows NT\CurrentVersion\AppCompatFlags\Compatibility Assistant\Store",
                    r"HKCU\Software\Microsoft\Windows NT\CurrentVersion\AppCompatFlags\Compatibility Assistant\Store",
                ));
            }

            for (root, subpath, display_key) in value_containers {
                let Some(handle) = open_subkey(root, subpath, KEY_QUERY_VALUE.0) else {
                    continue;
                };
                for (val_name, val_data) in enum_value_names_and_strings(handle.0) {
                    if is_blocked_registry_value(display_key, &val_name) {
                        continue;
                    }
                    let val_name_norm = normalize_windows_path(&val_name);
                    let val_data_norm = val_data.as_deref().map(normalize_windows_path);

                    let matched_install_path = install_prefix.as_deref().is_some_and(|prefix| {
                        val_name_norm.contains(prefix)
                            || val_data_norm.as_deref().is_some_and(|d| d.contains(prefix))
                    });
                    let matched_token = !matched_install_path
                        && matches_candidate_name(&val_name, &tokens)
                            .is_some_and(|reason| !reason.starts_with("Publisher"));

                    if !matched_install_path && !matched_token {
                        continue;
                    }

                    let dedup_id =
                        format!("{}::{}", normalize_registry_key(display_key), val_name_norm);
                    if !seen_reg.insert(dedup_id) {
                        continue;
                    }

                    items.push(LeftoverItem {
                        id: Uuid::new_v4().to_string(),
                        kind: LeftoverKind::RegistryValue,
                        path: display_key.to_string(),
                        confidence: if matched_install_path {
                            LeftoverConfidence::High
                        } else {
                            LeftoverConfidence::Medium
                        },
                        reason: if matched_install_path {
                            "Registry value pointing to previous install path".to_string()
                        } else {
                            "Matching leftover Registry value".to_string()
                        },
                        size_bytes: 0,
                        value_name: Some(val_name),
                        modified_at_ms: None,
                    });
                }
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
        skipped_blocked_count,
        total_reclaimable_bytes,
        registry_key_count,
        registry_value_count,
        folder_count,
        file_count,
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

fn delete_registry_value(key_path: &str, value_name: &str) -> Result<(), String> {
    let norm = normalize_registry_key(key_path);
    let (root, subpath) = if let Some(rest) = norm.strip_prefix("HKCU\\") {
        (HKEY_CURRENT_USER, rest)
    } else if let Some(rest) = norm.strip_prefix("HKLM\\") {
        (HKEY_LOCAL_MACHINE, rest)
    } else {
        return Err(format!(
            "refusing to delete value in unsupported registry hive: {key_path}"
        ));
    };

    let key_handle = match open_subkey_status(root, subpath, KEY_WRITE.0) {
        Ok(handle) => handle,
        Err(status) if status == ERROR_ACCESS_DENIED => {
            return Err(format!(
                "UAC / Administrator privileges required (Access Denied) to modify {key_path}."
            ));
        }
        Err(status) => {
            return Err(format!(
                "could not open key {subpath} for write: Win32 error {}",
                status.0
            ));
        }
    };

    let wide_val = to_wide_null(value_name);
    // SAFETY: `key_handle.0` is an open HKEY with KEY_WRITE access and `wide_val` is NUL-terminated.
    let status = unsafe { RegDeleteValueW(key_handle.0, PCWSTR(wide_val.as_ptr())) };
    if status == ERROR_SUCCESS {
        Ok(())
    } else if status == ERROR_ACCESS_DENIED {
        Err(format!(
            "UAC / Administrator privileges required (Access Denied) to delete value {value_name}."
        ))
    } else {
        Err(format!(
            "RegDeleteValueW failed for {value_name} in {key_path}: code {}",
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

pub fn create_restore_point_direct(app_name: &str) -> RestorePointResult {
    let (created, note) = try_create_system_restore_point(app_name);
    RestorePointResult { created, note }
}

/// Creates a Windows System Restore Point before running the vendor uninstaller,
/// automatically requesting UAC elevation via `ShellExecuteExW` (`"runas"`) if needed.
pub fn create_restore_point(app_name: &str) -> Result<RestorePointResult, String> {
    if is_process_elevated() {
        return Ok(create_restore_point_direct(app_name));
    }

    let exe_path = env::current_exe()
        .map_err(|err| format!("Could not resolve kestrel.exe for UAC elevation: {err}"))?;
    let job_dir = dirs::data_local_dir()
        .or_else(dirs::home_dir)
        .unwrap_or_else(env::temp_dir)
        .join("kestrel")
        .join("uac-jobs")
        .join(Uuid::new_v4().simple().to_string());
    fs::create_dir_all(&job_dir)
        .map_err(|err| format!("Failed to prepare UAC restore-point workspace: {err}"))?;
    let out_path = job_dir.join("restore_point.json");

    let safe_arg: String = app_name
        .chars()
        .filter(|ch| ch.is_ascii_alphanumeric() || *ch == ' ' || *ch == '-' || *ch == '_')
        .take(48)
        .collect();
    let safe_arg = if safe_arg.trim().is_empty() {
        "Application".to_string()
    } else {
        safe_arg.trim().to_string()
    };

    let exe_wide = to_wide_null(&exe_path.display().to_string());
    let params = format!(
        "{ELEVATED_RESTORE_POINT_FLAG} \"{safe_arg}\" \"{}\"",
        out_path.display()
    );
    let params_wide = to_wide_null(&params);

    let mut exec_info = SHELLEXECUTEINFOW {
        cbSize: u32::try_from(size_of::<SHELLEXECUTEINFOW>()).unwrap_or(0),
        fMask: SEE_MASK_NOCLOSEPROCESS,
        lpVerb: w!("runas"),
        lpFile: PCWSTR(exe_wide.as_ptr()),
        lpParameters: PCWSTR(params_wide.as_ptr()),
        nShow: SW_HIDE.0,
        ..Default::default()
    };

    // SAFETY: `exec_info` pointers remain alive for the entire `ShellExecuteExW` call.
    let launch_res = unsafe { ShellExecuteExW(&mut exec_info) };
    if let Err(err) = launch_res {
        let win_err = unsafe { GetLastError() };
        let _ = fs::remove_dir_all(&job_dir);
        if win_err == ERROR_CANCELLED {
            return Ok(RestorePointResult {
                created: false,
                note: "UAC prompt cancelled; skipped System Restore Point creation.".to_string(),
            });
        }
        return Err(format!(
            "Failed to launch elevated restore-point helper: {err}"
        ));
    }

    if !exec_info.hProcess.is_invalid() {
        // SAFETY: `hProcess` was returned by `ShellExecuteExW` with `SEE_MASK_NOCLOSEPROCESS`.
        unsafe {
            let _ = WaitForSingleObject(exec_info.hProcess, INFINITE);
            let _ = CloseHandle(exec_info.hProcess);
        }
    }

    let raw_output = fs::read_to_string(&out_path);
    let _ = fs::remove_dir_all(&job_dir);

    let raw = raw_output.map_err(|err| {
        format!("Elevated restore-point helper exited without returning a result ({err}).")
    })?;
    serde_json::from_str::<RestorePointResult>(&raw)
        .map_err(|err| format!("Invalid restore-point result JSON: {err}"))
}

fn is_process_elevated() -> bool {
    // SAFETY: `IsUserAnAdmin` queries the current process token without modifying state.
    unsafe { IsUserAnAdmin().as_bool() }
}

/// Launches a short-lived elevated instance of `kestrel.exe --elevated-cleanup <req> <out>`
/// via `ShellExecuteExW` (`"runas"`), triggering Windows' native UAC prompt on demand while
/// keeping Kestrel's main process non-elevated (preserving Autostart & Chrome drag-and-drop).
fn run_cleanup_via_uac(request: &CleanupRequest) -> Result<CleanupReport, String> {
    let exe_path = env::current_exe()
        .map_err(|err| format!("Could not resolve kestrel.exe for UAC elevation: {err}"))?;

    let job_dir = dirs::data_local_dir()
        .or_else(dirs::home_dir)
        .unwrap_or_else(env::temp_dir)
        .join("kestrel")
        .join("uac-jobs")
        .join(Uuid::new_v4().simple().to_string());
    fs::create_dir_all(&job_dir)
        .map_err(|err| format!("Failed to prepare UAC cleanup workspace: {err}"))?;

    let req_path = job_dir.join("request.json");
    let out_path = job_dir.join("output.json");

    let req_json = serde_json::to_string_pretty(request)
        .map_err(|err| format!("Failed to serialize cleanup request: {err}"))?;
    fs::write(&req_path, req_json)
        .map_err(|err| format!("Failed to write UAC cleanup request: {err}"))?;

    let exe_wide = to_wide_null(&exe_path.display().to_string());
    let params = format!(
        "{ELEVATED_CLEANUP_FLAG} \"{}\" \"{}\"",
        req_path.display(),
        out_path.display()
    );
    let params_wide = to_wide_null(&params);

    let mut exec_info = SHELLEXECUTEINFOW {
        cbSize: u32::try_from(std::mem::size_of::<SHELLEXECUTEINFOW>()).unwrap_or(0),
        fMask: SEE_MASK_NOCLOSEPROCESS,
        lpVerb: w!("runas"),
        lpFile: PCWSTR(exe_wide.as_ptr()),
        lpParameters: PCWSTR(params_wide.as_ptr()),
        nShow: SW_HIDE.0,
        ..Default::default()
    };

    // SAFETY: `exec_info` holds valid NUL-terminated UTF-16 pointers alive across the call.
    let launch_res = unsafe { ShellExecuteExW(&mut exec_info) };
    if let Err(err) = launch_res {
        let win_err = unsafe { GetLastError() };
        let _ = fs::remove_dir_all(&job_dir);
        if win_err == ERROR_CANCELLED {
            return Err(
                "Administrator permission (UAC) was cancelled. No files or registry keys were removed."
                    .to_string(),
            );
        }
        return Err(format!("Failed to launch elevated cleanup helper: {err}"));
    }

    if !exec_info.hProcess.is_invalid() {
        // SAFETY: `hProcess` was returned by `ShellExecuteExW` with `SEE_MASK_NOCLOSEPROCESS`.
        unsafe {
            let _ = WaitForSingleObject(exec_info.hProcess, INFINITE);
            let _ = CloseHandle(exec_info.hProcess);
        }
    }

    let raw_output = fs::read_to_string(&out_path);
    let _ = fs::remove_dir_all(&job_dir);

    let raw = raw_output.map_err(|err| {
        format!("Elevated cleanup helper exited without returning a report ({err}).")
    })?;
    let parsed: ElevatedCleanupOutput = serde_json::from_str(&raw)
        .map_err(|err| format!("Invalid report from elevated cleanup helper: {err}"))?;

    if let Some(report) = parsed.report {
        Ok(report)
    } else {
        Err(parsed
            .error
            .unwrap_or_else(|| "Elevated cleanup failed with an unknown error.".to_string()))
    }
}

/// Executes 3-layer safe cleanup strictly on the user's confirmed selection.
/// Automatically triggers Windows' native UAC prompt (`runas`) when any selected leftover
/// touches `Program Files`, `ProgramData`, `HKLM`, or System Restore Point creation.
pub fn execute_cleanup(request: CleanupRequest) -> Result<CleanupReport, String> {
    if !request.selected_items.is_empty()
        && request_requires_elevation(&request)
        && !is_process_elevated()
    {
        info!(
            app_name = %request.app_name,
            selected_count = request.selected_items.len(),
            "requesting on-demand Windows UAC elevation for deep cleanup"
        );
        return run_cleanup_via_uac(&request);
    }
    execute_cleanup_direct(request)
}

/// Runs the 3-layer safe cleanup directly inside the current process (called either when no
/// elevation is needed or inside the short-lived elevated UAC worker):
/// Layer 1: Hardcoded Blocklist validation on every path/key.
/// Layer 2: Automatic `.reg` backup export + optional System Restore Point.
/// Layer 3: Soft-delete files/folders to the Windows Recycle Bin (`trash::delete`).
pub fn execute_cleanup_direct(request: CleanupRequest) -> Result<CleanupReport, String> {
    let elevated = is_process_elevated();
    info!(
        app_id = %request.app_id,
        app_name = %request.app_name,
        selected_count = request.selected_items.len(),
        elevated,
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
    let mut backed_up_reg_keys: HashSet<String> = HashSet::new();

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
                        let message = if !elevated && is_likely_uac_fs_error(&item.path, &err_str) {
                            format!(
                                "UAC / Administrator privileges required (Access Denied) to remove {}.",
                                item.path
                            )
                        } else if elevated && is_likely_uac_fs_error(&item.path, &err_str) {
                            format!(
                                "File or shell extension DLL is locked by Windows Explorer or another running process ({err_str}). Restart Windows and retry."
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
            LeftoverKind::RegistryValue => {
                let value_name = item.value_name.as_deref().unwrap_or_default();
                let display_id = format!("{} -> {}", item.path, value_name);
                if is_blocked_registry_value(&item.path, value_name) {
                    warn!(target = %display_id, "blocked deletion of protected registry value");
                    blocked_items.push(display_id);
                    continue;
                }

                let norm_container = normalize_registry_key(&item.path);
                if backed_up_reg_keys.insert(norm_container) {
                    match export_registry_backup(&item.path, &backup_dir, reg_export_idx) {
                        Ok(backup_path) => {
                            reg_export_idx += 1;
                            backup_reg_files.push(backup_path.display().to_string());
                        }
                        Err(err) => {
                            failed_items.push(CleanupFailure {
                                path: display_id,
                                error: format!("Backup failed; value preserved ({err})"),
                            });
                            continue;
                        }
                    }
                }

                match delete_registry_value(&item.path, value_name) {
                    Ok(()) => {
                        info!(target = %display_id, "removed backed-up leftover registry value");
                        deleted_registry_keys.push(display_id);
                    }
                    Err(err) => {
                        failed_items.push(CleanupFailure {
                            path: display_id,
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

fn collect_shortcut_roots() -> Vec<(&'static str, PathBuf, usize)> {
    let mut roots = Vec::new();
    if let Some(profile) = env::var_os("USERPROFILE").map(PathBuf::from) {
        roots.push(("Desktop", profile.join("Desktop"), 1));
    }
    if let Some(public_dir) = env::var_os("PUBLIC").map(PathBuf::from) {
        roots.push(("Public Desktop", public_dir.join("Desktop"), 1));
    }
    if let Some(appdata) = env::var_os("APPDATA").map(PathBuf::from) {
        roots.push((
            "Start Menu",
            appdata.join(r"Microsoft\Windows\Start Menu\Programs"),
            4,
        ));
        roots.push((
            "Taskbar",
            appdata.join(r"Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar"),
            1,
        ));
    }
    if let Some(progdata) = env::var_os("PROGRAMDATA").map(PathBuf::from) {
        roots.push((
            "All Users Start Menu",
            progdata.join(r"Microsoft\Windows\Start Menu\Programs"),
            4,
        ));
    }
    roots
}

/// Scans Desktop, Public Desktop, Start Menu, All Users Start Menu, and Taskbar pinned shortcuts
/// for `.lnk` files whose local target path no longer exists on mounted local drives.
/// Skips UNC network shares, unmounted removable drives, MSI advertised shortcuts, and protected
/// Windows system subfolders to avoid false positives.
pub fn scan_broken_shortcuts() -> Result<BrokenShortcutScanResult, String> {
    let mut items = Vec::new();
    let mut seen_paths = HashSet::new();
    let mut scanned_count = 0usize;
    let mut skipped_count = 0usize;

    for (label, root_dir, max_depth) in collect_shortcut_roots() {
        if !root_dir.is_dir() {
            continue;
        }
        let mut stack = vec![(root_dir, 0usize)];
        let mut visited = 0usize;
        while let Some((dir, depth)) = stack.pop() {
            let Ok(entries) = fs::read_dir(&dir) else {
                continue;
            };
            for entry in entries.flatten() {
                visited += 1;
                if visited > 2_000 {
                    break;
                }
                let path = entry.path();
                if path.is_dir() {
                    if depth < max_depth {
                        stack.push((path, depth + 1));
                    }
                    continue;
                }
                let fname = entry.file_name().to_string_lossy().to_string();
                let is_lnk = fname
                    .rsplit_once('.')
                    .is_some_and(|(_, ext)| ext.eq_ignore_ascii_case("lnk"));
                if !is_lnk {
                    continue;
                }

                scanned_count += 1;
                let shortcut_str = path.display().to_string();
                if is_blocked_fs_path(&shortcut_str) {
                    skipped_count += 1;
                    continue;
                }

                let Some(parsed) = parse_lnk_file(&path) else {
                    skipped_count += 1;
                    continue;
                };

                let LnkTarget::LocalPath(target_path) = parsed else {
                    // Network shares and MSI/UWP virtual shortcuts are intentionally skipped.
                    skipped_count += 1;
                    continue;
                };

                // Only evaluate mounted local drives (never flag unplugged USB / external drives).
                let Some(drive_root) = extract_local_drive_root(&target_path) else {
                    skipped_count += 1;
                    continue;
                };
                if !Path::new(&drive_root).exists() {
                    skipped_count += 1;
                    continue;
                }

                if Path::new(&target_path).exists() {
                    continue;
                }

                if !seen_paths.insert(normalize_windows_path(&shortcut_str)) {
                    continue;
                }

                items.push(BrokenShortcutItem {
                    id: Uuid::new_v4().to_string(),
                    name: fname,
                    shortcut_path: shortcut_str.clone(),
                    target_path,
                    location_label: label.to_string(),
                    size_bytes: fs::metadata(&path).map(|m| m.len()).unwrap_or(0),
                    modified_at_ms: path_modified_ms(&path),
                    requires_elevation: path_requires_elevation(&shortcut_str),
                });
            }
        }
    }

    items.sort_by(|a, b| {
        a.location_label.cmp(&b.location_label).then_with(|| {
            a.name
                .to_ascii_lowercase()
                .cmp(&b.name.to_ascii_lowercase())
        })
    });

    Ok(BrokenShortcutScanResult {
        items,
        scanned_count,
        skipped_count,
    })
}

/// Moves selected broken shortcuts to Recycle Bin via the 3-layer safe cleanup pipeline
/// (automatically prompting on-demand UAC for Public Desktop / All Users Start Menu items).
pub fn cleanup_broken_shortcuts(items: Vec<BrokenShortcutItem>) -> Result<CleanupReport, String> {
    let request = CleanupRequest {
        app_id: "broken-shortcuts".to_string(),
        app_name: "Broken Shortcuts".to_string(),
        selected_items: items
            .into_iter()
            .map(|it| LeftoverItem {
                id: it.id,
                kind: LeftoverKind::File,
                path: it.shortcut_path,
                confidence: LeftoverConfidence::High,
                reason: format!("Broken shortcut targeting missing {}", it.target_path),
                size_bytes: it.size_bytes,
                value_name: None,
                modified_at_ms: it.modified_at_ms,
            })
            .collect(),
        create_restore_point: false,
    };

    execute_cleanup(request)
}
