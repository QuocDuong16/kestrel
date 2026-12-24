pub mod filter;
pub mod store;
pub mod types;

#[cfg(not(target_os = "windows"))]
mod mock;
#[cfg(target_os = "windows")]
mod win;

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use tauri::{AppHandle, Emitter, Manager};
use tracing::{info, warn};
use uuid::Uuid;

#[cfg(not(target_os = "windows"))]
use mock as platform;
#[cfg(target_os = "windows")]
use win as platform;

pub use store::{
    delete_traced_program, export_traced_program_json, import_traced_program_json,
    list_traced_programs, update_traced_program_items,
};
pub use types::{
    TRACE_PROGRESS_EVENT, TraceMode, TraceStartRequest, TraceStatusSnapshot, TracedFileEntry,
    TracedProgram, TracedRegistryEntry,
};

use self::filter::{
    build_traced_leftover_scan, derive_app_name_from_installer, infer_common_install_dir,
    match_installed_app_by_paths,
};
use crate::state::AppState;
use crate::uninstaller::types::{InstalledApp, LeftoverScanResult, RegistryHive, ScanMode};

pub const TRACE_INSTALL_CLI_FLAG: &str = "--trace-install";

/// Parses `--trace-install <installer_path>` from process / single-instance CLI arguments.
pub fn parse_trace_install_cli_arg<I, S>(args: I) -> Option<String>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    let mut iter = args.into_iter();
    while let Some(arg) = iter.next() {
        if arg.as_ref().trim() == TRACE_INSTALL_CLI_FLAG {
            let raw = iter.next()?;
            let trimmed = raw.as_ref().trim().trim_matches('"');
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }
    None
}

/// Registers or removes the Windows Explorer right-click verb ("Install & Trace with Kestrel")
/// for `.exe` and `.msi` installers under `HKCU\Software\Classes`.
pub fn sync_context_menu(enabled: bool, language: &str) -> Result<(), String> {
    platform::set_shell_context_menu(enabled, language)
}

/// Immediately starts Installation Monitor tracing and launches `installer_path` in 1-click mode
/// (triggered from the Windows Explorer right-click context menu), waking Dynamic Island cleanly.
pub fn launch_context_menu_trace(app: AppHandle, installer_path: String) {
    info!(installer = %installer_path, "launching 1-click context-menu Install & Trace");
    tauri::async_runtime::spawn_blocking(move || {
        let monitor = app.state::<InstallMonitorState>().inner().clone();
        match monitor.start(
            Some(app.clone()),
            TraceStartRequest {
                mode: TraceMode::Installer,
                installer_path: Some(installer_path),
                custom_name: None,
                extra_drives: Vec::new(),
            },
        ) {
            Ok(_) => {
                app.state::<AppState>().set_has_active_toast(true);
            }
            Err(err) => {
                warn!(error = %err, "context-menu Install & Trace failed");
                let _ = app.emit(
                    "island:capture-notice",
                    serde_json::json!({
                        "title": err,
                        "openShelf": false
                    }),
                );
            }
        }
    });
}

struct ActiveSession {
    session_id: String,
    app_name: String,
    installer_path: Option<String>,
    mode: TraceMode,
    started_at_ms: u64,
    emitter_stop: Arc<AtomicBool>,
    platform_trace: platform::ActivePlatformTrace,
}

impl ActiveSession {
    fn snapshot(&self) -> TraceStatusSnapshot {
        let now = now_ms();
        let elapsed_secs = now.saturating_sub(self.started_at_ms) / 1_000;
        let (files_detected, dirs_detected) = self.platform_trace.counts();
        TraceStatusSnapshot {
            active: true,
            session_id: Some(self.session_id.clone()),
            app_name: self.app_name.clone(),
            installer_path: self.installer_path.clone(),
            mode: self.mode,
            started_at_ms: self.started_at_ms,
            elapsed_secs,
            files_detected,
            dirs_detected,
            watched_roots: self.platform_trace.watched_roots(),
            installer_exited: self.platform_trace.installer_exited(),
        }
    }
}

/// Managed Tauri state tracking at most one active Installation Monitor session.
#[derive(Clone, Default)]
pub struct InstallMonitorState {
    active: Arc<Mutex<Option<ActiveSession>>>,
}

impl InstallMonitorState {
    pub fn status(&self) -> TraceStatusSnapshot {
        let Ok(guard) = self.active.lock() else {
            return TraceStatusSnapshot::default();
        };
        guard
            .as_ref()
            .map(ActiveSession::snapshot)
            .unwrap_or_default()
    }

    pub fn start(
        &self,
        app: Option<AppHandle>,
        request: TraceStartRequest,
    ) -> Result<TraceStatusSnapshot, String> {
        let installer_path = request
            .installer_path
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned);

        if request.mode == TraceMode::Installer && installer_path.is_none() {
            return Err("Please select an .exe or .msi installer file first".to_string());
        }

        let app_name = request
            .custom_name
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned)
            .or_else(|| {
                installer_path
                    .as_deref()
                    .map(derive_app_name_from_installer)
            })
            .unwrap_or_else(|| "Traced Application".to_string());

        // Ensure no other session is running before doing snapshot work.
        {
            let guard = self
                .active
                .lock()
                .map_err(|_| "Install monitor state lock poisoned".to_string())?;
            if guard.is_some() {
                return Err(
                    "An installation trace is already active. Finish or cancel it first."
                        .to_string(),
                );
            }
        }

        let platform_trace =
            platform::ActivePlatformTrace::start(&request.extra_drives, installer_path.as_deref())?;
        let session_id = Uuid::new_v4().to_string();
        let started_at_ms = now_ms();
        let emitter_stop = Arc::new(AtomicBool::new(false));

        let session = ActiveSession {
            session_id,
            app_name,
            installer_path,
            mode: request.mode,
            started_at_ms,
            emitter_stop: Arc::clone(&emitter_stop),
            platform_trace,
        };
        let snapshot = session.snapshot();

        {
            let mut guard = self
                .active
                .lock()
                .map_err(|_| "Install monitor state lock poisoned".to_string())?;
            if guard.is_some() {
                session.platform_trace.stop_without_saving();
                return Err(
                    "An installation trace is already active. Finish or cancel it first."
                        .to_string(),
                );
            }
            *guard = Some(session);
        }

        if let Some(app_handle) = app {
            let _ = app_handle.emit(TRACE_PROGRESS_EVENT, &snapshot);
            let state_clone = self.clone();
            let stop_c = emitter_stop;
            let _ = thread::Builder::new()
                .name("kestrel-trace-emit".to_string())
                .spawn(move || {
                    while !stop_c.load(Ordering::Relaxed) {
                        thread::sleep(Duration::from_millis(850));
                        if stop_c.load(Ordering::Relaxed) {
                            break;
                        }
                        let snap = state_clone.status();
                        let _ = app_handle.emit(TRACE_PROGRESS_EVENT, &snap);
                        if !snap.active {
                            break;
                        }
                    }
                });
        }

        Ok(snapshot)
    }

    pub fn finish(&self, app: Option<&AppHandle>) -> Result<TracedProgram, String> {
        let session = {
            let mut guard = self
                .active
                .lock()
                .map_err(|_| "Install monitor state lock poisoned".to_string())?;
            guard
                .take()
                .ok_or_else(|| "No active installation trace to finish".to_string())?
        };

        session.emitter_stop.store(true, Ordering::Relaxed);
        let finished_at_ms = now_ms();
        let duration_secs = finished_at_ms.saturating_sub(session.started_at_ms) / 1_000;

        let (files, registry_entries, matched_app) = session.platform_trace.finish();

        let (
            display_name,
            publisher,
            display_version,
            icon_data_url,
            matched_app_id,
            install_location,
            uninstall_string,
        ) = if let Some(app_info) = matched_app {
            (
                app_info.display_name,
                app_info.publisher,
                app_info.display_version,
                app_info.icon_data_url,
                Some(app_info.id),
                app_info.install_location,
                app_info
                    .uninstall_string
                    .or(app_info.quiet_uninstall_string),
            )
        } else {
            let inferred_location = infer_common_install_dir(&files);
            (
                session.app_name,
                None,
                None,
                None,
                None,
                inferred_location,
                None,
            )
        };

        let trace = TracedProgram {
            id: session.session_id,
            display_name,
            publisher,
            display_version,
            installer_path: session.installer_path,
            icon_data_url,
            matched_app_id,
            install_location,
            uninstall_string,
            traced_at_ms: finished_at_ms,
            duration_secs,
            files,
            registry_entries,
            total_size_bytes: 0,
        };

        let saved = store::save_traced_program(trace)?;

        if let Some(app_handle) = app {
            let _ = app_handle.emit(TRACE_PROGRESS_EVENT, TraceStatusSnapshot::default());
        }

        Ok(saved)
    }

    pub fn cancel(&self, app: Option<&AppHandle>) -> Result<(), String> {
        let session = {
            let mut guard = self
                .active
                .lock()
                .map_err(|_| "Install monitor state lock poisoned".to_string())?;
            guard.take()
        };

        if let Some(active) = session {
            active.emitter_stop.store(true, Ordering::Relaxed);
            active.platform_trace.stop_without_saving();
        }

        if let Some(app_handle) = app {
            let _ = app_handle.emit(TRACE_PROGRESS_EVENT, TraceStatusSnapshot::default());
        }

        Ok(())
    }
}

/// Scans surviving traced filesystem + Registry artifacts for a saved `TracedProgram`,
/// optionally merging Kestrel's standard heuristic scan (`Moderate` / `Advanced`).
/// When `matched_app` is supplied (or auto-matched by traced file paths), its real `Uninstall`
/// Registry key and install metadata are always included so apps removed from Traced Programs
/// never linger in Desktop Apps.
pub fn scan_traced_leftovers(
    trace_id: &str,
    include_heuristic: bool,
    scan_mode: ScanMode,
    matched_app: Option<InstalledApp>,
) -> Result<LeftoverScanResult, String> {
    let mut trace = store::load_traced_program(trace_id)?;
    let resolved_app = matched_app.or_else(|| {
        let installed = crate::uninstaller::list_installed_apps().unwrap_or_default();
        if let Some(ref id) = trace.matched_app_id
            && let Some(found) = installed.iter().find(|a| &a.id == id)
        {
            return Some(found.clone());
        }
        let path_strings: Vec<String> = trace.files.iter().map(|f| f.path.clone()).collect();
        match_installed_app_by_paths(&path_strings, &installed)
    });

    if let Some(ref app) = resolved_app {
        if !app.registry_key_path.trim().is_empty()
            && !trace
                .registry_entries
                .iter()
                .any(|r| r.is_key && r.path.eq_ignore_ascii_case(&app.registry_key_path))
        {
            trace.registry_entries.push(TracedRegistryEntry {
                path: app.registry_key_path.clone(),
                value_name: None,
                is_key: true,
            });
        }
        if trace.matched_app_id.is_none() {
            trace.matched_app_id = Some(app.id.clone());
        }
        if trace.install_location.is_none() {
            trace.install_location = app.install_location.clone();
        }
    }

    let heuristic = if include_heuristic {
        let scan_target = resolved_app.unwrap_or_else(|| InstalledApp {
            id: trace
                .matched_app_id
                .clone()
                .unwrap_or_else(|| format!("trace:{}", trace.id)),
            display_name: trace.display_name.clone(),
            publisher: trace.publisher.clone(),
            display_version: trace.display_version.clone(),
            install_location: trace.install_location.clone(),
            uninstall_string: trace.uninstall_string.clone(),
            quiet_uninstall_string: None,
            estimated_size_kb: trace.total_size_bytes / 1024,
            install_date: None,
            registry_key_path: trace.matched_app_id.clone().unwrap_or_default(),
            hive: RegistryHive::Hklm,
            architecture: "64-bit".to_string(),
            url_info_about: None,
            display_icon: None,
            icon_data_url: trace.icon_data_url.clone(),
            package_full_name: None,
            package_family_name: None,
        });
        crate::uninstaller::scan_leftovers(&scan_target, scan_mode).ok()
    } else {
        None
    };

    Ok(build_traced_leftover_scan(
        &trace,
        heuristic,
        platform::probe_fs_entry,
        platform::registry_entry_exists,
    ))
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()
        .and_then(|d| u64::try_from(d.as_millis()).ok())
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::{
        InstallMonitorState, TRACE_INSTALL_CLI_FLAG, TraceMode, TraceStartRequest,
        parse_trace_install_cli_arg,
    };

    #[test]
    fn parses_trace_install_cli_flag_cleanly() {
        assert_eq!(
            parse_trace_install_cli_arg([
                "kestrel.exe",
                TRACE_INSTALL_CLI_FLAG,
                r#""C:\Users\niand\Downloads\revosetup.exe""#,
            ]),
            Some(r"C:\Users\niand\Downloads\revosetup.exe".to_string())
        );
        assert_eq!(parse_trace_install_cli_arg(["kestrel.exe"]), None);
        assert_eq!(
            parse_trace_install_cli_arg(["kestrel.exe", TRACE_INSTALL_CLI_FLAG, "   "]),
            None
        );
    }

    #[test]
    fn mock_trace_lifecycle_starts_tracks_and_cancels_cleanly() {
        let state = InstallMonitorState::default();
        assert!(!state.status().active);

        let started = state
            .start(
                None,
                TraceStartRequest {
                    mode: TraceMode::Manual,
                    installer_path: None,
                    custom_name: Some("UnitTestApp".to_string()),
                    extra_drives: vec!["D:\\".to_string()],
                },
            )
            .unwrap_or_else(|_| unreachable!());

        assert!(started.active);
        assert_eq!(started.app_name, "UnitTestApp");
        assert!(started.watched_roots.iter().any(|r| r == "D:\\"));

        // Second concurrent start must be rejected cleanly
        assert!(
            state
                .start(
                    None,
                    TraceStartRequest {
                        mode: TraceMode::Manual,
                        installer_path: None,
                        custom_name: None,
                        extra_drives: Vec::new(),
                    },
                )
                .is_err()
        );

        state.cancel(None).unwrap_or_else(|_| unreachable!());
        assert!(!state.status().active);
    }
}
