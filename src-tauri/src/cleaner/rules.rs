use std::path::{Path, PathBuf};

/// Internal CLI flag used by Kestrel's one-shot elevated UAC system-junk cleaner helper.
/// Only static allowlisted target IDs are accepted — never arbitrary filesystem paths.
pub const ELEVATED_CLEANER_FLAG: &str = "--elevated-cleaner";

/// Internal CLI flag used by Kestrel's one-shot elevated UAC read-only scanner helper.
/// Strictly measures ONLY static allowlisted Windows System Junk folders and deletes nothing.
pub const ELEVATED_CLEANER_SCAN_FLAG: &str = "--elevated-cleaner-scan";

/// Never delete temp files created or modified within the last 15 minutes (protects active installers).
pub const MIN_TEMP_FILE_AGE_SECS: u64 = 15 * 60;

/// Only trim background user processes whose Working Set exceeds 80 MB.
#[cfg(any(target_os = "windows", test))]
pub const MIN_TRIM_WORKING_SET_BYTES: u64 = 80 * 1024 * 1024;

/// Static allowlist of Windows System Junk target IDs permitted for elevated cleanup.
/// Keeping this allowlist strictly static preserves Uninstaller's hard `C:\Windows` blocklist.
pub const ALLOWED_WINDOWS_SYSTEM_TARGETS: &[&str] = &[
    "win-temp",
    "win-update-cache",
    "win-delivery-opt",
    "win-wer",
    "win-prefetch",
    "win-cbs-logs",
    "win-minidump",
    "win-defender-history",
    "recycle-bin",
];

/// System, audio, shell, and Kestrel processes that must NEVER be trimmed by PC Boost.
#[cfg(any(target_os = "windows", test))]
const PROTECTED_TRIM_PROCESSES: &[&str] = &[
    "system",
    "registry",
    "memory compression",
    "smss.exe",
    "csrss.exe",
    "wininit.exe",
    "winlogon.exe",
    "services.exe",
    "lsass.exe",
    "svchost.exe",
    "dwm.exe",
    "explorer.exe",
    "audiodg.exe",
    "searchhost.exe",
    "shellexperiencehost.exe",
    "startmenuexperiencehost.exe",
    "textinputhost.exe",
    "ctfmon.exe",
    "msmpeng.exe",
    "securityhealthservice.exe",
    "kestrel.exe",
    "aria2c.exe",
    "yt-dlp.exe",
    "ffmpeg.exe",
];

pub fn parse_elevated_cleaner_args<I, S>(args: I) -> Option<(PathBuf, PathBuf)>
where
    I: IntoIterator<Item = S>,
    S: Into<String>,
{
    let collected: Vec<String> = args.into_iter().map(Into::into).collect();
    let idx = collected
        .iter()
        .position(|arg| arg == ELEVATED_CLEANER_FLAG)?;
    let req = collected.get(idx + 1)?.trim();
    let out = collected.get(idx + 2)?.trim();
    if req.is_empty() || out.is_empty() {
        return None;
    }
    Some((PathBuf::from(req), PathBuf::from(out)))
}

pub fn parse_elevated_cleaner_scan_args<I, S>(args: I) -> Option<PathBuf>
where
    I: IntoIterator<Item = S>,
    S: Into<String>,
{
    let collected: Vec<String> = args.into_iter().map(Into::into).collect();
    let idx = collected
        .iter()
        .position(|arg| arg == ELEVATED_CLEANER_SCAN_FLAG)?;
    let out = collected.get(idx + 1)?.trim();
    if out.is_empty() {
        return None;
    }
    Some(PathBuf::from(out))
}

pub fn is_allowed_elevated_target(target_id: &str) -> bool {
    ALLOWED_WINDOWS_SYSTEM_TARGETS.contains(&target_id)
}

pub fn is_temp_file_old_enough(age_secs: u64) -> bool {
    age_secs >= MIN_TEMP_FILE_AGE_SECS
}

/// Decides whether a process is eligible for selective background Working Set trimming.
#[cfg(any(target_os = "windows", test))]
pub fn should_trim_process(
    exe_name: &str,
    pid: u32,
    current_pid: u32,
    foreground_pid: Option<u32>,
    active_media_app: Option<&str>,
    working_set_bytes: u64,
) -> bool {
    if pid <= 4 || pid == current_pid || foreground_pid == Some(pid) {
        return false;
    }
    if working_set_bytes < MIN_TRIM_WORKING_SET_BYTES {
        return false;
    }
    let lower = exe_name.trim().to_ascii_lowercase();
    if lower.is_empty() || PROTECTED_TRIM_PROCESSES.contains(&lower.as_str()) {
        return false;
    }
    // Skip active audio/video player process reported by Windows SMTC so playback never stutters.
    if let Some(media_app) = active_media_app
        .map(str::trim)
        .filter(|s| s.len() >= 3)
        .map(str::to_ascii_lowercase)
    {
        let stem = lower.strip_suffix(".exe").unwrap_or(&lower);
        if stem == media_app || media_app.contains(stem) || stem.contains(&media_app) {
            return false;
        }
    }
    true
}

/// Returns `true` if a filename inside `%LocalAppData%\Microsoft\Windows\Explorer` is a safe
/// Explorer thumbnail/icon cache file (`thumbcache_*.db` or `iconcache_*.db`).
#[cfg(any(target_os = "windows", test))]
pub fn is_safe_thumbnail_cache_file(filename: &str) -> bool {
    let lower = filename.trim().to_ascii_lowercase();
    lower.ends_with(".db") && (lower.starts_with("thumbcache_") || lower.starts_with("iconcache_"))
}

/// Returns `true` if a filename inside `C:\Windows\Prefetch` is a safe `.pf` prefetch file.
/// Never touches `Layout.ini` or subfolders.
#[cfg(any(target_os = "windows", test))]
pub fn is_safe_prefetch_file(filename: &str) -> bool {
    let lower = filename.trim().to_ascii_lowercase();
    lower.ends_with(".pf") && lower.len() > 3
}

/// Returns `true` if a filename inside `C:\Windows\Logs\CBS` is a safe diagnostic log/cab archive.
#[cfg(any(target_os = "windows", test))]
pub fn is_safe_cbs_log_file(filename: &str) -> bool {
    let lower = filename.trim().to_ascii_lowercase();
    (lower.ends_with(".log") || lower.ends_with(".cab")) && lower.len() > 4
}

/// Returns `true` if a filename inside `C:\Windows\Minidump` is a crash dump (`.dmp`).
#[cfg(any(target_os = "windows", test))]
pub fn is_safe_minidump_file(filename: &str) -> bool {
    let lower = filename.trim().to_ascii_lowercase();
    lower.ends_with(".dmp") && lower.len() > 4
}

/// Discovers safe cache folders for both classic Win32 Spotify (`%LocalAppData%\Spotify`)
/// and Microsoft Store (MSIX) Spotify (`%LocalAppData%\Packages\SpotifyAB.SpotifyMusic_*`).
#[cfg(any(target_os = "windows", test))]
pub fn collect_spotify_cache_dirs(local_app_data: &Path) -> Vec<PathBuf> {
    let mut out = Vec::new();
    let classic = local_app_data.join("Spotify");
    for sub in ["Data", "Storage"] {
        let p = classic.join(sub);
        if p.is_dir() {
            out.push(p);
        }
    }

    let packages = local_app_data.join("Packages");
    if let Ok(entries) = std::fs::read_dir(packages) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if !name
                .to_ascii_lowercase()
                .starts_with("spotifyab.spotifymusic_")
            {
                continue;
            }
            let base = entry.path().join("LocalCache").join("Spotify");
            for sub in ["Data", "Storage"] {
                let p = base.join(sub);
                if p.is_dir() {
                    out.push(p);
                }
            }
        }
    }
    out
}

/// Discovers strictly safe temporary cache subdirectories (`TempState`, `AC\INetCache`)
/// across installed Microsoft Store (MSIX/UWP) apps under `%LocalAppData%\Packages`.
/// Never touches `LocalState`, `RoamingState`, or `Settings`.
#[cfg(any(target_os = "windows", test))]
pub fn collect_msix_package_temp_dirs(local_app_data: &Path) -> Vec<PathBuf> {
    let mut out = Vec::new();
    let packages = local_app_data.join("Packages");
    let Ok(entries) = std::fs::read_dir(packages) else {
        return out;
    };
    for entry in entries.flatten() {
        let pkg = entry.path();
        if !pkg.is_dir() {
            continue;
        }
        let temp_state = pkg.join("TempState");
        if temp_state.is_dir() {
            out.push(temp_state);
        }
        let inet_cache = pkg.join("AC").join("INetCache");
        if inet_cache.is_dir() {
            out.push(inet_cache);
        }
    }
    out
}

/// Discovers strictly safe cache subdirectories across ALL Chromium profiles (`Default`,
/// `Profile *`, `Guest Profile`, `System Profile`) and top-level GPU shader caches inside
/// `user_data_dir`. NEVER touches Cookies, Login Data, History, Bookmarks, or Extensions.
#[cfg(any(target_os = "windows", test))]
pub fn collect_chromium_profile_cache_dirs(user_data_dir: &Path) -> Vec<PathBuf> {
    if !user_data_dir.is_dir() {
        return Vec::new();
    }
    let mut dirs_out = Vec::new();

    // Top-level GPU shader, telemetry metrics & crash report caches shared across profiles
    for top in [
        "GrShaderCache",
        "ShaderCache",
        "GraphiteDawnCache",
        "BrowserMetrics",
        r"Crashpad\reports",
    ] {
        let p = user_data_dir.join(top.replace('\\', std::path::MAIN_SEPARATOR_STR));
        if p.is_dir() {
            dirs_out.push(p);
        }
    }

    // Per-profile safe cache subdirectories.
    // IMPORTANT: Never include `Service Worker\ScriptCache` or `Service Worker\Database` —
    // Chromium stores Manifest V3 extension service worker scripts (e.g. `background.js`) in
    // `ScriptCache` indexed by `Database`; deleting `ScriptCache` leaves dangling resource IDs
    // and breaks extensions with "Failed to load the script unexpectedly".
    const PROFILE_CACHE_SUBDIRS: &[&str] = &[
        r"Cache\Cache_Data",
        "Code Cache",
        "GPUCache",
        "DawnCache",
        "DawnGraphiteCache",
        "DawnWebGPUCache",
        "GrShaderCache",
        "Media Cache",
        r"Service Worker\CacheStorage",
    ];

    if let Ok(entries) = std::fs::read_dir(user_data_dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if !path.is_dir() {
                continue;
            }
            let name = entry.file_name().to_string_lossy().to_string();
            let is_profile = name == "Default"
                || name.starts_with("Profile ")
                || name == "Guest Profile"
                || name == "System Profile";
            if !is_profile {
                continue;
            }
            for sub in PROFILE_CACHE_SUBDIRS {
                let candidate = path.join(sub.replace('\\', std::path::MAIN_SEPARATOR_STR));
                if candidate.is_dir() {
                    dirs_out.push(candidate);
                }
            }
        }
    }

    dirs_out
}

/// Verifies whether `dir_path` is a genuine project build/dependency artifact directory by
/// requiring its matching project manifest (`Cargo.toml` or `package.json`) in the parent folder.
pub fn classify_dev_artifact_dir(dir_path: &Path) -> Option<&'static str> {
    let name = dir_path.file_name()?.to_str()?;
    let parent = dir_path.parent()?;
    match name {
        "target" if parent.join("Cargo.toml").is_file() => Some("rust-target"),
        "node_modules" if parent.join("package.json").is_file() => Some("node-modules"),
        ".next" if parent.join("package.json").is_file() => Some("next-cache"),
        "dist" if parent.join("package.json").is_file() => Some("dist-build"),
        _ => None,
    }
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use std::fs;

    use super::{
        ELEVATED_CLEANER_FLAG, ELEVATED_CLEANER_SCAN_FLAG, MIN_TEMP_FILE_AGE_SECS,
        MIN_TRIM_WORKING_SET_BYTES, classify_dev_artifact_dir, collect_chromium_profile_cache_dirs,
        collect_msix_package_temp_dirs, collect_spotify_cache_dirs, is_allowed_elevated_target,
        is_safe_cbs_log_file, is_safe_minidump_file, is_safe_prefetch_file,
        is_safe_thumbnail_cache_file, is_temp_file_old_enough, parse_elevated_cleaner_args,
        parse_elevated_cleaner_scan_args, should_trim_process,
    };

    #[test]
    fn selective_trim_skips_foreground_system_audio_and_small_processes() {
        let big = MIN_TRIM_WORKING_SET_BYTES + 20 * 1024 * 1024;
        let small = 30 * 1024 * 1024;

        // Eligible background Electron process
        assert!(should_trim_process(
            "Discord.exe",
            4200,
            1000,
            Some(9999),
            Some("Spotify"),
            big
        ));
        // Skip foreground app
        assert!(!should_trim_process(
            "Code.exe",
            9999,
            1000,
            Some(9999),
            None,
            big
        ));
        // Skip active media player
        assert!(!should_trim_process(
            "Spotify.exe",
            5100,
            1000,
            Some(9999),
            Some("Spotify"),
            big
        ));
        // Skip protected OS / Kestrel processes
        assert!(!should_trim_process(
            "explorer.exe",
            2200,
            1000,
            Some(9999),
            None,
            big
        ));
        assert!(!should_trim_process(
            "kestrel.exe",
            1000,
            1000,
            Some(9999),
            None,
            big
        ));
        // Skip small working set
        assert!(!should_trim_process(
            "Discord.exe",
            4200,
            1000,
            Some(9999),
            None,
            small
        ));
    }

    #[test]
    fn enforces_static_elevated_allowlist_and_temp_age_guard() {
        assert!(is_allowed_elevated_target("win-temp"));
        assert!(is_allowed_elevated_target("win-update-cache"));
        assert!(is_allowed_elevated_target("win-prefetch"));
        assert!(is_allowed_elevated_target("win-cbs-logs"));
        assert!(is_allowed_elevated_target("win-minidump"));
        assert!(is_allowed_elevated_target("win-defender-history"));
        assert!(is_allowed_elevated_target("recycle-bin"));
        assert!(!is_allowed_elevated_target("C:\\Windows\\System32"));
        assert!(!is_allowed_elevated_target("arbitrary-target"));

        assert!(!is_temp_file_old_enough(120));
        assert!(is_temp_file_old_enough(MIN_TEMP_FILE_AGE_SECS));

        let args = vec!["kestrel.exe", ELEVATED_CLEANER_FLAG, "req.json", "out.json"];
        assert!(parse_elevated_cleaner_args(args).is_some());

        let scan_args = vec!["kestrel.exe", ELEVATED_CLEANER_SCAN_FLAG, "scan-out.json"];
        assert_eq!(
            parse_elevated_cleaner_scan_args(scan_args),
            Some(std::path::PathBuf::from("scan-out.json"))
        );

        assert!(is_safe_prefetch_file("CHROME.EXE-1234ABCD.pf"));
        assert!(!is_safe_prefetch_file("Layout.ini"));
        assert!(is_safe_cbs_log_file("CbsPersist_20261214.cab"));
        assert!(is_safe_cbs_log_file("CBS.log"));
        assert!(!is_safe_cbs_log_file("important.dll"));
        assert!(is_safe_minidump_file("121426-12345-01.dmp"));
        assert!(!is_safe_minidump_file("readme.txt"));
    }

    #[test]
    fn classifies_dev_artifacts_only_when_project_manifest_is_sibling() {
        let root = std::env::temp_dir().join(format!("kestrel-devscan-{}", uuid::Uuid::new_v4()));
        let rust_proj = root.join("my-crate");
        let js_proj = root.join("my-web");
        let random_dir = root.join("random");

        fs::create_dir_all(rust_proj.join("target")).expect("rust target");
        fs::write(rust_proj.join("Cargo.toml"), "[package]").expect("cargo toml");
        fs::create_dir_all(js_proj.join("node_modules")).expect("node modules");
        fs::write(js_proj.join("package.json"), "{}").expect("package json");
        fs::create_dir_all(random_dir.join("target")).expect("random target");

        assert_eq!(
            classify_dev_artifact_dir(&rust_proj.join("target")),
            Some("rust-target")
        );
        assert_eq!(
            classify_dev_artifact_dir(&js_proj.join("node_modules")),
            Some("node-modules")
        );
        // Folder named `target` without Cargo.toml must NEVER be flagged!
        assert_eq!(classify_dev_artifact_dir(&random_dir.join("target")), None);

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn collects_multi_profile_chromium_caches_without_touching_cookies_or_logins() {
        let root = std::env::temp_dir().join(format!("kestrel-chrome-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(root.join("Default").join("Cache").join("Cache_Data")).expect("def");
        fs::create_dir_all(root.join("Default").join("Network")).expect("net");
        fs::write(root.join("Default").join("Network").join("Cookies"), b"c").expect("cookies");
        fs::write(root.join("Default").join("Login Data"), b"l").expect("login");
        fs::create_dir_all(
            root.join("Profile 1")
                .join("Service Worker")
                .join("CacheStorage"),
        )
        .expect("p1 sw");
        fs::create_dir_all(
            root.join("Profile 1")
                .join("Service Worker")
                .join("ScriptCache"),
        )
        .expect("p1 sw scriptcache");
        fs::create_dir_all(
            root.join("Profile 1")
                .join("Service Worker")
                .join("Database"),
        )
        .expect("p1 sw db");
        fs::create_dir_all(root.join("Profile 2").join("Code Cache")).expect("p2 cc");
        fs::create_dir_all(root.join("GrShaderCache")).expect("shader");

        let found = collect_chromium_profile_cache_dirs(&root);
        let strs: Vec<String> = found.iter().map(|p| p.display().to_string()).collect();

        assert!(strs.iter().any(|s| s.contains("Cache_Data")));
        assert!(
            strs.iter()
                .any(|s| s.contains("Profile 1") && s.contains("CacheStorage"))
        );
        assert!(
            strs.iter()
                .any(|s| s.contains("Profile 2") && s.contains("Code Cache"))
        );
        assert!(strs.iter().any(|s| s.contains("GrShaderCache")));
        assert!(!strs.iter().any(|s| {
            s.contains("Cookies")
                || s.contains("Login")
                || s.contains("Network")
                || s.contains("ScriptCache")
                || s.contains("Database")
        }));

        assert!(is_safe_thumbnail_cache_file("thumbcache_256.db"));
        assert!(is_safe_thumbnail_cache_file("iconcache_96.db"));
        assert!(!is_safe_thumbnail_cache_file("desktop.ini"));
        assert!(!is_safe_thumbnail_cache_file("important.db"));

        // Spotify MSIX + Store app TempState discovery
        let local = std::env::temp_dir().join(format!("kestrel-msix-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(
            local.join("Packages/SpotifyAB.SpotifyMusic_zpdnekdrzrea0/LocalCache/Spotify/Data"),
        )
        .expect("spotify msix");
        fs::create_dir_all(local.join("Packages/Contoso.App_123/TempState")).expect("tempstate");
        fs::create_dir_all(local.join("Packages/Contoso.App_123/LocalState")).expect("localstate");
        fs::create_dir_all(local.join("Packages/Contoso.App_123/AC/INetCache")).expect("inet");

        let spotify_dirs = collect_spotify_cache_dirs(&local);
        assert_eq!(spotify_dirs.len(), 1);
        assert!(spotify_dirs[0].ends_with("Data"));

        let msix_temps = collect_msix_package_temp_dirs(&local);
        assert_eq!(msix_temps.len(), 2);
        assert!(msix_temps.iter().all(|p| !p.ends_with("LocalState")));

        let _ = fs::remove_dir_all(&local);
        let _ = fs::remove_dir_all(&root);
    }
}
