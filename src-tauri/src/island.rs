use std::time::Duration;

use tauri::{AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, Size, WebviewWindow};
use tracing::{debug, warn};

use crate::download::{DownloadManager, PendingIntercept};
use crate::platform;
use crate::state::{AppState, IslandMode};

pub const ISLAND_LABEL: &str = "island";
pub const ISLAND_TOGGLE_EXPAND_EVENT: &str = "island:toggle-expand";
pub const ISLAND_OPEN_CLIPBOARD_EVENT: &str = "island:open-clipboard";
pub const ISLAND_INTERCEPT_QUEUE_EVENT: &str = "island:intercept-queue";

/// Compact transparent window footprint around the ~160x34px idle pill.
pub const COLLAPSED_WINDOW_WIDTH: f64 = 192.0;
pub const COLLAPSED_WINDOW_HEIGHT: f64 = 58.0;

/// Compact active-download / media / toast pill footprint (~256x38px + shadow padding).
pub const ACTIVE_WINDOW_WIDTH: f64 = 292.0;
pub const ACTIVE_WINDOW_HEIGHT: f64 = 62.0;

/// Expanded transparent window footprint giving the ~388x196px spring card room for overshoot + shadow.
pub const EXPANDED_WINDOW_WIDTH: f64 = 428.0;
pub const EXPANDED_WINDOW_HEIGHT: f64 = 220.0;

/// Taller expanded footprint when the File Shelf & Quick Convert drawer is active.
pub const SHELF_WINDOW_WIDTH: f64 = 436.0;
pub const SHELF_WINDOW_HEIGHT: f64 = 268.0;

/// Logical offset from the top edge of the primary monitor.
pub const TOP_MARGIN_LOGICAL: f64 = 6.0;

/// Interval for polling foreground fullscreen state on the background task.
pub const FULLSCREEN_POLL_INTERVAL: Duration = Duration::from_secs(1);

/// Lightweight interval for Windows transparent click-through & top-edge auto-hide peek.
pub const CURSOR_POLL_INTERVAL: Duration = Duration::from_millis(80);

pub const fn window_dimensions_for_mode(mode: IslandMode) -> (f64, f64) {
    match mode {
        IslandMode::Idle => (COLLAPSED_WINDOW_WIDTH, COLLAPSED_WINDOW_HEIGHT),
        IslandMode::Active => (ACTIVE_WINDOW_WIDTH, ACTIVE_WINDOW_HEIGHT),
        IslandMode::Expanded => (EXPANDED_WINDOW_WIDTH, EXPANDED_WINDOW_HEIGHT),
        IslandMode::Shelf => (SHELF_WINDOW_WIDTH, SHELF_WINDOW_HEIGHT),
    }
}

/// Visual opaque pill dimensions inside the transparent host window (plus comfortable hover padding).
pub const fn pill_hit_dimensions_for_mode(mode: IslandMode) -> (f64, f64) {
    match mode {
        IslandMode::Idle => (176.0, 48.0),
        IslandMode::Active => (276.0, 52.0),
        IslandMode::Expanded => (408.0, 200.0),
        IslandMode::Shelf => (416.0, 248.0),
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

/// Returns `true` when the global cursor position `(cursor_x, cursor_y)` lies inside the
/// opaque pill area (not the surrounding transparent border).
#[allow(clippy::too_many_arguments)]
pub fn is_cursor_in_pill_rect(
    cursor_x: i32,
    cursor_y: i32,
    monitor_x: i32,
    monitor_y: i32,
    monitor_width: u32,
    mode: IslandMode,
    scale_factor: f64,
) -> bool {
    let safe_scale = if scale_factor.is_finite() && scale_factor > 0.0 {
        scale_factor
    } else {
        1.0
    };
    let (pill_w, pill_h) = pill_hit_dimensions_for_mode(mode);
    let (left, top) = compute_top_center_position(
        monitor_x,
        monitor_y,
        monitor_width,
        pill_w,
        TOP_MARGIN_LOGICAL,
        safe_scale,
    );
    let phys_w = (pill_w * safe_scale).round() as i32;
    let phys_h = (pill_h * safe_scale).round() as i32;

    cursor_x >= left
        && cursor_x <= left.saturating_add(phys_w)
        && cursor_y >= top
        && cursor_y <= top.saturating_add(phys_h)
}

/// Returns `true` when the cursor touches the top-center trigger strip for Auto-hide peek.
pub fn is_cursor_at_top_center_edge(
    cursor_x: i32,
    cursor_y: i32,
    monitor_x: i32,
    monitor_y: i32,
    monitor_width: u32,
    scale_factor: f64,
) -> bool {
    let safe_scale = if scale_factor.is_finite() && scale_factor > 0.0 {
        scale_factor
    } else {
        1.0
    };
    let trigger_width = 240.0;
    let trigger_height = (6.0 * safe_scale).round() as i32;
    let (left, _) = compute_top_center_position(
        monitor_x,
        monitor_y,
        monitor_width,
        trigger_width,
        0.0,
        safe_scale,
    );
    let phys_w = (trigger_width * safe_scale).round() as i32;

    cursor_x >= left
        && cursor_x <= left.saturating_add(phys_w)
        && cursor_y >= monitor_y
        && cursor_y <= monitor_y.saturating_add(trigger_height)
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
pub fn initialize_island(app: &AppHandle, auto_hide_when_idle: bool) -> Result<(), String> {
    let Some(window) = app.get_webview_window(ISLAND_LABEL) else {
        return Err("island window not found during setup".to_string());
    };

    let state = app.state::<AppState>();
    state.set_auto_hide_when_idle(auto_hide_when_idle);

    platform::configure_island_window(&window)?;
    crate::island_drop::install_island_drop_target(app, &window);
    window
        .set_size(Size::Logical(LogicalSize::new(
            COLLAPSED_WINDOW_WIDTH,
            COLLAPSED_WINDOW_HEIGHT,
        )))
        .map_err(|err| format!("failed to initialize island size: {err}"))?;
    center_island_top(&window, COLLAPSED_WINDOW_WIDTH)?;

    if auto_hide_when_idle {
        state.set_auto_hidden(true);
        let _ = window.hide();
    }
    Ok(())
}

/// Updates transparent click-through mode on the Island host window.
pub fn set_island_ignore_cursor(app: &AppHandle, ignore: bool) -> Result<(), String> {
    let state = app.state::<AppState>();
    if state.is_ignoring_cursor() == ignore {
        return Ok(());
    }
    let Some(window) = app.get_webview_window(ISLAND_LABEL) else {
        return Err("island window is not available".to_string());
    };
    window
        .set_ignore_cursor_events(ignore)
        .map_err(|err| format!("failed to toggle island click-through: {err}"))?;
    state.set_ignoring_cursor(ignore);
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

    if mode != IslandMode::Idle
        && state.is_auto_hidden()
        && !state.is_user_hidden()
        && !state.is_fullscreen_hidden()
    {
        state.set_auto_hidden(false);
        let _ = platform::configure_island_window(&window);
        let _ = window.show();
        platform::ensure_island_topmost(&window);
    }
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

/// Reveals and expands the Dynamic Island when a download link is intercepted so the user
/// can choose quality/options and confirm without leaving their browser.
pub fn present_download_intercept(app: &AppHandle, queue: &[PendingIntercept]) {
    let state = app.state::<AppState>();
    if let Some(window) = app.get_webview_window(ISLAND_LABEL) {
        if !state.is_fullscreen_hidden() {
            state.set_user_hidden(false);
            state.set_auto_hidden(false);
            let _ = set_island_mode(app, IslandMode::Expanded);
            let _ = platform::configure_island_window(&window);
            let _ = set_island_ignore_cursor(app, false);
            let _ = window.show();
            platform::ensure_island_topmost(&window);
        }
        let _ = window.emit(ISLAND_INTERCEPT_QUEUE_EVENT, queue);
    }
}

/// Emits the updated pending intercept queue to the Island window after confirm/dismiss.
pub fn emit_intercept_queue(app: &AppHandle, queue: &[PendingIntercept]) {
    if let Some(window) = app.get_webview_window(ISLAND_LABEL) {
        let _ = window.emit(ISLAND_INTERCEPT_QUEUE_EVENT, queue);
    }
}

/// Reveals the Island (clearing auto-hide / user-hide) and emits `island:toggle-expand` for Alt+K.
pub fn trigger_global_shortcut_toggle(app: &AppHandle) {
    let state = app.state::<AppState>();
    if let Some(window) = app.get_webview_window(ISLAND_LABEL) {
        if state.is_user_hidden() || state.is_auto_hidden() {
            state.set_user_hidden(false);
            state.set_auto_hidden(false);
            let (width, _) = window_dimensions_for_mode(state.island_mode());
            let _ = platform::configure_island_window(&window);
            let _ = center_island_top(&window, width);
            let _ = window.show();
            platform::ensure_island_topmost(&window);
        }
        let _ = set_island_ignore_cursor(app, false);
        let _ = window.emit(ISLAND_TOGGLE_EXPAND_EVENT, ());
    }
}

/// Reveals the Island in tall drawer mode and emits `island:open-clipboard` for Alt+V.
pub fn trigger_clipboard_shortcut(app: &AppHandle) {
    let state = app.state::<AppState>();
    if let Some(window) = app.get_webview_window(ISLAND_LABEL) {
        if !state.is_fullscreen_hidden() {
            state.set_user_hidden(false);
            state.set_auto_hidden(false);
            let _ = set_island_mode(app, IslandMode::Shelf);
            let _ = platform::configure_island_window(&window);
            let _ = set_island_ignore_cursor(app, false);
            let _ = window.show();
            platform::ensure_island_topmost(&window);
        }
        let _ = window.emit(ISLAND_OPEN_CLIPBOARD_EVENT, ());
    }
}

/// Applies the Auto-hide when idle preference immediately.
pub fn apply_auto_hide_setting(app: &AppHandle, enabled: bool) {
    let state = app.state::<AppState>();
    state.set_auto_hide_when_idle(enabled);

    let Some(window) = app.get_webview_window(ISLAND_LABEL) else {
        return;
    };
    if !enabled
        && state.is_auto_hidden()
        && !state.is_user_hidden()
        && !state.is_fullscreen_hidden()
    {
        state.set_auto_hidden(false);
        let (width, _) = window_dimensions_for_mode(state.island_mode());
        let _ = platform::configure_island_window(&window);
        let _ = center_island_top(&window, width);
        let _ = window.show();
        platform::ensure_island_topmost(&window);
    }
}

/// Toggles user-controlled visibility of the Island window. Returns the new visibility state.
pub fn toggle_island_visibility(app: &AppHandle) -> Result<bool, String> {
    let state = app.state::<AppState>();
    let Some(window) = app.get_webview_window(ISLAND_LABEL) else {
        return Err("island window is not available".to_string());
    };

    let should_show =
        state.is_user_hidden() || state.is_fullscreen_hidden() || state.is_auto_hidden();
    if should_show {
        state.set_user_hidden(false);
        state.set_fullscreen_hidden(false);
        state.set_auto_hidden(false);
        let (width, _) = window_dimensions_for_mode(state.island_mode());
        let _ = platform::configure_island_window(&window);
        let _ = center_island_top(&window, width);
        let _ = set_island_ignore_cursor(app, false);
        window
            .show()
            .map_err(|err| format!("failed to show island window: {err}"))?;
        platform::ensure_island_topmost(&window);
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
        let mut topmost_tick: u8 = 0;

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
                if !state.is_auto_hidden() {
                    let (width, _) = window_dimensions_for_mode(state.island_mode());
                    let _ = platform::configure_island_window(&window);
                    let _ = center_island_top(&window, width);
                    if let Err(err) = window.show() {
                        warn!(error = %err, "failed to restore island after fullscreen");
                    } else {
                        platform::ensure_island_topmost(&window);
                        debug!("restored island after fullscreen exited");
                    }
                }
            } else if !active_fullscreen && !currently_suppressed && !state.is_auto_hidden() {
                // Periodically re-assert HWND_TOPMOST (without stealing focus) so `Win+D`,
                // Taskbar interactions, or wake-from-sleep never leave the Island hidden/buried.
                topmost_tick = topmost_tick.wrapping_add(1);
                if topmost_tick.is_multiple_of(3) {
                    platform::ensure_island_topmost(&window);
                }
            }
        }
    });
}

/// Spawns a lightweight 80ms cursor tracker that makes the transparent padding around the Island
/// click-through on Windows (so Chrome tabs at the top edge remain clickable) and implements
/// top-center edge peek when `auto_hide_when_idle` is enabled.
pub fn spawn_cursor_interaction_watcher(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut ticker = tokio::time::interval(CURSOR_POLL_INTERVAL);
        ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);

        loop {
            ticker.tick().await;

            let Some(window) = app.get_webview_window(ISLAND_LABEL) else {
                break;
            };

            let state = app.state::<AppState>();
            if state.is_user_hidden() || state.is_fullscreen_hidden() {
                continue;
            }

            let download_active = app.state::<DownloadManager>().snapshot().active_count > 0;
            let mode = state.island_mode();
            let has_activity = mode != IslandMode::Idle
                || download_active
                || state.has_active_media()
                || state.has_active_toast()
                || state.has_pending_intercept()
                || state.has_shelf_items();

            let cursor = platform::cursor_position();
            let monitor = window
                .primary_monitor()
                .ok()
                .flatten()
                .or_else(|| window.current_monitor().ok().flatten());

            let (in_pill, at_edge) = match (cursor, monitor) {
                (Some((cx, cy)), Some(mon)) => {
                    let pos = mon.position();
                    let size = mon.size();
                    let scale = mon.scale_factor();
                    (
                        is_cursor_in_pill_rect(cx, cy, pos.x, pos.y, size.width, mode, scale),
                        is_cursor_at_top_center_edge(cx, cy, pos.x, pos.y, size.width, scale),
                    )
                }
                _ => (true, false),
            };

            // Auto-hide when idle logic: hide when idle + cursor away; peek on top-edge hover or activity.
            if state.auto_hide_when_idle() {
                let should_show = has_activity || at_edge || (!state.is_auto_hidden() && in_pill);
                if should_show && state.is_auto_hidden() {
                    state.set_auto_hidden(false);
                    let (width, _) = window_dimensions_for_mode(mode);
                    let _ = platform::configure_island_window(&window);
                    let _ = center_island_top(&window, width);
                    let _ = window.show();
                    platform::ensure_island_topmost(&window);
                } else if !should_show && !state.is_auto_hidden() {
                    state.set_auto_hidden(true);
                    let _ = window.hide();
                    continue;
                }
            } else if state.is_auto_hidden() {
                state.set_auto_hidden(false);
                let _ = window.show();
                platform::ensure_island_topmost(&window);
            }

            // Click-through for transparent border around the pill (Windows).
            if cursor.is_some() {
                let _ = set_island_ignore_cursor(&app, !in_pill);
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::{
        COLLAPSED_WINDOW_WIDTH, TOP_MARGIN_LOGICAL, compute_top_center_position,
        is_cursor_at_top_center_edge, is_cursor_in_pill_rect,
    };
    use crate::state::IslandMode;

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
        assert_eq!(x, -1424);
        assert_eq!(y, 109);
    }

    #[test]
    fn distinguishes_cursor_inside_pill_from_transparent_border() {
        // Primary 1920x1080 @ 100%: idle pill hit box is 172x44 centered -> x in [874, 1046], y in [6, 50]
        assert!(is_cursor_in_pill_rect(
            960,
            20,
            0,
            0,
            1920,
            IslandMode::Idle,
            1.0
        ));
        // Transparent margin just outside the pill should be click-through (false)
        assert!(!is_cursor_in_pill_rect(
            820,
            20,
            0,
            0,
            1920,
            IslandMode::Idle,
            1.0
        ));
        assert!(is_cursor_at_top_center_edge(960, 2, 0, 0, 1920, 1.0));
        assert!(!is_cursor_at_top_center_edge(100, 2, 0, 0, 1920, 1.0));
    }
}
