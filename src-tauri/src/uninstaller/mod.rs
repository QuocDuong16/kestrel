pub mod safety;
pub mod types;

#[cfg(not(target_os = "windows"))]
mod mock;
#[cfg(target_os = "windows")]
mod win;

#[cfg(not(target_os = "windows"))]
pub use mock::{
    close_running_processes, execute_cleanup, find_running_processes, list_installed_apps,
    run_native_uninstaller, scan_leftovers,
};
#[cfg(target_os = "windows")]
pub use win::{
    close_running_processes, execute_cleanup, find_running_processes, list_installed_apps,
    run_native_uninstaller, scan_leftovers,
};

pub use types::{
    CleanupReport, CleanupRequest, CloseProcessesResult, InstalledApp, LeftoverScanResult,
    RunningProcessInfo, UninstallRunResult,
};
