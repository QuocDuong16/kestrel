//! Fast parallel directory scanner used as:
//! - Custom-folder analyzer (zero UAC required)
//! - Non-NTFS drive analyzer (FAT32 / exFAT / network drives)
//! - Graceful fallback when the user declines the UAC prompt for NTFS `$MFT`

use std::collections::VecDeque;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Instant, UNIX_EPOCH};

use super::arena::DiskArena;
use super::types::DiskScanProgressEvent;

struct WalkBatch {
    parent_id: u32,
    entries: Vec<WalkEntry>,
}

struct WalkEntry {
    name: String,
    path: PathBuf,
    is_dir: bool,
    allocated: u64,
    logical: u64,
    modified: i64,
}

/// Scans `root_path` using a bounded multi-threaded worker pool while skipping symlinks/junctions
/// to avoid infinite loops. Supports cooperative cancellation via `cancel_flag`.
pub fn scan_directory_parallel<F>(
    scan_id: String,
    root_path: &Path,
    fallback_reason: Option<String>,
    drive_total_bytes: Option<u64>,
    drive_used_bytes: Option<u64>,
    cancel_flag: &Arc<AtomicBool>,
    mut on_progress: F,
) -> Result<DiskArena, String>
where
    F: FnMut(DiskScanProgressEvent),
{
    let started = Instant::now();
    if !root_path.exists() {
        return Err(format!("Path does not exist: {}", root_path.display()));
    }

    let separator = if cfg!(target_os = "windows") {
        '\\'
    } else {
        '/'
    };
    let root_str = root_path.to_string_lossy().to_string();
    let mut arena = DiskArena::new(
        scan_id,
        root_str,
        "parallel_walk".to_string(),
        fallback_reason,
        drive_total_bytes,
        drive_used_bytes,
        separator,
    );

    let queue: Mutex<VecDeque<(u32, PathBuf)>> =
        Mutex::new(VecDeque::from([(arena.root_id, root_path.to_path_buf())]));
    // Tracks directories still queued, in-flight in a worker, or awaiting main-thread ingestion.
    // Reaches 0 ONLY after the main thread has pushed all discovered subdirs for every completed dir.
    let pending_dirs = AtomicU64::new(1);
    let scanned_entries = AtomicU64::new(0);

    let worker_count = std::thread::available_parallelism()
        .map(|n| n.get().clamp(2, 6))
        .unwrap_or(4);

    let mut last_emit = Instant::now();

    // Workers read directories concurrently and send child batches to the main thread which owns
    // `DiskArena` exclusively (zero arena locking and zero race on `pending_dirs`).
    let (tx, rx) = std::sync::mpsc::channel::<WalkBatch>();

    std::thread::scope(|scope| {
        for _ in 0..worker_count {
            let tx_clone = tx.clone();
            let q_ref = &queue;
            let pending_ref = &pending_dirs;
            let scanned_ref = &scanned_entries;
            let cancel_ref = cancel_flag;

            scope.spawn(move || {
                loop {
                    if cancel_ref.load(Ordering::Relaxed) {
                        return;
                    }
                    let task = {
                        let Ok(mut guard) = q_ref.lock() else {
                            return;
                        };
                        guard.pop_front()
                    };
                    let Some((parent_id, dir_path)) = task else {
                        if pending_ref.load(Ordering::Acquire) == 0 {
                            return;
                        }
                        std::thread::sleep(std::time::Duration::from_millis(1));
                        continue;
                    };

                    let mut batch_entries = Vec::new();
                    if let Ok(read_dir) = fs::read_dir(&dir_path) {
                        for entry in read_dir.flatten() {
                            if cancel_ref.load(Ordering::Relaxed) {
                                break;
                            }
                            let Ok(meta) = entry.metadata() else {
                                continue;
                            };
                            // Skip symlinks and Windows junctions/reparse points cleanly.
                            if meta.file_type().is_symlink() || is_reparse_point(&meta) {
                                continue;
                            }
                            let name = entry.file_name().to_string_lossy().to_string();
                            let is_dir = meta.is_dir();
                            let logical = if is_dir { 0 } else { meta.len() };
                            // Estimate cluster-aligned allocated size (4 KB NTFS default cluster).
                            let allocated = if is_dir || logical == 0 {
                                0
                            } else {
                                logical.div_ceil(4096).saturating_mul(4096)
                            };
                            let modified = meta
                                .modified()
                                .ok()
                                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                                .map(|d| d.as_secs() as i64)
                                .unwrap_or(0);
                            batch_entries.push(WalkEntry {
                                name,
                                path: entry.path(),
                                is_dir,
                                allocated,
                                logical,
                                modified,
                            });
                            scanned_ref.fetch_add(1, Ordering::Relaxed);
                        }
                    }

                    let _ = tx_clone.send(WalkBatch {
                        parent_id,
                        entries: batch_entries,
                    });
                }
            });
        }
        drop(tx);

        while let Ok(batch) = rx.recv() {
            if cancel_flag.load(Ordering::Relaxed) {
                pending_dirs.store(0, Ordering::Release);
                break;
            }
            let mut subdirs = Vec::new();
            for item in batch.entries {
                let nid = arena.push_node(
                    batch.parent_id,
                    &item.name,
                    item.is_dir,
                    item.allocated,
                    item.logical,
                    item.modified,
                    false,
                );
                if item.is_dir {
                    subdirs.push((nid, item.path));
                }
            }
            if !subdirs.is_empty() {
                let added = subdirs.len() as u64;
                if let Ok(mut guard) = queue.lock() {
                    for sd in subdirs {
                        guard.push_back(sd);
                    }
                    pending_dirs.fetch_add(added, Ordering::AcqRel);
                }
            }
            pending_dirs.fetch_sub(1, Ordering::AcqRel);

            if last_emit.elapsed().as_millis() >= 140 {
                let count = scanned_entries.load(Ordering::Relaxed);
                on_progress(DiskScanProgressEvent {
                    phase: "scanning".to_string(),
                    engine: "parallel_walk".to_string(),
                    scanned_entries: count,
                    percent: 50,
                    detail: format!("Scanned {count} items..."),
                });
                last_emit = Instant::now();
            }
        }
    });

    if cancel_flag.load(Ordering::Relaxed) {
        return Err("Scan cancelled.".to_string());
    }

    on_progress(DiskScanProgressEvent {
        phase: "building".to_string(),
        engine: "parallel_walk".to_string(),
        scanned_entries: scanned_entries.load(Ordering::Relaxed),
        percent: 92,
        detail: "Building folder tree & Treemap...".to_string(),
    });

    arena.elapsed_ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(0);
    arena.finalize();

    on_progress(DiskScanProgressEvent {
        phase: "done".to_string(),
        engine: "parallel_walk".to_string(),
        scanned_entries: arena.nodes.len() as u64,
        percent: 100,
        detail: "Scan complete".to_string(),
    });

    Ok(arena)
}

#[cfg(target_os = "windows")]
fn is_reparse_point(meta: &fs::Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x0400;
    (meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT) != 0
}

#[cfg(not(target_os = "windows"))]
fn is_reparse_point(_meta: &fs::Metadata) -> bool {
    false
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use std::fs;
    use std::sync::Arc;
    use std::sync::atomic::AtomicBool;

    use uuid::Uuid;

    use super::scan_directory_parallel;

    #[test]
    fn scans_temp_directory_tree_in_parallel() {
        let dir = std::env::temp_dir().join(format!("kestrel-walk-{}", Uuid::new_v4()));
        fs::create_dir_all(dir.join("videos")).expect("mkdir");
        fs::create_dir_all(dir.join("docs")).expect("mkdir");
        fs::write(dir.join("videos").join("movie.mp4"), vec![1u8; 16_384]).expect("write mp4");
        fs::write(dir.join("docs").join("notes.pdf"), vec![2u8; 4_096]).expect("write pdf");

        let cancel = Arc::new(AtomicBool::new(false));
        let mut events = Vec::new();
        let arena =
            scan_directory_parallel("walk-test".into(), &dir, None, None, None, &cancel, |evt| {
                events.push(evt)
            })
            .expect("scan ok");

        let summary = arena.summary();
        assert_eq!(summary.engine, "parallel_walk");
        assert_eq!(summary.total_files, 2);
        assert_eq!(summary.total_folders, 2);
        assert_eq!(summary.total_logical_bytes, 20_480);
        assert!(!events.is_empty());

        let _ = fs::remove_dir_all(&dir);
    }
}
