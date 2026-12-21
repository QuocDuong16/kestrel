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
    "program files\\windowsapps",
    "programdata",
    "programdata\\microsoft",
    "users",
    "users\\default",
    "users\\public",
    "users\\public\\desktop",
    "windows",
    "boot",
    "efi",
    "perflogs",
];

/// Protected Windows Start Menu subfolders that must never be deleted during shortcut cleanup.
const PROTECTED_START_MENU_SUBDIRS: &[&str] = &[
    "administrative tools",
    "windows tools",
    "system tools",
    "accessories",
    "accessibility",
    "maintenance",
    "startup",
    "windows powershell",
    "windows system",
    "windows administrative tools",
];

/// Relative path suffixes inside a user profile that must NEVER be deleted as a whole or under Microsoft.
const BLOCKED_USER_SUBPATHS: &[&str] = &[
    "appdata",
    "appdata\\roaming",
    "appdata\\local",
    "appdata\\local\\packages",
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

/// Microsoft Store / MSIX system package name prefixes strictly forbidden from listing or removal.
const BLOCKED_APPX_PREFIXES: &[&str] = &[
    "windows.",
    "microsoft.windows.",
    "microsoft.vclibs",
    "microsoft.ui.xaml",
    "microsoft.net.native",
    "microsoft.windowsappruntime",
    "microsoft.services.store",
    "microsoft.desktopappinstaller",
    "microsoft.windowsstore",
    "microsoft.storepurchaseapp",
    "microsoft.sechealthui",
    "microsoft.aad.",
    "microsoft.accountscontrol",
    "microsoft.bioenrollment",
    "microsoft.creddialoghost",
    "microsoft.lockapp",
    "microsoft.microsoftedge",
    "microsoft.win32webviewhost",
    "microsoft.ecapp",
    "microsoft.asynctextservice",
    "microsoft.winget.",
    "microsoft.heifimageextension",
    "microsoft.vp9videoextensions",
    "microsoft.webmediaextensions",
    "microsoft.webpimageextension",
    "microsoft.rawimageextension",
    "microsoft.av1videoextension",
    "microsoft.mpeg2videoextension",
    "microsoft.hevcvideoextension",
    "microsoft.directx",
    "microsoft.d3d",
    "microsoft.languageexperiencepack",
    "microsoft.startexperiencesapp",
    "microsoft.widgetsplatformruntime",
    "microsoft.screenSketch",
    "microsoft.gamingservices",
    "microsoft.xboxidentityprovider",
];

/// Returns `true` if a Microsoft Store / Appx package name (or package family/full name) is
/// a protected Windows OS / runtime framework component that must never be offered for removal.
pub fn is_blocked_appx_package(package_name: &str) -> bool {
    let lower = package_name.trim().to_ascii_lowercase();
    if lower.is_empty() {
        return true;
    }
    BLOCKED_APPX_PREFIXES
        .iter()
        .any(|prefix| lower.starts_with(&prefix.to_ascii_lowercase()))
        || lower.starts_with("microsoft.system")
}

/// Returns `true` if `tail` (normalized drive-relative lowercase path) is a safe third-party
/// shortcut file or folder strictly inside Start Menu\Programs or Taskbar Pinned shortcuts.
fn is_allowed_shortcut_path(tail: &str) -> bool {
    // 1. All Users Start Menu: `programdata\microsoft\windows\start menu\programs\<child>`
    if let Some(child) =
        tail.strip_prefix("programdata\\microsoft\\windows\\start menu\\programs\\")
    {
        if child.is_empty() {
            return false;
        }
        let first_seg = child.split('\\').next().unwrap_or_default();
        return !PROTECTED_START_MENU_SUBDIRS.contains(&first_seg);
    }

    // 2. User-scoped Start Menu & Taskbar pinned `.lnk` files
    if let Some(after_users) = tail.strip_prefix("users\\") {
        let mut parts = after_users.splitn(2, '\\');
        let user_dir = parts.next().unwrap_or_default();
        let Some(sub) = parts.next() else {
            return false;
        };
        if user_dir.is_empty() || user_dir == "default" || user_dir == "public" {
            return false;
        }
        if let Some(child) =
            sub.strip_prefix("appdata\\roaming\\microsoft\\windows\\start menu\\programs\\")
        {
            if child.is_empty() {
                return false;
            }
            let first_seg = child.split('\\').next().unwrap_or_default();
            return !PROTECTED_START_MENU_SUBDIRS.contains(&first_seg);
        }
        if let Some(child) = sub.strip_prefix(
            "appdata\\roaming\\microsoft\\internet explorer\\quick launch\\user pinned\\taskbar\\",
        ) {
            return !child.is_empty() && child.ends_with(".lnk");
        }
    }

    false
}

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

    // Allow verified third-party shortcut files/folders under Start Menu\Programs or Taskbar Pinned
    // (which live under `Microsoft\Windows\Start Menu\Programs` and would otherwise match `windows`).
    if is_allowed_shortcut_path(tail) {
        return false;
    }

    // Block Windows OS root, System32, SysWOW64, WinSxS, etc.
    for segment in tail.split('\\') {
        if BLOCKED_PATH_SEGMENTS.contains(&segment) {
            return true;
        }
    }

    // Block exact top-level protected containers & everything under Common Files / WindowsApps / Users\Default / ProgramData\Microsoft.
    for protected in PROTECTED_CONTAINER_PATHS {
        if tail == *protected {
            return true;
        }
    }
    if tail.starts_with("windows\\")
        || tail.starts_with("users\\default\\")
        || tail.starts_with("program files\\common files\\")
        || tail.starts_with("program files (x86)\\common files\\")
        || tail.starts_with("program files\\windowsapps\\")
        || tail.starts_with("programdata\\microsoft\\")
        || tail.starts_with("boot\\")
        || tail.starts_with("efi\\")
    {
        return true;
    }

    // Block user profile roots (`C:\Users\<name>`), Microsoft AppData subtrees, and critical Appx package state.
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
            if let Some(pkg_rest) = sub.strip_prefix("appdata\\local\\packages\\") {
                let pkg_folder = pkg_rest.split('\\').next().unwrap_or_default();
                if is_blocked_appx_package(pkg_folder) {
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

/// Allows strictly a single third-party application leaf subkey under Windows' `Uninstall` hives
/// (e.g. broken MSI `{GUID}` or orphaned `Uninstall\cloudflared`) or an exact 32-hex MSI Packed
/// Product GUID leaf under `Installer\Products\<32-HEX>` so broken MSI apps can be force-cleaned.
/// Never allows deleting parent containers (`Uninstall`, `Products`) or Microsoft/Windows entries.
fn is_allowed_app_uninstall_or_msi_leaf(key: &str) -> bool {
    const UNINSTALL_PREFIXES: &[&str] = &[
        "HKLM\\SOFTWARE\\MICROSOFT\\WINDOWS\\CURRENTVERSION\\UNINSTALL\\",
        "HKLM\\SOFTWARE\\WOW6432NODE\\MICROSOFT\\WINDOWS\\CURRENTVERSION\\UNINSTALL\\",
        "HKCU\\SOFTWARE\\MICROSOFT\\WINDOWS\\CURRENTVERSION\\UNINSTALL\\",
    ];
    for prefix in UNINSTALL_PREFIXES {
        if let Some(leaf) = key.strip_prefix(prefix) {
            if leaf.is_empty() || leaf.contains('\\') {
                return false;
            }
            let blocked_leaf_prefixes = [
                "MICROSOFT",
                "WINDOWS",
                "KB",
                "EDGE",
                "DIRECTX",
                "DOTNET",
                "SYSTEM",
                "SECURITY",
                "DEFENDER",
            ];
            return !blocked_leaf_prefixes.iter().any(|p| leaf.starts_with(p));
        }
    }

    const MSI_PRODUCTS_PREFIXES: &[&str] = &[
        "HKLM\\SOFTWARE\\CLASSES\\INSTALLER\\PRODUCTS\\",
        "HKCU\\SOFTWARE\\MICROSOFT\\INSTALLER\\PRODUCTS\\",
    ];
    for prefix in MSI_PRODUCTS_PREFIXES {
        if let Some(leaf) = key.strip_prefix(prefix) {
            return leaf.len() == 32 && leaf.bytes().all(|b| b.is_ascii_hexdigit());
        }
    }

    false
}

fn is_allowed_hkcu_classes_leaf(key: &str) -> bool {
    let Some(rest) = key.strip_prefix("HKCU\\SOFTWARE\\CLASSES\\") else {
        return false;
    };
    let top = rest.split('\\').next().unwrap_or_default();
    if top.len() < 3 {
        return false;
    }
    const BLOCKED_CLASSES_TOP: &[&str] = &[
        "*",
        "CLSID",
        "INTERFACE",
        "TYPELIB",
        "APPID",
        "MIME",
        "LOCAL SETTINGS",
        "WOW6432NODE",
        "SYSTEMFILEASSOCIATIONS",
        "APPLICATIONS",
        "DIRECTORY",
        "DRIVE",
        "FOLDER",
        "ALLFILESYSTEMOBJECTS",
        "UNKNOWN",
        "MICROSOFT",
        "WINDOWS",
        "INSTALLER",
        ".EXE",
        ".DLL",
        ".BAT",
        ".CMD",
        ".COM",
        ".MSI",
        ".LNK",
        ".PS1",
        ".REG",
        ".SYS",
        ".SCR",
        ".VBS",
        ".JS",
        ".INF",
        ".INI",
        ".TXT",
        ".HTML",
        ".HTM",
        ".PDF",
        ".ZIP",
        ".PNG",
        ".JPG",
        ".JPEG",
        ".MP3",
        ".MP4",
    ];
    !(BLOCKED_CLASSES_TOP.contains(&top)
        || top.starts_with("MICROSOFT")
        || top.starts_with("WINDOWS")
        || top.starts_with("MS-")
        || top.starts_with("APPX"))
}

/// Layer 1 Safety Blocklist for Windows Registry keys.
/// Only allows specific third-party application subkeys under `HKCU\SOFTWARE\...` or `HKLM\SOFTWARE\...`
/// (plus strictly validated third-party leaf entries under `Uninstall\<leaf>`, `Installer\Products\<32-HEX>`,
/// and third-party ProgIDs/protocols under `HKCU\SOFTWARE\Classes\<leaf>`).
/// Strictly forbids all root hives, `SYSTEM`, `SECURITY`, `SAM`, `HARDWARE`, `HKCR`, `Policies`,
/// and ALL other `Microsoft` / `Windows` keys.
pub fn is_blocked_registry_key(raw_key: &str) -> bool {
    let key = normalize_registry_key(raw_key);
    if key.is_empty() || key.contains("..") {
        return true;
    }

    if is_allowed_app_uninstall_or_msi_leaf(&key) || is_allowed_hkcu_classes_leaf(&key) {
        return false;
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

/// Extracts safe, non-generic search tokens from an application's `DisplayName`, `Publisher`,
/// and optional `InstallLocation` leaf folder name (e.g. `ai.opencode.desktop`).
#[cfg(any(target_os = "windows", test))]
pub fn extract_search_tokens(display_name: &str, publisher: Option<&str>) -> SearchTokens {
    extract_search_tokens_with_location(display_name, publisher, None)
}

const GENERIC_INSTALL_LEAF_DIRS: &[&str] = &[
    "bin",
    "live",
    "app",
    "apps",
    "current",
    "release",
    "latest",
    "program files",
    "program files (x86)",
    "programs",
    "local",
    "roaming",
    "windows",
    "users",
    "games",
];

pub fn extract_search_tokens_with_location(
    display_name: &str,
    publisher: Option<&str>,
    install_location: Option<&str>,
) -> SearchTokens {
    let mut app_tokens = Vec::new();
    let mut publisher_tokens = Vec::new();

    push_unique_token(&mut app_tokens, display_name);
    let stripped = strip_version_and_arch_suffix(display_name);
    push_unique_token(&mut app_tokens, &stripped);

    if let Some(loc) = install_location {
        let trimmed_loc = loc.trim().trim_matches('"').trim_end_matches(['\\', '/']);
        if let Some(leaf) = trimmed_loc.rsplit(['\\', '/']).find(|seg| {
            let lower = seg.trim().to_ascii_lowercase();
            !lower.is_empty() && !GENERIC_INSTALL_LEAF_DIRS.contains(&lower.as_str())
        }) {
            push_unique_token(&mut app_tokens, leaf);
            let stripped_leaf = strip_version_and_arch_suffix(leaf);
            push_unique_token(&mut app_tokens, &stripped_leaf);
        }
    }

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

/// Extracts a canonical uppercase Windows Installer Product GUID (`{8-4-4-4-12}`)
/// from an `UninstallString` (e.g. `MsiExec.exe /I{...}`) or from the leaf of `registry_key_path`.
pub fn extract_msi_product_guid(
    registry_key_path: &str,
    uninstall_string: Option<&str>,
) -> Option<String> {
    fn find_guid(haystack: &str) -> Option<String> {
        let bytes = haystack.as_bytes();
        let mut i = 0usize;
        while i + 38 <= bytes.len() {
            if bytes[i] == b'{' && bytes[i + 37] == b'}' {
                let candidate = &haystack[i..i + 38];
                let inner = &candidate[1..37];
                let parts: Vec<&str> = inner.split('-').collect();
                let valid = parts.len() == 5
                    && parts[0].len() == 8
                    && parts[1].len() == 4
                    && parts[2].len() == 4
                    && parts[3].len() == 4
                    && parts[4].len() == 12
                    && parts
                        .iter()
                        .all(|p| p.bytes().all(|b| b.is_ascii_hexdigit()));
                if valid {
                    return Some(candidate.to_ascii_uppercase());
                }
            }
            i += 1;
        }
        None
    }

    if let Some(cmd) = uninstall_string
        && let Some(guid) = find_guid(cmd)
    {
        return Some(guid);
    }
    let leaf = registry_key_path
        .rsplit(['\\', '/'])
        .next()
        .unwrap_or(registry_key_path);
    find_guid(leaf)
}

/// Converts a standard MSI Product GUID (`{AABBCCDD-EEFF-GGHH-IIJJ-KKLLMMNNOOPP}`) into Windows
/// Installer's official 32-hex compressed/packed Product Code used under `Installer\Products\<CODE>`.
#[cfg(any(target_os = "windows", test))]
pub fn pack_msi_product_guid(guid: &str) -> Option<String> {
    let inner = guid.trim().strip_prefix('{')?.strip_suffix('}')?;
    let parts: Vec<&str> = inner.split('-').collect();
    if parts.len() != 5
        || parts[0].len() != 8
        || parts[1].len() != 4
        || parts[2].len() != 4
        || parts[3].len() != 4
        || parts[4].len() != 12
        || !parts
            .iter()
            .all(|p| p.bytes().all(|b| b.is_ascii_hexdigit()))
    {
        return None;
    }

    let mut out = String::with_capacity(32);
    // First 3 groups are reversed completely.
    for group in &parts[..3] {
        for ch in group.chars().rev() {
            out.push(ch.to_ascii_uppercase());
        }
    }
    // Last 2 groups swap nibbles within each hex byte pair.
    for group in &parts[3..] {
        let chars: Vec<char> = group.chars().collect();
        for pair in chars.as_chunks::<2>().0 {
            out.push(pair[1].to_ascii_uppercase());
            out.push(pair[0].to_ascii_uppercase());
        }
    }
    Some(out)
}

/// Normalizes `MsiExec.exe /I{GUID}` (Modify/Repair mode, which aggressively demands the original
/// `.msi` source file) into `MsiExec.exe /X{GUID}` (direct Uninstall mode).
/// Returns `(exe, args, rewritten_i_to_x)`.
pub fn normalize_msi_uninstall_command(exe: &str, args: &str) -> (String, String, bool) {
    let exe_leaf = exe
        .trim()
        .rsplit(['\\', '/'])
        .next()
        .unwrap_or(exe)
        .to_ascii_lowercase();
    let is_msiexec = exe_leaf == "msiexec" || exe_leaf == "msiexec.exe";
    if !is_msiexec {
        return (exe.to_string(), args.to_string(), false);
    }

    let chars: Vec<char> = args.chars().collect();
    let mut i = 0usize;
    while i + 2 <= chars.len() {
        let at_token_start = i == 0 || chars[i - 1].is_whitespace();
        let is_switch =
            (chars[i] == '/' || chars[i] == '-') && (chars[i + 1] == 'I' || chars[i + 1] == 'i');
        let next_is_guid_or_space = chars
            .get(i + 2)
            .is_some_and(|&c| c == '{' || c.is_whitespace());
        if at_token_start && is_switch && next_is_guid_or_space {
            let mut updated: String = chars[..i].iter().collect();
            updated.push(chars[i]);
            updated.push('X');
            updated.extend(&chars[i + 2..]);
            return (exe.to_string(), updated, true);
        }
        i += 1;
    }

    (exe.to_string(), args.to_string(), false)
}

/// Returns `true` when an MSI uninstaller exit code indicates a broken/missing `.msi` source
/// (`1612` = `ERROR_INSTALL_SOURCE_ABSENT`, `1602` = user cancelled missing-source dialog,
/// `1603` = fatal MSI failure, `1605` = product registration corrupt/unknown).
#[cfg(any(target_os = "windows", test))]
pub const fn is_broken_msi_exit_code(is_msi: bool, exit_code: Option<i32>) -> bool {
    is_msi && matches!(exit_code, Some(1612 | 1602 | 1603 | 1605))
}

/// Cleans Windows Installer `LastUsedSource` strings such as `n;1;C:\Users\...\Temp\WinGet\...`
/// into a plain local directory path.
#[cfg(any(target_os = "windows", test))]
pub fn clean_msi_source_path(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let path_part = if let Some((_prefix, rest)) = trimmed.split_once(";1;") {
        rest.trim()
    } else if trimmed.len() >= 4 && trimmed.as_bytes()[1] == b';' {
        trimmed.split(';').nth(2).unwrap_or(trimmed).trim()
    } else {
        trimmed
    };
    if path_part.is_empty() {
        None
    } else {
        Some(path_part.to_string())
    }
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

use super::types::{CleanupRequest, LeftoverItem, LeftoverKind};

/// Internal CLI flag used by Kestrel's one-shot elevated UAC cleanup helper (`ShellExecuteExW` `"runas"`).
pub const ELEVATED_CLEANUP_FLAG: &str = "--elevated-cleanup";
/// Internal CLI flag used by Kestrel's one-shot elevated UAC pre-uninstall System Restore Point helper.
pub const ELEVATED_RESTORE_POINT_FLAG: &str = "--elevated-restore-point";

/// Parses `--elevated-cleanup <request_json_path> <output_json_path>` from process arguments.
pub fn parse_elevated_cleanup_args<I, S>(args: I) -> Option<(PathBuf, PathBuf)>
where
    I: IntoIterator<Item = S>,
    S: Into<String>,
{
    let collected: Vec<String> = args.into_iter().map(Into::into).collect();
    let idx = collected
        .iter()
        .position(|arg| arg == ELEVATED_CLEANUP_FLAG)?;
    let req = collected.get(idx + 1)?.trim();
    let out = collected.get(idx + 2)?.trim();
    if req.is_empty() || out.is_empty() {
        return None;
    }
    Some((PathBuf::from(req), PathBuf::from(out)))
}

/// Parses `--elevated-restore-point <app_name> <output_json_path>` from process arguments.
pub fn parse_elevated_restore_point_args<I, S>(args: I) -> Option<(String, PathBuf)>
where
    I: IntoIterator<Item = S>,
    S: Into<String>,
{
    let collected: Vec<String> = args.into_iter().map(Into::into).collect();
    let idx = collected
        .iter()
        .position(|arg| arg == ELEVATED_RESTORE_POINT_FLAG)?;
    let app_name = collected.get(idx + 1)?.trim();
    let out = collected.get(idx + 2)?.trim();
    if app_name.is_empty() || out.is_empty() {
        return None;
    }
    Some((app_name.to_string(), PathBuf::from(out)))
}

/// Safe Windows Registry container keys where deleting a single app-specific VALUE (never the key itself)
/// is permitted during leftover cleanup (e.g. `MuiCache` or `Run` startup leftovers).
const ALLOWED_REGISTRY_VALUE_CONTAINERS: &[&str] = &[
    r"HKCU\SOFTWARE\CLASSES\LOCAL SETTINGS\SOFTWARE\MICROSOFT\WINDOWS\SHELL\MUICACHE",
    r"HKCU\SOFTWARE\MICROSOFT\WINDOWS\CURRENTVERSION\RUN",
    r"HKCU\SOFTWARE\MICROSOFT\WINDOWS\CURRENTVERSION\RUNONCE",
    r"HKLM\SOFTWARE\MICROSOFT\WINDOWS\CURRENTVERSION\RUN",
    r"HKLM\SOFTWARE\MICROSOFT\WINDOWS\CURRENTVERSION\RUNONCE",
    r"HKLM\SOFTWARE\WOW6432NODE\MICROSOFT\WINDOWS\CURRENTVERSION\RUN",
    r"HKLM\SOFTWARE\WOW6432NODE\MICROSOFT\WINDOWS\CURRENTVERSION\RUNONCE",
    r"HKCU\SOFTWARE\MICROSOFT\WINDOWS NT\CURRENTVERSION\APPCOMPATFLAGS\COMPATIBILITY ASSISTANT\STORE",
];

/// Returns `true` when deleting a single registry value under `key_path` is forbidden.
pub fn is_blocked_registry_value(key_path: &str, value_name: &str) -> bool {
    let trimmed_val = value_name.trim();
    if trimmed_val.is_empty() {
        return true;
    }
    let norm_key = normalize_registry_key(key_path).to_ascii_uppercase();
    if !ALLOWED_REGISTRY_VALUE_CONTAINERS.contains(&norm_key.as_str()) {
        return true;
    }
    let lower_val = trimmed_val.to_ascii_lowercase();
    lower_val.contains("\\windows\\system32\\")
        || lower_val.contains("\\windows\\syswow64\\")
        || lower_val.contains("\\windows\\explorer.exe")
        || lower_val.contains("windowsdefender")
        || lower_val.contains("securityhealth")
}

/// Parses a Windows `DisplayIcon` string such as `"C:\Path\app.exe",0`, `C:\Path\app.ico`,
/// or `C:\Path\app.exe,-101` into `(file_path, icon_index)`.
#[cfg(any(target_os = "windows", test))]
pub fn parse_display_icon_location(raw: &str) -> Option<(String, i32)> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }

    if let Some(after_quote) = trimmed.strip_prefix('"') {
        let close_idx = after_quote.find('"')?;
        let path = after_quote[..close_idx].trim();
        if path.is_empty() {
            return None;
        }
        let rest = after_quote[close_idx + 1..].trim();
        let index = rest
            .strip_prefix(',')
            .and_then(|num| num.trim().parse::<i32>().ok())
            .unwrap_or(0);
        return Some((path.to_string(), index));
    }

    if let Some((path_part, idx_part)) = trimmed.rsplit_once(',')
        && let Ok(index) = idx_part.trim().parse::<i32>()
    {
        let path = path_part.trim();
        if !path.is_empty() {
            return Some((path.to_string(), index));
        }
    }

    Some((trimmed.to_string(), 0))
}

/// Encodes raw 32-bit RGBA pixels into a `data:image/png;base64,...` URL using zero external crates.
/// Uses standard valid uncompressed zlib blocks (`DEFLATE` stored blocks), keeping small 24×24 icons ~2.5 KB.
#[cfg(any(target_os = "windows", test))]
pub fn encode_rgba_to_png_data_url(width: u32, height: u32, rgba: &[u8]) -> Option<String> {
    let expected_len = usize::try_from(width)
        .ok()?
        .checked_mul(usize::try_from(height).ok()?)?
        .checked_mul(4)?;
    if width == 0 || height == 0 || rgba.len() != expected_len {
        return None;
    }

    let row_bytes = usize::try_from(width).ok()?.checked_mul(4)?;
    let mut scanlines = Vec::with_capacity(usize::try_from(height).ok()? * (row_bytes + 1));
    for y in 0..usize::try_from(height).ok()? {
        scanlines.push(0u8); // Filter type 0 (None)
        let start = y * row_bytes;
        scanlines.extend_from_slice(&rgba[start..start + row_bytes]);
    }

    // Wrap raw scanlines in valid zlib (CMF=0x78, FLG=0x01) + stored DEFLATE blocks + Adler-32.
    let mut zlib = Vec::with_capacity(scanlines.len() + 32);
    zlib.push(0x78);
    zlib.push(0x01);
    let mut offset = 0usize;
    while offset < scanlines.len() {
        let chunk_len = (scanlines.len() - offset).min(65_535);
        let is_final = offset + chunk_len >= scanlines.len();
        zlib.push(if is_final { 0x01 } else { 0x00 });
        let len16 = u16::try_from(chunk_len).ok()?;
        let nlen16 = !len16;
        zlib.extend_from_slice(&len16.to_le_bytes());
        zlib.extend_from_slice(&nlen16.to_le_bytes());
        zlib.extend_from_slice(&scanlines[offset..offset + chunk_len]);
        offset += chunk_len;
    }
    let adler = adler32(&scanlines);
    zlib.extend_from_slice(&adler.to_be_bytes());

    let mut png = Vec::with_capacity(zlib.len() + 64);
    png.extend_from_slice(&[137, 80, 78, 71, 13, 10, 26, 10]);

    let mut ihdr = [0u8; 13];
    ihdr[0..4].copy_from_slice(&width.to_be_bytes());
    ihdr[4..8].copy_from_slice(&height.to_be_bytes());
    ihdr[8] = 8; // 8-bit depth
    ihdr[9] = 6; // RGBA color type
    write_png_chunk(&mut png, *b"IHDR", &ihdr);
    write_png_chunk(&mut png, *b"IDAT", &zlib);
    write_png_chunk(&mut png, *b"IEND", &[]);

    Some(format!("data:image/png;base64,{}", encode_base64(&png)))
}

#[cfg(any(target_os = "windows", test))]
fn write_png_chunk(out: &mut Vec<u8>, chunk_type: [u8; 4], data: &[u8]) {
    let len = u32::try_from(data.len()).unwrap_or(0);
    out.extend_from_slice(&len.to_be_bytes());
    out.extend_from_slice(&chunk_type);
    out.extend_from_slice(data);
    let crc = crc32(&chunk_type, data);
    out.extend_from_slice(&crc.to_be_bytes());
}

#[cfg(any(target_os = "windows", test))]
fn crc32(chunk_type: &[u8; 4], data: &[u8]) -> u32 {
    let mut crc = 0xFFFF_FFFFu32;
    for &byte in chunk_type.iter().chain(data.iter()) {
        crc ^= u32::from(byte);
        for _ in 0..8 {
            if (crc & 1) != 0 {
                crc = (crc >> 1) ^ 0xEDB8_8320;
            } else {
                crc >>= 1;
            }
        }
    }
    !crc
}

#[cfg(any(target_os = "windows", test))]
fn adler32(data: &[u8]) -> u32 {
    const MOD_ADLER: u32 = 65_521;
    let mut a = 1u32;
    let mut b = 0u32;
    for &byte in data {
        a = (a + u32::from(byte)) % MOD_ADLER;
        b = (b + a) % MOD_ADLER;
    }
    (b << 16) | a
}

#[cfg(any(target_os = "windows", test))]
pub(crate) fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = u32::from(chunk[0]);
        let b1 = if chunk.len() > 1 {
            u32::from(chunk[1])
        } else {
            0
        };
        let b2 = if chunk.len() > 2 {
            u32::from(chunk[2])
        } else {
            0
        };
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3F) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3F) as usize] as char);
        out.push(if chunk.len() > 1 {
            TABLE[((triple >> 6) & 0x3F) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TABLE[(triple & 0x3F) as usize] as char
        } else {
            '='
        });
    }
    out
}

/// Returns `true` when removing a filesystem path typically requires Administrator (UAC) rights.
pub fn path_requires_elevation(raw_path: &str) -> bool {
    let norm = normalize_windows_path(raw_path);
    let stripped = norm.get(2..).unwrap_or(norm.as_str());
    stripped.starts_with("\\program files\\")
        || stripped == "\\program files"
        || stripped.starts_with("\\program files (x86)\\")
        || stripped == "\\program files (x86)"
        || stripped.starts_with("\\programdata\\")
        || stripped == "\\programdata"
        || stripped.starts_with("\\users\\public\\")
        || stripped.starts_with("\\windows\\")
        || stripped == "\\windows"
}

/// Returns `true` when removing `item` typically requires Administrator (UAC) privileges on Windows
/// (such as `Program Files`, `Program Files (x86)`, `ProgramData`, `Users\Public`, or `HKLM\` keys).
pub fn item_requires_elevation(item: &LeftoverItem) -> bool {
    match item.kind {
        LeftoverKind::RegistryKey | LeftoverKind::RegistryValue => {
            normalize_registry_key(&item.path).starts_with("HKLM\\")
        }
        LeftoverKind::File | LeftoverKind::Directory => path_requires_elevation(&item.path),
    }
}

/// Returns `true` when executing `request` needs UAC Administrator privileges on Windows.
pub fn request_requires_elevation(request: &CleanupRequest) -> bool {
    request.create_restore_point || request.selected_items.iter().any(item_requires_elevation)
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;

    use super::{
        ELEVATED_CLEANUP_FLAG, clean_msi_source_path, encode_rgba_to_png_data_url,
        extract_msi_product_guid, extract_search_tokens, extract_search_tokens_with_location,
        is_blocked_appx_package, is_blocked_fs_path, is_blocked_registry_key,
        is_blocked_registry_value, is_broken_msi_exit_code, is_generic_or_too_short_token,
        item_requires_elevation, matches_candidate_name, normalize_msi_uninstall_command,
        pack_msi_product_guid, parse_display_icon_location, parse_elevated_cleanup_args,
        parse_uninstall_command, path_requires_elevation, request_requires_elevation,
    };
    use crate::uninstaller::types::{
        CleanupRequest, LeftoverConfidence, LeftoverItem, LeftoverKind,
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
        assert!(!is_blocked_fs_path(
            r"C:\Users\alice\AppData\Roaming\Microsoft\Windows\Start Menu\Programs\Discord\Discord.lnk"
        ));
        assert!(!is_blocked_fs_path(
            r"C:\ProgramData\Microsoft\Windows\Start Menu\Programs\OldApp.lnk"
        ));
        assert!(!is_blocked_fs_path(
            r"C:\Users\alice\AppData\Local\Packages\SpotifyAB.SpotifyMusic_zpdnekdrzrea0"
        ));
        assert!(is_blocked_fs_path(
            r"C:\Program Files\WindowsApps\SpotifyAB.SpotifyMusic_1.0"
        ));
        assert!(is_blocked_fs_path(
            r"C:\ProgramData\Microsoft\Windows\Start Menu\Programs\Administrative Tools"
        ));
        assert!(is_blocked_fs_path(
            r"C:\Users\alice\AppData\Local\Packages\Microsoft.WindowsStore_8wekyb3d8bbwe"
        ));
        assert!(is_blocked_appx_package("Microsoft.WindowsStore"));
        assert!(is_blocked_appx_package("Microsoft.VCLibs.140.00"));
        assert!(is_blocked_appx_package(
            "Microsoft.Windows.ShellExperienceHost"
        ));
        assert!(!is_blocked_appx_package("SpotifyAB.SpotifyMusic"));
        assert!(!is_blocked_appx_package("5319275A.WhatsAppDesktop"));
        assert!(path_requires_elevation(
            r"C:\Users\Public\Desktop\OldGame.lnk"
        ));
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

        // Safe leaf carve-outs for broken third-party Uninstall & MSI Product keys
        assert!(!is_blocked_registry_key(
            r"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\{12345678-1234-1234-1234-123456789ABC}"
        ));
        assert!(!is_blocked_registry_key(
            r"HKLM\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\cloudflared"
        ));
        assert!(!is_blocked_registry_key(
            r"HKLM\SOFTWARE\Classes\Installer\Products\8765432143214321214321436587A9CB"
        ));
        // Parent containers and Microsoft/Windows uninstall leaves MUST remain hard-blocked!
        assert!(is_blocked_registry_key(
            r"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall"
        ));
        assert!(is_blocked_registry_key(
            r"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\Microsoft Edge"
        ));
        assert!(is_blocked_registry_key(
            r"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\KB5034441"
        ));
        assert!(is_blocked_registry_key(
            r"HKLM\SOFTWARE\Classes\Installer\Products"
        ));
        assert!(is_blocked_registry_key(
            r"HKLM\SOFTWARE\Classes\Installer\Products\NotA32CharHexGuid"
        ));
    }

    #[test]
    fn extracts_packs_and_normalizes_msi_uninstaller_commands() {
        let guid = extract_msi_product_guid(
            r"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\{26A24AE4-039D-4CA4-87B4-2F32180111F0}",
            Some(r"MsiExec.exe /I{26A24AE4-039D-4CA4-87B4-2F32180111F0}"),
        );
        assert_eq!(
            guid.as_deref(),
            Some("{26A24AE4-039D-4CA4-87B4-2F32180111F0}")
        );
        // Official Windows Installer GUID packing vector:
        assert_eq!(
            pack_msi_product_guid("{26A24AE4-039D-4CA4-87B4-2F32180111F0}").as_deref(),
            Some("4EA42A62D9304AC4784BF2238110110F")
        );

        let (exe, args, fixed) = normalize_msi_uninstall_command(
            "MsiExec.exe",
            "/I{26A24AE4-039D-4CA4-87B4-2F32180111F0}",
        );
        assert_eq!(exe, "MsiExec.exe");
        assert_eq!(args, "/X{26A24AE4-039D-4CA4-87B4-2F32180111F0}");
        assert!(fixed);

        let (_, unchanged, fixed2) = normalize_msi_uninstall_command(
            "MsiExec.exe",
            "/X{26A24AE4-039D-4CA4-87B4-2F32180111F0}",
        );
        assert_eq!(unchanged, "/X{26A24AE4-039D-4CA4-87B4-2F32180111F0}");
        assert!(!fixed2);

        assert!(is_broken_msi_exit_code(true, Some(1612)));
        assert!(is_broken_msi_exit_code(true, Some(1602)));
        assert!(!is_broken_msi_exit_code(true, Some(0)));
        assert!(!is_broken_msi_exit_code(false, Some(1612)));

        assert_eq!(
            clean_msi_source_path(r"n;1;C:\Users\duongnvq\AppData\Local\Temp\WinGet\"),
            Some(r"C:\Users\duongnvq\AppData\Local\Temp\WinGet\".to_string())
        );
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

    #[test]
    fn detects_when_leftover_cleanup_requires_uac_elevation() {
        let pf_x86 = LeftoverItem {
            id: "1".to_string(),
            kind: LeftoverKind::Directory,
            path: r"C:\Program Files (x86)\Internet Download Manager".to_string(),
            confidence: LeftoverConfidence::High,
            reason: "InstallLocation".to_string(),
            size_bytes: 100,
            value_name: None,
            modified_at_ms: None,
        };
        let appdata = LeftoverItem {
            id: "2".to_string(),
            kind: LeftoverKind::Directory,
            path: r"C:\Users\niand\AppData\Roaming\IDM".to_string(),
            confidence: LeftoverConfidence::Medium,
            reason: "AppData".to_string(),
            size_bytes: 100,
            value_name: None,
            modified_at_ms: None,
        };
        let hklm = LeftoverItem {
            id: "3".to_string(),
            kind: LeftoverKind::RegistryKey,
            path: r"HKLM\SOFTWARE\Tonec\IDM".to_string(),
            confidence: LeftoverConfidence::Medium,
            reason: "Registry".to_string(),
            size_bytes: 0,
            value_name: None,
            modified_at_ms: None,
        };
        let hkcu = LeftoverItem {
            id: "4".to_string(),
            kind: LeftoverKind::RegistryKey,
            path: r"HKCU\Software\DownloadManager".to_string(),
            confidence: LeftoverConfidence::Medium,
            reason: "Registry".to_string(),
            size_bytes: 0,
            value_name: None,
            modified_at_ms: None,
        };

        assert!(item_requires_elevation(&pf_x86));
        assert!(item_requires_elevation(&hklm));
        assert!(!item_requires_elevation(&appdata));
        assert!(!item_requires_elevation(&hkcu));

        let user_only_req = CleanupRequest {
            app_id: "id".to_string(),
            app_name: "App".to_string(),
            selected_items: vec![appdata.clone(), hkcu],
            create_restore_point: false,
        };
        assert!(!request_requires_elevation(&user_only_req));

        let restore_point_req = CleanupRequest {
            create_restore_point: true,
            ..user_only_req.clone()
        };
        assert!(request_requires_elevation(&restore_point_req));

        let pf_req = CleanupRequest {
            selected_items: vec![appdata, pf_x86],
            ..user_only_req
        };
        assert!(request_requires_elevation(&pf_req));

        assert_eq!(
            parse_elevated_cleanup_args([
                "kestrel.exe",
                ELEVATED_CLEANUP_FLAG,
                r"C:\tmp\req.json",
                r"C:\tmp\out.json",
            ]),
            Some((
                PathBuf::from(r"C:\tmp\req.json"),
                PathBuf::from(r"C:\tmp\out.json")
            ))
        );
        assert_eq!(parse_elevated_cleanup_args(["kestrel.exe"]), None);
    }

    #[test]
    fn extracts_install_location_app_id_validates_reg_values_and_encodes_png_icons() {
        let tokens = extract_search_tokens_with_location(
            "OpenCode 2.4.3",
            Some("OpenCode"),
            Some(r"C:\Users\niand\AppData\Local\Programs\ai.opencode.desktop"),
        );
        assert!(
            tokens
                .app_tokens
                .contains(&"ai.opencode.desktop".to_string())
        );
        assert!(matches_candidate_name("ai.opencode.desktop", &tokens).is_some());

        assert!(!is_blocked_registry_value(
            r"HKCU\Software\Classes\Local Settings\Software\Microsoft\Windows\Shell\MuiCache",
            r"C:\Users\niand\AppData\Local\Programs\ai.opencode.desktop\OpenCode.exe.FriendlyAppName"
        ));
        assert!(is_blocked_registry_value(
            r"HKCU\Software\Classes\Local Settings\Software\Microsoft\Windows\Shell\MuiCache",
            r"C:\Windows\System32\notepad.exe"
        ));
        assert!(is_blocked_registry_value(
            r"HKLM\SYSTEM\CurrentControlSet\Services",
            "SomeService"
        ));

        assert_eq!(
            parse_display_icon_location(r#""C:\Program Files\Blender\blender.exe",0"#),
            Some((r"C:\Program Files\Blender\blender.exe".to_string(), 0))
        );
        assert_eq!(
            parse_display_icon_location(r"C:\Apps\app.exe,-101"),
            Some((r"C:\Apps\app.exe".to_string(), -101))
        );

        let data_url =
            encode_rgba_to_png_data_url(2, 2, &[255; 16]).unwrap_or_else(|| unreachable!());
        assert!(data_url.starts_with("data:image/png;base64,iVBORw0KGgo"));
    }
}
