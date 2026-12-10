use std::time::Duration;

use tauri::{AppHandle, LogicalSize, Manager, PhysicalPosition, Size, WebviewWindow};
use tracing::{debug, warn};

use crate::platform;
use crate::state::{AppState, IslandMode};

pub const ISLAND_LABEL: &str = "island";

/// Compact transparent window footprint around the ~160x34px idle pill.
pub const COLLAPSED_WINDOW_WIDTH: f64 = 192.0;
pub const COLLAPSED_WINDOW_HEIGHT: f64 = 58.0;

/// Compact active-download pill footprint (~256x38px + shadow padding).
pub const ACTIVE_WINDOW_WIDTH: f64 = 292.0;
pub const ACTIVE_WINDOW_HEIGHT: f64 = 62.0;

/// Expanded transparent window footprint giving the ~380x140px spring card room for overshoot + shadow.
pub const EXPANDED_WINDOW_WIDTH: f64 = 420.0;
pub const EXPANDED_WINDOW_HEIGHT: f64 = 176.0;

/// Logical offset from the top edge of the primary monitor.
pub const TOP_MARGIN_LOGICAL: f64 = 6.0;

/// Interval for polling foreground fullscreen state on the background task.
pub const FULLSCREEN_POLL_INTERVAL: Duration = Duration::from_secs(1);

pub const fn window_dimensions_for_mode(mode: IslandMode) -> (f64, f64) {
    match mode {
        IslandMode::Idle => (COLLAPSED_WINDOW_WIDTH, COLLAPSED_WINDOW_HEIGHT),
        IslandMode::Active => (ACTIVE_WINDOW_WIDTH, ACTIVE_WINDOW_HEIGHT),
        IslandMode::Expanded => (EXPANDED_WINDOW_WIDTH, EXPANDED_WINDOW_HEIGHT),
    }
}

/// Computes the physical `(x, y)` coordinates that horizontally center a window of
/// `window_logical_width` along the top edge of a monitor at `(monitor_x, monitor_y)`.
pub fn compute_top_center_position(
    monitor_x: i32,
    monitor_y: i32,
    monitor_width: u32,
    window_logical_width: f64,
    top_margin_logical: f64,
    scale_factor: f64,
) -> (i32, i32) {
    let safe_scale = if scale_factor.is_finite() && scale_factor > 0.0 {
        scale_factor
    } else {
        1.0
    };
    let phys_window_width = (window_logical_width * safe_scale).round() as i32;
    let phys_top_margin = (top_margin_logical * safe_scale).round() as i32;
    let mon_width = i32::try_from(monitor_width).unwrap_or(i32::MAX);
    let x = monitor_x.saturating_add((mon_width.saturating_sub(phys_window_width)) / 2);
    let y = monitor_y.saturating_add(phys_top_margin);
    (x, y)
}

/// Centers the Island window along the top edge of the primary monitor (or current monitor fallback).
pub fn center_island_top(window: &WebviewWindow, logical_width: f64) -> Result<(), String> {
    let monitor = window
        .primary_monitor()
        .map_err(|err| format!("failed to query primary monitor: {err}"))?
        .or_else(|| window.current_monitor().ok().flatten());

    let Some(monitor) = monitor else {
        debug!("no monitor reported by display server; skipping island centering");
        return Ok(());
    };

    let pos = monitor.position();
    let size = monitor.size();
    let scale = monitor.scale_factor();
    let (x, y) = compute_top_center_position(
        pos.x,
        pos.y,
        size.width,
        logical_width,
        TOP_MARGIN_LOGICAL,
        scale,
    );

    window
        .set_position(PhysicalPosition::new(x, y))
        .map_err(|err| format!("failed to position island window: {err}"))
}

/// Applies platform flags and top-center positioning on startup.
pub fn initialize_island(app: &AppHandle) -> Result<(), String> {
    let Some(window) = app.get_webview_window(ISLAND_LABEL) else {
        return Err("island window not found during setup".to_string());
    };

    platform::configure_island_window(&window)?;
    window
        .set_size(Size::Logical(LogicalSize::new(
            COLLAPSED_WINDOW_WIDTH,
            COLLAPSED_WINDOW_HEIGHT,
        )))
        .map_err(|err| format!("failed to initialize island size: {err}"))?;
    center_island_top(&window, COLLAPSED_WINDOW_WIDTH)?;
    Ok(())
}

/// Resizes and re-centers the Island transparent host window for idle, active-pill, or expanded modes.
pub fn set_island_mode(app: &AppHandle, mode: IslandMode) -> Result<(), String> {
    let state = app.state::<AppState>();
    state.set_island_mode(mode);

    let Some(window) = app.get_webview_window(ISLAND_LABEL) else {
        return Err("island window is not available".to_string());
    };

    let (width, height) = window_dimensions_for_mode(mode);
    window
        .set_size(Size::Logical(LogicalSize::new(width, height)))
        .map_err(|err| format!("failed to resize island window: {err}"))?;
    center_island_top(&window, width)?;
    Ok(())
}

/// Convenience helper preserved for Phase 1 callers.
pub fn set_island_expanded(app: &AppHandle, expanded: bool) -> Result<(), String> {
    set_island_mode(
        app,
        if expanded {
            IslandMode::Expanded
        } else {
            IslandMode::Idle
        },
    )
}

/// Toggles user-controlled visibility of the Island window. Returns the new visibility state.
pub fn toggle_island_visibility(app: &AppHandle) -> Result<bool, String> {
    let state = app.state::<AppState>();
    let Some(window) = app.get_webview_window(ISLAND_LABEL) else {
        return Err("island window is not available".to_string());
    };

    let should_show = state.is_user_hidden() || state.is_fullscreen_hidden();
    if should_show {
        state.set_user_hidden(false);
        state.set_fullscreen_hidden(false);
        let (width, _) = window_dimensions_for_mode(state.island_mode());
        let _ = platform::configure_island_window(&window);
        let _ = center_island_top(&window, width);
        window
            .show()
            .map_err(|err| format!("failed to show island window: {err}"))?;
        Ok(true)
    } else {
        state.set_user_hidden(true);
        window
            .hide()
            .map_err(|err| format!("failed to hide island window: {err}"))?;
        Ok(false)
    }
}

/// Spawns a 1-second background loop that hides the Island while a fullscreen app/game is active
/// and restores it once fullscreen exits (unless manually hidden by the user).
pub fn spawn_fullscreen_watcher(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut ticker = tokio::time::interval(FULLSCREEN_POLL_INTERVAL);
        ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);

        loop {
            ticker.tick().await;

            let Some(window) = app.get_webview_window(ISLAND_LABEL) else {
                break;
            };

            let state = app.state::<AppState>();
            if state.is_user_hidden() {
                continue;
            }

            let active_fullscreen = platform::is_foreground_fullscreen(&window);
            let currently_suppressed = state.is_fullscreen_hidden();

            if active_fullscreen && !currently_suppressed {
                state.set_fullscreen_hidden(true);
                if let Err(err) = window.hide() {
                    warn!(error = %err, "failed to hide island during fullscreen");
                } else {
                    debug!("hid island while fullscreen foreground window is active");
                }
            } else if !active_fullscreen && currently_suppressed {
                state.set_fullscreen_hidden(false);
                let (width, _) = window_dimensions_for_mode(state.island_mode());
                let _ = platform::configure_island_window(&window);
                let _ = center_island_top(&window, width);
                if let Err(err) = window.show() {
                    warn!(error = %err, "failed to restore island after fullscreen");
                } else {
                    debug!("restored island after fullscreen exited");
                }
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::{COLLAPSED_WINDOW_WIDTH, TOP_MARGIN_LOGICAL, compute_top_center_position};

    #[test]
    fn centers_horizontally_at_standard_dpi() {
        let (x, y) = compute_top_center_position(
            0,
            0,
            1920,
            COLLAPSED_WINDOW_WIDTH,
            TOP_MARGIN_LOGICAL,
            1.0,
        );
        assert_eq!(x, 864);
        assert_eq!(y, 6);
    }

    #[test]
    fn centers_horizontally_at_150_percent_dpi_and_offset_monitor() {
        let (x, y) = compute_top_center_position(
            -2560,
            100,
            2560,
            COLLAPSED_WINDOW_WIDTH,
            TOP_MARGIN_LOGICAL,
            1.5,
        );
        // 192 * 1.5 = 288; (2560 - 288) / 2 = 1136; -2560 + 1136 = -1424
        assert_eq!(x, -1424);
        assert_eq!(y, 109);
    }
}
