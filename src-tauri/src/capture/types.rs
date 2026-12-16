use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};

pub const SCREENSHOT_WINDOW_LABEL: &str = "screenshot";
pub const ISLAND_CAPTURE_NOTICE_EVENT: &str = "island:capture-notice";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureFrameMeta {
    pub id: String,
    pub width: u32,
    pub height: u32,
    pub virtual_x: i32,
    pub virtual_y: i32,
    pub frame_url: String,
    pub default_save_dir: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureNoticePayload {
    pub action: String,
    pub title: String,
    pub width: u32,
    pub height: u32,
    pub file_path: Option<String>,
    pub open_shelf: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color_hex: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureActionResult {
    pub action: String,
    pub width: u32,
    pub height: u32,
    pub file_path: Option<String>,
    pub message: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub payload: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub is_url: Option<bool>,
}

pub struct RawScreenCapture {
    pub width: u32,
    pub height: u32,
    pub virtual_x: i32,
    pub virtual_y: i32,
    /// Top-down 32-bit BGRA pixels (`width * height * 4` bytes).
    pub bgra: Vec<u8>,
}

pub struct ActiveCaptureFrame {
    pub meta: CaptureFrameMeta,
    pub bmp_bytes: Vec<u8>,
    pub island_was_visible: bool,
}

/// Shared runtime store holding at most one frozen screenshot frame while the lazy
/// `screenshot` WebView is open. Cleared immediately on close/destroy to reclaim RAM.
#[derive(Clone, Default)]
pub struct CaptureSessionState {
    inner: Arc<Mutex<Option<ActiveCaptureFrame>>>,
}

impl CaptureSessionState {
    pub fn store(&self, frame: ActiveCaptureFrame) {
        if let Ok(mut guard) = self.inner.lock() {
            *guard = Some(frame);
        }
    }

    pub fn current_meta(&self) -> Option<CaptureFrameMeta> {
        self.inner
            .lock()
            .ok()
            .and_then(|guard| guard.as_ref().map(|f| f.meta.clone()))
    }

    pub fn frame_bmp_if_id(&self, id: &str) -> Option<Vec<u8>> {
        self.inner.lock().ok().and_then(|guard| {
            guard
                .as_ref()
                .filter(|f| f.meta.id == id)
                .map(|f| f.bmp_bytes.clone())
        })
    }

    pub fn current_bmp_bytes(&self) -> Option<Vec<u8>> {
        self.inner
            .lock()
            .ok()
            .and_then(|guard| guard.as_ref().map(|f| f.bmp_bytes.clone()))
    }

    pub fn take_and_clear(&self) -> Option<ActiveCaptureFrame> {
        self.inner.lock().ok().and_then(|mut guard| guard.take())
    }
}
