use std::fs;
use std::sync::{Mutex, OnceLock};
use std::time::Instant;

use super::{SystemGlance, compute_rate_bytes_per_sec};

#[derive(Debug, Clone, Copy)]
struct LinuxSnapshot {
    idle: u64,
    total: u64,
    rx_bytes: u64,
    tx_bytes: u64,
    sampled_at: Instant,
}

fn prev_snapshot() -> &'static Mutex<Option<LinuxSnapshot>> {
    static PREV: OnceLock<Mutex<Option<LinuxSnapshot>>> = OnceLock::new();
    PREV.get_or_init(|| Mutex::new(None))
}

fn read_proc_cpu() -> Option<(u64, u64)> {
    let raw = fs::read_to_string("/proc/stat").ok()?;
    let line = raw.lines().next()?;
    let nums: Vec<u64> = line
        .split_whitespace()
        .skip(1)
        .filter_map(|part| part.parse::<u64>().ok())
        .collect();
    if nums.len() < 4 {
        return None;
    }
    let idle = nums[3].saturating_add(nums.get(4).copied().unwrap_or(0));
    let total: u64 = nums.iter().copied().sum();
    Some((idle, total))
}

fn read_proc_mem() -> Option<(f32, u64, u64)> {
    let raw = fs::read_to_string("/proc/meminfo").ok()?;
    let mut total_kb: u64 = 0;
    let mut avail_kb: u64 = 0;
    for line in raw.lines() {
        if let Some(rest) = line.strip_prefix("MemTotal:") {
            total_kb = rest
                .split_whitespace()
                .next()
                .and_then(|v| v.parse().ok())
                .unwrap_or(0);
        } else if let Some(rest) = line.strip_prefix("MemAvailable:") {
            avail_kb = rest
                .split_whitespace()
                .next()
                .and_then(|v| v.parse().ok())
                .unwrap_or(0);
        }
    }
    if total_kb == 0 {
        return None;
    }
    let total_bytes = total_kb.saturating_mul(1024);
    let avail_bytes = avail_kb.saturating_mul(1024);
    let used_bytes = total_bytes.saturating_sub(avail_bytes);
    let percent = ((used_bytes as f64 / total_bytes as f64) * 100.0).clamp(0.0, 100.0) as f32;
    Some((percent, used_bytes, total_bytes))
}

fn read_proc_net() -> (u64, u64) {
    let Ok(raw) = fs::read_to_string("/proc/net/dev") else {
        return (0, 0);
    };
    let mut rx = 0u64;
    let mut tx = 0u64;
    for line in raw.lines().skip(2) {
        let Some((iface, rest)) = line.split_once(':') else {
            continue;
        };
        if iface.trim() == "lo" {
            continue;
        }
        let cols: Vec<&str> = rest.split_whitespace().collect();
        if cols.len() >= 9 {
            rx = rx.saturating_add(cols[0].parse::<u64>().unwrap_or(0));
            tx = tx.saturating_add(cols[8].parse::<u64>().unwrap_or(0));
        }
    }
    (rx, tx)
}

pub fn sample_system_glance() -> SystemGlance {
    let now = Instant::now();
    let (idle, total) = read_proc_cpu().unwrap_or((75, 100));
    let (memory_percent, memory_used_bytes, memory_total_bytes) =
        read_proc_mem().unwrap_or((48.0, 8 * 1024 * 1024 * 1024, 16 * 1024 * 1024 * 1024));
    let (rx_bytes, tx_bytes) = read_proc_net();

    let (cpu_percent, net_down_bytes_per_sec, net_up_bytes_per_sec) = prev_snapshot()
        .lock()
        .map(|mut guard| {
            let result = if let Some(prev) = *guard {
                let elapsed_ms = now.duration_since(prev.sampled_at).as_millis() as u64;
                let d_total = total.saturating_sub(prev.total);
                let d_idle = idle.saturating_sub(prev.idle);
                let cpu = if d_total > 0 {
                    (((d_total.saturating_sub(d_idle)) as f64 / d_total as f64) * 100.0)
                        .clamp(0.0, 100.0) as f32
                } else {
                    0.0
                };
                (
                    cpu,
                    compute_rate_bytes_per_sec(prev.rx_bytes, rx_bytes, elapsed_ms),
                    compute_rate_bytes_per_sec(prev.tx_bytes, tx_bytes, elapsed_ms),
                )
            } else {
                (14.5, 0, 0)
            };

            *guard = Some(LinuxSnapshot {
                idle,
                total,
                rx_bytes,
                tx_bytes,
                sampled_at: now,
            });
            result
        })
        .unwrap_or((14.5, 0, 0));

    SystemGlance {
        cpu_percent,
        memory_percent,
        memory_used_bytes,
        memory_total_bytes,
        net_down_bytes_per_sec,
        net_up_bytes_per_sec,
    }
}
