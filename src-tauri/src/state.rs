use std::sync::atomic::{AtomicBool, AtomicU8, Ordering};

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

/// Shared runtime state managed by Tauri across the Island, Tray, and Lazy Dashboard.
#[derive(Debug, Default)]
pub struct AppState {
    user_hidden: AtomicBool,
    fullscreen_hidden: AtomicBool,
    island_mode: AtomicU8,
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

    pub fn island_mode(&self) -> IslandMode {
        IslandMode::from_u8(self.island_mode.load(Ordering::Relaxed))
    }

    pub fn set_island_mode(&self, mode: IslandMode) {
        self.island_mode.store(mode as u8, Ordering::Relaxed);
    }

    /// Island is effectively visible unless either hidden by the user or suppressed by a fullscreen app.
    pub fn is_island_visible(&self) -> bool {
        !self.is_user_hidden() && !self.is_fullscreen_hidden()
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

        state.set_fullscreen_hidden(true);
        assert!(!state.is_island_visible());

        state.set_fullscreen_hidden(false);
        assert!(state.is_island_visible());

        state.set_user_hidden(true);
        assert!(!state.is_island_visible());
    }
}
