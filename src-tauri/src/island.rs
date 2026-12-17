use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, Size, WebviewWindow};
use tracing::{debug, warn};

use crate::download::{DownloadManager, PendingIntercept};
use crate::platform;
use crate::settings::{IslandDock, IslandPosition, SettingsStore};
use crate::state::{AppState, IslandMode};

pub const ISLAND_LABEL: &str = "island";
pub const ISLAND_TOGGLE_EXPAND_EVENT: &str = "island:toggle-expand";
pub const ISLAND_INTERCEPT_QUEUE_EVENT: &str = "island:intercept-queue";
pub const ISLAND_POSITION_CHANGED_EVENT: &str = "island:position-changed";
pub const ISLAND_DRAG_PREVIEW_EVENT: &str = "island:drag-preview";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IslandDragPreview {
    pub dragging: bool,
    pub candidate_dock: Option<IslandDock>,
}

/// Compact transparent window footprint around the ~160x34px horizontal idle pill.
pub const COLLAPSED_WINDOW_WIDTH: f64 = 192.0;
pub const COLLAPSED_WINDOW_HEIGHT: f64 = 58.0;

/// Compact active-download / media / toast horizontal pill footprint (~264x38px + shadow padding).
pub const ACTIVE_WINDOW_WIDTH: f64 = 292.0;
pub const ACTIVE_WINDOW_HEIGHT: f64 = 62.0;

/// Compact vertical Side Notch footprint when docked to Left/Right monitor edge (~42x128px + clean shadow fade room).
pub const SIDE_COLLAPSED_WINDOW_WIDTH: f64 = 74.0;
pub const SIDE_COLLAPSED_WINDOW_HEIGHT: f64 = 162.0;

/// Active vertical Side Notch footprint when docked to Left/Right monitor edge (~46x156px + clean shadow fade room).
pub const SIDE_ACTIVE_WINDOW_WIDTH: f64 = 78.0;
pub const SIDE_ACTIVE_WINDOW_HEIGHT: f64 = 190.0;

/// Expanded transparent window footprint giving the ~428x228px spring card room for overshoot + shadow.
pub const EXPANDED_WINDOW_WIDTH: f64 = 464.0;
pub const EXPANDED_WINDOW_HEIGHT: f64 = 252.0;

/// Taller expanded footprint for File Shelf or expanded cards with the activity tab switcher.
pub const SHELF_WINDOW_WIDTH: f64 = 464.0;
pub const SHELF_WINDOW_HEIGHT: f64 = 300.0;

/// Logical offset from monitor top / side edges.
pub const TOP_MARGIN_LOGICAL: f64 = 6.0;
pub const EDGE_MARGIN_LOGICAL: f64 = 4.0;
pub const MONITOR_CLAMP_PADDING_LOGICAL: f64 = 6.0;

/// Magnetic snap thresholds (logical pixels) when releasing or dragging the Island near an edge.
pub const EDGE_SNAP_THRESHOLD_LOGICAL: f64 = 84.0;
pub const TOP_CENTER_SNAP_X_THRESHOLD_LOGICAL: f64 = 160.0;

/// 120Hz interval for the Rust-driven cursor-tracking drag loop with live Ghost Snap Preview.
pub const DRAG_POLL_INTERVAL: Duration = Duration::from_millis(8);

/// Vertical permille threshold above which a Floating Island expands upward instead of downward.
pub const FLOATING_BOTTOM_ANCHOR_PERMILLE: u16 = 680;

/// Interval for polling foreground fullscreen state on the background task.
pub const FULLSCREEN_POLL_INTERVAL: Duration = Duration::from_secs(1);

/// Lightweight interval for Windows transparent click-through & edge auto-hide peek.
pub const CURSOR_POLL_INTERVAL: Duration = Duration::from_millis(80);

pub const fn window_dimensions_for_mode_and_dock(mode: IslandMode, dock: IslandDock) -> (f64, f64) {
    match (mode, dock) {
        (IslandMode::Idle, IslandDock::Left | IslandDock::Right) => {
            (SIDE_COLLAPSED_WINDOW_WIDTH, SIDE_COLLAPSED_WINDOW_HEIGHT)
        }
        (IslandMode::Active, IslandDock::Left | IslandDock::Right) => {
            (SIDE_ACTIVE_WINDOW_WIDTH, SIDE_ACTIVE_WINDOW_HEIGHT)
        }
        (IslandMode::Idle, _) => (COLLAPSED_WINDOW_WIDTH, COLLAPSED_WINDOW_HEIGHT),
        (IslandMode::Active, _) => (ACTIVE_WINDOW_WIDTH, ACTIVE_WINDOW_HEIGHT),
        (IslandMode::Expanded, _) => (EXPANDED_WINDOW_WIDTH, EXPANDED_WINDOW_HEIGHT),
        (IslandMode::Shelf, _) => (SHELF_WINDOW_WIDTH, SHELF_WINDOW_HEIGHT),
    }
}

/// Visual opaque pill dimensions inside the transparent host window (plus comfortable hover padding).
pub const fn pill_hit_dimensions_for_mode_and_dock(
    mode: IslandMode,
    dock: IslandDock,
) -> (f64, f64) {
    match (mode, dock) {
        (IslandMode::Idle, IslandDock::Left | IslandDock::Right) => (54.0, 140.0),
        (IslandMode::Active, IslandDock::Left | IslandDock::Right) => (58.0, 168.0),
        (IslandMode::Idle, _) => (176.0, 48.0),
        (IslandMode::Active, _) => (276.0, 52.0),
        (IslandMode::Expanded, _) => (444.0, 238.0),
        (IslandMode::Shelf, _) => (444.0, 284.0),
    }
}

fn sanitize_scale(scale_factor: f64) -> f64 {
    if scale_factor.is_finite() && scale_factor > 0.0 {
        scale_factor
    } else {
        1.0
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
    let safe_scale = sanitize_scale(scale_factor);
    let phys_window_width = (window_logical_width * safe_scale).round() as i32;
    let phys_top_margin = (top_margin_logical * safe_scale).round() as i32;
    let mon_width = i32::try_from(monitor_width).unwrap_or(i32::MAX);
    let x = monitor_x.saturating_add((mon_width.saturating_sub(phys_window_width)) / 2);
    let y = monitor_y.saturating_add(phys_top_margin);
    (x, y)
}

/// Computes the physical `(x, y)` top-left coordinate of the Island host window for any dock mode,
/// keeping expanded cards anchored to the active edge and safely clamped within monitor bounds.
#[allow(clippy::too_many_arguments)]
pub fn compute_island_window_position(
    monitor_x: i32,
    monitor_y: i32,
    monitor_width: u32,
    monitor_height: u32,
    mode: IslandMode,
    position: IslandPosition,
    scale_factor: f64,
) -> (i32, i32) {
    let safe_scale = sanitize_scale(scale_factor);
    let pos = position.sanitized();
    let (win_logical_w, win_logical_h) = window_dimensions_for_mode_and_dock(mode, pos.dock);
    let phys_w = (win_logical_w * safe_scale).round() as i32;
    let phys_h = (win_logical_h * safe_scale).round() as i32;
    let mon_w = i32::try_from(monitor_width).unwrap_or(i32::MAX);
    let mon_h = i32::try_from(monitor_height).unwrap_or(i32::MAX);
    let pad = (MONITOR_CLAMP_PADDING_LOGICAL * safe_scale).round() as i32;
    let edge_margin = (EDGE_MARGIN_LOGICAL * safe_scale).round() as i32;

    let min_x = monitor_x.saturating_add(pad);
    let max_x = monitor_x
        .saturating_add(mon_w.saturating_sub(phys_w).saturating_sub(pad))
        .max(min_x);
    let min_y = monitor_y.saturating_add(pad);
    let max_y = monitor_y
        .saturating_add(mon_h.saturating_sub(phys_h).saturating_sub(pad))
        .max(min_y);

    match pos.dock {
        IslandDock::Top => compute_top_center_position(
            monitor_x,
            monitor_y,
            monitor_width,
            win_logical_w,
            TOP_MARGIN_LOGICAL,
            safe_scale,
        ),
        IslandDock::Left => {
            let x = monitor_x.saturating_add(edge_margin);
            let anchor_center_y = monitor_y.saturating_add(
                ((f64::from(mon_h) * f64::from(pos.y_permille)) / 1000.0).round() as i32,
            );
            let y = anchor_center_y
                .saturating_sub(phys_h / 2)
                .clamp(min_y, max_y);
            (x, y)
        }
        IslandDock::Right => {
            let x =
                monitor_x.saturating_add(mon_w.saturating_sub(phys_w).saturating_sub(edge_margin));
            let anchor_center_y = monitor_y.saturating_add(
                ((f64::from(mon_h) * f64::from(pos.y_permille)) / 1000.0).round() as i32,
            );
            let y = anchor_center_y
                .saturating_sub(phys_h / 2)
                .clamp(min_y, max_y);
            (x, y)
        }
        IslandDock::Floating => {
            let anchor_center_x = monitor_x.saturating_add(
                ((f64::from(mon_w) * f64::from(pos.x_permille)) / 1000.0).round() as i32,
            );
            let x = anchor_center_x
                .saturating_sub(phys_w / 2)
                .clamp(min_x, max_x);

            let anchor_y = monitor_y.saturating_add(
                ((f64::from(mon_h) * f64::from(pos.y_permille)) / 1000.0).round() as i32,
            );
            let y = if pos.y_permille >= FLOATING_BOTTOM_ANCHOR_PERMILLE {
                // Bottom-anchored floating pill expands upward.
                anchor_y.saturating_sub(phys_h).clamp(min_y, max_y)
            } else {
                anchor_y.clamp(min_y, max_y)
            };
            (x, y)
        }
    }
}

/// Applies magnetic edge snapping to the Island's physical window rect after a user drag finishes.
#[allow(clippy::too_many_arguments)]
pub fn snap_position_from_window_rect(
    win_x: i32,
    win_y: i32,
    win_w: u32,
    win_h: u32,
    monitor_x: i32,
    monitor_y: i32,
    monitor_width: u32,
    monitor_height: u32,
    scale_factor: f64,
) -> IslandPosition {
    let safe_scale = sanitize_scale(scale_factor);
    let mon_w = f64::from(monitor_width.max(1));
    let mon_h = f64::from(monitor_height.max(1));

    let rel_left_logical = f64::from(win_x.saturating_sub(monitor_x)) / safe_scale;
    let rel_top_logical = f64::from(win_y.saturating_sub(monitor_y)) / safe_scale;
    let win_w_logical = f64::from(win_w) / safe_scale;
    let win_h_logical = f64::from(win_h) / safe_scale;
    let mon_w_logical = mon_w / safe_scale;
    let mon_h_logical = mon_h / safe_scale;

    let rel_right_dist = mon_w_logical - (rel_left_logical + win_w_logical);
    let center_x_logical = rel_left_logical + win_w_logical / 2.0;
    let center_y_logical = rel_top_logical + win_h_logical / 2.0;

    let y_permille = ((center_y_logical / mon_h_logical.max(1.0)) * 1000.0)
        .round()
        .clamp(80.0, 920.0) as u16;
    let x_permille = ((center_x_logical / mon_w_logical.max(1.0)) * 1000.0)
        .round()
        .clamp(40.0, 960.0) as u16;

    // 1. Magnetic snap to Top Center when dragged near the top-middle notch zone.
    if rel_top_logical <= EDGE_SNAP_THRESHOLD_LOGICAL
        && (center_x_logical - mon_w_logical / 2.0).abs() <= TOP_CENTER_SNAP_X_THRESHOLD_LOGICAL
    {
        return IslandPosition::default();
    }

    // 2. Magnetic snap to Left Edge (vertical Side Notch).
    if rel_left_logical <= EDGE_SNAP_THRESHOLD_LOGICAL {
        return IslandPosition {
            dock: IslandDock::Left,
            x_permille: 0,
            y_permille,
        }
        .sanitized();
    }

    // 3. Magnetic snap to Right Edge (vertical Side Notch).
    if rel_right_dist <= EDGE_SNAP_THRESHOLD_LOGICAL {
        return IslandPosition {
            dock: IslandDock::Right,
            x_permille: 1000,
            y_permille,
        }
        .sanitized();
    }

    // 4. Otherwise keep as a Floating Island at the exact relative position where the user dropped it.
    let anchor_y_permille = if center_y_logical / mon_h_logical.max(1.0) >= 0.68 {
        (((rel_top_logical + win_h_logical) / mon_h_logical.max(1.0)) * 1000.0)
            .round()
            .clamp(680.0, 1000.0) as u16
    } else {
        ((rel_top_logical / mon_h_logical.max(1.0)) * 1000.0)
            .round()
            .clamp(0.0, 679.0) as u16
    };

    IslandPosition {
        dock: IslandDock::Floating,
        x_permille,
        y_permille: anchor_y_permille,
    }
    .sanitized()
}

/// Computes the physical `(x, y, width, height, radius)` rect of the collapsed capsule ghost
/// preview for magnetic edge snapping (`Top`, `Left`, `Right`). Returns `None` for `Floating`.
pub fn compute_snap_ghost_rect(
    monitor_x: i32,
    monitor_y: i32,
    monitor_width: u32,
    monitor_height: u32,
    candidate: IslandPosition,
    scale_factor: f64,
) -> Option<(i32, i32, u32, u32, f32)> {
    let safe_scale = sanitize_scale(scale_factor);
    let pos = candidate.sanitized();
    let (pill_w_log, pill_h_log, radius_log) = match pos.dock {
        IslandDock::Top => (160.0, 34.0, 17.0),
        IslandDock::Left | IslandDock::Right => (42.0, 128.0, 21.0),
        IslandDock::Floating => return None,
    };

    let (win_x, win_y) = compute_island_window_position(
        monitor_x,
        monitor_y,
        monitor_width,
        monitor_height,
        IslandMode::Idle,
        pos,
        safe_scale,
    );
    let (win_w_log, win_h_log) = window_dimensions_for_mode_and_dock(IslandMode::Idle, pos.dock);
    let win_w = (win_w_log * safe_scale).round() as i32;
    let win_h = (win_h_log * safe_scale).round() as i32;
    let pill_w = (pill_w_log * safe_scale).round().max(8.0) as i32;
    let pill_h = (pill_h_log * safe_scale).round().max(8.0) as i32;
    let inset = (6.0 * safe_scale).round() as i32;

    let (gx, gy) = match pos.dock {
        IslandDock::Top => (
            win_x.saturating_add((win_w.saturating_sub(pill_w)) / 2),
            win_y.saturating_add(inset),
        ),
        IslandDock::Left => (
            win_x.saturating_add(inset),
            win_y.saturating_add((win_h.saturating_sub(pill_h)) / 2),
        ),
        IslandDock::Right => (
            win_x.saturating_add(win_w.saturating_sub(pill_w).saturating_sub(inset)),
            win_y.saturating_add((win_h.saturating_sub(pill_h)) / 2),
        ),
        IslandDock::Floating => return None,
    };

    Some((
        gx,
        gy,
        pill_w as u32,
        pill_h as u32,
        (radius_log * safe_scale) as f32,
    ))
}

/// Checks whether `(cursor_x, cursor_y)` falls inside the opaque pill hit-box within an actual
/// window rectangle `(win_x, win_y, win_w, win_h)`. Using the real window rect guarantees the
/// Island can never become click-through/unresponsive if its physical rect ever differs from ideal.
#[allow(clippy::too_many_arguments)]
pub fn is_cursor_in_window_pill_rect(
    cursor_x: i32,
    cursor_y: i32,
    win_x: i32,
    win_y: i32,
    win_w: i32,
    win_h: i32,
    mode: IslandMode,
    position: IslandPosition,
    scale_factor: f64,
) -> bool {
    let safe_scale = sanitize_scale(scale_factor);
    let pos = position.sanitized();
    let (pill_w_log, pill_h_log) = pill_hit_dimensions_for_mode_and_dock(mode, pos.dock);
    let pill_w = ((pill_w_log * safe_scale).round() as i32).min(win_w.max(1));
    let pill_h = ((pill_h_log * safe_scale).round() as i32).min(win_h.max(1));

    let (left, top) = match pos.dock {
        IslandDock::Top => (
            win_x.saturating_add((win_w.saturating_sub(pill_w)) / 2),
            win_y,
        ),
        IslandDock::Left => (
            win_x,
            win_y.saturating_add((win_h.saturating_sub(pill_h)) / 2),
        ),
        IslandDock::Right => (
            win_x.saturating_add(win_w.saturating_sub(pill_w)),
            win_y.saturating_add((win_h.saturating_sub(pill_h)) / 2),
        ),
        IslandDock::Floating => {
            let x = win_x.saturating_add((win_w.saturating_sub(pill_w)) / 2);
            let y = if pos.y_permille >= FLOATING_BOTTOM_ANCHOR_PERMILLE {
                win_y.saturating_add(win_h.saturating_sub(pill_h))
            } else {
                win_y
            };
            (x, y)
        }
    };

    cursor_x >= left
        && cursor_x <= left.saturating_add(pill_w)
        && cursor_y >= top
        && cursor_y <= top.saturating_add(pill_h)
}

/// Returns `true` when the global cursor position `(cursor_x, cursor_y)` lies inside the
/// opaque pill area (not the surrounding transparent border) for the active dock & mode.
#[allow(clippy::too_many_arguments)]
pub fn is_cursor_in_pill_rect_at(
    cursor_x: i32,
    cursor_y: i32,
    monitor_x: i32,
    monitor_y: i32,
    monitor_width: u32,
    monitor_height: u32,
    mode: IslandMode,
    position: IslandPosition,
    scale_factor: f64,
) -> bool {
    let safe_scale = sanitize_scale(scale_factor);
    let pos = position.sanitized();
    let (win_x, win_y) = compute_island_window_position(
        monitor_x,
        monitor_y,
        monitor_width,
        monitor_height,
        mode,
        pos,
        safe_scale,
    );
    let (win_w_log, win_h_log) = window_dimensions_for_mode_and_dock(mode, pos.dock);
    let win_w = (win_w_log * safe_scale).round() as i32;
    let win_h = (win_h_log * safe_scale).round() as i32;

    is_cursor_in_window_pill_rect(
        cursor_x, cursor_y, win_x, win_y, win_w, win_h, mode, pos, safe_scale,
    )
}

/// Returns `true` when the cursor touches the Auto-hide peek trigger strip matching the active dock.
#[allow(clippy::too_many_arguments)]
pub fn is_cursor_at_peek_edge(
    cursor_x: i32,
    cursor_y: i32,
    monitor_x: i32,
    monitor_y: i32,
    monitor_width: u32,
    monitor_height: u32,
    position: IslandPosition,
    scale_factor: f64,
) -> bool {
    let safe_scale = sanitize_scale(scale_factor);
    let pos = position.sanitized();
    let strip_thickness = (8.0 * safe_scale).round() as i32;
    let mon_w = i32::try_from(monitor_width).unwrap_or(i32::MAX);
    let mon_h = i32::try_from(monitor_height).unwrap_or(i32::MAX);

    match pos.dock {
        IslandDock::Top | IslandDock::Floating => {
            let trigger_width = 240.0;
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
                && cursor_y <= monitor_y.saturating_add(strip_thickness)
        }
        IslandDock::Left => {
            let trigger_h = (220.0 * safe_scale).round() as i32;
            let center_y = monitor_y.saturating_add(
                ((f64::from(mon_h) * f64::from(pos.y_permille)) / 1000.0).round() as i32,
            );
            let top = center_y.saturating_sub(trigger_h / 2);
            cursor_x >= monitor_x
                && cursor_x <= monitor_x.saturating_add(strip_thickness)
                && cursor_y >= top
                && cursor_y <= top.saturating_add(trigger_h)
        }
        IslandDock::Right => {
            let trigger_h = (220.0 * safe_scale).round() as i32;
            let center_y = monitor_y.saturating_add(
                ((f64::from(mon_h) * f64::from(pos.y_permille)) / 1000.0).round() as i32,
            );
            let top = center_y.saturating_sub(trigger_h / 2);
            let right_edge = monitor_x.saturating_add(mon_w);
            cursor_x >= right_edge.saturating_sub(strip_thickness)
                && cursor_x <= right_edge
                && cursor_y >= top
                && cursor_y <= top.saturating_add(trigger_h)
        }
    }
}

fn active_monitor_for_window(window: &WebviewWindow) -> Option<tauri::Monitor> {
    window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| window.primary_monitor().ok().flatten())
}

/// Resizes and positions the Island window according to its current mode and saved dock anchor.
pub fn position_island_window(
    window: &WebviewWindow,
    mode: IslandMode,
    position: IslandPosition,
) -> Result<(), String> {
    let pos = position.sanitized();
    let (width, height) = window_dimensions_for_mode_and_dock(mode, pos.dock);
    window
        .set_size(Size::Logical(LogicalSize::new(width, height)))
        .map_err(|err| format!("failed to resize island window: {err}"))?;

    let Some(monitor) = active_monitor_for_window(window) else {
        debug!("no monitor reported by display server; skipping island positioning");
        return Ok(());
    };

    let mon_pos = monitor.position();
    let mon_size = monitor.size();
    let scale = monitor.scale_factor();
    let (x, y) = compute_island_window_position(
        mon_pos.x,
        mon_pos.y,
        mon_size.width,
        mon_size.height,
        mode,
        pos,
        scale,
    );

    window
        .set_position(PhysicalPosition::new(x, y))
        .map_err(|err| format!("failed to position island window: {err}"))
}

/// Applies platform flags and saved dock positioning on startup.
pub fn initialize_island(
    app: &AppHandle,
    auto_hide_when_idle: bool,
    initial_position: IslandPosition,
) -> Result<(), String> {
    let Some(window) = app.get_webview_window(ISLAND_LABEL) else {
        return Err("island window not found during setup".to_string());
    };

    let state = app.state::<AppState>();
    state.set_auto_hide_when_idle(auto_hide_when_idle);
    state.set_island_position(initial_position);

    platform::configure_island_window(&window)?;
    platform::suppress_sys_keymenu(&window);
    crate::island_drop::install_island_drop_target(app, &window);
    position_island_window(&window, IslandMode::Idle, state.island_position())?;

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

/// Resizes and repositions the Island transparent host window for idle, active-pill, or expanded modes.
pub fn set_island_mode(app: &AppHandle, mode: IslandMode) -> Result<(), String> {
    let state = app.state::<AppState>();
    state.set_island_mode(mode);

    if state.is_island_dragging() || state.is_capture_hidden() {
        return Ok(());
    }

    let Some(window) = app.get_webview_window(ISLAND_LABEL) else {
        return Err("island window is not available".to_string());
    };

    position_island_window(&window, mode, state.island_position())?;

    if mode != IslandMode::Idle
        && state.is_auto_hidden()
        && !state.is_user_hidden()
        && !state.is_fullscreen_hidden()
    {
        state.set_auto_hidden(false);
        let _ = platform::configure_island_window(&window);
        let _ = window.show();
        platform::ensure_island_topmost(&window);
    } else if mode == IslandMode::Idle {
        platform::schedule_memory_trim(Duration::from_secs(6), false);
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

fn monitor_at_point(window: &WebviewWindow, cx: i32, cy: i32) -> Option<tauri::Monitor> {
    if let Ok(monitors) = window.available_monitors() {
        for mon in monitors {
            let p = mon.position();
            let s = mon.size();
            let right =
                p.x.saturating_add(i32::try_from(s.width).unwrap_or(i32::MAX));
            let bottom =
                p.y.saturating_add(i32::try_from(s.height).unwrap_or(i32::MAX));
            if cx >= p.x && cx < right && cy >= p.y && cy < bottom {
                return Some(mon);
            }
        }
    }
    active_monitor_for_window(window)
}

/// Starts a smooth 120Hz Rust-driven drag loop that tracks the physical cursor, renders a live
/// native Ghost Snap Preview capsule whenever the Island approaches Top Center, Left Edge, or
/// Right Edge, and cleanly snaps & unlocks click-through the exact millisecond the mouse button
/// is released.
pub fn start_island_drag(app: &AppHandle) -> Result<(), String> {
    let state = app.state::<AppState>();
    if state.is_island_dragging() || state.is_capture_hidden() {
        return Ok(());
    }

    let Some(window) = app.get_webview_window(ISLAND_LABEL) else {
        return Err("island window is not available".to_string());
    };

    state.set_island_dragging(true);
    let _ = set_island_ignore_cursor(app, false);

    let Some((start_cx, start_cy)) = platform::cursor_position() else {
        // Non-Windows host fallback: keep non-blocking and release immediately.
        state.set_island_dragging(false);
        return Ok(());
    };

    let Ok(start_pos) = window.outer_position() else {
        state.set_island_dragging(false);
        return Err("failed to read initial island position".to_string());
    };
    let Ok(win_size) = window.outer_size() else {
        state.set_island_dragging(false);
        return Err("failed to read initial island size".to_string());
    };

    let grab_dx = start_cx.saturating_sub(start_pos.x);
    let grab_dy = start_cy.saturating_sub(start_pos.y);
    let initial_dock = state.island_position().dock;

    let _ = app.emit(
        ISLAND_DRAG_PREVIEW_EVENT,
        IslandDragPreview {
            dragging: true,
            candidate_dock: Some(initial_dock),
        },
    );

    let app_handle = app.clone();
    tauri::async_runtime::spawn(async move {
        let mut ticker = tokio::time::interval(DRAG_POLL_INTERVAL);
        ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);

        let mut last_candidate_dock: Option<IslandDock> = Some(initial_dock);
        let mut last_ghost_rect: Option<(i32, i32, u32, u32)> = None;
        let mut last_win_pos = (start_pos.x, start_pos.y);
        let mut latest_snapped = app_handle.state::<AppState>().island_position();

        loop {
            ticker.tick().await;

            if !platform::is_left_mouse_button_down() {
                break;
            }

            let Some(win) = app_handle.get_webview_window(ISLAND_LABEL) else {
                break;
            };
            let Some((cx, cy)) = platform::cursor_position() else {
                break;
            };

            let raw_x = cx.saturating_sub(grab_dx);
            let raw_y = cy.saturating_sub(grab_dy);

            let (next_x, next_y, candidate_opt) = if let Some(mon) = monitor_at_point(&win, cx, cy)
            {
                let mp = mon.position();
                let ms = mon.size();
                let scale = mon.scale_factor();
                let win_w_i32 = i32::try_from(win_size.width).unwrap_or(428);
                let win_h_i32 = i32::try_from(win_size.height).unwrap_or(238);
                let mon_w_i32 = i32::try_from(ms.width).unwrap_or(1920);
                let mon_h_i32 = i32::try_from(ms.height).unwrap_or(1080);

                // Keep the window gently clamped so you can reach edges cleanly without losing it.
                let min_x = mp.x.saturating_sub(24);
                let max_x =
                    mp.x.saturating_add(mon_w_i32.saturating_sub(win_w_i32))
                        .saturating_add(24)
                        .max(min_x);
                let min_y = mp.y;
                let max_y =
                    mp.y.saturating_add(mon_h_i32.saturating_sub(win_h_i32))
                        .max(min_y);

                let clamped_x = raw_x.clamp(min_x, max_x);
                let clamped_y = raw_y.clamp(min_y, max_y);

                let candidate = snap_position_from_window_rect(
                    clamped_x,
                    clamped_y,
                    win_size.width,
                    win_size.height,
                    mp.x,
                    mp.y,
                    ms.width,
                    ms.height,
                    scale,
                );
                latest_snapped = candidate;

                let ghost =
                    compute_snap_ghost_rect(mp.x, mp.y, ms.width, ms.height, candidate, scale);
                (clamped_x, clamped_y, Some((candidate.dock, ghost)))
            } else {
                (raw_x, raw_y, None)
            };

            if (next_x, next_y) != last_win_pos {
                last_win_pos = (next_x, next_y);
                let _ = win.set_position(PhysicalPosition::new(next_x, next_y));
            }

            if let Some((cand_dock, ghost_opt)) = candidate_opt {
                if Some(cand_dock) != last_candidate_dock {
                    last_candidate_dock = Some(cand_dock);
                    let _ = app_handle.emit(
                        ISLAND_DRAG_PREVIEW_EVENT,
                        IslandDragPreview {
                            dragging: true,
                            candidate_dock: Some(cand_dock),
                        },
                    );
                }

                match ghost_opt {
                    Some((gx, gy, gw, gh, radius)) => {
                        let key = (gx, gy, gw, gh);
                        if last_ghost_rect != Some(key) {
                            last_ghost_rect = Some(key);
                            let _ = app_handle.run_on_main_thread(move || {
                                platform::show_snap_ghost_overlay(gx, gy, gw, gh, radius);
                            });
                        }
                    }
                    None => {
                        if last_ghost_rect.take().is_some() {
                            let _ =
                                app_handle.run_on_main_thread(platform::hide_snap_ghost_overlay);
                        }
                    }
                }
            }
        }

        // Drag released: tear down Ghost Preview, snap into place, and unlock interaction.
        let _ = app_handle.run_on_main_thread(platform::hide_snap_ghost_overlay);
        let _ = app_handle.emit(
            ISLAND_DRAG_PREVIEW_EVENT,
            IslandDragPreview {
                dragging: false,
                candidate_dock: None,
            },
        );

        let _ = set_island_position(&app_handle, latest_snapped);
        app_handle.state::<AppState>().set_island_dragging(false);
        let _ = set_island_ignore_cursor(&app_handle, false);
    });

    Ok(())
}

/// Marks the Island as actively being dragged by the user (preserved for compatibility).
pub fn begin_island_drag(app: &AppHandle) -> Result<(), String> {
    start_island_drag(app)
}

/// Completes a user drag by snapping the Island's physical window rect to the nearest magnetic edge.
pub fn finish_island_drag(app: &AppHandle) -> Result<IslandPosition, String> {
    let state = app.state::<AppState>();
    let _ = app.run_on_main_thread(platform::hide_snap_ghost_overlay);
    state.set_island_dragging(false);
    let _ = set_island_ignore_cursor(app, false);

    let Some(window) = app.get_webview_window(ISLAND_LABEL) else {
        return Err("island window is not available".to_string());
    };

    let snapped = match (
        window.outer_position(),
        window.outer_size(),
        active_monitor_for_window(&window),
    ) {
        (Ok(win_pos), Ok(win_size), Some(monitor)) => {
            let mon_pos = monitor.position();
            let mon_size = monitor.size();
            let scale = monitor.scale_factor();
            snap_position_from_window_rect(
                win_pos.x,
                win_pos.y,
                win_size.width,
                win_size.height,
                mon_pos.x,
                mon_pos.y,
                mon_size.width,
                mon_size.height,
                scale,
            )
        }
        _ => state.island_position(),
    };

    set_island_position(app, snapped)
}

/// Persists a specific Island dock/anchor position, repositions the window, and notifies listeners.
pub fn set_island_position(
    app: &AppHandle,
    position: IslandPosition,
) -> Result<IslandPosition, String> {
    let sanitized = position.sanitized();
    let state = app.state::<AppState>();
    state.set_island_position(sanitized);

    if let Some(store) = app.try_state::<SettingsStore>()
        && let Err(err) = store.update(|s| s.island_position = sanitized)
    {
        warn!(error = %err, "failed to persist island position");
    }

    if let Some(window) = app.get_webview_window(ISLAND_LABEL) {
        let _ = position_island_window(&window, state.island_mode(), sanitized);
        platform::ensure_island_topmost(&window);
    }

    let _ = app.emit(ISLAND_POSITION_CHANGED_EVENT, sanitized);
    Ok(sanitized)
}

/// Resets the Island back to the default Top-Center position and reveals it if hidden.
pub fn reset_island_position(app: &AppHandle) -> Result<IslandPosition, String> {
    let state = app.state::<AppState>();
    state.set_user_hidden(false);
    state.set_auto_hidden(false);
    let pos = set_island_position(app, IslandPosition::default())?;
    if let Some(window) = app.get_webview_window(ISLAND_LABEL) {
        let _ = platform::configure_island_window(&window);
        let _ = set_island_ignore_cursor(app, false);
        let _ = window.show();
        platform::ensure_island_topmost(&window);
    }
    Ok(pos)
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
            let _ = platform::configure_island_window(&window);
            let _ = position_island_window(&window, state.island_mode(), state.island_position());
            let _ = window.show();
            platform::ensure_island_topmost(&window);
        }
        let _ = set_island_ignore_cursor(app, false);
        let _ = window.emit(ISLAND_TOGGLE_EXPAND_EVENT, ());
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
        let _ = platform::configure_island_window(&window);
        let _ = position_island_window(&window, state.island_mode(), state.island_position());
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
        let _ = platform::configure_island_window(&window);
        let _ = position_island_window(&window, state.island_mode(), state.island_position());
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
            if state.is_user_hidden() || state.is_island_dragging() || state.is_capture_hidden() {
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
                    let _ = platform::configure_island_window(&window);
                    let _ = position_island_window(
                        &window,
                        state.island_mode(),
                        state.island_position(),
                    );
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
/// click-through on Windows (so Chrome tabs & desktop edges remain clickable) and implements
/// dock-aware edge peek when `auto_hide_when_idle` is enabled.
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
            if state.is_user_hidden()
                || state.is_fullscreen_hidden()
                || state.is_capture_hidden()
                || state.is_island_dragging()
            {
                continue;
            }

            let download_active = app.state::<DownloadManager>().snapshot().active_count > 0;
            let mode = state.island_mode();
            let position = state.island_position();
            let has_activity = mode != IslandMode::Idle
                || download_active
                || state.has_active_media()
                || state.has_active_toast()
                || state.has_pending_intercept()
                || state.has_shelf_items();

            let cursor = platform::cursor_position();
            let monitor = active_monitor_for_window(&window);

            let (in_pill, at_edge) = match (cursor, monitor) {
                (Some((cx, cy)), Some(mon)) => {
                    let pos = mon.position();
                    let size = mon.size();
                    let scale = mon.scale_factor();
                    let in_actual_pill = match (window.outer_position(), window.outer_size()) {
                        (Ok(win_pos), Ok(win_size)) => is_cursor_in_window_pill_rect(
                            cx,
                            cy,
                            win_pos.x,
                            win_pos.y,
                            i32::try_from(win_size.width).unwrap_or(0),
                            i32::try_from(win_size.height).unwrap_or(0),
                            mode,
                            position,
                            scale,
                        ),
                        _ => is_cursor_in_pill_rect_at(
                            cx,
                            cy,
                            pos.x,
                            pos.y,
                            size.width,
                            size.height,
                            mode,
                            position,
                            scale,
                        ),
                    };
                    (
                        in_actual_pill,
                        is_cursor_at_peek_edge(
                            cx,
                            cy,
                            pos.x,
                            pos.y,
                            size.width,
                            size.height,
                            position,
                            scale,
                        ),
                    )
                }
                _ => (true, false),
            };

            // Auto-hide when idle logic: hide when idle + cursor away; peek on edge hover or activity.
            if state.auto_hide_when_idle() {
                let should_show = has_activity || at_edge || (!state.is_auto_hidden() && in_pill);
                if should_show && state.is_auto_hidden() {
                    state.set_auto_hidden(false);
                    let _ = platform::configure_island_window(&window);
                    let _ = position_island_window(&window, mode, position);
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
        COLLAPSED_WINDOW_WIDTH, EDGE_MARGIN_LOGICAL, EXPANDED_WINDOW_WIDTH,
        SIDE_COLLAPSED_WINDOW_WIDTH, TOP_MARGIN_LOGICAL, compute_island_window_position,
        compute_snap_ghost_rect, compute_top_center_position, is_cursor_at_peek_edge,
        is_cursor_in_pill_rect_at, snap_position_from_window_rect,
    };
    use crate::settings::{IslandDock, IslandPosition};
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
        let top = IslandPosition::default();
        assert!(is_cursor_in_pill_rect_at(
            960,
            20,
            0,
            0,
            1920,
            1080,
            IslandMode::Idle,
            top,
            1.0
        ));
        assert!(!is_cursor_in_pill_rect_at(
            820,
            20,
            0,
            0,
            1920,
            1080,
            IslandMode::Idle,
            top,
            1.0
        ));
        assert!(is_cursor_at_peek_edge(960, 2, 0, 0, 1920, 1080, top, 1.0));
        assert!(!is_cursor_at_peek_edge(100, 2, 0, 0, 1920, 1080, top, 1.0));
    }

    #[test]
    fn positions_side_notch_and_expands_inward_on_left_and_right_edges() {
        let left_pos = IslandPosition {
            dock: IslandDock::Left,
            x_permille: 0,
            y_permille: 500,
        };
        let (lx_idle, ly_idle) =
            compute_island_window_position(0, 0, 1920, 1080, IslandMode::Idle, left_pos, 1.0);
        let (lx_exp, _ly_exp) =
            compute_island_window_position(0, 0, 1920, 1080, IslandMode::Expanded, left_pos, 1.0);
        assert_eq!(lx_idle, EDGE_MARGIN_LOGICAL as i32);
        assert_eq!(lx_exp, EDGE_MARGIN_LOGICAL as i32);
        assert!(ly_idle > 400 && ly_idle < 540);
        assert!(is_cursor_in_pill_rect_at(
            24,
            540,
            0,
            0,
            1920,
            1080,
            IslandMode::Idle,
            left_pos,
            1.0
        ));
        assert!(is_cursor_at_peek_edge(
            2, 540, 0, 0, 1920, 1080, left_pos, 1.0
        ));

        let right_pos = IslandPosition {
            dock: IslandDock::Right,
            x_permille: 1000,
            y_permille: 500,
        };
        let (rx_idle, _) =
            compute_island_window_position(0, 0, 1920, 1080, IslandMode::Idle, right_pos, 1.0);
        let (rx_exp, _) =
            compute_island_window_position(0, 0, 1920, 1080, IslandMode::Expanded, right_pos, 1.0);
        assert_eq!(
            rx_idle,
            1920 - SIDE_COLLAPSED_WINDOW_WIDTH as i32 - EDGE_MARGIN_LOGICAL as i32
        );
        assert_eq!(
            rx_exp,
            1920 - EXPANDED_WINDOW_WIDTH as i32 - EDGE_MARGIN_LOGICAL as i32
        );
        assert!(is_cursor_at_peek_edge(
            1918, 540, 0, 0, 1920, 1080, right_pos, 1.0
        ));
    }

    #[test]
    fn magnetic_snap_detects_top_left_right_and_floating() {
        // Near left edge
        let left = snap_position_from_window_rect(12, 420, 428, 238, 0, 0, 1920, 1080, 1.0);
        assert_eq!(left.dock, IslandDock::Left);

        // Near right edge
        let right = snap_position_from_window_rect(1480, 380, 428, 238, 0, 0, 1920, 1080, 1.0);
        assert_eq!(right.dock, IslandDock::Right);

        // Near top center
        let top = snap_position_from_window_rect(760, 14, 428, 238, 0, 0, 1920, 1080, 1.0);
        assert_eq!(top.dock, IslandDock::Top);

        // Middle floating
        let floating = snap_position_from_window_rect(420, 360, 428, 238, 0, 0, 1920, 1080, 1.0);
        assert_eq!(floating.dock, IslandDock::Floating);
        assert!(compute_snap_ghost_rect(0, 0, 1920, 1080, floating, 1.0).is_none());

        // Floating near top-right stays flush at the top edge instead of jumping downward.
        let top_right_float =
            snap_position_from_window_rect(1240, 6, 428, 238, 0, 0, 1920, 1080, 1.0);
        assert_eq!(top_right_float.dock, IslandDock::Floating);
        let (_, float_y) = compute_island_window_position(
            0,
            0,
            1920,
            1080,
            IslandMode::Expanded,
            top_right_float,
            1.0,
        );
        assert_eq!(float_y, 6);

        // Ghost preview rects exist for Left, Right, and Top magnetic snap zones
        let left_ghost = compute_snap_ghost_rect(0, 0, 1920, 1080, left, 1.0);
        assert!(matches!(left_ghost, Some((_, _, 42, 128, _))));
        let top_ghost = compute_snap_ghost_rect(0, 0, 1920, 1080, top, 1.0);
        assert!(matches!(top_ghost, Some((_, _, 160, 34, _))));
    }
}
