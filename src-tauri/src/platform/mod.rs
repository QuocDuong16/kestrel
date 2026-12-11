#[cfg(not(target_os = "windows"))]
mod mock;
#[cfg(target_os = "windows")]
mod win;

#[cfg(not(target_os = "windows"))]
pub use mock::{
    bring_window_to_front, configure_island_window, cursor_position, ensure_island_topmost,
    is_foreground_fullscreen, open_external_url, open_file_default, open_in_file_manager,
    platform_name,
};
#[cfg(target_os = "windows")]
pub use win::{
    bring_window_to_front, configure_island_window, cursor_position, ensure_island_topmost,
    is_foreground_fullscreen, open_external_url, open_file_default, open_in_file_manager,
    platform_name,
};

/// Axis-aligned rectangle in physical screen coordinates.
#[cfg(any(target_os = "windows", test))]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ScreenRect {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

#[cfg(any(target_os = "windows", test))]
impl ScreenRect {
    pub const fn is_non_empty(self) -> bool {
        self.right > self.left && self.bottom > self.top
    }
}

/// Returns true if `window` covers the entire `monitor` area (borderless or exclusive fullscreen).
#[cfg(any(target_os = "windows", test))]
pub const fn is_rect_covering_monitor(window: ScreenRect, monitor: ScreenRect) -> bool {
    if !window.is_non_empty() || !monitor.is_non_empty() {
        return false;
    }

    window.left <= monitor.left
        && window.top <= monitor.top
        && window.right >= monitor.right
        && window.bottom >= monitor.bottom
}

/// Win32 `WS_CAPTION` (`0x00C0_0000`) and `WS_THICKFRAME` (`0x0004_0000`) bitmasks.
#[cfg(any(target_os = "windows", test))]
pub const WIN32_WS_CAPTION: u32 = 0x00C0_0000;
#[cfg(any(target_os = "windows", test))]
pub const WIN32_WS_THICKFRAME: u32 = 0x0004_0000;

/// Returns `true` when a foreground window covering the monitor is actually a normal maximized
/// framed desktop app (e.g. Chrome/VS Code/Explorer when Windows "Auto-hide taskbar" is enabled),
/// rather than a genuine borderless/exclusive fullscreen video or game.
#[cfg(any(target_os = "windows", test))]
pub const fn is_normal_maximized_framed_window(style: u32, is_zoomed: bool) -> bool {
    if !is_zoomed {
        return false;
    }
    let has_caption = (style & WIN32_WS_CAPTION) == WIN32_WS_CAPTION;
    let has_thickframe = (style & WIN32_WS_THICKFRAME) != 0;
    has_caption || has_thickframe
}

/// Windows desktop shell / system overlay window classes that may span the monitor but are never fullscreen apps.
#[cfg(any(target_os = "windows", test))]
pub fn is_ignored_shell_class(class_name: &str) -> bool {
    matches!(
        class_name,
        "Progman"
            | "WorkerW"
            | "Shell_TrayWnd"
            | "Shell_SecondaryTrayWnd"
            | "NotifyIconOverflowWindow"
            | "TopLevelWindowForOverflowXamlIsland"
            | "MultitaskingViewFrame"
            | "XamlExplorerHostIslandWindow"
            | "Windows.UI.Core.CoreWindow"
            | "ForegroundStaging"
            | "ApplicationManager_DesktopShellWindow"
            | "TaskListThumbnailWnd"
            | "Shell_InputSwitchTopLevelWindow"
            | "SearchHost"
    )
}

/// Normalizes a filesystem path into Windows Explorer's backslash format without verbatim `\\?\` prefixes.
#[cfg(any(target_os = "windows", test))]
pub fn normalize_windows_explorer_path(raw: &str) -> String {
    let mut normalized = raw.trim().replace('/', "\\");
    if let Some(stripped) = normalized.strip_prefix(r"\\?\UNC\") {
        normalized = format!(r"\\{stripped}");
    } else if let Some(stripped) = normalized.strip_prefix(r"\\?\") {
        normalized = stripped.to_string();
    }
    while normalized.len() > 3 && normalized.ends_with('\\') {
        normalized.pop();
    }
    normalized
}

#[cfg(test)]
mod tests {
    use super::{
        ScreenRect, WIN32_WS_CAPTION, WIN32_WS_THICKFRAME, is_ignored_shell_class,
        is_normal_maximized_framed_window, is_rect_covering_monitor,
        normalize_windows_explorer_path,
    };

    #[test]
    fn detects_exact_and_overscan_fullscreen_rects() {
        let monitor = ScreenRect {
            left: 0,
            top: 0,
            right: 1920,
            bottom: 1080,
        };
        assert!(is_rect_covering_monitor(monitor, monitor));

        let borderless = ScreenRect {
            left: -1,
            top: -1,
            right: 1921,
            bottom: 1081,
        };
        assert!(is_rect_covering_monitor(borderless, monitor));
    }

    #[test]
    fn ignores_maximized_window_with_taskbar_gap() {
        let monitor = ScreenRect {
            left: 0,
            top: 0,
            right: 1920,
            bottom: 1080,
        };
        let maximized_with_taskbar = ScreenRect {
            left: 0,
            top: 0,
            right: 1920,
            bottom: 1040,
        };
        assert!(!is_rect_covering_monitor(maximized_with_taskbar, monitor));
    }

    #[test]
    fn ignores_empty_rects() {
        let empty = ScreenRect {
            left: 0,
            top: 0,
            right: 0,
            bottom: 0,
        };
        let monitor = ScreenRect {
            left: 0,
            top: 0,
            right: 1920,
            bottom: 1080,
        };
        assert!(!is_rect_covering_monitor(empty, monitor));
        assert!(!is_rect_covering_monitor(monitor, empty));
    }

    #[test]
    fn filters_windows_desktop_shell_classes() {
        assert!(is_ignored_shell_class("Progman"));
        assert!(is_ignored_shell_class("WorkerW"));
        assert!(is_ignored_shell_class("Shell_TrayWnd"));
        assert!(is_ignored_shell_class("MultitaskingViewFrame"));
        assert!(is_ignored_shell_class("XamlExplorerHostIslandWindow"));
        assert!(is_ignored_shell_class("Windows.UI.Core.CoreWindow"));
        assert!(!is_ignored_shell_class("Chrome_WidgetWin_1"));
        assert!(!is_ignored_shell_class("UnrealWindow"));
    }

    #[test]
    fn distinguishes_maximized_app_on_autohide_taskbar_from_real_fullscreen() {
        // Normal Maximized Chrome/VS Code on auto-hide taskbar has WS_CAPTION | WS_THICKFRAME + IsZoomed
        assert!(is_normal_maximized_framed_window(
            WIN32_WS_CAPTION | WIN32_WS_THICKFRAME,
            true
        ));
        // Chrome F11 / YouTube fullscreen strips WS_CAPTION/WS_THICKFRAME and/or is not zoomed
        assert!(!is_normal_maximized_framed_window(0x8000_0000, false));
        assert!(!is_normal_maximized_framed_window(0x8000_0000, true));
        assert!(!is_normal_maximized_framed_window(WIN32_WS_CAPTION, false));
    }

    #[test]
    fn normalizes_aria2_forward_slashes_and_verbatim_prefixes_for_explorer() {
        assert_eq!(
            normalize_windows_explorer_path("C:/Users/niand/Downloads/Kestrel_0.1.2_x64-setup.exe"),
            r"C:\Users\niand\Downloads\Kestrel_0.1.2_x64-setup.exe"
        );
        assert_eq!(
            normalize_windows_explorer_path(r"\\?\C:\Users\niand\My Downloads\file.zip"),
            r"C:\Users\niand\My Downloads\file.zip"
        );
        assert_eq!(
            normalize_windows_explorer_path("C:/Users/niand/Downloads/"),
            r"C:\Users\niand\Downloads"
        );
        assert_eq!(normalize_windows_explorer_path("C:\\"), r"C:\");
    }
}
