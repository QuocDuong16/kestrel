use std::sync::Mutex;

use tauri::AppHandle;
use tauri::Manager;
use tauri::Wry;
use tauri::image::Image;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri_plugin_autostart::ManagerExt;
use tracing::warn;

use crate::settings::SettingsStore;
use crate::uninstaller::PendingUninstallSession;
use crate::{capture, dashboard, island};

const TRAY_ID: &str = "kestrel-tray";
const MENU_UPDATE_AVAILABLE: &str = "update_available";
const MENU_RESUME_UNINSTALL: &str = "resume_uninstall";
const MENU_CAPTURE_SCREENSHOT: &str = "capture_screenshot";
const MENU_TOGGLE_ISLAND: &str = "toggle_island";
const MENU_RESET_ISLAND_POSITION: &str = "reset_island_position";
const MENU_OPEN_DASHBOARD: &str = "open_dashboard";
const MENU_AUTO_HIDE: &str = "toggle_auto_hide";
const MENU_AUTOSTART: &str = "toggle_autostart";
const MENU_QUIT: &str = "quit";

pub struct TrayMenuState {
    menu: Menu<Wry>,
    update_item: Mutex<Option<MenuItem<Wry>>>,
    resume_uninstall_item: Mutex<Option<MenuItem<Wry>>>,
}

/// Inserts, updates, or removes the `"Resume Leftover Scan (<AppName>)"` tray entry when an
/// interrupted uninstall session exists (e.g., after a vendor uninstaller forced a Windows reboot).
pub fn sync_pending_uninstall_item(app: &AppHandle, pending: Option<&PendingUninstallSession>) {
    let Some(state) = app.try_state::<TrayMenuState>() else {
        return;
    };
    let Ok(mut slot) = state.resume_uninstall_item.lock() else {
        return;
    };

    match pending {
        Some(session) => {
            let label = format!("Resume Leftover Scan ({})", session.app.display_name);
            if let Some(existing) = slot.as_ref() {
                let _ = existing.set_text(&label);
                return;
            }
            if let Ok(item) =
                MenuItem::with_id(app, MENU_RESUME_UNINSTALL, &label, true, None::<&str>)
                && state.menu.insert(&item, 0).is_ok()
            {
                *slot = Some(item);
            }
        }
        None => {
            if let Some(existing) = slot.take() {
                let _ = state.menu.remove(&existing);
            }
        }
    }
}

/// Inserts or updates the `"Update Available (vX.Y.Z)"` entry at the top of the System Tray menu.
pub fn show_update_available_item(app: &AppHandle, latest_version: &str) {
    let Some(state) = app.try_state::<TrayMenuState>() else {
        return;
    };
    let label = format!("Update Available (v{latest_version})");
    let Ok(mut slot) = state.update_item.lock() else {
        return;
    };

    if let Some(existing) = slot.as_ref() {
        let _ = existing.set_text(&label);
        return;
    }

    if let Ok(item) = MenuItem::with_id(app, MENU_UPDATE_AVAILABLE, &label, true, None::<&str>)
        && state.menu.insert(&item, 0).is_ok()
    {
        *slot = Some(item);
    }
}

/// Configures the persistent System Tray icon and context menu
/// (Show/Hide Island, Open Dashboard, Auto-hide when idle, Launch at Startup, Quit).
pub fn setup_tray(app: &AppHandle) -> Result<(), String> {
    let settings = app.state::<SettingsStore>().get();
    let autostart_enabled = app.autolaunch().is_enabled().unwrap_or(false);

    let toggle_label = if settings.auto_hide_when_idle {
        "Show Island"
    } else {
        "Hide Island"
    };
    let capture_label = format!("Capture Screenshot ({})", settings.capture_shortcut);
    let capture_item = MenuItem::with_id(
        app,
        MENU_CAPTURE_SCREENSHOT,
        &capture_label,
        true,
        None::<&str>,
    )
    .map_err(|err| format!("failed to create capture tray item: {err}"))?;
    let toggle_item = MenuItem::with_id(app, MENU_TOGGLE_ISLAND, toggle_label, true, None::<&str>)
        .map_err(|err| format!("failed to create toggle tray item: {err}"))?;
    let reset_position_item = MenuItem::with_id(
        app,
        MENU_RESET_ISLAND_POSITION,
        "Reset Island Position (Center)",
        true,
        None::<&str>,
    )
    .map_err(|err| format!("failed to create reset position tray item: {err}"))?;
    let open_dashboard_item = MenuItem::with_id(
        app,
        MENU_OPEN_DASHBOARD,
        "Open Dashboard",
        true,
        None::<&str>,
    )
    .map_err(|err| format!("failed to create dashboard tray item: {err}"))?;
    let sep1 = PredefinedMenuItem::separator(app)
        .map_err(|err| format!("failed to create tray separator: {err}"))?;
    let auto_hide_item = CheckMenuItem::with_id(
        app,
        MENU_AUTO_HIDE,
        "Auto-hide when idle",
        true,
        settings.auto_hide_when_idle,
        None::<&str>,
    )
    .map_err(|err| format!("failed to create auto-hide tray item: {err}"))?;
    let autostart_item = CheckMenuItem::with_id(
        app,
        MENU_AUTOSTART,
        "Launch at Startup",
        true,
        autostart_enabled,
        None::<&str>,
    )
    .map_err(|err| format!("failed to create autostart tray item: {err}"))?;
    let sep2 = PredefinedMenuItem::separator(app)
        .map_err(|err| format!("failed to create tray separator: {err}"))?;
    let quit_item = MenuItem::with_id(app, MENU_QUIT, "Quit Kestrel", true, None::<&str>)
        .map_err(|err| format!("failed to create quit tray item: {err}"))?;

    let menu = Menu::with_items(
        app,
        &[
            &capture_item,
            &toggle_item,
            &reset_position_item,
            &open_dashboard_item,
            &sep1,
            &auto_hide_item,
            &autostart_item,
            &sep2,
            &quit_item,
        ],
    )
    .map_err(|err| format!("failed to build tray menu: {err}"))?;

    app.manage(TrayMenuState {
        menu: menu.clone(),
        update_item: Mutex::new(None),
        resume_uninstall_item: Mutex::new(None),
    });

    let toggle_item_for_menu = toggle_item.clone();
    let toggle_item_for_click = toggle_item;
    let auto_hide_for_menu = auto_hide_item;
    let autostart_for_menu = autostart_item;

    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .menu(&menu)
        .tooltip("Kestrel")
        .show_menu_on_left_click(false)
        .on_menu_event(move |app_handle, event| match event.id.as_ref() {
            MENU_UPDATE_AVAILABLE => {
                dashboard::open_dashboard_async(app_handle.clone(), Some("downloads"));
            }
            MENU_RESUME_UNINSTALL => {
                dashboard::open_dashboard_async(app_handle.clone(), Some("uninstaller"));
            }
            MENU_CAPTURE_SCREENSHOT => {
                capture::start_screen_capture_async(app_handle.clone());
            }
            MENU_TOGGLE_ISLAND => match island::toggle_island_visibility(app_handle) {
                Ok(visible) => {
                    let label = if visible {
                        "Hide Island"
                    } else {
                        "Show Island"
                    };
                    let _ = toggle_item_for_menu.set_text(label);
                }
                Err(err) => warn!(error = %err, "failed to toggle island from tray menu"),
            },
            MENU_RESET_ISLAND_POSITION => {
                if let Err(err) = island::reset_island_position(app_handle) {
                    warn!(error = %err, "failed to reset island position from tray menu");
                }
            }
            MENU_OPEN_DASHBOARD => {
                dashboard::open_dashboard_async(app_handle.clone(), None);
            }
            MENU_AUTO_HIDE => {
                let store = app_handle.state::<SettingsStore>();
                let next_val = !store.get().auto_hide_when_idle;
                if let Err(err) = store.update(|s| s.auto_hide_when_idle = next_val) {
                    warn!(error = %err, "failed to save auto-hide preference");
                } else {
                    island::apply_auto_hide_setting(app_handle, next_val);
                    let _ = auto_hide_for_menu.set_checked(next_val);
                }
            }
            MENU_AUTOSTART => {
                let currently = app_handle.autolaunch().is_enabled().unwrap_or(false);
                let res = if currently {
                    app_handle.autolaunch().disable()
                } else {
                    app_handle.autolaunch().enable()
                };
                match res {
                    Ok(()) => {
                        let _ = autostart_for_menu.set_checked(!currently);
                    }
                    Err(err) => warn!(error = %err, "failed to toggle autostart from tray"),
                }
            }
            MENU_QUIT => {
                app_handle.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(move |tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let app_handle = tray.app_handle();
                match island::toggle_island_visibility(app_handle) {
                    Ok(visible) => {
                        let label = if visible {
                            "Hide Island"
                        } else {
                            "Show Island"
                        };
                        let _ = toggle_item_for_click.set_text(label);
                    }
                    Err(err) => warn!(error = %err, "failed to toggle island from tray click"),
                }
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    } else if let Ok(icon) = Image::from_bytes(include_bytes!("../icons/32x32.png")) {
        builder = builder.icon(icon);
    }

    builder
        .build(app)
        .map_err(|err| format!("failed to build tray icon: {err}"))?;

    Ok(())
}
