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

/// Non-Windows stub for foreground fullscreen detection.
pub fn is_foreground_fullscreen(_own_window: &WebviewWindow) -> bool {
    MOCK_FULLSCREEN.load(Ordering::Relaxed)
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
