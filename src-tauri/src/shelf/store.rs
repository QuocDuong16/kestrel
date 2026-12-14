use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use uuid::Uuid;

use super::types::{ShelfItem, ShelfItemKind};

const MAX_SHELF_ITEMS: usize = 20;
const MAX_FOLDER_SCAN_ENTRIES: usize = 1_500;
const MAX_PASTED_IMAGE_BYTES: usize = 25 * 1024 * 1024;

pub fn shelf_temp_dir() -> PathBuf {
    dirs::data_local_dir()
        .or_else(dirs::home_dir)
        .unwrap_or_else(std::env::temp_dir)
        .join("kestrel")
        .join("shelf")
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn classify_path(path: &Path) -> (ShelfItemKind, String) {
    if path.is_dir() {
        return (ShelfItemKind::Folder, String::new());
    }
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();

    let kind = match ext.as_str() {
        "png" | "jpg" | "jpeg" | "webp" | "gif" | "bmp" | "tiff" | "tif" | "ico" | "avif" => {
            ShelfItemKind::Image
        }
        "mp4" | "mkv" | "mov" | "webm" | "avi" | "m4v" | "flv" | "wmv" | "ts" => {
            ShelfItemKind::Video
        }
        "mp3" | "wav" | "flac" | "m4a" | "ogg" | "opus" | "aac" => ShelfItemKind::Audio,
        "zip" | "rar" | "7z" | "tar" | "gz" | "xz" | "zst" => ShelfItemKind::Archive,
        "txt" | "md" | "json" | "csv" | "log" => ShelfItemKind::Text,
        _ => ShelfItemKind::File,
    };

    (kind, ext)
}

fn estimate_path_size(path: &Path) -> u64 {
    let Ok(meta) = fs::metadata(path) else {
        return 0;
    };
    if !meta.is_dir() {
        return meta.len();
    }
    let mut total = 0u64;
    let mut visited = 0usize;
    let mut stack = vec![path.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = fs::read_dir(dir) else {
            continue;
        };
        for entry in entries.flatten() {
            visited += 1;
            if visited > MAX_FOLDER_SCAN_ENTRIES {
                return total;
            }
            let Ok(emeta) = entry.metadata() else {
                continue;
            };
            if emeta.is_dir() {
                stack.push(entry.path());
            } else {
                total = total.saturating_add(emeta.len());
            }
        }
    }
    total
}

fn normalize_path_key(raw: &str) -> String {
    raw.trim().replace('\\', "/").to_ascii_lowercase()
}

fn decode_base64(input: &str) -> Result<Vec<u8>, String> {
    let cleaned: Vec<u8> = input.bytes().filter(|b| !b.is_ascii_whitespace()).collect();
    if !cleaned.len().is_multiple_of(4) {
        return Err("invalid base64 payload length".to_string());
    }
    let mut out = Vec::with_capacity((cleaned.len() / 4) * 3);
    for chunk in cleaned.as_chunks::<4>().0 {
        let mut vals = [0u8; 4];
        let mut pad = 0usize;
        for (i, &b) in chunk.iter().enumerate() {
            vals[i] = match b {
                b'A'..=b'Z' => b - b'A',
                b'a'..=b'z' => b - b'a' + 26,
                b'0'..=b'9' => b - b'0' + 52,
                b'+' => 62,
                b'/' => 63,
                b'=' => {
                    pad += 1;
                    0
                }
                _ => return Err("invalid base64 character".to_string()),
            };
        }
        let n = ((vals[0] as u32) << 18)
            | ((vals[1] as u32) << 12)
            | ((vals[2] as u32) << 6)
            | (vals[3] as u32);
        out.push(((n >> 16) & 0xFF) as u8);
        if pad < 2 {
            out.push(((n >> 8) & 0xFF) as u8);
        }
        if pad < 1 {
            out.push((n & 0xFF) as u8);
        }
    }
    Ok(out)
}

fn cleanup_temp_file(path_str: &str) {
    let temp_root = shelf_temp_dir();
    let candidate = PathBuf::from(path_str);
    if candidate.starts_with(&temp_root) {
        let _ = fs::remove_file(&candidate);
    }
}

#[derive(Debug, Default)]
pub struct ShelfStore {
    items: Mutex<Vec<ShelfItem>>,
}

impl ShelfStore {
    pub fn list(&self) -> Vec<ShelfItem> {
        self.items
            .lock()
            .map(|guard| guard.clone())
            .unwrap_or_default()
    }

    pub fn is_empty(&self) -> bool {
        self.items
            .lock()
            .map(|guard| guard.is_empty())
            .unwrap_or(true)
    }

    pub fn add_paths(&self, raw_paths: &[String]) -> Vec<ShelfItem> {
        let mut new_items = Vec::new();
        for raw in raw_paths {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                continue;
            }
            let path = PathBuf::from(trimmed);
            if !path.exists() {
                continue;
            }
            let (kind, extension) = classify_path(&path);
            let name = path
                .file_name()
                .and_then(|n| n.to_str())
                .filter(|n| !n.is_empty())
                .unwrap_or(trimmed)
                .to_string();
            let size_bytes = estimate_path_size(&path);
            let text_preview = if kind == ShelfItemKind::Text && size_bytes <= 64 * 1024 {
                fs::read_to_string(&path).ok().map(|s| {
                    let compact = s.split_whitespace().collect::<Vec<_>>().join(" ");
                    compact.chars().take(120).collect::<String>()
                })
            } else {
                None
            };
            new_items.push(ShelfItem {
                id: Uuid::new_v4().to_string(),
                name,
                path: path.display().to_string(),
                kind,
                extension,
                size_bytes,
                is_temp: false,
                text_preview,
                added_at_ms: now_ms(),
            });
        }

        self.insert_items(new_items)
    }

    pub fn add_text_snippet(&self, text: &str) -> Result<(ShelfItem, Vec<ShelfItem>), String> {
        let trimmed = text.trim();
        if trimmed.is_empty() {
            return Err("Text snippet is empty".to_string());
        }

        let dir = shelf_temp_dir();
        fs::create_dir_all(&dir)
            .map_err(|err| format!("failed to create shelf temp directory: {err}"))?;

        let ts = now_ms();
        let file_name = format!("snippet-{ts}.txt");
        let file_path = dir.join(&file_name);
        fs::write(&file_path, trimmed.as_bytes())
            .map_err(|err| format!("failed to write shelf snippet: {err}"))?;

        let compact = trimmed.split_whitespace().collect::<Vec<_>>().join(" ");
        let preview: String = compact.chars().take(120).collect();
        let display_name: String = compact.chars().take(34).collect();
        let name = if display_name.is_empty() {
            file_name
        } else if compact.chars().count() > 34 {
            format!("{display_name}…")
        } else {
            display_name
        };

        let item = ShelfItem {
            id: Uuid::new_v4().to_string(),
            name,
            path: file_path.display().to_string(),
            kind: ShelfItemKind::Text,
            extension: "txt".to_string(),
            size_bytes: trimmed.len() as u64,
            is_temp: true,
            text_preview: Some(preview),
            added_at_ms: ts,
        };

        let items = self.insert_items(vec![item.clone()]);
        Ok((item, items))
    }

    pub fn add_pasted_image(
        &self,
        base64_data: &str,
        ext_hint: &str,
    ) -> Result<(ShelfItem, Vec<ShelfItem>), String> {
        let payload = base64_data
            .split_once(',')
            .map(|(_, rest)| rest)
            .unwrap_or(base64_data);
        let bytes = decode_base64(payload)?;
        if bytes.is_empty() || bytes.len() > MAX_PASTED_IMAGE_BYTES {
            return Err("Pasted image is empty or exceeds 25 MB limit".to_string());
        }

        let ext = match ext_hint.trim().to_ascii_lowercase().as_str() {
            "jpg" | "jpeg" => "jpg",
            "webp" => "webp",
            "gif" => "gif",
            _ => "png",
        };

        let dir = shelf_temp_dir();
        fs::create_dir_all(&dir)
            .map_err(|err| format!("failed to create shelf temp directory: {err}"))?;

        let ts = now_ms();
        let file_name = format!("clipboard-{ts}.{ext}");
        let file_path = dir.join(&file_name);
        fs::write(&file_path, &bytes)
            .map_err(|err| format!("failed to save pasted image: {err}"))?;

        let item = ShelfItem {
            id: Uuid::new_v4().to_string(),
            name: file_name,
            path: file_path.display().to_string(),
            kind: ShelfItemKind::Image,
            extension: ext.to_string(),
            size_bytes: bytes.len() as u64,
            is_temp: true,
            text_preview: None,
            added_at_ms: ts,
        };

        let items = self.insert_items(vec![item.clone()]);
        Ok((item, items))
    }

    pub fn add_captured_png(
        &self,
        png_bytes: &[u8],
        file_name: &str,
    ) -> Result<(ShelfItem, Vec<ShelfItem>), String> {
        if png_bytes.is_empty() || png_bytes.len() > MAX_PASTED_IMAGE_BYTES {
            return Err("Captured image is empty or exceeds 25 MB limit".to_string());
        }

        let dir = shelf_temp_dir();
        fs::create_dir_all(&dir)
            .map_err(|err| format!("failed to create shelf temp directory: {err}"))?;

        let ts = now_ms();
        let safe_name = file_name.trim().trim_matches(|c| c == '/' || c == '\\');
        let final_name = if safe_name.is_empty() {
            format!("screenshot-{ts}.png")
        } else {
            safe_name.to_string()
        };
        let file_path = dir.join(&final_name);
        fs::write(&file_path, png_bytes)
            .map_err(|err| format!("failed to save captured image to shelf: {err}"))?;

        let item = ShelfItem {
            id: Uuid::new_v4().to_string(),
            name: final_name,
            path: file_path.display().to_string(),
            kind: ShelfItemKind::Image,
            extension: "png".to_string(),
            size_bytes: png_bytes.len() as u64,
            is_temp: true,
            text_preview: None,
            added_at_ms: ts,
        };

        let items = self.insert_items(vec![item.clone()]);
        Ok((item, items))
    }

    pub fn remove(&self, id: &str) -> Vec<ShelfItem> {
        if let Ok(mut guard) = self.items.lock() {
            if let Some(pos) = guard.iter().position(|item| item.id == id) {
                let removed = guard.remove(pos);
                if removed.is_temp {
                    cleanup_temp_file(&removed.path);
                }
            }
            guard.clone()
        } else {
            Vec::new()
        }
    }

    pub fn clear(&self) -> Vec<ShelfItem> {
        if let Ok(mut guard) = self.items.lock() {
            for item in guard.drain(..) {
                if item.is_temp {
                    cleanup_temp_file(&item.path);
                }
            }
        }
        Vec::new()
    }

    pub fn items_for_ids(&self, ids: &[String]) -> Vec<ShelfItem> {
        let guard = match self.items.lock() {
            Ok(g) => g,
            Err(_) => return Vec::new(),
        };
        if ids.is_empty() {
            return guard.clone();
        }
        ids.iter()
            .filter_map(|id| guard.iter().find(|item| item.id == *id).cloned())
            .collect()
    }

    fn insert_items(&self, incoming: Vec<ShelfItem>) -> Vec<ShelfItem> {
        let Ok(mut guard) = self.items.lock() else {
            return Vec::new();
        };

        for item in incoming {
            let key = normalize_path_key(&item.path);
            guard.retain(|existing| normalize_path_key(&existing.path) != key);
            guard.insert(0, item);
        }

        while guard.len() > MAX_SHELF_ITEMS {
            if let Some(evicted) = guard.pop()
                && evicted.is_temp
            {
                cleanup_temp_file(&evicted.path);
            }
        }

        guard.clone()
    }
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use std::fs;
    use std::path::Path;

    use super::{ShelfStore, classify_path};
    use crate::shelf::types::ShelfItemKind;

    #[test]
    fn classifies_common_file_extensions() {
        assert_eq!(
            classify_path(Path::new("/tmp/clip.MP4")),
            (ShelfItemKind::Video, "mp4".to_string())
        );
        assert_eq!(
            classify_path(Path::new("/tmp/photo.png")),
            (ShelfItemKind::Image, "png".to_string())
        );
        assert_eq!(
            classify_path(Path::new("/tmp/bundle.zip")),
            (ShelfItemKind::Archive, "zip".to_string())
        );
        assert_eq!(
            classify_path(Path::new("/tmp/report.pdf")),
            (ShelfItemKind::File, "pdf".to_string())
        );
    }

    #[test]
    fn adds_deduplicates_removes_and_clears_shelf_items() {
        let store = ShelfStore::default();
        let tmp = std::env::temp_dir().join(format!("kestrel-shelf-test-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&tmp).expect("create temp dir");
        let img = tmp.join("demo.png");
        fs::write(&img, b"fake-png-bytes").expect("write temp file");

        let list = store.add_paths(&[img.display().to_string()]);
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].kind, ShelfItemKind::Image);
        assert_eq!(list[0].size_bytes, 14);

        // Adding the same path again deduplicates instead of duplicating
        let deduped = store.add_paths(&[img.display().to_string()]);
        assert_eq!(deduped.len(), 1);

        let (snippet, after_snippet) = store
            .add_text_snippet("Hello Kestrel Shelf!")
            .expect("add text snippet");
        assert_eq!(after_snippet.len(), 2);
        assert!(snippet.is_temp);
        assert!(Path::new(&snippet.path).exists());

        let after_remove = store.remove(&snippet.id);
        assert_eq!(after_remove.len(), 1);
        assert!(!Path::new(&snippet.path).exists());

        let cleared = store.clear();
        assert!(cleared.is_empty());
        assert!(img.exists(), "original user file must never be deleted");

        let _ = fs::remove_dir_all(&tmp);
    }
}
