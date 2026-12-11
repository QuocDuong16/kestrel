use tauri::{AppHandle, WebviewWindow};

/// Non-Windows stub — Linux WebKitGTK handles HTML5 drag-drop natively without wry OLE override.
pub fn install_island_drop_target(_app: &AppHandle, _window: &WebviewWindow) {}
