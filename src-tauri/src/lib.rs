mod commands;
mod dashboard;
mod download;
mod island;
mod platform;
mod state;
mod tray;
mod uninstaller;

use tauri::{Manager, RunEvent};
use tracing::{error, info};
use tracing_subscriber::EnvFilter;

use crate::download::DownloadManager;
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

    let download_manager = match DownloadManager::new() {
        Ok(manager) => manager,
        Err(err) => {
            error!(error = %err, "failed to initialize Kestrel download manager");
            return;
        }
    };

    let manager_for_setup = download_manager.clone();

    let app_result = tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .manage(AppState::default())
        .manage(download_manager)
        .invoke_handler(tauri::generate_handler![
            commands::open_dashboard,
            commands::set_island_expanded,
            commands::set_island_mode,
            commands::toggle_island_visibility,
            commands::get_system_status,
            commands::get_downloads_snapshot,
            commands::get_bridge_info,
            commands::regenerate_bridge_token,
            commands::add_download,
            commands::pause_download,
            commands::resume_download,
            commands::cancel_download,
            commands::open_download_folder,
            commands::get_ffmpeg_status,
            commands::install_ffmpeg,
            commands::list_installed_apps,
            commands::run_native_uninstaller,
            commands::scan_app_leftovers,
            commands::execute_leftover_cleanup,
        ])
        .setup(move |app| {
            let handle = app.handle();
            island::initialize_island(handle)?;
            tray::setup_tray(handle)?;
            island::spawn_fullscreen_watcher(handle.clone());

            download::server::spawn_bridge_server(manager_for_setup.clone());
            manager_for_setup.start_services(handle.clone());

            info!(
                platform = platform::platform_name(),
                version = env!("CARGO_PKG_VERSION"),
                event = download::DOWNLOADS_PROGRESS_EVENT,
                "Kestrel shell and download engine initialized"
            );
            Ok(())
        })
        .build(tauri::generate_context!());

    match app_result {
        Ok(app) => {
            app.run(|app_handle, event| {
                if matches!(event, RunEvent::Exit) {
                    app_handle.state::<DownloadManager>().shutdown();
                }
            });
        }
        Err(err) => {
            error!(error = %err, "Kestrel exited with a Tauri runtime error");
        }
    }
}
