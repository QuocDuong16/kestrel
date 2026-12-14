use std::collections::VecDeque;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, AtomicU8, Ordering};

use crate::download::{DownloadPrefill, PendingIntercept};
use crate::settings::IslandPosition;

/// Visual display footprint of the Dynamic Island host window.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub enum IslandMode {
    Idle = 0,
    Active = 1,
    Expanded = 2,
    Shelf = 3,
}

impl IslandMode {
    pub fn from_u8(val: u8) -> Self {
        match val {
            1 => Self::Active,
            2 => Self::Expanded,
            3 => Self::Shelf,
            _ => Self::Idle,
        }
    }

    pub fn from_str_mode(raw: &str) -> Self {
        match raw {
            "active" => Self::Active,
            "expanded" => Self::Expanded,
            "shelf" => Self::Shelf,
            _ => Self::Idle,
        }
    }
}

/// Shared runtime state managed by Tauri across the Island, Tray, Media, and Lazy Dashboard.
#[derive(Debug, Default)]
pub struct AppState {
    user_hidden: AtomicBool,
    fullscreen_hidden: AtomicBool,
    capture_hidden: AtomicBool,
    auto_hide_when_idle: AtomicBool,
    auto_hidden: AtomicBool,
    has_active_media: AtomicBool,
    has_active_toast: AtomicBool,
    has_pending_intercept: AtomicBool,
    has_shelf_items: AtomicBool,
    ignoring_cursor: AtomicBool,
    island_dragging: AtomicBool,
    island_mode: AtomicU8,
    island_position: Mutex<IslandPosition>,
    pending_download_prefill: Mutex<Option<DownloadPrefill>>,
    pending_intercepts: Mutex<VecDeque<PendingIntercept>>,
}

impl AppState {
    pub fn is_user_hidden(&self) -> bool {
        self.user_hidden.load(Ordering::Relaxed)
    }

    pub fn set_user_hidden(&self, hidden: bool) {
        self.user_hidden.store(hidden, Ordering::Relaxed);
    }

    pub fn is_fullscreen_hidden(&self) -> bool {
        self.fullscreen_hidden.load(Ordering::Relaxed)
    }

    pub fn set_fullscreen_hidden(&self, hidden: bool) {
        self.fullscreen_hidden.store(hidden, Ordering::Relaxed);
    }

    pub fn is_capture_hidden(&self) -> bool {
        self.capture_hidden.load(Ordering::Relaxed)
    }

    pub fn set_capture_hidden(&self, hidden: bool) {
        self.capture_hidden.store(hidden, Ordering::Relaxed);
    }

    pub fn auto_hide_when_idle(&self) -> bool {
        self.auto_hide_when_idle.load(Ordering::Relaxed)
    }

    pub fn set_auto_hide_when_idle(&self, enabled: bool) {
        self.auto_hide_when_idle.store(enabled, Ordering::Relaxed);
    }

    pub fn is_auto_hidden(&self) -> bool {
        self.auto_hidden.load(Ordering::Relaxed)
    }

    pub fn set_auto_hidden(&self, hidden: bool) {
        self.auto_hidden.store(hidden, Ordering::Relaxed);
    }

    pub fn has_active_media(&self) -> bool {
        self.has_active_media.load(Ordering::Relaxed)
    }

    pub fn set_has_active_media(&self, active: bool) {
        self.has_active_media.store(active, Ordering::Relaxed);
    }

    pub fn has_active_toast(&self) -> bool {
        self.has_active_toast.load(Ordering::Relaxed)
    }

    pub fn set_has_active_toast(&self, active: bool) {
        self.has_active_toast.store(active, Ordering::Relaxed);
    }

    pub fn has_pending_intercept(&self) -> bool {
        self.has_pending_intercept.load(Ordering::Relaxed)
    }

    pub fn has_shelf_items(&self) -> bool {
        self.has_shelf_items.load(Ordering::Relaxed)
    }

    pub fn set_has_shelf_items(&self, has_items: bool) {
        self.has_shelf_items.store(has_items, Ordering::Relaxed);
    }

    pub fn push_pending_intercept(&self, intercept: PendingIntercept) -> Vec<PendingIntercept> {
        let queue = if let Ok(mut guard) = self.pending_intercepts.lock() {
            // Avoid duplicate rapid intercepts for the exact same URL.
            guard.retain(|existing| existing.url != intercept.url);
            guard.push_back(intercept);
            while guard.len() > 8 {
                guard.pop_front();
            }
            guard.iter().cloned().collect::<Vec<_>>()
        } else {
            Vec::new()
        };
        self.has_pending_intercept
            .store(!queue.is_empty(), Ordering::Relaxed);
        queue
    }

    pub fn list_pending_intercepts(&self) -> Vec<PendingIntercept> {
        self.pending_intercepts
            .lock()
            .map(|guard| guard.iter().cloned().collect())
            .unwrap_or_default()
    }

    pub fn take_pending_intercept(
        &self,
        id: &str,
    ) -> (Option<PendingIntercept>, Vec<PendingIntercept>) {
        if let Ok(mut guard) = self.pending_intercepts.lock() {
            let pos = guard.iter().position(|item| item.id == id);
            let removed = pos.and_then(|idx| guard.remove(idx));
            let remaining: Vec<PendingIntercept> = guard.iter().cloned().collect();
            self.has_pending_intercept
                .store(!remaining.is_empty(), Ordering::Relaxed);
            (removed, remaining)
        } else {
            (None, Vec::new())
        }
    }

    pub fn is_ignoring_cursor(&self) -> bool {
        self.ignoring_cursor.load(Ordering::Relaxed)
    }

    pub fn set_ignoring_cursor(&self, ignoring: bool) {
        self.ignoring_cursor.store(ignoring, Ordering::Relaxed);
    }

    pub fn is_island_dragging(&self) -> bool {
        self.island_dragging.load(Ordering::Relaxed)
    }

    pub fn set_island_dragging(&self, dragging: bool) {
        self.island_dragging.store(dragging, Ordering::Relaxed);
    }

    pub fn island_mode(&self) -> IslandMode {
        IslandMode::from_u8(self.island_mode.load(Ordering::Relaxed))
    }

    pub fn set_island_mode(&self, mode: IslandMode) {
        self.island_mode.store(mode as u8, Ordering::Relaxed);
    }

    pub fn island_position(&self) -> IslandPosition {
        self.island_position
            .lock()
            .map(|guard| *guard)
            .unwrap_or_default()
    }

    pub fn set_island_position(&self, position: IslandPosition) {
        if let Ok(mut guard) = self.island_position.lock() {
            *guard = position.sanitized();
        }
    }

    /// Island is effectively visible unless hidden by the user, fullscreen app, active capture, or idle auto-hide.
    pub fn is_island_visible(&self) -> bool {
        !self.is_user_hidden()
            && !self.is_fullscreen_hidden()
            && !self.is_capture_hidden()
            && !self.is_auto_hidden()
    }

    pub fn set_pending_download_prefill(&self, prefill: Option<DownloadPrefill>) {
        if let Ok(mut slot) = self.pending_download_prefill.lock() {
            *slot = prefill;
        }
    }

    pub fn take_pending_download_prefill(&self) -> Option<DownloadPrefill> {
        self.pending_download_prefill
            .lock()
            .ok()
            .and_then(|mut slot| slot.take())
    }
}

#[cfg(test)]
mod tests {
    use super::{AppState, IslandMode};
    use crate::download::PendingIntercept;
    use crate::download::types::DownloadEngine;

    #[test]
    fn visibility_and_mode_reflect_state_flags() {
        let state = AppState::default();
        assert!(state.is_island_visible());
        assert_eq!(state.island_mode(), IslandMode::Idle);

        state.set_island_mode(IslandMode::Active);
        assert_eq!(state.island_mode(), IslandMode::Active);

        state.set_auto_hidden(true);
        assert!(!state.is_island_visible());
        state.set_auto_hidden(false);

        state.set_fullscreen_hidden(true);
        assert!(!state.is_island_visible());

        state.set_fullscreen_hidden(false);
        assert!(state.is_island_visible());

        state.set_user_hidden(true);
        assert!(!state.is_island_visible());
    }

    #[test]
    fn queues_deduplicates_and_consumes_pending_download_intercepts() {
        let state = AppState::default();
        assert!(!state.has_pending_intercept());

        let item = PendingIntercept {
            id: "icpt-1".to_string(),
            url: "https://example.com/app.zip".to_string(),
            filename: "app.zip".to_string(),
            host: "example.com".to_string(),
            file_size_bytes: Some(10_485_760),
            engine: DownloadEngine::Aria2,
            save_dir: "/downloads".to_string(),
            source: "Chrome".to_string(),
            cookies: Some("sid=abc".to_string()),
            user_agent: None,
            referer: None,
        };

        let queue = state.push_pending_intercept(item.clone());
        assert_eq!(queue.len(), 1);
        assert!(state.has_pending_intercept());

        // Duplicate URL replaces rather than stacking.
        let mut updated = item;
        updated.id = "icpt-2".to_string();
        let queue = state.push_pending_intercept(updated);
        assert_eq!(queue.len(), 1);
        assert_eq!(queue[0].id, "icpt-2");

        let (taken, remaining) = state.take_pending_intercept("icpt-2");
        assert!(taken.is_some());
        assert!(remaining.is_empty());
        assert!(!state.has_pending_intercept());
    }
}
