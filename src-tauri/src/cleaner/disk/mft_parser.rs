//! Pure-Rust NTFS `$MFT` binary parser & streaming tree builder (cross-platform & unit-tested).
//!
//! Handles:
//! - Update Sequence Array (USA) fixup verification & restoration
//! - Non-resident Mapping Pairs (Data Runs) decoding with signed two's-complement LCN deltas
//! - `$FILE_NAME` (`0x30`) namespace precedence (POSIX / Win32 / Win32+DOS over DOS 8.3 alias)
//! - `$DATA` (`0x80`) Resident, Non-resident, Sparse, and Compressed sizes (Allocated & Logical)
//! - Extension MFT records (`base_file_record != 0`) merged seamlessly in a single linear pass
//! - Hardlink deduplication (prevents double-counting `C:\Windows\WinSxS`)
//! - NTFS system metafiles (`$MFT`, `$LogFile`, `$Bitmap`, ...) grouped under `[NTFS Metadata]`

use std::collections::HashMap;

use super::arena::{DiskArena, NONE_NODE};

pub const MFT_ROOT_RECORD_ID: u64 = 5;
const MFT_RECORD_SIGNATURE: &[u8; 4] = b"FILE";
const MFT_FLAG_IN_USE: u16 = 0x0001;
const MFT_FLAG_DIRECTORY: u16 = 0x0002;

const ATTR_FILE_NAME: u32 = 0x30;
const ATTR_DATA: u32 = 0x80;
const ATTR_END: u32 = 0xFFFF_FFFF;

const ATTR_FLAG_COMPRESSED: u16 = 0x0001;
const ATTR_FLAG_SPARSE: u16 = 0x8000;

/// NTFS `$FILE_NAME` namespace values.
const NS_POSIX: u8 = 0;
const NS_WIN32: u8 = 1;
const NS_DOS: u8 = 2;
const NS_WIN32_AND_DOS: u8 = 3;

/// One decoded non-resident extent on disk: `(lcn, cluster_count)`.
/// Sparse runs have `lcn == None`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DataRun {
    pub lcn: Option<u64>,
    pub cluster_count: u64,
}

/// Applies the NTFS Update Sequence Array (USA) fixup to an in-memory MFT record buffer.
/// Returns `Ok(())` if the record has a valid `"FILE"` signature and consistent USA sector tails.
pub fn apply_usa_fixup(record: &mut [u8], bytes_per_sector: usize) -> Result<(), &'static str> {
    if record.len() < 48 || bytes_per_sector < 512 || !bytes_per_sector.is_power_of_two() {
        return Err("invalid record or sector size");
    }
    if &record[0..4] != MFT_RECORD_SIGNATURE {
        return Err("not a FILE record");
    }

    let usa_offset = usize::from(u16::from_le_bytes([record[4], record[5]]));
    let usa_count = usize::from(u16::from_le_bytes([record[6], record[7]]));
    if usa_count < 2 || usa_offset + usa_count * 2 > record.len() {
        return Err("invalid USA bounds");
    }

    let usn = [record[usa_offset], record[usa_offset + 1]];
    let expected_sectors = record.len() / bytes_per_sector;
    let fixup_entries = (usa_count - 1).min(expected_sectors);

    for i in 0..fixup_entries {
        let sector_tail = (i + 1) * bytes_per_sector - 2;
        if sector_tail + 2 > record.len() {
            break;
        }
        // Verify USN matches what NTFS stamped at the end of the sector.
        if record[sector_tail] != usn[0] || record[sector_tail + 1] != usn[1] {
            return Err("USA fixup mismatch");
        }
        let orig_off = usa_offset + (i + 1) * 2;
        record[sector_tail] = record[orig_off];
        record[sector_tail + 1] = record[orig_off + 1];
    }

    Ok(())
}

/// Decodes NTFS Mapping Pairs (Data Runs) into `(Option<lcn>, cluster_count)` extents.
pub fn decode_data_runs(bytes: &[u8]) -> Vec<DataRun> {
    let mut runs = Vec::new();
    let mut pos = 0usize;
    let mut current_lcn: i64 = 0;

    while pos < bytes.len() {
        let header = bytes[pos];
        if header == 0 {
            break;
        }
        pos += 1;

        let len_size = usize::from(header & 0x0F);
        let off_size = usize::from((header >> 4) & 0x0F);
        if len_size == 0 || len_size > 8 || off_size > 8 || pos + len_size + off_size > bytes.len()
        {
            break;
        }

        // Cluster count is unsigned little-endian.
        let mut count_bytes = [0u8; 8];
        count_bytes[..len_size].copy_from_slice(&bytes[pos..pos + len_size]);
        let cluster_count = u64::from_le_bytes(count_bytes);
        pos += len_size;

        if off_size == 0 {
            // Sparse run (no physical clusters allocated).
            runs.push(DataRun {
                lcn: None,
                cluster_count,
            });
        } else {
            // LCN delta is signed little-endian (sign-extend from top bit of last byte).
            let sign_neg = (bytes[pos + off_size - 1] & 0x80) != 0;
            let mut off_bytes = [if sign_neg { 0xFF } else { 0x00 }; 8];
            off_bytes[..off_size].copy_from_slice(&bytes[pos..pos + off_size]);
            let delta = i64::from_le_bytes(off_bytes);
            pos += off_size;

            current_lcn = current_lcn.saturating_add(delta);
            if current_lcn >= 0 && cluster_count > 0 {
                runs.push(DataRun {
                    lcn: Some(current_lcn as u64),
                    cluster_count,
                });
            }
        }
    }

    runs
}

/// Extracts non-resident `$DATA` (`0x80`) runs from Record 0 (`$MFT`) to locate every `$MFT`
/// fragment on disk.
pub fn extract_mft_data_runs_from_record0(record0: &[u8]) -> Result<Vec<DataRun>, String> {
    if record0.len() < 48 || &record0[0..4] != MFT_RECORD_SIGNATURE {
        return Err("Record 0 does not start with FILE signature".to_string());
    }
    let first_attr_off = usize::from(u16::from_le_bytes([record0[20], record0[21]]));
    let mut off = first_attr_off;
    let mut runs = Vec::new();

    while off + 16 <= record0.len() {
        let attr_type = u32::from_le_bytes([
            record0[off],
            record0[off + 1],
            record0[off + 2],
            record0[off + 3],
        ]);
        if attr_type == ATTR_END {
            break;
        }
        let attr_len = u32::from_le_bytes([
            record0[off + 4],
            record0[off + 5],
            record0[off + 6],
            record0[off + 7],
        ]) as usize;
        if attr_len < 16 || off + attr_len > record0.len() {
            break;
        }
        let non_resident = record0[off + 8] != 0;
        let name_len = record0[off + 9];

        if attr_type == ATTR_DATA && non_resident && name_len == 0 && off + 40 <= record0.len() {
            let run_off = usize::from(u16::from_le_bytes([record0[off + 32], record0[off + 33]]));
            if run_off < attr_len {
                runs.extend(decode_data_runs(&record0[off + run_off..off + attr_len]));
            }
        }
        off += attr_len;
    }

    if runs.is_empty() {
        return Err("No non-resident $DATA runs found in Record 0".to_string());
    }
    Ok(runs)
}

#[derive(Debug, Clone)]
struct FileNameLink {
    parent_mft_id: u64,
    namespace: u8,
    name: String,
}

#[derive(Debug, Default)]
struct ParsedMftEntry {
    in_use: bool,
    is_dir: bool,
    allocated_bytes: u64,
    logical_bytes: u64,
    modified_epoch: i64,
    links: Vec<FileNameLink>,
}

/// Converts a Windows FILETIME (100ns intervals since 1601-01-01 UTC) to Unix epoch seconds.
#[inline]
fn filetime_to_unix_secs(ft: u64) -> i64 {
    const EPOCH_DIFF_SECS: u64 = 11_644_473_600;
    let secs = ft / 10_000_000;
    if secs >= EPOCH_DIFF_SECS {
        (secs - EPOCH_DIFF_SECS) as i64
    } else {
        0
    }
}

/// Streaming single-pass accumulator that ingests raw MFT records sequentially (0..N)
/// and materializes a compact, hardlink-deduplicated `DiskArena`.
pub struct MftStreamAccumulator {
    entries: HashMap<u64, ParsedMftEntry>,
    pub records_seen: u64,
    pub active_records: u64,
}

impl MftStreamAccumulator {
    pub fn with_estimated_records(est: usize) -> Self {
        Self {
            entries: HashMap::with_capacity(est.min(4_000_000)),
            records_seen: 0,
            active_records: 0,
        }
    }

    /// Parses one fixup-applied MFT record at `record_index` and merges it into the accumulator.
    /// Extension records (`base_file_record != 0`) automatically merge their `$DATA` and `$FILE_NAME`
    /// attributes into their base MFT record.
    pub fn ingest_record(&mut self, record_index: u64, record: &[u8]) {
        self.records_seen = self.records_seen.saturating_add(1);
        if record.len() < 48 || &record[0..4] != MFT_RECORD_SIGNATURE {
            return;
        }

        let flags = u16::from_le_bytes([record[22], record[23]]);
        if (flags & MFT_FLAG_IN_USE) == 0 {
            return;
        }

        let base_ref_raw = u64::from_le_bytes([
            record[32], record[33], record[34], record[35], record[36], record[37], record[38],
            record[39],
        ]);
        let base_mft_id = base_ref_raw & 0x0000_FFFF_FFFF_FFFF;
        let is_extension = base_mft_id != 0;
        let target_id = if is_extension {
            base_mft_id
        } else {
            record_index
        };

        let first_attr_off = usize::from(u16::from_le_bytes([record[20], record[21]]));
        let used_size = u32::from_le_bytes([record[24], record[25], record[26], record[27]])
            .min(u32::try_from(record.len()).unwrap_or(u32::MAX)) as usize;
        if first_attr_off < 42 || first_attr_off >= used_size {
            return;
        }

        // Record 8 (`$BadClus`) has a sparse named `$Bad` stream whose raw `AllocatedSize`
        // equals the entire NTFS partition size (e.g. 180 GB) even when 0 clusters are bad.
        // Always skip `$BadClus` so it never pollutes total disk usage or the Treemap.
        if target_id == 8 {
            return;
        }

        let entry = self.entries.entry(target_id).or_default();
        if !is_extension {
            entry.in_use = true;
            entry.is_dir = (flags & MFT_FLAG_DIRECTORY) != 0;
            self.active_records = self.active_records.saturating_add(1);
        }

        let mut off = first_attr_off;
        while off + 16 <= used_size {
            let attr_type = u32::from_le_bytes([
                record[off],
                record[off + 1],
                record[off + 2],
                record[off + 3],
            ]);
            if attr_type == ATTR_END {
                break;
            }
            let attr_len = u32::from_le_bytes([
                record[off + 4],
                record[off + 5],
                record[off + 6],
                record[off + 7],
            ]) as usize;
            if attr_len < 16 || off + attr_len > used_size {
                break;
            }

            let non_resident = record[off + 8] != 0;
            let name_len = record[off + 9];
            let attr_flags = u16::from_le_bytes([record[off + 12], record[off + 13]]);

            if attr_type == ATTR_FILE_NAME && !non_resident && off + 24 <= used_size {
                let val_len = u32::from_le_bytes([
                    record[off + 16],
                    record[off + 17],
                    record[off + 18],
                    record[off + 19],
                ]) as usize;
                let val_off = usize::from(u16::from_le_bytes([record[off + 20], record[off + 21]]));
                let start = off + val_off;
                if val_len >= 66 && start + val_len <= off + attr_len {
                    let body = &record[start..start + val_len];
                    let parent_ref = u64::from_le_bytes([
                        body[0], body[1], body[2], body[3], body[4], body[5], body[6], body[7],
                    ]);
                    let parent_mft_id = parent_ref & 0x0000_FFFF_FFFF_FFFF;
                    let modified_ft = u64::from_le_bytes([
                        body[16], body[17], body[18], body[19], body[20], body[21], body[22],
                        body[23],
                    ]);
                    let fn_len = usize::from(body[64]);
                    let namespace = body[65];
                    if 66 + fn_len * 2 <= body.len() {
                        let utf16: Vec<u16> = body[66..66 + fn_len * 2]
                            .as_chunks::<2>()
                            .0
                            .iter()
                            .map(|c| u16::from_le_bytes(*c))
                            .collect();
                        let name = String::from_utf16_lossy(&utf16);
                        let modified_epoch = filetime_to_unix_secs(modified_ft);
                        if modified_epoch > entry.modified_epoch {
                            entry.modified_epoch = modified_epoch;
                        }
                        merge_filename_link(
                            &mut entry.links,
                            FileNameLink {
                                parent_mft_id,
                                namespace,
                                name,
                            },
                        );
                    }
                }
            } else if attr_type == ATTR_DATA {
                // For NTFS core metafiles (< 16), ignore named virtual/sparse streams
                // (e.g. `$BadClus:$Bad`, `$Secure:$SDS` duplicates) to avoid inflated totals.
                if target_id < 16 && name_len > 0 {
                    off += attr_len;
                    continue;
                }
                // Count unnamed default stream AND any named Alternate Data Streams on normal files.
                if !non_resident {
                    if off + 20 <= used_size {
                        let res_len = u32::from_le_bytes([
                            record[off + 16],
                            record[off + 17],
                            record[off + 18],
                            record[off + 19],
                        ]) as u64;
                        // Resident files live inside the 1 KB MFT record itself -> 0 extra clusters.
                        if name_len == 0 {
                            entry.logical_bytes = entry.logical_bytes.max(res_len);
                        }
                    }
                } else if off + 64 <= used_size {
                    let lowest_vcn = i64::from_le_bytes([
                        record[off + 16],
                        record[off + 17],
                        record[off + 18],
                        record[off + 19],
                        record[off + 20],
                        record[off + 21],
                        record[off + 22],
                        record[off + 23],
                    ]);
                    // In NTFS, total stream sizes are stored only in the first extent (`lowest_vcn == 0`).
                    if lowest_vcn == 0 {
                        let alloc_raw = u64::from_le_bytes([
                            record[off + 40],
                            record[off + 41],
                            record[off + 42],
                            record[off + 43],
                            record[off + 44],
                            record[off + 45],
                            record[off + 46],
                            record[off + 47],
                        ]);
                        let data_size = u64::from_le_bytes([
                            record[off + 48],
                            record[off + 49],
                            record[off + 50],
                            record[off + 51],
                            record[off + 52],
                            record[off + 53],
                            record[off + 54],
                            record[off + 55],
                        ]);

                        let effective_alloc =
                            if (attr_flags & (ATTR_FLAG_COMPRESSED | ATTR_FLAG_SPARSE)) != 0
                                && off + 72 <= off + attr_len
                            {
                                u64::from_le_bytes([
                                    record[off + 64],
                                    record[off + 65],
                                    record[off + 66],
                                    record[off + 67],
                                    record[off + 68],
                                    record[off + 69],
                                    record[off + 70],
                                    record[off + 71],
                                ])
                            } else {
                                alloc_raw
                            };

                        entry.allocated_bytes =
                            entry.allocated_bytes.saturating_add(effective_alloc);
                        entry.logical_bytes = entry.logical_bytes.saturating_add(data_size);
                    }
                }
            }

            off += attr_len;
        }
    }

    /// Converts the accumulated MFT table into a finalized, hardlink-deduplicated `DiskArena`.
    pub fn into_arena(
        self,
        scan_id: String,
        root_path: String,
        drive_total_bytes: Option<u64>,
        drive_used_bytes: Option<u64>,
        elapsed_ms: u64,
    ) -> DiskArena {
        let mut arena = DiskArena::new(
            scan_id,
            root_path,
            "ntfs_mft".to_string(),
            None,
            drive_total_bytes,
            drive_used_bytes,
            '\\',
        );
        arena.elapsed_ms = elapsed_ms;

        // Pass 1: Allocate arena nodes for all active directories first so every parent MFT ID
        // resolves to a concrete `arena_id`.
        let mut dir_mft_to_arena: HashMap<u64, u32> =
            HashMap::with_capacity(self.entries.len() / 6);
        dir_mft_to_arena.insert(MFT_ROOT_RECORD_ID, arena.root_id);

        // Synthetic bucket for NTFS system metafiles (`$MFT`, `$LogFile`, `$Bitmap`, `$UsnJrnl`).
        let mut metadata_bucket_id: Option<u32> = None;

        // First collect directory MFT IDs (excluding root 5 and system metafiles < 16).
        let mut dir_links: Vec<(u64, u64, String, i64)> = Vec::new();
        for (&mft_id, entry) in &self.entries {
            if !entry.in_use || !entry.is_dir || mft_id == MFT_ROOT_RECORD_ID {
                continue;
            }
            if let Some(best) = best_primary_link(&entry.links) {
                if best.name == "." || best.name.is_empty() {
                    continue;
                }
                dir_links.push((
                    mft_id,
                    best.parent_mft_id,
                    best.name.clone(),
                    entry.modified_epoch,
                ));
            }
        }

        // Insert directories with placeholder parent = root; fix parent pointers once all IDs exist.
        for (mft_id, _parent_mft, name, modified) in &dir_links {
            let aid = arena.push_node(arena.root_id, name, true, 0, 0, *modified, false);
            dir_mft_to_arena.insert(*mft_id, aid);
        }
        for (mft_id, parent_mft, _name, _modified) in &dir_links {
            if let Some(&aid) = dir_mft_to_arena.get(mft_id) {
                let parent_arena = dir_mft_to_arena
                    .get(parent_mft)
                    .copied()
                    .unwrap_or(arena.root_id);
                // Prevent self-cycle or orphan cycle.
                if parent_arena != aid {
                    arena.nodes[aid as usize].parent = parent_arena;
                }
            }
        }

        // Guard against any broken directory cycles in corrupt MFT entries by breaking loops back to root.
        let total_dirs = arena.nodes.len();
        for idx in 1..total_dirs {
            let mut cur = arena.nodes[idx].parent;
            let mut steps = 0usize;
            while cur != NONE_NODE && cur != arena.root_id {
                if cur as usize == idx || steps > 256 {
                    arena.nodes[idx].parent = arena.root_id;
                    break;
                }
                cur = arena.nodes[cur as usize].parent;
                steps += 1;
            }
        }

        // Pass 2: Insert all active files, deduplicating hardlinks (primary link gets `allocated`,
        // secondary hardlinks get `allocated = 0` + `is_hardlink_dup = true`).
        for (&mft_id, entry) in &self.entries {
            if !entry.in_use || entry.is_dir {
                continue;
            }

            // NTFS core metafiles (`$MFT` = 0, `$LogFile` = 2, `$Bitmap` = 6, etc.)
            if mft_id < 16 {
                if mft_id == 8 || entry.allocated_bytes == 0 {
                    continue;
                }
                let meta_name = best_primary_link(&entry.links)
                    .map(|l| l.name.clone())
                    .unwrap_or_else(|| format!("$Meta_{mft_id}"));
                let bucket = *metadata_bucket_id.get_or_insert_with(|| {
                    arena.push_node(arena.root_id, "[NTFS Metadata]", true, 0, 0, 0, false)
                });
                arena.push_node(
                    bucket,
                    &meta_name,
                    false,
                    entry.allocated_bytes,
                    entry.logical_bytes,
                    entry.modified_epoch,
                    false,
                );
                continue;
            }

            if entry.links.is_empty() {
                continue;
            }

            // Emit one arena node per unique (parent, Win32-preferred name) link.
            // Only the first link carries `allocated_bytes` so hardlinked files (WinSxS) are never double-counted!
            let mut primary_assigned = false;
            for link in &entry.links {
                if link.name.is_empty() || link.name == "." {
                    continue;
                }
                let Some(&parent_arena) = dir_mft_to_arena.get(&link.parent_mft_id) else {
                    continue;
                };
                let (alloc, is_dup) = if !primary_assigned {
                    primary_assigned = true;
                    (entry.allocated_bytes, false)
                } else {
                    (0, true)
                };
                arena.push_node(
                    parent_arena,
                    &link.name,
                    false,
                    alloc,
                    entry.logical_bytes,
                    entry.modified_epoch,
                    is_dup,
                );
            }
        }

        arena.finalize();
        arena
    }
}

/// Keeps one preferred link per `parent_mft_id`: replaces a DOS 8.3 short alias (`NS_DOS`)
/// whenever a Win32 (`NS_WIN32` / `NS_WIN32_AND_DOS`) or POSIX (`NS_POSIX`) name arrives for the
/// same parent directory. Preserves distinct parents as real hardlinks.
fn merge_filename_link(links: &mut Vec<FileNameLink>, incoming: FileNameLink) {
    if let Some(existing) = links
        .iter_mut()
        .find(|l| l.parent_mft_id == incoming.parent_mft_id)
    {
        if namespace_priority(incoming.namespace) > namespace_priority(existing.namespace) {
            *existing = incoming;
        }
        return;
    }
    links.push(incoming);
}

fn namespace_priority(ns: u8) -> u8 {
    match ns {
        NS_WIN32 | NS_WIN32_AND_DOS => 3,
        NS_POSIX => 2,
        NS_DOS => 1,
        _ => 0,
    }
}

fn best_primary_link(links: &[FileNameLink]) -> Option<&FileNameLink> {
    links.iter().max_by_key(|l| namespace_priority(l.namespace))
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use super::{
        ATTR_DATA, ATTR_END, ATTR_FILE_NAME, ATTR_FLAG_SPARSE, MFT_FLAG_DIRECTORY, MFT_FLAG_IN_USE,
        MFT_ROOT_RECORD_ID, MftStreamAccumulator, NS_DOS, NS_WIN32, apply_usa_fixup,
        decode_data_runs, extract_mft_data_runs_from_record0,
    };

    /// Helper to synthesize a valid 1024-byte NTFS MFT FILE record with USA fixup applied.
    fn build_synthetic_mft_record(flags: u16, base_ref: u64, attrs: &[Vec<u8>]) -> Vec<u8> {
        let mut rec = vec![0u8; 1024];
        rec[0..4].copy_from_slice(b"FILE");
        // USA at offset 48, count = 3 (USN + 2 sectors of 512 bytes)
        rec[4..6].copy_from_slice(&48u16.to_le_bytes());
        rec[6..8].copy_from_slice(&3u16.to_le_bytes());
        // First attribute at offset 56
        let first_attr = 56u16;
        rec[20..22].copy_from_slice(&first_attr.to_le_bytes());
        rec[22..24].copy_from_slice(&flags.to_le_bytes());
        rec[32..40].copy_from_slice(&base_ref.to_le_bytes());

        let mut pos = usize::from(first_attr);
        for a in attrs {
            rec[pos..pos + a.len()].copy_from_slice(a);
            pos += a.len();
        }
        rec[pos..pos + 4].copy_from_slice(&ATTR_END.to_le_bytes());
        pos += 4;
        rec[24..28].copy_from_slice(&(pos as u32).to_le_bytes());
        rec[28..32].copy_from_slice(&1024u32.to_le_bytes());

        // Stamp USA fixup tokens at sector tails (510..512 and 1022..1024)
        let usn = [0xABu8, 0xCDu8];
        rec[48..50].copy_from_slice(&usn);
        rec[50] = rec[510];
        rec[51] = rec[511];
        rec[52] = rec[1022];
        rec[53] = rec[1023];
        rec[510..512].copy_from_slice(&usn);
        rec[1022..1024].copy_from_slice(&usn);
        rec
    }

    fn make_filename_attr(parent_id: u64, namespace: u8, name: &str) -> Vec<u8> {
        let utf16: Vec<u16> = name.encode_utf16().collect();
        let val_len = 66 + utf16.len() * 2;
        let attr_len = (24 + val_len + 7) & !7;
        let mut buf = vec![0u8; attr_len];
        buf[0..4].copy_from_slice(&ATTR_FILE_NAME.to_le_bytes());
        buf[4..8].copy_from_slice(&(attr_len as u32).to_le_bytes());
        buf[8] = 0; // resident
        buf[16..20].copy_from_slice(&(val_len as u32).to_le_bytes());
        buf[20..22].copy_from_slice(&24u16.to_le_bytes());

        let body = &mut buf[24..24 + val_len];
        body[0..8].copy_from_slice(&parent_id.to_le_bytes());
        body[64] = utf16.len() as u8;
        body[65] = namespace;
        for (i, &u) in utf16.iter().enumerate() {
            body[66 + i * 2..68 + i * 2].copy_from_slice(&u.to_le_bytes());
        }
        buf
    }

    fn make_non_resident_data_attr(
        allocated: u64,
        logical: u64,
        compressed_size: Option<u64>,
        runs: &[u8],
    ) -> Vec<u8> {
        let run_off: u16 = if compressed_size.is_some() { 72 } else { 64 };
        let attr_len = (usize::from(run_off) + runs.len() + 7) & !7;
        let mut buf = vec![0u8; attr_len];
        buf[0..4].copy_from_slice(&ATTR_DATA.to_le_bytes());
        buf[4..8].copy_from_slice(&(attr_len as u32).to_le_bytes());
        buf[8] = 1; // non-resident
        if compressed_size.is_some() {
            buf[12..14].copy_from_slice(&ATTR_FLAG_SPARSE.to_le_bytes());
        }
        buf[32..34].copy_from_slice(&run_off.to_le_bytes());
        buf[40..48].copy_from_slice(&allocated.to_le_bytes());
        buf[48..56].copy_from_slice(&logical.to_le_bytes());
        if let Some(comp) = compressed_size {
            buf[64..72].copy_from_slice(&comp.to_le_bytes());
        }
        buf[usize::from(run_off)..usize::from(run_off) + runs.len()].copy_from_slice(runs);
        buf
    }

    #[test]
    fn decodes_signed_and_sparse_ntfs_data_runs() {
        // Run 1: len=0x10 (16 clusters), lcn_delta=+0x100 (256)
        // Run 2: len=0x04 (4 clusters), lcn_delta=-0x10 (-16 -> LCN 240)
        // Run 3: sparse run len=0x08, off_size=0
        let raw = [0x21, 0x10, 0x00, 0x01, 0x11, 0x04, 0xF0, 0x01, 0x08, 0x00];
        let runs = decode_data_runs(&raw);
        assert_eq!(runs.len(), 3);
        assert_eq!(runs[0].lcn, Some(256));
        assert_eq!(runs[0].cluster_count, 16);
        assert_eq!(runs[1].lcn, Some(240));
        assert_eq!(runs[1].cluster_count, 4);
        assert_eq!(runs[2].lcn, None);
        assert_eq!(runs[2].cluster_count, 8);
    }

    #[test]
    fn parses_mft_records_with_usa_extension_and_hardlink_dedup() {
        let mut acc = MftStreamAccumulator::with_estimated_records(32);

        // Record 0 ($MFT itself): 4 MB allocated
        let mut rec0 = build_synthetic_mft_record(
            MFT_FLAG_IN_USE,
            0,
            &[
                make_filename_attr(MFT_ROOT_RECORD_ID, NS_WIN32, "$MFT"),
                make_non_resident_data_attr(
                    4_194_304,
                    4_194_304,
                    None,
                    &[0x21, 0x10, 0x00, 0x01, 0x00],
                ),
            ],
        );
        apply_usa_fixup(&mut rec0, 512).expect("USA fixup rec0");
        let runs = extract_mft_data_runs_from_record0(&rec0).expect("extract runs");
        assert_eq!(runs[0].lcn, Some(256));
        acc.ingest_record(0, &rec0);

        // Record 8 ($BadClus): NTFS reports virtual AllocatedSize == entire 180 GB drive!
        // Must be completely ignored so it never inflates drive usage or dominates the Treemap.
        let mut rec_badclus = build_synthetic_mft_record(
            MFT_FLAG_IN_USE,
            0,
            &[
                make_filename_attr(MFT_ROOT_RECORD_ID, NS_WIN32, "$BadClus"),
                make_non_resident_data_attr(180_000_000_000, 180_000_000_000, None, &[0x00]),
            ],
        );
        apply_usa_fixup(&mut rec_badclus, 512).expect("fixup badclus");
        acc.ingest_record(8, &rec_badclus);

        // Dir 40: "Games" under root (5)
        let mut dir_games = build_synthetic_mft_record(
            MFT_FLAG_IN_USE | MFT_FLAG_DIRECTORY,
            0,
            &[make_filename_attr(MFT_ROOT_RECORD_ID, NS_WIN32, "Games")],
        );
        apply_usa_fixup(&mut dir_games, 512).expect("fixup dir_games");
        acc.ingest_record(40, &dir_games);

        // Dir 41: "Backup" under root (5)
        let mut dir_backup = build_synthetic_mft_record(
            MFT_FLAG_IN_USE | MFT_FLAG_DIRECTORY,
            0,
            &[make_filename_attr(MFT_ROOT_RECORD_ID, NS_WIN32, "Backup")],
        );
        apply_usa_fixup(&mut dir_backup, 512).expect("fixup dir_backup");
        acc.ingest_record(41, &dir_backup);

        // File 100: has DOS 8.3 alias + Win32 name in Games, PLUS a hardlink in Backup!
        // Size comes from extension record 101 (base_ref = 100) with sparse compressed_size = 200 MB!
        let mut file_base = build_synthetic_mft_record(
            MFT_FLAG_IN_USE,
            0,
            &[
                make_filename_attr(40, NS_DOS, "BIGGAM~1.PAK"),
                make_filename_attr(40, NS_WIN32, "BigGameAssets.pak"),
                make_filename_attr(41, NS_WIN32, "BigGameAssets_hardlink.pak"),
            ],
        );
        apply_usa_fixup(&mut file_base, 512).expect("fixup file_base");
        acc.ingest_record(100, &file_base);

        let mut file_ext = build_synthetic_mft_record(
            MFT_FLAG_IN_USE,
            100, // base_ref -> merges into record 100!
            &[make_non_resident_data_attr(
                1_000_000_000,
                1_000_000_000,
                Some(200_000_000),
                &[0x00],
            )],
        );
        apply_usa_fixup(&mut file_ext, 512).expect("fixup file_ext");
        acc.ingest_record(101, &file_ext);

        let arena = acc.into_arena(
            "mft-test".into(),
            "C:\\".into(),
            Some(500_000_000_000),
            Some(250_000_000_000),
            42,
        );

        let summary = arena.summary();
        // Allocated = 200 MB (counted ONCE despite 2 hardlinks!) + 4,194,304 ($MFT metadata)
        assert_eq!(summary.total_allocated_bytes, 200_000_000 + 4_194_304);
        // Should prefer Win32 long name over DOS 8.3 alias
        let hits = arena.search_files("BigGameAssets*", 0, None, None, None, 10);
        assert_eq!(hits.len(), 2);
        assert_eq!(hits.iter().filter(|h| !h.is_hardlink_dup).count(), 1);
        assert_eq!(hits.iter().filter(|h| h.is_hardlink_dup).count(), 1);
    }
}
