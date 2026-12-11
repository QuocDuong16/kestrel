use tauri::AppHandle;
use tracing::debug;

use super::store::ClipboardStore;
use super::types::ClipboardEntry;

/// On Linux dev hosts, seed a couple of sample entries if empty so the Island Clipboard UI can be
/// tested interactively without requiring Win32 clipboard polling.
pub fn spawn_clipboard_watcher(_app: AppHandle, store: ClipboardStore) {
    if store.list().is_empty() {
        let _ = store.push_text("git push origin main v0.2.0");
        let _ = store.push_text("https://github.com/QuocDuong16/kestrel/releases");
    }
}

pub fn write_entry_to_clipboard(
    entry: &ClipboardEntry,
    store: &ClipboardStore,
) -> Result<(), String> {
    store.mark_self_write(entry.content_hash.clone());
    debug!(id = %entry.id, kind = ?entry.kind, "mock clipboard restore on non-Windows host");
    Ok(())
}
