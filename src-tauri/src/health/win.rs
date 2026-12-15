use std::collections::{HashMap, HashSet};
use std::env;
use std::fs;
use std::net::{Ipv4Addr, Ipv6Addr, SocketAddr, TcpStream, ToSocketAddrs};
use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::process::Command;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use windows::Win32::Foundation::{
    CloseHandle, ERROR_BUFFER_OVERFLOW, ERROR_CANCELLED, ERROR_SUCCESS, FreeLibrary, GetLastError,
};
use windows::Win32::NetworkManagement::IpHelper::{
    GAA_FLAG_INCLUDE_GATEWAYS, GAA_FLAG_INCLUDE_PREFIX, GetAdaptersAddresses,
    IP_ADAPTER_ADDRESSES_LH,
};
use windows::Win32::NetworkManagement::Ndis::IfOperStatusUp;
use windows::Win32::Networking::WinSock::{
    AF_INET, AF_INET6, AF_UNSPEC, SOCKADDR, SOCKADDR_IN, SOCKADDR_IN6,
};
use windows::Win32::System::DataExchange::{
    CloseClipboard, CountClipboardFormats, EmptyClipboard, OpenClipboard,
};
use windows::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW, TH32CS_SNAPPROCESS,
};
use windows::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};
use windows::Win32::System::Registry::{
    HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_QUERY_VALUE, KEY_READ, KEY_SET_VALUE,
    REG_BINARY, REG_DWORD, REG_EXPAND_SZ, REG_OPTION_NON_VOLATILE, REG_SZ, REG_VALUE_TYPE,
    RegCloseKey, RegCreateKeyExW, RegEnumValueW, RegOpenKeyExW, RegQueryValueExW, RegSetValueExW,
};
use windows::Win32::System::SystemInformation::GetTickCount64;
use windows::Win32::System::Threading::{INFINITE, WaitForSingleObject};
use windows::Win32::UI::Shell::{
    SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW, ShellExecuteExW, ShellExecuteW,
};
use windows::Win32::UI::WindowsAndMessaging::{SW_HIDE, SW_SHOWNORMAL};
use windows_core::{PCWSTR, s, w};

use crate::cleaner::{get_system_drive_info, is_process_elevated, terminate_processes_by_exe};
use crate::telemetry::sample_system_glance;
use crate::uninstaller;

use super::rules::{
    ELEVATED_STARTUP_FLAG, classify_startup_impact, encode_startup_approved_bytes,
    is_protected_startup_app, is_startup_approved_disabled, prefix_len_to_ipv4_mask,
};
use super::traces::{
    clean_recent_access_dir, collect_chromium_history_files, collect_chromium_session_files,
    collect_user_etl_trace_files, is_allowed_usage_trace_id, measure_recent_access_dir,
};
use super::types::{
    ElevatedStartupOutput, ElevatedStartupResultEntry, ElevatedStartupToggleEntry, HealthStatus,
    NetworkHealthSummary, PcHealthSummary, SecurityHealthSummary, StartupAppItem,
    UnusedAppSuggestion, UsageTraceCategory, UsageTraceCleanReport, UsageTraceItem,
};
use super::unused::{
    compute_unused_suggestions, decode_rot13, extract_exe_stem, extract_user_assist_stems,
    normalize_compact_name, parse_user_assist_last_run_secs,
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

#[derive(Default)]
struct AdapterDetails {
    adapter_name: Option<String>,
    connection_type: Option<String>,
    ipv4_address: Option<String>,
    ipv6_address: Option<String>,
    subnet_mask: Option<String>,
    default_gateway: Option<String>,
    dns_servers: Vec<String>,
    link_speed_mbps: Option<u64>,
}

unsafe fn parse_sockaddr_ipv4(sa: *const SOCKADDR) -> Option<Ipv4Addr> {
    if sa.is_null() {
        return None;
    }
    // SAFETY: Caller guarantees `sa` points to a valid `SOCKADDR` from `GetAdaptersAddresses`.
    if unsafe { (*sa).sa_family } != AF_INET {
        return None;
    }
    // SAFETY: `sa_family == AF_INET` guarantees layout matches `SOCKADDR_IN`.
    let sin = unsafe { &*(sa.cast::<SOCKADDR_IN>()) };
    let bytes = unsafe { sin.sin_addr.S_un.S_un_b };
    Some(Ipv4Addr::new(
        bytes.s_b1, bytes.s_b2, bytes.s_b3, bytes.s_b4,
    ))
}

unsafe fn parse_sockaddr_ipv6(sa: *const SOCKADDR) -> Option<Ipv6Addr> {
    if sa.is_null() {
        return None;
    }
    // SAFETY: Caller guarantees `sa` points to a valid `SOCKADDR` from `GetAdaptersAddresses`.
    if unsafe { (*sa).sa_family } != AF_INET6 {
        return None;
    }
    // SAFETY: `sa_family == AF_INET6` guarantees layout matches `SOCKADDR_IN6`.
    let sin6 = unsafe { &*(sa.cast::<SOCKADDR_IN6>()) };
    let bytes = unsafe { sin6.sin6_addr.u.Byte };
    Some(Ipv6Addr::from(bytes))
}

fn read_primary_network_adapter() -> AdapterDetails {
    let flags = GAA_FLAG_INCLUDE_GATEWAYS | GAA_FLAG_INCLUDE_PREFIX;
    let mut buf_len: u32 = 32 * 1024;
    let mut buf: Vec<u8> = vec![0u8; buf_len as usize];

    for _ in 0..3 {
        // SAFETY: `buf` is allocated with `buf_len` bytes for `GetAdaptersAddresses`.
        let status = unsafe {
            GetAdaptersAddresses(
                u32::from(AF_UNSPEC.0),
                flags,
                None,
                Some(buf.as_mut_ptr().cast::<IP_ADAPTER_ADDRESSES_LH>()),
                &mut buf_len,
            )
        };
        if status == ERROR_SUCCESS.0 {
            break;
        }
        if status == ERROR_BUFFER_OVERFLOW.0 && buf_len > 0 && buf_len <= 4 * 1024 * 1024 {
            buf.resize(buf_len as usize, 0);
            continue;
        }
        return AdapterDetails::default();
    }

    let mut best: Option<(u8, AdapterDetails)> = None;
    let mut cursor = buf.as_ptr().cast::<IP_ADAPTER_ADDRESSES_LH>();

    while !cursor.is_null() {
        // SAFETY: Linked-list nodes live inside `buf` populated by `GetAdaptersAddresses`.
        let node = unsafe { &*cursor };
        cursor = node.Next;

        // Skip down interfaces & software loopback (IfType == 24).
        if node.OperStatus != IfOperStatusUp || node.IfType == 24 {
            continue;
        }

        let adapter_name = if !node.Description.is_null() {
            unsafe { node.Description.to_string().ok() }
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
        } else {
            None
        };
        let connection_type = Some(match node.IfType {
            6 => "Ethernet".to_string(),
            71 => "Wi-Fi".to_string(),
            _ => "Other".to_string(),
        });

        let mut ipv4: Option<String> = None;
        let mut subnet_mask: Option<String> = None;
        let mut ipv6_global: Option<String> = None;
        let mut ipv6_link: Option<String> = None;

        let mut uni = node.FirstUnicastAddress;
        while !uni.is_null() {
            // SAFETY: Valid unicast list node inside `buf`.
            let u = unsafe { &*uni };
            uni = u.Next;
            let sa = u.Address.lpSockaddr;
            if ipv4.is_none()
                && let Some(v4) = unsafe { parse_sockaddr_ipv4(sa) }
                && !v4.is_loopback()
                && !v4.is_link_local()
            {
                ipv4 = Some(v4.to_string());
                subnet_mask = Some(prefix_len_to_ipv4_mask(u.OnLinkPrefixLength));
            } else if let Some(v6) = unsafe { parse_sockaddr_ipv6(sa) }
                && !v6.is_loopback()
            {
                let is_link_local = (v6.segments()[0] & 0xffc0) == 0xfe80;
                if !is_link_local && ipv6_global.is_none() {
                    ipv6_global = Some(v6.to_string());
                } else if is_link_local && ipv6_link.is_none() {
                    ipv6_link = Some(v6.to_string());
                }
            }
        }

        let mut gateway_v4: Option<String> = None;
        let mut gw = node.FirstGatewayAddress;
        while !gw.is_null() {
            // SAFETY: Valid gateway list node inside `buf`.
            let g = unsafe { &*gw };
            gw = g.Next;
            if let Some(v4) = unsafe { parse_sockaddr_ipv4(g.Address.lpSockaddr) }
                && !v4.is_unspecified()
            {
                gateway_v4 = Some(v4.to_string());
                break;
            }
        }

        let mut dns_servers = Vec::new();
        let mut dns = node.FirstDnsServerAddress;
        while !dns.is_null() {
            // SAFETY: Valid DNS list node inside `buf`.
            let d = unsafe { &*dns };
            dns = d.Next;
            let parsed = unsafe { parse_sockaddr_ipv4(d.Address.lpSockaddr) }
                .map(|a| a.to_string())
                .or_else(|| {
                    unsafe { parse_sockaddr_ipv6(d.Address.lpSockaddr) }.and_then(|a| {
                        // Skip Windows site-local legacy fec0:: DNS placeholders.
                        if (a.segments()[0] & 0xffc0) == 0xfec0 {
                            None
                        } else {
                            Some(a.to_string())
                        }
                    })
                });
            if let Some(addr) = parsed
                && !dns_servers.contains(&addr)
                && dns_servers.len() < 4
            {
                dns_servers.push(addr);
            }
        }

        let link_speed_mbps = if node.TransmitLinkSpeed > 0 && node.TransmitLinkSpeed != u64::MAX {
            Some(node.TransmitLinkSpeed / 1_000_000)
        } else {
            None
        };

        // Rank: active IPv4 + default gateway (3) > active IPv4 (2) > active IPv6 (1).
        let score: u8 = if ipv4.is_some() && gateway_v4.is_some() {
            3
        } else if ipv4.is_some() {
            2
        } else if ipv6_global.is_some() || ipv6_link.is_some() {
            1
        } else {
            0
        };
        if score == 0 {
            continue;
        }
        let candidate = AdapterDetails {
            adapter_name,
            connection_type,
            ipv4_address: ipv4,
            ipv6_address: ipv6_global.or(ipv6_link),
            subnet_mask,
            default_gateway: gateway_v4,
            dns_servers,
            link_speed_mbps,
        };
        if best
            .as_ref()
            .is_none_or(|(best_score, _)| score > *best_score)
        {
            best = Some((score, candidate));
        }
    }

    best.map(|(_, details)| details).unwrap_or_default()
}

pub fn check_network() -> NetworkHealthSummary {
    let adapter = read_primary_network_adapter();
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
        adapter_name: adapter.adapter_name,
        connection_type: adapter.connection_type,
        ipv4_address: adapter.ipv4_address,
        ipv6_address: adapter.ipv6_address,
        subnet_mask: adapter.subnet_mask,
        default_gateway: adapter.default_gateway,
        dns_servers: adapter.dns_servers,
        link_speed_mbps: adapter.link_speed_mbps,
    }
}

fn try_native_dns_flush() -> bool {
    // SAFETY: Dynamically loads standard system library `dnsapi.dll` and invokes
    // `BOOL WINAPI DnsFlushResolverCache(void)` (zero arguments, returns non-zero on success).
    let Ok(module) = (unsafe { LoadLibraryW(w!("dnsapi.dll")) }) else {
        return false;
    };
    let flushed =
        if let Some(proc_ptr) = unsafe { GetProcAddress(module, s!("DnsFlushResolverCache")) } {
            let func: unsafe extern "system" fn() -> i32 = unsafe { std::mem::transmute(proc_ptr) };
            unsafe { func() != 0 }
        } else {
            false
        };
    let _ = unsafe { FreeLibrary(module) };
    flushed
}

pub fn flush_dns_cache() -> Result<(), String> {
    if try_native_dns_flush() {
        return Ok(());
    }

    let output = Command::new("ipconfig.exe")
        .arg("/flushdns")
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|err| format!("Failed to run ipconfig /flushdns: {err}"))?;
    if output.status.success() {
        Ok(())
    } else {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let stdout = String::from_utf8_lossy(&output.stdout);
        let detail = stderr
            .lines()
            .chain(stdout.lines())
            .map(str::trim)
            .find(|line| !line.is_empty() && !line.eq_ignore_ascii_case("Windows IP Configuration"))
            .unwrap_or(
                "Windows DNS Client service (Dnscache) may be disabled or blocked by policy.",
            );
        Err(detail.to_string())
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

pub fn set_startup_app_enabled_direct(id: &str, enabled: bool) -> Result<StartupAppItem, String> {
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
        open_status = unsafe {
            RegCreateKeyExW(
                root,
                PCWSTR(wide_sub.as_ptr()),
                Some(0),
                None,
                REG_OPTION_NON_VOLATILE,
                KEY_SET_VALUE,
                None,
                &mut handle,
                None,
            )
        };
    }
    if open_status != ERROR_SUCCESS {
        return Err(if is_machine_scope {
            "Administrator permission (UAC) is required to toggle machine-wide (HKLM) startup items."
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

fn spawn_elevated_startup_helper(
    entries: &[ElevatedStartupToggleEntry],
) -> Result<Vec<ElevatedStartupResultEntry>, String> {
    let exe_path =
        env::current_exe().map_err(|err| format!("Failed to locate Kestrel executable: {err}"))?;
    let job_dir = env::temp_dir().join(format!("kestrel-startup-job-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&job_dir)
        .map_err(|err| format!("Failed to create elevated startup job directory: {err}"))?;

    let req_path = job_dir.join("request.json");
    let out_path = job_dir.join("output.json");

    let req_json = serde_json::to_string(entries)
        .map_err(|err| format!("Failed to serialize elevated startup request: {err}"))?;
    fs::write(&req_path, req_json)
        .map_err(|err| format!("Failed to write elevated startup request: {err}"))?;

    let exe_wide = to_wide(&exe_path.display().to_string());
    let params = format!(
        "{ELEVATED_STARTUP_FLAG} \"{}\" \"{}\"",
        req_path.display(),
        out_path.display()
    );
    let params_wide = to_wide(&params);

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
                "Administrator permission (UAC) was cancelled for machine-wide startup item(s)."
                    .to_string(),
            );
        }
        return Err(format!("Failed to launch elevated startup helper: {err}"));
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
        format!("Elevated startup helper exited without returning a report ({err}).")
    })?;
    let parsed: ElevatedStartupOutput = serde_json::from_str(&raw)
        .map_err(|err| format!("Invalid report from elevated startup helper: {err}"))?;

    if let Some(err) = parsed.error {
        Err(err)
    } else {
        Ok(parsed.results)
    }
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
    if is_machine_scope && !is_process_elevated() {
        let entry = ElevatedStartupToggleEntry {
            id: id.to_string(),
            enabled,
        };
        let results = spawn_elevated_startup_helper(&[entry])?;
        let first = results
            .into_iter()
            .next()
            .ok_or_else(|| "Elevated startup helper returned no result.".to_string())?;
        if let Some(updated) = first.updated {
            return Ok(updated);
        }
        return Err(first
            .error
            .unwrap_or_else(|| format!("Failed to update machine-wide startup item '{id}'.")));
    }
    set_startup_app_enabled_direct(id, enabled)
}

/// Toggles multiple startup entries, executing `HKCU` items directly (Zero-UAC) and batching any
/// `HKLM`/`HKLM32` entries into a single UAC prompt.
pub fn set_startup_apps_enabled_batch(entries: &[(String, bool)]) -> (usize, Vec<String>) {
    let mut updated_count = 0usize;
    let mut errors = Vec::new();
    if entries.is_empty() {
        return (0, errors);
    }

    let current = list_startup_apps();
    let mut elevated_batch: Vec<ElevatedStartupToggleEntry> = Vec::new();

    for (id, enabled) in entries {
        let is_machine_scope = current
            .iter()
            .find(|item| item.id == *id)
            .is_some_and(|item| {
                item.scope.eq_ignore_ascii_case("HKLM") || item.scope.eq_ignore_ascii_case("HKLM32")
            });
        if is_machine_scope && !is_process_elevated() {
            elevated_batch.push(ElevatedStartupToggleEntry {
                id: id.clone(),
                enabled: *enabled,
            });
        } else {
            match set_startup_app_enabled_direct(id, *enabled) {
                Ok(_) => updated_count += 1,
                Err(err) => errors.push(format!("Startup ({id}): {err}")),
            }
        }
    }

    if !elevated_batch.is_empty() {
        match spawn_elevated_startup_helper(&elevated_batch) {
            Ok(results) => {
                for res in results {
                    if res.updated.is_some() {
                        updated_count += 1;
                    } else if let Some(err) = res.error {
                        errors.push(format!("Startup ({}): {err}", res.id));
                    }
                }
            }
            Err(err) => {
                errors.push(format!("Machine Startup (HKLM): {err}"));
            }
        }
    }

    (updated_count, errors)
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

fn read_user_assist_map() -> HashMap<String, u64> {
    let mut map = HashMap::new();
    const USER_ASSIST_SUBKEYS: &[&str] = &[
        r"Software\Microsoft\Windows\CurrentVersion\Explorer\UserAssist\{CEBFF5CD-ACE2-4F4F-9178-9926F41749EA}\Count",
        r"Software\Microsoft\Windows\CurrentVersion\Explorer\UserAssist\{F4E57C4B-2036-45F0-A9AB-443BCFE33D9F}\Count",
    ];

    for subkey in USER_ASSIST_SUBKEYS {
        let wide_sub = to_wide(subkey);
        let mut handle = HKEY::default();
        if unsafe {
            RegOpenKeyExW(
                HKEY_CURRENT_USER,
                PCWSTR(wide_sub.as_ptr()),
                Some(0),
                KEY_QUERY_VALUE,
                &mut handle,
            )
        } != ERROR_SUCCESS
        {
            continue;
        }

        let mut index: u32 = 0;
        loop {
            let mut name_buf = vec![0u16; 1024];
            let mut name_len = name_buf.len() as u32;
            let mut reg_type: u32 = 0;
            let mut data_buf = vec![0u8; 128];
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
            if REG_VALUE_TYPE(reg_type) == REG_BINARY && data_len >= 68 {
                let encoded = String::from_utf16_lossy(&name_buf[..name_len as usize]);
                let decoded = decode_rot13(&encoded);
                if let Some(ts) = parse_user_assist_last_run_secs(&data_buf[..data_len as usize]) {
                    for stem in extract_user_assist_stems(&decoded) {
                        map.entry(stem)
                            .and_modify(|prev: &mut u64| *prev = (*prev).max(ts))
                            .or_insert(ts);
                    }
                }
            }
            index = index.saturating_add(1);
        }
        let _ = unsafe { RegCloseKey(handle) };
    }
    map
}

fn read_prefetch_mtime_map() -> HashMap<String, u64> {
    let mut map = HashMap::new();
    let system_root = env::var_os("SystemRoot")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(r"C:\Windows"));
    let Ok(entries) = fs::read_dir(system_root.join("Prefetch")) else {
        return map;
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
        if !name.ends_with(".pf") {
            continue;
        }
        // Prefetch filenames have format `APPNAME.EXE-HASH.pf`.
        let Some((prefix, _)) = name.rsplit_once('-') else {
            continue;
        };
        if let Some(stem) = extract_exe_stem(prefix)
            && let Ok(meta) = entry.metadata()
            && let Ok(modified) = meta.modified()
            && let Ok(secs) = modified.duration_since(UNIX_EPOCH).map(|d| d.as_secs())
        {
            map.entry(stem)
                .and_modify(|prev: &mut u64| *prev = (*prev).max(secs))
                .or_insert(secs);
        }
    }
    map
}

/// Collects normalized stems of ALL currently running processes plus enabled Startup Apps so
/// actively running background/tray/VPN apps (e.g. Tailscale) are never flagged as unused.
fn collect_active_app_stems(startup_apps: &[StartupAppItem]) -> HashSet<String> {
    let mut active = HashSet::new();

    if let Ok(snap) = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) } {
        let mut entry = PROCESSENTRY32W {
            dwSize: u32::try_from(std::mem::size_of::<PROCESSENTRY32W>()).unwrap_or(0),
            ..Default::default()
        };
        if unsafe { Process32FirstW(snap, &mut entry).is_ok() } {
            loop {
                let end = entry
                    .szExeFile
                    .iter()
                    .position(|&c| c == 0)
                    .unwrap_or(entry.szExeFile.len());
                let exe = String::from_utf16_lossy(&entry.szExeFile[..end]);
                if let Some(stem) = extract_exe_stem(&exe) {
                    active.insert(stem);
                }
                if unsafe { Process32NextW(snap, &mut entry).is_err() } {
                    break;
                }
            }
        }
        let _ = unsafe { CloseHandle(snap) };
    }

    for app in startup_apps {
        if !app.enabled {
            continue;
        }
        let compact = normalize_compact_name(&app.name);
        if compact.len() >= 4 {
            active.insert(compact);
        }
        let cmd_exe = app
            .command
            .trim()
            .strip_prefix('"')
            .and_then(|rest| rest.split('"').next())
            .or_else(|| app.command.split_whitespace().next())
            .unwrap_or("");
        if let Some(stem) = extract_exe_stem(cmd_exe) {
            active.insert(stem);
        }
    }

    active
}

pub fn detect_unused_apps(
    elevated_prefetch: &HashMap<String, u64>,
    startup_apps: &[StartupAppItem],
) -> Vec<UnusedAppSuggestion> {
    let apps = uninstaller::list_installed_apps().unwrap_or_default();
    let ua = read_user_assist_map();
    let mut pf = read_prefetch_mtime_map();
    for (stem, &ts) in elevated_prefetch {
        pf.entry(stem.clone())
            .and_modify(|prev| *prev = (*prev).max(ts))
            .or_insert(ts);
    }
    let active_stems = collect_active_app_stems(startup_apps);
    let now_secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    compute_unused_suggestions(&apps, &ua, &pf, &active_stems, now_secs)
}

fn is_any_exe_running(targets: &[&str]) -> bool {
    let Ok(snap) = (unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) }) else {
        return false;
    };
    let mut entry = PROCESSENTRY32W {
        dwSize: u32::try_from(std::mem::size_of::<PROCESSENTRY32W>()).unwrap_or(0),
        ..Default::default()
    };
    let mut found = false;
    if unsafe { Process32FirstW(snap, &mut entry).is_ok() } {
        loop {
            let end = entry
                .szExeFile
                .iter()
                .position(|&c| c == 0)
                .unwrap_or(entry.szExeFile.len());
            let exe = String::from_utf16_lossy(&entry.szExeFile[..end]).to_ascii_lowercase();
            if targets.iter().any(|t| exe == *t) {
                found = true;
                break;
            }
            if unsafe { Process32NextW(snap, &mut entry).is_err() } {
                break;
            }
        }
    }
    let _ = unsafe { CloseHandle(snap) };
    found
}

fn chromium_user_data_dirs() -> Vec<PathBuf> {
    let Some(local) = env::var_os("LOCALAPPDATA").map(PathBuf::from) else {
        return Vec::new();
    };
    [
        local.join(r"Google\Chrome\User Data"),
        local.join(r"Microsoft\Edge\User Data"),
        local.join(r"BraveSoftware\Brave-Browser\User Data"),
    ]
    .into_iter()
    .filter(|p| p.is_dir())
    .collect()
}

fn user_etl_dirs() -> Vec<PathBuf> {
    let mut dirs = vec![env::temp_dir()];
    if let Some(local) = env::var_os("LOCALAPPDATA").map(PathBuf::from) {
        dirs.push(local.join(r"Microsoft\Windows\WebCache"));
        dirs.push(local.join("CrashDumps"));
    }
    dirs
}

pub fn scan_usage_traces() -> Vec<UsageTraceItem> {
    let mut items = Vec::new();

    if let Some(roaming) = env::var_os("APPDATA").map(PathBuf::from) {
        let recent = roaming.join(r"Microsoft\Windows\Recent");
        let (count, bytes) = measure_recent_access_dir(&recent);
        items.push(UsageTraceItem {
            id: "trace-recent-access".to_string(),
            category: UsageTraceCategory::System,
            title: "Windows Recent Access".to_string(),
            description: "Quick Access recent file shortcuts and Jump Lists.".to_string(),
            item_count: count,
            size_bytes: bytes,
            warning_note: Some(
                "Clears recent files list in File Explorer Quick Access.".to_string(),
            ),
            is_browser_running: false,
        });
    }

    let clipboard_formats = unsafe { CountClipboardFormats() };
    items.push(UsageTraceItem {
        id: "trace-clipboard".to_string(),
        category: UsageTraceCategory::System,
        title: "Windows Clipboard".to_string(),
        description: "Current text or image sitting in the system clipboard.".to_string(),
        item_count: usize::from(clipboard_formats > 0),
        size_bytes: 0,
        warning_note: None,
        is_browser_running: false,
    });

    let etl_files = collect_user_etl_trace_files(&user_etl_dirs());
    let etl_bytes = etl_files
        .iter()
        .fold(0u64, |acc, (_, sz)| acc.saturating_add(*sz));
    items.push(UsageTraceItem {
        id: "trace-event-etl".to_string(),
        category: UsageTraceCategory::System,
        title: "Windows User Trace Logs (.etl)".to_string(),
        description: "Old diagnostic `.etl` trace files older than 15 minutes.".to_string(),
        item_count: etl_files.len(),
        size_bytes: etl_bytes,
        warning_note: None,
        is_browser_running: false,
    });

    let browser_dirs = chromium_user_data_dirs();
    let browser_running = is_any_exe_running(&["chrome.exe", "msedge.exe", "brave.exe"]);

    let hist_files = collect_chromium_history_files(&browser_dirs);
    let hist_bytes = hist_files
        .iter()
        .fold(0u64, |acc, (_, sz)| acc.saturating_add(*sz));
    if !browser_dirs.is_empty() {
        items.push(UsageTraceItem {
            id: "trace-chrome-history".to_string(),
            category: UsageTraceCategory::Browser,
            title: "Browser History (Chrome / Edge / Brave)".to_string(),
            description:
                "Visited URLs and Top Sites history (keeps bookmarks, passwords & cookies)."
                    .to_string(),
            item_count: hist_files.len(),
            size_bytes: hist_bytes,
            warning_note: Some(
                "Clears browsing history; close open browsers for complete cleanup.".to_string(),
            ),
            is_browser_running: browser_running,
        });

        let sess_files = collect_chromium_session_files(&browser_dirs);
        let sess_bytes = sess_files
            .iter()
            .fold(0u64, |acc, (_, sz)| acc.saturating_add(*sz));
        items.push(UsageTraceItem {
            id: "trace-chrome-session".to_string(),
            category: UsageTraceCategory::Browser,
            title: "Browser Tab Sessions".to_string(),
            description: "Saved tab-restore session snapshots across Chromium profiles."
                .to_string(),
            item_count: sess_files.len(),
            size_bytes: sess_bytes,
            warning_note: Some(
                "Clears saved tab restore history; close browser first.".to_string(),
            ),
            is_browser_running: browser_running,
        });
    }

    items
}

pub fn clean_usage_traces_direct(trace_ids: &[String]) -> UsageTraceCleanReport {
    let mut report = UsageTraceCleanReport::default();
    let browser_dirs = chromium_user_data_dirs();

    for raw_id in trace_ids {
        let id = raw_id.trim();
        if !is_allowed_usage_trace_id(id) {
            report
                .errors
                .push(format!("Rejected non-allowlisted trace target '{id}'."));
            continue;
        }
        match id {
            "trace-recent-access" => {
                if let Some(roaming) = env::var_os("APPDATA").map(PathBuf::from) {
                    let (deleted, freed) =
                        clean_recent_access_dir(&roaming.join(r"Microsoft\Windows\Recent"));
                    report.cleaned_items += deleted;
                    report.freed_bytes = report.freed_bytes.saturating_add(freed);
                    report.cleared_ids.push(id.to_string());
                }
            }
            "trace-clipboard" => {
                let had_data = unsafe { CountClipboardFormats() } > 0;
                if unsafe { OpenClipboard(None).is_ok() } {
                    let ok = unsafe { EmptyClipboard().is_ok() };
                    let _ = unsafe { CloseClipboard() };
                    if ok {
                        if had_data {
                            report.cleaned_items += 1;
                        }
                        report.cleared_ids.push(id.to_string());
                    } else {
                        report
                            .errors
                            .push("Could not clear Windows Clipboard.".to_string());
                    }
                } else {
                    report
                        .errors
                        .push("Clipboard is currently locked by another app.".to_string());
                }
            }
            "trace-event-etl" => {
                let files = collect_user_etl_trace_files(&user_etl_dirs());
                let mut deleted = 0usize;
                for (path, sz) in &files {
                    if fs::remove_file(path).is_ok() {
                        deleted += 1;
                        report.cleaned_items += 1;
                        report.freed_bytes = report.freed_bytes.saturating_add(*sz);
                    }
                }
                if !files.is_empty() && deleted == 0 {
                    report.errors.push(
                        "User Trace Logs (.etl): files are currently locked by active processes."
                            .to_string(),
                    );
                } else {
                    report.cleared_ids.push(id.to_string());
                }
            }
            "trace-chrome-history" => {
                let files = collect_chromium_history_files(&browser_dirs);
                let mut deleted = 0usize;
                for (path, sz) in &files {
                    if fs::remove_file(path).is_ok() {
                        deleted += 1;
                        report.cleaned_items += 1;
                        report.freed_bytes = report.freed_bytes.saturating_add(*sz);
                    }
                }
                if !files.is_empty() && deleted == 0 {
                    report.errors.push(
                        "Browser History: files are locked — close Chrome/Edge/Brave first."
                            .to_string(),
                    );
                } else {
                    if deleted < files.len() {
                        report.errors.push(format!(
                            "Browser History: skipped {} locked file(s) from an open browser.",
                            files.len() - deleted
                        ));
                    }
                    report.cleared_ids.push(id.to_string());
                }
            }
            "trace-chrome-session" => {
                let files = collect_chromium_session_files(&browser_dirs);
                let mut deleted = 0usize;
                for (path, sz) in &files {
                    if fs::remove_file(path).is_ok() {
                        deleted += 1;
                        report.cleaned_items += 1;
                        report.freed_bytes = report.freed_bytes.saturating_add(*sz);
                    }
                }
                if !files.is_empty() && deleted == 0 {
                    report.errors.push(
                        "Browser Tab Sessions: files are locked — close Chrome/Edge/Brave first."
                            .to_string(),
                    );
                } else {
                    if deleted < files.len() {
                        report.errors.push(format!(
                            "Browser Tab Sessions: skipped {} locked file(s) from an open browser.",
                            files.len() - deleted
                        ));
                    }
                    report.cleared_ids.push(id.to_string());
                }
            }
            _ => {}
        }
    }

    report
}

/// Gracefully closes running Chromium browsers (Chrome / Edge / Brave via `WM_CLOSE` + fallback)
/// when the user explicitly clicks "Close Browser & Clean", then cleans the requested usage traces.
pub fn close_browsers_and_clean_traces(trace_ids: &[String]) -> UsageTraceCleanReport {
    let includes_browser = trace_ids.iter().any(|raw| {
        let id = raw.trim();
        id == "trace-chrome-history" || id == "trace-chrome-session"
    });
    if includes_browser {
        let closed = terminate_processes_by_exe(&["chrome.exe", "msedge.exe", "brave.exe"]);
        if closed > 0 {
            std::thread::sleep(Duration::from_millis(250));
        }
    }
    clean_usage_traces_direct(trace_ids)
}
