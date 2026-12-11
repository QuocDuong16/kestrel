use std::fs;
use std::path::{Path, PathBuf};

use tracing::warn;

use super::types::PendingUninstallSession;

const MAX_PENDING_SESSIONS: usize = 12;

pub fn default_pending_sessions_path() -> PathBuf {
    dirs::data_local_dir()
        .or_else(dirs::home_dir)
        .unwrap_or_else(|| PathBuf::from("."))
        .join("kestrel")
        .join("pending_uninstalls.json")
}

pub fn load_pending_sessions_from(path: &Path) -> Vec<PendingUninstallSession> {
    let Ok(raw) = fs::read_to_string(path) else {
        return Vec::new();
    };
    let mut sessions: Vec<PendingUninstallSession> = serde_json::from_str(&raw).unwrap_or_default();
    sessions.sort_by_key(|s| std::cmp::Reverse(s.started_at_ms));
    sessions.truncate(MAX_PENDING_SESSIONS);
    sessions
}

pub fn save_pending_sessions_to(
    path: &Path,
    sessions: &[PendingUninstallSession],
) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|err| format!("failed to create pending sessions directory: {err}"))?;
    }
    let payload = serde_json::to_string_pretty(sessions)
        .map_err(|err| format!("failed to serialize pending uninstall sessions: {err}"))?;
    let tmp_path = path.with_extension("json.tmp");
    fs::write(&tmp_path, payload)
        .map_err(|err| format!("failed to write pending sessions temp file: {err}"))?;
    fs::rename(&tmp_path, path)
        .map_err(|err| format!("failed to replace pending sessions file: {err}"))?;
    Ok(())
}

pub fn list_pending_sessions() -> Vec<PendingUninstallSession> {
    load_pending_sessions_from(&default_pending_sessions_path())
}

pub fn upsert_pending_session(
    session: PendingUninstallSession,
) -> Result<Vec<PendingUninstallSession>, String> {
    let path = default_pending_sessions_path();
    let mut sessions = load_pending_sessions_from(&path);
    sessions.retain(|existing| existing.id != session.id && existing.app.id != session.app.id);
    sessions.insert(0, session);
    sessions.truncate(MAX_PENDING_SESSIONS);
    save_pending_sessions_to(&path, &sessions)?;
    Ok(sessions)
}

pub fn remove_pending_session(id: &str) -> Result<Vec<PendingUninstallSession>, String> {
    let path = default_pending_sessions_path();
    let mut sessions = load_pending_sessions_from(&path);
    let before = sessions.len();
    sessions.retain(|existing| existing.id != id && existing.app.id != id);
    if sessions.len() != before
        && let Err(err) = save_pending_sessions_to(&path, &sessions)
    {
        warn!(error = %err, "failed to save pending uninstall sessions after removal");
        return Err(err);
    }
    Ok(sessions)
}

#[cfg(test)]
mod tests {
    use std::fs;

    use uuid::Uuid;

    use super::{load_pending_sessions_from, save_pending_sessions_to};
    use crate::uninstaller::types::{
        InstalledApp, PendingUninstallSession, RegistryHive, ScanMode,
    };

    #[test]
    fn persists_and_reloads_pending_uninstall_sessions_across_reboots() {
        let dir = std::env::temp_dir().join(format!("kestrel-pending-{}", Uuid::new_v4()));
        let file = dir.join("pending_uninstalls.json");

        let session = PendingUninstallSession {
            id: "sess-1".to_string(),
            app: InstalledApp {
                id: r"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\OpenCode"
                    .to_string(),
                display_name: "OpenCode 2.4.3".to_string(),
                publisher: Some("OpenCode".to_string()),
                display_version: Some("2.4.3".to_string()),
                install_location: Some(
                    r"C:\Users\niand\AppData\Local\Programs\ai.opencode.desktop".to_string(),
                ),
                uninstall_string: Some(
                    r#""C:\Users\niand\AppData\Local\Programs\ai.opencode.desktop\Uninstall OpenCode.exe""#
                        .to_string(),
                ),
                quiet_uninstall_string: None,
                estimated_size_kb: 890_000,
                install_date: Some("20261130".to_string()),
                registry_key_path:
                    r"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\OpenCode"
                        .to_string(),
                hive: RegistryHive::Hklm,
                architecture: "64-bit".to_string(),
                url_info_about: Some("https://opencode.ai".to_string()),
                display_icon: None,
                icon_data_url: None,
                package_full_name: None,
                package_family_name: None,
            },
            scan_mode: ScanMode::Moderate,
            restore_point_created: true,
            restore_point_note: "Restore point created".to_string(),
            started_at_ms: 123_456,
        };

        save_pending_sessions_to(&file, std::slice::from_ref(&session))
            .unwrap_or_else(|_| unreachable!());
        let reloaded = load_pending_sessions_from(&file);
        assert_eq!(reloaded.len(), 1);
        assert_eq!(reloaded[0].id, "sess-1");
        assert_eq!(reloaded[0].app.display_name, "OpenCode 2.4.3");
        assert_eq!(reloaded[0].scan_mode, ScanMode::Moderate);

        let _ = fs::remove_dir_all(&dir);
    }
}
