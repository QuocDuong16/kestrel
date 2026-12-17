use std::collections::{HashMap, HashSet};
use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use tracing::{info, warn};
use uuid::Uuid;
use windows::Win32::Foundation::{
    CloseHandle, ERROR_CANCELLED, ERROR_SUCCESS, GetLastError, HANDLE, HWND, LPARAM, WPARAM,
};
use windows::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
use windows::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW, TH32CS_SNAPPROCESS,
};
use windows::Win32::System::ProcessStatus::{
    K32EmptyWorkingSet, K32GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS,
};
use windows::Win32::System::Registry::{
    HKEY, HKEY_LOCAL_MACHINE, KEY_ENUMERATE_SUB_KEYS, KEY_QUERY_VALUE, REG_BINARY, REG_VALUE_TYPE,
    RegCloseKey, RegEnumKeyExW, RegEnumValueW, RegOpenKeyExW,
};
use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
use windows::Win32::System::Threading::{
    INFINITE, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SET_QUOTA,
    PROCESS_SYNCHRONIZE, PROCESS_TERMINATE, TerminateProcess, WaitForSingleObject,
};
use windows::Win32::UI::Shell::{
    IsUserAnAdmin, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW, SHERB_NOCONFIRMATION,
    SHERB_NOPROGRESSUI, SHERB_NOSOUND, SHEmptyRecycleBinW, SHQUERYRBINFO, SHQueryRecycleBinW,
    ShellExecuteExW,
};
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GetForegroundWindow, GetWindowThreadProcessId, PostMessageW, SW_HIDE, WM_CLOSE,
};
use windows::core::{PCWSTR, w};
use windows_core::BOOL;

use super::rules::{
    ELEVATED_CLEANER_FLAG, ELEVATED_CLEANER_SCAN_FLAG, collect_chromium_profile_cache_dirs,
    collect_msix_package_temp_dirs, collect_spotify_cache_dirs, is_allowed_elevated_target,
    is_safe_cbs_log_file, is_safe_minidump_file, is_safe_prefetch_file,
    is_safe_thumbnail_cache_file, is_temp_file_old_enough, should_trim_process,
};
use super::scanner::{clean_directory_contents, measure_directory_checked};
use super::types::{
    BoostResult, CleanupCategory, CleanupTargetEntry, CleanupTargetFailure, DeepCleanProgressEvent,
    DeepCleanReport, DeepCleanScanResult, DriveSpaceInfo, ElevatedCleanerOutput,
    ElevatedCleanerScanOutput, ElevatedScanMeasurement,
};

struct OwnedHandle(HANDLE);

impl Drop for OwnedHandle {
    fn drop(&mut self) {
        if !self.0.is_invalid() {
            // SAFETY: Valid Win32 handle owned exclusively by this guard.
            unsafe {
                let _ = CloseHandle(self.0);
            }
        }
    }
}

fn to_wide_null(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn wide_buf_to_string(buf: &[u16]) -> String {
    let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    String::from_utf16_lossy(&buf[..len])
}

pub(crate) fn is_process_elevated() -> bool {
    // SAFETY: `IsUserAnAdmin` takes no pointers and returns a Win32 BOOL.
    unsafe { IsUserAnAdmin().as_bool() }
}

fn query_memory_used_bytes() -> (u64, u64) {
    let mut mem = MEMORYSTATUSEX {
        dwLength: u32::try_from(std::mem::size_of::<MEMORYSTATUSEX>()).unwrap_or(0),
        ..Default::default()
    };
    // SAFETY: `mem` has `dwLength` initialized to `size_of::<MEMORYSTATUSEX>()`.
    let ok = unsafe { GlobalMemoryStatusEx(&mut mem).is_ok() };
    if !ok {
        return (0, 0);
    }
    let total = mem.ullTotalPhys;
    let used = total.saturating_sub(mem.ullAvailPhys);
    (used, total)
}

fn foreground_process_id() -> Option<u32> {
    // SAFETY: `GetForegroundWindow` returns an HWND (possibly null).
    let hwnd: HWND = unsafe { GetForegroundWindow() };
    if hwnd.0.is_null() {
        return None;
    }
    let mut pid = 0u32;
    // SAFETY: `pid` is a valid out-pointer for `GetWindowThreadProcessId`.
    let _ = unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
    (pid > 0).then_some(pid)
}

/// Returns live free/total disk space for the Windows system drive (typically `C:`).
pub fn get_system_drive_info() -> Option<DriveSpaceInfo> {
    let raw_drive = env::var("SystemDrive").unwrap_or_else(|_| "C:".to_string());
    let label = raw_drive.trim().trim_end_matches('\\').to_string();
    let root_path = format!("{label}\\");
    let wide = to_wide_null(&root_path);

    let mut free_avail = 0u64;
    let mut total_bytes = 0u64;
    let mut total_free = 0u64;

    // SAFETY: `wide` is NUL-terminated UTF-16 and all out-pointers are valid.
    let ok = unsafe {
        GetDiskFreeSpaceExW(
            PCWSTR(wide.as_ptr()),
            Some(&mut free_avail),
            Some(&mut total_bytes),
            Some(&mut total_free),
        )
        .is_ok()
    };
    if !ok || total_bytes == 0 {
        return None;
    }

    let used_bytes = total_bytes.saturating_sub(total_free);
    let used_percent = ((used_bytes as f64 / total_bytes as f64) * 100.0).clamp(0.0, 100.0) as f32;
    Some(DriveSpaceInfo {
        drive_label: label,
        total_bytes,
        free_bytes: total_free,
        used_bytes,
        used_percent,
    })
}

/// Selective Zero-UAC PC Boost:
/// 1. Trims Working Sets (`K32EmptyWorkingSet`) of eligible background user processes (> 80 MB),
///    skipping the active foreground app, active SMTC media player, and system/audio processes.
/// 2. Cleans safe user temp files (`%TEMP%`, `%LocalAppData%\CrashDumps`) older than 15 minutes.
pub fn run_pc_boost(active_media_app: Option<&str>) -> Result<BoostResult, String> {
    let (ram_before_bytes, _) = query_memory_used_bytes();
    let current_pid = std::process::id();
    let fg_pid = foreground_process_id();
    let mut trimmed_processes = 0usize;

    // SAFETY: Captures a process snapshot; closed automatically by `OwnedHandle`.
    let snap = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) }
        .map_err(|err| format!("Failed to enumerate processes: {err}"))?;
    let snap_guard = OwnedHandle(snap);

    let mut entry = PROCESSENTRY32W {
        dwSize: u32::try_from(std::mem::size_of::<PROCESSENTRY32W>()).unwrap_or(0),
        ..Default::default()
    };

    // SAFETY: `entry.dwSize` is initialized and `snap_guard.0` is a valid Toolhelp snapshot.
    if unsafe { Process32FirstW(snap_guard.0, &mut entry).is_ok() } {
        loop {
            let pid = entry.th32ProcessID;
            let exe_name = wide_buf_to_string(&entry.szExeFile);

            if pid > 4
                && pid != current_pid
                && fg_pid != Some(pid)
                && let Ok(proc_handle) = unsafe {
                    OpenProcess(
                        PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SET_QUOTA,
                        false,
                        pid,
                    )
                }
            {
                let guard = OwnedHandle(proc_handle);
                let mut counters = PROCESS_MEMORY_COUNTERS {
                    cb: u32::try_from(std::mem::size_of::<PROCESS_MEMORY_COUNTERS>()).unwrap_or(0),
                    ..Default::default()
                };
                // SAFETY: `guard.0` has `PROCESS_QUERY_LIMITED_INFORMATION` and `counters.cb` is set.
                let got_mem = unsafe {
                    K32GetProcessMemoryInfo(
                        guard.0,
                        &mut counters,
                        u32::try_from(std::mem::size_of::<PROCESS_MEMORY_COUNTERS>()).unwrap_or(0),
                    )
                    .as_bool()
                };
                if got_mem {
                    let ws_bytes = counters.WorkingSetSize as u64;
                    if should_trim_process(
                        &exe_name,
                        pid,
                        current_pid,
                        fg_pid,
                        active_media_app,
                        ws_bytes,
                    ) {
                        // SAFETY: `guard.0` has `PROCESS_SET_QUOTA`.
                        let ok = unsafe { K32EmptyWorkingSet(guard.0).as_bool() };
                        if ok {
                            trimmed_processes += 1;
                        }
                    }
                }
            }

            // SAFETY: Advances iteration through the Toolhelp snapshot.
            if unsafe { Process32NextW(snap_guard.0, &mut entry).is_err() } {
                break;
            }
        }
    }

    // Safe Temp cleanup (strictly respects 15-minute age guard & skips locked files).
    let mut freed_temp_bytes = 0u64;
    let mut deleted_temp_files = 0usize;
    let mut skipped_locked_files = 0usize;

    let mut temp_roots: Vec<PathBuf> = vec![env::temp_dir()];
    if let Some(local) = env::var_os("LOCALAPPDATA").map(PathBuf::from) {
        temp_roots.push(local.join("CrashDumps"));
    }

    for dir in temp_roots {
        let (freed, deleted, skipped) = clean_directory_contents(&dir, true);
        freed_temp_bytes = freed_temp_bytes.saturating_add(freed);
        deleted_temp_files += deleted;
        skipped_locked_files += skipped;
    }

    let (ram_after_bytes, _) = query_memory_used_bytes();
    let freed_ram_bytes = ram_before_bytes.saturating_sub(ram_after_bytes);

    info!(
        trimmed_processes,
        freed_ram_bytes, freed_temp_bytes, deleted_temp_files, "completed selective PC Boost"
    );

    Ok(BoostResult {
        ram_before_bytes,
        ram_after_bytes,
        freed_ram_bytes,
        trimmed_processes,
        freed_temp_bytes,
        deleted_temp_files,
        skipped_locked_files,
        note: format!(
            "Trimmed {trimmed_processes} background apps (skipped foreground & audio processes)."
        ),
    })
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum TargetFileFilter {
    All,
    ThumbnailCache,
    PrefetchPf,
    CbsLogs,
    MinidumpDmp,
}

impl TargetFileFilter {
    fn matches_filename(self, filename: &str) -> bool {
        match self {
            Self::All => true,
            Self::ThumbnailCache => is_safe_thumbnail_cache_file(filename),
            Self::PrefetchPf => is_safe_prefetch_file(filename),
            Self::CbsLogs => is_safe_cbs_log_file(filename),
            Self::MinidumpDmp => is_safe_minidump_file(filename),
        }
    }
}

struct TargetSpec {
    id: &'static str,
    category: CleanupCategory,
    title: &'static str,
    description: &'static str,
    paths: Vec<PathBuf>,
    display_path: String,
    respect_min_age: bool,
    requires_elevation: bool,
    recommended_checked: bool,
    is_recycle_bin: bool,
    file_filter: TargetFileFilter,
    process_names: &'static [&'static str],
}

fn collect_running_exe_names() -> HashSet<String> {
    let mut running = HashSet::new();
    // SAFETY: Toolhelp process snapshot closed by `OwnedHandle`.
    let Ok(snap) = (unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) }) else {
        return running;
    };
    let snap_guard = OwnedHandle(snap);
    let mut entry = PROCESSENTRY32W {
        dwSize: u32::try_from(std::mem::size_of::<PROCESSENTRY32W>()).unwrap_or(0),
        ..Default::default()
    };
    // SAFETY: `entry.dwSize` initialized; iterates snapshot entries.
    if unsafe { Process32FirstW(snap_guard.0, &mut entry).is_ok() } {
        loop {
            let name = wide_buf_to_string(&entry.szExeFile).to_ascii_lowercase();
            if !name.is_empty() {
                running.insert(name);
            }
            if unsafe { Process32NextW(snap_guard.0, &mut entry).is_err() } {
                break;
            }
        }
    }
    running
}

fn find_matching_pids(targets: &HashSet<String>, current_pid: u32) -> HashSet<u32> {
    let mut pids = HashSet::new();
    // SAFETY: Captures a process snapshot; closed automatically by `OwnedHandle`.
    let Ok(snap) = (unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) }) else {
        return pids;
    };
    let snap_guard = OwnedHandle(snap);
    let mut entry = PROCESSENTRY32W {
        dwSize: u32::try_from(std::mem::size_of::<PROCESSENTRY32W>()).unwrap_or(0),
        ..Default::default()
    };
    // SAFETY: `entry.dwSize` initialized; iterates snapshot entries.
    if unsafe { Process32FirstW(snap_guard.0, &mut entry).is_ok() } {
        loop {
            let pid = entry.th32ProcessID;
            let name = wide_buf_to_string(&entry.szExeFile).to_ascii_lowercase();
            if pid > 4 && pid != current_pid && targets.contains(&name) {
                pids.insert(pid);
            }
            if unsafe { Process32NextW(snap_guard.0, &mut entry).is_err() } {
                break;
            }
        }
    }
    pids
}

unsafe extern "system" fn post_wm_close_for_matching_pids(hwnd: HWND, lparam: LPARAM) -> BOOL {
    if lparam.0 == 0 {
        return BOOL(0);
    }
    // SAFETY: `lparam.0` is a valid `&HashSet<u32>` alive for the entire synchronous `EnumWindows` call.
    let target_pids = unsafe { &*(lparam.0 as *const HashSet<u32>) };
    let mut win_pid: u32 = 0;
    // SAFETY: `win_pid` is a valid stack out-pointer.
    let _ = unsafe { GetWindowThreadProcessId(hwnd, Some(&mut win_pid)) };
    if win_pid > 0 && target_pids.contains(&win_pid) {
        // SAFETY: Non-blocking `PostMessageW(WM_CLOSE)` asks the app to flush sessions & exit cleanly.
        let _ = unsafe { PostMessageW(Some(hwnd), WM_CLOSE, WPARAM(0), LPARAM(0)) };
    }
    BOOL(1)
}

/// Gracefully closes target applications first via `PostMessageW(WM_CLOSE)` and waits up to 2s
/// so browsers (Chrome/Edge/Brave) persist tabs/sessions cleanly and editors (VS Code) flush
/// hot-exit drafts. Any straggler background/child processes still holding file locks after 2s
/// are terminated via `TerminateProcess`.
pub(crate) fn terminate_processes_by_exe(exe_names: &[&str]) -> usize {
    if exe_names.is_empty() {
        return 0;
    }
    let targets: HashSet<String> = exe_names
        .iter()
        .map(|name| name.to_ascii_lowercase())
        .collect();
    let current_pid = std::process::id();
    let initial_pids = find_matching_pids(&targets, current_pid);
    if initial_pids.is_empty() {
        return 0;
    }

    // Phase 1: Graceful WM_CLOSE to all top-level windows owned by matching PIDs.
    let lparam = LPARAM(std::ptr::from_ref(&initial_pids) as isize);
    // SAFETY: `initial_pids` stays alive on this stack frame for the entire synchronous `EnumWindows` call.
    unsafe {
        let _ = EnumWindows(Some(post_wm_close_for_matching_pids), lparam);
    }

    // Wait up to 2 seconds, polling every 100 ms so fast exits proceed immediately.
    let deadline = Instant::now() + Duration::from_secs(2);
    while Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(100));
        if find_matching_pids(&targets, current_pid).is_empty() {
            break;
        }
    }

    // Phase 2: Terminate any remaining background/helper stragglers still holding cache locks.
    let remaining_pids = find_matching_pids(&targets, current_pid);
    let graceful_closed = initial_pids.len().saturating_sub(remaining_pids.len());
    let mut force_closed = 0usize;

    for pid in remaining_pids {
        // SAFETY: Opens remaining user-requested target app process for termination + wait.
        if let Ok(proc_handle) =
            unsafe { OpenProcess(PROCESS_TERMINATE | PROCESS_SYNCHRONIZE, false, pid) }
        {
            let guard = OwnedHandle(proc_handle);
            if unsafe { TerminateProcess(guard.0, 0).is_ok() } {
                unsafe {
                    let _ = WaitForSingleObject(guard.0, 2_000);
                }
                force_closed += 1;
            }
        }
    }

    info!(
        graceful_closed,
        force_closed, "finished two-phase graceful+fallback close before cache cleanup"
    );

    if graceful_closed > 0 || force_closed > 0 {
        std::thread::sleep(Duration::from_millis(300));
    }
    graceful_closed + force_closed
}

fn measure_filtered_dir(
    dir: &Path,
    filter: TargetFileFilter,
    respect_min_age: bool,
) -> (u64, usize, bool) {
    if !dir.exists() {
        return (0, 0, false);
    }
    let entries = match fs::read_dir(dir) {
        Ok(e) => e,
        Err(err) => {
            return (0, 0, err.kind() == std::io::ErrorKind::PermissionDenied);
        }
    };
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let mut total = 0u64;
    let mut count = 0usize;
    for entry in entries.flatten() {
        let fname = entry.file_name().to_string_lossy().to_string();
        if !filter.matches_filename(&fname) {
            continue;
        }
        if let Ok(meta) = entry.metadata()
            && meta.is_file()
        {
            if respect_min_age {
                let age = meta
                    .modified()
                    .ok()
                    .and_then(|m| m.duration_since(UNIX_EPOCH).ok())
                    .map(|d| now.saturating_sub(d.as_secs()))
                    .unwrap_or(0);
                if !is_temp_file_old_enough(age) {
                    continue;
                }
            }
            total = total.saturating_add(meta.len());
            count += 1;
        }
    }
    (total, count, false)
}

fn clean_filtered_dir(
    dir: &Path,
    filter: TargetFileFilter,
    respect_min_age: bool,
) -> (u64, usize, usize) {
    let Ok(entries) = fs::read_dir(dir) else {
        return (0, 0, 0);
    };
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let mut freed = 0u64;
    let mut deleted = 0usize;
    let mut skipped = 0usize;
    for entry in entries.flatten() {
        let fname = entry.file_name().to_string_lossy().to_string();
        if !filter.matches_filename(&fname) {
            continue;
        }
        let path = entry.path();
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        if !meta.is_file() {
            continue;
        }
        if respect_min_age {
            let age = meta
                .modified()
                .ok()
                .and_then(|m| m.duration_since(UNIX_EPOCH).ok())
                .map(|d| now.saturating_sub(d.as_secs()))
                .unwrap_or(0);
            if !is_temp_file_old_enough(age) {
                skipped += 1;
                continue;
            }
        }
        let len = meta.len();
        if fs::remove_file(&path).is_ok() {
            freed = freed.saturating_add(len);
            deleted += 1;
        } else {
            skipped += 1;
        }
    }
    (freed, deleted, skipped)
}

fn measure_spec(spec: &TargetSpec) -> (u64, usize, bool) {
    if spec.is_recycle_bin {
        let (b, c) = query_recycle_bin();
        return (b, c, false);
    }
    let mut sum_bytes = 0u64;
    let mut sum_files = 0usize;
    let mut any_denied = false;
    for p in &spec.paths {
        let (b, c, denied) = if spec.file_filter == TargetFileFilter::All {
            measure_directory_checked(p, spec.respect_min_age)
        } else {
            measure_filtered_dir(p, spec.file_filter, spec.respect_min_age)
        };
        sum_bytes = sum_bytes.saturating_add(b);
        sum_files += c;
        any_denied |= denied;
    }
    (sum_bytes, sum_files, any_denied && sum_bytes == 0)
}

fn build_deep_cleanup_specs() -> Vec<TargetSpec> {
    let mut specs = Vec::new();
    let temp_dir = env::temp_dir();
    let local_app_data = env::var_os("LOCALAPPDATA").map(PathBuf::from);
    let roaming_app_data = env::var_os("APPDATA").map(PathBuf::from);
    let user_profile = env::var_os("USERPROFILE").map(PathBuf::from);
    let system_root = env::var_os("SystemRoot")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(r"C:\Windows"));
    let program_data = env::var_os("PROGRAMDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(r"C:\ProgramData"));

    // --- 1. Safe Temp & GPU / Windows User Caches ---
    specs.push(TargetSpec {
        id: "user-temp",
        category: CleanupCategory::SafeTemp,
        title: "User Temporary Files",
        description: "Temporary installer & app files older than 15 minutes.",
        display_path: temp_dir.display().to_string(),
        paths: vec![temp_dir],
        respect_min_age: true,
        requires_elevation: false,
        recommended_checked: true,
        is_recycle_bin: false,
        file_filter: TargetFileFilter::All,
        process_names: &[],
    });

    if let Some(local) = &local_app_data {
        let crash = local.join("CrashDumps");
        specs.push(TargetSpec {
            id: "crash-dumps",
            category: CleanupCategory::SafeTemp,
            title: "Application Crash Dumps",
            description: "Diagnostic crash dump files from closed apps.",
            display_path: crash.display().to_string(),
            paths: vec![crash],
            respect_min_age: true,
            requires_elevation: false,
            recommended_checked: true,
            is_recycle_bin: false,
            file_filter: TargetFileFilter::All,
            process_names: &[],
        });

        let d3d = local.join("D3DSCache");
        specs.push(TargetSpec {
            id: "d3d-cache",
            category: CleanupCategory::SafeTemp,
            title: "DirectX Shader Cache",
            description: "Compiled GPU shader cache (rebuilt automatically when needed).",
            display_path: d3d.display().to_string(),
            paths: vec![d3d],
            respect_min_age: false,
            requires_elevation: false,
            recommended_checked: true,
            is_recycle_bin: false,
            file_filter: TargetFileFilter::All,
            process_names: &[],
        });

        let gpu_paths: Vec<PathBuf> = [
            local.join(r"NVIDIA\DXCache"),
            local.join(r"NVIDIA\GLCache"),
            local.join(r"NVIDIA Corporation\NV_Cache"),
            local.join(r"AMD\DxCache"),
            local.join(r"AMD\GLCache"),
            local.join(r"Intel\ShaderCache"),
        ]
        .into_iter()
        .filter(|p| p.exists())
        .collect();
        if !gpu_paths.is_empty() {
            specs.push(TargetSpec {
                id: "gpu-shader-cache",
                category: CleanupCategory::SafeTemp,
                title: "GPU Driver Shader Cache (NVIDIA / AMD / Intel)",
                description: "Compiled graphics driver shaders (safely rebuilt on next game/app launch).",
                display_path: gpu_paths[0].display().to_string(),
                paths: gpu_paths,
                respect_min_age: false,
                requires_elevation: false,
                recommended_checked: true,
                is_recycle_bin: false,
                file_filter: TargetFileFilter::All,
                process_names: &[],
            });
        }

        let explorer_dir = local.join(r"Microsoft\Windows\Explorer");
        if explorer_dir.is_dir() {
            specs.push(TargetSpec {
                id: "win-thumb-cache",
                category: CleanupCategory::SafeTemp,
                title: "Windows Explorer Thumbnail Cache",
                description: "Cached image/video preview databases (thumbcache_*.db / iconcache_*.db).",
                display_path: explorer_dir.display().to_string(),
                paths: vec![explorer_dir],
                respect_min_age: false,
                requires_elevation: false,
                recommended_checked: true,
                is_recycle_bin: false,
                file_filter: TargetFileFilter::ThumbnailCache,
                process_names: &[],
            });
        }

        let inet_base = local.join(r"Microsoft\Windows\INetCache");
        let inet_paths: Vec<PathBuf> = [
            inet_base.join("IE"),
            inet_base.join("Content.IE5"),
            inet_base.join("Low"),
        ]
        .into_iter()
        .filter(|p| p.is_dir())
        .collect();
        if !inet_paths.is_empty() {
            specs.push(TargetSpec {
                id: "win-inet-cache",
                category: CleanupCategory::SafeTemp,
                title: "Windows Temporary Internet Cache",
                description: "Cached WinINet / WebView system web assets (INetCache).",
                display_path: inet_base.display().to_string(),
                paths: inet_paths,
                respect_min_age: false,
                requires_elevation: false,
                recommended_checked: true,
                is_recycle_bin: false,
                file_filter: TargetFileFilter::All,
                process_names: &[],
            });
        }

        let msix_temp_paths = collect_msix_package_temp_dirs(local);
        if !msix_temp_paths.is_empty() {
            specs.push(TargetSpec {
                id: "win-store-temp",
                category: CleanupCategory::SafeTemp,
                title: "Microsoft Store Apps Temporary Cache",
                description: "Temporary TempState & INetCache files inside Store apps (keeps app data & logins).",
                display_path: local.join("Packages").display().to_string(),
                paths: msix_temp_paths,
                respect_min_age: true,
                requires_elevation: false,
                recommended_checked: true,
                is_recycle_bin: false,
                file_filter: TargetFileFilter::All,
                process_names: &[],
            });
        }

        // --- 2. App & Browser Caches (All Profiles + Service Worker / GPU Shaders — NEVER Cookies/Login/History) ---
        let chrome_ud = local.join(r"Google\Chrome\User Data");
        let chrome_paths = collect_chromium_profile_cache_dirs(&chrome_ud);
        if !chrome_paths.is_empty() {
            specs.push(TargetSpec {
                id: "chrome-cache",
                category: CleanupCategory::AppCache,
                title: "Google Chrome Cache (All Profiles)",
                description: "Web, Service Worker, GPU shaders, metrics & crash caches — never touches Cookies, logins, or history.",
                display_path: chrome_ud.display().to_string(),
                paths: chrome_paths,
                respect_min_age: false,
                requires_elevation: false,
                recommended_checked: true,
                is_recycle_bin: false,
                file_filter: TargetFileFilter::All,
                process_names: &["chrome.exe"],
            });
        }

        let edge_ud = local.join(r"Microsoft\Edge\User Data");
        let edge_paths = collect_chromium_profile_cache_dirs(&edge_ud);
        if !edge_paths.is_empty() {
            specs.push(TargetSpec {
                id: "edge-cache",
                category: CleanupCategory::AppCache,
                title: "Microsoft Edge Cache (All Profiles)",
                description: "Web, Service Worker, GPU shaders & metrics caches — never touches Cookies, logins, or history.",
                display_path: edge_ud.display().to_string(),
                paths: edge_paths,
                respect_min_age: false,
                requires_elevation: false,
                recommended_checked: true,
                is_recycle_bin: false,
                file_filter: TargetFileFilter::All,
                process_names: &["msedge.exe"],
            });
        }

        let brave_ud = local.join(r"BraveSoftware\Brave-Browser\User Data");
        let brave_paths = collect_chromium_profile_cache_dirs(&brave_ud);
        if !brave_paths.is_empty() {
            specs.push(TargetSpec {
                id: "brave-cache",
                category: CleanupCategory::AppCache,
                title: "Brave Browser Cache (All Profiles)",
                description: "Web, Service Worker & GPU shader caches across all Brave profiles — never touches Cookies, logins, or history.",
                display_path: brave_ud.display().to_string(),
                paths: brave_paths,
                respect_min_age: false,
                requires_elevation: false,
                recommended_checked: true,
                is_recycle_bin: false,
                file_filter: TargetFileFilter::All,
                process_names: &["brave.exe"],
            });
        }

        let spotify_paths = collect_spotify_cache_dirs(local);
        if !spotify_paths.is_empty() {
            specs.push(TargetSpec {
                id: "spotify-cache",
                category: CleanupCategory::AppCache,
                title: "Spotify Media Cache (Desktop & Store)",
                description: "Cached streaming audio chunks across Win32 & Microsoft Store Spotify (does not log you out).",
                display_path: spotify_paths[0].display().to_string(),
                paths: spotify_paths,
                respect_min_age: false,
                requires_elevation: false,
                recommended_checked: true,
                is_recycle_bin: false,
                file_filter: TargetFileFilter::All,
                process_names: &["spotify.exe"],
            });
        }

        let gdrive_base = local.join(r"Google\DriveFS");
        let gdrive_paths: Vec<PathBuf> = [
            gdrive_base.join("Logs"),
            gdrive_base.join(r"Crashpad\reports"),
        ]
        .into_iter()
        .filter(|p| p.is_dir())
        .collect();
        if !gdrive_paths.is_empty() {
            specs.push(TargetSpec {
                id: "gdrive-cache",
                category: CleanupCategory::AppCache,
                title: "Google Drive Logs & Crash Cache",
                description: "Diagnostic logs and crash dumps from Google Drive (never touches synced Drive files).",
                display_path: gdrive_base.join("Logs").display().to_string(),
                paths: gdrive_paths,
                respect_min_age: false,
                requires_elevation: false,
                recommended_checked: true,
                is_recycle_bin: false,
                file_filter: TargetFileFilter::All,
                process_names: &[],
            });
        }

        let zalo_local = local.join(r"ZaloPC\Cache");
        let mut zalo_paths = vec![zalo_local.clone()];
        if let Some(roaming) = &roaming_app_data {
            zalo_paths.push(roaming.join(r"ZaloData\Cache"));
        }
        specs.push(TargetSpec {
            id: "zalo-cache",
            category: CleanupCategory::AppCache,
            title: "Zalo Desktop Cache",
            description: "Cached preview thumbnails and temporary web media.",
            display_path: zalo_local.display().to_string(),
            paths: zalo_paths,
            respect_min_age: false,
            requires_elevation: false,
            recommended_checked: true,
            is_recycle_bin: false,
            file_filter: TargetFileFilter::All,
            process_names: &["zalo.exe"],
        });
    }

    if let Some(profile) = &user_profile {
        let cryptnet_base = profile.join(r"AppData\LocalLow\Microsoft\CryptnetUrlCache");
        if cryptnet_base.is_dir() {
            specs.push(TargetSpec {
                id: "win-cryptnet-cache",
                category: CleanupCategory::SafeTemp,
                title: "Windows Network Certificate Cache",
                description: "Cached CRL/OCSP network certificate verification responses.",
                display_path: cryptnet_base.display().to_string(),
                paths: vec![
                    cryptnet_base.join("Content"),
                    cryptnet_base.join("MetaData"),
                ],
                respect_min_age: false,
                requires_elevation: false,
                recommended_checked: true,
                is_recycle_bin: false,
                file_filter: TargetFileFilter::All,
                process_names: &[],
            });
        }
    }

    if let Some(roaming) = &roaming_app_data {
        let discord_base = roaming.join("discord");
        specs.push(TargetSpec {
            id: "discord-cache",
            category: CleanupCategory::AppCache,
            title: "Discord Cache",
            description: "Cached images, avatars, Dawn/GPU shaders, logs, and crash dumps (keeps your session).",
            display_path: discord_base.join("Cache").display().to_string(),
            paths: vec![
                discord_base.join(r"Cache\Cache_Data"),
                discord_base.join("Code Cache"),
                discord_base.join("GPUCache"),
                discord_base.join("DawnCache"),
                discord_base.join("DawnGraphiteCache"),
                discord_base.join("DawnWebGPUCache"),
                discord_base.join(r"Service Worker\CacheStorage"),
                discord_base.join("logs"),
                discord_base.join(r"Crashpad\reports"),
            ],
            respect_min_age: false,
            requires_elevation: false,
            recommended_checked: true,
            is_recycle_bin: false,
            file_filter: TargetFileFilter::All,
            process_names: &["discord.exe"],
        });

        let vscode_base = roaming.join("Code");
        specs.push(TargetSpec {
            id: "vscode-cache",
            category: CleanupCategory::AppCache,
            title: "VS Code Cache",
            description: "Cached V8 bytecode, GPU shaders, old extension VSIXs, and logs (keeps extensions & settings).",
            display_path: vscode_base.join("CachedData").display().to_string(),
            paths: vec![
                vscode_base.join(r"Cache\Cache_Data"),
                vscode_base.join("CachedData"),
                vscode_base.join("CachedProfilesData"),
                vscode_base.join("CachedExtensionVSIXs"),
                vscode_base.join("Code Cache"),
                vscode_base.join("GPUCache"),
                vscode_base.join("DawnCache"),
                vscode_base.join("DawnGraphiteCache"),
                vscode_base.join("DawnWebGPUCache"),
                vscode_base.join("logs"),
                vscode_base.join(r"Service Worker\CacheStorage"),
                vscode_base.join(r"Crashpad\reports"),
            ],
            respect_min_age: false,
            requires_elevation: false,
            recommended_checked: true,
            is_recycle_bin: false,
            file_filter: TargetFileFilter::All,
            process_names: &["code.exe"],
        });
    }

    // --- 3. Windows System Junk (Static Allowlist + On-Demand UAC Scan & Clean) ---
    let win_temp = system_root.join("Temp");
    specs.push(TargetSpec {
        id: "win-temp",
        category: CleanupCategory::WindowsSystem,
        title: "Windows System Temp",
        description: "System-wide temporary files older than 15 minutes (Admin).",
        display_path: win_temp.display().to_string(),
        paths: vec![win_temp],
        respect_min_age: true,
        requires_elevation: true,
        recommended_checked: true,
        is_recycle_bin: false,
        file_filter: TargetFileFilter::All,
        process_names: &[],
    });

    let wu_cache = system_root.join(r"SoftwareDistribution\Download");
    specs.push(TargetSpec {
        id: "win-update-cache",
        category: CleanupCategory::WindowsSystem,
        title: "Windows Update Download Cache",
        description: "Old downloaded Windows Update packages already installed (Admin).",
        display_path: wu_cache.display().to_string(),
        paths: vec![wu_cache],
        respect_min_age: false,
        requires_elevation: true,
        recommended_checked: true,
        is_recycle_bin: false,
        file_filter: TargetFileFilter::All,
        process_names: &[],
    });

    let delivery_opt = system_root.join(r"SoftwareDistribution\DeliveryOptimization\Cache");
    specs.push(TargetSpec {
        id: "win-delivery-opt",
        category: CleanupCategory::WindowsSystem,
        title: "Delivery Optimization Files",
        description: "Peer-to-peer cached Windows Update fragments (Admin).",
        display_path: delivery_opt.display().to_string(),
        paths: vec![delivery_opt],
        respect_min_age: false,
        requires_elevation: true,
        recommended_checked: true,
        is_recycle_bin: false,
        file_filter: TargetFileFilter::All,
        process_names: &[],
    });

    let wer_archive = program_data.join(r"Microsoft\Windows\WER\ReportArchive");
    let mut wer_paths = vec![
        wer_archive.clone(),
        program_data.join(r"Microsoft\Windows\WER\ReportQueue"),
    ];
    if let Some(local) = &local_app_data {
        wer_paths.push(local.join(r"Microsoft\Windows\WER\ReportArchive"));
        wer_paths.push(local.join(r"Microsoft\Windows\WER\ReportQueue"));
    }
    specs.push(TargetSpec {
        id: "win-wer",
        category: CleanupCategory::WindowsSystem,
        title: "Windows Error Reports",
        description: "Archived Windows Error Reporting diagnostic bundles (Admin).",
        display_path: wer_archive.display().to_string(),
        paths: wer_paths,
        respect_min_age: false,
        requires_elevation: true,
        recommended_checked: true,
        is_recycle_bin: false,
        file_filter: TargetFileFilter::All,
        process_names: &[],
    });

    let win_prefetch = system_root.join("Prefetch");
    specs.push(TargetSpec {
        id: "win-prefetch",
        category: CleanupCategory::WindowsSystem,
        title: "Windows Prefetch Cache",
        description: "Stale `.pf` app launch prefetch traces (safely rebuilt by Windows, Admin).",
        display_path: win_prefetch.display().to_string(),
        paths: vec![win_prefetch],
        respect_min_age: false,
        requires_elevation: true,
        recommended_checked: true,
        is_recycle_bin: false,
        file_filter: TargetFileFilter::PrefetchPf,
        process_names: &[],
    });

    let win_cbs = system_root.join(r"Logs\CBS");
    specs.push(TargetSpec {
        id: "win-cbs-logs",
        category: CleanupCategory::WindowsSystem,
        title: "Windows Servicing Logs (CBS)",
        description: "Rotated `.log` & `.cab` servicing archives older than 15 minutes (Admin).",
        display_path: win_cbs.display().to_string(),
        paths: vec![win_cbs],
        respect_min_age: true,
        requires_elevation: true,
        recommended_checked: true,
        is_recycle_bin: false,
        file_filter: TargetFileFilter::CbsLogs,
        process_names: &[],
    });

    let win_minidump = system_root.join("Minidump");
    specs.push(TargetSpec {
        id: "win-minidump",
        category: CleanupCategory::WindowsSystem,
        title: "Windows Kernel Crash Minidumps",
        description: "Old BSOD `.dmp` crash diagnostics in C:\\Windows\\Minidump (Admin).",
        display_path: win_minidump.display().to_string(),
        paths: vec![win_minidump],
        respect_min_age: false,
        requires_elevation: true,
        recommended_checked: true,
        is_recycle_bin: false,
        file_filter: TargetFileFilter::MinidumpDmp,
        process_names: &[],
    });

    let defender_history = program_data.join(r"Microsoft\Windows Defender\Scans\History\Service");
    specs.push(TargetSpec {
        id: "win-defender-history",
        category: CleanupCategory::WindowsSystem,
        title: "Windows Defender Scan Logs",
        description: "Old scan history logs only — never touches Quarantine or virus definitions (Admin).",
        display_path: defender_history.display().to_string(),
        paths: vec![defender_history],
        respect_min_age: true,
        requires_elevation: true,
        recommended_checked: true,
        is_recycle_bin: false,
        file_filter: TargetFileFilter::All,
        process_names: &[],
    });

    // --- 4. Global Dev Caches (Unchecked by default so developers opt in consciously) ---
    if let Some(local) = &local_app_data {
        let pnpm = local.join(r"pnpm\store");
        specs.push(TargetSpec {
            id: "dev-pnpm",
            category: CleanupCategory::DevCache,
            title: "pnpm Global Store",
            description: "Content-addressable package cache for pnpm.",
            display_path: pnpm.display().to_string(),
            paths: vec![pnpm],
            respect_min_age: false,
            requires_elevation: false,
            recommended_checked: false,
            is_recycle_bin: false,
            file_filter: TargetFileFilter::All,
            process_names: &[],
        });

        let npm = local.join("npm-cache");
        specs.push(TargetSpec {
            id: "dev-npm",
            category: CleanupCategory::DevCache,
            title: "npm Package Cache",
            description: "Downloaded npm tarballs and metadata cache.",
            display_path: npm.display().to_string(),
            paths: vec![npm],
            respect_min_age: false,
            requires_elevation: false,
            recommended_checked: false,
            is_recycle_bin: false,
            file_filter: TargetFileFilter::All,
            process_names: &[],
        });

        let pip = local.join(r"pip\cache");
        specs.push(TargetSpec {
            id: "dev-pip",
            category: CleanupCategory::DevCache,
            title: "Python pip Cache",
            description: "Cached Python wheels and HTTP downloads.",
            display_path: pip.display().to_string(),
            paths: vec![pip],
            respect_min_age: false,
            requires_elevation: false,
            recommended_checked: false,
            is_recycle_bin: false,
            file_filter: TargetFileFilter::All,
            process_names: &[],
        });
    }

    if let Some(profile) = &user_profile {
        let cargo = profile.join(r".cargo\registry\cache");
        specs.push(TargetSpec {
            id: "dev-cargo",
            category: CleanupCategory::DevCache,
            title: "Cargo Registry Cache",
            description: "Downloaded `.crate` archives from crates.io.",
            display_path: cargo.display().to_string(),
            paths: vec![cargo],
            respect_min_age: false,
            requires_elevation: false,
            recommended_checked: false,
            is_recycle_bin: false,
            file_filter: TargetFileFilter::All,
            process_names: &[],
        });

        let nuget = profile.join(r".nuget\packages");
        specs.push(TargetSpec {
            id: "dev-nuget",
            category: CleanupCategory::DevCache,
            title: "NuGet Global Packages",
            description: "Cached .NET NuGet packages (re-restored on build).",
            display_path: nuget.display().to_string(),
            paths: vec![nuget],
            respect_min_age: false,
            requires_elevation: false,
            recommended_checked: false,
            is_recycle_bin: false,
            file_filter: TargetFileFilter::All,
            process_names: &[],
        });

        let gradle = profile.join(r".gradle\caches");
        specs.push(TargetSpec {
            id: "dev-gradle",
            category: CleanupCategory::DevCache,
            title: "Gradle Build Caches",
            description: "Cached Gradle dependencies and transform artifacts.",
            display_path: gradle.display().to_string(),
            paths: vec![gradle],
            respect_min_age: false,
            requires_elevation: false,
            recommended_checked: false,
            is_recycle_bin: false,
            file_filter: TargetFileFilter::All,
            process_names: &[],
        });
    }

    // --- 5. Recycle Bin ---
    specs.push(TargetSpec {
        id: "recycle-bin",
        category: CleanupCategory::RecycleBin,
        title: "Windows Recycle Bin",
        description: "Permanently empties items currently sitting in the Recycle Bin.",
        display_path: "Recycle Bin".to_string(),
        paths: Vec::new(),
        respect_min_age: false,
        requires_elevation: false,
        recommended_checked: true,
        is_recycle_bin: true,
        file_filter: TargetFileFilter::All,
        process_names: &[],
    });

    specs
}

pub(crate) fn query_recycle_bin_stats() -> (u64, usize) {
    query_recycle_bin()
}

pub(crate) fn empty_recycle_bin_direct() -> Result<(u64, usize), String> {
    empty_recycle_bin()
}

fn query_recycle_bin() -> (u64, usize) {
    let mut info = SHQUERYRBINFO {
        cbSize: u32::try_from(std::mem::size_of::<SHQUERYRBINFO>()).unwrap_or(0),
        ..Default::default()
    };
    // SAFETY: `info.cbSize` is initialized; null path queries all drives.
    let ok = unsafe { SHQueryRecycleBinW(PCWSTR::null(), &mut info).is_ok() };
    if !ok {
        return (0, 0);
    }
    let bytes = u64::try_from(info.i64Size.max(0)).unwrap_or(0);
    let count = usize::try_from(info.i64NumItems.max(0)).unwrap_or(0);
    (bytes, count)
}

fn empty_recycle_bin() -> Result<(u64, usize), String> {
    let (size_before, count_before) = query_recycle_bin();
    if size_before == 0 && count_before == 0 {
        return Ok((0, 0));
    }
    // SAFETY: Empties the Recycle Bin silently without blocking confirmation dialogs.
    unsafe {
        SHEmptyRecycleBinW(
            None,
            PCWSTR::null(),
            SHERB_NOCONFIRMATION | SHERB_NOPROGRESSUI | SHERB_NOSOUND,
        )
    }
    .map_err(|err| format!("Could not empty Recycle Bin: {err}"))?;
    Ok((size_before, count_before))
}

/// Dry-run scan across Safe Temp, App/Browser Caches, Windows System Junk, Global Dev Caches,
/// and Recycle Bin. Deletes nothing.
pub fn scan_deep_cleanup() -> Result<DeepCleanScanResult, String> {
    let specs = build_deep_cleanup_specs();
    let running_exes = collect_running_exe_names();
    let mut targets = Vec::new();
    let mut total_reclaimable_bytes = 0u64;

    for spec in specs {
        let (size_bytes, file_count, access_denied) = measure_spec(&spec);

        // Keep Windows System Junk & Recycle Bin visible even at 0 B so users see what's covered;
        // hide absent third-party apps (e.g., Brave/Zalo not installed) when all paths are missing.
        let any_path_exists = spec.is_recycle_bin
            || spec.category == CleanupCategory::SafeTemp
            || spec.category == CleanupCategory::WindowsSystem
            || spec.paths.iter().any(|p| p.exists());

        if !any_path_exists {
            continue;
        }

        let matched_proc = spec
            .process_names
            .iter()
            .find(|exe| running_exes.contains(&exe.to_ascii_lowercase()))
            .map(|exe| (*exe).to_string());
        let is_running = matched_proc.is_some();

        total_reclaimable_bytes = total_reclaimable_bytes.saturating_add(size_bytes);
        targets.push(CleanupTargetEntry {
            id: spec.id.to_string(),
            category: spec.category,
            title: spec.title.to_string(),
            description: spec.description.to_string(),
            path: spec.display_path,
            size_bytes,
            file_count,
            requires_elevation: spec.requires_elevation,
            recommended_checked: spec.recommended_checked && size_bytes > 0,
            is_running,
            running_process_name: matched_proc,
            access_denied: spec.requires_elevation && access_denied,
        });
    }

    Ok(DeepCleanScanResult {
        targets,
        total_reclaimable_bytes,
        drive_info: get_system_drive_info(),
        elevated_scan: is_process_elevated(),
        prefetch_mtimes: HashMap::new(),
    })
}

/// Reads Windows 10/11 kernel Background Activity Moderator (`BAM` / `DAM`) last-execution
/// timestamps from `HKLM\SYSTEM\CurrentControlSet\Services\{bam,dam}\State\UserSettings\<SID>`.
/// Strictly read-only — survives `Prefetch` cleanup and captures UAC-elevated & tray/service apps.
fn merge_bam_execution_mtimes(map: &mut HashMap<String, u64>) {
    const BAM_ROOTS: &[&str] = &[
        r"SYSTEM\CurrentControlSet\Services\bam\State\UserSettings",
        r"SYSTEM\CurrentControlSet\Services\dam\State\UserSettings",
    ];
    for root_subkey in BAM_ROOTS {
        let wide_root = to_wide_null(root_subkey);
        let mut root_handle = HKEY::default();
        if unsafe {
            RegOpenKeyExW(
                HKEY_LOCAL_MACHINE,
                PCWSTR(wide_root.as_ptr()),
                Some(0),
                KEY_ENUMERATE_SUB_KEYS,
                &mut root_handle,
            )
        } != ERROR_SUCCESS
        {
            continue;
        }

        let mut sub_index: u32 = 0;
        loop {
            let mut sub_name = vec![0u16; 256];
            let mut sub_len = sub_name.len() as u32;
            let st = unsafe {
                RegEnumKeyExW(
                    root_handle,
                    sub_index,
                    Some(windows::core::PWSTR(sub_name.as_mut_ptr())),
                    &mut sub_len,
                    None,
                    None,
                    None,
                    None,
                )
            };
            if st != ERROR_SUCCESS {
                break;
            }
            sub_index = sub_index.saturating_add(1);

            let sid = String::from_utf16_lossy(&sub_name[..sub_len as usize]);
            let full_sub = format!(r"{root_subkey}\{sid}");
            let wide_sid = to_wide_null(&full_sub);
            let mut sid_handle = HKEY::default();
            if unsafe {
                RegOpenKeyExW(
                    HKEY_LOCAL_MACHINE,
                    PCWSTR(wide_sid.as_ptr()),
                    Some(0),
                    KEY_QUERY_VALUE,
                    &mut sid_handle,
                )
            } != ERROR_SUCCESS
            {
                continue;
            }

            let mut val_index: u32 = 0;
            loop {
                let mut val_name = vec![0u16; 1024];
                let mut val_len = val_name.len() as u32;
                let mut reg_type: u32 = 0;
                let mut data = vec![0u8; 64];
                let mut data_len = data.len() as u32;
                let vst = unsafe {
                    RegEnumValueW(
                        sid_handle,
                        val_index,
                        Some(windows::core::PWSTR(val_name.as_mut_ptr())),
                        &mut val_len,
                        None,
                        Some(&mut reg_type),
                        Some(data.as_mut_ptr()),
                        Some(&mut data_len),
                    )
                };
                if vst != ERROR_SUCCESS {
                    break;
                }
                val_index = val_index.saturating_add(1);

                if REG_VALUE_TYPE(reg_type) == REG_BINARY && data_len >= 8 {
                    let nt_path = String::from_utf16_lossy(&val_name[..val_len as usize]);
                    if let Some(stem) = crate::health::unused::extract_exe_stem(&nt_path)
                        && let Some(ts) = crate::health::unused::parse_bam_last_run_secs(
                            &data[..data_len as usize],
                        )
                    {
                        map.entry(stem)
                            .and_modify(|prev| *prev = (*prev).max(ts))
                            .or_insert(ts);
                    }
                }
            }
            let _ = unsafe { RegCloseKey(sid_handle) };
        }
        let _ = unsafe { RegCloseKey(root_handle) };
    }
}

/// Strictly reads executable last-execution timestamps from `C:\Windows\Prefetch\*.pf` AND
/// Windows kernel `BAM`/`DAM` Registry entries (succeeds when elevated) for Unused Apps detection.
/// Read-only.
pub fn collect_elevated_prefetch_mtimes() -> HashMap<String, u64> {
    let mut map = HashMap::new();
    let system_root = env::var_os("SystemRoot")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from(r"C:\Windows"));
    if let Ok(entries) = fs::read_dir(system_root.join("Prefetch")) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
            if !name.ends_with(".pf") {
                continue;
            }
            let Some((prefix, _)) = name.rsplit_once('-') else {
                continue;
            };
            let stem = prefix.trim_end_matches(".exe");
            if stem.len() >= 3
                && let Ok(meta) = entry.metadata()
                && let Ok(modified) = meta.modified()
                && let Ok(secs) = modified.duration_since(UNIX_EPOCH).map(|d| d.as_secs())
            {
                map.entry(stem.to_string())
                    .and_modify(|prev: &mut u64| *prev = (*prev).max(secs))
                    .or_insert(secs);
            }
        }
    }
    merge_bam_execution_mtimes(&mut map);
    map
}

/// Strictly measures ONLY static allowlisted elevated Windows System Junk targets in the current
/// (elevated) process. Read-only — deletes nothing.
pub fn scan_elevated_system_targets_direct() -> Result<Vec<ElevatedScanMeasurement>, String> {
    let specs = build_deep_cleanup_specs();
    let mut measurements = Vec::new();
    for spec in specs {
        if !spec.requires_elevation || !is_allowed_elevated_target(spec.id) {
            continue;
        }
        let (size_bytes, file_count, access_denied) = measure_spec(&spec);
        measurements.push(ElevatedScanMeasurement {
            target_id: spec.id.to_string(),
            size_bytes,
            file_count,
            access_denied,
        });
    }
    Ok(measurements)
}

enum ElevatedScanHelperOutcome {
    Measurements(Vec<ElevatedScanMeasurement>, HashMap<String, u64>),
    Cancelled,
}

fn spawn_elevated_cleaner_scan_helper() -> Result<ElevatedScanHelperOutcome, String> {
    let exe_path = env::current_exe()
        .map_err(|err| format!("Failed to locate Kestrel executable for UAC scan helper: {err}"))?;
    let job_dir = dirs::data_local_dir()
        .unwrap_or_else(env::temp_dir)
        .join("kestrel")
        .join("uac-jobs")
        .join(Uuid::new_v4().simple().to_string());
    fs::create_dir_all(&job_dir)
        .map_err(|err| format!("Failed to prepare UAC scan workspace: {err}"))?;

    let out_path = job_dir.join("cleaner-scan-output.json");

    let exe_wide = to_wide_null(&exe_path.display().to_string());
    let params = format!("{ELEVATED_CLEANER_SCAN_FLAG} \"{}\"", out_path.display());
    let params_wide = to_wide_null(&params);

    let mut exec_info = SHELLEXECUTEINFOW {
        cbSize: u32::try_from(std::mem::size_of::<SHELLEXECUTEINFOW>()).unwrap_or(0),
        fMask: SEE_MASK_NOCLOSEPROCESS,
        lpVerb: w!("runas"),
        lpFile: PCWSTR(exe_wide.as_ptr()),
        lpParameters: PCWSTR(params_wide.as_ptr()),
        nShow: SW_HIDE.0,
        ..Default::default()
    };

    // SAFETY: `exec_info` holds valid NUL-terminated UTF-16 pointers alive across the call.
    let launch_res = unsafe { ShellExecuteExW(&mut exec_info) };
    if let Err(err) = launch_res {
        let win_err = unsafe { GetLastError() };
        let _ = fs::remove_dir_all(&job_dir);
        if win_err == ERROR_CANCELLED {
            info!("UAC prompt cancelled for elevated deep scan; falling back to standard scan");
            return Ok(ElevatedScanHelperOutcome::Cancelled);
        }
        return Err(format!("Failed to launch elevated scan helper: {err}"));
    }

    if !exec_info.hProcess.is_invalid() {
        // SAFETY: `hProcess` was returned by `ShellExecuteExW` with `SEE_MASK_NOCLOSEPROCESS`.
        unsafe {
            let _ = WaitForSingleObject(exec_info.hProcess, INFINITE);
            let _ = CloseHandle(exec_info.hProcess);
        }
    }

    let raw_output = fs::read_to_string(&out_path);
    let _ = fs::remove_dir_all(&job_dir);

    let raw = raw_output.map_err(|err| {
        format!("Elevated scan helper exited without returning measurements ({err}).")
    })?;
    let parsed: ElevatedCleanerScanOutput = serde_json::from_str(&raw)
        .map_err(|err| format!("Invalid measurements from elevated scan helper: {err}"))?;

    if let Some(measurements) = parsed.measurements {
        Ok(ElevatedScanHelperOutcome::Measurements(
            measurements,
            parsed.prefetch_mtimes,
        ))
    } else {
        Err(parsed
            .error
            .unwrap_or_else(|| "Elevated scan failed with an unknown error.".to_string()))
    }
}

/// Runs a full Deep Cleanup scan including an automatic elevated (UAC) measurement pass for
/// protected Windows System Junk folders (`C:\Windows\Temp`, `Prefetch`, `CBS Logs`, `Minidump`,
/// `Defender Scan Logs`). If the user declines UAC, gracefully returns the standard Zero-UAC scan
/// without surfacing an error. Strictly read-only — deletes nothing.
pub fn scan_deep_cleanup_elevated() -> Result<DeepCleanScanResult, String> {
    let mut base = scan_deep_cleanup()?;
    if base.elevated_scan {
        base.prefetch_mtimes = collect_elevated_prefetch_mtimes();
        return Ok(base);
    }
    let (measurements, prefetch_mtimes) = match spawn_elevated_cleaner_scan_helper()? {
        ElevatedScanHelperOutcome::Measurements(m, pf) => (m, pf),
        ElevatedScanHelperOutcome::Cancelled => return Ok(base),
    };
    let map: HashMap<String, ElevatedScanMeasurement> = measurements
        .into_iter()
        .map(|m| (m.target_id.clone(), m))
        .collect();

    let mut total = 0u64;
    for target in &mut base.targets {
        if let Some(m) = map.get(&target.id) {
            target.size_bytes = m.size_bytes;
            target.file_count = m.file_count;
            target.access_denied = m.access_denied;
            if target.category == CleanupCategory::WindowsSystem {
                target.recommended_checked = m.size_bytes > 0;
            }
        }
        total = total.saturating_add(target.size_bytes);
    }
    base.total_reclaimable_bytes = total;
    base.elevated_scan = true;
    base.prefetch_mtimes = prefetch_mtimes;
    Ok(base)
}

fn spawn_elevated_cleaner_helper(target_ids: &[String]) -> Result<DeepCleanReport, String> {
    let exe_path = env::current_exe()
        .map_err(|err| format!("Failed to locate Kestrel executable for UAC helper: {err}"))?;
    let job_dir = dirs::data_local_dir()
        .unwrap_or_else(env::temp_dir)
        .join("kestrel")
        .join("uac-jobs")
        .join(Uuid::new_v4().simple().to_string());
    fs::create_dir_all(&job_dir)
        .map_err(|err| format!("Failed to prepare UAC cleaner workspace: {err}"))?;

    let req_path = job_dir.join("cleaner-request.json");
    let out_path = job_dir.join("cleaner-output.json");

    let req_json = serde_json::to_string_pretty(target_ids)
        .map_err(|err| format!("Failed to serialize cleaner targets: {err}"))?;
    fs::write(&req_path, req_json)
        .map_err(|err| format!("Failed to write UAC cleaner request: {err}"))?;

    let exe_wide = to_wide_null(&exe_path.display().to_string());
    let params = format!(
        "{ELEVATED_CLEANER_FLAG} \"{}\" \"{}\"",
        req_path.display(),
        out_path.display()
    );
    let params_wide = to_wide_null(&params);

    let mut exec_info = SHELLEXECUTEINFOW {
        cbSize: u32::try_from(std::mem::size_of::<SHELLEXECUTEINFOW>()).unwrap_or(0),
        fMask: SEE_MASK_NOCLOSEPROCESS,
        lpVerb: w!("runas"),
        lpFile: PCWSTR(exe_wide.as_ptr()),
        lpParameters: PCWSTR(params_wide.as_ptr()),
        nShow: SW_HIDE.0,
        ..Default::default()
    };

    // SAFETY: `exec_info` holds valid NUL-terminated UTF-16 pointers alive across the call.
    let launch_res = unsafe { ShellExecuteExW(&mut exec_info) };
    if let Err(err) = launch_res {
        let win_err = unsafe { GetLastError() };
        let _ = fs::remove_dir_all(&job_dir);
        if win_err == ERROR_CANCELLED {
            return Err(
                "Administrator permission (UAC) was cancelled for Windows System Junk targets."
                    .to_string(),
            );
        }
        return Err(format!("Failed to launch elevated cleaner helper: {err}"));
    }

    if !exec_info.hProcess.is_invalid() {
        // SAFETY: `hProcess` was returned by `ShellExecuteExW` with `SEE_MASK_NOCLOSEPROCESS`.
        unsafe {
            let _ = WaitForSingleObject(exec_info.hProcess, INFINITE);
            let _ = CloseHandle(exec_info.hProcess);
        }
    }

    let raw_output = fs::read_to_string(&out_path);
    let _ = fs::remove_dir_all(&job_dir);

    let raw = raw_output.map_err(|err| {
        format!("Elevated cleaner helper exited without returning a report ({err}).")
    })?;
    let parsed: ElevatedCleanerOutput = serde_json::from_str(&raw)
        .map_err(|err| format!("Invalid report from elevated cleaner helper: {err}"))?;

    if let Some(report) = parsed.report {
        Ok(report)
    } else {
        Err(parsed
            .error
            .unwrap_or_else(|| "Elevated cleanup failed with an unknown error.".to_string()))
    }
}

/// Directly cleans the requested target IDs in the current process.
/// When `elevated_only` is true (called by `--elevated-cleaner`), strictly rejects any target ID
/// outside `ALLOWED_WINDOWS_SYSTEM_TARGETS`.
pub fn execute_deep_cleanup_direct(
    target_ids: &[String],
    elevated_only: bool,
) -> Result<DeepCleanReport, String> {
    let specs = build_deep_cleanup_specs();
    let mut report = DeepCleanReport::default();

    for raw_id in target_ids {
        let id = raw_id.trim();
        if id.is_empty() {
            continue;
        }
        if elevated_only && !is_allowed_elevated_target(id) {
            warn!(
                target_id = id,
                "rejected non-allowlisted elevated cleaner target"
            );
            report.failed_targets.push(CleanupTargetFailure {
                target_id: id.to_string(),
                error: "Rejected: target is not in the static Windows System Junk allowlist."
                    .to_string(),
            });
            continue;
        }
        let Some(spec) = specs.iter().find(|s| s.id == id) else {
            report.failed_targets.push(CleanupTargetFailure {
                target_id: id.to_string(),
                error: "Unknown cleanup target.".to_string(),
            });
            continue;
        };

        if spec.is_recycle_bin {
            match empty_recycle_bin() {
                Ok((freed, deleted)) => {
                    report.freed_bytes = report.freed_bytes.saturating_add(freed);
                    report.deleted_files += deleted;
                    report.cleared_targets.push(id.to_string());
                }
                Err(err) => {
                    report.failed_targets.push(CleanupTargetFailure {
                        target_id: id.to_string(),
                        error: err,
                    });
                }
            }
            continue;
        }

        let mut target_freed = 0u64;
        let mut target_deleted = 0usize;
        let mut target_skipped = 0usize;
        for dir in &spec.paths {
            let (f, d, s) = if spec.file_filter == TargetFileFilter::All {
                clean_directory_contents(dir, spec.respect_min_age)
            } else {
                clean_filtered_dir(dir, spec.file_filter, spec.respect_min_age)
            };
            target_freed = target_freed.saturating_add(f);
            target_deleted += d;
            target_skipped += s;
        }

        report.freed_bytes = report.freed_bytes.saturating_add(target_freed);
        report.deleted_files += target_deleted;
        report.skipped_files += target_skipped;
        report.cleared_targets.push(id.to_string());
    }

    Ok(report)
}

/// Explicitly closes the user-selected running application (e.g. Chrome/Discord/VS Code) to
/// release cache file locks, then immediately cleans its safe cache directories.
pub fn close_and_clean_target(target_id: &str) -> Result<DeepCleanReport, String> {
    let specs = build_deep_cleanup_specs();
    let id = target_id.trim();
    let Some(spec) = specs.iter().find(|s| s.id == id) else {
        return Err(format!("Unknown cleanup target: {id}"));
    };
    if !spec.process_names.is_empty() {
        let closed = terminate_processes_by_exe(spec.process_names);
        info!(
            target_id = id,
            closed, "closed running app processes before cache cleanup"
        );
    }
    execute_deep_cleanup_direct(&[id.to_string()], false)
}

/// Executes user-confirmed Deep Cleanup targets, emitting live per-target progress events and
/// delegating only allowlisted Windows System Junk targets to the one-shot `--elevated-cleaner`
/// UAC helper when needed.
pub fn execute_deep_cleanup_with_progress<F>(
    target_ids: &[String],
    mut on_progress: F,
) -> Result<DeepCleanReport, String>
where
    F: FnMut(DeepCleanProgressEvent),
{
    if target_ids.is_empty() {
        return Ok(DeepCleanReport::default());
    }
    let specs = build_deep_cleanup_specs();
    let mut standard_ids = Vec::new();
    let mut elevated_ids = Vec::new();

    for raw_id in target_ids {
        let id = raw_id.trim();
        if id.is_empty() {
            continue;
        }
        let needs_uac = specs
            .iter()
            .find(|s| s.id == id)
            .is_some_and(|s| s.requires_elevation);
        if needs_uac && is_allowed_elevated_target(id) {
            elevated_ids.push(id.to_string());
        } else {
            standard_ids.push(id.to_string());
        }
    }

    let total_targets = standard_ids.len() + elevated_ids.len();
    let mut combined = DeepCleanReport::default();
    let mut completed_target_ids: Vec<String> = Vec::new();
    let mut current_index = 0usize;

    for id in &standard_ids {
        current_index += 1;
        let title = specs
            .iter()
            .find(|s| s.id == id)
            .map(|s| s.title.to_string())
            .unwrap_or_else(|| id.clone());

        on_progress(DeepCleanProgressEvent {
            target_id: id.clone(),
            target_title: title.clone(),
            current_index,
            total_targets,
            phase: "cleaning".to_string(),
            freed_bytes_so_far: combined.freed_bytes,
            deleted_files_so_far: combined.deleted_files,
            completed_target_ids: completed_target_ids.clone(),
        });

        let single = execute_deep_cleanup_direct(std::slice::from_ref(id), false)?;
        combined.freed_bytes = combined.freed_bytes.saturating_add(single.freed_bytes);
        combined.deleted_files += single.deleted_files;
        combined.skipped_files += single.skipped_files;
        combined.cleared_targets.extend(single.cleared_targets);
        combined.failed_targets.extend(single.failed_targets);
        completed_target_ids.push(id.clone());

        on_progress(DeepCleanProgressEvent {
            target_id: id.clone(),
            target_title: title,
            current_index,
            total_targets,
            phase: "cleaning".to_string(),
            freed_bytes_so_far: combined.freed_bytes,
            deleted_files_so_far: combined.deleted_files,
            completed_target_ids: completed_target_ids.clone(),
        });
    }

    if !elevated_ids.is_empty() {
        let elev_start = current_index + 1;
        let elev_title = if is_process_elevated() {
            "Windows System Junk".to_string()
        } else {
            "Windows System Junk (approve UAC prompt)".to_string()
        };
        on_progress(DeepCleanProgressEvent {
            target_id: elevated_ids[0].clone(),
            target_title: elev_title.clone(),
            current_index: elev_start,
            total_targets,
            phase: "elevating".to_string(),
            freed_bytes_so_far: combined.freed_bytes,
            deleted_files_so_far: combined.deleted_files,
            completed_target_ids: completed_target_ids.clone(),
        });

        let elevated_result = if is_process_elevated() {
            execute_deep_cleanup_direct(&elevated_ids, true)
        } else {
            info!(
                count = elevated_ids.len(),
                "requesting on-demand UAC elevation for Windows System Junk targets"
            );
            spawn_elevated_cleaner_helper(&elevated_ids)
        };

        match elevated_result {
            Ok(el_report) => {
                combined.freed_bytes = combined.freed_bytes.saturating_add(el_report.freed_bytes);
                combined.deleted_files += el_report.deleted_files;
                combined.skipped_files += el_report.skipped_files;
                completed_target_ids.extend(el_report.cleared_targets.iter().cloned());
                combined.cleared_targets.extend(el_report.cleared_targets);
                combined.failed_targets.extend(el_report.failed_targets);
            }
            Err(err) => {
                if standard_ids.is_empty() {
                    return Err(err);
                }
                for id in elevated_ids {
                    combined.failed_targets.push(CleanupTargetFailure {
                        target_id: id,
                        error: err.clone(),
                    });
                }
            }
        }
    }

    on_progress(DeepCleanProgressEvent {
        target_id: String::new(),
        target_title: "Cleanup complete".to_string(),
        current_index: total_targets,
        total_targets,
        phase: "done".to_string(),
        freed_bytes_so_far: combined.freed_bytes,
        deleted_files_so_far: combined.deleted_files,
        completed_target_ids,
    });

    Ok(combined)
}
