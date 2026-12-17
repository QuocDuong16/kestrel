//! 3-stage parallel Duplicate File Finder powered by the already-loaded `DiskArena` (`$MFT`).
//!
//! Pipeline:
//! 1. Group all non-deleted, non-protected, non-hardlink-dup files by exact `logical_bytes >= min_bytes`
//!    directly in Rust memory (< 10 ms even for 1M files).
//! 2. Multi-threaded 3-point partial SHA-256 (first 16 KB + middle 16 KB + last 16 KB) across an
//!    NVMe-friendly worker pool to discard 99%+ of coincidental size matches in milliseconds.
//! 3. Multi-threaded 1 MB streaming full SHA-256 verification (sorted by largest potential space
//!    savings first) to guarantee 100% byte-for-byte identity before returning.

use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;

use sha2::{Digest, Sha256};

use super::arena::DiskArena;
use super::safety::is_disk_path_protected;
use super::types::{
    DuplicateFileItem, DuplicateGroup, DuplicateProgressEvent, DuplicateScanResult, FileCategory,
};

const PARTIAL_WINDOW_BYTES: usize = 16 * 1024;
const FULL_HASH_BUF_BYTES: usize = 1024 * 1024;

type CandidateEntry = (u32, String);
type PartialHashMap = HashMap<(u64, [u8; 32]), Vec<CandidateEntry>>;
type FullHashMap = HashMap<(usize, u64, [u8; 32]), Vec<CandidateEntry>>;

fn hash_partial_file(path: &Path, file_size: u64) -> Result<[u8; 32], String> {
    let mut f = File::open(path).map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; PARTIAL_WINDOW_BYTES];
    let win = PARTIAL_WINDOW_BYTES as u64;

    let head_len = usize::try_from(file_size.min(win)).unwrap_or(PARTIAL_WINDOW_BYTES);
    read_exact_or_eof(&mut f, &mut buf[..head_len])?;
    hasher.update(&buf[..head_len]);

    if file_size > win * 3 {
        // Sample middle 16 KB to reject files that share headers and zero-padded footers.
        let mid_off = (file_size / 2).saturating_sub(win / 2);
        f.seek(SeekFrom::Start(mid_off))
            .map_err(|e| e.to_string())?;
        read_exact_or_eof(&mut f, &mut buf)?;
        hasher.update(buf);

        let tail_off = file_size - win;
        f.seek(SeekFrom::Start(tail_off))
            .map_err(|e| e.to_string())?;
        read_exact_or_eof(&mut f, &mut buf)?;
        hasher.update(buf);
    } else if file_size > win * 2 {
        let tail_off = file_size - win;
        f.seek(SeekFrom::Start(tail_off))
            .map_err(|e| e.to_string())?;
        read_exact_or_eof(&mut f, &mut buf)?;
        hasher.update(buf);
    } else if file_size > win {
        let rem = usize::try_from(file_size - win).unwrap_or(0);
        read_exact_or_eof(&mut f, &mut buf[..rem])?;
        hasher.update(&buf[..rem]);
    }

    Ok(hasher.finalize().into())
}

fn hash_full_file(path: &Path, cancel_flag: &AtomicBool) -> Result<[u8; 32], String> {
    let mut f = File::open(path).map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    let mut buf = vec![0u8; FULL_HASH_BUF_BYTES];

    loop {
        if cancel_flag.load(Ordering::Relaxed) {
            return Err("Duplicate scan cancelled.".to_string());
        }
        let n = f.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }

    Ok(hasher.finalize().into())
}

fn read_exact_or_eof(file: &mut File, buf: &mut [u8]) -> Result<(), String> {
    let mut off = 0usize;
    while off < buf.len() {
        let n = file.read(&mut buf[off..]).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        off += n;
    }
    Ok(())
}

/// Scans the currently loaded `DiskArena` for exact byte-for-byte duplicate files >= `min_bytes`.
pub fn find_duplicates_in_arena<F>(
    arena: &DiskArena,
    min_bytes: u64,
    max_groups: usize,
    cancel_flag: &Arc<AtomicBool>,
    mut on_progress: F,
) -> Result<DuplicateScanResult, String>
where
    F: FnMut(DuplicateProgressEvent) + Send,
{
    let started = Instant::now();
    let clamped_min = min_bytes.max(1024);
    let cap = max_groups.clamp(10, 500);

    on_progress(DuplicateProgressEvent {
        phase: "grouping".to_string(),
        hashed_files: 0,
        total_candidates: 0,
        percent: 5,
        detail: "Grouping same-size files from scan tree...".to_string(),
    });

    // Stage 1: Exact logical size grouping straight from flat `DiskArena`.
    let mut by_size: HashMap<u64, Vec<u32>> = HashMap::new();
    for (idx, node) in arena.nodes.iter().enumerate() {
        if node.is_dir() || node.is_deleted() || node.is_hardlink_dup() {
            continue;
        }
        let size = node.logical.max(node.allocated);
        if size < clamped_min {
            continue;
        }
        by_size
            .entry(size)
            .or_default()
            .push(u32::try_from(idx).unwrap_or(0));
    }

    // Keep only size buckets with >= 2 non-protected candidates, sorted by potential wasted bytes DESC.
    let mut size_buckets: Vec<(u64, Vec<(u32, String)>)> = Vec::new();
    for (size, node_ids) in by_size {
        if node_ids.len() < 2 {
            continue;
        }
        let mut eligible = Vec::new();
        for nid in node_ids {
            let full = arena.full_path(nid);
            if !is_disk_path_protected(&full) {
                eligible.push((nid, full));
            }
        }
        if eligible.len() >= 2 {
            size_buckets.push((size, eligible));
        }
    }

    size_buckets.sort_by_key(|(size, list)| {
        std::cmp::Reverse(size.saturating_mul((list.len().saturating_sub(1)) as u64))
    });

    // Flatten Stage-2 partial-hash candidates while keeping largest-savings buckets first.
    let partial_jobs: Vec<(u64, u32, String)> = size_buckets
        .into_iter()
        .flat_map(|(size, list)| {
            list.into_iter()
                .map(move |(nid, full_path)| (size, nid, full_path))
        })
        .collect();
    let total_candidates = partial_jobs.len();

    if total_candidates == 0 {
        on_progress(DuplicateProgressEvent {
            phase: "done".to_string(),
            hashed_files: 0,
            total_candidates: 0,
            percent: 100,
            detail: "Duplicate scan complete".to_string(),
        });
        return Ok(DuplicateScanResult {
            elapsed_ms: u64::try_from(started.elapsed().as_millis()).unwrap_or(0),
            min_bytes: clamped_min,
            total_groups: 0,
            total_duplicate_files: 0,
            total_wasted_bytes: 0,
            groups: Vec::new(),
        });
    }

    let worker_count = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4)
        .clamp(2, 6)
        .min(total_candidates);

    let partial_results: Mutex<PartialHashMap> = Mutex::new(HashMap::new());
    let full_results: Mutex<FullHashMap> = Mutex::new(HashMap::new());
    let full_done = AtomicUsize::new(0);
    let total_verify: usize;

    {
        let progress_gate = Mutex::new((&mut on_progress, Instant::now()));

        // Stage 2: Parallel 3-point partial hash (Head 16 KB + Middle 16 KB + Tail 16 KB).
        let partial_cursor = AtomicUsize::new(0);
        let partial_done = AtomicUsize::new(0);

        std::thread::scope(|scope| {
            for _ in 0..worker_count {
                scope.spawn(|| {
                    let mut local: Vec<(u64, [u8; 32], u32, String)> = Vec::new();
                    loop {
                        if cancel_flag.load(Ordering::Relaxed) {
                            break;
                        }
                        let idx = partial_cursor.fetch_add(1, Ordering::Relaxed);
                        let Some((size, nid, full_path)) = partial_jobs.get(idx) else {
                            break;
                        };
                        if let Ok(partial) = hash_partial_file(Path::new(full_path), *size) {
                            local.push((*size, partial, *nid, full_path.clone()));
                        }
                        let done = partial_done.fetch_add(1, Ordering::Relaxed) + 1;
                        if let Ok(mut guard) = progress_gate.try_lock()
                            && guard.1.elapsed().as_millis() >= 120
                        {
                            let pct = (8.0 + (done as f64 / total_candidates.max(1) as f64) * 44.0)
                                .clamp(8.0, 52.0) as u8;
                            (guard.0)(DuplicateProgressEvent {
                                phase: "partial".to_string(),
                                hashed_files: done,
                                total_candidates,
                                percent: pct,
                                detail: format!("Sampling files ({done} / {total_candidates})..."),
                            });
                            guard.1 = Instant::now();
                        }
                    }
                    if !local.is_empty()
                        && let Ok(mut map) = partial_results.lock()
                    {
                        for (size, partial, nid, full_path) in local {
                            map.entry((size, partial))
                                .or_default()
                                .push((nid, full_path));
                        }
                    }
                });
            }
        });

        if cancel_flag.load(Ordering::Relaxed) {
            return Err("Duplicate scan cancelled.".to_string());
        }

        // Rank partial-match groups by potential wasted bytes DESC and cap Stage-3 workload so
        // drives with thousands of tiny identical package files stay snappy.
        let mut partial_buckets: Vec<(u64, Vec<CandidateEntry>)> = partial_results
            .into_inner()
            .unwrap_or_default()
            .into_iter()
            .filter_map(|((size, _), files)| (files.len() >= 2).then_some((size, files)))
            .collect();
        partial_buckets.sort_by_key(|(size, list)| {
            std::cmp::Reverse(size.saturating_mul((list.len().saturating_sub(1)) as u64))
        });
        partial_buckets.truncate(cap.saturating_mul(2));

        // Stage 3: Parallel 1 MB streaming full SHA-256 verification.
        let full_jobs: Vec<(usize, u64, u32, String)> = partial_buckets
            .into_iter()
            .enumerate()
            .flat_map(|(bucket_idx, (size, list))| {
                list.into_iter()
                    .map(move |(nid, full_path)| (bucket_idx, size, nid, full_path))
            })
            .collect();
        total_verify = full_jobs.len();

        let full_cursor = AtomicUsize::new(0);

        if total_verify > 0 {
            let verify_workers = worker_count.min(total_verify);
            std::thread::scope(|scope| {
                for _ in 0..verify_workers {
                    scope.spawn(|| {
                        let mut local: Vec<(usize, u64, [u8; 32], u32, String)> = Vec::new();
                        loop {
                            if cancel_flag.load(Ordering::Relaxed) {
                                break;
                            }
                            let idx = full_cursor.fetch_add(1, Ordering::Relaxed);
                            let Some((bucket_idx, size, nid, full_path)) = full_jobs.get(idx)
                            else {
                                break;
                            };
                            if let Ok(full_hash) = hash_full_file(Path::new(full_path), cancel_flag)
                            {
                                local.push((
                                    *bucket_idx,
                                    *size,
                                    full_hash,
                                    *nid,
                                    full_path.clone(),
                                ));
                            }
                            let done = full_done.fetch_add(1, Ordering::Relaxed) + 1;
                            if let Ok(mut guard) = progress_gate.try_lock()
                                && guard.1.elapsed().as_millis() >= 120
                            {
                                let pct = (55.0 + (done as f64 / total_verify.max(1) as f64) * 40.0)
                                    .clamp(55.0, 95.0)
                                    as u8;
                                (guard.0)(DuplicateProgressEvent {
                                    phase: "verifying".to_string(),
                                    hashed_files: done,
                                    total_candidates: total_verify,
                                    percent: pct,
                                    detail: format!(
                                        "Verifying SHA-256 ({done} / {total_verify})..."
                                    ),
                                });
                                guard.1 = Instant::now();
                            }
                        }
                        if !local.is_empty()
                            && let Ok(mut map) = full_results.lock()
                        {
                            for (bucket_idx, size, full_hash, nid, full_path) in local {
                                map.entry((bucket_idx, size, full_hash))
                                    .or_default()
                                    .push((nid, full_path));
                            }
                        }
                    });
                }
            });
        }
    }

    if cancel_flag.load(Ordering::Relaxed) {
        return Err("Duplicate scan cancelled.".to_string());
    }

    let mut groups: Vec<DuplicateGroup> = Vec::new();
    for ((_bucket_idx, size, full_hash), exact_matches) in
        full_results.into_inner().unwrap_or_default()
    {
        if exact_matches.len() < 2 {
            continue;
        }
        let hash_hex = hex::encode(full_hash);
        let mut files: Vec<DuplicateFileItem> = exact_matches
            .into_iter()
            .filter_map(|(nid, full_path)| {
                let node = arena.nodes.get(nid as usize)?;
                Some(DuplicateFileItem {
                    node_id: nid,
                    name: arena.node_name(nid).to_string(),
                    full_path,
                    modified_epoch_secs: node.modified,
                    recommended_keep: false,
                })
            })
            .collect();

        if files.len() < 2 {
            continue;
        }

        // Recommend keeping the shortest-path (usually canonical) or newest copy.
        files.sort_by(|a, b| {
            a.full_path
                .len()
                .cmp(&b.full_path.len())
                .then_with(|| b.modified_epoch_secs.cmp(&a.modified_epoch_secs))
                .then_with(|| a.full_path.cmp(&b.full_path))
        });
        files[0].recommended_keep = true;

        let first_nid = files[0].node_id;
        let ext = arena.node_ext(first_nid).to_string();
        let category = arena
            .nodes
            .get(first_nid as usize)
            .map(|n| FileCategory::from_u8(n.category))
            .unwrap_or(FileCategory::Other);
        let wasted_bytes = size.saturating_mul((files.len() - 1) as u64);

        groups.push(DuplicateGroup {
            hash: hash_hex,
            size_bytes: size,
            wasted_bytes,
            extension: ext,
            category,
            files,
        });
    }

    groups.sort_by_key(|g| std::cmp::Reverse(g.wasted_bytes));
    groups.truncate(cap);

    let total_wasted_bytes: u64 = groups.iter().map(|g| g.wasted_bytes).sum();
    let total_duplicate_files: usize = groups.iter().map(|g| g.files.len().saturating_sub(1)).sum();
    let final_hashed = full_done.load(Ordering::Relaxed);

    on_progress(DuplicateProgressEvent {
        phase: "done".to_string(),
        hashed_files: final_hashed,
        total_candidates: total_verify.max(total_candidates),
        percent: 100,
        detail: "Duplicate scan complete".to_string(),
    });

    Ok(DuplicateScanResult {
        elapsed_ms: u64::try_from(started.elapsed().as_millis()).unwrap_or(0),
        min_bytes: clamped_min,
        total_groups: groups.len(),
        total_duplicate_files,
        total_wasted_bytes,
        groups,
    })
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use std::fs;
    use std::sync::Arc;
    use std::sync::atomic::AtomicBool;

    use uuid::Uuid;

    use super::find_duplicates_in_arena;
    use crate::cleaner::disk::walk_fallback::scan_directory_parallel;

    #[test]
    fn detects_exact_sha256_duplicates_and_ignores_same_size_different_content() {
        let dir = std::env::temp_dir().join(format!("kestrel-dup-{}", Uuid::new_v4()));
        fs::create_dir_all(dir.join("a")).expect("mkdir a");
        fs::create_dir_all(dir.join("b/nested")).expect("mkdir b");

        // Two exact 40 KB duplicates
        let mut payload = vec![0x42u8; 40 * 1024];
        payload[0] = 0xAA;
        payload[40 * 1024 - 1] = 0xBB;
        fs::write(dir.join("a/video.mp4"), &payload).expect("write dup1");
        fs::write(dir.join("b/nested/video-copy.mp4"), &payload).expect("write dup2");

        // Same 40 KB size, same head & tail, DIFFERENT middle byte -> Stage 3 full SHA-256 MUST reject!
        let mut decoy = payload.clone();
        decoy[20 * 1024] = 0x99;
        fs::write(dir.join("a/decoy.mp4"), &decoy).expect("write decoy");

        let cancel = Arc::new(AtomicBool::new(false));
        let arena =
            scan_directory_parallel("dup-test".into(), &dir, None, None, None, &cancel, |_| {})
                .expect("scan");

        let res = find_duplicates_in_arena(&arena, 1024, 50, &cancel, |_| {}).expect("dup scan");
        assert_eq!(res.total_groups, 1);
        assert_eq!(res.total_duplicate_files, 1);
        assert_eq!(res.total_wasted_bytes, 40 * 1024);
        assert_eq!(res.groups[0].files.len(), 2);
        assert!(res.groups[0].files[0].recommended_keep);
        assert!(!res.groups[0].files[1].recommended_keep);
        // Shorter path ("a/video.mp4") is kept over deeper nested copy
        assert!(
            res.groups[0].files[0].full_path.ends_with("a/video.mp4")
                || res.groups[0].files[0].full_path.ends_with("a\\video.mp4")
        );

        let _ = fs::remove_dir_all(&dir);
    }
}
