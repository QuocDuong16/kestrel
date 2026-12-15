use std::path::PathBuf;

use crate::cleaner::DeepCleanScanResult;
use crate::uninstaller::BrokenShortcutScanResult;

use super::types::{
    HealthStatus, NetworkHealthSummary, PcHealthSummary, SecurityHealthSummary, StartupAppItem,
    StartupImpact,
};

pub const ELEVATED_STARTUP_FLAG: &str = "--elevated-startup";

/// Parses CLI arguments for the short-lived elevated machine-wide startup helper:
/// `kestrel.exe --elevated-startup <request.json> <output.json>`.
pub fn parse_elevated_startup_args(args: &[String]) -> Option<(PathBuf, PathBuf)> {
    let idx = args.iter().position(|arg| arg == ELEVATED_STARTUP_FLAG)?;
    let req = args.get(idx + 1)?;
    let out = args.get(idx + 2)?;
    if req.trim().is_empty() || out.trim().is_empty() {
        return None;
    }
    Some((PathBuf::from(req), PathBuf::from(out)))
}

const PROTECTED_STARTUP_PATTERNS: &[&str] = &[
    "securityhealth",
    "windowsdefender",
    "msascuil",
    "rtkauduservice",
    "realtek",
    "igfx",
    "hkcmd",
    "nvbackend",
    "nvcontainer",
    "amdrsserv",
    "ctfmon",
    "explorer.exe",
    "kestrel",
    "windows\\system32\\securityhealth",
];

const HIGH_IMPACT_STARTUP_PATTERNS: &[&str] = &[
    "discord",
    "steam",
    "epicgameslauncher",
    "spotify",
    "teams",
    "slack",
    "adobe",
    "creative cloud",
    "docker",
    "postman",
    "riotclient",
    "battle.net",
    "zalo",
    "telegram",
    "chrome",
    "msedge",
    "brave",
    "opera",
    "notion",
    "figma",
    "obs64",
];

const MEDIUM_IMPACT_STARTUP_PATTERNS: &[&str] = &[
    "onedrive",
    "dropbox",
    "googledrive",
    "icloud",
    "updater",
    "update.exe",
    "logi",
    "razer",
    "corsair",
    "armoury",
    "vanguard",
    "geforce",
    "skype",
    "viber",
];

/// Protects core Windows security, audio/GPU drivers, and Kestrel itself from accidental disabling.
pub fn is_protected_startup_app(name: &str, command: &str) -> bool {
    let combined = format!(
        "{} {}",
        name.to_ascii_lowercase(),
        command.to_ascii_lowercase()
    );
    PROTECTED_STARTUP_PATTERNS
        .iter()
        .any(|pat| combined.contains(pat))
}

/// Estimates boot impact of a startup app based on known heavyweight runtimes/launchers.
pub fn classify_startup_impact(name: &str, command: &str) -> StartupImpact {
    let combined = format!(
        "{} {}",
        name.to_ascii_lowercase(),
        command.to_ascii_lowercase()
    );
    if HIGH_IMPACT_STARTUP_PATTERNS
        .iter()
        .any(|pat| combined.contains(pat))
    {
        return StartupImpact::High;
    }
    if MEDIUM_IMPACT_STARTUP_PATTERNS
        .iter()
        .any(|pat| combined.contains(pat))
    {
        return StartupImpact::Medium;
    }
    StartupImpact::Low
}

/// Decodes Windows' `StartupApproved\Run` 12-byte `REG_BINARY` flag.
/// Per Windows Task Manager semantics: an even first byte (`0x02`, `0x06`, `0x00`) means enabled;
/// an odd first byte (`0x03`, `0x07`, `0x01`) means disabled by user/policy.
#[cfg(any(target_os = "windows", test))]
pub fn is_startup_approved_disabled(raw: &[u8]) -> bool {
    raw.first().is_some_and(|byte| byte % 2 == 1)
}

/// Encodes a reversible 12-byte `StartupApproved\Run` `REG_BINARY` payload.
#[cfg(any(target_os = "windows", test))]
pub fn encode_startup_approved_bytes(enabled: bool) -> [u8; 12] {
    let mut bytes = [0u8; 12];
    bytes[0] = if enabled { 0x02 } else { 0x03 };
    bytes
}

/// Converts an IPv4 CIDR prefix length (`0..=32`) into a dotted-decimal subnet mask
/// (e.g. `24` -> `"255.255.255.0"`).
#[cfg(any(target_os = "windows", test))]
pub fn prefix_len_to_ipv4_mask(prefix_len: u8) -> String {
    let clamped = prefix_len.min(32);
    let mask: u32 = if clamped == 0 {
        0
    } else {
        !0u32 << (32 - u32::from(clamped))
    };
    let octets = mask.to_be_bytes();
    format!("{}.{}.{}.{}", octets[0], octets[1], octets[2], octets[3])
}

/// Computes a transparent 0..=100 overall PC health score across all 6 diagnostic pillars.
pub fn compute_health_score(
    pc: &PcHealthSummary,
    network: &NetworkHealthSummary,
    space_cleanup: &DeepCleanScanResult,
    startup_apps: &[StartupAppItem],
    broken_shortcuts: &BrokenShortcutScanResult,
    security: &SecurityHealthSummary,
) -> u8 {
    let mut score: i32 = 100;

    if pc.memory_percent >= 85.0 {
        score -= 14;
    } else if pc.memory_percent >= 75.0 {
        score -= 7;
    }

    let gib = 1024_u64 * 1024 * 1024;
    if pc.drive_total_bytes > 0 {
        if pc.drive_free_bytes < 10 * gib || pc.drive_used_percent >= 92.0 {
            score -= 18;
        } else if pc.drive_free_bytes < 20 * gib || pc.drive_used_percent >= 85.0 {
            score -= 10;
        }
    }
    if pc.pending_reboot {
        score -= 4;
    }

    if !network.connected {
        score -= 18;
    } else {
        if !network.dns_ok {
            score -= 12;
        }
        if network.latency_ms.is_some_and(|ms| ms > 180) {
            score -= 6;
        }
        if network.proxy_enabled {
            score -= 4;
        }
    }

    let safe_junk_bytes: u64 = space_cleanup
        .targets
        .iter()
        .filter(|t| t.recommended_checked)
        .map(|t| t.size_bytes)
        .sum();
    if safe_junk_bytes >= 2 * gib {
        score -= 14;
    } else if safe_junk_bytes >= 500 * 1024 * 1024 {
        score -= 8;
    } else if safe_junk_bytes >= 100 * 1024 * 1024 {
        score -= 4;
    }

    let heavy_startup_count = startup_apps
        .iter()
        .filter(|app| app.enabled && !app.protected && app.impact == StartupImpact::High)
        .count() as i32;
    score -= (heavy_startup_count * 3).min(12);

    let broken_count = broken_shortcuts.items.len() as i32;
    if broken_count > 0 {
        score -= (broken_count * 2).min(6);
    }

    if security.status == HealthStatus::Warning {
        score -= 12;
    } else if security.status == HealthStatus::Attention {
        score -= 5;
    }

    score.clamp(15, 100) as u8
}

#[cfg(test)]
mod tests {
    use crate::cleaner::{DeepCleanScanResult, DriveSpaceInfo};
    use crate::uninstaller::BrokenShortcutScanResult;

    use super::{
        classify_startup_impact, compute_health_score, encode_startup_approved_bytes,
        is_protected_startup_app, is_startup_approved_disabled,
    };
    use crate::health::types::{
        HealthStatus, NetworkHealthSummary, PcHealthSummary, SecurityHealthSummary, StartupAppItem,
        StartupImpact,
    };

    #[test]
    fn decodes_and_encodes_windows_startup_approved_binary_flags() {
        let enabled_bytes = encode_startup_approved_bytes(true);
        assert!(!is_startup_approved_disabled(&enabled_bytes));

        let disabled_bytes = encode_startup_approved_bytes(false);
        assert!(is_startup_approved_disabled(&disabled_bytes));

        // 0x06 is Windows' alternate enabled flag, 0x07 is disabled.
        assert!(!is_startup_approved_disabled(&[0x06, 0, 0, 0]));
        assert!(is_startup_approved_disabled(&[0x07, 0, 0, 0]));
    }

    #[test]
    fn protects_system_security_and_classifies_heavy_launchers() {
        assert!(is_protected_startup_app(
            "SecurityHealth",
            r"%windir%\system32\SecurityHealthSystray.exe"
        ));
        assert!(is_protected_startup_app(
            "Kestrel",
            r"C:\Program Files\Kestrel\kestrel.exe"
        ));
        assert!(!is_protected_startup_app(
            "Discord",
            r"C:\Users\dev\AppData\Local\Discord\Update.exe"
        ));

        assert_eq!(
            classify_startup_impact("Discord", r"C:\Users\dev\AppData\Local\Discord\Update.exe"),
            StartupImpact::High
        );
        assert_eq!(
            classify_startup_impact("OneDrive", r"C:\Users\dev\OneDrive.exe"),
            StartupImpact::Medium
        );
        assert_eq!(
            classify_startup_impact("ShareX", r"C:\Program Files\ShareX\ShareX.exe"),
            StartupImpact::Low
        );
    }

    #[test]
    fn computes_deterministic_health_score() {
        let pc = PcHealthSummary {
            os_name: "Windows 11".to_string(),
            uptime_seconds: 7200,
            memory_percent: 88.0,
            memory_used_bytes: 14 * 1024 * 1024 * 1024,
            memory_total_bytes: 16 * 1024 * 1024 * 1024,
            drive_letter: "C:".to_string(),
            drive_used_percent: 60.0,
            drive_free_bytes: 120 * 1024 * 1024 * 1024,
            drive_total_bytes: 300 * 1024 * 1024 * 1024,
            pending_reboot: false,
            recommend_ram_boost: true,
            status: HealthStatus::Warning,
        };
        let net = NetworkHealthSummary {
            connected: true,
            latency_ms: Some(18),
            dns_ok: true,
            proxy_enabled: false,
            proxy_server: None,
            summary: "Online · 18 ms".to_string(),
            recommend_dns_flush: false,
            status: HealthStatus::Normal,
            adapter_name: Some("Intel(R) Ethernet Controller".to_string()),
            connection_type: Some("Ethernet".to_string()),
            ipv4_address: Some("192.168.1.5".to_string()),
            ipv6_address: None,
            subnet_mask: Some("255.255.255.0".to_string()),
            default_gateway: Some("192.168.1.1".to_string()),
            dns_servers: vec!["1.1.1.1".to_string()],
            link_speed_mbps: Some(1000),
        };
        assert_eq!(super::prefix_len_to_ipv4_mask(24), "255.255.255.0");
        assert_eq!(super::prefix_len_to_ipv4_mask(16), "255.255.0.0");
        assert_eq!(super::prefix_len_to_ipv4_mask(0), "0.0.0.0");
        assert_eq!(super::prefix_len_to_ipv4_mask(32), "255.255.255.255");
        let space = DeepCleanScanResult {
            targets: Vec::new(),
            total_reclaimable_bytes: 0,
            drive_info: Some(DriveSpaceInfo {
                drive_label: "C:".to_string(),
                total_bytes: 300 * 1024 * 1024 * 1024,
                free_bytes: 120 * 1024 * 1024 * 1024,
                used_bytes: 180 * 1024 * 1024 * 1024,
                used_percent: 60.0,
            }),
            elevated_scan: false,
            prefetch_mtimes: std::collections::HashMap::new(),
        };
        let startups = vec![StartupAppItem {
            id: "hkcu:Discord".to_string(),
            name: "Discord".to_string(),
            command: r"C:\Users\dev\Discord.exe".to_string(),
            scope: "HKCU".to_string(),
            registry_value_name: "Discord".to_string(),
            enabled: true,
            protected: false,
            impact: StartupImpact::High,
            toggleable: true,
        }];
        let shortcuts = BrokenShortcutScanResult {
            items: Vec::new(),
            scanned_count: 2,
            skipped_count: 0,
        };
        let security = SecurityHealthSummary {
            defender_realtime_enabled: Some(true),
            firewall_enabled: Some(true),
            summary: "Windows Defender & Firewall active".to_string(),
            status: HealthStatus::Normal,
        };

        // 100 - 14 (RAM >= 85%) - 3 (1 High startup) = 83
        let score = compute_health_score(&pc, &net, &space, &startups, &shortcuts, &security);
        assert_eq!(score, 83);
    }

    #[test]
    fn parses_elevated_startup_cli_arguments() {
        let args = vec![
            "kestrel.exe".to_string(),
            super::ELEVATED_STARTUP_FLAG.to_string(),
            r"C:\Temp\req.json".to_string(),
            r"C:\Temp\out.json".to_string(),
        ];
        let parsed = super::parse_elevated_startup_args(&args);
        assert_eq!(
            parsed,
            Some((
                std::path::PathBuf::from(r"C:\Temp\req.json"),
                std::path::PathBuf::from(r"C:\Temp\out.json")
            ))
        );
        assert_eq!(
            super::parse_elevated_startup_args(&["kestrel.exe".to_string()]),
            None
        );
    }
}
