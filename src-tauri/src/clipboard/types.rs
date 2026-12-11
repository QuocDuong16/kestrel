use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ClipboardEntryKind {
    Text,
    Image,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardEntry {
    pub id: String,
    pub kind: ClipboardEntryKind,
    pub preview: String,
    pub text: Option<String>,
    pub image_path: Option<String>,
    pub thumbnail_data_url: Option<String>,
    pub image_width: Option<u32>,
    pub image_height: Option<u32>,
    pub pinned: bool,
    pub created_at_ms: u64,
    pub content_hash: String,
}

#[cfg(target_os = "windows")]
#[derive(Debug, Clone)]
pub enum CapturedClipboard {
    Text(String),
    Image {
        png_bytes: Vec<u8>,
        thumbnail_data_url: String,
        width: u32,
        height: u32,
    },
}
