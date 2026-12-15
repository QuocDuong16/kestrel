use std::collections::HashMap;
use std::path::Path;
use std::time::UNIX_EPOCH;

use crate::uninstaller::InstalledApp;

use super::types::UnusedAppSuggestion;

/// Suggest apps unused for at least 30 days.
pub const UNUSED_APP_MIN_DAYS: u64 = 30;
const SECS_PER_DAY: u64 = 86_400;
const MAX_UNUSED_SUGGESTIONS: usize = 8;

/// Difference in seconds between Windows FILETIME epoch (1601-01-01) and Unix epoch (1970-01-01).
const WINDOWS_TO_UNIX_EPOCH_SECS: u64 = 11_644_473_600;

const EXCLUDED_APP_PATTERNS: &[&str] = &[
    // Windows / Microsoft core runtimes & SDKs
    "microsoft visual c++",
    "microsoft .net",
    "windows sdk",
    "windows software development kit",
    "windows driver",
    "windows app runtime",
    "windows subsystem for linux",
    "microsoft edge webview2",
    "microsoft update health",
    "microsoft windows desktop runtime",
    "microsoft asp.net",
    "microsoft gameinput",
    "gaming services",
    "hevc video extension",
    "av1 video extension",
    "vp9 video extension",
    "web media extension",
    // Hardware, GPU, audio, network drivers & vendor suites
    "nvidia graphics",
    "nvidia physx",
    "nvidia hd audio",
    "nvidia frameview",
    "nvidia app",
    "nvidia control panel",
    "nvidia broadcast",
    "amd chipset",
    "amd software",
    "amd radeon",
    "amd adrenalin",
    "realtek",
    "intel management engine",
    "intel graphics",
    "intel wireless",
    "intel serial io",
    "intel rapid storage",
    "intel chipset",
    "intel bluetooth",
    "intel network",
    "killer ",
    "dolby ",
    "nahimic",
    "synaptics",
    "vulkan run time",
    "openal",
    "directx",
    // Game companion services & anti-cheat
    "epic online services",
    "steamworks common redistributables",
    "rockstar games social club",
    "easyanticheat",
    "battleye",
    "riot vanguard",
    // CLI tools & developer runtimes/toolchains (never tracked by Windows UserAssist)
    "node.js",
    "nodejs",
    "python ",
    "python launcher",
    "pypy",
    "anaconda",
    "miniconda",
    "openjdk",
    "java se",
    "java(tm)",
    "java ",
    "temurin",
    "corretto",
    "azul zulu",
    "go programming language",
    "rustup",
    "llvm",
    "cmake",
    "mingw",
    "msys2",
    "cygwin",
    "strawberry perl",
    "activeperl",
    "openssl",
    "openssh",
    "powershell",
    "windows terminal",
    "github cli",
    "aws cli",
    "azure cli",
    "google cloud sdk",
    "android sdk",
    "build tools",
    "wix toolset",
    "nvm for windows",
    "scoop",
    "chocolatey",
    "composer",
    "kestrel",
];

/// Exact or version-prefixed CLI/toolchain names that are only run from terminals or IDEs.
const EXCLUDED_EXACT_OR_PREFIX_CLI: &[&str] = &[
    "git",
    "node",
    "python",
    "ruby",
    "perl",
    "php",
    "go",
    "rust",
    "cargo",
    "jdk",
    "jre",
    "bun",
    "deno",
    "pnpm",
    "yarn",
    "npm",
    "mise",
    "volta",
    "fnm",
    "kubectl",
    "helm",
    "terraform",
    "gradle",
    "maven",
    "ffmpeg",
];

fn normalize_app_name(raw: &str) -> String {
    let lowered = raw
        .trim()
        .replace(['®', '™', '©'], " ")
        .to_ascii_lowercase()
        .replace("(r)", " ")
        .replace("(tm)", " ");
    lowered.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Decodes ROT13-obfuscated registry value names stored under Windows `Explorer\UserAssist`.
pub fn decode_rot13(input: &str) -> String {
    input
        .chars()
        .map(|ch| match ch {
            'a'..='m' | 'A'..='M' => ((ch as u8) + 13) as char,
            'n'..='z' | 'N'..='Z' => ((ch as u8) - 13) as char,
            _ => ch,
        })
        .collect()
}

/// Converts a 64-bit Windows `FILETIME` (100-nanosecond ticks since 1601-01-01 UTC)
/// into Unix epoch seconds. Returns `None` for zero or pre-1970 values.
pub fn filetime_to_unix_secs(filetime: u64) -> Option<u64> {
    if filetime == 0 {
        return None;
    }
    let total_secs = filetime / 10_000_000;
    total_secs.checked_sub(WINDOWS_TO_UNIX_EPOCH_SECS)
}

/// Extracts the last-execution Unix timestamp from a Windows 7/10/11 `UserAssist` v5 `REG_BINARY`
/// blob (72 bytes, `FILETIME` little-endian `u64` at byte offset `60..68`).
#[cfg(any(target_os = "windows", test))]
pub fn parse_user_assist_last_run_secs(raw: &[u8]) -> Option<u64> {
    if raw.len() < 68 {
        return None;
    }
    let bytes: [u8; 8] = raw[60..68].try_into().ok()?;
    let ft = u64::from_le_bytes(bytes);
    filetime_to_unix_secs(ft)
}

/// Parses a Registry `InstallDate` (`YYYYMMDD`) into approximate Unix epoch seconds (00:00 UTC).
pub fn parse_registry_install_date(raw: &str) -> Option<u64> {
    let trimmed = raw.trim();
    if trimmed.len() != 8 || !trimmed.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let year: i64 = trimmed[0..4].parse().ok()?;
    let month: i64 = trimmed[4..6].parse().ok()?;
    let day: i64 = trimmed[6..8].parse().ok()?;
    if !(1990..=2100).contains(&year) || !(1..=12).contains(&month) || !(1..=31).contains(&day) {
        return None;
    }
    // Howard Hinnant's civil-from-days inverse (exact Gregorian day count since 1970-01-01).
    let y = if month <= 2 { year - 1 } else { year };
    let era = y.div_euclid(400);
    let yoe = y - era * 400;
    let m = month;
    let doy = (153 * (m + if m > 2 { -3 } else { 9 }) + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    u64::try_from(days).ok().map(|d| d * SECS_PER_DAY)
}

/// Filters out Windows components, runtimes, redistributables, hardware drivers, CLI toolchains,
/// and Kestrel itself.
pub fn is_system_or_runtime_app(display_name: &str, publisher: Option<&str>) -> bool {
    let lower_name = normalize_app_name(display_name);
    if lower_name.is_empty() {
        return true;
    }
    if EXCLUDED_APP_PATTERNS
        .iter()
        .any(|pat| lower_name.contains(pat))
    {
        return true;
    }
    if EXCLUDED_EXACT_OR_PREFIX_CLI.iter().any(|cli| {
        lower_name == *cli
            || lower_name
                .strip_prefix(cli)
                .is_some_and(|rest| rest.starts_with(' ') || rest.starts_with(" version"))
    }) {
        return true;
    }
    if lower_name.contains("redistributable")
        || lower_name.contains("runtime")
        || lower_name.contains("driver package")
        || lower_name.contains("graphics software")
        || lower_name.contains("toolchain")
        || lower_name.contains("command line")
        || lower_name.contains("command-line")
    {
        return true;
    }
    if let Some(pub_str) = publisher {
        let lower_pub = normalize_app_name(pub_str);
        if lower_pub == "microsoft corporation"
            && (lower_name.starts_with("microsoft ")
                && (lower_name.contains("sdk")
                    || lower_name.contains("targeting pack")
                    || lower_name.contains("tools")
                    || lower_name.contains("webview")))
        {
            return true;
        }
        if lower_pub == "python software foundation"
            || lower_pub == "node.js foundation"
            || lower_pub == "openjs foundation"
            || lower_pub == "the git development community"
        {
            return true;
        }
    }
    false
}

/// Normalizes an executable stem (lowercase filename without `.exe`) for signal matching.
pub fn extract_exe_stem(raw_path: &str) -> Option<String> {
    let cleaned = raw_path
        .trim()
        .split(',')
        .next()
        .unwrap_or("")
        .trim()
        .trim_matches('"')
        .trim();
    if cleaned.is_empty() {
        return None;
    }
    let file = cleaned
        .rsplit(['\\', '/'])
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    if file.ends_with(".exe") && file.len() > 4 {
        let stem = file.trim_end_matches(".exe").to_string();
        if stem.len() >= 3
            && !matches!(
                stem.as_str(),
                "unins000"
                    | "uninstall"
                    | "uninst"
                    | "setup"
                    | "msiexec"
                    | "update"
                    | "updater"
                    | "helper"
            )
        {
            return Some(stem);
        }
    }
    None
}

fn scan_dir_for_exes(dir: &Path, stems: &mut Vec<String>, latest: &mut Option<u64>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten().take(48) {
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        if !meta.is_file() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        if let Some(stem) = extract_exe_stem(&name) {
            stems.push(stem);
            if let Ok(modified) = meta.modified()
                && let Ok(secs) = modified.duration_since(UNIX_EPOCH).map(|d| d.as_secs())
            {
                *latest = Some(latest.map_or(secs, |prev| prev.max(secs)));
            }
        }
    }
}

fn dir_latest_exe_mtime_secs(install_dir: &Path) -> (Vec<String>, Option<u64>) {
    let mut stems = Vec::new();
    let mut latest: Option<u64> = None;
    scan_dir_for_exes(install_dir, &mut stems, &mut latest);
    for sub in ["bin", "cmd"] {
        let sub_dir = install_dir.join(sub);
        if sub_dir.is_dir() {
            scan_dir_for_exes(&sub_dir, &mut stems, &mut latest);
        }
    }
    (stems, latest)
}

/// Ranks user-installed applications unused for `>= UNUSED_APP_MIN_DAYS` using three read-only
/// signals: `UserAssist` Registry timestamps, `Prefetch` `.pf` timestamps, and install/binary age.
pub fn compute_unused_suggestions(
    apps: &[InstalledApp],
    user_assist_by_stem: &HashMap<String, u64>,
    prefetch_by_stem: &HashMap<String, u64>,
    now_secs: u64,
) -> Vec<UnusedAppSuggestion> {
    let threshold_secs = UNUSED_APP_MIN_DAYS * SECS_PER_DAY;
    let mut suggestions = Vec::new();

    for app in apps {
        if app.uninstall_string.is_none() && app.quiet_uninstall_string.is_none() {
            continue;
        }
        if is_system_or_runtime_app(&app.display_name, app.publisher.as_deref()) {
            continue;
        }
        let estimated_bytes = app.estimated_size_kb.saturating_mul(1024);
        if estimated_bytes < 2 * 1024 * 1024 {
            // Skip tiny metadata-only entries (< 2 MB) to keep suggestions genuinely useful.
            continue;
        }

        let install_secs = app
            .install_date
            .as_deref()
            .and_then(parse_registry_install_date);

        // Never suggest apps installed within the last 30 days.
        if let Some(inst) = install_secs
            && now_secs.saturating_sub(inst) < threshold_secs
        {
            continue;
        }

        let mut candidate_stems = Vec::new();
        if let Some(icon) = app.display_icon.as_deref()
            && let Some(stem) = extract_exe_stem(icon)
        {
            candidate_stems.push(stem);
        }
        let mut dir_mtime_secs: Option<u64> = None;
        if let Some(loc) = app.install_location.as_deref() {
            let p = Path::new(loc);
            if p.is_dir() {
                let (dir_stems, mtime) = dir_latest_exe_mtime_secs(p);
                candidate_stems.extend(dir_stems);
                dir_mtime_secs = mtime;
            }
        }
        // Fallback: first alphanumeric token of display name (e.g. "WinSCP 6.7.1" -> "winscp").
        if let Some(first_word) = app.display_name.split_whitespace().next() {
            let clean: String = first_word
                .chars()
                .filter(|c| c.is_ascii_alphanumeric())
                .collect::<String>()
                .to_ascii_lowercase();
            if clean.len() >= 4 {
                candidate_stems.push(clean);
            }
        }

        let mut latest_run: Option<(u64, &'static str)> = None;
        for stem in &candidate_stems {
            if let Some(&ua) = user_assist_by_stem.get(stem)
                && latest_run.is_none_or(|(prev, _)| ua > prev)
            {
                latest_run = Some((ua, "UserAssist"));
            }
            if let Some(&pf) = prefetch_by_stem.get(stem)
                && latest_run.is_none_or(|(prev, _)| pf > prev)
            {
                latest_run = Some((pf, "Prefetch"));
            }
        }

        // If binary files in install_location were updated recently (< 30 days), skip conservatively.
        if let Some(mtime) = dir_mtime_secs
            && now_secs.saturating_sub(mtime) < threshold_secs
        {
            continue;
        }

        let (last_used_secs, source) = if let Some((ts, src)) = latest_run {
            (ts, src)
        } else if let Some(inst) = install_secs {
            (inst, "InstallDate")
        } else {
            // Without any install date or usage signal, avoid guessing.
            continue;
        };

        let age_secs = now_secs.saturating_sub(last_used_secs);
        if age_secs < threshold_secs {
            continue;
        }
        let unused_days = age_secs / SECS_PER_DAY;
        suggestions.push(UnusedAppSuggestion {
            app_id: app.id.clone(),
            display_name: app.display_name.clone(),
            publisher: app.publisher.clone(),
            display_version: app.display_version.clone(),
            estimated_size_bytes: estimated_bytes,
            unused_days,
            last_used_source: source.to_string(),
            icon_data_url: app.icon_data_url.clone(),
        });
    }

    suggestions.sort_by(|a, b| {
        b.estimated_size_bytes
            .cmp(&a.estimated_size_bytes)
            .then_with(|| b.unused_days.cmp(&a.unused_days))
    });
    suggestions.truncate(MAX_UNUSED_SUGGESTIONS);
    suggestions
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use std::collections::HashMap;

    use crate::uninstaller::InstalledApp;
    use crate::uninstaller::types::RegistryHive;

    use super::{
        compute_unused_suggestions, decode_rot13, extract_exe_stem, filetime_to_unix_secs,
        is_system_or_runtime_app, parse_registry_install_date, parse_user_assist_last_run_secs,
    };

    #[test]
    fn decodes_rot13_user_assist_paths_and_filetime_timestamps() {
        assert_eq!(
            decode_rot13(r"P:\Cebtenz Svyrf\JvaFPC\JvaFPC.rkr"),
            r"C:\Program Files\WinSCP\WinSCP.exe"
        );
        assert_eq!(
            extract_exe_stem(r#""C:\Program Files\WinSCP\WinSCP.exe",0"#).as_deref(),
            Some("winscp")
        );
        assert_eq!(extract_exe_stem(r"C:\Foo\unins000.exe"), None);

        // 2025-01-01 00:00:00 UTC = Unix 1735689600
        let unix = 1_735_689_600u64;
        let ft = (unix + 11_644_473_600) * 10_000_000;
        assert_eq!(filetime_to_unix_secs(ft), Some(unix));
        assert_eq!(filetime_to_unix_secs(0), None);

        let mut blob = [0u8; 72];
        blob[60..68].copy_from_slice(&ft.to_le_bytes());
        assert_eq!(parse_user_assist_last_run_secs(&blob), Some(unix));

        assert_eq!(parse_registry_install_date("20250101"), Some(unix));
        assert_eq!(parse_registry_install_date("invalid"), None);
    }

    #[test]
    fn filters_system_runtimes_and_ranks_unused_user_apps_over_30_days() {
        assert!(is_system_or_runtime_app(
            "Microsoft Visual C++ 2022 X64 Minimum Runtime",
            Some("Microsoft Corporation")
        ));
        assert!(is_system_or_runtime_app("Kestrel", Some("Kestrel")));
        // CLI developer toolchains & vendor hardware/companion software must never be suggested.
        assert!(is_system_or_runtime_app(
            "Git",
            Some("The Git Development Community")
        ));
        assert!(is_system_or_runtime_app("Git version 2.47.1", None));
        assert!(is_system_or_runtime_app(
            "Node.js",
            Some("Node.js Foundation")
        ));
        assert!(is_system_or_runtime_app(
            "Python 3.15.0",
            Some("Python Software Foundation")
        ));
        assert!(is_system_or_runtime_app(
            "Intel® Graphics Software",
            Some("Intel Corporation")
        ));
        assert!(is_system_or_runtime_app(
            "Epic Online Services",
            Some("Epic Games, Inc.")
        ));
        // Real user GUI apps remain eligible.
        // CLI developer toolchains & vendor hardware/companion software must never be suggested.
        assert!(is_system_or_runtime_app(
            "Git",
            Some("The Git Development Community")
        ));
        assert!(is_system_or_runtime_app("Git version 2.47.1", None));
        assert!(is_system_or_runtime_app(
            "Node.js",
            Some("Node.js Foundation")
        ));
        assert!(is_system_or_runtime_app(
            "Python 3.15.0",
            Some("Python Software Foundation")
        ));
        assert!(is_system_or_runtime_app(
            "Intel® Graphics Software",
            Some("Intel Corporation")
        ));
        assert!(is_system_or_runtime_app(
            "Epic Online Services",
            Some("Epic Games, Inc.")
        ));
        // Real user GUI apps remain eligible.
        assert!(!is_system_or_runtime_app(
            "WinSCP 6.7.1",
            Some("Martin Prikryl")
        ));
        assert!(!is_system_or_runtime_app(
            "ONLYOFFICE 10.0.0 (x64)",
            Some("Ascensio System SIA")
        ));
        assert!(!is_system_or_runtime_app(
            "Epic Games Launcher",
            Some("Epic Games, Inc.")
        ));

        let now = parse_registry_install_date("20261215").expect("now");
        let ten_days_ago = now - 10 * 86_400;
        let sixty_days_ago = now - 60 * 86_400;

        let make_app = |id: &str, name: &str, kb: u64, date: &str, icon: &str| InstalledApp {
            id: id.to_string(),
            display_name: name.to_string(),
            publisher: Some("Vendor".to_string()),
            display_version: Some("1.0".to_string()),
            install_location: None,
            uninstall_string: Some("unins.exe".to_string()),
            quiet_uninstall_string: None,
            estimated_size_kb: kb,
            install_date: Some(date.to_string()),
            registry_key_path: format!("HKLM\\{id}"),
            hive: RegistryHive::Hklm,
            architecture: "x64".to_string(),
            url_info_about: None,
            display_icon: Some(icon.to_string()),
            icon_data_url: None,
            package_full_name: None,
            package_family_name: None,
        };

        let apps = vec![
            make_app(
                "winscp",
                "WinSCP 6.7.1",
                95_000,
                "20260101",
                r"C:\WinSCP\WinSCP.exe",
            ),
            make_app(
                "active",
                "Active Editor",
                200_000,
                "20260101",
                r"C:\Ed\Editor.exe",
            ),
            make_app(
                "fresh",
                "Fresh Tool",
                80_000,
                "20261205",
                r"C:\Fresh\Fresh.exe",
            ),
            make_app(
                "vcpp",
                "Microsoft Visual C++ 2022 Redistributable",
                50_000,
                "20250101",
                "",
            ),
        ];

        let mut ua = HashMap::new();
        ua.insert("winscp".to_string(), sixty_days_ago);
        ua.insert("editor".to_string(), ten_days_ago);

        let suggestions = compute_unused_suggestions(&apps, &ua, &HashMap::new(), now);
        assert_eq!(suggestions.len(), 1);
        assert_eq!(suggestions[0].app_id, "winscp");
        assert_eq!(suggestions[0].unused_days, 60);
        assert_eq!(suggestions[0].last_used_source, "UserAssist");
    }
}
