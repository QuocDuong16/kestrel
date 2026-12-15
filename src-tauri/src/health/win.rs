use std::collections::HashMap;
use std::net::{SocketAddr, TcpStream, ToSocketAddrs};
use std::os::windows::process::CommandExt;
use std::process::Command;
use std::time::{Duration, Instant};

use windows::Win32::Foundation::ERROR_SUCCESS;
use windows::Win32::System::Registry::{
    HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_QUERY_VALUE, KEY_READ, KEY_SET_VALUE,
    REG_BINARY, REG_DWORD, REG_EXPAND_SZ, REG_SZ, REG_VALUE_TYPE, RegCloseKey, RegCreateKeyW,
    RegEnumValueW, RegOpenKeyExW, RegQueryValueExW, RegSetValueExW,
};
use windows::Win32::System::SystemInformation::GetTickCount64;
use windows::Win32::UI::Shell::ShellExecuteW;
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
use windows_core::PCWSTR;

use crate::cleaner::get_system_drive_info;
use crate::telemetry::sample_system_glance;

use super::rules::{
    classify_startup_impact, encode_startup_approved_bytes, is_protected_startup_app,
    is_startup_approved_disabled,
};
use super::types::{
    HealthStatus, NetworkHealthSummary, PcHealthSummary, SecurityHealthSummary, StartupAppItem,
};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const RUN_SUBKEY: &str = r"SOFTWARE\Microsoft\Windows\CurrentVersion\Run";
const RUN_WOW64_SUBKEY: &str = r"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Run";
const STARTUP_APPROVED_SUBKEY: &str =
    r"SOFTWARE\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run";
const STARTUP_APPROVED_RUN32_SUBKEY: &str =
    r"SOFTWARE\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run32";

fn to_wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn reg_key_exists(root: HKEY, subkey: &str) -> bool {
    let wide = to_wide(subkey);
    let mut handle = HKEY::default();
    let ok = unsafe { RegOpenKeyExW(root, PCWSTR(wide.as_ptr()), Some(0), KEY_READ, &mut handle) }
        == ERROR_SUCCESS;
    if ok {
        let _ = unsafe { RegCloseKey(handle) };
    }
    ok
}

fn reg_read_string(root: HKEY, subkey: &str, value_name: &str) -> Option<String> {
    let wide_sub = to_wide(subkey);
    let wide_val = to_wide(value_name);
    let mut handle = HKEY::default();
    if unsafe {
        RegOpenKeyExW(
            root,
            PCWSTR(wide_sub.as_ptr()),
            Some(0),
            KEY_READ,
            &mut handle,
        )
    } != ERROR_SUCCESS
    {
        return None;
    }

    let mut reg_type = REG_VALUE_TYPE(0);
    let mut size: u32 = 0;
    let query_len = unsafe {
        RegQueryValueExW(
            handle,
            PCWSTR(wide_val.as_ptr()),
            None,
            Some(&mut reg_type),
            None,
            Some(&mut size),
        )
    };
    if query_len != ERROR_SUCCESS || size == 0 || (reg_type != REG_SZ && reg_type != REG_EXPAND_SZ)
    {
        let _ = unsafe { RegCloseKey(handle) };
        return None;
    }

    let mut buf = vec![0u8; size as usize];
    let query_data = unsafe {
        RegQueryValueExW(
            handle,
            PCWSTR(wide_val.as_ptr()),
            None,
            Some(&mut reg_type),
            Some(buf.as_mut_ptr()),
            Some(&mut size),
        )
    };
    let _ = unsafe { RegCloseKey(handle) };
    if query_data != ERROR_SUCCESS {
        return None;
    }

    let words: Vec<u16> = buf
        .as_chunks::<2>()
        .0
        .iter()
        .map(|&c| u16::from_le_bytes(c))
        .collect();
    let trimmed = words
        .iter()
        .position(|&w| w == 0)
        .map(|idx| &words[..idx])
        .unwrap_or(&words);
    Some(String::from_utf16_lossy(trimmed).trim().to_string())
}

fn reg_read_dword(root: HKEY, subkey: &str, value_name: &str) -> Option<u32> {
    let wide_sub = to_wide(subkey);
    let wide_val = to_wide(value_name);
    let mut handle = HKEY::default();
    if unsafe {
        RegOpenKeyExW(
            root,
            PCWSTR(wide_sub.as_ptr()),
            Some(0),
            KEY_READ,
            &mut handle,
        )
    } != ERROR_SUCCESS
    {
        return None;
    }

    let mut reg_type = REG_VALUE_TYPE(0);
    let mut raw: u32 = 0;
    let mut size = std::mem::size_of::<u32>() as u32;
    let status = unsafe {
        RegQueryValueExW(
            handle,
            PCWSTR(wide_val.as_ptr()),
            None,
            Some(&mut reg_type),
            Some((&mut raw as *mut u32).cast::<u8>()),
            Some(&mut size),
        )
    };
    let _ = unsafe { RegCloseKey(handle) };
    if status == ERROR_SUCCESS && reg_type == REG_DWORD {
        Some(raw)
    } else {
        None
    }
}

fn read_startup_approved_map_at(root: HKEY, subkey: &str) -> HashMap<String, bool> {
    let mut map = HashMap::new();
    let wide_sub = to_wide(subkey);
    let mut handle = HKEY::default();
    if unsafe {
        RegOpenKeyExW(
            root,
            PCWSTR(wide_sub.as_ptr()),
            Some(0),
            KEY_QUERY_VALUE,
            &mut handle,
        )
    } != ERROR_SUCCESS
    {
        return map;
    }

    let mut index: u32 = 0;
    loop {
        let mut name_buf = vec![0u16; 512];
        let mut name_len = name_buf.len() as u32;
        let mut reg_type: u32 = 0;
        let mut data_buf = vec![0u8; 64];
        let mut data_len = data_buf.len() as u32;
        let status = unsafe {
            RegEnumValueW(
                handle,
                index,
                Some(windows_core::PWSTR(name_buf.as_mut_ptr())),
                &mut name_len,
                None,
                Some(&mut reg_type),
                Some(data_buf.as_mut_ptr()),
                Some(&mut data_len),
            )
        };
        if status != ERROR_SUCCESS {
            break;
        }
        if REG_VALUE_TYPE(reg_type) == REG_BINARY && data_len > 0 {
            let name = String::from_utf16_lossy(&name_buf[..name_len as usize]);
            let disabled = is_startup_approved_disabled(&data_buf[..data_len as usize]);
            map.insert(name.to_ascii_lowercase(), !disabled);
        }
        index = index.saturating_add(1);
    }

    let _ = unsafe { RegCloseKey(handle) };
    map
}

fn read_run_entries(
    root: HKEY,
    run_subkey: &str,
    scope: &str,
    approved: &HashMap<String, bool>,
) -> Vec<StartupAppItem> {
    let mut items = Vec::new();
    let wide_sub = to_wide(run_subkey);
    let mut handle = HKEY::default();
    if unsafe {
        RegOpenKeyExW(
            root,
            PCWSTR(wide_sub.as_ptr()),
            Some(0),
            KEY_QUERY_VALUE,
            &mut handle,
        )
    } != ERROR_SUCCESS
    {
        return items;
    }

    let mut index: u32 = 0;
    loop {
        let mut name_buf = vec![0u16; 512];
        let mut name_len = name_buf.len() as u32;
        let mut reg_type: u32 = 0;
        let mut data_buf = vec![0u8; 2048];
        let mut data_len = data_buf.len() as u32;
        let status = unsafe {
            RegEnumValueW(
                handle,
                index,
                Some(windows_core::PWSTR(name_buf.as_mut_ptr())),
                &mut name_len,
                None,
                Some(&mut reg_type),
                Some(data_buf.as_mut_ptr()),
                Some(&mut data_len),
            )
        };
        if status != ERROR_SUCCESS {
            break;
        }
        let val_type = REG_VALUE_TYPE(reg_type);
        if (val_type == REG_SZ || val_type == REG_EXPAND_SZ) && data_len >= 2 {
            let value_name = String::from_utf16_lossy(&name_buf[..name_len as usize])
                .trim()
                .to_string();
            let words: Vec<u16> = data_buf[..data_len as usize]
                .as_chunks::<2>()
                .0
                .iter()
                .map(|&c| u16::from_le_bytes(c))
                .collect();
            let trimmed = words
                .iter()
                .position(|&w| w == 0)
                .map(|idx| &words[..idx])
                .unwrap_or(&words);
            let command = String::from_utf16_lossy(trimmed).trim().to_string();
            if !value_name.is_empty() && !command.is_empty() {
                let enabled = approved
                    .get(&value_name.to_ascii_lowercase())
                    .copied()
                    .unwrap_or(true);
                let protected = is_protected_startup_app(&value_name, &command);
                let impact = classify_startup_impact(&value_name, &command);
                items.push(StartupAppItem {
                    id: format!("{}:{value_name}", scope.to_ascii_lowercase()),
                    name: value_name.clone(),
                    command,
                    scope: scope.to_string(),
                    registry_value_name: value_name,
                    enabled,
                    protected,
                    impact,
                    toggleable: !protected,
                });
            }
        }
        index = index.saturating_add(1);
    }

    let _ = unsafe { RegCloseKey(handle) };
    items
}

pub fn read_pc_info() -> PcHealthSummary {
    let glance = sample_system_glance();
    let drive = get_system_drive_info().unwrap_or_else(|| crate::cleaner::DriveSpaceInfo {
        drive_label: "C:".to_string(),
        total_bytes: 0,
        free_bytes: 0,
        used_bytes: 0,
        used_percent: 0.0,
    });
    let uptime_seconds = unsafe { GetTickCount64() } / 1000;

    let product = reg_read_string(
        HKEY_LOCAL_MACHINE,
        r"SOFTWARE\Microsoft\Windows NT\CurrentVersion",
        "ProductName",
    )
    .unwrap_or_else(|| "Windows".to_string());
    let display_ver = reg_read_string(
        HKEY_LOCAL_MACHINE,
        r"SOFTWARE\Microsoft\Windows NT\CurrentVersion",
        "DisplayVersion",
    )
    .unwrap_or_default();
    let build = reg_read_string(
        HKEY_LOCAL_MACHINE,
        r"SOFTWARE\Microsoft\Windows NT\CurrentVersion",
        "CurrentBuild",
    )
    .and_then(|b| b.parse::<u32>().ok())
    .unwrap_or(0);
    let normalized_product = if build >= 22000 && product.contains("Windows 10") {
        product.replace("Windows 10", "Windows 11")
    } else {
        product
    };
    let os_name = if display_ver.is_empty() {
        normalized_product
    } else {
        format!("{normalized_product} ({display_ver})")
    };

    let pending_reboot = reg_key_exists(
        HKEY_LOCAL_MACHINE,
        r"SOFTWARE\Microsoft\Windows\CurrentVersion\Component Based Servicing\RebootPending",
    ) || reg_key_exists(
        HKEY_LOCAL_MACHINE,
        r"SOFTWARE\Microsoft\Windows\CurrentVersion\WindowsUpdate\Auto Update\RebootRequired",
    );

    let recommend_ram_boost = glance.memory_percent >= 75.0;
    let gib = 1024_u64 * 1024 * 1024;
    let low_disk =
        drive.total_bytes > 0 && (drive.free_bytes < 15 * gib || drive.used_percent >= 90.0);
    let status = if glance.memory_percent >= 85.0 || low_disk {
        HealthStatus::Warning
    } else if recommend_ram_boost || pending_reboot || drive.used_percent >= 82.0 {
        HealthStatus::Attention
    } else {
        HealthStatus::Normal
    };

    PcHealthSummary {
        os_name,
        uptime_seconds,
        memory_percent: glance.memory_percent,
        memory_used_bytes: glance.memory_used_bytes,
        memory_total_bytes: glance.memory_total_bytes,
        drive_letter: drive.drive_label,
        drive_used_percent: f64::from(drive.used_percent),
        drive_free_bytes: drive.free_bytes,
        drive_total_bytes: drive.total_bytes,
        pending_reboot,
        recommend_ram_boost,
        status,
    }
}

pub fn check_network() -> NetworkHealthSummary {
    let proxy_enabled = reg_read_dword(
        HKEY_CURRENT_USER,
        r"Software\Microsoft\Windows\CurrentVersion\Internet Settings",
        "ProxyEnable",
    )
    .is_some_and(|v| v != 0);
    let proxy_server = if proxy_enabled {
        reg_read_string(
            HKEY_CURRENT_USER,
            r"Software\Microsoft\Windows\CurrentVersion\Internet Settings",
            "ProxyServer",
        )
        .filter(|s| !s.is_empty())
    } else {
        None
    };

    let dns_ok = ("one.one.one.one", 443)
        .to_socket_addrs()
        .map(|mut iter| iter.next().is_some())
        .unwrap_or(false);

    let probes: [SocketAddr; 2] = [
        SocketAddr::from(([1, 1, 1, 1], 443)),
        SocketAddr::from(([8, 8, 8, 8], 443)),
    ];
    let mut latency_ms: Option<u64> = None;
    for addr in probes {
        let start = Instant::now();
        if TcpStream::connect_timeout(&addr, Duration::from_millis(1500)).is_ok() {
            latency_ms = Some(start.elapsed().as_millis() as u64);
            break;
        }
    }

    let connected = latency_ms.is_some() || dns_ok;
    let recommend_dns_flush = !dns_ok || latency_ms.is_some_and(|ms| ms > 180);
    let (status, summary) = if !connected {
        (
            HealthStatus::Warning,
            "No internet connectivity detected".to_string(),
        )
    } else if !dns_ok {
        (
            HealthStatus::Warning,
            "Connected, but DNS resolution failed — try flushing DNS cache".to_string(),
        )
    } else if let Some(ms) = latency_ms {
        if ms > 180 {
            (
                HealthStatus::Attention,
                format!(
                    "High latency ({ms} ms){}",
                    if proxy_enabled {
                        " · System proxy active"
                    } else {
                        ""
                    }
                ),
            )
        } else if proxy_enabled {
            (
                HealthStatus::Attention,
                format!("Online · {ms} ms · System proxy enabled"),
            )
        } else {
            (
                HealthStatus::Normal,
                format!("Online · DNS healthy · {ms} ms"),
            )
        }
    } else {
        (
            HealthStatus::Attention,
            "DNS reachable · ICMP/443 probe timed out".to_string(),
        )
    };

    NetworkHealthSummary {
        connected,
        latency_ms,
        dns_ok,
        proxy_enabled,
        proxy_server,
        summary,
        recommend_dns_flush,
        status,
    }
}

pub fn flush_dns_cache() -> Result<(), String> {
    let output = Command::new("ipconfig.exe")
        .arg("/flushdns")
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|err| format!("Failed to run ipconfig /flushdns: {err}"))?;
    if output.status.success() {
        Ok(())
    } else {
        Err("Windows DNS cache flush returned a non-zero exit status.".to_string())
    }
}

pub fn list_startup_apps() -> Vec<StartupAppItem> {
    let hkcu_approved = read_startup_approved_map_at(HKEY_CURRENT_USER, STARTUP_APPROVED_SUBKEY);
    let hklm_approved = read_startup_approved_map_at(HKEY_LOCAL_MACHINE, STARTUP_APPROVED_SUBKEY);
    let hklm32_approved =
        read_startup_approved_map_at(HKEY_LOCAL_MACHINE, STARTUP_APPROVED_RUN32_SUBKEY);
    let mut items = read_run_entries(HKEY_CURRENT_USER, RUN_SUBKEY, "HKCU", &hkcu_approved);
    items.extend(read_run_entries(
        HKEY_LOCAL_MACHINE,
        RUN_SUBKEY,
        "HKLM",
        &hklm_approved,
    ));
    items.extend(read_run_entries(
        HKEY_LOCAL_MACHINE,
        RUN_WOW64_SUBKEY,
        "HKLM32",
        &hklm32_approved,
    ));
    items.sort_by(|a, b| {
        b.enabled.cmp(&a.enabled).then_with(|| {
            a.name
                .to_ascii_lowercase()
                .cmp(&b.name.to_ascii_lowercase())
        })
    });
    items
}

pub fn set_startup_app_enabled(id: &str, enabled: bool) -> Result<StartupAppItem, String> {
    let existing = list_startup_apps()
        .into_iter()
        .find(|item| item.id == id)
        .ok_or_else(|| format!("Startup app '{id}' not found."))?;
    if existing.protected {
        return Err("Protected system startup items cannot be modified.".to_string());
    }

    let is_machine_scope = existing.scope.eq_ignore_ascii_case("HKLM")
        || existing.scope.eq_ignore_ascii_case("HKLM32");
    let root = if is_machine_scope {
        HKEY_LOCAL_MACHINE
    } else {
        HKEY_CURRENT_USER
    };
    let approved_subkey = if existing.scope.eq_ignore_ascii_case("HKLM32") {
        STARTUP_APPROVED_RUN32_SUBKEY
    } else {
        STARTUP_APPROVED_SUBKEY
    };
    let wide_sub = to_wide(approved_subkey);
    let wide_val = to_wide(&existing.registry_value_name);
    let mut handle = HKEY::default();

    let mut open_status = unsafe {
        RegOpenKeyExW(
            root,
            PCWSTR(wide_sub.as_ptr()),
            Some(0),
            KEY_SET_VALUE,
            &mut handle,
        )
    };
    if open_status != ERROR_SUCCESS {
        open_status = unsafe { RegCreateKeyW(root, PCWSTR(wide_sub.as_ptr()), &mut handle) };
    }
    if open_status != ERROR_SUCCESS {
        return Err(if is_machine_scope {
            "Administrator permission is required to toggle machine-wide (HKLM) startup items. You can disable it in Windows Task Manager → Startup apps."
                .to_string()
        } else {
            format!(
                "Failed to open StartupApproved registry key (code {}).",
                open_status.0
            )
        });
    }

    let bytes = encode_startup_approved_bytes(enabled);
    let write_status = unsafe {
        RegSetValueExW(
            handle,
            PCWSTR(wide_val.as_ptr()),
            Some(0),
            REG_BINARY,
            Some(&bytes),
        )
    };
    let _ = unsafe { RegCloseKey(handle) };

    if write_status != ERROR_SUCCESS {
        return Err(format!(
            "Failed to update startup state for '{}' (code {}).",
            existing.name, write_status.0
        ));
    }

    let mut updated = existing;
    updated.enabled = enabled;
    Ok(updated)
}

pub fn check_security_status() -> SecurityHealthSummary {
    let defender_disabled = reg_read_dword(
        HKEY_LOCAL_MACHINE,
        r"SOFTWARE\Microsoft\Windows Defender\Real-Time Protection",
        "DisableRealtimeMonitoring",
    )
    .or_else(|| {
        reg_read_dword(
            HKEY_LOCAL_MACHINE,
            r"SOFTWARE\Policies\Microsoft\Windows Defender\Real-Time Protection",
            "DisableRealtimeMonitoring",
        )
    });
    let defender_realtime_enabled = Some(defender_disabled.unwrap_or(0) == 0);

    let std_fw = reg_read_dword(
        HKEY_LOCAL_MACHINE,
        r"SYSTEM\CurrentControlSet\Services\SharedAccess\Parameters\FirewallPolicy\StandardProfile",
        "EnableFirewall",
    );
    let pub_fw = reg_read_dword(
        HKEY_LOCAL_MACHINE,
        r"SYSTEM\CurrentControlSet\Services\SharedAccess\Parameters\FirewallPolicy\PublicProfile",
        "EnableFirewall",
    );
    let dom_fw = reg_read_dword(
        HKEY_LOCAL_MACHINE,
        r"SYSTEM\CurrentControlSet\Services\SharedAccess\Parameters\FirewallPolicy\DomainProfile",
        "EnableFirewall",
    );
    let fw_values: Vec<u32> = [std_fw, pub_fw, dom_fw].into_iter().flatten().collect();
    let firewall_enabled = if fw_values.is_empty() {
        None
    } else {
        Some(fw_values.iter().any(|&v| v != 0))
    };

    let (status, summary) = match (defender_realtime_enabled, firewall_enabled) {
        (Some(false), _) => (
            HealthStatus::Warning,
            "Windows Defender real-time protection appears paused".to_string(),
        ),
        (_, Some(false)) => (
            HealthStatus::Warning,
            "Windows Defender Firewall appears disabled".to_string(),
        ),
        (Some(true), Some(true)) => (
            HealthStatus::Normal,
            "Windows Defender & Firewall active".to_string(),
        ),
        _ => (
            HealthStatus::Normal,
            "Windows Security active (read-only check)".to_string(),
        ),
    };

    SecurityHealthSummary {
        defender_realtime_enabled,
        firewall_enabled,
        summary,
        status,
    }
}

pub fn open_windows_security() -> Result<(), String> {
    let verb = to_wide("open");
    let target = to_wide("windowsdefender://");
    let res = unsafe {
        ShellExecuteW(
            None,
            PCWSTR(verb.as_ptr()),
            PCWSTR(target.as_ptr()),
            PCWSTR::null(),
            PCWSTR::null(),
            SW_SHOWNORMAL,
        )
    };
    if (res.0 as isize) <= 32 {
        return Err("Failed to open Windows Security.".to_string());
    }
    Ok(())
}
