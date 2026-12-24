mod capture;
mod cleaner;
mod commands;
mod dashboard;
mod download;
mod health;
mod hud;
mod island;
mod island_drop;
mod media;
mod platform;
mod settings;
mod shelf;
mod state;
mod telemetry;
mod tray;
mod uninstaller;
mod updater;

use tauri::{Manager, RunEvent};
use tauri_plugin_autostart::MacosLauncher;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};
use tracing::{error, info, warn};
use tracing_subscriber::EnvFilter;

use crate::capture::CaptureSessionState;
use crate::download::DownloadManager;
use crate::health::HealthCheckState;
use crate::settings::SettingsStore;
use crate::shelf::ShelfStore;
use crate::state::AppState;
use crate::updater::UpdaterState;

fn init_tracing() {
    let filter = EnvFilter::try_from_default_env()
        .unwrap_or_else(|_| EnvFilter::new("kestrel=info,kestrel_lib=info"));
    let _ = tracing_subscriber::fmt()
        .with_env_filter(filter)
        .with_target(false)
        .try_init();
}

/// Checks whether this process was spawned as a short-lived elevated UAC cleanup helper
/// (`kestrel.exe --elevated-cleanup <request.json> <output.json>`). When matched, executes the
/// 3-layer safe cleanup immediately without booting Tauri, WebView2, or the single-instance lock.
pub fn try_run_cli_worker() -> Option<i32> {
    let args: Vec<String> = std::env::args().collect();
    if let Some((req_path, out_path)) = uninstaller::safety::parse_elevated_cleanup_args(&args) {
        return Some(uninstaller::run_elevated_worker_job(&req_path, &out_path));
    }
    if let Some((app_name, out_path)) =
        uninstaller::safety::parse_elevated_restore_point_args(&args)
    {
        return Some(uninstaller::run_elevated_restore_point_job(
            &app_name, &out_path,
        ));
    }
    if let Some((req_path, out_path)) = cleaner::rules::parse_elevated_cleaner_args(&args) {
        return Some(cleaner::run_elevated_cleaner_job(&req_path, &out_path));
    }
    if let Some(out_path) = cleaner::rules::parse_elevated_cleaner_scan_args(&args) {
        return Some(cleaner::run_elevated_cleaner_scan_job(&out_path));
    }
    if let Some((req_path, out_path)) = health::rules::parse_elevated_startup_args(&args) {
        return Some(health::run_elevated_startup_job(&req_path, &out_path));
    }
    if let Some((drive_letter, snap_path, prog_path, err_path)) =
        cleaner::disk::parse_elevated_disk_scan_args(&args)
    {
        return Some(cleaner::disk::run_elevated_disk_scan_job(
            &drive_letter,
            &snap_path,
            &prog_path,
            &err_path,
        ));
    }
    None
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    init_tracing();

    let settings_store = SettingsStore::load_default();
    let initial_settings = settings_store.get();

    let download_manager = match DownloadManager::new(
        initial_settings.default_download_dir.as_deref(),
        initial_settings.download_connections,
        initial_settings.auto_categorize_downloads,
    ) {
        Ok(manager) => {
            manager.set_speed_limit_bps(initial_settings.download_speed_limit_bps);
            manager.set_max_concurrent(initial_settings.max_concurrent_downloads);
            manager
        }
        Err(err) => {
            error!(error = %err, "failed to initialize Kestrel download manager");
            return;
        }
    };

    let manager_for_setup = download_manager.clone();
    let capture_state = CaptureSessionState::default();
    let capture_state_for_setup = capture_state.clone();
    let shortcut_combo = initial_settings.global_shortcut.clone();
    let capture_shortcut_combo = initial_settings.capture_shortcut.clone();
    let initial_auto_hide = initial_settings.auto_hide_when_idle;
    let initial_island_position = initial_settings.island_position;
    let initial_context_menu_trace = initial_settings.context_menu_trace_enabled;
    let initial_language = initial_settings.language.clone();

    let app_result = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if let Some(installer_path) = uninstaller::trace::parse_trace_install_cli_arg(&args) {
                uninstaller::trace::launch_context_menu_trace(app.clone(), installer_path);
                return;
            }
            info!("second Kestrel instance requested; focusing Dashboard instead");
            dashboard::open_dashboard_async(app.clone(), None);
        }))
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            Some(vec!["--autostart"]),
        ))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(|app, shortcut, event| {
                    if event.state == ShortcutState::Pressed {
                        let capture_combo = app.state::<SettingsStore>().get().capture_shortcut;
                        let is_capture = capture_combo
                            .parse::<Shortcut>()
                            .is_ok_and(|parsed| parsed == *shortcut);
                        if is_capture {
                            capture::start_screen_capture_async(app.clone());
                        } else {
                            island::trigger_global_shortcut_toggle(app);
                        }
                    }
                })
                .build(),
        )
        .manage(AppState::default())
        .manage(cleaner::disk::DiskAnalyzerState::default())
        .manage(uninstaller::trace::InstallMonitorState::default())
        .manage(capture_state)
        .manage(capture::recorder::ScreenRecorderState::default())
        .manage(HealthCheckState::default())
        .manage(ShelfStore::default())
        .manage(UpdaterState::default())
        .manage(settings_store)
        .manage(download_manager)
        .invoke_handler(tauri::generate_handler![
            commands::open_dashboard,
            commands::open_media_download_options,
            commands::take_pending_download_prefill,
            commands::resolve_media_url,
            commands::set_island_expanded,
            commands::set_island_mode,
            commands::set_island_ignore_cursor,
            commands::set_island_toast_active,
            commands::toggle_island_visibility,
            commands::get_island_position,
            commands::start_island_drag,
            commands::begin_island_drag,
            commands::finish_island_drag,
            commands::set_island_position,
            commands::reset_island_position,
            commands::get_system_status,
            commands::get_app_settings,
            commands::set_app_theme,
            commands::set_island_theme,
            commands::set_auto_hide_when_idle,
            commands::set_autostart_enabled,
            commands::get_downloads_snapshot,
            commands::get_download_details,
            commands::get_bridge_info,
            commands::regenerate_bridge_token,
            commands::add_download,
            commands::stage_download_intercept,
            commands::get_pending_intercepts,
            commands::confirm_intercept_download,
            commands::open_intercept_in_dashboard,
            commands::dismiss_intercept_download,
            commands::pause_download,
            commands::resume_download,
            commands::cancel_download,
            commands::refresh_download_url,
            commands::arm_download_url_refresh,
            commands::cancel_download_url_refresh,
            commands::get_pending_url_refresh,
            commands::clear_completed_downloads,
            commands::open_download_folder,
            commands::open_downloaded_file,
            commands::delete_downloaded_file,
            commands::open_chrome_extension_download,
            commands::pick_download_folder,
            commands::get_ffmpeg_status,
            commands::install_ffmpeg,
            commands::remove_ffmpeg,
            commands::get_media_status,
            commands::control_media_play_pause,
            commands::control_media_seek,
            commands::control_media_seek_to_live,
            commands::control_media_next,
            commands::control_media_previous,
            commands::list_installed_apps,
            commands::list_store_apps,
            commands::scan_broken_shortcuts,
            commands::cleanup_broken_shortcuts,
            commands::check_running_processes,
            commands::close_running_processes,
            commands::create_pre_uninstall_restore_point,
            commands::list_pending_uninstall_sessions,
            commands::save_pending_uninstall_session,
            commands::clear_pending_uninstall_session,
            commands::open_app_install_folder,
            commands::check_msi_health,
            commands::run_native_uninstaller,
            commands::scan_app_leftovers,
            commands::execute_leftover_cleanup,
            commands::get_cached_update_info,
            commands::check_for_updates,
            commands::install_update,
            commands::get_whats_new_notice,
            commands::dismiss_whats_new_notice,
            commands::get_system_glance,
            commands::list_shelf_items,
            commands::add_shelf_paths,
            commands::add_shelf_text,
            commands::add_shelf_image,
            commands::remove_shelf_item,
            commands::clear_shelf,
            commands::start_shelf_drag,
            commands::copy_shelf_items,
            commands::convert_shelf_items,
            commands::open_shelf_item_folder,
            commands::run_pc_boost,
            commands::get_system_drive_info,
            commands::scan_deep_cleanup,
            commands::scan_deep_cleanup_elevated,
            commands::execute_deep_cleanup,
            commands::close_and_clean_target,
            commands::scan_dev_projects,
            commands::scan_large_files,
            commands::trash_cleaner_paths,
            commands::reveal_cleaner_path,
            commands::list_running_apps,
            commands::end_running_app,
            commands::list_disk_volumes,
            commands::scan_disk_space,
            commands::cancel_disk_scan,
            commands::get_disk_children,
            commands::get_disk_treemap,
            commands::search_disk_files,
            commands::find_disk_duplicates,
            commands::export_disk_csv,
            commands::trash_disk_paths,
            commands::clear_disk_scan_cache,
            commands::get_recycle_bin_info,
            commands::empty_recycle_bin_now,
            commands::pick_workspace_folder,
            commands::set_smart_boost_settings,
            commands::set_download_connections,
            commands::set_auto_categorize_downloads,
            commands::set_download_speed_limit,
            commands::set_max_concurrent_downloads,
            commands::add_batch_downloads,
            commands::get_post_download_action,
            commands::set_post_download_action,
            commands::cancel_post_download_action,
            commands::compute_download_checksum,
            commands::get_last_health_report,
            commands::run_health_check,
            commands::cancel_health_check,
            commands::execute_health_optimize,
            commands::toggle_startup_app,
            commands::open_windows_security,
            commands::clean_usage_traces,
            commands::close_browsers_and_clean_traces,
            commands::start_screen_capture,
            commands::get_active_capture_frame,
            commands::get_capture_frame_bytes,
            commands::reveal_capture_overlay,
            commands::cancel_screen_capture,
            commands::copy_capture_to_clipboard,
            commands::save_capture_png,
            commands::save_capture_png_as,
            commands::send_capture_to_shelf,
            commands::ocr_capture_region,
            commands::get_ocr_pack_status,
            commands::install_vietnamese_ocr_pack,
            commands::remove_vietnamese_ocr_pack,
            commands::pin_capture_to_screen,
            commands::decode_capture_qr,
            commands::copy_capture_color,
            commands::open_external_url,
            commands::start_region_recording,
            commands::stop_screen_recording,
            commands::get_recording_status,
            commands::open_capture_file_location,
            commands::set_capture_shortcut,
            commands::pick_capture_save_folder,
            commands::get_system_audio_snapshot,
            commands::set_system_volume,
            commands::toggle_system_mute,
            commands::get_privacy_snapshot,
            commands::toggle_mic_mute,
            commands::set_app_language,
            commands::set_context_menu_trace_enabled,
            commands::set_onboarding_completed,
            commands::pick_installer_file,
            commands::get_active_trace_status,
            commands::start_install_trace,
            commands::finish_install_trace,
            commands::cancel_install_trace,
            commands::list_traced_programs,
            commands::update_traced_program_items,
            commands::delete_traced_program,
            commands::export_traced_program_json,
            commands::import_traced_program_json,
            commands::scan_traced_leftovers,
        ])
        .setup(move |app| {
            let handle = app.handle();
            island::initialize_island(handle, initial_auto_hide, initial_island_position)?;
            tray::setup_tray(handle)?;
            let pending_uninstalls = uninstaller::sessions::list_pending_sessions();
            if let Some(first_pending) = pending_uninstalls.first() {
                tray::sync_pending_uninstall_item(handle, Some(first_pending));
                info!(
                    app = %first_pending.app.display_name,
                    "detected interrupted uninstall session across restart/reboot"
                );
            }
            island::spawn_fullscreen_watcher(handle.clone());
            island::spawn_cursor_interaction_watcher(handle.clone());
            media::spawn_media_watcher(handle.clone());
            hud::spawn_hud_watcher(handle.clone());
            cleaner::smart_boost::spawn_smart_boost_watcher(handle.clone());

            if let Err(err) = handle.global_shortcut().register(shortcut_combo.as_str()) {
                warn!(
                    shortcut = %shortcut_combo,
                    error = %err,
                    "could not register global shortcut; continuing without hotkey"
                );
            } else {
                info!(shortcut = %shortcut_combo, "registered global shortcut for Dynamic Island");
            }

            if capture_shortcut_combo != shortcut_combo {
                if let Err(err) = handle
                    .global_shortcut()
                    .register(capture_shortcut_combo.as_str())
                {
                    warn!(
                        shortcut = %capture_shortcut_combo,
                        error = %err,
                        "could not register screen capture shortcut; continuing without hotkey"
                    );
                } else {
                    info!(shortcut = %capture_shortcut_combo, "registered global shortcut for Kestrel Capture");
                }
            }

            download::server::spawn_bridge_server(manager_for_setup.clone(), capture_state_for_setup);
            manager_for_setup.start_services(handle.clone());
            updater::spawn_startup_update_check(handle.clone());
            platform::schedule_memory_trim(std::time::Duration::from_secs(5), true);

            if let Err(err) = uninstaller::trace::sync_context_menu(
                initial_context_menu_trace,
                &initial_language,
            ) {
                warn!(error = %err, "failed to sync Windows Explorer context menu registration");
            }

            if let Some(installer_path) =
                uninstaller::trace::parse_trace_install_cli_arg(std::env::args())
            {
                let handle_for_trace = handle.clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(std::time::Duration::from_millis(450)).await;
                    uninstaller::trace::launch_context_menu_trace(
                        handle_for_trace,
                        installer_path,
                    );
                });
            }

            info!(
                platform = platform::platform_name(),
                version = env!("CARGO_PKG_VERSION"),
                event = download::DOWNLOADS_PROGRESS_EVENT,
                "Kestrel shell, media controls, download engine, and deep uninstaller initialized"
            );
            Ok(())
        })
        .build(tauri::generate_context!());

    match app_result {
        Ok(app) => {
            app.run(|app_handle, event| {
                if matches!(event, RunEvent::Exit) {
                    let _ = app_handle
                        .state::<uninstaller::trace::InstallMonitorState>()
                        .cancel(None);
                    app_handle.state::<DownloadManager>().shutdown();
                }
            });
        }
        Err(err) => {
            error!(error = %err, "Kestrel exited with a Tauri runtime error");
        }
    }
}
