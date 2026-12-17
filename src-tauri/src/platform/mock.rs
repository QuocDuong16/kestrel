use std::path::Path;
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};

use tauri::WebviewWindow;
use tracing::debug;

static MOCK_FULLSCREEN: AtomicBool = AtomicBool::new(false);

pub const fn platform_name() -> &'static str {
    "linux-mock"
}

/// Non-Windows stub for `WS_EX_NOACTIVATE` / `WS_EX_TOOLWINDOW` setup so Linux development
/// and test suites run smoothly without Win32 dependencies.
pub fn configure_island_window(window: &WebviewWindow) -> Result<(), String> {
    debug!(
        label = window.label(),
        "platform/mock: skipping Win32 WS_EX_NOACTIVATE/WS_EX_TOOLWINDOW on non-Windows host"
    );
    Ok(())
}

/// Non-Windows stub for re-asserting `HWND_TOPMOST` without stealing focus.
pub fn ensure_island_topmost(_window: &WebviewWindow) {}

/// Non-Windows stub for suppressing Win32 `WM_SYSCOMMAND (SC_KEYMENU)` modal loops.
pub fn suppress_sys_keymenu(_window: &WebviewWindow) {}

/// Non-Windows stub for posting Win32 `WM_CANCELMODE` to break active modal menu loops.
pub fn cancel_active_menu_loop(_window: &WebviewWindow) {}

/// Non-Windows stub for foreground fullscreen detection.
pub fn is_foreground_fullscreen(_own_window: &WebviewWindow) -> bool {
    MOCK_FULLSCREEN.load(Ordering::Relaxed)
}

/// Non-Windows stub for global cursor polling (returns `None` so Linux keeps standard hit testing).
pub fn cursor_position() -> Option<(i32, i32)> {
    None
}

/// Non-Windows stub for left mouse button state.
pub fn is_left_mouse_button_down() -> bool {
    false
}

/// Non-Windows stub for the native magnetic snap-target Ghost Preview overlay.
pub fn show_snap_ghost_overlay(_x: i32, _y: i32, _width: u32, _height: u32, _radius: f32) {}

/// Non-Windows stub for hiding the native Ghost Preview overlay.
pub fn hide_snap_ghost_overlay() {}

/// Opens the containing directory using `xdg-open` on Linux.
pub fn open_in_file_manager(path: &Path) -> Result<(), String> {
    let target = if path.is_dir() {
        path
    } else if let Some(parent) = path.parent().filter(|p| p.exists()) {
        parent
    } else {
        return Err(format!("path does not exist: {}", path.display()));
    };

    Command::new("xdg-open")
        .arg(target)
        .spawn()
        .map(|_| ())
        .map_err(|err| format!("failed to launch xdg-open: {err}"))
}

/// Opens a downloaded file with the host default application via `xdg-open` on non-Windows hosts.
pub fn open_file_default(path: &Path) -> Result<(), String> {
    if !path.is_file() {
        return Err(format!("file does not exist on disk: {}", path.display()));
    }
    Command::new("xdg-open")
        .arg(path)
        .spawn()
        .map(|_| ())
        .map_err(|err| format!("failed to launch xdg-open: {err}"))
}

/// Opens an HTTPS URL using `xdg-open` on non-Windows hosts.
pub fn open_external_url(url: &str) -> Result<(), String> {
    if !url.starts_with("https://") {
        return Err("only https:// URLs may be opened externally".to_string());
    }
    Command::new("xdg-open")
        .arg(url)
        .spawn()
        .map(|_| ())
        .map_err(|err| format!("failed to launch browser via xdg-open: {err}"))
}

/// Brings a Kestrel window to the front on non-Windows hosts.
pub fn bring_window_to_front(window: &WebviewWindow) {
    let _ = window.unminimize();
    let _ = window.show();
    let _ = window.set_focus();
}

/// Non-Windows no-op stub for Win32 `K32EmptyWorkingSet` process-tree memory trimming.
pub fn trim_kestrel_process_tree() -> usize {
    0
}

/// Non-Windows safe stub for post-download power actions (`sleep` / `shutdown`).
pub fn execute_power_action(action: &str) -> Result<(), String> {
    debug!(
        action,
        "platform/mock: simulated post-download power action on non-Windows host"
    );
    Ok(())
}

#[cfg(test)]
pub fn set_mock_fullscreen(active: bool) {
    MOCK_FULLSCREEN.store(active, Ordering::Relaxed);
}

#[cfg(test)]
mod tests {
    use super::{MOCK_FULLSCREEN, platform_name, set_mock_fullscreen};
    use std::sync::atomic::Ordering;

    #[test]
    fn mock_platform_reports_expected_name_and_state() {
        assert_eq!(platform_name(), "linux-mock");
        set_mock_fullscreen(true);
        assert!(MOCK_FULLSCREEN.load(Ordering::Relaxed));
        set_mock_fullscreen(false);
        assert!(!MOCK_FULLSCREEN.load(Ordering::Relaxed));
    }
}
