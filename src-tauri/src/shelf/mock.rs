use std::path::PathBuf;

use tauri::WebviewWindow;
use tracing::debug;

/// Linux dev stub for Win32 OLE file drag-out.
pub fn start_native_file_drag(_window: &WebviewWindow, paths: &[PathBuf]) -> Result<(), String> {
    if paths.is_empty() {
        return Err("No files provided to drag".to_string());
    }
    debug!(
        count = paths.len(),
        "mock native file drag-out on non-Windows host"
    );
    Ok(())
}

/// Linux dev stub for copying file paths to OS clipboard.
pub fn copy_files_to_clipboard(paths: &[PathBuf]) -> Result<(), String> {
    if paths.is_empty() {
        return Err("No files provided to copy".to_string());
    }
    debug!(
        count = paths.len(),
        "mock clipboard file copy on non-Windows host"
    );
    Ok(())
}

/// Linux dev stub for copying text to OS clipboard.
pub fn copy_text_to_clipboard(text: &str) -> Result<(), String> {
    debug!(
        len = text.len(),
        "mock clipboard text copy on non-Windows host"
    );
    Ok(())
}
