#[cfg(any(target_os = "windows", test))]
use std::collections::{HashMap, HashSet};

use super::types::{EndProcessResult, RunningAppGroup};

/// Hardcoded safety blocklist of critical Windows kernel, session, shell, audio, security,
/// and Kestrel's own processes that must NEVER be shown as killable or terminated.
const PROTECTED_PROCESS_EXES: &[&str] = &[
    "system",
    "registry",
    "memory compression",
    "idle",
    "system idle process",
    "secure system",
    "smss.exe",
    "csrss.exe",
    "wininit.exe",
    "winlogon.exe",
    "services.exe",
    "lsass.exe",
    "lsaiso.exe",
    "svchost.exe",
    "dwm.exe",
    "explorer.exe",
    "audiodg.exe",
    "fontdrvhost.exe",
    "sihost.exe",
    "taskhostw.exe",
    "runtimebroker.exe",
    "dllhost.exe",
    "conhost.exe",
    "ctfmon.exe",
    "searchhost.exe",
    "searchindexer.exe",
    "searchprotocolhost.exe",
    "searchfilterhost.exe",
    "shellexperiencehost.exe",
    "startmenuexperiencehost.exe",
    "textinputhost.exe",
    "lockapp.exe",
    "applicationframehost.exe",
    "backgroundtaskhost.exe",
    "widgetservice.exe",
    "msmpeng.exe",
    "nissrv.exe",
    "mpdefendercoreservice.exe",
    "securityhealthservice.exe",
    "securityhealthsystray.exe",
    "smartscreen.exe",
    "spoolsv.exe",
    "wudfhost.exe",
    "dashost.exe",
    "wlanext.exe",
    "netsh.exe",
    "vmmem",
    "vmmemwsl",
    "wslservice.exe",
    "msiexec.exe",
    "trustedinstaller.exe",
    "tiworker.exe",
    "wuauclt.exe",
    "usocoreworker.exe",
    "kestrel.exe",
    "yt-dlp.exe",
    "ffmpeg.exe",
    "ffprobe.exe",
];

/// User-launched Windows accessories that live under `C:\Windows\System32` yet are safe to close.
const ALLOWLISTED_SYSTEM_USER_APPS: &[&str] = &[
    "notepad.exe",
    "mspaint.exe",
    "calc.exe",
    "cmd.exe",
    "powershell.exe",
    "pwsh.exe",
    "taskmgr.exe",
    "mstsc.exe",
    "snippingtool.exe",
];

/// Returns `true` if the executable is a critical Windows system process or Kestrel itself.
pub fn is_protected_process(exe_name: &str, exe_path: Option<&str>) -> bool {
    let lower = exe_name.trim().to_ascii_lowercase();
    if lower.is_empty() || PROTECTED_PROCESS_EXES.contains(&lower.as_str()) {
        return true;
    }

    if let Some(path) = exe_path {
        let norm = path.replace('/', "\\").to_ascii_lowercase();
        let in_windows_core = norm.contains("\\windows\\system32\\")
            || norm.contains("\\windows\\syswow64\\")
            || norm.contains("\\windows\\servicing\\")
            || norm.contains("\\windows\\systemapps\\")
            || norm.contains("\\windows\\immersivecontrolpanel\\");
        if in_windows_core && !ALLOWLISTED_SYSTEM_USER_APPS.contains(&lower.as_str()) {
            return true;
        }
    }

    false
}

/// Converts raw PE `FileDescription`/`ProductName` or `.exe` name into a clean human-readable title.
pub fn humanize_process_name(exe_name: &str, version_label: Option<&str>) -> String {
    if let Some(raw) = version_label {
        let trimmed = raw.trim();
        let lower = trimmed.to_ascii_lowercase();
        let is_generic = trimmed.is_empty()
            || trimmed.len() > 64
            || matches!(
                lower.as_str(),
                "application"
                    | "host process"
                    | "windows host process"
                    | "electron"
                    | "browser"
                    | "launcher"
                    | "updater"
            );
        if !is_generic {
            return trimmed.to_string();
        }
    }

    let stem = exe_name
        .trim()
        .strip_suffix(".exe")
        .or_else(|| exe_name.trim().strip_suffix(".EXE"))
        .unwrap_or(exe_name.trim());
    if stem.is_empty() {
        return exe_name.trim().to_string();
    }

    match stem.to_ascii_lowercase().as_str() {
        "chrome" => "Google Chrome".to_string(),
        "msedge" => "Microsoft Edge".to_string(),
        "brave" => "Brave Browser".to_string(),
        "firefox" => "Mozilla Firefox".to_string(),
        "opera" => "Opera".to_string(),
        "code" => "Visual Studio Code".to_string(),
        "discord" => "Discord".to_string(),
        "spotify" => "Spotify".to_string(),
        "zalo" => "Zalo".to_string(),
        "telegram" => "Telegram".to_string(),
        "slack" => "Slack".to_string(),
        "googledrivefs" | "googledrivesync" => "Google Drive".to_string(),
        "lghub" | "lghub_agent" | "lghub_system_tray" => "Logitech G HUB".to_string(),
        "steam" | "steamwebhelper" => "Steam".to_string(),
        "obs64" => "OBS Studio".to_string(),
        "notepad" => "Notepad".to_string(),
        "winword" => "Microsoft Word".to_string(),
        "excel" => "Microsoft Excel".to_string(),
        "powerpnt" => "Microsoft PowerPoint".to_string(),
        _ => {
            let mut chars = stem.chars();
            match chars.next() {
                Some(first) => format!("{}{}", first.to_uppercase(), chars.as_str()),
                None => stem.to_string(),
            }
        }
    }
}

/// Raw snapshot sample for one OS process before grouping.
#[cfg(any(target_os = "windows", test))]
#[derive(Debug, Clone)]
pub struct RawProcessSample {
    pub pid: u32,
    pub parent_pid: u32,
    pub exe_name: String,
    pub exe_path: Option<String>,
    pub display_name: Option<String>,
    pub icon_data_url: Option<String>,
    pub memory_bytes: u64,
    pub has_visible_window: bool,
}

/// Groups individual OS processes by executable into clean application rows (like PC Manager),
/// filters protected Windows processes & Kestrel's own process tree, and sorts by RAM descending.
#[cfg(any(target_os = "windows", test))]
pub fn group_raw_processes(
    samples: Vec<RawProcessSample>,
    current_pid: u32,
) -> Vec<RunningAppGroup> {
    // Exclude Kestrel's own process AND any direct/indirect child processes (e.g. Kestrel's WebView2).
    let mut kestrel_tree_pids: HashSet<u32> = HashSet::from([current_pid]);
    loop {
        let before = kestrel_tree_pids.len();
        for sample in &samples {
            if kestrel_tree_pids.contains(&sample.parent_pid) {
                kestrel_tree_pids.insert(sample.pid);
            }
        }
        if kestrel_tree_pids.len() == before {
            break;
        }
    }

    let mut groups: HashMap<String, RunningAppGroup> = HashMap::new();

    for sample in samples {
        if sample.pid <= 4 || kestrel_tree_pids.contains(&sample.pid) {
            continue;
        }
        if is_protected_process(&sample.exe_name, sample.exe_path.as_deref()) {
            continue;
        }

        let key = sample
            .exe_path
            .as_deref()
            .map(|p| p.replace('/', "\\").to_ascii_lowercase())
            .filter(|p| !p.is_empty())
            .unwrap_or_else(|| sample.exe_name.trim().to_ascii_lowercase());

        if key.is_empty() {
            continue;
        }

        let entry = groups.entry(key.clone()).or_insert_with(|| {
            let display_name =
                humanize_process_name(&sample.exe_name, sample.display_name.as_deref());
            RunningAppGroup {
                id: key,
                display_name,
                exe_name: sample.exe_name.clone(),
                exe_path: sample.exe_path.clone(),
                icon_data_url: sample.icon_data_url.clone(),
                memory_bytes: 0,
                process_count: 0,
                pids: Vec::new(),
                has_visible_window: false,
            }
        });

        entry.memory_bytes = entry.memory_bytes.saturating_add(sample.memory_bytes);
        entry.process_count += 1;
        entry.pids.push(sample.pid);
        entry.has_visible_window |= sample.has_visible_window;
        if entry.exe_path.is_none() && sample.exe_path.is_some() {
            entry.exe_path = sample.exe_path;
        }
        if entry.icon_data_url.is_none() && sample.icon_data_url.is_some() {
            entry.icon_data_url = sample.icon_data_url;
        }
    }

    let mut list: Vec<RunningAppGroup> = groups
        .into_values()
        .filter(|g| g.memory_bytes > 0 || g.has_visible_window)
        .collect();

    list.sort_by(|a, b| {
        b.memory_bytes.cmp(&a.memory_bytes).then_with(|| {
            a.display_name
                .to_lowercase()
                .cmp(&b.display_name.to_lowercase())
        })
    });

    list
}

#[cfg(target_os = "windows")]
mod platform_impl {
    #[cfg(any(target_os = "windows", test))]
    use std::collections::{HashMap, HashSet};
    use std::ffi::c_void;
    use std::sync::{Mutex, OnceLock};
    use std::time::{Duration, Instant};

    use tracing::info;
    use windows::Win32::Foundation::{CloseHandle, HANDLE, HWND, LPARAM, WPARAM};
    use windows::Win32::Storage::FileSystem::{
        GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW,
    };
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW,
        TH32CS_SNAPPROCESS,
    };
    use windows::Win32::System::ProcessStatus::{
        K32GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS, PROCESS_MEMORY_COUNTERS_EX,
        PROCESS_MEMORY_COUNTERS_EX2,
    };
    use windows::Win32::System::Threading::{
        OpenProcess, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE,
        PROCESS_TERMINATE, QueryFullProcessImageNameW, TerminateProcess, WaitForSingleObject,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetWindowThreadProcessId, IsWindowVisible, PostMessageW, WM_CLOSE,
    };
    use windows::core::{BOOL, PCWSTR, PWSTR};

    use super::{
        EndProcessResult, RawProcessSample, RunningAppGroup, group_raw_processes,
        humanize_process_name, is_protected_process,
    };
    use crate::uninstaller;

    struct OwnedHandle(HANDLE);
    impl Drop for OwnedHandle {
        fn drop(&mut self) {
            if !self.0.is_invalid() {
                // SAFETY: Handle was opened by Win32 and owned exclusively by this guard.
                let _ = unsafe { CloseHandle(self.0) };
            }
        }
    }

    #[derive(Clone)]
    struct CachedExeMeta {
        display_name: Option<String>,
        icon_data_url: Option<String>,
    }

    fn exe_meta_cache() -> &'static Mutex<HashMap<String, CachedExeMeta>> {
        static CACHE: OnceLock<Mutex<HashMap<String, CachedExeMeta>>> = OnceLock::new();
        CACHE.get_or_init(|| Mutex::new(HashMap::new()))
    }

    fn to_wide_null(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    fn wide_buf_to_string(buf: &[u16]) -> String {
        let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        String::from_utf16_lossy(&buf[..len])
    }

    fn query_process_path(handle: HANDLE) -> Option<String> {
        let mut buf = [0u16; 1024];
        let mut size = u32::try_from(buf.len()).unwrap_or(1024);
        // SAFETY: `buf` is valid for `size` UTF-16 code units.
        let ok = unsafe {
            QueryFullProcessImageNameW(
                handle,
                PROCESS_NAME_WIN32,
                PWSTR(buf.as_mut_ptr()),
                &mut size,
            )
            .is_ok()
        };
        if !ok || size == 0 {
            return None;
        }
        let path = String::from_utf16_lossy(&buf[..size as usize]);
        let trimmed = path.trim();
        if trimmed.is_empty() {
            None
        } else {
            Some(trimmed.to_string())
        }
    }

    /// Queries Task-Manager-accurate Private Working Set RAM (falls back cleanly on older Windows).
    fn query_process_memory_bytes(handle: HANDLE) -> u64 {
        let mut ex2 = PROCESS_MEMORY_COUNTERS_EX2 {
            cb: u32::try_from(std::mem::size_of::<PROCESS_MEMORY_COUNTERS_EX2>()).unwrap_or(0),
            ..Default::default()
        };
        // SAFETY: `PROCESS_MEMORY_COUNTERS_EX2` is layout-compatible with `PROCESS_MEMORY_COUNTERS`
        // when `cb` equals `size_of::<PROCESS_MEMORY_COUNTERS_EX2>()`.
        let ok_ex2 = unsafe {
            K32GetProcessMemoryInfo(
                handle,
                std::ptr::from_mut(&mut ex2).cast::<PROCESS_MEMORY_COUNTERS>(),
                ex2.cb,
            )
            .as_bool()
        };
        if ok_ex2 && ex2.PrivateWorkingSetSize > 0 {
            return ex2.PrivateWorkingSetSize as u64;
        }

        let mut ex = PROCESS_MEMORY_COUNTERS_EX {
            cb: u32::try_from(std::mem::size_of::<PROCESS_MEMORY_COUNTERS_EX>()).unwrap_or(0),
            ..Default::default()
        };
        // SAFETY: `PROCESS_MEMORY_COUNTERS_EX` is layout-compatible with `PROCESS_MEMORY_COUNTERS`.
        let ok_ex = unsafe {
            K32GetProcessMemoryInfo(
                handle,
                std::ptr::from_mut(&mut ex).cast::<PROCESS_MEMORY_COUNTERS>(),
                ex.cb,
            )
            .as_bool()
        };
        if ok_ex {
            let ws = ex.WorkingSetSize as u64;
            let priv_commit = ex.PrivateUsage as u64;
            if priv_commit > 0 && ws > 0 {
                return priv_commit.min(ws);
            }
            return ws.max(priv_commit);
        }
        0
    }

    /// Reads PE `FileDescription` or `ProductName` from Windows Version Resource.
    fn query_exe_version_label(exe_path: &str) -> Option<String> {
        let wide_path = to_wide_null(exe_path);
        // SAFETY: Valid NUL-terminated UTF-16 path passed to `GetFileVersionInfoSizeW`.
        let size = unsafe { GetFileVersionInfoSizeW(PCWSTR(wide_path.as_ptr()), None) };
        if size == 0 || size > 4 * 1024 * 1024 {
            return None;
        }

        let mut data = vec![0u8; size as usize];
        // SAFETY: `data` has exact capacity `size` requested by Win32.
        if unsafe {
            GetFileVersionInfoW(
                PCWSTR(wide_path.as_ptr()),
                None,
                size,
                data.as_mut_ptr().cast::<c_void>(),
            )
            .is_err()
        } {
            return None;
        }

        // First query language/codepage translation table.
        let mut lang_pairs: Vec<(u16, u16)> = Vec::new();
        let trans_query = to_wide_null(r"\VarFileInfo\Translation");
        let mut trans_ptr: *mut c_void = std::ptr::null_mut();
        let mut trans_len: u32 = 0;
        // SAFETY: `data` holds the version resource block returned by `GetFileVersionInfoW`.
        if unsafe {
            VerQueryValueW(
                data.as_ptr().cast::<c_void>(),
                PCWSTR(trans_query.as_ptr()),
                &mut trans_ptr,
                &mut trans_len,
            )
            .as_bool()
        } && !trans_ptr.is_null()
            && trans_len >= 4
        {
            let count = (trans_len as usize) / 4;
            // SAFETY: `trans_ptr` points into `data` with at least `count * 4` bytes.
            let slice = unsafe { std::slice::from_raw_parts(trans_ptr.cast::<u16>(), count * 2) };
            for pair in slice.chunks_exact(2) {
                lang_pairs.push((pair[0], pair[1]));
            }
        }
        // Always include standard US-English Unicode fallback.
        lang_pairs.push((0x0409, 0x04B0));
        lang_pairs.push((0x0409, 0x04E4));

        for field in ["FileDescription", "ProductName"] {
            for &(lang, cp) in &lang_pairs {
                let subblock =
                    to_wide_null(&format!(r"\StringFileInfo\{lang:04x}{cp:04x}\{field}"));
                let mut val_ptr: *mut c_void = std::ptr::null_mut();
                let mut val_len: u32 = 0;
                // SAFETY: Queries string pointer inside `data`.
                let ok = unsafe {
                    VerQueryValueW(
                        data.as_ptr().cast::<c_void>(),
                        PCWSTR(subblock.as_ptr()),
                        &mut val_ptr,
                        &mut val_len,
                    )
                    .as_bool()
                };
                if ok && !val_ptr.is_null() && val_len > 1 {
                    // SAFETY: `val_ptr` points to `val_len` UTF-16 code units inside `data`.
                    let slice = unsafe {
                        std::slice::from_raw_parts(val_ptr.cast::<u16>(), val_len as usize)
                    };
                    let text = wide_buf_to_string(slice).trim().to_string();
                    if !text.is_empty() {
                        return Some(text);
                    }
                }
            }
        }
        None
    }

    fn get_cached_exe_meta(exe_path: &str) -> CachedExeMeta {
        let key = exe_path.replace('/', "\\").to_ascii_lowercase();
        if let Ok(guard) = exe_meta_cache().lock()
            && let Some(cached) = guard.get(&key)
        {
            return cached.clone();
        }

        let meta = CachedExeMeta {
            display_name: query_exe_version_label(exe_path),
            icon_data_url: uninstaller::extract_icon_data_url(exe_path),
        };

        if let Ok(mut guard) = exe_meta_cache().lock() {
            if guard.len() >= 256 {
                guard.clear();
            }
            guard.insert(key, meta.clone());
        }
        meta
    }

    unsafe extern "system" fn collect_visible_window_pids(hwnd: HWND, lparam: LPARAM) -> BOOL {
        if lparam.0 == 0 {
            return BOOL(0);
        }
        // SAFETY: `IsWindowVisible` is safe to call on any enumerated HWND.
        if unsafe { IsWindowVisible(hwnd).as_bool() } {
            let mut pid: u32 = 0;
            // SAFETY: Stack out-pointer for owning process ID.
            let _ = unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
            if pid > 4 {
                // SAFETY: `lparam.0` is `&mut HashSet<u32>` valid for the synchronous `EnumWindows`.
                let set = unsafe { &mut *(lparam.0 as *mut HashSet<u32>) };
                set.insert(pid);
            }
        }
        BOOL(1)
    }

    unsafe extern "system" fn post_wm_close_for_pids(hwnd: HWND, lparam: LPARAM) -> BOOL {
        if lparam.0 == 0 {
            return BOOL(0);
        }
        // SAFETY: `lparam.0` is `&HashSet<u32>` valid for the synchronous `EnumWindows`.
        let targets = unsafe { &*(lparam.0 as *const HashSet<u32>) };
        let mut pid: u32 = 0;
        let _ = unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
        if pid > 4 && targets.contains(&pid) {
            let _ = unsafe { PostMessageW(Some(hwnd), WM_CLOSE, WPARAM(0), LPARAM(0)) };
        }
        BOOL(1)
    }

    fn snapshot_visible_window_pids() -> HashSet<u32> {
        let mut set = HashSet::new();
        let lparam = LPARAM(std::ptr::from_mut(&mut set) as isize);
        // SAFETY: `set` stays pinned on stack throughout synchronous `EnumWindows`.
        unsafe {
            let _ = EnumWindows(Some(collect_visible_window_pids), lparam);
        }
        set
    }

    pub fn list_running_apps() -> Result<Vec<RunningAppGroup>, String> {
        let current_pid = std::process::id();
        let visible_pids = snapshot_visible_window_pids();

        // SAFETY: Captures Win32 process snapshot; closed automatically by `OwnedHandle`.
        let snap = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) }
            .map_err(|err| format!("Failed to enumerate running processes: {err}"))?;
        let snap_guard = OwnedHandle(snap);

        let mut entry = PROCESSENTRY32W {
            dwSize: u32::try_from(std::mem::size_of::<PROCESSENTRY32W>()).unwrap_or(0),
            ..Default::default()
        };

        let mut samples = Vec::new();
        // SAFETY: `entry.dwSize` is initialized.
        if unsafe { Process32FirstW(snap_guard.0, &mut entry).is_ok() } {
            loop {
                let pid = entry.th32ProcessID;
                let parent_pid = entry.th32ParentProcessID;
                let exe_name = wide_buf_to_string(&entry.szExeFile);

                if pid > 4 && !is_protected_process(&exe_name, None) {
                    let mut exe_path: Option<String> = None;
                    let mut memory_bytes: u64 = 0;

                    // SAFETY: Read-only limited query handle.
                    if let Ok(proc_handle) =
                        unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) }
                    {
                        let guard = OwnedHandle(proc_handle);
                        exe_path = query_process_path(guard.0);
                        memory_bytes = query_process_memory_bytes(guard.0);
                    }

                    if !is_protected_process(&exe_name, exe_path.as_deref()) {
                        let (display_name, icon_data_url) = match exe_path.as_deref() {
                            Some(path) => {
                                let meta = get_cached_exe_meta(path);
                                (meta.display_name, meta.icon_data_url)
                            }
                            None => (None, None),
                        };

                        samples.push(RawProcessSample {
                            pid,
                            parent_pid,
                            exe_name,
                            exe_path,
                            display_name,
                            icon_data_url,
                            memory_bytes,
                            has_visible_window: visible_pids.contains(&pid),
                        });
                    }
                }

                if unsafe { Process32NextW(snap_guard.0, &mut entry).is_err() } {
                    break;
                }
            }
        }

        Ok(group_raw_processes(samples, current_pid))
    }

    fn collect_matching_pids(
        target_exe_lower: &str,
        target_path_lower: Option<&str>,
        current_pid: u32,
    ) -> HashMap<u32, u64> {
        let mut out = HashMap::new();
        let Ok(snap) = (unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) }) else {
            return out;
        };
        let snap_guard = OwnedHandle(snap);
        let mut entry = PROCESSENTRY32W {
            dwSize: u32::try_from(std::mem::size_of::<PROCESSENTRY32W>()).unwrap_or(0),
            ..Default::default()
        };
        if unsafe { Process32FirstW(snap_guard.0, &mut entry).is_ok() } {
            loop {
                let pid = entry.th32ProcessID;
                let parent_pid = entry.th32ParentProcessID;
                let name_lower = wide_buf_to_string(&entry.szExeFile).to_ascii_lowercase();
                if pid > 4
                    && pid != current_pid
                    && parent_pid != current_pid
                    && name_lower == target_exe_lower
                {
                    let mut path_matches = target_path_lower.is_none();
                    let mut mem = 0u64;
                    if let Ok(h) =
                        unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) }
                    {
                        let guard = OwnedHandle(h);
                        mem = query_process_memory_bytes(guard.0);
                        if let Some(expected_path) = target_path_lower {
                            if let Some(actual) = query_process_path(guard.0) {
                                path_matches =
                                    actual.replace('/', "\\").to_ascii_lowercase() == expected_path;
                            }
                        }
                    }
                    if path_matches {
                        out.insert(pid, mem);
                    }
                }
                if unsafe { Process32NextW(snap_guard.0, &mut entry).is_err() } {
                    break;
                }
            }
        }
        out
    }

    pub fn end_running_app(
        exe_name: &str,
        exe_path: Option<&str>,
        display_name: Option<&str>,
    ) -> Result<EndProcessResult, String> {
        let trimmed_exe = exe_name.trim();
        if is_protected_process(trimmed_exe, exe_path) {
            return Err(format!(
                "Protected Windows or Kestrel process '{trimmed_exe}' cannot be terminated."
            ));
        }

        let target_exe_lower = trimmed_exe.to_ascii_lowercase();
        let target_path_lower = exe_path
            .map(|p| p.trim().replace('/', "\\").to_ascii_lowercase())
            .filter(|p| !p.is_empty());
        let current_pid = std::process::id();

        let initial =
            collect_matching_pids(&target_exe_lower, target_path_lower.as_deref(), current_pid);
        let label = display_name
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned)
            .unwrap_or_else(|| humanize_process_name(trimmed_exe, None));

        if initial.is_empty() {
            return Ok(EndProcessResult {
                display_name: label,
                exe_name: trimmed_exe.to_string(),
                closed_count: 0,
                freed_bytes: 0,
                still_running_count: 0,
                note: "Process already exited.".to_string(),
            });
        }

        let initial_pids: HashSet<u32> = initial.keys().copied().collect();
        let initial_bytes: u64 = initial.values().copied().fold(0u64, u64::saturating_add);

        // Phase 1: Graceful WM_CLOSE so apps flush open sessions cleanly.
        let lparam = LPARAM(std::ptr::from_ref(&initial_pids) as isize);
        unsafe {
            let _ = EnumWindows(Some(post_wm_close_for_pids), lparam);
        }

        let deadline = Instant::now() + Duration::from_millis(1500);
        while Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(100));
            if collect_matching_pids(&target_exe_lower, target_path_lower.as_deref(), current_pid)
                .is_empty()
            {
                break;
            }
        }

        // Phase 2: Terminate remaining child/background helpers.
        let remaining_before_force =
            collect_matching_pids(&target_exe_lower, target_path_lower.as_deref(), current_pid);
        for pid in remaining_before_force.keys().copied() {
            if let Ok(proc_handle) =
                unsafe { OpenProcess(PROCESS_TERMINATE | PROCESS_SYNCHRONIZE, false, pid) }
            {
                let guard = OwnedHandle(proc_handle);
                if unsafe { TerminateProcess(guard.0, 0).is_ok() } {
                    unsafe {
                        let _ = WaitForSingleObject(guard.0, 1_500);
                    }
                }
            }
        }

        let still_running =
            collect_matching_pids(&target_exe_lower, target_path_lower.as_deref(), current_pid);
        let still_running_bytes: u64 = still_running
            .values()
            .copied()
            .fold(0u64, u64::saturating_add);
        let closed_count = initial.len().saturating_sub(still_running.len());
        let freed_bytes = initial_bytes.saturating_sub(still_running_bytes);

        info!(
            exe = trimmed_exe,
            closed_count,
            still_running = still_running.len(),
            freed_bytes,
            "completed end_running_app"
        );

        let note = if still_running.is_empty() {
            format!("Ended {label} ({closed_count} process(es)).")
        } else {
            format!(
                "Closed {closed_count} process(es); {} remaining may require Administrator permission.",
                still_running.len()
            )
        };

        Ok(EndProcessResult {
            display_name: label,
            exe_name: trimmed_exe.to_string(),
            closed_count,
            freed_bytes,
            still_running_count: still_running.len(),
            note,
        })
    }
}

#[cfg(not(target_os = "windows"))]
mod platform_impl {
    use std::sync::{Mutex, OnceLock};

    use super::{EndProcessResult, RunningAppGroup, humanize_process_name, is_protected_process};

    fn mock_apps_store() -> &'static Mutex<Vec<RunningAppGroup>> {
        static STORE: OnceLock<Mutex<Vec<RunningAppGroup>>> = OnceLock::new();
        STORE.get_or_init(|| {
            Mutex::new(vec![
                RunningAppGroup {
                    id: r"c:\program files\google\chrome\application\chrome.exe".to_string(),
                    display_name: "Google Chrome".to_string(),
                    exe_name: "chrome.exe".to_string(),
                    exe_path: Some(
                        r"C:\Program Files\Google\Chrome\Application\chrome.exe".to_string(),
                    ),
                    icon_data_url: None,
                    memory_bytes: 2_580_000_000,
                    process_count: 28,
                    pids: vec![4102, 4128, 4190, 4221],
                    has_visible_window: true,
                },
                RunningAppGroup {
                    id: r"c:\users\dev\appdata\local\programs\antigravity\antigravity.exe"
                        .to_string(),
                    display_name: "Antigravity IDE".to_string(),
                    exe_name: "Antigravity.exe".to_string(),
                    exe_path: Some(
                        r"C:\Users\dev\AppData\Local\Programs\Antigravity\Antigravity.exe"
                            .to_string(),
                    ),
                    icon_data_url: None,
                    memory_bytes: 739_200_000,
                    process_count: 9,
                    pids: vec![5120, 5144, 5198],
                    has_visible_window: true,
                },
                RunningAppGroup {
                    id: r"c:\users\dev\appdata\local\discord\app-1.0\discord.exe".to_string(),
                    display_name: "Discord".to_string(),
                    exe_name: "Discord.exe".to_string(),
                    exe_path: Some(
                        r"C:\Users\dev\AppData\Local\Discord\app-1.0\Discord.exe".to_string(),
                    ),
                    icon_data_url: None,
                    memory_bytes: 384_600_000,
                    process_count: 6,
                    pids: vec![6100, 6104],
                    has_visible_window: true,
                },
                RunningAppGroup {
                    id: r"c:\program files\google\drive file stream\googledrivefs.exe".to_string(),
                    display_name: "Google Drive".to_string(),
                    exe_name: "GoogleDriveFS.exe".to_string(),
                    exe_path: Some(
                        r"C:\Program Files\Google\Drive File Stream\GoogleDriveFS.exe".to_string(),
                    ),
                    icon_data_url: None,
                    memory_bytes: 95_400_000,
                    process_count: 3,
                    pids: vec![7012, 7045],
                    has_visible_window: false,
                },
                RunningAppGroup {
                    id: r"c:\program files\lghub\lghub_agent.exe".to_string(),
                    display_name: "Logitech G HUB".to_string(),
                    exe_name: "lghub_agent.exe".to_string(),
                    exe_path: Some(r"C:\Program Files\LGHUB\lghub_agent.exe".to_string()),
                    icon_data_url: None,
                    memory_bytes: 48_200_000,
                    process_count: 2,
                    pids: vec![8100],
                    has_visible_window: false,
                },
            ])
        })
    }

    pub fn list_running_apps() -> Result<Vec<RunningAppGroup>, String> {
        let guard = mock_apps_store()
            .lock()
            .map_err(|_| "Mock process store lock poisoned".to_string())?;
        Ok(guard.clone())
    }

    pub fn end_running_app(
        exe_name: &str,
        exe_path: Option<&str>,
        display_name: Option<&str>,
    ) -> Result<EndProcessResult, String> {
        let trimmed = exe_name.trim();
        if is_protected_process(trimmed, exe_path) {
            return Err(format!(
                "Protected Windows or Kestrel process '{trimmed}' cannot be terminated."
            ));
        }

        let target_exe_lower = trimmed.to_ascii_lowercase();
        let target_path_lower = exe_path
            .map(|p| p.trim().replace('/', "\\").to_ascii_lowercase())
            .filter(|p| !p.is_empty());

        let mut guard = mock_apps_store()
            .lock()
            .map_err(|_| "Mock process store lock poisoned".to_string())?;

        if let Some(pos) = guard.iter().position(|item| {
            if let Some(ref want_path) = target_path_lower {
                item.id == *want_path
            } else {
                item.exe_name.to_ascii_lowercase() == target_exe_lower
            }
        }) {
            let removed = guard.remove(pos);
            let label = display_name
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned)
                .unwrap_or(removed.display_name);
            return Ok(EndProcessResult {
                display_name: label.clone(),
                exe_name: removed.exe_name,
                closed_count: removed.process_count,
                freed_bytes: removed.memory_bytes,
                still_running_count: 0,
                note: format!("Ended {label} ({} process(es)).", removed.process_count),
            });
        }

        let label = display_name
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned)
            .unwrap_or_else(|| humanize_process_name(trimmed, None));
        Ok(EndProcessResult {
            display_name: label,
            exe_name: trimmed.to_string(),
            closed_count: 0,
            freed_bytes: 0,
            still_running_count: 0,
            note: "Process already exited.".to_string(),
        })
    }
}

pub use platform_impl::{end_running_app, list_running_apps};

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use super::{
        RawProcessSample, group_raw_processes, humanize_process_name, is_protected_process,
    };

    #[test]
    fn blocks_critical_windows_system_and_kestrel_processes() {
        assert!(is_protected_process("explorer.exe", None));
        assert!(is_protected_process("csrss.exe", None));
        assert!(is_protected_process("lsass.exe", None));
        assert!(is_protected_process("kestrel.exe", None));
        assert!(is_protected_process("MsMpEng.exe", None));
        assert!(is_protected_process(
            "randomsvc.exe",
            Some(r"C:\Windows\System32\randomsvc.exe")
        ));
        // User-launched apps are allowed
        assert!(!is_protected_process(
            "chrome.exe",
            Some(r"C:\Program Files\Google\Chrome\Application\chrome.exe")
        ));
        assert!(!is_protected_process(
            "notepad.exe",
            Some(r"C:\Windows\System32\notepad.exe")
        ));
    }

    #[test]
    fn groups_multi_process_apps_excludes_kestrel_tree_and_sorts_by_ram() {
        let samples = vec![
            RawProcessSample {
                pid: 100,
                parent_pid: 1,
                exe_name: "kestrel.exe".to_string(),
                exe_path: Some(r"C:\Program Files\Kestrel\kestrel.exe".to_string()),
                display_name: Some("Kestrel".to_string()),
                icon_data_url: None,
                memory_bytes: 50_000_000,
                has_visible_window: true,
            },
            // Child WebView2 owned by Kestrel must also be excluded
            RawProcessSample {
                pid: 101,
                parent_pid: 100,
                exe_name: "msedgewebview2.exe".to_string(),
                exe_path: Some(
                    r"C:\Program Files (x86)\Microsoft\EdgeWebView\msedgewebview2.exe".to_string(),
                ),
                display_name: Some("WebView2".to_string()),
                icon_data_url: None,
                memory_bytes: 80_000_000,
                has_visible_window: false,
            },
            RawProcessSample {
                pid: 201,
                parent_pid: 1,
                exe_name: "chrome.exe".to_string(),
                exe_path: Some(
                    r"C:\Program Files\Google\Chrome\Application\chrome.exe".to_string(),
                ),
                display_name: Some("Google Chrome".to_string()),
                icon_data_url: None,
                memory_bytes: 400_000_000,
                has_visible_window: true,
            },
            RawProcessSample {
                pid: 202,
                parent_pid: 201,
                exe_name: "chrome.exe".to_string(),
                exe_path: Some(
                    r"C:\Program Files\Google\Chrome\Application\chrome.exe".to_string(),
                ),
                display_name: Some("Google Chrome".to_string()),
                icon_data_url: None,
                memory_bytes: 600_000_000,
                has_visible_window: false,
            },
            RawProcessSample {
                pid: 301,
                parent_pid: 1,
                exe_name: "Discord.exe".to_string(),
                exe_path: Some(r"C:\Users\dev\AppData\Local\Discord\Discord.exe".to_string()),
                display_name: None,
                icon_data_url: None,
                memory_bytes: 250_000_000,
                has_visible_window: true,
            },
            RawProcessSample {
                pid: 401,
                parent_pid: 1,
                exe_name: "svchost.exe".to_string(),
                exe_path: Some(r"C:\Windows\System32\svchost.exe".to_string()),
                display_name: None,
                icon_data_url: None,
                memory_bytes: 900_000_000,
                has_visible_window: false,
            },
        ];

        let grouped = group_raw_processes(samples, 100);
        assert_eq!(grouped.len(), 2);
        assert_eq!(grouped[0].display_name, "Google Chrome");
        assert_eq!(grouped[0].process_count, 2);
        assert_eq!(grouped[0].memory_bytes, 1_000_000_000);
        assert!(grouped[0].has_visible_window);

        assert_eq!(grouped[1].display_name, "Discord");
        assert_eq!(grouped[1].process_count, 1);
        assert_eq!(grouped[1].memory_bytes, 250_000_000);
    }

    #[test]
    fn humanizes_exe_names_cleanly() {
        assert_eq!(
            humanize_process_name("chrome.exe", Some("Google Chrome")),
            "Google Chrome"
        );
        assert_eq!(
            humanize_process_name("chrome.exe", Some("Application")),
            "Google Chrome"
        );
        assert_eq!(humanize_process_name("spotify.exe", None), "Spotify");
        assert_eq!(humanize_process_name("mytool.exe", None), "Mytool");
    }

    #[cfg(not(target_os = "windows"))]
    #[test]
    fn mock_process_manager_lists_and_rejects_protected_end() {
        let apps = super::list_running_apps().expect("list mock apps");
        assert!(!apps.is_empty());

        let blocked = super::end_running_app("explorer.exe", None, None);
        assert!(blocked.is_err());

        let blocked_self = super::end_running_app("kestrel.exe", None, None);
        assert!(blocked_self.is_err());
    }
}
