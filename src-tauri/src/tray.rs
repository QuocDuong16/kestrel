use tauri::AppHandle;
use tauri::image::Image;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tracing::warn;

use crate::{dashboard, island};

const TRAY_ID: &str = "kestrel-tray";
const MENU_TOGGLE_ISLAND: &str = "toggle_island";
const MENU_OPEN_DASHBOARD: &str = "open_dashboard";
const MENU_QUIT: &str = "quit";

/// Configures the persistent System Tray icon and context menu
/// (Show/Hide Island, Open Dashboard, Quit).
pub fn setup_tray(app: &AppHandle) -> Result<(), String> {
    let toggle_item = MenuItem::with_id(app, MENU_TOGGLE_ISLAND, "Hide Island", true, None::<&str>)
        .map_err(|err| format!("failed to create toggle tray item: {err}"))?;
    let open_dashboard_item = MenuItem::with_id(
        app,
        MENU_OPEN_DASHBOARD,
        "Open Dashboard",
        true,
        None::<&str>,
    )
    .map_err(|err| format!("failed to create dashboard tray item: {err}"))?;
    let separator = PredefinedMenuItem::separator(app)
        .map_err(|err| format!("failed to create tray separator: {err}"))?;
    let quit_item = MenuItem::with_id(app, MENU_QUIT, "Quit Kestrel", true, None::<&str>)
        .map_err(|err| format!("failed to create quit tray item: {err}"))?;

    let menu = Menu::with_items(
        app,
        &[&toggle_item, &open_dashboard_item, &separator, &quit_item],
    )
    .map_err(|err| format!("failed to build tray menu: {err}"))?;

    let toggle_item_for_menu = toggle_item.clone();
    let toggle_item_for_click = toggle_item;

    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .menu(&menu)
        .tooltip("Kestrel")
        .show_menu_on_left_click(false)
        .on_menu_event(move |app_handle, event| match event.id.as_ref() {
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
            MENU_OPEN_DASHBOARD => {
                if let Err(err) = dashboard::open_dashboard(app_handle, None) {
                    warn!(error = %err, "failed to open dashboard from tray menu");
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
