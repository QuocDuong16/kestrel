use std::collections::HashSet;

use uuid::Uuid;

use super::types::{TracedFileEntry, TracedProgram, TracedRegistryEntry};
use crate::uninstaller::safety::{
    is_blocked_fs_path, is_blocked_registry_key, is_blocked_registry_value, normalize_registry_key,
    normalize_windows_path,
};
use crate::uninstaller::types::{
    InstalledApp, LeftoverConfidence, LeftoverItem, LeftoverKind, LeftoverScanResult, ScanMode,
};

const MAX_TRACED_FILES: usize = 5_000;
const MAX_TRACED_REGISTRY: usize = 3_000;

/// Substrings inside normalized lowercase Windows paths representing noisy OS, browser, GPU,
/// telemetry, or Kestrel self-activity that must never be captured as installed-app artifacts.
const NOISE_PATH_FRAGMENTS: &[&str] = &[
    "\\appdata\\local\\temp\\",
    "\\appdata\\local\\kestrel\\",
    "\\appdata\\roaming\\kestrel\\",
    "\\appdata\\local\\google\\chrome\\user data\\",
    "\\appdata\\local\\microsoft\\edge\\user data\\",
    "\\appdata\\local\\bravesoftware\\brave-browser\\user data\\",
    "\\appdata\\roaming\\opera software\\",
    "\\appdata\\roaming\\mozilla\\firefox\\profiles\\",
    "\\appdata\\local\\mozilla\\firefox\\profiles\\",
    "\\appdata\\local\\vivaldi\\user data\\",
    "\\appdata\\roaming\\zen\\profiles\\",
    "\\appdata\\local\\coccoc\\browser\\user data\\",
    "\\appdata\\local\\d3dscache\\",
    "\\appdata\\local\\nvidia\\",
    "\\appdata\\local\\amd\\dxcache\\",
    "\\appdata\\local\\intel\\shadercache\\",
    "\\appdata\\local\\crashdumps\\",
    "\\appdata\\local\\elevateddiagnostics\\",
    "\\appdata\\local\\fontcache\\",
    "\\appdata\\local\\iconcache",
    "\\appdata\\local\\thumbcache",
    "\\appdata\\local\\packages\\microsoft.",
    "\\appdata\\local\\packages\\windows.",
    "\\inetcache\\",
    "\\webcache\\",
    "\\cryptneturlcache\\",
    "\\dxcache\\",
    "\\gpucache\\",
    "\\shadercache\\",
    "\\prefetch\\",
    "\\windows defender\\",
    "\\software distribution\\",
    "\\softwaredistribution\\",
    "\\$recycle.bin\\",
];

const NOISE_FILE_SUFFIXES: &[&str] = &[
    ".tmp",
    ".temp",
    ".etl",
    ".evtx",
    ".crdownload",
    ".part",
    ".kpart",
    ".lock",
    ".journal",
    "-journal",
    "-wal",
    "-shm",
];

/// Shared container folders that must NEVER absorb unrelated sibling entries during folder collapsing.
const SHARED_CONTAINER_TAILS: &[&str] = &[
    "program files",
    "program files (x86)",
    "programdata",
    "programdata\\microsoft\\windows\\start menu\\programs",
    "users\\public\\desktop",
];

const SHARED_USER_CONTAINERS: &[&str] = &[
    "desktop",
    "documents",
    "downloads",
    "appdata",
    "appdata\\local",
    "appdata\\local\\programs",
    "appdata\\local\\packages",
    "appdata\\roaming",
    "appdata\\locallow",
    "appdata\\roaming\\microsoft\\windows\\start menu\\programs",
];

/// Returns `true` when `raw_path` is either hard-blocked by Layer 1 safety OR known volatile
/// OS/browser/cache noise during an installation trace.
pub fn is_trace_noise_path(raw_path: &str) -> bool {
    if is_blocked_fs_path(raw_path) {
        return true;
    }

    let norm = normalize_windows_path(raw_path);
    if norm.is_empty() {
        return true;
    }

    let padded = format!("{norm}\\");
    if NOISE_PATH_FRAGMENTS
        .iter()
        .any(|frag| padded.contains(frag))
    {
        return true;
    }

    if let Some(leaf) = norm.rsplit('\\').next()
        && NOISE_FILE_SUFFIXES
            .iter()
            .any(|suffix| leaf.ends_with(suffix))
    {
        return true;
    }

    false
}

/// Returns `true` if a normalized directory path is a shared multi-app container that should not
/// collapse children under it (e.g. `AppData\Local\Programs` or `Desktop`).
pub fn is_shared_container_dir(raw_path: &str) -> bool {
    let norm = normalize_windows_path(raw_path);
    let tail = if norm.len() >= 3 && norm.as_bytes()[1] == b':' {
        &norm[3..]
    } else {
        norm.trim_start_matches('\\')
    };
    if tail.is_empty() {
        return true;
    }
    if SHARED_CONTAINER_TAILS.contains(&tail) {
        return true;
    }
    if let Some(after_users) = tail.strip_prefix("users\\")
        && let Some((_user, sub)) = after_users.split_once('\\')
    {
        return SHARED_USER_CONTAINERS.contains(&sub);
    }
    false
}

/// Substrings inside normalized uppercase Windows Registry paths that are volatile OS telemetry
/// or Kestrel's own keys.
const NOISE_REGISTRY_FRAGMENTS: &[&str] = &[
    "\\USERASSIST\\",
    "\\BAGMRU\\",
    "\\BAGS\\",
    "\\RECENTDOCS\\",
    "\\COMDLG32\\",
    "\\TYPEDPATHS\\",
    "\\RUNMRU\\",
    "\\FEATUREUSAGE\\",
    "\\PUSHNOTIFICATIONS\\",
    "\\NOTIFICATIONS\\",
    "\\CLOUDCONTENT\\",
    "\\DELIVERYOPTIMIZATION\\",
    "\\WINDOWS DEFENDER\\",
    "\\KESTREL",
];

/// Returns `true` when a traced registry key or value is blocked by Layer 1 safety or known noise.
pub fn is_trace_noise_registry(raw_key: &str, value_name: Option<&str>) -> bool {
    match value_name {
        Some(val) => {
            if is_blocked_registry_value(raw_key, val) {
                return true;
            }
            let upper_val = val.to_ascii_uppercase();
            if upper_val.contains("KESTREL") || upper_val.contains("WINDOWSDEFENDER") {
                return true;
            }
        }
        None => {
            if is_blocked_registry_key(raw_key) {
                return true;
            }
        }
    }

    let upper = normalize_registry_key(raw_key);
    let padded = format!("{upper}\\");
    NOISE_REGISTRY_FRAGMENTS
        .iter()
        .any(|frag| padded.contains(frag))
}

/// Collapses observed raw `(path, is_dir, size_bytes)` records into a clean, deduplicated list of
/// `TracedFileEntry` items: files/subdirs inside a newly created app folder are folded into their
/// parent folder (preserving accurate `size_bytes` and `child_count`), while standalone files such
/// as Desktop/Start Menu shortcuts remain individual entries.
#[cfg(any(target_os = "windows", test))]
pub fn collapse_traced_paths(raw_paths: &[(String, bool, u64)]) -> Vec<TracedFileEntry> {
    let mut dedup: Vec<(String, String, bool, u64)> = Vec::with_capacity(raw_paths.len());
    let mut seen: HashSet<String> = HashSet::with_capacity(raw_paths.len());

    for (path, is_dir, size_bytes) in raw_paths {
        if is_trace_noise_path(path) {
            continue;
        }
        if *is_dir && is_shared_container_dir(path) {
            continue;
        }
        let norm = normalize_windows_path(path);
        if norm.is_empty() || !seen.insert(norm.clone()) {
            continue;
        }
        dedup.push((norm, path.trim().to_string(), *is_dir, *size_bytes));
    }

    // Sort shortest normalized paths first, placing directories before files of equal length.
    dedup.sort_by(|a, b| {
        a.0.len()
            .cmp(&b.0.len())
            .then_with(|| b.2.cmp(&a.2))
            .then_with(|| a.0.cmp(&b.0))
    });

    let mut collapsed: Vec<(String, TracedFileEntry)> = Vec::new();
    for (norm, original_path, is_dir, size_bytes) in dedup {
        let mut parent_idx: Option<usize> = None;
        for (idx, (existing_norm, existing_entry)) in collapsed.iter().enumerate() {
            if existing_entry.is_dir
                && norm.len() > existing_norm.len() + 1
                && norm.starts_with(existing_norm.as_str())
                && norm.as_bytes()[existing_norm.len()] == b'\\'
            {
                parent_idx = Some(idx);
                break;
            }
        }

        if let Some(idx) = parent_idx {
            let parent = &mut collapsed[idx].1;
            parent.child_count = parent.child_count.saturating_add(1);
            if !is_dir {
                parent.size_bytes = parent.size_bytes.saturating_add(size_bytes);
            }
        } else if collapsed.len() < MAX_TRACED_FILES {
            collapsed.push((
                norm,
                TracedFileEntry {
                    path: original_path,
                    is_dir,
                    size_bytes,
                    child_count: 0,
                },
            ));
        }
    }

    // Sort directories first, then largest size descending, then path alphabetically.
    collapsed.sort_by(|a, b| {
        b.1.is_dir
            .cmp(&a.1.is_dir)
            .then_with(|| b.1.size_bytes.cmp(&a.1.size_bytes))
            .then_with(|| a.0.cmp(&b.0))
    });

    collapsed.into_iter().map(|(_, entry)| entry).collect()
}

/// Re-applies Layer 1 filesystem safety filtering and deduplication (used on save, edit, and import).
pub fn sanitize_traced_files(entries: Vec<TracedFileEntry>) -> Vec<TracedFileEntry> {
    let mut out = Vec::with_capacity(entries.len().min(MAX_TRACED_FILES));
    let mut seen = HashSet::with_capacity(entries.len());

    for entry in entries {
        let trimmed = entry.path.trim();
        if trimmed.is_empty() || is_trace_noise_path(trimmed) {
            continue;
        }
        if entry.is_dir && is_shared_container_dir(trimmed) {
            continue;
        }
        let norm = normalize_windows_path(trimmed);
        if !seen.insert(norm) {
            continue;
        }
        out.push(TracedFileEntry {
            path: trimmed.to_string(),
            ..entry
        });
        if out.len() >= MAX_TRACED_FILES {
            break;
        }
    }
    out
}

/// Re-applies Layer 1 registry safety filtering, collapses redundant child keys under an already
/// traced parent key, and deduplicates (used on save, edit, and import).
pub fn sanitize_traced_registry(entries: Vec<TracedRegistryEntry>) -> Vec<TracedRegistryEntry> {
    let mut keys: Vec<(String, TracedRegistryEntry)> = Vec::new();
    let mut values: Vec<(String, String, TracedRegistryEntry)> = Vec::new();
    let mut seen_keys: HashSet<String> = HashSet::new();
    let mut seen_vals: HashSet<(String, String)> = HashSet::new();

    for entry in entries {
        let trimmed_path = entry.path.trim();
        if trimmed_path.is_empty() {
            continue;
        }
        let value_name = entry
            .value_name
            .as_deref()
            .map(str::trim)
            .filter(|v| !v.is_empty())
            .map(ToOwned::to_owned);

        let is_key = entry.is_key && value_name.is_none();
        if is_trace_noise_registry(
            trimmed_path,
            if is_key { None } else { value_name.as_deref() },
        ) {
            continue;
        }

        let norm_key = normalize_registry_key(trimmed_path);
        if is_key {
            if seen_keys.insert(norm_key.clone()) {
                keys.push((
                    norm_key,
                    TracedRegistryEntry {
                        path: trimmed_path.to_string(),
                        value_name: None,
                        is_key: true,
                    },
                ));
            }
        } else if let Some(vname) = value_name {
            let vnorm = vname.to_ascii_lowercase();
            if seen_vals.insert((norm_key.clone(), vnorm.clone())) {
                values.push((
                    norm_key,
                    vnorm,
                    TracedRegistryEntry {
                        path: trimmed_path.to_string(),
                        value_name: Some(vname),
                        is_key: false,
                    },
                ));
            }
        }
    }

    // Collapse child keys under already-traced parent keys.
    keys.sort_by(|a, b| a.0.len().cmp(&b.0.len()).then_with(|| a.0.cmp(&b.0)));
    let mut kept_keys: Vec<(String, TracedRegistryEntry)> = Vec::new();
    for (norm, entry) in keys {
        let covered_by_parent = kept_keys.iter().any(|(parent_norm, _)| {
            norm.len() > parent_norm.len() + 1
                && norm.starts_with(parent_norm.as_str())
                && norm.as_bytes()[parent_norm.len()] == b'\\'
        });
        if !covered_by_parent {
            kept_keys.push((norm, entry));
        }
    }

    let mut result: Vec<TracedRegistryEntry> =
        Vec::with_capacity((kept_keys.len() + values.len()).min(MAX_TRACED_REGISTRY));
    for (_, entry) in kept_keys {
        if result.len() >= MAX_TRACED_REGISTRY {
            break;
        }
        result.push(entry);
    }
    values.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.cmp(&b.1)));
    for (_, _, entry) in values {
        if result.len() >= MAX_TRACED_REGISTRY {
            break;
        }
        result.push(entry);
    }
    result
}

/// Matches a list of traced filesystem paths against currently installed Windows applications by
/// checking whether traced files/folders fall inside an application's `install_location`.
/// This handles reinstalls, upgrades, and in-place overwrites where the Uninstall registry key
/// already existed before tracing began.
pub fn match_installed_app_by_paths(
    traced_paths: &[String],
    installed_apps: &[InstalledApp],
) -> Option<InstalledApp> {
    if traced_paths.is_empty() || installed_apps.is_empty() {
        return None;
    }

    let norm_paths: Vec<String> = traced_paths
        .iter()
        .map(|p| normalize_windows_path(p))
        .filter(|p| !p.is_empty())
        .collect();
    if norm_paths.is_empty() {
        return None;
    }

    let mut best: Option<(usize, usize, &InstalledApp)> = None;
    for app in installed_apps {
        let Some(ref raw_loc) = app.install_location else {
            continue;
        };
        let norm_loc = normalize_windows_path(raw_loc);
        if norm_loc.len() < 4 || is_shared_container_dir(&norm_loc) {
            continue;
        }
        let prefix = format!("{norm_loc}\\");
        let hits = norm_paths
            .iter()
            .filter(|p| *p == &norm_loc || p.starts_with(prefix.as_str()))
            .count();
        if hits == 0 {
            continue;
        }
        let better = match best {
            None => true,
            Some((best_hits, best_len, _)) => {
                hits > best_hits || (hits == best_hits && norm_loc.len() > best_len)
            }
        };
        if better {
            best = Some((hits, norm_loc.len(), app));
        }
    }

    best.map(|(_, _, app)| app.clone())
}

/// Infers a sensible top-level install folder from traced entries even when all captured items are
/// individual files inside a pre-existing directory (e.g. reinstall/upgrade).
pub fn infer_common_install_dir(files: &[TracedFileEntry]) -> Option<String> {
    if let Some(dir) = files
        .iter()
        .find(|f| f.is_dir && !is_shared_container_dir(&f.path))
    {
        return Some(dir.path.clone());
    }

    let mut counts: std::collections::HashMap<String, (String, usize)> =
        std::collections::HashMap::new();
    for file in files {
        let trimmed = file.path.trim().trim_end_matches(['\\', '/']);
        let Some((parent, _leaf)) = trimmed.rsplit_once(['\\', '/']) else {
            continue;
        };
        if parent.len() < 4 || is_blocked_fs_path(parent) || is_shared_container_dir(parent) {
            continue;
        }
        let norm = normalize_windows_path(parent);
        counts
            .entry(norm)
            .and_modify(|e| e.1 += 1)
            .or_insert_with(|| (parent.to_string(), 1));
    }

    counts
        .into_values()
        .max_by_key(|(path, count)| (*count, std::cmp::Reverse(path.len())))
        .map(|(path, _)| path)
}

/// Derives a human-readable application name from an installer filename such as
/// `OBS-Studio-30.2.3-Windows-Installer-x64.exe` -> `OBS Studio 30.2.3`.
pub fn derive_app_name_from_installer(installer_path: &str) -> String {
    let trimmed = installer_path.trim().trim_matches('"');
    let leaf = trimmed.rsplit(['\\', '/']).next().unwrap_or(trimmed);
    let stem = leaf
        .rsplit_once('.')
        .map(|(base, _ext)| base)
        .unwrap_or(leaf);

    let tokens: Vec<&str> = stem
        .split(['-', '_', ' '])
        .filter(|tok| !tok.is_empty())
        .collect();

    const STRIP_SUFFIXES: &[&str] = &[
        "setup",
        "installer",
        "install",
        "x64",
        "x86",
        "amd64",
        "arm64",
        "win64",
        "win32",
        "windows",
        "full",
        "online",
        "offline",
    ];

    let mut end = tokens.len();
    while end > 1 {
        let last_lower = tokens[end - 1].to_ascii_lowercase();
        if STRIP_SUFFIXES.contains(&last_lower.as_str()) {
            end -= 1;
        } else {
            break;
        }
    }

    let cleaned = tokens[..end].join(" ").trim().to_string();
    if cleaned.is_empty() {
        "Traced Application".to_string()
    } else {
        cleaned
    }
}

/// Converts a saved `TracedProgram` into Kestrel's standard `LeftoverScanResult`, retaining only
/// items that still exist on disk / in the Registry AND pass Layer 1 safety checks. Optionally
/// merges heuristic scan results (deduplicated) when requested by the user.
pub fn build_traced_leftover_scan<F, R>(
    trace: &TracedProgram,
    heuristic: Option<LeftoverScanResult>,
    fs_probe: F,
    reg_exists: R,
) -> LeftoverScanResult
where
    F: Fn(&str) -> Option<(bool, u64, Option<u64>)>,
    R: Fn(&str, Option<&str>) -> bool,
{
    let mut items: Vec<LeftoverItem> = Vec::new();
    let mut seen_fs: HashSet<String> = HashSet::new();
    let mut seen_reg: HashSet<(String, String)> = HashSet::new();
    let mut skipped_blocked_count: usize = 0;

    for file in &trace.files {
        if is_blocked_fs_path(&file.path) || (file.is_dir && is_shared_container_dir(&file.path)) {
            skipped_blocked_count += 1;
            continue;
        }
        let Some((is_dir, live_size, modified_at_ms)) = fs_probe(&file.path) else {
            continue;
        };
        let norm = normalize_windows_path(&file.path);
        if !seen_fs.insert(norm) {
            continue;
        }
        items.push(LeftoverItem {
            id: Uuid::new_v4().to_string(),
            kind: if is_dir {
                LeftoverKind::Directory
            } else {
                LeftoverKind::File
            },
            path: file.path.clone(),
            confidence: LeftoverConfidence::High,
            reason: "Recorded during traced installation".to_string(),
            size_bytes: if live_size > 0 {
                live_size
            } else {
                file.size_bytes
            },
            value_name: None,
            modified_at_ms,
        });
    }

    for reg in &trace.registry_entries {
        let is_key = reg.is_key && reg.value_name.is_none();
        let blocked = if is_key {
            is_blocked_registry_key(&reg.path)
        } else {
            reg.value_name
                .as_deref()
                .is_none_or(|val| is_blocked_registry_value(&reg.path, val))
        };
        if blocked {
            skipped_blocked_count += 1;
            continue;
        }
        if !reg_exists(
            &reg.path,
            if is_key {
                None
            } else {
                reg.value_name.as_deref()
            },
        ) {
            continue;
        }
        let norm_key = normalize_registry_key(&reg.path);
        let val_norm = reg
            .value_name
            .as_deref()
            .unwrap_or_default()
            .to_ascii_lowercase();
        if !seen_reg.insert((norm_key, val_norm)) {
            continue;
        }
        items.push(LeftoverItem {
            id: Uuid::new_v4().to_string(),
            kind: if is_key {
                LeftoverKind::RegistryKey
            } else {
                LeftoverKind::RegistryValue
            },
            path: reg.path.clone(),
            confidence: LeftoverConfidence::High,
            reason: "Recorded during traced installation".to_string(),
            size_bytes: 0,
            value_name: if is_key { None } else { reg.value_name.clone() },
            modified_at_ms: None,
        });
    }

    if let Some(extra) = heuristic {
        skipped_blocked_count = skipped_blocked_count.saturating_add(extra.skipped_blocked_count);
        for item in extra.items {
            match item.kind {
                LeftoverKind::File | LeftoverKind::Directory => {
                    if is_blocked_fs_path(&item.path) {
                        skipped_blocked_count += 1;
                        continue;
                    }
                    let norm = normalize_windows_path(&item.path);
                    if seen_fs.insert(norm) {
                        items.push(item);
                    }
                }
                LeftoverKind::RegistryKey => {
                    if is_blocked_registry_key(&item.path) {
                        skipped_blocked_count += 1;
                        continue;
                    }
                    let norm = normalize_registry_key(&item.path);
                    if seen_reg.insert((norm, String::new())) {
                        items.push(item);
                    }
                }
                LeftoverKind::RegistryValue => {
                    if item
                        .value_name
                        .as_deref()
                        .is_none_or(|v| is_blocked_registry_value(&item.path, v))
                    {
                        skipped_blocked_count += 1;
                        continue;
                    }
                    let norm = normalize_registry_key(&item.path);
                    let val_norm = item
                        .value_name
                        .as_deref()
                        .unwrap_or_default()
                        .to_ascii_lowercase();
                    if seen_reg.insert((norm, val_norm)) {
                        items.push(item);
                    }
                }
            }
        }
    }

    let mut total_reclaimable_bytes = 0u64;
    let mut registry_key_count = 0usize;
    let mut registry_value_count = 0usize;
    let mut folder_count = 0usize;
    let mut file_count = 0usize;

    for item in &items {
        total_reclaimable_bytes = total_reclaimable_bytes.saturating_add(item.size_bytes);
        match item.kind {
            LeftoverKind::RegistryKey => registry_key_count += 1,
            LeftoverKind::RegistryValue => registry_value_count += 1,
            LeftoverKind::Directory => folder_count += 1,
            LeftoverKind::File => file_count += 1,
        }
    }

    LeftoverScanResult {
        app_id: trace
            .matched_app_id
            .clone()
            .unwrap_or_else(|| format!("trace:{}", trace.id)),
        app_name: trace.display_name.clone(),
        scan_mode: ScanMode::Advanced,
        items,
        skipped_blocked_count,
        total_reclaimable_bytes,
        registry_key_count,
        registry_value_count,
        folder_count,
        file_count,
    }
}

#[cfg(test)]
mod tests {
    use super::{
        build_traced_leftover_scan, collapse_traced_paths, derive_app_name_from_installer,
        infer_common_install_dir, is_trace_noise_path, is_trace_noise_registry,
        match_installed_app_by_paths, sanitize_traced_files, sanitize_traced_registry,
    };
    use crate::uninstaller::trace::types::{TracedFileEntry, TracedProgram, TracedRegistryEntry};
    use crate::uninstaller::types::{InstalledApp, LeftoverConfidence, LeftoverKind, RegistryHive};

    #[test]
    fn filters_os_browser_temp_and_blocked_paths_while_keeping_app_files() {
        assert!(is_trace_noise_path(r"C:\Windows\System32\drivers\foo.sys"));
        assert!(is_trace_noise_path(
            r"C:\Users\alice\AppData\Local\Temp\installer_1234.tmp"
        ));
        assert!(is_trace_noise_path(
            r"C:\Users\alice\AppData\Local\Google\Chrome\User Data\Default\Cache\data_1"
        ));
        assert!(is_trace_noise_path(
            r"C:\Users\alice\AppData\Local\kestrel\traces\abc.json"
        ));
        assert!(is_trace_noise_path(r"C:\Program Files\Acme\file.tmp"));

        assert!(!is_trace_noise_path(
            r"C:\Program Files\AcmeStudio\acme.exe"
        ));
        assert!(!is_trace_noise_path(
            r"C:\Users\alice\AppData\Roaming\AcmeStudio\settings.json"
        ));
        assert!(!is_trace_noise_path(r"C:\Users\alice\Desktop\Acme.lnk"));
        assert!(!is_trace_noise_path(
            r"C:\ProgramData\Microsoft\Windows\Start Menu\Programs\Acme\Acme.lnk"
        ));
    }

    #[test]
    fn filters_blocked_and_noisy_registry_entries_and_collapses_subkeys() {
        assert!(is_trace_noise_registry(
            r"HKLM\SYSTEM\CurrentControlSet",
            None
        ));
        assert!(is_trace_noise_registry(
            r"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion",
            None
        ));
        assert!(is_trace_noise_registry(r"HKCU\Software\Kestrel", None));
        assert!(!is_trace_noise_registry(r"HKCU\Software\AcmeStudio", None));
        assert!(!is_trace_noise_registry(
            r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run",
            Some("AcmeTray")
        ));
        assert!(!is_trace_noise_registry(
            r"HKCU\Software\Classes\acme-protocol",
            None
        ));
        assert!(is_trace_noise_registry(r"HKCU\Software\Classes\.exe", None));

        let sanitized = sanitize_traced_registry(vec![
            TracedRegistryEntry {
                path: r"HKCU\Software\AcmeStudio\Settings\Window".to_string(),
                value_name: None,
                is_key: true,
            },
            TracedRegistryEntry {
                path: r"HKCU\Software\AcmeStudio".to_string(),
                value_name: None,
                is_key: true,
            },
            TracedRegistryEntry {
                path: r"HKLM\SYSTEM\CurrentControlSet\Services\WinDefend".to_string(),
                value_name: None,
                is_key: true,
            },
            TracedRegistryEntry {
                path: r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run".to_string(),
                value_name: Some("AcmeTray".to_string()),
                is_key: false,
            },
        ]);

        assert_eq!(sanitized.len(), 2);
        assert_eq!(sanitized[0].path, r"HKCU\Software\AcmeStudio");
        assert!(sanitized[0].is_key);
        assert_eq!(sanitized[1].value_name.as_deref(), Some("AcmeTray"));
        assert!(!sanitized[1].is_key);
    }

    #[test]
    fn collapses_nested_app_files_into_root_dir_while_preserving_standalone_shortcuts() {
        let collapsed = collapse_traced_paths(&[
            (r"C:\Program Files\AcmeStudio".to_string(), true, 0),
            (
                r"C:\Program Files\AcmeStudio\bin\acme.exe".to_string(),
                false,
                5_000,
            ),
            (
                r"C:\Program Files\AcmeStudio\bin\core.dll".to_string(),
                false,
                3_000,
            ),
            (
                r"C:\Users\alice\Desktop\Acme Studio.lnk".to_string(),
                false,
                1_200,
            ),
            // Shared containers must never swallow siblings
            (r"C:\Users\alice\Desktop".to_string(), true, 0),
        ]);

        assert_eq!(collapsed.len(), 2);
        assert_eq!(collapsed[0].path, r"C:\Program Files\AcmeStudio");
        assert!(collapsed[0].is_dir);
        assert_eq!(collapsed[0].size_bytes, 8_000);
        assert_eq!(collapsed[0].child_count, 2);

        assert_eq!(collapsed[1].path, r"C:\Users\alice\Desktop\Acme Studio.lnk");
        assert!(!collapsed[1].is_dir);
        assert_eq!(collapsed[1].size_bytes, 1_200);
    }

    #[test]
    fn derives_clean_display_names_from_installer_paths() {
        assert_eq!(
            derive_app_name_from_installer(
                r"C:\Users\niand\Downloads\OBS-Studio-30.2.3-Windows-Installer-x64.exe"
            ),
            "OBS Studio 30.2.3"
        );
        assert_eq!(
            derive_app_name_from_installer("/home/user/DiscordSetup.exe"),
            "DiscordSetup"
        );
        assert_eq!(
            derive_app_name_from_installer(r"D:\Setups\7z2409-x64.msi"),
            "7z2409"
        );
    }

    #[test]
    fn converts_surviving_trace_artifacts_to_leftover_scan_and_enforces_layer1_safety() {
        let trace = TracedProgram {
            id: "trace-1".to_string(),
            display_name: "Acme Studio".to_string(),
            publisher: Some("Acme Labs".to_string()),
            display_version: Some("1.2.0".to_string()),
            installer_path: Some(r"C:\Downloads\AcmeSetup.exe".to_string()),
            icon_data_url: None,
            matched_app_id: None,
            install_location: Some(r"C:\Program Files\AcmeStudio".to_string()),
            uninstall_string: None,
            traced_at_ms: 1_700_000_000_000,
            duration_secs: 42,
            files: vec![
                TracedFileEntry {
                    path: r"C:\Program Files\AcmeStudio".to_string(),
                    is_dir: true,
                    size_bytes: 12_000,
                    child_count: 5,
                },
                TracedFileEntry {
                    path: r"C:\Users\alice\Desktop\Gone.lnk".to_string(),
                    is_dir: false,
                    size_bytes: 500,
                    child_count: 0,
                },
                TracedFileEntry {
                    path: r"C:\Windows\System32\evil.dll".to_string(),
                    is_dir: false,
                    size_bytes: 100,
                    child_count: 0,
                },
            ],
            registry_entries: vec![
                TracedRegistryEntry {
                    path: r"HKCU\Software\AcmeStudio".to_string(),
                    value_name: None,
                    is_key: true,
                },
                TracedRegistryEntry {
                    path: r"HKLM\SOFTWARE\Microsoft\Windows".to_string(),
                    value_name: None,
                    is_key: true,
                },
            ],
            total_size_bytes: 12_500,
        };

        let scan = build_traced_leftover_scan(
            &trace,
            None,
            |path| {
                if path.ends_with("AcmeStudio") {
                    Some((true, 15_000, Some(123)))
                } else {
                    None
                }
            },
            |key, _val| key.ends_with("AcmeStudio"),
        );

        assert_eq!(scan.skipped_blocked_count, 2);
        assert_eq!(scan.items.len(), 2);
        assert_eq!(scan.folder_count, 1);
        assert_eq!(scan.registry_key_count, 1);
        assert_eq!(scan.total_reclaimable_bytes, 15_000);
        assert!(
            scan.items
                .iter()
                .all(|i| i.confidence == LeftoverConfidence::High)
        );
        assert_eq!(scan.items[0].kind, LeftoverKind::Directory);
        assert_eq!(scan.items[1].kind, LeftoverKind::RegistryKey);

        let cleaned = sanitize_traced_files(trace.files);
        assert_eq!(cleaned.len(), 2);
    }

    #[test]
    fn matches_existing_installed_app_by_traced_file_paths_on_reinstall() {
        let revo = InstalledApp {
            id: r"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\Revo Uninstaller"
                .to_string(),
            display_name: "Revo Uninstaller 2.7.5".to_string(),
            publisher: Some("VS Revo Group, Ltd.".to_string()),
            display_version: Some("2.7.5".to_string()),
            install_location: Some(r"C:\Program Files\VS Revo Group\Revo Uninstaller\".to_string()),
            uninstall_string: Some(
                r"C:\Program Files\VS Revo Group\Revo Uninstaller\unins000.exe".to_string(),
            ),
            quiet_uninstall_string: None,
            estimated_size_kb: 33_500,
            install_date: Some("20261223".to_string()),
            registry_key_path:
                r"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\Revo Uninstaller"
                    .to_string(),
            hive: RegistryHive::Hklm,
            architecture: "64-bit".to_string(),
            url_info_about: None,
            display_icon: None,
            icon_data_url: None,
            package_full_name: None,
            package_family_name: None,
        };

        let traced_paths = vec![
            r"C:\Program Files\VS Revo Group\Revo Uninstaller\RevoUnin.exe".to_string(),
            r"C:\Program Files\VS Revo Group\Revo Uninstaller\unins000.exe".to_string(),
            r"C:\Users\alice\Desktop\Revo Uninstaller.lnk".to_string(),
        ];

        let matched = match_installed_app_by_paths(&traced_paths, &[revo]);
        assert_eq!(
            matched.as_ref().map(|a| a.display_name.as_str()),
            Some("Revo Uninstaller 2.7.5")
        );

        let inferred = infer_common_install_dir(&[
            TracedFileEntry {
                path: r"C:\Program Files\VS Revo Group\Revo Uninstaller\RevoUnin.exe".to_string(),
                is_dir: false,
                size_bytes: 5_000,
                child_count: 0,
            },
            TracedFileEntry {
                path: r"C:\Program Files\VS Revo Group\Revo Uninstaller\unins000.exe".to_string(),
                is_dir: false,
                size_bytes: 2_000,
                child_count: 0,
            },
        ]);
        assert_eq!(
            inferred.as_deref(),
            Some(r"C:\Program Files\VS Revo Group\Revo Uninstaller")
        );
    }
}
