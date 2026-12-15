use std::collections::HashMap;

use crate::download::types::DownloadConnectionInfo;

use super::state::{
    ByteRange, CHUNK_MAP_BUCKETS, build_chunk_map, compute_missing_ranges, merge_ranges,
    total_completed_bytes,
};

/// Default minimum segment size (1 MiB) before splitting or work-stealing.
pub const DEFAULT_MIN_SPLIT_BYTES: u64 = 1024 * 1024;
const PAGE_ALIGN_BYTES: u64 = 4096;

#[derive(Debug, Clone)]
pub struct ActiveSegment {
    pub worker_id: u32,
    pub start: u64,
    pub cursor: u64,
    pub end: u64,
    pub uri: String,
    pub host: String,
    pub speed_bytes_per_sec: u64,
    pub status: String,
}

/// Lock-protected coordinator managing pending ranges, active worker segments, completed byte
/// intervals, and IDM-style dynamic work-stealing. Lock is only ever held for synchronous
/// nanosecond-scale updates — never across `.await`.
pub struct SegmentCoordinator {
    total_bytes: u64,
    min_split_bytes: u64,
    pending: Vec<ByteRange>,
    active: HashMap<u32, ActiveSegment>,
    completed: Vec<ByteRange>,
    steal_count: u32,
}

impl SegmentCoordinator {
    pub fn new(
        total_bytes: u64,
        already_completed: Vec<ByteRange>,
        target_workers: u32,
        min_split_bytes: u64,
    ) -> Self {
        let min_split = min_split_bytes.max(PAGE_ALIGN_BYTES);
        let completed = merge_ranges(already_completed);
        let missing = compute_missing_ranges(total_bytes, &completed);
        let pending = split_initial_ranges(missing, target_workers.max(1) as usize, min_split);
        Self {
            total_bytes,
            min_split_bytes: min_split,
            pending,
            active: HashMap::new(),
            completed,
            steal_count: 0,
        }
    }

    pub fn total_bytes(&self) -> u64 {
        self.total_bytes
    }

    pub fn completed_bytes(&self) -> u64 {
        total_completed_bytes(&self.completed)
    }

    pub fn completed_ranges(&self) -> Vec<ByteRange> {
        self.completed.clone()
    }

    pub fn is_complete(&self) -> bool {
        self.total_bytes > 0
            && self.completed_bytes() >= self.total_bytes
            && self.pending.is_empty()
            && self.active.is_empty()
    }

    pub fn active_count(&self) -> u32 {
        self.active.len() as u32
    }

    pub fn total_speed_bytes_per_sec(&self) -> u64 {
        self.active
            .values()
            .fold(0u64, |acc, s| acc.saturating_add(s.speed_bytes_per_sec))
    }

    #[cfg(test)]
    pub fn steal_count(&self) -> u32 {
        self.steal_count
    }

    /// Assigns the next pending range or dynamically steals the second half of the largest
    /// remaining active segment (`>= 2 * min_split_bytes` remaining).
    pub fn checkout_or_steal(
        &mut self,
        worker_id: u32,
        uri: &str,
        host: &str,
    ) -> Option<ByteRange> {
        if let Some(range) = self.pending.pop() {
            self.active.insert(
                worker_id,
                ActiveSegment {
                    worker_id,
                    start: range.start,
                    cursor: range.start,
                    end: range.end,
                    uri: uri.to_string(),
                    host: host.to_string(),
                    speed_bytes_per_sec: 0,
                    status: "connecting".to_string(),
                },
            );
            return Some(range);
        }

        // Dynamic work-stealing: find the active worker with the largest remaining tail.
        let victim_id = self
            .active
            .values()
            .filter_map(|seg| {
                let remaining = seg.end.saturating_sub(seg.cursor);
                if remaining >= self.min_split_bytes.saturating_mul(2) {
                    Some((seg.worker_id, remaining))
                } else {
                    None
                }
            })
            .max_by_key(|&(_, remaining)| remaining)
            .map(|(id, _)| id)?;

        let victim = self.active.get_mut(&victim_id)?;
        let remaining = victim.end.saturating_sub(victim.cursor);
        let raw_mid = victim.cursor.saturating_add(remaining / 2);
        let aligned_mid = (raw_mid / PAGE_ALIGN_BYTES) * PAGE_ALIGN_BYTES;
        let mid = if aligned_mid > victim.cursor && aligned_mid < victim.end {
            aligned_mid
        } else {
            raw_mid
        };
        if mid <= victim.cursor || mid >= victim.end {
            return None;
        }

        let stolen = ByteRange {
            start: mid,
            end: victim.end,
        };
        victim.end = mid;
        self.steal_count = self.steal_count.saturating_add(1);

        self.active.insert(
            worker_id,
            ActiveSegment {
                worker_id,
                start: stolen.start,
                cursor: stolen.start,
                end: stolen.end,
                uri: uri.to_string(),
                host: host.to_string(),
                speed_bytes_per_sec: 0,
                status: "connecting".to_string(),
            },
        );
        Some(stolen)
    }

    /// Returns the worker's current upper bound `end` (which may have been shrunk by work-stealing).
    pub fn current_end(&self, worker_id: u32) -> Option<u64> {
        self.active.get(&worker_id).map(|s| s.end)
    }

    pub fn set_worker_status(&mut self, worker_id: u32, status: &str) {
        if let Some(seg) = self.active.get_mut(&worker_id) {
            seg.status = status.to_string();
            if status != "receiving" {
                seg.speed_bytes_per_sec = 0;
            }
        }
    }

    /// Commits bytes already flushed to disk for `worker_id`, advancing its cursor and updating
    /// canonical completed byte intervals. Returns the worker's current `end` boundary.
    pub fn commit_written(
        &mut self,
        worker_id: u32,
        new_cursor: u64,
        speed_bytes_per_sec: u64,
    ) -> Option<u64> {
        let seg = self.active.get_mut(&worker_id)?;
        let clamped = new_cursor.min(seg.end);
        if clamped > seg.cursor {
            self.completed.push(ByteRange {
                start: seg.cursor,
                end: clamped,
            });
            self.completed = merge_ranges(std::mem::take(&mut self.completed));
            seg.cursor = clamped;
        }
        seg.speed_bytes_per_sec = speed_bytes_per_sec;
        seg.status = "receiving".to_string();
        Some(seg.end)
    }

    /// Completes or releases `worker_id`'s current segment. Any undownloaded tail `[cursor, end)`
    /// is returned to `pending` so another worker (or future Resume) completes it cleanly.
    pub fn release_segment(&mut self, worker_id: u32) {
        if let Some(seg) = self.active.remove(&worker_id) {
            if seg.cursor > seg.start {
                self.completed.push(ByteRange {
                    start: seg.start,
                    end: seg.cursor,
                });
                self.completed = merge_ranges(std::mem::take(&mut self.completed));
            }
            if seg.cursor < seg.end {
                self.pending.push(ByteRange {
                    start: seg.cursor,
                    end: seg.end,
                });
            }
        }
    }

    pub fn snapshot_chunk_map(&self) -> (Vec<u8>, u32, u32) {
        let active_ranges: Vec<ByteRange> = self
            .active
            .values()
            .filter_map(|s| ByteRange::new(s.cursor, s.end))
            .collect();
        build_chunk_map(
            self.total_bytes,
            &self.completed,
            &active_ranges,
            CHUNK_MAP_BUCKETS,
        )
    }

    pub fn snapshot_servers(&self) -> Vec<DownloadConnectionInfo> {
        let mut list: Vec<DownloadConnectionInfo> = self
            .active
            .values()
            .map(|seg| DownloadConnectionInfo {
                index: seg.worker_id + 1,
                uri: seg.uri.clone(),
                host: seg.host.clone(),
                speed_bytes_per_sec: seg.speed_bytes_per_sec,
                status: seg.status.clone(),
            })
            .collect();
        list.sort_by_key(|c| c.index);
        list
    }
}

/// Splits missing intervals into up to `target_workers` balanced chunks (LIFO stack order so the
/// earliest byte ranges pop first for sequential NTFS locality).
fn split_initial_ranges(
    missing: Vec<ByteRange>,
    target_workers: usize,
    min_split_bytes: u64,
) -> Vec<ByteRange> {
    let total_missing: u64 = missing
        .iter()
        .fold(0u64, |acc, r| acc.saturating_add(r.len()));
    if total_missing == 0 {
        return Vec::new();
    }
    let desired_chunk = (total_missing / (target_workers.max(1) as u64)).max(min_split_bytes);
    let mut chunks = Vec::new();

    for range in missing {
        let mut pos = range.start;
        while pos < range.end {
            let remaining = range.end - pos;
            if remaining <= desired_chunk.saturating_add(min_split_bytes / 2) {
                chunks.push(ByteRange {
                    start: pos,
                    end: range.end,
                });
                break;
            }
            let raw_end = pos + desired_chunk;
            let aligned_end = ((raw_end / PAGE_ALIGN_BYTES) * PAGE_ALIGN_BYTES).max(pos + 1);
            let next_end = aligned_end.min(range.end);
            chunks.push(ByteRange {
                start: pos,
                end: next_end,
            });
            pos = next_end;
        }
    }

    // Reverse so `.pop()` checks out ranges from lowest offset to highest offset.
    chunks.reverse();
    chunks
}
