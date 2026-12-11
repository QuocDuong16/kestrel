use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

#[cfg(any(target_os = "windows", test))]
use tracing::warn;
use uuid::Uuid;

use super::types::{ClipboardEntry, ClipboardEntryKind};

pub const MAX_UNPINNED_ENTRIES: usize = 20;
pub const MAX_PINNED_ENTRIES: usize = 30;
pub const MAX_TEXT_BYTES: usize = 64 * 1024;
#[cfg(target_os = "windows")]
pub const CLIPBOARD_UPDATED_EVENT: &str = "clipboard:updated";

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub fn clipboard_data_dir() -> PathBuf {
    dirs::data_local_dir()
        .or_else(dirs::home_dir)
        .unwrap_or_else(std::env::temp_dir)
        .join("kestrel")
        .join("clipboard")
}

pub fn clipboard_history_file() -> PathBuf {
    dirs::data_local_dir()
        .or_else(dirs::home_dir)
        .unwrap_or_else(std::env::temp_dir)
        .join("kestrel")
        .join("clipboard.json")
}

/// Deterministic 64-bit FNV-1a hash for deduplicating clipboard captures cleanly.
pub fn content_hash_hex(prefix: &str, bytes: &[u8]) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for b in prefix.as_bytes().iter().chain(bytes.iter()) {
        hash ^= u64::from(*b);
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    format!("{hash:016x}")
}

fn make_text_preview(raw: &str) -> String {
    let compact = raw.split_whitespace().collect::<Vec<_>>().join(" ");
    let char_count = compact.chars().count();
    if char_count <= 140 {
        compact
    } else {
        let head: String = compact.chars().take(139).collect();
        format!("{head}…")
    }
}

fn remove_managed_image(path_str: &str, images_dir: &Path) {
    let candidate = PathBuf::from(path_str);
    if candidate.starts_with(images_dir) {
        let _ = fs::remove_file(&candidate);
    }
}

#[derive(Debug)]
struct StoreInner {
    entries: Vec<ClipboardEntry>,
    history_path: PathBuf,
    images_dir: PathBuf,
    last_written_hash: Option<String>,
}

#[derive(Debug, Clone)]
pub struct ClipboardStore {
    inner: Arc<Mutex<StoreInner>>,
}

impl ClipboardStore {
    pub fn load_default() -> Self {
        Self::load_from(clipboard_history_file(), clipboard_data_dir())
    }

    pub fn load_from(history_path: PathBuf, images_dir: PathBuf) -> Self {
        let mut entries: Vec<ClipboardEntry> = fs::read_to_string(&history_path)
            .ok()
            .and_then(|raw| serde_json::from_str::<Vec<ClipboardEntry>>(&raw).ok())
            .unwrap_or_default();

        // Drop stale image entries whose managed PNG file was manually deleted.
        entries.retain(|entry| match entry.kind {
            ClipboardEntryKind::Text => entry.text.as_deref().is_some_and(|t| !t.is_empty()),
            ClipboardEntryKind::Image => entry
                .image_path
                .as_deref()
                .is_some_and(|p| Path::new(p).is_file()),
        });

        Self {
            inner: Arc::new(Mutex::new(StoreInner {
                entries,
                history_path,
                images_dir,
                last_written_hash: None,
            })),
        }
    }

    pub fn list(&self) -> Vec<ClipboardEntry> {
        self.inner
            .lock()
            .map(|guard| guard.entries.clone())
            .unwrap_or_default()
    }

    pub fn get(&self, id: &str) -> Option<ClipboardEntry> {
        self.inner
            .lock()
            .ok()
            .and_then(|guard| guard.entries.iter().find(|e| e.id == id).cloned())
    }

    /// Marks `content_hash` as initiated by Kestrel itself so the next OS sequence tick skips
    /// redundant re-capture while keeping the entry intact.
    pub fn mark_self_write(&self, content_hash: String) {
        if let Ok(mut guard) = self.inner.lock() {
            guard.last_written_hash = Some(content_hash);
        }
    }

    pub fn push_text(&self, raw_text: &str) -> Option<Vec<ClipboardEntry>> {
        let trimmed = raw_text.trim();
        if trimmed.is_empty() || raw_text.len() > MAX_TEXT_BYTES {
            return None;
        }
        let hash = content_hash_hex("text:", raw_text.as_bytes());
        let mut guard = self.inner.lock().ok()?;

        if guard.last_written_hash.as_deref() == Some(hash.as_str()) {
            guard.last_written_hash = None;
            return None;
        }

        // If already the topmost entry with identical content, nothing changed.
        if guard
            .entries
            .first()
            .is_some_and(|top| top.content_hash == hash)
        {
            return None;
        }

        let was_pinned = guard
            .entries
            .iter()
            .find(|e| e.content_hash == hash)
            .is_some_and(|e| e.pinned);
        guard.entries.retain(|e| e.content_hash != hash);

        guard.entries.insert(
            0,
            ClipboardEntry {
                id: Uuid::new_v4().to_string(),
                kind: ClipboardEntryKind::Text,
                preview: make_text_preview(raw_text),
                text: Some(raw_text.to_string()),
                image_path: None,
                thumbnail_data_url: None,
                image_width: None,
                image_height: None,
                pinned: was_pinned,
                created_at_ms: now_ms(),
                content_hash: hash,
            },
        );

        Self::enforce_limits_locked(&mut guard);
        Self::persist_locked(&guard);
        Some(guard.entries.clone())
    }

    #[cfg(any(target_os = "windows", test))]
    pub fn push_image(
        &self,
        png_bytes: &[u8],
        thumbnail_data_url: String,
        width: u32,
        height: u32,
    ) -> Option<Vec<ClipboardEntry>> {
        if png_bytes.is_empty() || width == 0 || height == 0 {
            return None;
        }
        let hash = content_hash_hex("img:", png_bytes);
        let mut guard = self.inner.lock().ok()?;

        if guard.last_written_hash.as_deref() == Some(hash.as_str()) {
            guard.last_written_hash = None;
            return None;
        }

        if guard
            .entries
            .first()
            .is_some_and(|top| top.content_hash == hash)
        {
            return None;
        }

        let existing = guard
            .entries
            .iter()
            .find(|e| e.content_hash == hash)
            .cloned();
        let was_pinned = existing.as_ref().is_some_and(|e| e.pinned);

        let image_path = if let Some(ref prev) = existing
            && let Some(ref p) = prev.image_path
            && Path::new(p).is_file()
        {
            p.clone()
        } else {
            if let Err(err) = fs::create_dir_all(&guard.images_dir) {
                warn!(error = %err, "failed to create clipboard image directory");
                return None;
            }
            let file_path = guard.images_dir.join(format!("clip-{}.png", &hash[..12]));
            if let Err(err) = fs::write(&file_path, png_bytes) {
                warn!(error = %err, "failed to save clipboard PNG image");
                return None;
            }
            file_path.display().to_string()
        };

        guard.entries.retain(|e| e.content_hash != hash);
        guard.entries.insert(
            0,
            ClipboardEntry {
                id: Uuid::new_v4().to_string(),
                kind: ClipboardEntryKind::Image,
                preview: format!("Screenshot {width}×{height}"),
                text: None,
                image_path: Some(image_path),
                thumbnail_data_url: Some(thumbnail_data_url),
                image_width: Some(width),
                image_height: Some(height),
                pinned: was_pinned,
                created_at_ms: now_ms(),
                content_hash: hash,
            },
        );

        Self::enforce_limits_locked(&mut guard);
        Self::persist_locked(&guard);
        Some(guard.entries.clone())
    }

    pub fn toggle_pin(&self, id: &str) -> Vec<ClipboardEntry> {
        let Ok(mut guard) = self.inner.lock() else {
            return Vec::new();
        };
        let pinned_count = guard.entries.iter().filter(|e| e.pinned).count();
        if let Some(entry) = guard.entries.iter_mut().find(|e| e.id == id) {
            if !entry.pinned && pinned_count >= MAX_PINNED_ENTRIES {
                return guard.entries.clone();
            }
            entry.pinned = !entry.pinned;
            Self::enforce_limits_locked(&mut guard);
            Self::persist_locked(&guard);
        }
        guard.entries.clone()
    }

    pub fn remove(&self, id: &str) -> Vec<ClipboardEntry> {
        let Ok(mut guard) = self.inner.lock() else {
            return Vec::new();
        };
        if let Some(pos) = guard.entries.iter().position(|e| e.id == id) {
            let removed = guard.entries.remove(pos);
            if let Some(ref img_path) = removed.image_path {
                remove_managed_image(img_path, &guard.images_dir);
            }
            Self::persist_locked(&guard);
        }
        guard.entries.clone()
    }

    pub fn clear_unpinned(&self) -> Vec<ClipboardEntry> {
        let Ok(mut guard) = self.inner.lock() else {
            return Vec::new();
        };
        let images_dir = guard.images_dir.clone();
        guard.entries.retain(|entry| {
            if entry.pinned {
                true
            } else {
                if let Some(ref img_path) = entry.image_path {
                    remove_managed_image(img_path, &images_dir);
                }
                false
            }
        });
        Self::persist_locked(&guard);
        guard.entries.clone()
    }

    fn enforce_limits_locked(guard: &mut StoreInner) {
        let mut unpinned_seen = 0usize;
        let images_dir = guard.images_dir.clone();
        guard.entries.retain(|entry| {
            if entry.pinned {
                return true;
            }
            unpinned_seen += 1;
            if unpinned_seen <= MAX_UNPINNED_ENTRIES {
                true
            } else {
                if let Some(ref img_path) = entry.image_path {
                    remove_managed_image(img_path, &images_dir);
                }
                false
            }
        });
    }

    fn persist_locked(guard: &StoreInner) {
        if let Some(parent) = guard.history_path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let Ok(json) = serde_json::to_string_pretty(&guard.entries) else {
            return;
        };
        let tmp = guard.history_path.with_extension("json.tmp");
        if fs::write(&tmp, json).is_ok() {
            let _ = fs::rename(&tmp, &guard.history_path);
        }
    }
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use std::fs;
    use std::path::Path;

    use super::{ClipboardStore, MAX_UNPINNED_ENTRIES};

    #[test]
    fn stores_deduplicates_pins_persists_and_caps_unpinned_clipboard_entries() {
        let root = std::env::temp_dir().join(format!("kestrel-clip-test-{}", uuid::Uuid::new_v4()));
        let history_file = root.join("clipboard.json");
        let images_dir = root.join("clipboard");

        let store = ClipboardStore::load_from(history_file.clone(), images_dir.clone());

        // Seed and pin a favorite snippet
        let first = store.push_text("0123456789 - Vietcombank").expect("push 1");
        let pinned_id = first[0].id.clone();
        let after_pin = store.toggle_pin(&pinned_id);
        assert!(after_pin[0].pinned);

        // Push 25 unpinned entries -> unpinned should cap at 20 while pinned stays preserved!
        for idx in 0..25 {
            store.push_text(&format!("Snippet number {idx}"));
        }

        let listed = store.list();
        let unpinned_count = listed.iter().filter(|e| !e.pinned).count();
        assert_eq!(unpinned_count, MAX_UNPINNED_ENTRIES);
        assert!(listed.iter().any(|e| e.id == pinned_id && e.pinned));

        // Push an image and verify managed PNG file + reload across restarts
        let after_img = store
            .push_image(
                b"\x89PNG\r\n\x1a\nfake-png",
                "data:image/png;base64,AAAA".to_string(),
                800,
                600,
            )
            .expect("push image");
        let img_path = after_img[0].image_path.clone().expect("image path");
        assert!(Path::new(&img_path).is_file());

        // Reload from disk
        let reloaded = ClipboardStore::load_from(history_file, images_dir);
        assert!(
            reloaded
                .list()
                .iter()
                .any(|e| e.id == pinned_id && e.pinned)
        );
        assert!(
            reloaded
                .list()
                .iter()
                .any(|e| e.preview == "Screenshot 800×600")
        );

        // Clear unpinned removes unpinned image file too while preserving pinned snippet
        let after_clear = reloaded.clear_unpinned();
        assert_eq!(after_clear.len(), 1);
        assert_eq!(after_clear[0].id, pinned_id);
        assert!(!Path::new(&img_path).exists());

        let _ = fs::remove_dir_all(&root);
    }
}
