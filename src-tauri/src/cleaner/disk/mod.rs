pub mod arena;
pub mod duplicates;
#[cfg(any(target_os = "windows", test))]
pub mod mft_parser;
#[cfg(target_os = "windows")]
pub mod mft_win;
#[cfg(not(target_os = "windows"))]
pub mod mock;
pub mod safety;
pub mod types;
pub mod walk_fallback;

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use tracing::info;
use uuid::Uuid;

use arena::DiskArena;
use safety::is_disk_path_protected;
use types::{
    DiskChildrenPage, DiskNodeItem, DiskScanProgressEvent, DiskScanSummary, DiskTrashResult,
    DriveVolumeInfo, DuplicateProgressEvent, DuplicateScanResult, EmptyRecycleBinResult,
    FileCategory, RecycleBinInfo, TreemapRect,
};

#[cfg(target_os = "windows")]
pub const ELEVATED_DISK_SCAN_FLAG: &str = mft_win::ELEVATED_DISK_SCAN_FLAG;
#[cfg(not(target_os = "windows"))]
pub const ELEVATED_DISK_SCAN_FLAG: &str = "--elevated-disk-scan";

/// Parses CLI arguments for the short-lived elevated NTFS `$MFT` worker:
/// `kestrel.exe --elevated-disk-scan <drive_letter> <out.kdsk> <progress.json> <error.txt>`
pub fn parse_elevated_disk_scan_args(
    args: &[String],
) -> Option<(String, PathBuf, PathBuf, PathBuf)> {
    let idx = args.iter().position(|a| a == ELEVATED_DISK_SCAN_FLAG)?;
    let letter = args.get(idx + 1)?.clone();
    let snap = PathBuf::from(args.get(idx + 2)?);
    let prog = PathBuf::from(args.get(idx + 3)?);
    let err = PathBuf::from(args.get(idx + 4)?);
    Some((letter, snap, prog, err))
}

/// Runs the short-lived elevated disk scan worker job (invoked by `try_run_cli_worker` in `lib.rs`).
pub fn run_elevated_disk_scan_job(
    drive_letter: &str,
    snap_path: &Path,
    prog_path: &Path,
    err_path: &Path,
) -> i32 {
    #[cfg(target_os = "windows")]
    {
        mft_win::run_elevated_disk_scan_worker(drive_letter, snap_path, prog_path, err_path)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = prog_path;
        let arena = mock::build_mock_drive_arena(Uuid::new_v4().to_string(), drive_letter);
        match arena.write_binary(snap_path) {
            Ok(()) => 0,
            Err(err) => {
                let _ = std::fs::write(err_path, err);
                1
            }
        }
    }
}

/// In-memory holder for the active Disk Analyzer scan.
/// Cleared automatically when the Dashboard window is destroyed to keep idle RAM minimal.
#[derive(Default)]
pub struct DiskAnalyzerState {
    arena: Mutex<Option<DiskArena>>,
    cancel_flag: Mutex<Option<Arc<AtomicBool>>>,
}

impl DiskAnalyzerState {
    pub fn cancel_active_scan(&self) {
        if let Ok(guard) = self.cancel_flag.lock()
            && let Some(flag) = guard.as_ref()
        {
            flag.store(true, Ordering::Relaxed);
        }
    }

    pub fn clear_cache(&self) {
        self.cancel_active_scan();
        if let Ok(mut guard) = self.arena.lock() {
            if guard.is_some() {
                info!("releasing in-memory DiskAnalyzer arena to reclaim RAM");
            }
            *guard = None;
        }
    }

    fn begin_scan_cancel_token(&self) -> Arc<AtomicBool> {
        let token = Arc::new(AtomicBool::new(false));
        if let Ok(mut guard) = self.cancel_flag.lock() {
            if let Some(prev) = guard.as_ref() {
                prev.store(true, Ordering::Relaxed);
            }
            *guard = Some(token.clone());
        }
        token
    }

    fn store_arena(&self, arena: DiskArena) -> DiskScanSummary {
        let summary = arena.summary();
        if let Ok(mut guard) = self.arena.lock() {
            *guard = Some(arena);
        }
        summary
    }

    pub fn scan_target<F>(
        &self,
        target_path: &str,
        prefer_mft: bool,
        mut on_progress: F,
    ) -> Result<DiskScanSummary, String>
    where
        F: FnMut(DiskScanProgressEvent),
    {
        let trimmed = target_path.trim();
        if trimmed.is_empty() {
            return Err("Target drive or folder path cannot be empty.".to_string());
        }

        let cancel_flag = self.begin_scan_cancel_token();
        let scan_id = Uuid::new_v4().to_string();

        #[cfg(target_os = "windows")]
        {
            let arena =
                scan_windows_target(scan_id, trimmed, prefer_mft, &cancel_flag, &mut on_progress)?;
            Ok(self.store_arena(arena))
        }

        #[cfg(not(target_os = "windows"))]
        {
            let _ = prefer_mft;
            let arena = if is_windows_drive_root(trimmed) {
                on_progress(DiskScanProgressEvent {
                    phase: "reading_mft".to_string(),
                    engine: "ntfs_mft".to_string(),
                    scanned_entries: 182_400,
                    percent: 65,
                    detail: "Reading NTFS $MFT (mock)...".to_string(),
                });
                on_progress(DiskScanProgressEvent {
                    phase: "done".to_string(),
                    engine: "ntfs_mft".to_string(),
                    scanned_entries: 182_400,
                    percent: 100,
                    detail: "Scan complete".to_string(),
                });
                mock::build_mock_drive_arena(scan_id, trimmed)
            } else {
                walk_fallback::scan_directory_parallel(
                    scan_id,
                    Path::new(trimmed),
                    None,
                    None,
                    None,
                    &cancel_flag,
                    &mut on_progress,
                )?
            };
            Ok(self.store_arena(arena))
        }
    }

    pub fn get_children(
        &self,
        node_id: u32,
        sort_by: &str,
        desc: bool,
        offset: usize,
        limit: usize,
    ) -> Result<DiskChildrenPage, String> {
        let guard = self
            .arena
            .lock()
            .map_err(|_| "DiskAnalyzer state lock poisoned".to_string())?;
        let arena = guard
            .as_ref()
            .ok_or_else(|| "No active disk scan loaded.".to_string())?;
        arena.get_children_page(node_id, sort_by, desc, offset, limit)
    }

    pub fn get_treemap(&self, node_id: u32, max_rects: usize) -> Result<Vec<TreemapRect>, String> {
        let guard = self
            .arena
            .lock()
            .map_err(|_| "DiskAnalyzer state lock poisoned".to_string())?;
        let arena = guard
            .as_ref()
            .ok_or_else(|| "No active disk scan loaded.".to_string())?;
        Ok(arena.compute_squarified_treemap(node_id, max_rects))
    }

    pub fn search_files(
        &self,
        query: &str,
        min_bytes: u64,
        category: Option<&str>,
        extension: Option<&str>,
        older_than_days: Option<u32>,
        limit: usize,
    ) -> Result<Vec<DiskNodeItem>, String> {
        let guard = self
            .arena
            .lock()
            .map_err(|_| "DiskAnalyzer state lock poisoned".to_string())?;
        let arena = guard
            .as_ref()
            .ok_or_else(|| "No active disk scan loaded.".to_string())?;
        let cat_filter = category.and_then(FileCategory::parse_filter);
        let cutoff_secs = older_than_days.filter(|&d| d > 0).map(|days| {
            let now = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_secs() as i64)
                .unwrap_or(0);
            now.saturating_sub(i64::from(days) * 86_400)
        });
        Ok(arena.search_files(query, min_bytes, cat_filter, extension, cutoff_secs, limit))
    }

    pub fn export_csv(&self, folder_id: Option<u32>, max_rows: usize) -> Result<String, String> {
        let guard = self
            .arena
            .lock()
            .map_err(|_| "DiskAnalyzer state lock poisoned".to_string())?;
        let arena = guard
            .as_ref()
            .ok_or_else(|| "No active disk scan loaded.".to_string())?;
        Ok(arena.export_csv(folder_id, max_rows))
    }

    pub fn find_duplicates<F>(
        &self,
        min_bytes: u64,
        max_groups: usize,
        mut on_progress: F,
    ) -> Result<DuplicateScanResult, String>
    where
        F: FnMut(DuplicateProgressEvent) + Send,
    {
        let cancel_flag = self.begin_scan_cancel_token();
        // Clone arena snapshot out of the mutex so hashing never blocks UI folder queries!
        let arena_clone = {
            let guard = self
                .arena
                .lock()
                .map_err(|_| "DiskAnalyzer state lock poisoned".to_string())?;
            guard
                .as_ref()
                .cloned()
                .ok_or_else(|| "Run a Disk Analyzer scan first to find duplicates.".to_string())?
        };

        #[cfg(not(target_os = "windows"))]
        if is_windows_drive_root(&arena_clone.root_path) {
            on_progress(DuplicateProgressEvent {
                phase: "done".to_string(),
                hashed_files: 4,
                total_candidates: 4,
                percent: 100,
                detail: "Duplicate scan complete".to_string(),
            });
            return Ok(mock::find_mock_duplicates(&arena_clone, min_bytes));
        }

        duplicates::find_duplicates_in_arena(
            &arena_clone,
            min_bytes,
            max_groups,
            &cancel_flag,
            &mut on_progress,
        )
    }

    /// Moves selected non-protected items to the OS Recycle Bin and updates the in-memory tree
    /// immediately (no full rescan needed).
    pub fn trash_paths(&self, paths: &[String]) -> Result<DiskTrashResult, String> {
        let mut trashed_paths = Vec::new();
        let mut failed_paths = Vec::new();

        for raw in paths {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                continue;
            }
            if is_disk_path_protected(trimmed) {
                failed_paths.push(format!("{trimmed} (protected system path)"));
                continue;
            }

            #[cfg(target_os = "windows")]
            {
                let p = Path::new(trimmed);
                if !p.exists() {
                    failed_paths.push(format!("{trimmed} (not found)"));
                    continue;
                }
                match trash::delete(p) {
                    Ok(()) => trashed_paths.push(trimmed.to_string()),
                    Err(err) => failed_paths.push(format!("{trimmed} ({err})")),
                }
            }

            #[cfg(not(target_os = "windows"))]
            {
                let p = Path::new(trimmed);
                if p.exists() {
                    match trash::delete(p) {
                        Ok(()) => trashed_paths.push(trimmed.to_string()),
                        Err(err) => failed_paths.push(format!("{trimmed} ({err})")),
                    }
                } else {
                    // Mock Windows path on Linux dev host: simulate Recycle Bin move cleanly.
                    trashed_paths.push(trimmed.to_string());
                }
            }
        }

        let mut guard = self
            .arena
            .lock()
            .map_err(|_| "DiskAnalyzer state lock poisoned".to_string())?;
        let (freed_bytes, updated_summary) = if let Some(arena) = guard.as_mut() {
            let freed = arena.mark_paths_deleted(&trashed_paths);
            (freed, Some(arena.summary()))
        } else {
            (0, None)
        };

        #[cfg(not(target_os = "windows"))]
        if freed_bytes > 0 && !trashed_paths.is_empty() {
            mock::add_mock_recycle_bin_bytes(freed_bytes, trashed_paths.len());
        }

        Ok(DiskTrashResult {
            trashed_paths,
            failed_paths,
            freed_bytes,
            updated_summary,
        })
    }
}

#[cfg(target_os = "windows")]
fn scan_windows_target<F>(
    scan_id: String,
    target_path: &str,
    prefer_mft: bool,
    cancel_flag: &Arc<AtomicBool>,
    on_progress: &mut F,
) -> Result<DiskArena, String>
where
    F: FnMut(DiskScanProgressEvent),
{
    let volumes = mft_win::list_disk_volumes();
    let matched_volume = volumes.iter().find(|v| {
        v.root_path.eq_ignore_ascii_case(target_path)
            || v.drive_letter.eq_ignore_ascii_case(target_path)
    });

    if let Some(vol) = matched_volume
        && prefer_mft
        && vol.supports_mft
    {
        match mft_win::scan_ntfs_mft_with_uac(
            scan_id.clone(),
            &vol.drive_letter,
            cancel_flag,
            &mut *on_progress,
        ) {
            Ok(arena) => return Ok(arena),
            Err(err) if err == "Scan cancelled." => return Err(err),
            Err(err) => {
                let reason = if err == "UAC_CANCELLED" {
                    "Administrator permission (UAC) was declined — switched to parallel folder scan."
                        .to_string()
                } else {
                    format!("NTFS $MFT unavailable ({err}) — switched to parallel folder scan.")
                };
                return walk_fallback::scan_directory_parallel(
                    scan_id,
                    Path::new(&vol.root_path),
                    Some(reason),
                    Some(vol.total_bytes),
                    Some(vol.used_bytes),
                    cancel_flag,
                    on_progress,
                );
            }
        }
    }

    let (drive_total, drive_used) = matched_volume
        .map(|v| (Some(v.total_bytes), Some(v.used_bytes)))
        .unwrap_or((None, None));
    walk_fallback::scan_directory_parallel(
        scan_id,
        Path::new(target_path),
        None,
        drive_total,
        drive_used,
        cancel_flag,
        on_progress,
    )
}

#[cfg(not(target_os = "windows"))]
fn is_windows_drive_root(s: &str) -> bool {
    let b = s.as_bytes();
    (b.len() == 2 && b[0].is_ascii_alphabetic() && b[1] == b':')
        || (b.len() == 3
            && b[0].is_ascii_alphabetic()
            && b[1] == b':'
            && (b[2] == b'\\' || b[2] == b'/'))
}

pub fn list_disk_volumes() -> Vec<DriveVolumeInfo> {
    #[cfg(target_os = "windows")]
    {
        mft_win::list_disk_volumes()
    }
    #[cfg(not(target_os = "windows"))]
    {
        mock::list_disk_volumes_mock()
    }
}

pub fn get_recycle_bin_info() -> RecycleBinInfo {
    #[cfg(target_os = "windows")]
    {
        let (size_bytes, item_count) = crate::cleaner::query_recycle_bin_stats();
        RecycleBinInfo {
            size_bytes,
            item_count,
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        mock::get_recycle_bin_info_mock()
    }
}

pub fn empty_recycle_bin_now() -> Result<EmptyRecycleBinResult, String> {
    #[cfg(target_os = "windows")]
    {
        let (freed_bytes, removed_items) = crate::cleaner::empty_recycle_bin_direct()?;
        Ok(EmptyRecycleBinResult {
            freed_bytes,
            removed_items,
        })
    }
    #[cfg(not(target_os = "windows"))]
    {
        mock::empty_recycle_bin_mock()
    }
}
