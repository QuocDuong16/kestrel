use serde::Serialize;

#[cfg(not(target_os = "windows"))]
mod mock;
#[cfg(target_os = "windows")]
mod win;

/// Lightweight real-time telemetry snapshot shown in the expanded Dynamic Island.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemGlance {
    /// Aggregate CPU utilization percentage (`0.0..=100.0`).
    pub cpu_percent: f32,
    /// Physical RAM utilization percentage (`0.0..=100.0`).
    pub memory_percent: f32,
    pub memory_used_bytes: u64,
    pub memory_total_bytes: u64,
    /// Aggregate network receive throughput across non-loopback interfaces (bytes/sec).
    pub net_down_bytes_per_sec: u64,
    /// Aggregate network transmit throughput across non-loopback interfaces (bytes/sec).
    pub net_up_bytes_per_sec: u64,
}

/// Computes CPU utilization percentage from two consecutive `(idle, kernel, user)` 100ns ticks.
/// Note: on Windows `GetSystemTimes`, `kernel` includes `idle`.
#[cfg(any(target_os = "windows", test))]
pub fn compute_cpu_percent(
    prev_idle: u64,
    prev_kernel: u64,
    prev_user: u64,
    curr_idle: u64,
    curr_kernel: u64,
    curr_user: u64,
) -> f32 {
    let d_idle = curr_idle.saturating_sub(prev_idle);
    let d_kernel = curr_kernel.saturating_sub(prev_kernel);
    let d_user = curr_user.saturating_sub(prev_user);
    let total = d_kernel.saturating_add(d_user);
    if total == 0 {
        return 0.0;
    }
    let busy = total.saturating_sub(d_idle);
    ((busy as f64 / total as f64) * 100.0).clamp(0.0, 100.0) as f32
}

/// Computes per-second throughput rate from byte counter deltas and elapsed milliseconds.
pub fn compute_rate_bytes_per_sec(prev_bytes: u64, curr_bytes: u64, elapsed_ms: u64) -> u64 {
    if elapsed_ms == 0 || curr_bytes <= prev_bytes {
        return 0;
    }
    let delta = curr_bytes - prev_bytes;
    ((delta as u128 * 1000) / elapsed_ms as u128) as u64
}

pub fn sample_system_glance() -> SystemGlance {
    #[cfg(target_os = "windows")]
    {
        win::sample_system_glance()
    }
    #[cfg(not(target_os = "windows"))]
    {
        mock::sample_system_glance()
    }
}

#[cfg(test)]
mod tests {
    use super::{compute_cpu_percent, compute_rate_bytes_per_sec, sample_system_glance};

    #[test]
    fn computes_cpu_percent_and_clamps_bounds() {
        // kernel=1000 (includes idle=750), user=250 -> total=1250, busy=500 -> 40.0%
        let pct = compute_cpu_percent(100, 200, 50, 850, 1200, 300);
        assert!((pct - 40.0).abs() < 0.01);

        // Zero delta should safely yield 0%
        assert_eq!(compute_cpu_percent(100, 200, 50, 100, 200, 50), 0.0);
    }

    #[test]
    fn computes_network_throughput_bytes_per_sec() {
        assert_eq!(compute_rate_bytes_per_sec(1_000, 501_000, 500), 1_000_000);
        assert_eq!(compute_rate_bytes_per_sec(500, 400, 1_000), 0);
        assert_eq!(compute_rate_bytes_per_sec(0, 1000, 0), 0);
    }

    #[test]
    fn samples_valid_system_glance_on_host() {
        let glance = sample_system_glance();
        assert!((0.0..=100.0).contains(&glance.cpu_percent));
        assert!((0.0..=100.0).contains(&glance.memory_percent));
        assert!(glance.memory_total_bytes > 0);
    }
}
