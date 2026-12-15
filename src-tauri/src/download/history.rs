use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

use tracing::warn;

use super::types::{DownloadItem, DownloadStatus};

const MAX_HISTORY_ITEMS: usize = 200;

pub fn default_history_path() -> PathBuf {
    dirs::data_local_dir()
        .or_else(dirs::home_dir)
        .unwrap_or_else(|| PathBuf::from("."))
        .join("kestrel")
        .join("history.json")
}

pub fn load_history(path: &Path) -> Vec<DownloadItem> {
    let Ok(raw) = fs::read_to_string(path) else {
        return Vec::new();
    };
    let mut items: Vec<DownloadItem> = serde_json::from_str(&raw).unwrap_or_default();
    items.retain(|item| {
        matches!(
            item.status,
            DownloadStatus::Complete | DownloadStatus::Error | DownloadStatus::Paused
        )
    });
    items.sort_by_key(|item| std::cmp::Reverse(item.created_at_ms));
    items.truncate(MAX_HISTORY_ITEMS);
    items
}

pub fn save_history(path: &Path, items: &[DownloadItem]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|err| format!("failed to create history directory: {err}"))?;
    }
    let payload = serde_json::to_string_pretty(items)
        .map_err(|err| format!("failed to serialize download history: {err}"))?;
    let tmp_path = path.with_extension("json.tmp");
    fs::write(&tmp_path, payload)
        .map_err(|err| format!("failed to write history temp file: {err}"))?;
    // On Windows `fs::rename` fails if the destination file already exists.
    #[cfg(target_os = "windows")]
    if path.exists() {
        let _ = fs::remove_file(path);
    }
    fs::rename(&tmp_path, path).map_err(|err| format!("failed to replace history file: {err}"))?;
    Ok(())
}

/// Merges finished, errored, and paused live items into persisted history and writes only when changed.
pub fn merge_and_persist_history(
    path: &Path,
    history: &mut HashMap<String, DownloadItem>,
    live_items: &[DownloadItem],
) {
    let mut dirty = false;
    for item in live_items {
        if matches!(
            item.status,
            DownloadStatus::Complete | DownloadStatus::Error | DownloadStatus::Paused
        ) {
            let needs_update = history.get(&item.id) != Some(item);
            if needs_update {
                history.insert(item.id.clone(), item.clone());
                dirty = true;
            }
        } else if history.remove(&item.id).is_some() {
            // Item resumed back into Active/Queued: clear its stale paused/error record from history.
            dirty = true;
        }
    }

    if !dirty {
        return;
    }

    let mut ordered: Vec<DownloadItem> = history.values().cloned().collect();
    ordered.sort_by_key(|item| std::cmp::Reverse(item.created_at_ms));
    if ordered.len() > MAX_HISTORY_ITEMS {
        ordered.truncate(MAX_HISTORY_ITEMS);
        history.clear();
        for item in &ordered {
            history.insert(item.id.clone(), item.clone());
        }
    }

    if let Err(err) = save_history(path, &ordered) {
        warn!(error = %err, "failed to persist download history");
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;
    use std::fs;

    use uuid::Uuid;

    use super::{load_history, merge_and_persist_history};
    use crate::download::types::{DownloadEngine, DownloadItem, DownloadStatus};

    fn make_item(id: &str, status: DownloadStatus, created_at_ms: u64) -> DownloadItem {
        DownloadItem {
            id: id.to_string(),
            gid: Some(id.to_string()),
            engine: DownloadEngine::Aria2,
            url: format!("https://example.com/{id}.bin"),
            filename: format!("{id}.bin"),
            save_dir: "/downloads".to_string(),
            file_path: format!("/downloads/{id}.bin"),
            total_bytes: 1024,
            completed_bytes: 1024,
            speed_bytes_per_sec: 0,
            progress: 100.0,
            eta_seconds: None,
            connections: 0,
            max_connections: 16,
            status,
            phase: None,
            phase_label: None,
            num_pieces: 0,
            completed_pieces: 0,
            piece_length: 0,
            chunk_map: Vec::new(),
            error_message: None,
            created_at_ms,
            completed_at_ms: None,
            duration_secs: None,
        }
    }

    #[test]
    fn persists_only_finished_and_error_items_and_reloads_sorted() {
        let dir = std::env::temp_dir().join(format!("kestrel-hist-{}", Uuid::new_v4()));
        let file = dir.join("history.json");

        let mut map = HashMap::new();
        let live = vec![
            make_item("active-1", DownloadStatus::Active, 300),
            make_item("done-1", DownloadStatus::Complete, 100),
            make_item("err-1", DownloadStatus::Error, 200),
        ];

        merge_and_persist_history(&file, &mut map, &live);
        let reloaded = load_history(&file);
        assert_eq!(reloaded.len(), 2);
        assert_eq!(reloaded[0].id, "err-1");
        assert_eq!(reloaded[1].id, "done-1");

        let _ = fs::remove_dir_all(&dir);
    }
}
