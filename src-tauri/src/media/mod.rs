#[cfg(not(target_os = "windows"))]
mod mock;
#[cfg(target_os = "windows")]
mod win;

use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

use crate::state::AppState;

pub const MEDIA_STATUS_EVENT: &str = "media:status";
const MEDIA_POLL_INTERVAL: Duration = Duration::from_millis(1500);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum MediaPlaybackState {
    Playing,
    Paused,
    Stopped,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaSessionInfo {
    pub active: bool,
    pub title: String,
    pub artist: String,
    pub source_app: String,
    pub playback_state: MediaPlaybackState,
    pub can_next: bool,
    pub can_previous: bool,
}

impl Default for MediaSessionInfo {
    fn default() -> Self {
        Self {
            active: false,
            title: String::new(),
            artist: String::new(),
            source_app: String::new(),
            playback_state: MediaPlaybackState::Stopped,
            can_next: false,
            can_previous: false,
        }
    }
}

#[cfg(not(target_os = "windows"))]
pub use mock::{media_next, media_play_pause, media_previous, query_media_session};
#[cfg(target_os = "windows")]
pub use win::{media_next, media_play_pause, media_previous, query_media_session};

/// Spawns a lightweight background watcher that tracks active OS media playback (Windows SMTC)
/// and emits `media:status` only when track/state changes.
pub fn spawn_media_watcher(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut previous = MediaSessionInfo::default();
        let mut ticker = tokio::time::interval(MEDIA_POLL_INTERVAL);
        ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);

        loop {
            ticker.tick().await;
            let current = tokio::task::spawn_blocking(query_media_session)
                .await
                .unwrap_or_default();

            let state = app.state::<AppState>();
            state.set_has_active_media(
                current.active && current.playback_state == MediaPlaybackState::Playing,
            );

            if current != previous {
                previous = current.clone();
                let _ = app.emit(MEDIA_STATUS_EVENT, &current);
            }
        }
    });
}
