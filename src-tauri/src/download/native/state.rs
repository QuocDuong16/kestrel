use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

pub const CHUNK_MAP_BUCKETS: usize = 32;
pub const STATE_FILE_VERSION: u32 = 1;

/// Half-open byte interval `[start, end)`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct ByteRange {
    pub start: u64,
    pub end: u64,
}

impl ByteRange {
    pub fn new(start: u64, end: u64) -> Option<Self> {
        (end > start).then_some(Self { start, end })
    }

    pub fn len(self) -> u64 {
        self.end.saturating_sub(self.start)
    }
}

/// Durable resume metadata stored beside `<filename>.kestrel.part` as `<filename>.kestrel.state`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeDownloadState {
    pub version: u32,
    pub id: String,
    pub url: String,
    pub filename: String,
    pub total_bytes: Option<u64>,
    pub supports_ranges: bool,
    pub etag: Option<String>,
    pub last_modified: Option<String>,
    pub completed_ranges: Vec<ByteRange>,
    pub created_at_ms: u64,
}

/// Returns `<save_dir>/<filename>.kestrel.part`.
pub fn part_path_for(final_path: &Path) -> PathBuf {
    let mut os = final_path.as_os_str().to_os_string();
    os.push(".kestrel.part");
    PathBuf::from(os)
}

/// Returns `<save_dir>/<filename>.kestrel.state`.
pub fn state_path_for(final_path: &Path) -> PathBuf {
    let mut os = final_path.as_os_str().to_os_string();
    os.push(".kestrel.state");
    PathBuf::from(os)
}

/// Atomically writes `state` to disk (`.tmp` then rename) so a power loss or crash never leaves
/// a half-written JSON file.
pub fn save_state_atomic(state_path: &Path, state: &NativeDownloadState) -> Result<(), String> {
    if let Some(parent) = state_path.parent() {
        fs::create_dir_all(parent)
            .map_err(|err| format!("Failed to create state directory: {err}"))?;
    }
    let json = serde_json::to_string_pretty(state)
        .map_err(|err| format!("Failed to serialize download state: {err}"))?;

    let mut tmp_os = state_path.as_os_str().to_os_string();
    tmp_os.push(".tmp");
    let tmp_path = PathBuf::from(tmp_os);

    fs::write(&tmp_path, json).map_err(|err| format!("Failed to write temp state file: {err}"))?;
    // On Windows `fs::rename` can fail if destination already exists; remove best-effort first.
    #[cfg(target_os = "windows")]
    if state_path.exists() {
        let _ = fs::remove_file(state_path);
    }
    fs::rename(&tmp_path, state_path)
        .map_err(|err| format!("Failed to commit download state file: {err}"))?;
    Ok(())
}

pub fn load_state(state_path: &Path) -> Option<NativeDownloadState> {
    let raw = fs::read_to_string(state_path).ok()?;
    let mut state: NativeDownloadState = serde_json::from_str(&raw).ok()?;
    if state.version != STATE_FILE_VERSION {
        return None;
    }
    state.completed_ranges = merge_ranges(state.completed_ranges);
    Some(state)
}

/// Picks a non-colliding destination path inside `save_dir` when starting a fresh download
/// (`file.zip` -> `file (1).zip` -> `file (2).zip`), avoiding overwriting completed files or
/// active `.kestrel.part` files belonging to another transfer.
pub fn allocate_non_colliding_path(save_dir: &Path, filename: &str) -> PathBuf {
    let base = save_dir.join(filename);
    if !base.exists() && !part_path_for(&base).exists() {
        return base;
    }

    let path = Path::new(filename);
    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .filter(|s| !s.is_empty())
        .unwrap_or(filename);
    let ext = path.extension().and_then(|e| e.to_str());

    for n in 1..=999u32 {
        let candidate_name = match ext {
            Some(e) if !e.is_empty() => format!("{stem} ({n}).{e}"),
            _ => format!("{stem} ({n})"),
        };
        let candidate = save_dir.join(candidate_name);
        if !candidate.exists() && !part_path_for(&candidate).exists() {
            return candidate;
        }
    }

    base
}

/// Sorts and merges overlapping or adjacent byte intervals into canonical disjoint ranges.
pub fn merge_ranges(mut ranges: Vec<ByteRange>) -> Vec<ByteRange> {
    ranges.retain(|r| r.end > r.start);
    if ranges.len() <= 1 {
        return ranges;
    }
    ranges.sort_by_key(|r| (r.start, r.end));
    let mut merged: Vec<ByteRange> = Vec::with_capacity(ranges.len());
    for range in ranges {
        if let Some(last) = merged.last_mut()
            && range.start <= last.end
        {
            last.end = last.end.max(range.end);
            continue;
        }
        merged.push(range);
    }
    merged
}

/// Returns the total number of unique completed bytes across `ranges`.
pub fn total_completed_bytes(ranges: &[ByteRange]) -> u64 {
    let merged = merge_ranges(ranges.to_vec());
    merged
        .into_iter()
        .fold(0u64, |acc, r| acc.saturating_add(r.len()))
}

/// Computes the exact missing byte ranges in `[0, total_bytes)` not yet covered by `completed`.
pub fn compute_missing_ranges(total_bytes: u64, completed: &[ByteRange]) -> Vec<ByteRange> {
    if total_bytes == 0 {
        return Vec::new();
    }
    let merged = merge_ranges(completed.to_vec());
    let mut missing = Vec::new();
    let mut cursor = 0u64;

    for range in merged {
        let clamped_start = range.start.min(total_bytes);
        let clamped_end = range.end.min(total_bytes);
        if clamped_start > cursor {
            missing.push(ByteRange {
                start: cursor,
                end: clamped_start,
            });
        }
        cursor = cursor.max(clamped_end);
        if cursor >= total_bytes {
            break;
        }
    }

    if cursor < total_bytes {
        missing.push(ByteRange {
            start: cursor,
            end: total_bytes,
        });
    }
    missing
}

/// Projects completed intervals and active worker ranges into a visual percentage map
/// (`0..=100` fill percentage per bucket, matching `ChunkProgressBar.tsx`).
/// Returns `(chunk_map, total_buckets, completed_buckets)`.
pub fn build_chunk_map(
    total_bytes: u64,
    completed: &[ByteRange],
    active_ranges: &[ByteRange],
    buckets: usize,
) -> (Vec<u8>, u32, u32) {
    if total_bytes == 0 || buckets == 0 {
        return (Vec::new(), 0, 0);
    }
    let merged = merge_ranges(completed.to_vec());
    let mut map = Vec::with_capacity(buckets);
    let mut completed_buckets = 0u32;

    for idx in 0..buckets {
        let b_start = ((idx as u128) * u128::from(total_bytes) / (buckets as u128)) as u64;
        let b_end = (((idx + 1) as u128) * u128::from(total_bytes) / (buckets as u128)) as u64;
        let b_len = b_end.saturating_sub(b_start);
        if b_len == 0 {
            map.push(100);
            completed_buckets += 1;
            continue;
        }

        let mut covered = 0u64;
        for r in &merged {
            if r.end <= b_start {
                continue;
            }
            if r.start >= b_end {
                break;
            }
            let overlap_start = r.start.max(b_start);
            let overlap_end = r.end.min(b_end);
            covered = covered.saturating_add(overlap_end.saturating_sub(overlap_start));
        }

        if covered >= b_len {
            map.push(100);
            completed_buckets += 1;
        } else if covered > 0 {
            let pct = ((u128::from(covered) * 100) / u128::from(b_len)) as u8;
            map.push(pct.clamp(1, 99));
        } else if active_ranges
            .iter()
            .any(|a| a.end > b_start && a.start < b_end)
        {
            // Subtle pulsing in-flight indicator while the first bytes of this bucket stream in.
            map.push(5);
        } else {
            map.push(0);
        }
    }

    (map, buckets as u32, completed_buckets)
}
