#[cfg(any(target_os = "windows", test))]
pub mod png_codec;
pub mod store;
pub mod types;

#[cfg(not(target_os = "windows"))]
mod mock;
#[cfg(target_os = "windows")]
mod win;

use tauri::AppHandle;

pub use store::ClipboardStore;
pub use types::{ClipboardEntry, ClipboardEntryKind};

pub fn spawn_clipboard_watcher(app: AppHandle, store: ClipboardStore) {
    #[cfg(target_os = "windows")]
    {
        win::spawn_clipboard_watcher(app, store);
    }
    #[cfg(not(target_os = "windows"))]
    {
        mock::spawn_clipboard_watcher(app, store);
    }
}

pub fn write_entry_to_clipboard(
    entry: &ClipboardEntry,
    store: &ClipboardStore,
) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        win::write_entry_to_clipboard(entry, store)
    }
    #[cfg(not(target_os = "windows"))]
    {
        mock::write_entry_to_clipboard(entry, store)
    }
}
