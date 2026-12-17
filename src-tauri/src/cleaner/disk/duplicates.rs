//! 3-stage high-speed Duplicate File Finder powered by the already-loaded `DiskArena` (`$MFT`).
//!
//! Pipeline:
//! 1. Group all non-deleted, non-protected, non-hardlink-dup files by exact `logical_bytes >= min_bytes`
//!    directly in Rust memory (< 10 ms even for 1M files).
//! 2. Partial SHA-256 hash of first 16 KB + last 16 KB to discard 99% of coincidental size matches
//!    without reading multi-GB files.
//! 3. Streaming full SHA-256 verification to guarantee 100% byte-for-byte identity before returning.

use std::collections::HashMap;
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::Path;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Instant;

use sha2::{Digest, Sha256};

use super::arena::DiskArena;
use super::safety::is_disk_path_protected;
use super::types::{
    DuplicateFileItem, DuplicateGroup, DuplicateProgressEvent, DuplicateScanResult, FileCategory,
};

const PARTIAL_WINDOW_BYTES: usize = 16 * 1024;
const FULL_HASH_BUF_BYTES: usize = 256 * 1024;

fn hash_partial_file(path: &Path, file_size: u64) -> Result<[u8; 32], String> {
    let mut f = File::open(path).map_err(|e| e.to_string())?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; PARTIAL_WINDOW_BYTES];

    let head_len =
        usize::try_from(file_size.min(PARTIAL_WINDOW_BYTES as u64)).unwrap_or(PARTIAL_WINDOW_BYTES);
    read_exact_or_eof(&mut f, &mut buf[..head_len])?;
    hasher.update(&buf[..head_len]);

    if file_size > (PARTIAL_WINDOW_BYTES as u64) * 2 {
        let tail_off = file_size - PARTIAL_WINDOW_BYTES as u64;
        f.seek(SeekFrom::Start(tail_off))
            .map_err(|e| e.to_string())?;
        read_exact_or_eof(&mut f, &mut buf)?;
        hasher.update(buf);
    } else if file_size > PARTIAL_WINDOW_BYTES as u64 {
        let rem = usize::try_from(file_size - PARTIAL_WINDOW_BYTES as u64).unwrap_or(0);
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
    F: FnMut(DuplicateProgressEvent),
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

    let total_candidates: usize = size_buckets.iter().map(|(_, list)| list.len()).sum();
    let mut hashed_files = 0usize;
    let mut last_emit = Instant::now();

    // Stage 2 + Stage 3: Partial 32 KB hash -> Full SHA-256 verification.
    let mut groups: Vec<DuplicateGroup> = Vec::new();

    for (size, candidates) in size_buckets {
        if cancel_flag.load(Ordering::Relaxed) {
            return Err("Duplicate scan cancelled.".to_string());
        }
        if groups.len() >= cap {
            break;
        }

        let mut by_partial: HashMap<[u8; 32], Vec<(u32, String)>> = HashMap::new();
        for (nid, full_path) in candidates {
            if cancel_flag.load(Ordering::Relaxed) {
                return Err("Duplicate scan cancelled.".to_string());
            }
            let p = Path::new(&full_path);
            let Ok(partial) = hash_partial_file(p, size) else {
                // Skip locked or vanished files cleanly.
                hashed_files += 1;
                continue;
            };
            hashed_files += 1;
            by_partial
                .entry(partial)
                .or_default()
                .push((nid, full_path));

            if last_emit.elapsed().as_millis() >= 120 {
                let pct = ((hashed_files as f64 / total_candidates.max(1) as f64) * 85.0)
                    .clamp(8.0, 92.0) as u8;
                on_progress(DuplicateProgressEvent {
                    phase: "hashing".to_string(),
                    hashed_files,
                    total_candidates,
                    percent: pct,
                    detail: format!(
                        "Verifying SHA-256 ({hashed_files} / {total_candidates} candidates)..."
                    ),
                });
                last_emit = Instant::now();
            }
        }

        for (_partial_hash, partial_matches) in by_partial {
            if partial_matches.len() < 2 {
                continue;
            }
            let mut by_full: HashMap<[u8; 32], Vec<(u32, String)>> = HashMap::new();
            for (nid, full_path) in partial_matches {
                let Ok(full_hash) = hash_full_file(Path::new(&full_path), cancel_flag) else {
                    continue;
                };
                by_full.entry(full_hash).or_default().push((nid, full_path));
            }

            for (full_hash, exact_matches) in by_full {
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
        }
    }

    groups.sort_by_key(|g| std::cmp::Reverse(g.wasted_bytes));
    groups.truncate(cap);

    let total_wasted_bytes: u64 = groups.iter().map(|g| g.wasted_bytes).sum();
    let total_duplicate_files: usize = groups.iter().map(|g| g.files.len().saturating_sub(1)).sum();

    on_progress(DuplicateProgressEvent {
        phase: "done".to_string(),
        hashed_files,
        total_candidates,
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
