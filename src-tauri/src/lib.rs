mod commands;
mod dashboard;
mod island;
mod platform;
mod state;
mod tray;

use tracing::{error, info};
use tracing_subscriber::EnvFilter;

use crate::state::AppState;

fn init_tracing() {
    let filter = EnvFilter::try_from_default_env()
        .unwrap_or_else(|_| EnvFilter::new("kestrel=info,kestrel_lib=info"));
    let _ = tracing_subscriber::fmt()
        .with_env_filter(filter)
        .with_target(false)
        .try_init();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    init_tracing();

    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .manage(AppState::default())
        .invoke_handler(tauri::generate_handler![
            commands::open_dashboard,
            commands::set_island_expanded,
            commands::toggle_island_visibility,
            commands::get_system_status,
        ])
        .setup(|app| {
            let handle = app.handle();
            island::initialize_island(handle)?;
            tray::setup_tray(handle)?;
            island::spawn_fullscreen_watcher(handle.clone());
            info!(
                platform = platform::platform_name(),
                version = env!("CARGO_PKG_VERSION"),
                "Kestrel Phase 1 shell initialized"
            );
            Ok(())
        });

    if let Err(err) = builder.run(tauri::generate_context!()) {
        error!(error = %err, "Kestrel exited with a Tauri runtime error");
    }
}
