use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};

use crate::cleaner::get_system_drive_info;
use crate::telemetry::sample_system_glance;

use super::rules::{classify_startup_impact, is_protected_startup_app};
use super::traces::is_allowed_usage_trace_id;
use super::types::{
    HealthStatus, NetworkHealthSummary, PcHealthSummary, SecurityHealthSummary, StartupAppItem,
    UnusedAppSuggestion, UsageTraceCategory, UsageTraceCleanReport, UsageTraceItem,
};

static MOCK_STARTUPS: LazyLock<Mutex<Vec<StartupAppItem>>> = LazyLock::new(|| {
    let entries = vec![
        (
            "hkcu:Discord",
            "Discord",
            r#""C:\Users\dev\AppData\Local\Discord\Update.exe" --processStart Discord.exe"#,
            "HKCU",
            true,
        ),
        (
            "hkcu:Steam",
            "Steam Client Bootstrapper",
            r#""C:\Program Files (x86)\Steam\steam.exe" -silent"#,
            "HKCU",
            true,
        ),
        (
            "hkcu:Spotify",
            "Spotify",
            r#""C:\Users\dev\AppData\Roaming\Spotify\Spotify.exe" --autostart"#,
            "HKCU",
            false,
        ),
        (
            "hkcu:OneDrive",
            "Microsoft OneDrive",
            r#""C:\Users\dev\AppData\Local\Microsoft\OneDrive\OneDrive.exe" /background"#,
            "HKCU",
            true,
        ),
        (
            "hklm:SecurityHealth",
            "Windows Security Notification",
            r"%windir%\system32\SecurityHealthSystray.exe",
            "HKLM",
            true,
        ),
    ];

    let items = entries
        .into_iter()
        .map(|(id, name, cmd, scope, enabled)| {
            let protected = is_protected_startup_app(name, cmd);
            StartupAppItem {
                id: id.to_string(),
                name: name.to_string(),
                command: cmd.to_string(),
                scope: scope.to_string(),
                registry_value_name: name.to_string(),
                enabled,
                protected,
                impact: classify_startup_impact(name, cmd),
                toggleable: !protected,
            }
        })
        .collect();

    Mutex::new(items)
});

pub fn read_pc_info() -> PcHealthSummary {
    let glance = sample_system_glance();
    let drive = get_system_drive_info().unwrap_or_else(|| crate::cleaner::DriveSpaceInfo {
        drive_label: "/".to_string(),
        total_bytes: 256 * 1024 * 1024 * 1024,
        free_bytes: 64 * 1024 * 1024 * 1024,
        used_bytes: 192 * 1024 * 1024 * 1024,
        used_percent: 75.0,
    });
    let recommend_ram_boost = glance.memory_percent >= 75.0;
    let status = if glance.memory_percent >= 85.0 || drive.used_percent >= 90.0 {
        HealthStatus::Warning
    } else if recommend_ram_boost || drive.used_percent >= 82.0 {
        HealthStatus::Attention
    } else {
        HealthStatus::Normal
    };

    PcHealthSummary {
        os_name: "Linux Dev Mock (Windows 11 target)".to_string(),
        uptime_seconds: 14_520,
        memory_percent: glance.memory_percent,
        memory_used_bytes: glance.memory_used_bytes,
        memory_total_bytes: glance.memory_total_bytes,
        drive_letter: drive.drive_label,
        drive_used_percent: f64::from(drive.used_percent),
        drive_free_bytes: drive.free_bytes,
        drive_total_bytes: drive.total_bytes,
        pending_reboot: false,
        recommend_ram_boost,
        status,
    }
}

pub fn check_network() -> NetworkHealthSummary {
    NetworkHealthSummary {
        connected: true,
        latency_ms: Some(14),
        dns_ok: true,
        proxy_enabled: false,
        proxy_server: None,
        summary: "Online · DNS healthy · 14 ms".to_string(),
        recommend_dns_flush: false,
        status: HealthStatus::Normal,
        adapter_name: Some("Intel(R) Ethernet Controller I226-V".to_string()),
        connection_type: Some("Ethernet".to_string()),
        ipv4_address: Some("192.168.1.5".to_string()),
        ipv6_address: Some("fe80::2e4d:54ff:fe6a:1c20".to_string()),
        subnet_mask: Some("255.255.255.0".to_string()),
        default_gateway: Some("192.168.1.1".to_string()),
        dns_servers: vec!["1.1.1.1".to_string(), "8.8.8.8".to_string()],
        link_speed_mbps: Some(2500),
    }
}

pub fn flush_dns_cache() -> Result<(), String> {
    Ok(())
}

pub fn list_startup_apps() -> Vec<StartupAppItem> {
    MOCK_STARTUPS
        .lock()
        .map(|guard| guard.clone())
        .unwrap_or_default()
}

pub fn set_startup_app_enabled_direct(id: &str, enabled: bool) -> Result<StartupAppItem, String> {
    let mut guard = MOCK_STARTUPS
        .lock()
        .map_err(|_| "startup mock lock poisoned".to_string())?;
    let item = guard
        .iter_mut()
        .find(|entry| entry.id == id)
        .ok_or_else(|| format!("Startup app '{id}' not found."))?;
    if item.protected {
        return Err("Protected system startup items cannot be modified.".to_string());
    }
    item.enabled = enabled;
    Ok(item.clone())
}

pub fn set_startup_app_enabled(id: &str, enabled: bool) -> Result<StartupAppItem, String> {
    set_startup_app_enabled_direct(id, enabled)
}

pub fn set_startup_apps_enabled_batch(entries: &[(String, bool)]) -> (usize, Vec<String>) {
    let mut updated = 0usize;
    let mut errors = Vec::new();
    for (id, enabled) in entries {
        match set_startup_app_enabled_direct(id, *enabled) {
            Ok(_) => updated += 1,
            Err(err) => errors.push(format!("Startup ({id}): {err}")),
        }
    }
    (updated, errors)
}

pub fn check_security_status() -> SecurityHealthSummary {
    SecurityHealthSummary {
        defender_realtime_enabled: Some(true),
        firewall_enabled: Some(true),
        summary: "Windows Defender & Firewall active (mock)".to_string(),
        status: HealthStatus::Normal,
    }
}

pub fn open_windows_security() -> Result<(), String> {
    Ok(())
}

pub fn detect_unused_apps(
    _elevated_prefetch: &HashMap<String, u64>,
    _startup_apps: &[StartupAppItem],
) -> Vec<UnusedAppSuggestion> {
    vec![
        UnusedAppSuggestion {
            app_id: r"HKCU\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\Discord".to_string(),
            display_name: "Discord".to_string(),
            publisher: Some("Discord Inc.".to_string()),
            display_version: Some("1.0.9175".to_string()),
            estimated_size_bytes: 418_200 * 1024,
            unused_days: 47,
            last_used_source: "UserAssist".to_string(),
            icon_data_url: None,
        },
        UnusedAppSuggestion {
            app_id: r"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\WinSCP".to_string(),
            display_name: "WinSCP 6.7.1".to_string(),
            publisher: Some("Martin Prikryl".to_string()),
            display_version: Some("6.7.1".to_string()),
            estimated_size_bytes: 95_000 * 1024,
            unused_days: 63,
            last_used_source: "Prefetch".to_string(),
            icon_data_url: None,
        },
    ]
}

pub fn scan_usage_traces() -> Vec<UsageTraceItem> {
    vec![
        UsageTraceItem {
            id: "trace-recent-access".to_string(),
            category: UsageTraceCategory::System,
            title: "Windows Recent Access".to_string(),
            description: "Quick Access recent file shortcuts and Jump Lists.".to_string(),
            item_count: 9,
            size_bytes: 42_000,
            warning_note: Some(
                "Clears recent files list in File Explorer Quick Access.".to_string(),
            ),
            is_browser_running: false,
        },
        UsageTraceItem {
            id: "trace-clipboard".to_string(),
            category: UsageTraceCategory::System,
            title: "Windows Clipboard".to_string(),
            description: "Current text or image sitting in the system clipboard.".to_string(),
            item_count: 1,
            size_bytes: 0,
            warning_note: None,
            is_browser_running: false,
        },
        UsageTraceItem {
            id: "trace-event-etl".to_string(),
            category: UsageTraceCategory::System,
            title: "Windows User Trace Logs (.etl)".to_string(),
            description: "Old diagnostic `.etl` trace files older than 15 minutes.".to_string(),
            item_count: 27,
            size_bytes: 1_850_000,
            warning_note: None,
            is_browser_running: false,
        },
        UsageTraceItem {
            id: "trace-chrome-history".to_string(),
            category: UsageTraceCategory::Browser,
            title: "Browser History (Chrome / Edge / Brave)".to_string(),
            description:
                "Visited URLs and Top Sites history (keeps bookmarks, passwords & cookies)."
                    .to_string(),
            item_count: 4,
            size_bytes: 12_400_000,
            warning_note: Some(
                "Clears browsing history; close open browsers for complete cleanup.".to_string(),
            ),
            is_browser_running: true,
        },
        UsageTraceItem {
            id: "trace-chrome-session".to_string(),
            category: UsageTraceCategory::Browser,
            title: "Browser Tab Sessions".to_string(),
            description: "Saved tab-restore session snapshots across Chromium profiles."
                .to_string(),
            item_count: 33,
            size_bytes: 4_100_000,
            warning_note: Some(
                "Clears saved tab restore history; close browser first.".to_string(),
            ),
            is_browser_running: true,
        },
    ]
}

pub fn clean_usage_traces_direct(trace_ids: &[String]) -> UsageTraceCleanReport {
    let available = scan_usage_traces();
    let mut report = UsageTraceCleanReport::default();
    for raw_id in trace_ids {
        let id = raw_id.trim();
        if !is_allowed_usage_trace_id(id) {
            report
                .errors
                .push(format!("Rejected non-allowlisted trace target '{id}'."));
            continue;
        }
        if let Some(found) = available.iter().find(|t| t.id == id) {
            report.cleaned_items += found.item_count;
            report.freed_bytes = report.freed_bytes.saturating_add(found.size_bytes);
            report.cleared_ids.push(id.to_string());
        }
    }
    report
}

pub fn close_browsers_and_clean_traces(trace_ids: &[String]) -> UsageTraceCleanReport {
    clean_usage_traces_direct(trace_ids)
}
