pub mod safety;
pub mod types;

#[cfg(not(target_os = "windows"))]
mod mock;
#[cfg(target_os = "windows")]
mod win;

#[cfg(not(target_os = "windows"))]
pub use mock::{execute_cleanup, list_installed_apps, run_native_uninstaller, scan_leftovers};
#[cfg(target_os = "windows")]
pub use win::{execute_cleanup, list_installed_apps, run_native_uninstaller, scan_leftovers};

pub use types::{
    CleanupReport, CleanupRequest, InstalledApp, LeftoverScanResult, UninstallRunResult,
};
