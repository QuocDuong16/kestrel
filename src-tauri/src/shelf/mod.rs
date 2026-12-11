pub mod convert;
pub mod store;
pub mod types;

#[cfg(not(target_os = "windows"))]
mod mock;
#[cfg(target_os = "windows")]
mod win;

use std::path::PathBuf;

use tauri::WebviewWindow;

pub use convert::run_convert_action;
pub use store::ShelfStore;
pub use types::{ConvertAction, ShelfItem, ShelfItemKind};
#[cfg(target_os = "windows")]
pub use win::is_internal_shelf_drag;

pub fn start_native_file_drag(window: &WebviewWindow, paths: &[PathBuf]) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        win::start_native_file_drag(window, paths)
    }
    #[cfg(not(target_os = "windows"))]
    {
        mock::start_native_file_drag(window, paths)
    }
}

pub fn copy_files_to_clipboard(paths: &[PathBuf]) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        win::copy_files_to_clipboard(paths)
    }
    #[cfg(not(target_os = "windows"))]
    {
        mock::copy_files_to_clipboard(paths)
    }
}

pub fn copy_text_to_clipboard(text: &str) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        win::copy_text_to_clipboard(text)
    }
    #[cfg(not(target_os = "windows"))]
    {
        mock::copy_text_to_clipboard(text)
    }
}
