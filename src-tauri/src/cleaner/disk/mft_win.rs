//! Windows-only NTFS `$MFT` raw streaming scanner, logical volume lister, and UAC worker runner.

use std::ffi::c_void;
use std::fs;
use std::path::Path;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

use tracing::{info, warn};
use uuid::Uuid;
use windows::Win32::Foundation::{
    CloseHandle, ERROR_CANCELLED, ERROR_MORE_DATA, GENERIC_READ, GetLastError, HANDLE,
};
use windows::Win32::Storage::FileSystem::{
    CreateFileW, FILE_BEGIN, FILE_FLAG_SEQUENTIAL_SCAN, FILE_SHARE_DELETE, FILE_SHARE_READ,
    FILE_SHARE_WRITE, GetDiskFreeSpaceExW, GetDriveTypeW, GetLogicalDriveStringsW,
    GetVolumeInformationW, OPEN_EXISTING, ReadFile, SetFilePointerEx,
};
use windows::Win32::System::IO::DeviceIoControl;
use windows::Win32::System::Ioctl::{
    FSCTL_GET_NTFS_VOLUME_DATA, FSCTL_GET_RETRIEVAL_POINTERS, NTFS_VOLUME_DATA_BUFFER,
    RETRIEVAL_POINTERS_BUFFER, STARTING_VCN_INPUT_BUFFER,
};
use windows::Win32::System::Threading::{TerminateProcess, WaitForSingleObject};
use windows::Win32::UI::Shell::{SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW, ShellExecuteExW};
use windows::Win32::UI::WindowsAndMessaging::SW_HIDE;
use windows::core::{PCWSTR, w};

use super::arena::DiskArena;
use super::mft_parser::{
    DataRun, MftStreamAccumulator, apply_usa_fixup, extract_mft_data_runs_from_record0,
};
use super::types::{DiskScanProgressEvent, DriveVolumeInfo};
use crate::cleaner::is_process_elevated;

const DRIVE_REMOVABLE: u32 = 2;
const DRIVE_FIXED: u32 = 3;
const DRIVE_REMOTE: u32 = 4;
const WAIT_TIMEOUT_CODE: u32 = 0x0000_0102;

pub const ELEVATED_DISK_SCAN_FLAG: &str = "--elevated-disk-scan";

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

fn wide_to_string(buf: &[u16]) -> String {
    let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    String::from_utf16_lossy(&buf[..len])
}

/// Enumerates mounted Windows logical drives (`C:\`, `D:\`, ...) with filesystem type and capacity.
pub fn list_disk_volumes() -> Vec<DriveVolumeInfo> {
    let mut buf = vec![0u16; 512];
    // SAFETY: `buf` is a writable UTF-16 buffer for `GetLogicalDriveStringsW`.
    let written = unsafe { GetLogicalDriveStringsW(Some(&mut buf)) } as usize;
    if written == 0 {
        return Vec::new();
    }
    let slice = &buf[..written.min(buf.len())];

    let mut volumes = Vec::new();
    for part in slice.split(|&c| c == 0) {
        if part.is_empty() {
            continue;
        }
        let root_path = String::from_utf16_lossy(part);
        let wide_root = to_wide_null(&root_path);

        // SAFETY: `wide_root` is NUL-terminated UTF-16.
        let dtype_raw = unsafe { GetDriveTypeW(PCWSTR(wide_root.as_ptr())) };
        let drive_type = match dtype_raw {
            DRIVE_FIXED => "fixed",
            DRIVE_REMOVABLE => "removable",
            DRIVE_REMOTE => "network",
            _ => continue, // Skip CD-ROM / empty / invalid drives
        };

        let mut free_avail = 0u64;
        let mut total_bytes = 0u64;
        let mut total_free = 0u64;
        // SAFETY: `wide_root` is NUL-terminated UTF-16 and out pointers are valid.
        let space_ok = unsafe {
            GetDiskFreeSpaceExW(
                PCWSTR(wide_root.as_ptr()),
                Some(&mut free_avail),
                Some(&mut total_bytes),
                Some(&mut total_free),
            )
            .is_ok()
        };
        if !space_ok || total_bytes == 0 {
            continue;
        }

        let mut label_buf = [0u16; 128];
        let mut fs_buf = [0u16; 64];
        // SAFETY: `wide_root` is NUL-terminated UTF-16 and output buffers are writable.
        let _ = unsafe {
            GetVolumeInformationW(
                PCWSTR(wide_root.as_ptr()),
                Some(&mut label_buf),
                None,
                None,
                None,
                Some(&mut fs_buf),
            )
        };
        let label = wide_to_string(&label_buf);
        let filesystem = wide_to_string(&fs_buf);
        let used_bytes = total_bytes.saturating_sub(total_free);
        let used_percent =
            ((used_bytes as f64 / total_bytes as f64) * 100.0).clamp(0.0, 100.0) as f32;
        let drive_letter = root_path.trim_end_matches('\\').to_string();
        let supports_mft = filesystem.eq_ignore_ascii_case("NTFS") && dtype_raw != DRIVE_REMOTE;

        volumes.push(DriveVolumeInfo {
            root_path,
            drive_letter,
            label,
            filesystem,
            drive_type: drive_type.to_string(),
            total_bytes,
            free_bytes: total_free,
            used_bytes,
            used_percent,
            supports_mft,
        });
    }

    volumes
}

/// Reads the raw NTFS `$MFT` directly from `\\.\X:` (requires Administrator privilege).
pub fn scan_ntfs_mft_direct<F>(
    scan_id: String,
    drive_letter: &str,
    cancel_flag: &Arc<AtomicBool>,
    mut on_progress: F,
) -> Result<DiskArena, String>
where
    F: FnMut(DiskScanProgressEvent),
{
    let started = Instant::now();
    let clean_letter = drive_letter
        .trim()
        .trim_end_matches('\\')
        .trim_end_matches(':')
        .to_ascii_uppercase();
    if clean_letter.len() != 1 || !clean_letter.as_bytes()[0].is_ascii_alphabetic() {
        return Err(format!("Invalid Windows drive letter: {drive_letter}"));
    }

    let root_path = format!("{clean_letter}:\\");
    let volume_device = format!("\\\\.\\{clean_letter}:");
    let wide_device = to_wide_null(&volume_device);

    // Query live volume capacity for reconciliation.
    let (drive_total, drive_used) = query_drive_capacity(&root_path);

    on_progress(DiskScanProgressEvent {
        phase: "opening".to_string(),
        engine: "ntfs_mft".to_string(),
        scanned_entries: 0,
        percent: 5,
        detail: format!("Opening NTFS volume {clean_letter}:..."),
    });

    // SAFETY: Valid NUL-terminated device path `\\.\X:` with read-only shared access.
    let vol_handle = unsafe {
        CreateFileW(
            PCWSTR(wide_device.as_ptr()),
            GENERIC_READ.0,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            None,
            OPEN_EXISTING,
            FILE_FLAG_SEQUENTIAL_SCAN,
            None,
        )
    }
    .map_err(|err| format!("Could not open volume {volume_device} for MFT scan: {err}"))?;
    let _vol_guard = OwnedHandle(vol_handle);

    let mut vol_data = NTFS_VOLUME_DATA_BUFFER::default();
    let mut bytes_returned = 0u32;
    // SAFETY: `vol_data` is sized cleanly to `NTFS_VOLUME_DATA_BUFFER`.
    unsafe {
        DeviceIoControl(
            vol_handle,
            FSCTL_GET_NTFS_VOLUME_DATA,
            None,
            0,
            Some((&mut vol_data as *mut NTFS_VOLUME_DATA_BUFFER).cast::<c_void>()),
            u32::try_from(std::mem::size_of::<NTFS_VOLUME_DATA_BUFFER>()).unwrap_or(0),
            Some(&mut bytes_returned),
            None,
        )
    }
    .map_err(|err| format!("FSCTL_GET_NTFS_VOLUME_DATA failed on {clean_letter}: {err}"))?;

    let bytes_per_sector = usize::try_from(vol_data.BytesPerSector)
        .unwrap_or(512)
        .max(512);
    let bytes_per_cluster = u64::from(vol_data.BytesPerCluster).max(512);
    let bytes_per_record = usize::try_from(vol_data.BytesPerFileRecordSegment)
        .unwrap_or(1024)
        .max(1024);
    let mft_valid_len = u64::try_from(vol_data.MftValidDataLength.max(0)).unwrap_or(0);
    let mft_start_lcn = u64::try_from(vol_data.MftStartLcn.max(0)).unwrap_or(0);
    let total_records = (mft_valid_len / bytes_per_record as u64).max(1);

    // Locate all `$MFT` extents on disk: prefer `FSCTL_GET_RETRIEVAL_POINTERS` on `\\.\X:\$MFT`
    // (handles multi-fragment MFT with `$ATTRIBUTE_LIST`), fallback to Record 0 `$DATA` runs.
    // Raw volume reads MUST be a multiple of `bytes_per_sector` (critical on 4Kn NVMe SSDs).
    let io_align = bytes_per_record.max(bytes_per_sector);
    let runs = query_mft_retrieval_pointers(&clean_letter).or_else(|_| {
        let mut rec0_buf = vec![0u8; io_align];
        let rec0_offset = mft_start_lcn.saturating_mul(bytes_per_cluster);
        read_volume_at(vol_handle, rec0_offset, &mut rec0_buf)?;
        let rec0 = &mut rec0_buf[..bytes_per_record];
        apply_usa_fixup(rec0, bytes_per_sector)
            .map_err(|e| format!("Record 0 USA fixup failed: {e}"))?;
        extract_mft_data_runs_from_record0(rec0)
    })?;

    info!(
        drive = %clean_letter,
        total_records,
        extents = runs.len(),
        bytes_per_record,
        bytes_per_cluster,
        "streaming raw NTFS $MFT"
    );

    let mut acc = MftStreamAccumulator::with_estimated_records(
        usize::try_from(total_records.min(3_500_000)).unwrap_or(500_000),
    );

    // 4 MB sector- and record-aligned sequential chunk buffer (4,096 MFT records per syscall!).
    let chunk_cap = ((4 * 1024 * 1024 / io_align).max(16)) * io_align;
    let mut chunk_buf = vec![0u8; chunk_cap];

    let mut current_record_idx = 0u64;
    let mut last_progress = Instant::now();

    for run in &runs {
        if cancel_flag.load(Ordering::Relaxed) {
            return Err("Scan cancelled.".to_string());
        }
        if current_record_idx >= total_records {
            break;
        }

        let run_bytes = run.cluster_count.saturating_mul(bytes_per_cluster);
        let Some(lcn) = run.lcn else {
            // Sparse extent inside MFT (skip record indices cleanly).
            current_record_idx =
                current_record_idx.saturating_add(run_bytes / bytes_per_record as u64);
            continue;
        };

        let mut remaining_bytes = run_bytes;
        let mut disk_offset = lcn.saturating_mul(bytes_per_cluster);

        while remaining_bytes >= io_align as u64 && current_record_idx < total_records {
            if cancel_flag.load(Ordering::Relaxed) {
                return Err("Scan cancelled.".to_string());
            }

            let records_left_total = total_records.saturating_sub(current_record_idx);
            let max_bytes_needed = records_left_total
                .saturating_mul(bytes_per_record as u64)
                .div_ceil(io_align as u64)
                .saturating_mul(io_align as u64);
            let to_read = remaining_bytes.min(max_bytes_needed).min(chunk_cap as u64) as usize;
            let aligned_read = (to_read / io_align) * io_align;
            if aligned_read == 0 {
                break;
            }

            let slice = &mut chunk_buf[..aligned_read];
            read_volume_at(vol_handle, disk_offset, slice)?;

            for rec in slice.chunks_exact_mut(bytes_per_record) {
                if current_record_idx >= total_records {
                    break;
                }
                if apply_usa_fixup(rec, bytes_per_sector).is_ok() {
                    acc.ingest_record(current_record_idx, rec);
                }
                current_record_idx = current_record_idx.saturating_add(1);
            }

            disk_offset = disk_offset.saturating_add(aligned_read as u64);
            remaining_bytes = remaining_bytes.saturating_sub(aligned_read as u64);

            if last_progress.elapsed().as_millis() >= 120 {
                let pct = ((current_record_idx as f64 / total_records as f64) * 82.0)
                    .clamp(8.0, 88.0) as u8;
                on_progress(DiskScanProgressEvent {
                    phase: "reading_mft".to_string(),
                    engine: "ntfs_mft".to_string(),
                    scanned_entries: acc.active_records,
                    percent: pct,
                    detail: format!(
                        "Reading NTFS $MFT ({} / {} records)...",
                        current_record_idx, total_records
                    ),
                });
                last_progress = Instant::now();
            }
        }
    }

    on_progress(DiskScanProgressEvent {
        phase: "building".to_string(),
        engine: "ntfs_mft".to_string(),
        scanned_entries: acc.active_records,
        percent: 93,
        detail: "Aggregating folder sizes & Treemap...".to_string(),
    });

    let elapsed_ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(0);
    let arena = acc.into_arena(scan_id, root_path, drive_total, drive_used, elapsed_ms);

    on_progress(DiskScanProgressEvent {
        phase: "done".to_string(),
        engine: "ntfs_mft".to_string(),
        scanned_entries: arena.nodes.len() as u64,
        percent: 100,
        detail: format!(
            "NTFS $MFT scan finished in {:.2}s",
            elapsed_ms as f64 / 1000.0
        ),
    });

    Ok(arena)
}

fn query_drive_capacity(root_path: &str) -> (Option<u64>, Option<u64>) {
    let wide = to_wide_null(root_path);
    let mut free_avail = 0u64;
    let mut total_bytes = 0u64;
    let mut total_free = 0u64;
    // SAFETY: Valid NUL-terminated root path and out pointers.
    let ok = unsafe {
        GetDiskFreeSpaceExW(
            PCWSTR(wide.as_ptr()),
            Some(&mut free_avail),
            Some(&mut total_bytes),
            Some(&mut total_free),
        )
        .is_ok()
    };
    if ok && total_bytes > 0 {
        (
            Some(total_bytes),
            Some(total_bytes.saturating_sub(total_free)),
        )
    } else {
        (None, None)
    }
}

fn read_volume_at(handle: HANDLE, byte_offset: u64, buf: &mut [u8]) -> Result<(), String> {
    let offset_i64 =
        i64::try_from(byte_offset).map_err(|_| "Volume offset overflow".to_string())?;
    // SAFETY: Valid open volume handle with sector-aligned seek offset.
    unsafe { SetFilePointerEx(handle, offset_i64, None, FILE_BEGIN) }
        .map_err(|e| format!("SetFilePointerEx failed at {byte_offset}: {e}"))?;

    let mut total_read = 0usize;
    while total_read < buf.len() {
        let mut n = 0u32;
        // SAFETY: Valid open volume handle and writable slice.
        unsafe { ReadFile(handle, Some(&mut buf[total_read..]), Some(&mut n), None) }.map_err(
            |e| {
                format!(
                    "ReadFile failed at {}: {e}",
                    byte_offset + total_read as u64
                )
            },
        )?;
        if n == 0 {
            break;
        }
        total_read += n as usize;
    }
    Ok(())
}

/// Queries all physical disk extents of `\\.\X:\$MFT` via `FSCTL_GET_RETRIEVAL_POINTERS`.
fn query_mft_retrieval_pointers(clean_letter: &str) -> Result<Vec<DataRun>, String> {
    let mft_path = format!("\\\\.\\{clean_letter}:\\$MFT");
    let wide_path = to_wide_null(&mft_path);

    // SAFETY: Opening `$MFT` read-only with shared access.
    let h = unsafe {
        CreateFileW(
            PCWSTR(wide_path.as_ptr()),
            GENERIC_READ.0,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
            None,
            OPEN_EXISTING,
            FILE_FLAG_SEQUENTIAL_SCAN,
            None,
        )
    }
    .map_err(|e| format!("Open $MFT failed: {e}"))?;
    let _guard = OwnedHandle(h);

    let mut runs = Vec::new();
    let mut starting_vcn: i64 = 0;
    // 8-byte aligned 64 KB buffer for `RETRIEVAL_POINTERS_BUFFER` (which contains `i64` fields).
    let mut out_buf = vec![0u64; 8 * 1024];

    for _ in 0..512 {
        let input = STARTING_VCN_INPUT_BUFFER {
            StartingVcn: starting_vcn,
        };
        let mut returned = 0u32;
        let out_byte_len = out_buf.len() * std::mem::size_of::<u64>();
        // SAFETY: `input` and `out_buf` are properly aligned and sized for `FSCTL_GET_RETRIEVAL_POINTERS`.
        let res = unsafe {
            DeviceIoControl(
                h,
                FSCTL_GET_RETRIEVAL_POINTERS,
                Some((&input as *const STARTING_VCN_INPUT_BUFFER).cast::<c_void>()),
                u32::try_from(std::mem::size_of::<STARTING_VCN_INPUT_BUFFER>()).unwrap_or(0),
                Some(out_buf.as_mut_ptr().cast::<c_void>()),
                u32::try_from(out_byte_len).unwrap_or(0),
                Some(&mut returned),
                None,
            )
        };

        let more_data = match res {
            Ok(()) => false,
            Err(_) => {
                // SAFETY: `GetLastError` reads thread-local Win32 error code.
                unsafe { GetLastError() == ERROR_MORE_DATA }
            }
        };

        if returned < std::mem::size_of::<RETRIEVAL_POINTERS_BUFFER>() as u32 {
            if runs.is_empty() {
                return Err("FSCTL_GET_RETRIEVAL_POINTERS returned empty buffer".to_string());
            }
            break;
        }

        // SAFETY: Buffer starts with `RETRIEVAL_POINTERS_BUFFER` followed by `ExtentCount` pairs.
        let header = unsafe { &*(out_buf.as_ptr().cast::<RETRIEVAL_POINTERS_BUFFER>()) };
        let extent_count = header.ExtentCount as usize;
        let mut prev_vcn = header.StartingVcn;
        let extents_ptr = std::ptr::addr_of!(header.Extents).cast::<[i64; 2]>();

        for i in 0..extent_count {
            let offset_bytes = (extents_ptr as usize).saturating_sub(out_buf.as_ptr() as usize)
                + (i + 1) * std::mem::size_of::<[i64; 2]>();
            if offset_bytes > returned as usize {
                break;
            }
            // SAFETY: Bounds checked against `returned`.
            let [next_vcn, lcn] = unsafe { *extents_ptr.add(i) };
            let count = u64::try_from(next_vcn.saturating_sub(prev_vcn).max(0)).unwrap_or(0);
            if count > 0 {
                runs.push(DataRun {
                    lcn: (lcn >= 0).then_some(lcn as u64),
                    cluster_count: count,
                });
            }
            prev_vcn = next_vcn;
        }

        if !more_data || prev_vcn <= starting_vcn {
            break;
        }
        starting_vcn = prev_vcn;
    }

    if runs.is_empty() {
        return Err("No MFT retrieval extents returned".to_string());
    }
    Ok(runs)
}

/// Runs an NTFS `$MFT` scan: directly if Kestrel is already elevated, or via a short-lived UAC
/// elevated worker (`kestrel.exe --elevated-disk-scan`) that writes a compact `KDSK` binary snapshot.
pub fn scan_ntfs_mft_with_uac<F>(
    scan_id: String,
    drive_letter: &str,
    cancel_flag: &Arc<AtomicBool>,
    mut on_progress: F,
) -> Result<DiskArena, String>
where
    F: FnMut(DiskScanProgressEvent),
{
    if is_process_elevated() {
        return scan_ntfs_mft_direct(scan_id, drive_letter, cancel_flag, on_progress);
    }

    let exe_path =
        std::env::current_exe().map_err(|e| format!("Could not resolve kestrel.exe path: {e}"))?;
    let work_dir = std::env::temp_dir().join(format!("kestrel-mft-{}", Uuid::new_v4()));
    fs::create_dir_all(&work_dir).map_err(|e| format!("Failed to create MFT temp dir: {e}"))?;

    let snap_path = work_dir.join("snapshot.kdsk");
    let prog_path = work_dir.join("progress.json");
    let err_path = work_dir.join("error.txt");

    let clean_letter = drive_letter
        .trim()
        .trim_end_matches('\\')
        .trim_end_matches(':')
        .to_ascii_uppercase();

    let params = format!(
        "{ELEVATED_DISK_SCAN_FLAG} \"{clean_letter}\" \"{}\" \"{}\" \"{}\"",
        snap_path.display(),
        prog_path.display(),
        err_path.display()
    );

    let wide_exe = to_wide_null(&exe_path.to_string_lossy());
    let wide_params = to_wide_null(&params);

    on_progress(DiskScanProgressEvent {
        phase: "uac".to_string(),
        engine: "ntfs_mft".to_string(),
        scanned_entries: 0,
        percent: 3,
        detail: "Waiting for Administrator approval (UAC) for NTFS $MFT scan...".to_string(),
    });

    let mut sei = SHELLEXECUTEINFOW {
        cbSize: u32::try_from(std::mem::size_of::<SHELLEXECUTEINFOW>()).unwrap_or(0),
        fMask: SEE_MASK_NOCLOSEPROCESS,
        lpVerb: w!("runas"),
        lpFile: PCWSTR(wide_exe.as_ptr()),
        lpParameters: PCWSTR(wide_params.as_ptr()),
        nShow: SW_HIDE.0,
        ..Default::default()
    };

    // SAFETY: `sei` fields point to live NUL-terminated UTF-16 buffers for the duration of the call.
    let launched = unsafe { ShellExecuteExW(&mut sei).is_ok() };
    if !launched {
        let _ = fs::remove_dir_all(&work_dir);
        // SAFETY: `GetLastError` reads thread-local Win32 error code.
        let code = unsafe { GetLastError() };
        if code == ERROR_CANCELLED {
            return Err("UAC_CANCELLED".to_string());
        }
        return Err(format!(
            "Failed to launch elevated MFT worker (code {})",
            code.0
        ));
    }

    let proc_handle = sei.hProcess;
    let _proc_guard = OwnedHandle(proc_handle);

    let mut last_percent = 3u8;
    loop {
        if cancel_flag.load(Ordering::Relaxed) {
            // SAFETY: Terminate our own elevated worker if the user clicked Cancel.
            unsafe {
                let _ = TerminateProcess(proc_handle, 1);
            }
            let _ = fs::remove_dir_all(&work_dir);
            return Err("Scan cancelled.".to_string());
        }

        // SAFETY: Valid process handle returned by `ShellExecuteExW`.
        let wait = unsafe { WaitForSingleObject(proc_handle, 150) };

        if let Ok(raw) = fs::read_to_string(&prog_path)
            && let Ok(evt) = serde_json::from_str::<DiskScanProgressEvent>(&raw)
            && evt.percent >= last_percent
        {
            last_percent = evt.percent;
            on_progress(evt);
        }

        if wait.0 != WAIT_TIMEOUT_CODE {
            break;
        }
    }

    let result = if snap_path.exists() {
        DiskArena::read_binary(&snap_path)
    } else if let Ok(err_txt) = fs::read_to_string(&err_path) {
        Err(err_txt.trim().to_string())
    } else {
        Err("Elevated MFT worker exited without producing a snapshot.".to_string())
    };

    let _ = fs::remove_dir_all(&work_dir);

    match result {
        Ok(mut arena) => {
            arena.scan_id = scan_id;
            Ok(arena)
        }
        Err(err) => {
            warn!(error = %err, drive = %clean_letter, "elevated NTFS $MFT scan failed");
            Err(err)
        }
    }
}

/// Entry point executed inside the short-lived elevated worker process:
/// `kestrel.exe --elevated-disk-scan <drive_letter> <out.kdsk> <progress.json> <error.txt>`
pub fn run_elevated_disk_scan_worker(
    drive_letter: &str,
    snap_path: &Path,
    prog_path: &Path,
    err_path: &Path,
) -> i32 {
    let cancel = Arc::new(AtomicBool::new(false));
    let mut last_write = Instant::now() - Duration::from_secs(1);

    let outcome = scan_ntfs_mft_direct(Uuid::new_v4().to_string(), drive_letter, &cancel, |evt| {
        if last_write.elapsed().as_millis() >= 100 || evt.percent >= 92 {
            if let Ok(json) = serde_json::to_string(&evt) {
                let _ = fs::write(prog_path, json);
            }
            last_write = Instant::now();
        }
    });

    match outcome {
        Ok(arena) => match arena.write_binary(snap_path) {
            Ok(()) => 0,
            Err(err) => {
                let _ = fs::write(err_path, err);
                1
            }
        },
        Err(err) => {
            let _ = fs::write(err_path, err);
            1
        }
    }
}
