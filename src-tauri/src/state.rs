use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, AtomicU8, Ordering};

use crate::download::DownloadPrefill;

/// Visual display footprint of the Dynamic Island host window.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub enum IslandMode {
    Idle = 0,
    Active = 1,
    Expanded = 2,
}

impl IslandMode {
    pub fn from_u8(val: u8) -> Self {
        match val {
            1 => Self::Active,
            2 => Self::Expanded,
            _ => Self::Idle,
        }
    }

    pub fn from_str_mode(raw: &str) -> Self {
        match raw {
            "active" => Self::Active,
            "expanded" => Self::Expanded,
            _ => Self::Idle,
        }
    }
}

/// Shared runtime state managed by Tauri across the Island, Tray, Media, and Lazy Dashboard.
#[derive(Debug, Default)]
pub struct AppState {
    user_hidden: AtomicBool,
    fullscreen_hidden: AtomicBool,
    auto_hide_when_idle: AtomicBool,
    auto_hidden: AtomicBool,
    has_active_media: AtomicBool,
    has_active_toast: AtomicBool,
    ignoring_cursor: AtomicBool,
    island_mode: AtomicU8,
    pending_download_prefill: Mutex<Option<DownloadPrefill>>,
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

    pub fn is_ignoring_cursor(&self) -> bool {
        self.ignoring_cursor.load(Ordering::Relaxed)
    }

    pub fn set_ignoring_cursor(&self, ignoring: bool) {
        self.ignoring_cursor.store(ignoring, Ordering::Relaxed);
    }

    pub fn island_mode(&self) -> IslandMode {
        IslandMode::from_u8(self.island_mode.load(Ordering::Relaxed))
    }

    pub fn set_island_mode(&self, mode: IslandMode) {
        self.island_mode.store(mode as u8, Ordering::Relaxed);
    }

    /// Island is effectively visible unless hidden by the user, fullscreen app, or idle auto-hide.
    pub fn is_island_visible(&self) -> bool {
        !self.is_user_hidden() && !self.is_fullscreen_hidden() && !self.is_auto_hidden()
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
}
