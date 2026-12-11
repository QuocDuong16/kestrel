use std::path::{Path, PathBuf};

/// Internal CLI flag used by Kestrel's one-shot elevated UAC system-junk cleaner helper.
/// Only static allowlisted target IDs are accepted — never arbitrary filesystem paths.
pub const ELEVATED_CLEANER_FLAG: &str = "--elevated-cleaner";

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
        ELEVATED_CLEANER_FLAG, MIN_TEMP_FILE_AGE_SECS, MIN_TRIM_WORKING_SET_BYTES,
        classify_dev_artifact_dir, is_allowed_elevated_target, is_temp_file_old_enough,
        parse_elevated_cleaner_args, should_trim_process,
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
        assert!(is_allowed_elevated_target("recycle-bin"));
        assert!(!is_allowed_elevated_target("C:\\Windows\\System32"));
        assert!(!is_allowed_elevated_target("arbitrary-target"));

        assert!(!is_temp_file_old_enough(120));
        assert!(is_temp_file_old_enough(MIN_TEMP_FILE_AGE_SECS));

        let args = vec!["kestrel.exe", ELEVATED_CLEANER_FLAG, "req.json", "out.json"];
        assert!(parse_elevated_cleaner_args(args).is_some());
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
}
