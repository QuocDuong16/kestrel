use std::sync::{LazyLock, Mutex};

use crate::cleaner::get_system_drive_info;
use crate::telemetry::sample_system_glance;

use super::rules::{classify_startup_impact, is_protected_startup_app};
use super::types::{
    HealthStatus, NetworkHealthSummary, PcHealthSummary, SecurityHealthSummary, StartupAppItem,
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

pub fn set_startup_app_enabled(id: &str, enabled: bool) -> Result<StartupAppItem, String> {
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
