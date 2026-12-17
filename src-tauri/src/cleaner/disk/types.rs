use serde::{Deserialize, Serialize};

pub const DISK_PROGRESS_EVENT: &str = "disk:progress";
pub const DISK_DUP_PROGRESS_EVENT: &str = "disk:dup-progress";

/// High-level semantic category for color-coding Treemap blocks and filtering File View.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum FileCategory {
    Folder,
    Video,
    Archive,
    DiskImage,
    Audio,
    Image,
    Document,
    Code,
    AppBinary,
    System,
    Other,
}

impl FileCategory {
    pub fn from_extension(ext_lower: &str) -> Self {
        match ext_lower {
            "mp4" | "mkv" | "avi" | "mov" | "wmv" | "webm" | "flv" | "m4v" | "mts" | "m2ts"
            | "mpg" | "mpeg" | "3gp" => Self::Video,
            "zip" | "rar" | "7z" | "tar" | "gz" | "bz2" | "xz" | "zst" | "cab" | "lz4" => {
                Self::Archive
            }
            "iso" | "img" | "vhd" | "vhdx" | "vmdk" | "vdi" | "qcow2" | "wim" | "esd" | "dmg"
            | "bin" => Self::DiskImage,
            "mp3" | "flac" | "wav" | "aac" | "ogg" | "m4a" | "opus" | "wma" | "aiff" => Self::Audio,
            "png" | "jpg" | "jpeg" | "webp" | "gif" | "bmp" | "svg" | "psd" | "ai" | "heic"
            | "raw" | "cr2" | "nef" | "arw" | "tif" | "tiff" | "ico" | "avif" => Self::Image,
            "pdf" | "doc" | "docx" | "xls" | "xlsx" | "ppt" | "pptx" | "txt" | "md" | "csv"
            | "rtf" | "epub" | "odt" | "ods" | "odp" => Self::Document,
            "rs" | "ts" | "tsx" | "js" | "jsx" | "py" | "go" | "c" | "cpp" | "h" | "hpp" | "cs"
            | "java" | "kt" | "swift" | "json" | "toml" | "yaml" | "yml" | "xml" | "html"
            | "css" | "scss" | "sql" | "sh" | "ps1" | "bat" | "pdb" | "rlib" | "rmeta" | "o"
            | "obj" | "a" | "lib" | "wasm" | "map" => Self::Code,
            "exe" | "msi" | "msix" | "appx" | "dll" | "so" | "dylib" | "pak" | "pck" | "vpk"
            | "unity3d" | "assets" | "uasset" | "ucas" | "utoc" | "apk" | "jar" | "nupkg" => {
                Self::AppBinary
            }
            "sys" | "drv" | "evtx" | "etl" | "dmp" | "log" | "tmp" | "cat" | "mui" | "dat"
            | "regtrans-ms" | "blf" => Self::System,
            _ => Self::Other,
        }
    }

    pub fn from_u8(v: u8) -> Self {
        match v {
            0 => Self::Folder,
            1 => Self::Video,
            2 => Self::Archive,
            3 => Self::DiskImage,
            4 => Self::Audio,
            5 => Self::Image,
            6 => Self::Document,
            7 => Self::Code,
            8 => Self::AppBinary,
            9 => Self::System,
            _ => Self::Other,
        }
    }

    pub fn to_u8(self) -> u8 {
        match self {
            Self::Folder => 0,
            Self::Video => 1,
            Self::Archive => 2,
            Self::DiskImage => 3,
            Self::Audio => 4,
            Self::Image => 5,
            Self::Document => 6,
            Self::Code => 7,
            Self::AppBinary => 8,
            Self::System => 9,
            Self::Other => 10,
        }
    }

    pub fn parse_filter(raw: &str) -> Option<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "video" => Some(Self::Video),
            "archive" => Some(Self::Archive),
            "disk_image" | "diskimage" | "iso" => Some(Self::DiskImage),
            "audio" => Some(Self::Audio),
            "image" => Some(Self::Image),
            "document" => Some(Self::Document),
            "code" => Some(Self::Code),
            "app_binary" | "appbinary" | "app" => Some(Self::AppBinary),
            "system" => Some(Self::System),
            "other" => Some(Self::Other),
            _ => None,
        }
    }
}

/// Mounted storage volume shown in the Disk Analyzer drive picker.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DriveVolumeInfo {
    pub root_path: String,
    pub drive_letter: String,
    pub label: String,
    pub filesystem: String,
    /// `"fixed"` | `"removable"` | `"network"` | `"other"`
    pub drive_type: String,
    pub total_bytes: u64,
    pub free_bytes: u64,
    pub used_bytes: u64,
    pub used_percent: f32,
    pub supports_mft: bool,
}

/// Aggregated statistics for one file extension (WizTree "File Types" breakdown).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionStat {
    pub extension: String,
    pub category: FileCategory,
    pub allocated_bytes: u64,
    pub logical_bytes: u64,
    pub file_count: u64,
    pub percent: f32,
}

/// Aggregated statistics for one semantic category (Video, Archive, DiskImage, ...).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CategoryStat {
    pub category: FileCategory,
    pub allocated_bytes: u64,
    pub file_count: u64,
    pub percent: f32,
}

/// High-level summary returned right after scanning a drive or folder.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskScanSummary {
    pub scan_id: String,
    pub root_path: String,
    /// `"ntfs_mft"` | `"parallel_walk"` | `"mock"`
    pub engine: String,
    pub fallback_reason: Option<String>,
    pub elapsed_ms: u64,
    pub total_allocated_bytes: u64,
    pub total_logical_bytes: u64,
    pub total_files: u64,
    pub total_folders: u64,
    pub drive_total_bytes: Option<u64>,
    pub drive_used_bytes: Option<u64>,
    pub root_node_id: u32,
    pub top_extensions: Vec<ExtensionStat>,
    pub category_breakdown: Vec<CategoryStat>,
}

/// One folder or file row returned lazily by `get_disk_children` or `search_disk_files`.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskNodeItem {
    pub id: u32,
    pub parent_id: Option<u32>,
    pub name: String,
    pub full_path: String,
    pub is_dir: bool,
    pub allocated_bytes: u64,
    pub logical_bytes: u64,
    pub file_count: u64,
    pub folder_count: u64,
    pub percent_of_parent: f32,
    pub extension: String,
    pub category: FileCategory,
    pub modified_epoch_secs: i64,
    pub protected: bool,
    pub is_hardlink_dup: bool,
}

/// Breadcrumb entry from the scan root down to the currently inspected folder.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskBreadcrumb {
    pub node_id: u32,
    pub name: String,
    pub full_path: String,
}

/// Paginated lazy children list for one folder node.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskChildrenPage {
    pub parent: DiskNodeItem,
    pub breadcrumbs: Vec<DiskBreadcrumb>,
    pub total_children: usize,
    pub items: Vec<DiskNodeItem>,
}

/// One normalized rectangle (`[0.0..1.0]`) ready for HiDPI `<canvas>` Cushion Treemap rendering.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TreemapRect {
    pub node_id: u32,
    pub name: String,
    pub full_path: String,
    pub is_dir: bool,
    pub allocated_bytes: u64,
    pub percent_of_view: f32,
    pub category: FileCategory,
    pub extension: String,
    pub protected: bool,
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

/// Live progress emitted on `disk:progress` while scanning.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskScanProgressEvent {
    pub phase: String,
    pub engine: String,
    pub scanned_entries: u64,
    pub percent: u8,
    pub detail: String,
}

/// Live Recycle Bin occupancy for the Empty Recycle Bin button & Confirmation Modal.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecycleBinInfo {
    pub size_bytes: u64,
    pub item_count: usize,
}

/// Result returned after the user confirms emptying the Recycle Bin.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EmptyRecycleBinResult {
    pub freed_bytes: u64,
    pub removed_items: usize,
}

/// Response returned after trashing one or more items from the Disk Analyzer.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskTrashResult {
    pub trashed_paths: Vec<String>,
    pub failed_paths: Vec<String>,
    pub freed_bytes: u64,
    pub updated_summary: Option<DiskScanSummary>,
}

/// One copy inside an exact-hash duplicate file group.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateFileItem {
    pub node_id: u32,
    pub name: String,
    pub full_path: String,
    pub modified_epoch_secs: i64,
    pub recommended_keep: bool,
}

/// Group of 2+ byte-identical files verified by SHA-256.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateGroup {
    pub hash: String,
    pub size_bytes: u64,
    pub wasted_bytes: u64,
    pub extension: String,
    pub category: FileCategory,
    pub files: Vec<DuplicateFileItem>,
}

/// Summary & grouped results from the 3-stage `$MFT` Duplicate File Finder.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateScanResult {
    pub elapsed_ms: u64,
    pub min_bytes: u64,
    pub total_groups: usize,
    pub total_duplicate_files: usize,
    pub total_wasted_bytes: u64,
    pub groups: Vec<DuplicateGroup>,
}

/// Live progress emitted on `disk:dup-progress` while hashing duplicate candidates.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DuplicateProgressEvent {
    pub phase: String,
    pub hashed_files: usize,
    pub total_candidates: usize,
    pub percent: u8,
    pub detail: String,
}
