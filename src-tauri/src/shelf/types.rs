use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ShelfItemKind {
    File,
    Image,
    Video,
    Audio,
    Archive,
    Folder,
    Text,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShelfItem {
    pub id: String,
    pub name: String,
    pub path: String,
    pub kind: ShelfItemKind,
    pub extension: String,
    pub size_bytes: u64,
    pub is_temp: bool,
    pub text_preview: Option<String>,
    pub added_at_ms: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ConvertAction {
    CompressVideo,
    ExtractMp3,
    ConvertWebp,
    ConvertJpg,
    CompressZip,
}

impl ConvertAction {
    pub fn label(self) -> &'static str {
        match self {
            Self::CompressVideo => "Compressing video (Zalo/Discord)",
            Self::ExtractMp3 => "Extracting MP3 audio",
            Self::ConvertWebp => "Converting to WebP",
            Self::ConvertJpg => "Converting to JPG",
            Self::CompressZip => "Creating ZIP archive",
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ConvertProgressEvent {
    pub job_id: String,
    pub action: ConvertAction,
    pub label: String,
    pub percent: f32,
    pub done: bool,
    pub error: Option<String>,
    pub output_item: Option<ShelfItem>,
}
