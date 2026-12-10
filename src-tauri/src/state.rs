use std::sync::atomic::{AtomicBool, Ordering};

/// Shared runtime state managed by Tauri across the Island, Tray, and Lazy Dashboard.
#[derive(Debug, Default)]
pub struct AppState {
    user_hidden: AtomicBool,
    fullscreen_hidden: AtomicBool,
    island_expanded: AtomicBool,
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

    pub fn is_island_expanded(&self) -> bool {
        self.island_expanded.load(Ordering::Relaxed)
    }

    pub fn set_island_expanded(&self, expanded: bool) {
        self.island_expanded.store(expanded, Ordering::Relaxed);
    }

    /// Island is effectively visible unless either hidden by the user or suppressed by a fullscreen app.
    pub fn is_island_visible(&self) -> bool {
        !self.is_user_hidden() && !self.is_fullscreen_hidden()
    }
}

#[cfg(test)]
mod tests {
    use super::AppState;

    #[test]
    fn visibility_reflects_user_and_fullscreen_flags() {
        let state = AppState::default();
        assert!(state.is_island_visible());

        state.set_fullscreen_hidden(true);
        assert!(!state.is_island_visible());

        state.set_fullscreen_hidden(false);
        assert!(state.is_island_visible());

        state.set_user_hidden(true);
        assert!(!state.is_island_visible());
    }
}
