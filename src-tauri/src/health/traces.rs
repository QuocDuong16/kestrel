#[cfg(any(target_os = "windows", test))]
use std::fs;
#[cfg(any(target_os = "windows", test))]
use std::path::{Path, PathBuf};
#[cfg(any(target_os = "windows", test))]
use std::time::{SystemTime, UNIX_EPOCH};

#[cfg(any(target_os = "windows", test))]
use crate::cleaner::rules::is_temp_file_old_enough;

/// Static allowlist of opt-in Usage Trace target IDs.
/// Every trace defaults to UNCHECKED in the UI and never touches passwords, cookies, or bookmarks.
pub const ALLOWED_USAGE_TRACE_IDS: &[&str] = &[
    "trace-recent-access",
    "trace-clipboard",
    "trace-event-etl",
    "trace-chrome-history",
    "trace-chrome-session",
];

pub fn is_allowed_usage_trace_id(id: &str) -> bool {
    ALLOWED_USAGE_TRACE_IDS.contains(&id)
}

/// Counts and measures `.lnk` and JumpList files inside `%AppData%\Microsoft\Windows\Recent`.
#[cfg(any(target_os = "windows", test))]
pub fn measure_recent_access_dir(recent_dir: &Path) -> (usize, u64) {
    let mut count = 0usize;
    let mut bytes = 0u64;
    for dir in [
        recent_dir.to_path_buf(),
        recent_dir.join("AutomaticDestinations"),
        recent_dir.join("CustomDestinations"),
    ] {
        let Ok(entries) = fs::read_dir(dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let Ok(meta) = entry.metadata() else {
                continue;
            };
            if !meta.is_file() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
            if name == "desktop.ini" {
                continue;
            }
            count += 1;
            bytes = bytes.saturating_add(meta.len());
        }
    }
    (count, bytes)
}

#[cfg(any(target_os = "windows", test))]
pub fn clean_recent_access_dir(recent_dir: &Path) -> (usize, u64) {
    let mut deleted = 0usize;
    let mut freed = 0u64;
    for dir in [
        recent_dir.to_path_buf(),
        recent_dir.join("AutomaticDestinations"),
        recent_dir.join("CustomDestinations"),
    ] {
        let Ok(entries) = fs::read_dir(dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let Ok(meta) = entry.metadata() else {
                continue;
            };
            if !meta.is_file() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
            if name == "desktop.ini" {
                continue;
            }
            let len = meta.len();
            if fs::remove_file(entry.path()).is_ok() {
                deleted += 1;
                freed = freed.saturating_add(len);
            }
        }
    }
    (deleted, freed)
}

/// Collects user-owned `.etl` diagnostic trace logs older than 15 minutes from safe user folders.
#[cfg(any(target_os = "windows", test))]
pub fn collect_user_etl_trace_files(dirs: &[PathBuf]) -> Vec<(PathBuf, u64)> {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let mut out = Vec::new();
    for dir in dirs {
        let Ok(entries) = fs::read_dir(dir) else {
            continue;
        };
        for entry in entries.flatten().take(1024) {
            let Ok(meta) = entry.metadata() else {
                continue;
            };
            if !meta.is_file() {
                continue;
            }
            let lower = entry.file_name().to_string_lossy().to_ascii_lowercase();
            if !lower.ends_with(".etl") {
                continue;
            }
            let age = meta
                .modified()
                .ok()
                .and_then(|m| m.duration_since(UNIX_EPOCH).ok())
                .map(|d| now.saturating_sub(d.as_secs()))
                .unwrap_or(0);
            if is_temp_file_old_enough(age) {
                out.push((entry.path(), meta.len()));
            }
        }
    }
    out
}

/// Collects strictly history files (`History`, `History-journal`, `Visited Links`, `Top Sites`)
/// across all Chromium profiles (`Default`, `Profile *`). Never touches Cookies, Login Data,
/// or Bookmarks.
#[cfg(any(target_os = "windows", test))]
pub fn collect_chromium_history_files(user_data_dirs: &[PathBuf]) -> Vec<(PathBuf, u64)> {
    const HISTORY_FILES: &[&str] = &[
        "History",
        "History-journal",
        "Visited Links",
        "Top Sites",
        "Top Sites-journal",
    ];
    let mut out = Vec::new();
    for ud in user_data_dirs {
        let Ok(entries) = fs::read_dir(ud) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_dir() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            if name != "Default" && !name.starts_with("Profile ") {
                continue;
            }
            for fname in HISTORY_FILES {
                let candidate = path.join(fname);
                if let Ok(meta) = fs::metadata(&candidate)
                    && meta.is_file()
                {
                    out.push((candidate, meta.len()));
                }
            }
        }
    }
    out
}

/// Collects saved tab-restore session files (`Sessions\Session_*`, `Sessions\Tabs_*`)
/// across all Chromium profiles.
#[cfg(any(target_os = "windows", test))]
pub fn collect_chromium_session_files(user_data_dirs: &[PathBuf]) -> Vec<(PathBuf, u64)> {
    let mut out = Vec::new();
    for ud in user_data_dirs {
        let Ok(entries) = fs::read_dir(ud) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_dir() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            if name != "Default" && !name.starts_with("Profile ") {
                continue;
            }
            let sessions_dir = path.join("Sessions");
            let Ok(sess_entries) = fs::read_dir(sessions_dir) else {
                continue;
            };
            for sess in sess_entries.flatten() {
                let Ok(meta) = sess.metadata() else {
                    continue;
                };
                if !meta.is_file() {
                    continue;
                }
                let fname = sess.file_name().to_string_lossy().to_string();
                if fname.starts_with("Session_") || fname.starts_with("Tabs_") {
                    out.push((sess.path(), meta.len()));
                }
            }
        }
    }
    out
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use std::fs;

    use uuid::Uuid;

    use super::{
        clean_recent_access_dir, collect_chromium_history_files, collect_chromium_session_files,
        collect_user_etl_trace_files, is_allowed_usage_trace_id, measure_recent_access_dir,
    };

    #[test]
    fn enforces_trace_allowlist_and_cleans_recent_and_browser_traces_safely() {
        assert!(is_allowed_usage_trace_id("trace-recent-access"));
        assert!(is_allowed_usage_trace_id("trace-clipboard"));
        assert!(is_allowed_usage_trace_id("trace-chrome-history"));
        assert!(!is_allowed_usage_trace_id("C:\\Windows\\System32"));

        let root = std::env::temp_dir().join(format!("kestrel-traces-{}", Uuid::new_v4()));
        let recent = root.join("Recent");
        fs::create_dir_all(recent.join("AutomaticDestinations")).expect("recent");
        fs::write(recent.join("doc.lnk"), b"shortcut").expect("lnk");
        fs::write(recent.join("desktop.ini"), b"keep").expect("ini");
        fs::write(
            recent.join("AutomaticDestinations/abc.automaticDestinations-ms"),
            b"jump",
        )
        .expect("jump");

        let (count, bytes) = measure_recent_access_dir(&recent);
        assert_eq!(count, 2);
        assert_eq!(bytes, 12);

        let (deleted, freed) = clean_recent_access_dir(&recent);
        assert_eq!(deleted, 2);
        assert_eq!(freed, 12);
        assert!(recent.join("desktop.ini").exists());

        let ud = root.join("User Data");
        fs::create_dir_all(ud.join("Default/Sessions")).expect("sessions");
        fs::write(ud.join("Default/History"), b"hist").expect("hist");
        fs::write(ud.join("Default/Login Data"), b"secret").expect("login");
        fs::write(ud.join("Default/Cookies"), b"cookie").expect("cookie");
        fs::write(ud.join("Default/Sessions/Session_123"), b"sess").expect("sess");

        let hist_files = collect_chromium_history_files(std::slice::from_ref(&ud));
        assert_eq!(hist_files.len(), 1);
        assert!(hist_files[0].0.ends_with("History"));

        let sess_files = collect_chromium_session_files(std::slice::from_ref(&ud));
        assert_eq!(sess_files.len(), 1);
        assert!(sess_files[0].0.ends_with("Session_123"));

        // Fresh .etl files (< 15 min old) must be skipped by the age guard.
        fs::write(root.join("fresh.etl"), b"etl").expect("etl");
        assert!(collect_user_etl_trace_files(std::slice::from_ref(&root)).is_empty());

        let _ = fs::remove_dir_all(&root);
    }
}
