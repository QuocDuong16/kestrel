use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};

pub const SCREENSHOT_WINDOW_LABEL: &str = "screenshot";
pub const ISLAND_CAPTURE_NOTICE_EVENT: &str = "island:capture-notice";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CaptureWindowRect {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub title: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct CaptureMonitorRect {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub is_primary: bool,
}

/// Clips an arbitrary desktop rectangle `[left, top, right, bottom)` to the virtual screen bounds
/// `[virtual_x..virtual_x+virtual_width, virtual_y..virtual_y+virtual_height)`, rejects results
/// smaller than `min_extent` on either axis, and returns virtual-screen-relative `(x, y, width, height)`.
#[allow(clippy::too_many_arguments)]
pub fn clip_rect_to_virtual_screen(
    left: i32,
    top: i32,
    right: i32,
    bottom: i32,
    virtual_x: i32,
    virtual_y: i32,
    virtual_width: u32,
    virtual_height: u32,
    min_extent: u32,
) -> Option<(i32, i32, u32, u32)> {
    let v_right = virtual_x.saturating_add(i32::try_from(virtual_width).unwrap_or(i32::MAX));
    let v_bottom = virtual_y.saturating_add(i32::try_from(virtual_height).unwrap_or(i32::MAX));

    let cl = left.max(virtual_x).min(v_right);
    let ct = top.max(virtual_y).min(v_bottom);
    let cr = right.max(virtual_x).min(v_right);
    let cb = bottom.max(virtual_y).min(v_bottom);

    let cw_i64 = i64::from(cr) - i64::from(cl);
    let ch_i64 = i64::from(cb) - i64::from(ct);
    if cw_i64 < i64::from(min_extent) || ch_i64 < i64::from(min_extent) {
        return None;
    }

    let width = u32::try_from(cw_i64).ok()?;
    let height = u32::try_from(ch_i64).ok()?;
    let rel_x = cl.saturating_sub(virtual_x);
    let rel_y = ct.saturating_sub(virtual_y);

    Some((rel_x, rel_y, width, height))
}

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
    #[serde(default)]
    pub windows: Vec<CaptureWindowRect>,
    #[serde(default)]
    pub monitors: Vec<CaptureMonitorRect>,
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
