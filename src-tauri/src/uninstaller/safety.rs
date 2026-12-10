use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

/// Minimum length for a leftover search token so short words never cause false positives.
pub const MIN_TOKEN_LENGTH: usize = 4;

/// Generic or OS-owned keywords that must never be used alone to match leftover folders/keys.
const GENERIC_TOKENS: &[&str] = &[
    "update",
    "updater",
    "core",
    "microsoft",
    "windows",
    "common",
    "shared",
    "system",
    "runtime",
    "installer",
    "setup",
    "client",
    "server",
    "service",
    "services",
    "helper",
    "agent",
    "driver",
    "drivers",
    "tool",
    "tools",
    "utility",
    "utilities",
    "data",
    "temp",
    "cache",
    "local",
    "roaming",
    "program",
    "programs",
    "files",
    "software",
    "application",
    "applications",
    "corp",
    "corporation",
    "company",
    "inc",
    "llc",
    "ltd",
    "gmbh",
    "technologies",
    "technology",
    "labs",
    "studio",
    "studios",
    "desktop",
    "launcher",
    "manager",
    "default",
    "public",
    "users",
    "packages",
];

/// Hardcoded path segments that are ALWAYS forbidden anywhere in a target path (Layer 1 safety).
const BLOCKED_PATH_SEGMENTS: &[&str] = &[
    "windows",
    "system32",
    "syswow64",
    "winsxs",
    "system volume information",
    "$recycle.bin",
    "recovery",
];

/// Exact top-level container directories that must NEVER be deleted as a whole.
const PROTECTED_CONTAINER_PATHS: &[&str] = &[
    "program files",
    "program files (x86)",
    "program files\\common files",
    "program files (x86)\\common files",
    "programdata",
    "programdata\\microsoft",
    "users",
    "users\\default",
    "users\\public",
    "windows",
    "boot",
    "efi",
    "perflogs",
];

/// Relative path suffixes inside a user profile that must NEVER be deleted as a whole or under Microsoft.
const BLOCKED_USER_SUBPATHS: &[&str] = &[
    "appdata",
    "appdata\\roaming",
    "appdata\\local",
    "appdata\\locallow",
    "appdata\\roaming\\microsoft",
    "appdata\\local\\microsoft",
    "appdata\\locallow\\microsoft",
    "desktop",
    "documents",
    "downloads",
    "pictures",
    "videos",
    "music",
];

/// Normalizes a filesystem path to lowercase Windows backslash form for deterministic safety checks.
pub fn normalize_windows_path(raw: &str) -> String {
    let trimmed = raw.trim().trim_matches('"');
    let without_verbatim = trimmed
        .strip_prefix(r"\\?\")
        .or_else(|| trimmed.strip_prefix("//?/"))
        .unwrap_or(trimmed);

    let mut normalized = String::with_capacity(without_verbatim.len());
    let mut prev_sep = false;
    for ch in without_verbatim.chars() {
        let mapped = if ch == '/' {
            '\\'
        } else {
            ch.to_ascii_lowercase()
        };
        if mapped == '\\' {
            if !prev_sep {
                normalized.push('\\');
                prev_sep = true;
            }
        } else {
            normalized.push(mapped);
            prev_sep = false;
        }
    }

    while normalized.len() > 3 && normalized.ends_with('\\') {
        normalized.pop();
    }
    normalized
}

/// Layer 1 Safety Blocklist for filesystem paths.
/// Returns `true` if deleting or trashing `raw_path` is strictly forbidden.
pub fn is_blocked_fs_path(raw_path: &str) -> bool {
    let norm = normalize_windows_path(raw_path);
    if norm.is_empty() {
        return true;
    }

    // Reject relative traversal and UNC network shares.
    if norm.contains("..\\") || norm.ends_with("\\..") || norm == ".." || norm == "." {
        return true;
    }
    if norm.starts_with("\\\\") {
        return true;
    }

    // Check Linux/Unix critical roots as well (safe defense on dev hosts).
    if norm == "\\"
        || norm.starts_with("\\etc")
        || norm.starts_with("\\usr")
        || norm.starts_with("\\bin")
        || norm.starts_with("\\sbin")
        || norm.starts_with("\\lib")
        || norm.starts_with("\\boot")
        || norm.starts_with("\\dev")
        || norm.starts_with("\\proc")
        || norm.starts_with("\\sys")
        || norm.starts_with("\\var")
    {
        return true;
    }

    // Extract drive-relative tail (e.g. `c:\windows\...` -> `windows\...`).
    let tail = if norm.len() >= 2 && norm.as_bytes()[1] == b':' {
        if norm.len() <= 3 {
            // Bare drive root like `C:` or `C:\`.
            return true;
        }
        &norm[3..]
    } else {
        norm.trim_start_matches('\\')
    };

    if tail.is_empty() {
        return true;
    }

    // Block Windows OS root, System32, SysWOW64, WinSxS, etc.
    for segment in tail.split('\\') {
        if BLOCKED_PATH_SEGMENTS.contains(&segment) {
            return true;
        }
    }

    // Block exact top-level protected containers & everything under Common Files / Users\Default / ProgramData\Microsoft.
    for protected in PROTECTED_CONTAINER_PATHS {
        if tail == *protected {
            return true;
        }
    }
    if tail.starts_with("windows\\")
        || tail.starts_with("users\\default\\")
        || tail.starts_with("program files\\common files\\")
        || tail.starts_with("program files (x86)\\common files\\")
        || tail.starts_with("programdata\\microsoft\\")
        || tail.starts_with("boot\\")
        || tail.starts_with("efi\\")
    {
        return true;
    }

    // Block user profile roots (`C:\Users\<name>`) and Microsoft AppData subtrees.
    if let Some(after_users) = tail.strip_prefix("users\\") {
        let mut parts = after_users.splitn(2, '\\');
        let user_dir = parts.next().unwrap_or_default();
        let rest = parts.next();
        if user_dir.is_empty() || rest.is_none() {
            return true;
        }
        if let Some(sub) = rest {
            for blocked_sub in BLOCKED_USER_SUBPATHS {
                if sub == *blocked_sub {
                    return true;
                }
            }
            if sub.starts_with("appdata\\roaming\\microsoft\\")
                || sub.starts_with("appdata\\local\\microsoft\\")
                || sub.starts_with("appdata\\locallow\\microsoft\\")
            {
                return true;
            }
        }
    }

    false
}

/// Normalizes a Windows Registry key path to canonical uppercase short-hive form (`HKLM\...`, `HKCU\...`).
pub fn normalize_registry_key(raw_key: &str) -> String {
    let trimmed = raw_key.trim().replace('/', "\\");
    let upper = trimmed.to_ascii_uppercase();
    let canonical = if let Some(rest) = upper.strip_prefix("HKEY_LOCAL_MACHINE\\") {
        format!("HKLM\\{rest}")
    } else if upper == "HKEY_LOCAL_MACHINE" {
        "HKLM".to_string()
    } else if let Some(rest) = upper.strip_prefix("HKEY_CURRENT_USER\\") {
        format!("HKCU\\{rest}")
    } else if upper == "HKEY_CURRENT_USER" {
        "HKCU".to_string()
    } else if let Some(rest) = upper.strip_prefix("HKEY_CLASSES_ROOT\\") {
        format!("HKCR\\{rest}")
    } else if upper == "HKEY_CLASSES_ROOT" {
        "HKCR".to_string()
    } else if let Some(rest) = upper.strip_prefix("HKEY_USERS\\") {
        format!("HKU\\{rest}")
    } else if upper == "HKEY_USERS" {
        "HKU".to_string()
    } else {
        upper
    };

    canonical.trim_end_matches('\\').to_string()
}

/// Layer 1 Safety Blocklist for Windows Registry keys.
/// Only allows specific third-party application subkeys under `HKCU\SOFTWARE\...` or `HKLM\SOFTWARE\...`.
/// Strictly forbids all root hives, `SYSTEM`, `SECURITY`, `SAM`, `HARDWARE`, `Classes`, `Policies`,
/// and ALL `Microsoft` / `Windows` keys.
pub fn is_blocked_registry_key(raw_key: &str) -> bool {
    let key = normalize_registry_key(raw_key);
    if key.is_empty() || key.contains("..") {
        return true;
    }

    // Must live strictly inside HKCU\SOFTWARE\<subkey> or HKLM\SOFTWARE\<subkey>.
    let rest = if let Some(r) = key.strip_prefix("HKCU\\SOFTWARE\\") {
        r
    } else if let Some(r) = key.strip_prefix("HKLM\\SOFTWARE\\WOW6432NODE\\") {
        r
    } else if let Some(r) = key.strip_prefix("HKLM\\SOFTWARE\\") {
        r
    } else {
        return true;
    };

    if rest.is_empty() {
        return true;
    }

    let first_segment = rest.split('\\').next().unwrap_or_default();
    if first_segment.is_empty() {
        return true;
    }

    // Never allow deleting WOW6432Node root, Microsoft, Windows, Classes, Policies, Clients, ODBC, etc.
    let forbidden_top_subkeys = [
        "WOW6432NODE",
        "MICROSOFT",
        "WINDOWS",
        "CLASSES",
        "POLICIES",
        "CLIENTS",
        "ODBC",
        "REGISTEREDAPPLICATIONS",
        "DEFAULTUSERENVIRONMENT",
    ];
    forbidden_top_subkeys.contains(&first_segment)
}

/// Returns `true` if a candidate search token is too short (< 4 chars) or too generic to safely scan.
pub fn is_generic_or_too_short_token(raw: &str) -> bool {
    let trimmed = raw.trim();
    if trimmed.chars().count() < MIN_TOKEN_LENGTH {
        return true;
    }
    let lower = trimmed.to_ascii_lowercase();
    GENERIC_TOKENS.contains(&lower.as_str())
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SearchTokens {
    pub app_tokens: Vec<String>,
    pub publisher_tokens: Vec<String>,
}

impl SearchTokens {
    pub fn is_empty(&self) -> bool {
        self.app_tokens.is_empty() && self.publisher_tokens.is_empty()
    }
}

fn strip_version_and_arch_suffix(name: &str) -> String {
    let mut parts: Vec<&str> = name.split_whitespace().collect();
    while let Some(last) = parts.last() {
        let lower = last.trim_matches(['(', ')', '[', ']']).to_ascii_lowercase();
        let is_arch = matches!(
            lower.as_str(),
            "x64" | "x86" | "arm64" | "64-bit" | "32-bit"
        );
        let is_version = lower
            .trim_start_matches('v')
            .chars()
            .next()
            .is_some_and(|c| c.is_ascii_digit())
            && lower
                .trim_start_matches('v')
                .chars()
                .all(|c| c.is_ascii_digit() || c == '.' || c == '-');
        if is_arch || is_version {
            parts.pop();
        } else {
            break;
        }
    }
    parts.join(" ")
}

fn clean_publisher_name(publisher: &str) -> String {
    let mut cleaned = publisher.trim().to_string();
    for suffix in [
        ", inc.",
        ", inc",
        " inc.",
        " inc",
        ", llc",
        " llc",
        ", corp.",
        " corp.",
        " corporation",
        ", ltd.",
        " ltd.",
        " ltd",
        " gmbh",
        " co., ltd.",
    ] {
        let lower = cleaned.to_ascii_lowercase();
        if lower.ends_with(suffix) {
            let new_len = cleaned.len().saturating_sub(suffix.len());
            cleaned.truncate(new_len);
            cleaned = cleaned.trim().to_string();
        }
    }
    cleaned
}

fn push_unique_token(list: &mut Vec<String>, candidate: &str) {
    let trimmed = candidate.trim();
    if is_generic_or_too_short_token(trimmed) {
        return;
    }
    let lower = trimmed.to_ascii_lowercase();
    if !list.iter().any(|existing| existing == &lower) {
        list.push(lower);
    }
}

/// Extracts safe, non-generic search tokens from an application's `DisplayName` and `Publisher`.
pub fn extract_search_tokens(display_name: &str, publisher: Option<&str>) -> SearchTokens {
    let mut app_tokens = Vec::new();
    let mut publisher_tokens = Vec::new();

    push_unique_token(&mut app_tokens, display_name);
    let stripped = strip_version_and_arch_suffix(display_name);
    push_unique_token(&mut app_tokens, &stripped);

    if let Some(pub_name) = publisher {
        push_unique_token(&mut publisher_tokens, pub_name);
        let cleaned_pub = clean_publisher_name(pub_name);
        push_unique_token(&mut publisher_tokens, &cleaned_pub);
    }

    SearchTokens {
        app_tokens,
        publisher_tokens,
    }
}

fn compact_alnum(input: &str) -> String {
    input
        .chars()
        .filter(|ch| ch.is_ascii_alphanumeric())
        .map(|ch| ch.to_ascii_lowercase())
        .collect()
}

/// Checks whether a folder name or Registry subkey name accurately matches one of the safe search tokens.
pub fn matches_candidate_name(entry_name: &str, tokens: &SearchTokens) -> Option<&'static str> {
    let lower = entry_name.trim().to_ascii_lowercase();
    if is_generic_or_too_short_token(&lower) {
        return None;
    }
    let entry_compact = compact_alnum(&lower);

    for token in &tokens.app_tokens {
        if lower == *token {
            return Some("Exact application name match");
        }
        let token_compact = compact_alnum(token);
        if token_compact.len() >= 5 && entry_compact == token_compact {
            return Some("Normalized application name match");
        }
    }

    for token in &tokens.publisher_tokens {
        if lower == *token {
            return Some("Exact publisher name match");
        }
    }

    None
}

/// Resolves the backup folder path where `.reg` snapshots are stored before registry cleanup.
pub fn create_backup_directory_path(app_name: &str) -> PathBuf {
    let base = dirs::data_local_dir()
        .or_else(dirs::home_dir)
        .unwrap_or_else(|| PathBuf::from("."));

    let safe_slug: String = app_name
        .chars()
        .map(|ch| if ch.is_ascii_alphanumeric() { ch } else { '_' })
        .take(40)
        .collect();
    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);

    base.join("kestrel")
        .join("backups")
        .join("uninstaller")
        .join(format!("{timestamp}-{safe_slug}"))
}

/// Parses a Windows `UninstallString` into `(executable, arguments)` without invoking `cmd.exe`.
/// Handles quoted executables with inner-quoted arguments, unquoted paths with spaces ending in
/// `.exe`/`.msi`/`.bat`/`.cmd`, and bare commands such as `msiexec /X{GUID}`.
pub fn parse_uninstall_command(raw: &str) -> Option<(String, String)> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }

    // Case 1: Quoted executable path, e.g. `"C:\Program Files\App\unins000.exe" /S /LOG="a b.log"`.
    if let Some(after_open) = trimmed.strip_prefix('"') {
        let close_idx = after_open.find('"')?;
        let exe = after_open[..close_idx].trim();
        if exe.is_empty() {
            return None;
        }
        let args = after_open[close_idx + 1..].trim();
        return Some((exe.to_string(), args.to_string()));
    }

    // Case 2: Unquoted path containing an executable extension (even if the path itself has spaces).
    let lower = trimmed.to_ascii_lowercase();
    for ext in [".exe", ".msi", ".bat", ".cmd", ".com"] {
        let mut search_from = 0usize;
        while let Some(rel_idx) = lower[search_from..].find(ext) {
            let end_idx = search_from + rel_idx + ext.len();
            let boundary_ok = trimmed[end_idx..]
                .chars()
                .next()
                .is_none_or(char::is_whitespace);
            if boundary_ok {
                let exe = trimmed[..end_idx].trim();
                let args = trimmed[end_idx..].trim();
                if !exe.is_empty() {
                    return Some((exe.to_string(), args.to_string()));
                }
            }
            search_from = end_idx;
        }
    }

    // Case 3: Bare executable name + arguments, e.g. `msiexec /X{GUID}`.
    match trimmed.find(char::is_whitespace) {
        Some(ws_idx) => {
            let exe = trimmed[..ws_idx].trim();
            let args = trimmed[ws_idx..].trim();
            if exe.is_empty() {
                None
            } else {
                Some((exe.to_string(), args.to_string()))
            }
        }
        None => Some((trimmed.to_string(), String::new())),
    }
}

#[cfg(test)]
mod tests {
    use super::{
        extract_search_tokens, is_blocked_fs_path, is_blocked_registry_key,
        is_generic_or_too_short_token, matches_candidate_name, parse_uninstall_command,
    };

    #[test]
    fn blocks_critical_windows_paths_and_allows_third_party_app_dirs() {
        assert!(is_blocked_fs_path(r"C:\Windows"));
        assert!(is_blocked_fs_path(r"C:\Windows\System32\drivers"));
        assert!(is_blocked_fs_path(r"C:\Windows\SysWOW64\foo"));
        assert!(is_blocked_fs_path(r"C:\Windows\WinSxS\manifest"));
        assert!(is_blocked_fs_path(r"C:\Users\Default\AppData\Roaming\Foo"));
        assert!(is_blocked_fs_path(
            r"C:\Program Files\Common Files\SharedLib"
        ));
        assert!(is_blocked_fs_path(
            r"C:\Program Files (x86)\Common Files\Foo"
        ));
        assert!(is_blocked_fs_path(r"C:\Program Files"));
        assert!(is_blocked_fs_path(r"C:\Users\alice\AppData\Roaming"));
        assert!(is_blocked_fs_path(
            r"C:\Users\alice\AppData\Roaming\Microsoft\Windows"
        ));
        assert!(is_blocked_fs_path(r"C:\ProgramData\Microsoft\Crypto"));
        assert!(is_blocked_fs_path(r"C:\"));
        assert!(is_blocked_fs_path(r"C:\Program Files\..\Windows"));

        assert!(!is_blocked_fs_path(r"C:\Program Files\Discord"));
        assert!(!is_blocked_fs_path(
            r"C:\Users\alice\AppData\Roaming\discord"
        ));
        assert!(!is_blocked_fs_path(
            r"C:\Users\alice\AppData\Local\Obsidian"
        ));
        assert!(!is_blocked_fs_path(r"C:\ProgramData\AcmeStudio"));
    }

    #[test]
    fn blocks_microsoft_and_system_registry_keys_while_allowing_third_party_software_keys() {
        assert!(is_blocked_registry_key(r"HKLM\SYSTEM\CurrentControlSet"));
        assert!(is_blocked_registry_key(
            r"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion"
        ));
        assert!(is_blocked_registry_key(
            r"HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Edge"
        ));
        assert!(is_blocked_registry_key(r"HKCU\Software\Microsoft\Windows"));
        assert!(is_blocked_registry_key(r"HKLM\SOFTWARE"));
        assert!(is_blocked_registry_key(r"HKCU\Software"));
        assert!(is_blocked_registry_key(r"HKLM\SOFTWARE\WOW6432Node"));
        assert!(is_blocked_registry_key(
            r"HKLM\SOFTWARE\WOW6432Node\Microsoft\Foo"
        ));
        assert!(is_blocked_registry_key(r"HKCU\Software\Policies\App"));
        assert!(is_blocked_registry_key(r"HKCR\Applications"));

        assert!(!is_blocked_registry_key(r"HKCU\Software\Discord"));
        assert!(!is_blocked_registry_key(r"HKLM\SOFTWARE\VideoLAN\VLC"));
        assert!(!is_blocked_registry_key(r"HKLM\SOFTWARE\WOW6432Node\7-Zip"));
    }

    #[test]
    fn rejects_short_and_generic_tokens_and_extracts_clean_app_tokens() {
        assert!(is_generic_or_too_short_token("app"));
        assert!(is_generic_or_too_short_token("Update"));
        assert!(is_generic_or_too_short_token("Core"));
        assert!(is_generic_or_too_short_token("Microsoft"));
        assert!(is_generic_or_too_short_token("Windows"));
        assert!(!is_generic_or_too_short_token("Discord"));

        let tokens = extract_search_tokens("VLC media player 3.0.21 (x64)", Some("VideoLAN, Inc."));
        assert!(tokens.app_tokens.contains(&"vlc media player".to_string()));
        assert!(tokens.publisher_tokens.contains(&"videolan".to_string()));

        assert!(matches_candidate_name("VideoLAN", &tokens).is_some());
        assert!(matches_candidate_name("VLC Media Player", &tokens).is_some());
        assert!(matches_candidate_name("Update", &tokens).is_none());
        assert!(matches_candidate_name("Microsoft", &tokens).is_none());
    }

    #[test]
    fn parses_complex_windows_uninstall_strings() {
        assert_eq!(
            parse_uninstall_command("msiexec /X{12345678-1234-1234-1234-1234567890AB}"),
            Some((
                "msiexec".to_string(),
                "/X{12345678-1234-1234-1234-1234567890AB}".to_string()
            ))
        );

        assert_eq!(
            parse_uninstall_command(r#""C:\Program Files\App\unins000.exe" /S /LOG="a b.log""#),
            Some((
                r"C:\Program Files\App\unins000.exe".to_string(),
                r#"/S /LOG="a b.log""#.to_string()
            ))
        );

        assert_eq!(
            parse_uninstall_command(r"C:\Path\uninst.exe /SILENT"),
            Some((r"C:\Path\uninst.exe".to_string(), "/SILENT".to_string()))
        );

        assert_eq!(
            parse_uninstall_command(r"C:\Program Files\Legacy App\uninst.exe /S"),
            Some((
                r"C:\Program Files\Legacy App\uninst.exe".to_string(),
                "/S".to_string()
            ))
        );

        assert_eq!(parse_uninstall_command("   "), None);
    }
}
