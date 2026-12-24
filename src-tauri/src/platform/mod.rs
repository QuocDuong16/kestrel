use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

#[cfg(not(target_os = "windows"))]
mod mock;
#[cfg(target_os = "windows")]
mod win;

#[cfg(not(target_os = "windows"))]
pub use mock::{
    bring_window_to_front, cancel_active_menu_loop, configure_island_window, cursor_position,
    ensure_island_topmost, execute_power_action, hide_snap_ghost_overlay, is_foreground_fullscreen,
    is_left_mouse_button_down, open_external_url, open_file_default, open_in_file_manager,
    platform_name, show_snap_ghost_overlay, suppress_sys_keymenu, trim_kestrel_process_tree,
};
#[cfg(target_os = "windows")]
pub use win::{
    bring_window_to_front, cancel_active_menu_loop, configure_island_window, cursor_position,
    ensure_island_topmost, execute_power_action, hide_snap_ghost_overlay, is_foreground_fullscreen,
    is_left_mouse_button_down, open_external_url, open_file_default, open_in_file_manager,
    platform_name, show_snap_ghost_overlay, suppress_sys_keymenu, trim_kestrel_process_tree,
};

/// Shared lean Chromium/WebView2 browser flags applied identically to every Kestrel window
/// (`island`, `dashboard`, `screenshot`) so all windows share a single low-memory WebView2
/// browser environment instead of spawning separate environments or hitting `0x8007139F`.
#[cfg(any(target_os = "windows", test))]
pub const WEBVIEW2_ADDITIONAL_ARGS: &str = "--disable-background-networking --disable-component-update --disable-domain-reliability --disable-sync --metrics-recording-only --no-default-browser-check --no-first-run --disk-cache-size=4194304 --media-cache-size=1048576 --disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,Translate,OptimizationHints,MediaRouter,DialMediaRouteProvider";

const IDLE_TRIM_COOLDOWN_MS: u64 = 45_000;
static LAST_TRIM_MS: AtomicU64 = AtomicU64::new(0);

fn unix_now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
        .unwrap_or(0)
}

/// Schedules a non-blocking working-set trim of `kestrel.exe` and its child WebView2 processes
/// after `delay`, returning freed V8/Chromium pages promptly to Windows.
/// When `force` is `false` (e.g. Island returning to Idle), calls are rate-limited to once every 45s.
pub fn schedule_memory_trim(delay: Duration, force: bool) {
    let now = unix_now_ms();
    if !force {
        let prev = LAST_TRIM_MS.load(Ordering::Relaxed);
        if now.saturating_sub(prev) < IDLE_TRIM_COOLDOWN_MS {
            return;
        }
    }
    LAST_TRIM_MS.store(now, Ordering::Relaxed);

    tauri::async_runtime::spawn(async move {
        if !delay.is_zero() {
            tokio::time::sleep(delay).await;
        }
        let _ = tokio::task::spawn_blocking(trim_kestrel_process_tree).await;
    });
}

/// Renders an anti-aliased, premultiplied 32-bit BGRA rounded-capsule image for the magnetic
/// snap-target Ghost Preview overlay (`#8DB9F0` translucent fill with crisp glowing border).
#[cfg(any(target_os = "windows", test))]
pub fn render_snap_ghost_bgra(width: u32, height: u32, radius: f32) -> Vec<u8> {
    let w = width.max(2) as usize;
    let h = height.max(2) as usize;
    let mut buf = vec![0u8; w * h * 4];

    let half_w = (w as f32) * 0.5;
    let half_h = (h as f32) * 0.5;
    let r = radius.clamp(2.0, half_w.min(half_h) - 1.0);
    let inner_w = (half_w - r - 1.0).max(0.0);
    let inner_h = (half_h - r - 1.0).max(0.0);

    // Kestrel Sky Blue (#8DB9F0)
    const SKY_R: f32 = 141.0;
    const SKY_G: f32 = 185.0;
    const SKY_B: f32 = 240.0;

    for y in 0..h {
        let py = (y as f32 + 0.5 - half_h).abs();
        for x in 0..w {
            let px = (x as f32 + 0.5 - half_w).abs();
            let qx = (px - inner_w).max(0.0);
            let qy = (py - inner_h).max(0.0);
            let sdf = (qx * qx + qy * qy).sqrt() - r;

            // Smooth 1px outer anti-aliasing.
            let coverage = (0.5 - sdf).clamp(0.0, 1.0);
            if coverage <= 0.001 {
                continue;
            }

            // Crisp 2.2px glowing border + soft translucent glass interior.
            let border_t = ((sdf + 2.4) / 1.1).clamp(0.0, 1.0);
            let alpha = (0.24 + border_t * 0.68) * coverage;

            // Brighten border slightly toward Lavender-white (#E9E8F8).
            let r_ch = SKY_R + border_t * 36.0;
            let g_ch = SKY_G + border_t * 32.0;
            let b_ch = SKY_B + border_t * 14.0;

            let idx = (y * w + x) * 4;
            // Premultiplied BGRA for Win32 UpdateLayeredWindow (AC_SRC_ALPHA).
            buf[idx] = (b_ch * alpha).round().clamp(0.0, 255.0) as u8;
            buf[idx + 1] = (g_ch * alpha).round().clamp(0.0, 255.0) as u8;
            buf[idx + 2] = (r_ch * alpha).round().clamp(0.0, 255.0) as u8;
            buf[idx + 3] = (255.0 * alpha).round().clamp(0.0, 255.0) as u8;
        }
    }

    buf
}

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

    #[test]
    fn renders_premultiplied_bgra_snap_ghost_capsule_with_transparent_corners() {
        let pixels = super::render_snap_ghost_bgra(42, 128, 21.0);
        assert_eq!(pixels.len(), 42 * 128 * 4);
        // Corner (0, 0) outside rounded capsule must be fully transparent.
        assert_eq!(pixels[3], 0);
        // Center pixel (21, 64) inside capsule must be translucent sky blue.
        let center_idx = (64 * 42 + 21) * 4;
        assert!(pixels[center_idx + 3] > 40 && pixels[center_idx + 3] < 120);
        // Border pixel near left edge (2, 64) should be brighter than interior.
        let edge_idx = (64 * 42 + 2) * 4;
        assert!(pixels[edge_idx + 3] > pixels[center_idx + 3]);
    }

    #[test]
    fn webview2_additional_args_stay_in_sync_with_tauri_conf() {
        let conf_raw = include_str!("../../tauri.conf.json");
        let parsed: Option<serde_json::Value> = serde_json::from_str(conf_raw).ok();
        let island_args = parsed.as_ref().and_then(|v| {
            v["app"]["windows"][0]["additionalBrowserArgs"]
                .as_str()
                .map(ToString::to_string)
        });
        assert_eq!(
            island_args.as_deref(),
            Some(super::WEBVIEW2_ADDITIONAL_ARGS)
        );
    }

    #[test]
    fn nsis_hooks_clean_all_kestrel_leftovers_only_on_real_uninstall() {
        let hooks = include_str!("../../nsis/hooks.nsh");
        assert!(hooks.contains("NSIS_HOOK_PREUNINSTALL"));
        assert!(hooks.contains("NSIS_HOOK_POSTUNINSTALL"));
        assert!(hooks.contains("${If} $UpdateMode <> 1"));
        assert!(hooks.contains(r#"RMDir /r "$LOCALAPPDATA\kestrel""#));
        assert!(hooks.contains(r#"RMDir /r "$LOCALAPPDATA\${BUNDLEID}""#));
        assert!(hooks.contains("StartupApproved\\Run"));
        assert!(hooks.contains(r"Software\Classes\exefile\shell\KestrelTraceInstall"));
        assert!(hooks.contains(r"Software\Classes\Msi.Package\shell\KestrelTraceInstall"));
        assert!(hooks.contains(r#"Delete "$TEMP\kestrel-*""#));
        assert!(hooks.contains("tesseract-uninstall.exe"));
        assert!(!hooks.contains("aria2c.exe"));
    }
}
