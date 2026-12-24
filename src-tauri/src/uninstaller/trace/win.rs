#![cfg(target_os = "windows")]

use std::collections::{HashMap, HashSet};
use std::env;
use std::ffi::c_void;
use std::fs;
use std::mem::size_of;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::UNIX_EPOCH;

use tracing::{debug, info, warn};
use windows::Win32::Foundation::{
    CloseHandle, ERROR_FILE_NOT_FOUND, ERROR_MORE_DATA, ERROR_NO_MORE_ITEMS, ERROR_SUCCESS, HANDLE,
    WAIT_OBJECT_0,
};
use windows::Win32::Storage::FileSystem::{
    CreateFileW, FILE_ACTION_ADDED, FILE_ACTION_RENAMED_NEW_NAME, FILE_FLAG_BACKUP_SEMANTICS,
    FILE_FLAG_OVERLAPPED, FILE_LIST_DIRECTORY, FILE_NOTIFY_CHANGE_DIR_NAME,
    FILE_NOTIFY_CHANGE_FILE_NAME, FILE_NOTIFY_INFORMATION, FILE_SHARE_DELETE, FILE_SHARE_READ,
    FILE_SHARE_WRITE, OPEN_EXISTING, ReadDirectoryChangesW,
};
use windows::Win32::System::IO::{CancelIoEx, GetOverlappedResult, OVERLAPPED};
use windows::Win32::System::Registry::{
    HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_ENUMERATE_SUB_KEYS, KEY_QUERY_VALUE, KEY_READ,
    KEY_WRITE, REG_OPTION_NON_VOLATILE, REG_SAM_FLAGS, REG_SZ, RegCloseKey, RegCreateKeyExW,
    RegDeleteTreeW, RegEnumKeyExW, RegEnumValueW, RegOpenKeyExW, RegQueryValueExW, RegSetValueExW,
};
use windows::Win32::System::Threading::{CreateEventW, INFINITE, ResetEvent, WaitForSingleObject};
use windows::Win32::UI::Shell::{SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW, ShellExecuteExW};
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
use windows::core::{PCWSTR, PWSTR};

use super::filter::{
    collapse_traced_paths, is_trace_noise_path, is_trace_noise_registry,
    match_installed_app_by_paths,
};
use super::types::{TracedFileEntry, TracedRegistryEntry};
use crate::uninstaller::list_installed_apps;
use crate::uninstaller::safety::{normalize_registry_key, normalize_windows_path};
use crate::uninstaller::types::InstalledApp;

const WATCH_BUFFER_U32S: usize = 16_384; // 64 KB, 4-byte aligned for FILE_NOTIFY_INFORMATION
const MAX_DIR_WALK_ENTRIES: usize = 4_000;
const MAX_DIR_WALK_DEPTH: usize = 6;
const MAX_REG_KEYS_PER_ROOT: usize = 15_000;

type ObservedPathMap = HashMap<String, (String, bool)>;
type RegistryValueMap = HashMap<(String, String), (String, String)>;

struct OwnedHandle(HANDLE);

impl Drop for OwnedHandle {
    fn drop(&mut self) {
        if !self.0.is_invalid() {
            // SAFETY: `self.0` is an exclusively owned Win32 kernel handle.
            unsafe {
                let _ = CloseHandle(self.0);
            }
        }
    }
}

struct OwnedHkey(HKEY);

impl Drop for OwnedHkey {
    fn drop(&mut self) {
        // SAFETY: `self.0` was opened via `RegOpenKeyExW` and is owned exclusively by this guard.
        unsafe {
            let _ = RegCloseKey(self.0);
        }
    }
}

fn to_wide_null(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn open_subkey(root: HKEY, subkey: &str, access: u32) -> Option<OwnedHkey> {
    let wide = to_wide_null(subkey);
    let mut handle = HKEY::default();
    // SAFETY: `wide` is NUL-terminated UTF-16 and `handle` is stack-allocated.
    let status = unsafe {
        RegOpenKeyExW(
            root,
            PCWSTR(wide.as_ptr()),
            Some(0),
            REG_SAM_FLAGS(access),
            &mut handle,
        )
    };
    if status == ERROR_SUCCESS {
        Some(OwnedHkey(handle))
    } else {
        None
    }
}

fn enum_subkey_names(key: HKEY) -> Vec<String> {
    let mut names = Vec::new();
    let mut index: u32 = 0;

    loop {
        let mut buf = [0u16; 512];
        let mut len = u32::try_from(buf.len()).unwrap_or(512);
        // SAFETY: `buf` is a valid mutable UTF-16 buffer of length `len`.
        let status = unsafe {
            RegEnumKeyExW(
                key,
                index,
                Some(PWSTR(buf.as_mut_ptr())),
                &mut len,
                None,
                None,
                None,
                None,
            )
        };
        if status == ERROR_NO_MORE_ITEMS {
            break;
        }
        if status == ERROR_SUCCESS {
            let name = String::from_utf16_lossy(&buf[..len as usize]);
            if !name.is_empty() {
                names.push(name);
            }
        } else if status != ERROR_MORE_DATA {
            break;
        }
        index = index.saturating_add(1);
    }

    names
}

fn enum_value_names(key: HKEY) -> Vec<String> {
    let mut names = Vec::new();
    let mut index: u32 = 0;

    loop {
        let mut name_buf = [0u16; 512];
        let mut name_len = u32::try_from(name_buf.len()).unwrap_or(512);
        // SAFETY: `name_buf` is stack-allocated with exact UTF-16 capacity `name_len`.
        let status = unsafe {
            RegEnumValueW(
                key,
                index,
                Some(PWSTR(name_buf.as_mut_ptr())),
                &mut name_len,
                None,
                None,
                None,
                None,
            )
        };
        if status == ERROR_NO_MORE_ITEMS {
            break;
        }
        if status == ERROR_SUCCESS {
            let name = String::from_utf16_lossy(&name_buf[..name_len as usize]);
            if !name.is_empty() {
                names.push(name);
            }
        } else if status != ERROR_MORE_DATA {
            break;
        }
        index = index.saturating_add(1);
    }

    names
}

/// Snapshot of scoped Windows Registry trees taken right before and right after an install trace.
pub struct RegistrySnapshot {
    pub keys: HashMap<String, String>,
    pub values: RegistryValueMap,
    pub installed_app_ids: HashSet<String>,
}

fn should_skip_software_top_subkey(name: &str) -> bool {
    let upper = name.to_ascii_uppercase();
    matches!(
        upper.as_str(),
        "MICROSOFT"
            | "WINDOWS"
            | "CLASSES"
            | "POLICIES"
            | "CLIENTS"
            | "ODBC"
            | "REGISTEREDAPPLICATIONS"
            | "DEFAULTUSERENVIRONMENT"
            | "WOW6432NODE"
            | "KESTREL"
    )
}

fn snapshot_software_branch(
    root: HKEY,
    subpath: &str,
    display_prefix: &str,
    max_depth: usize,
    out: &mut HashMap<String, String>,
) {
    let Some(root_handle) = open_subkey(root, subpath, (KEY_READ | KEY_ENUMERATE_SUB_KEYS).0)
    else {
        return;
    };
    let mut visited = 0usize;

    for top_name in enum_subkey_names(root_handle.0) {
        if visited >= MAX_REG_KEYS_PER_ROOT {
            break;
        }
        if should_skip_software_top_subkey(&top_name) {
            continue;
        }
        let top_display = format!("{display_prefix}\\{top_name}");
        if is_trace_noise_registry(&top_display, None) {
            continue;
        }
        out.insert(normalize_registry_key(&top_display), top_display.clone());
        visited += 1;

        if max_depth >= 2 {
            let top_subpath = format!("{subpath}\\{top_name}");
            if let Some(child_handle) =
                open_subkey(root, &top_subpath, (KEY_READ | KEY_ENUMERATE_SUB_KEYS).0)
            {
                for child_name in enum_subkey_names(child_handle.0) {
                    if visited >= MAX_REG_KEYS_PER_ROOT {
                        break;
                    }
                    let child_display = format!("{top_display}\\{child_name}");
                    if !is_trace_noise_registry(&child_display, None) {
                        out.insert(normalize_registry_key(&child_display), child_display);
                        visited += 1;
                    }
                }
            }
        }
    }
}

fn snapshot_single_level_keys(
    root: HKEY,
    subpath: &str,
    display_prefix: &str,
    out: &mut HashMap<String, String>,
) {
    let Some(handle) = open_subkey(root, subpath, (KEY_READ | KEY_ENUMERATE_SUB_KEYS).0) else {
        return;
    };
    for name in enum_subkey_names(handle.0) {
        let full = format!("{display_prefix}\\{name}");
        if !is_trace_noise_registry(&full, None) {
            out.insert(normalize_registry_key(&full), full);
        }
    }
}

pub fn capture_registry_snapshot(include_installed_apps: bool) -> RegistrySnapshot {
    let mut keys: HashMap<String, String> = HashMap::new();
    let mut values: RegistryValueMap = HashMap::new();

    // 1. Third-party SOFTWARE branches (depth 2: Vendor + App)
    snapshot_software_branch(
        HKEY_CURRENT_USER,
        "Software",
        r"HKCU\Software",
        2,
        &mut keys,
    );
    snapshot_software_branch(
        HKEY_LOCAL_MACHINE,
        "SOFTWARE",
        r"HKLM\SOFTWARE",
        2,
        &mut keys,
    );
    snapshot_software_branch(
        HKEY_LOCAL_MACHINE,
        r"SOFTWARE\WOW6432Node",
        r"HKLM\SOFTWARE\WOW6432Node",
        2,
        &mut keys,
    );

    // 2. Uninstall hives (single-level third-party app leaves)
    snapshot_single_level_keys(
        HKEY_LOCAL_MACHINE,
        r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall",
        r"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall",
        &mut keys,
    );
    snapshot_single_level_keys(
        HKEY_LOCAL_MACHINE,
        r"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall",
        r"HKLM\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall",
        &mut keys,
    );
    snapshot_single_level_keys(
        HKEY_CURRENT_USER,
        r"Software\Microsoft\Windows\CurrentVersion\Uninstall",
        r"HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall",
        &mut keys,
    );

    // 3. HKCU\Software\Classes (shallow custom URL protocols / ProgIDs)
    snapshot_single_level_keys(
        HKEY_CURRENT_USER,
        r"Software\Classes",
        r"HKCU\Software\Classes",
        &mut keys,
    );

    // 4. Startup Run / RunOnce values
    const VALUE_CONTAINERS: &[(HKEY, &str, &str)] = &[
        (
            HKEY_CURRENT_USER,
            r"Software\Microsoft\Windows\CurrentVersion\Run",
            r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run",
        ),
        (
            HKEY_CURRENT_USER,
            r"Software\Microsoft\Windows\CurrentVersion\RunOnce",
            r"HKCU\Software\Microsoft\Windows\CurrentVersion\RunOnce",
        ),
        (
            HKEY_LOCAL_MACHINE,
            r"SOFTWARE\Microsoft\Windows\CurrentVersion\Run",
            r"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\Run",
        ),
        (
            HKEY_LOCAL_MACHINE,
            r"SOFTWARE\Microsoft\Windows\CurrentVersion\RunOnce",
            r"HKLM\SOFTWARE\Microsoft\Windows\CurrentVersion\RunOnce",
        ),
        (
            HKEY_LOCAL_MACHINE,
            r"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Run",
            r"HKLM\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Run",
        ),
        (
            HKEY_LOCAL_MACHINE,
            r"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\RunOnce",
            r"HKLM\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\RunOnce",
        ),
    ];

    for &(root, subpath, display_key) in VALUE_CONTAINERS {
        let Some(handle) = open_subkey(root, subpath, KEY_QUERY_VALUE.0) else {
            continue;
        };
        let norm_key = normalize_registry_key(display_key);
        for val_name in enum_value_names(handle.0) {
            if !is_trace_noise_registry(display_key, Some(&val_name)) {
                values.insert(
                    (norm_key.clone(), val_name.to_ascii_lowercase()),
                    (display_key.to_string(), val_name),
                );
            }
        }
    }

    let installed_app_ids = if include_installed_apps {
        list_installed_apps()
            .unwrap_or_default()
            .into_iter()
            .map(|app| app.id)
            .collect()
    } else {
        HashSet::new()
    };

    RegistrySnapshot {
        keys,
        values,
        installed_app_ids,
    }
}

pub fn diff_registry_snapshots(
    before: &RegistrySnapshot,
    after: &RegistrySnapshot,
) -> (Vec<TracedRegistryEntry>, Option<InstalledApp>) {
    let mut entries = Vec::new();

    for (norm, display) in &after.keys {
        if !before.keys.contains_key(norm) {
            entries.push(TracedRegistryEntry {
                path: display.clone(),
                value_name: None,
                is_key: true,
            });
        }
    }

    for (norm_pair, (display_key, val_name)) in &after.values {
        if !before.values.contains_key(norm_pair) {
            entries.push(TracedRegistryEntry {
                path: display_key.clone(),
                value_name: Some(val_name.clone()),
                is_key: false,
            });
        }
    }

    // Identify newly registered Uninstall app (prefer the largest/most complete new entry).
    let matched_app = list_installed_apps()
        .unwrap_or_default()
        .into_iter()
        .filter(|app| !before.installed_app_ids.contains(&app.id))
        .max_by_key(|app| {
            let has_uninstall = u64::from(app.uninstall_string.is_some()) * 100_000;
            let has_location = u64::from(app.install_location.is_some()) * 50_000;
            has_uninstall + has_location + app.estimated_size_kb
        });

    (entries, matched_app)
}

pub fn collect_watch_roots(extra_drives: &[String]) -> Vec<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    for env_key in [
        "ProgramFiles",
        "ProgramFiles(x86)",
        "PROGRAMDATA",
        "LOCALAPPDATA",
        "APPDATA",
    ] {
        if let Some(val) = env::var_os(env_key) {
            candidates.push(PathBuf::from(val));
        }
    }
    if let Some(profile) = env::var_os("USERPROFILE") {
        candidates.push(PathBuf::from(profile).join("Desktop"));
    }
    if let Some(public_dir) = env::var_os("PUBLIC") {
        candidates.push(PathBuf::from(public_dir).join("Desktop"));
    }

    for drive in extra_drives {
        let trimmed = drive.trim();
        if trimmed.is_empty() {
            continue;
        }
        let normalized = if trimmed.len() == 1 && trimmed.bytes().all(|b| b.is_ascii_alphabetic()) {
            format!("{}:\\", trimmed.to_ascii_uppercase())
        } else if trimmed.len() == 2 && trimmed.as_bytes()[1] == b':' {
            format!("{}\\", trimmed.to_ascii_uppercase())
        } else {
            trimmed.to_string()
        };
        candidates.push(PathBuf::from(normalized));
    }

    let mut out = Vec::new();
    let mut seen = HashSet::new();
    for path in candidates {
        if !path.is_dir() {
            continue;
        }
        let norm = normalize_windows_path(&path.display().to_string());
        if !norm.is_empty() && seen.insert(norm) {
            out.push(path);
        }
    }
    out
}

pub struct ActivePlatformTrace {
    stop_flag: Arc<AtomicBool>,
    observed: Arc<Mutex<ObservedPathMap>>,
    files_detected: Arc<AtomicUsize>,
    dirs_detected: Arc<AtomicUsize>,
    installer_exited: Arc<AtomicBool>,
    watched_roots: Vec<String>,
    threads: Vec<JoinHandle<()>>,
    before_registry: RegistrySnapshot,
}

impl ActivePlatformTrace {
    pub fn start(extra_drives: &[String], installer_path: Option<&str>) -> Result<Self, String> {
        let before_registry = capture_registry_snapshot(true);
        let roots = collect_watch_roots(extra_drives);
        if roots.is_empty() {
            return Err("No valid Windows directories found to monitor".to_string());
        }

        let stop_flag = Arc::new(AtomicBool::new(false));
        let observed: Arc<Mutex<ObservedPathMap>> = Arc::new(Mutex::new(HashMap::new()));
        let files_detected = Arc::new(AtomicUsize::new(0));
        let dirs_detected = Arc::new(AtomicUsize::new(0));
        let installer_exited = Arc::new(AtomicBool::new(false));
        let mut threads = Vec::with_capacity(roots.len());
        let mut watched_roots = Vec::with_capacity(roots.len());

        for root in roots {
            let root_display = root.display().to_string();
            let stop_c = Arc::clone(&stop_flag);
            let obs_c = Arc::clone(&observed);
            let files_c = Arc::clone(&files_detected);
            let dirs_c = Arc::clone(&dirs_detected);
            let root_for_thread = root_display.clone();

            match thread::Builder::new()
                .name("kestrel-trace-fs".to_string())
                .spawn(move || {
                    watch_directory_loop(&root_for_thread, &stop_c, &obs_c, &files_c, &dirs_c);
                }) {
                Ok(handle) => {
                    watched_roots.push(root_display);
                    threads.push(handle);
                }
                Err(err) => {
                    warn!(root = %root_display, error = %err, "failed to spawn trace watcher thread");
                }
            }
        }

        if let Some(installer) = installer_path {
            launch_installer_monitored(installer, Arc::clone(&installer_exited))?;
        }

        Ok(Self {
            stop_flag,
            observed,
            files_detected,
            dirs_detected,
            installer_exited,
            watched_roots,
            threads,
            before_registry,
        })
    }

    pub fn counts(&self) -> (usize, usize) {
        (
            self.files_detected.load(Ordering::Relaxed),
            self.dirs_detected.load(Ordering::Relaxed),
        )
    }

    pub fn installer_exited(&self) -> bool {
        self.installer_exited.load(Ordering::Relaxed)
    }

    pub fn watched_roots(&self) -> Vec<String> {
        self.watched_roots.clone()
    }

    pub fn stop_without_saving(mut self) {
        self.stop_flag.store(true, Ordering::Relaxed);
        for handle in self.threads.drain(..) {
            let _ = handle.join();
        }
    }

    pub fn finish(
        mut self,
    ) -> (
        Vec<TracedFileEntry>,
        Vec<TracedRegistryEntry>,
        Option<InstalledApp>,
    ) {
        self.stop_flag.store(true, Ordering::Relaxed);
        for handle in self.threads.drain(..) {
            let _ = handle.join();
        }

        let after_registry = capture_registry_snapshot(false);
        let (mut registry_entries, mut matched_app) =
            diff_registry_snapshots(&self.before_registry, &after_registry);

        let mut raw_paths: Vec<(String, bool, u64)> = Vec::new();
        if let Ok(guard) = self.observed.lock() {
            for (original, recorded_is_dir) in guard.values() {
                let p = Path::new(original);
                if let Ok(meta) = fs::metadata(p) {
                    let is_dir = meta.is_dir();
                    let size = if is_dir { 0 } else { meta.len() };
                    raw_paths.push((original.clone(), is_dir, size));
                } else if *recorded_is_dir {
                    // Skip directories that were temporary and already removed before finish.
                    continue;
                }
            }
        }

        // Fallback for reinstalls / in-place upgrades: if the Uninstall key already existed before
        // tracing started, match the installed app via the traced files' parent install_location.
        if matched_app.is_none() && !raw_paths.is_empty() {
            let path_strings: Vec<String> = raw_paths.iter().map(|(p, _, _)| p.clone()).collect();
            let installed = list_installed_apps().unwrap_or_default();
            matched_app = match_installed_app_by_paths(&path_strings, &installed);
        }

        // Also include the matched app's InstallLocation and Uninstall Registry key so reinstalls
        // collapse cleanly and removing the traced app always cleans its Uninstall entry too.
        if let Some(ref app) = matched_app {
            if !app.registry_key_path.trim().is_empty()
                && !is_trace_noise_registry(&app.registry_key_path, None)
            {
                registry_entries.push(TracedRegistryEntry {
                    path: app.registry_key_path.clone(),
                    value_name: None,
                    is_key: true,
                });
            }
            if let Some(ref loc) = app.install_location {
                let loc_path = Path::new(loc);
                if loc_path.is_dir() {
                    let size = bounded_dir_size(loc_path);
                    raw_paths.push((loc.clone(), true, size));
                }
            }
        }

        let mut files = collapse_traced_paths(&raw_paths);
        // Ensure collapsed directories have accurate on-disk byte totals when files were missed
        // due to buffer overflow or custom install path.
        for entry in &mut files {
            if entry.is_dir && entry.size_bytes == 0 {
                entry.size_bytes = bounded_dir_size(Path::new(&entry.path));
            }
        }

        (files, registry_entries, matched_app)
    }
}

fn watch_directory_loop(
    root: &str,
    stop_flag: &AtomicBool,
    observed: &Mutex<ObservedPathMap>,
    files_detected: &AtomicUsize,
    dirs_detected: &AtomicUsize,
) {
    let wide_root = to_wide_null(root);
    // SAFETY: `wide_root` is NUL-terminated UTF-16. Opening with FILE_FLAG_BACKUP_SEMANTICS | OVERLAPPED
    // is the documented way to monitor directories via ReadDirectoryChangesW.
    let dir_handle = match unsafe {
        CreateFileW(
            PCWSTR(wide_root.as_ptr()),
            FILE_LIST_DIRECTORY.0,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            None,
            OPEN_EXISTING,
            FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OVERLAPPED,
            None,
        )
    } {
        Ok(h) => OwnedHandle(h),
        Err(err) => {
            debug!(root, error = %err, "trace watcher could not open root directory");
            return;
        }
    };

    // SAFETY: Anonymous manual-reset event for overlapped completion wait.
    let event_handle = match unsafe { CreateEventW(None, true, false, PCWSTR::null()) } {
        Ok(h) => OwnedHandle(h),
        Err(err) => {
            warn!(root, error = %err, "trace watcher failed to create wait event");
            return;
        }
    };

    let root_trimmed = root.trim_end_matches(['\\', '/']);
    let mut buffer = vec![0u32; WATCH_BUFFER_U32S];
    let buf_bytes = u32::try_from(buffer.len() * size_of::<u32>()).unwrap_or(65_536);

    while !stop_flag.load(Ordering::Relaxed) {
        // SAFETY: `event_handle` is a valid manual-reset event.
        let _ = unsafe { ResetEvent(event_handle.0) };
        let mut overlapped = OVERLAPPED {
            hEvent: event_handle.0,
            ..Default::default()
        };

        // SAFETY: `buffer` stays alive and pinned on this thread's stack/heap for the entire
        // overlapped operation until either completion or `CancelIoEx` + `GetOverlappedResult`.
        let issued = unsafe {
            ReadDirectoryChangesW(
                dir_handle.0,
                buffer.as_mut_ptr().cast::<c_void>(),
                buf_bytes,
                true,
                FILE_NOTIFY_CHANGE_FILE_NAME | FILE_NOTIFY_CHANGE_DIR_NAME,
                None,
                Some(std::ptr::from_mut(&mut overlapped)),
                None,
            )
        };
        if issued.is_err() {
            break;
        }

        let mut completed = false;
        while !stop_flag.load(Ordering::Relaxed) {
            // SAFETY: Waiting up to 150ms on our overlapped event allows rapid stop response.
            let wait = unsafe { WaitForSingleObject(event_handle.0, 150) };
            if wait == WAIT_OBJECT_0 {
                completed = true;
                break;
            }
        }

        if !completed {
            // SAFETY: Cancel pending overlapped I/O before `buffer`/`overlapped` go out of scope!
            unsafe {
                let _ = CancelIoEx(dir_handle.0, Some(std::ptr::from_ref(&overlapped)));
                let mut ignored = 0u32;
                let _ = GetOverlappedResult(dir_handle.0, &overlapped, &mut ignored, true);
            }
            break;
        }

        let mut bytes_transferred = 0u32;
        // SAFETY: `event_handle` was signaled, so `GetOverlappedResult` fetches completion bytes.
        let ok = unsafe {
            GetOverlappedResult(dir_handle.0, &overlapped, &mut bytes_transferred, false)
        };
        if ok.is_err() || bytes_transferred == 0 {
            continue;
        }

        let total_bytes = (bytes_transferred as usize).min(buf_bytes as usize);
        let base_ptr = buffer.as_ptr().cast::<u8>();
        let mut offset = 0usize;

        while offset + size_of::<FILE_NOTIFY_INFORMATION>() <= total_bytes {
            // SAFETY: `offset` is 4-byte aligned (Windows aligns NextEntryOffset to DWORD) and
            // bounds-checked against `total_bytes`.
            let info_ptr = unsafe { base_ptr.add(offset).cast::<FILE_NOTIFY_INFORMATION>() };
            let (next_offset, action, name_len_bytes) = unsafe {
                (
                    (*info_ptr).NextEntryOffset as usize,
                    (*info_ptr).Action,
                    (*info_ptr).FileNameLength as usize,
                )
            };

            if action == FILE_ACTION_ADDED || action == FILE_ACTION_RENAMED_NEW_NAME {
                let name_offset_from_base = offset + 12; // 3 x u32 fields before FileName
                if name_len_bytes >= 2 && name_offset_from_base + name_len_bytes <= total_bytes {
                    let char_count = name_len_bytes / 2;
                    // SAFETY: `FileName` is a UTF-16 array of `char_count` elements within `total_bytes`.
                    let slice = unsafe {
                        std::slice::from_raw_parts(
                            std::ptr::addr_of!((*info_ptr).FileName).cast::<u16>(),
                            char_count,
                        )
                    };
                    let rel = String::from_utf16_lossy(slice);
                    if !rel.is_empty() {
                        let full = format!("{root_trimmed}\\{rel}");
                        if !is_trace_noise_path(&full) {
                            let is_dir = Path::new(&full).is_dir();
                            let norm = normalize_windows_path(&full);
                            if let Ok(mut guard) = observed.lock()
                                && !guard.contains_key(&norm)
                            {
                                guard.insert(norm, (full, is_dir));
                                if is_dir {
                                    dirs_detected.fetch_add(1, Ordering::Relaxed);
                                } else {
                                    files_detected.fetch_add(1, Ordering::Relaxed);
                                }
                            }
                        }
                    }
                }
            }

            if next_offset == 0 {
                break;
            }
            offset = offset.saturating_add(next_offset);
        }
    }
}

fn launch_installer_monitored(
    installer_path: &str,
    installer_exited: Arc<AtomicBool>,
) -> Result<(), String> {
    let trimmed = installer_path.trim().trim_matches('"');
    if trimmed.is_empty() || !Path::new(trimmed).exists() {
        return Err(format!("Installer file not found: {trimmed}"));
    }

    let is_msi = trimmed
        .rsplit_once('.')
        .is_some_and(|(_, ext)| ext.eq_ignore_ascii_case("msi"));

    let (exe_w, args_w) = if is_msi {
        (
            to_wide_null("msiexec.exe"),
            Some(to_wide_null(&format!("/i \"{trimmed}\""))),
        )
    } else {
        (to_wide_null(trimmed), None)
    };
    let verb_w = to_wide_null("open");

    let mut info_struct = SHELLEXECUTEINFOW {
        cbSize: u32::try_from(size_of::<SHELLEXECUTEINFOW>()).unwrap_or_default(),
        fMask: SEE_MASK_NOCLOSEPROCESS,
        lpVerb: PCWSTR(verb_w.as_ptr()),
        lpFile: PCWSTR(exe_w.as_ptr()),
        lpParameters: args_w
            .as_ref()
            .map_or(PCWSTR::null(), |buf| PCWSTR(buf.as_ptr())),
        nShow: SW_SHOWNORMAL.0,
        ..Default::default()
    };

    // SAFETY: All wide string buffers remain alive for the duration of `ShellExecuteExW`.
    unsafe {
        ShellExecuteExW(&mut info_struct)
            .map_err(|err| format!("Failed to launch installer '{trimmed}': {err}"))?;
    }

    info!(installer = trimmed, is_msi, "launched traced installer");

    if !info_struct.hProcess.is_invalid() {
        let raw_handle = info_struct.hProcess.0 as usize;
        let _ = thread::Builder::new()
            .name("kestrel-trace-wait".to_string())
            .spawn(move || {
                let proc_handle = OwnedHandle(HANDLE(raw_handle as *mut c_void));
                // SAFETY: `proc_handle` is a valid process handle from ShellExecuteExW.
                unsafe {
                    let _ = WaitForSingleObject(proc_handle.0, INFINITE);
                }
                installer_exited.store(true, Ordering::Relaxed);
            });
    }

    Ok(())
}

fn bounded_dir_size(path: &Path) -> u64 {
    let Ok(meta) = fs::metadata(path) else {
        return 0;
    };
    if meta.is_file() {
        return meta.len();
    }
    if !meta.is_dir() {
        return 0;
    }

    let mut total = 0u64;
    let mut visited = 0usize;
    let mut stack = vec![(path.to_path_buf(), 0usize)];
    while let Some((dir, depth)) = stack.pop() {
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            visited += 1;
            if visited > MAX_DIR_WALK_ENTRIES {
                return total;
            }
            let Ok(md) = entry.metadata() else {
                continue;
            };
            if md.is_file() {
                total = total.saturating_add(md.len());
            } else if md.is_dir() && depth < MAX_DIR_WALK_DEPTH {
                stack.push((entry.path(), depth + 1));
            }
        }
    }
    total
}

fn path_modified_ms(path: &Path) -> Option<u64> {
    fs::metadata(path)
        .ok()?
        .modified()
        .ok()?
        .duration_since(UNIX_EPOCH)
        .ok()
        .and_then(|d| u64::try_from(d.as_millis()).ok())
}

pub fn probe_fs_entry(path: &str) -> Option<(bool, u64, Option<u64>)> {
    let p = Path::new(path);
    let meta = fs::metadata(p).ok()?;
    let is_dir = meta.is_dir();
    let size = if is_dir {
        bounded_dir_size(p)
    } else {
        meta.len()
    };
    Some((is_dir, size, path_modified_ms(p)))
}

pub fn registry_entry_exists(key_path: &str, value_name: Option<&str>) -> bool {
    let norm = normalize_registry_key(key_path);
    let (root, subpath) = if let Some(rest) = norm.strip_prefix("HKLM\\") {
        (HKEY_LOCAL_MACHINE, rest)
    } else if let Some(rest) = norm.strip_prefix("HKCU\\") {
        (HKEY_CURRENT_USER, rest)
    } else {
        return false;
    };

    let Some(handle) = open_subkey(root, subpath, KEY_READ.0) else {
        return false;
    };
    let Some(val) = value_name else {
        return true;
    };
    let wide_val = to_wide_null(val);
    // SAFETY: Queries existence of value name without reading data.
    let status =
        unsafe { RegQueryValueExW(handle.0, PCWSTR(wide_val.as_ptr()), None, None, None, None) };
    status == ERROR_SUCCESS
}

const CONTEXT_MENU_SUBKEYS: &[&str] = &[
    r"Software\Classes\exefile\shell\KestrelTraceInstall",
    r"Software\Classes\Msi.Package\shell\KestrelTraceInstall",
];

fn set_reg_sz_value(key: HKEY, name: Option<&str>, value: &str) -> Result<(), String> {
    let wide_val = to_wide_null(value);
    let bytes: Vec<u8> = wide_val.iter().flat_map(|u| u.to_le_bytes()).collect();
    let wide_name = name.map(to_wide_null);
    let name_ptr = wide_name
        .as_ref()
        .map_or(PCWSTR::null(), |buf| PCWSTR(buf.as_ptr()));
    // SAFETY: `name_ptr` is either NULL (default value) or NUL-terminated UTF-16, and `bytes`
    // holds a NUL-terminated UTF-16 REG_SZ payload.
    let status = unsafe { RegSetValueExW(key, name_ptr, None, REG_SZ, Some(&bytes)) };
    if status == ERROR_SUCCESS {
        Ok(())
    } else {
        Err(format!("RegSetValueExW failed with code {}", status.0))
    }
}

fn create_hkcu_key(subkey: &str) -> Result<OwnedHkey, String> {
    let wide = to_wide_null(subkey);
    let mut handle = HKEY::default();
    // SAFETY: `wide` is NUL-terminated UTF-16 and `handle` is stack-allocated.
    let status = unsafe {
        RegCreateKeyExW(
            HKEY_CURRENT_USER,
            PCWSTR(wide.as_ptr()),
            None,
            PCWSTR::null(),
            REG_OPTION_NON_VOLATILE,
            KEY_WRITE,
            None,
            &mut handle,
            None,
        )
    };
    if status == ERROR_SUCCESS {
        Ok(OwnedHkey(handle))
    } else {
        Err(format!(
            "RegCreateKeyExW('{subkey}') failed with code {}",
            status.0
        ))
    }
}

/// Registers or removes the Windows Explorer right-click verb ("Install & Trace with Kestrel")
/// for `.exe` and `.msi` files under `HKCU\Software\Classes` (zero UAC required).
pub fn set_shell_context_menu(enabled: bool, language: &str) -> Result<(), String> {
    if !enabled {
        for subkey in CONTEXT_MENU_SUBKEYS {
            let wide = to_wide_null(subkey);
            // SAFETY: `wide` is NUL-terminated UTF-16 under HKCU.
            let status = unsafe { RegDeleteTreeW(HKEY_CURRENT_USER, PCWSTR(wide.as_ptr())) };
            if status != ERROR_SUCCESS && status != ERROR_FILE_NOT_FOUND {
                return Err(format!(
                    "Failed to remove context menu key '{subkey}' (code {})",
                    status.0
                ));
            }
        }
        return Ok(());
    }

    let exe_path =
        env::current_exe().map_err(|err| format!("Failed to locate kestrel.exe path: {err}"))?;
    let exe_str = exe_path.display().to_string();
    let label = if language.eq_ignore_ascii_case("vi") {
        "Cài && Theo dõi bằng Kestrel"
    } else {
        "Install && Trace with Kestrel"
    };
    let icon_val = format!("\"{exe_str}\",0");
    let command_val = format!("\"{exe_str}\" --trace-install \"%1\"");

    for subkey in CONTEXT_MENU_SUBKEYS {
        let verb_key = create_hkcu_key(subkey)?;
        set_reg_sz_value(verb_key.0, None, label)?;
        set_reg_sz_value(verb_key.0, Some("Icon"), &icon_val)?;

        let cmd_subkey = format!("{subkey}\\command");
        let cmd_key = create_hkcu_key(&cmd_subkey)?;
        set_reg_sz_value(cmd_key.0, None, &command_val)?;
    }

    Ok(())
}
