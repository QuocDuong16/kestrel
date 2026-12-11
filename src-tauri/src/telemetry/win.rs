use std::sync::{Mutex, OnceLock};
use std::time::Instant;

use windows::Win32::Foundation::FILETIME;
use windows::Win32::NetworkManagement::IpHelper::{FreeMibTable, GetIfTable2, MIB_IF_TABLE2};
use windows::Win32::NetworkManagement::Ndis::IfOperStatusUp;
use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
use windows::Win32::System::Threading::GetSystemTimes;

use super::{SystemGlance, compute_cpu_percent, compute_rate_bytes_per_sec};

const IF_TYPE_SOFTWARE_LOOPBACK: u32 = 24;
const IF_TYPE_TUNNEL: u32 = 131;

#[derive(Debug, Clone, Copy)]
struct TelemetrySnapshot {
    idle: u64,
    kernel: u64,
    user: u64,
    rx_bytes: u64,
    tx_bytes: u64,
    sampled_at: Instant,
}

fn prev_snapshot() -> &'static Mutex<Option<TelemetrySnapshot>> {
    static PREV: OnceLock<Mutex<Option<TelemetrySnapshot>>> = OnceLock::new();
    PREV.get_or_init(|| Mutex::new(None))
}

fn filetime_to_u64(ft: FILETIME) -> u64 {
    ((ft.dwHighDateTime as u64) << 32) | (ft.dwLowDateTime as u64)
}

fn read_cpu_times() -> Option<(u64, u64, u64)> {
    let mut idle = FILETIME::default();
    let mut kernel = FILETIME::default();
    let mut user = FILETIME::default();
    // SAFETY: All three pointers reference valid stack-allocated `FILETIME` structs.
    unsafe { GetSystemTimes(Some(&mut idle), Some(&mut kernel), Some(&mut user)).ok()? };
    Some((
        filetime_to_u64(idle),
        filetime_to_u64(kernel),
        filetime_to_u64(user),
    ))
}

fn read_memory_status() -> (f32, u64, u64) {
    let mut status = MEMORYSTATUSEX {
        dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32,
        ..Default::default()
    };
    // SAFETY: `dwLength` is initialized to the exact struct size before calling Win32.
    if unsafe { GlobalMemoryStatusEx(&mut status) }.is_ok() {
        let total = status.ullTotalPhys;
        let avail = status.ullAvailPhys;
        let used = total.saturating_sub(avail);
        let percent = if total > 0 {
            ((used as f64 / total as f64) * 100.0).clamp(0.0, 100.0) as f32
        } else {
            status.dwMemoryLoad as f32
        };
        (percent, used, total)
    } else {
        (0.0, 0, 0)
    }
}

fn read_network_totals() -> (u64, u64) {
    let mut table_ptr: *mut MIB_IF_TABLE2 = std::ptr::null_mut();
    // SAFETY: `GetIfTable2` allocates a MIB_IF_TABLE2 buffer that we release via `FreeMibTable`.
    let status = unsafe { GetIfTable2(&mut table_ptr) };
    if status.is_err() || table_ptr.is_null() {
        return (0, 0);
    }

    let mut total_rx: u64 = 0;
    let mut total_tx: u64 = 0;

    // SAFETY: `table_ptr` is non-null and valid for `NumEntries` rows inside the `Table` flexible array.
    unsafe {
        let num_entries = (*table_ptr).NumEntries as usize;
        let first_row = (*table_ptr).Table.as_ptr();
        for idx in 0..num_entries {
            let row = &*first_row.add(idx);
            if row.OperStatus != IfOperStatusUp {
                continue;
            }
            if row.Type == IF_TYPE_SOFTWARE_LOOPBACK || row.Type == IF_TYPE_TUNNEL {
                continue;
            }
            // Skip virtual/filter pseudo-interfaces that mirror the physical NIC counters.
            if row.InterfaceAndOperStatusFlags._bitfield & 0x01 == 0 {
                continue;
            }
            total_rx = total_rx.saturating_add(row.InOctets);
            total_tx = total_tx.saturating_add(row.OutOctets);
        }
        FreeMibTable(table_ptr.cast());
    }

    (total_rx, total_tx)
}

pub fn sample_system_glance() -> SystemGlance {
    let now = Instant::now();
    let (idle, kernel, user) = read_cpu_times().unwrap_or((0, 0, 0));
    let (memory_percent, memory_used_bytes, memory_total_bytes) = read_memory_status();
    let (rx_bytes, tx_bytes) = read_network_totals();

    let (cpu_percent, net_down_bytes_per_sec, net_up_bytes_per_sec) = prev_snapshot()
        .lock()
        .map(|mut guard| {
            let result = if let Some(prev) = *guard {
                let elapsed_ms = now.duration_since(prev.sampled_at).as_millis() as u64;
                if elapsed_ms >= 100 {
                    (
                        compute_cpu_percent(prev.idle, prev.kernel, prev.user, idle, kernel, user),
                        compute_rate_bytes_per_sec(prev.rx_bytes, rx_bytes, elapsed_ms),
                        compute_rate_bytes_per_sec(prev.tx_bytes, tx_bytes, elapsed_ms),
                    )
                } else {
                    (0.0, 0, 0)
                }
            } else {
                (0.0, 0, 0)
            };

            *guard = Some(TelemetrySnapshot {
                idle,
                kernel,
                user,
                rx_bytes,
                tx_bytes,
                sampled_at: now,
            });
            result
        })
        .unwrap_or((0.0, 0, 0));

    SystemGlance {
        cpu_percent,
        memory_percent,
        memory_used_bytes,
        memory_total_bytes,
        net_down_bytes_per_sec,
        net_up_bytes_per_sec,
    }
}
