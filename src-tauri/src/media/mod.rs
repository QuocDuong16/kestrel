#[cfg(not(target_os = "windows"))]
mod mock;
#[cfg(target_os = "windows")]
mod win;

use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use tracing::warn;

use crate::state::AppState;

pub const MEDIA_STATUS_EVENT: &str = "media:status";
const MEDIA_POLL_INTERVAL: Duration = Duration::from_millis(800);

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
    pub thumbnail_data_url: Option<String>,
    pub position_seconds: Option<u64>,
    pub duration_seconds: Option<u64>,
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
            thumbnail_data_url: None,
            position_seconds: None,
            duration_seconds: None,
        }
    }
}

#[cfg(not(target_os = "windows"))]
pub use mock::{
    media_next, media_play_pause, media_previous, media_seek, media_seek_to_live,
    query_media_session,
};
#[cfg(target_os = "windows")]
pub use win::{
    media_next, media_play_pause, media_previous, media_seek, media_seek_to_live,
    query_media_session,
};

/// Formats raw Windows SMTC `SourceAppUserModelId` into a clean display label.
#[cfg(any(target_os = "windows", test))]
pub fn format_source_app(raw_id: &str) -> String {
    let trimmed = raw_id.trim();
    if trimmed.is_empty() {
        return "Media".to_string();
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower.contains("spotify") {
        return "Spotify".to_string();
    }
    if lower.contains("brave") {
        return "Brave".to_string();
    }
    if lower.contains("coccoc") {
        return "Cốc Cốc".to_string();
    }
    if lower.contains("opera") {
        return "Opera".to_string();
    }
    if lower.contains("chrome") {
        return "Chrome".to_string();
    }
    if lower.contains("msedge") || lower.contains("edge") {
        return "Edge".to_string();
    }
    if lower.contains("firefox") {
        return "Firefox".to_string();
    }
    if lower.contains("applemusic") || lower.contains("itunes") {
        return "Apple Music".to_string();
    }
    if lower.contains("tidal") {
        return "TIDAL".to_string();
    }
    if lower.contains("vlc") {
        return "VLC".to_string();
    }
    if lower.contains("potplayer") {
        return "PotPlayer".to_string();
    }
    if lower.contains("mpv") {
        return "mpv".to_string();
    }
    if lower.contains("zunemusic") || lower.contains("mediaplayer") {
        return "Media Player".to_string();
    }
    if lower.contains("foobar") {
        return "foobar2000".to_string();
    }
    trimmed
        .rsplit(['\\', '/', '!'])
        .next()
        .unwrap_or(trimmed)
        .trim_end_matches(".exe")
        .to_string()
}

/// Resolves display title/artist for an SMTC session.
/// Active `Playing` sessions with missing metadata still activate with a `"Now Playing"` fallback
/// so browsers or video sites that omit title/artist tags still trigger Dynamic Island media UI.
#[cfg(any(target_os = "windows", test))]
pub fn resolve_media_metadata(
    title: &str,
    artist: &str,
    playback_state: MediaPlaybackState,
) -> Option<(String, String)> {
    let clean_title = title.trim();
    let clean_artist = artist.trim();
    if clean_title.is_empty() && clean_artist.is_empty() {
        if playback_state == MediaPlaybackState::Playing {
            return Some(("Now Playing".to_string(), String::new()));
        }
        return None;
    }
    let resolved_title = if clean_title.is_empty() {
        clean_artist.to_string()
    } else {
        clean_title.to_string()
    };
    let resolved_artist = if clean_title.is_empty() {
        String::new()
    } else {
        clean_artist.to_string()
    };
    Some((resolved_title, resolved_artist))
}

/// Encodes raw bytes into standard RFC 4648 base64 without adding an external crate dependency.
#[cfg(any(target_os = "windows", test))]
pub fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0];
        let b1 = *chunk.get(1).unwrap_or(&0);
        let b2 = *chunk.get(2).unwrap_or(&0);

        out.push(TABLE[(b0 >> 2) as usize] as char);
        out.push(TABLE[(((b0 & 0x03) << 4) | (b1 >> 4)) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[(((b1 & 0x0f) << 2) | (b2 >> 6)) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(b2 & 0x3f) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

/// Infers an image MIME type from header magic bytes (falling back to JPEG for SMTC artwork).
#[cfg(any(target_os = "windows", test))]
pub fn detect_image_mime(bytes: &[u8]) -> &'static str {
    if bytes.starts_with(&[0x89, b'P', b'N', b'G']) {
        "image/png"
    } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        "image/webp"
    } else if bytes.starts_with(b"GIF8") {
        "image/gif"
    } else {
        "image/jpeg"
    }
}

/// Syncs `AppState` and broadcasts the latest `MediaSessionInfo` immediately to all windows.
pub fn emit_media_snapshot(app: &AppHandle, info: &MediaSessionInfo) {
    let state = app.state::<AppState>();
    state.set_has_active_media(info.active && info.playback_state == MediaPlaybackState::Playing);
    let _ = app.emit(MEDIA_STATUS_EVENT, info);
}

/// Spawns a lightweight background watcher that tracks active OS media playback (Windows SMTC)
/// and emits `media:status` whenever track, playback state, artwork, or timeline changes.
pub fn spawn_media_watcher(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut previous = MediaSessionInfo::default();
        let mut ticker = tokio::time::interval(MEDIA_POLL_INTERVAL);
        ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);

        loop {
            ticker.tick().await;
            let current = match tokio::time::timeout(
                Duration::from_secs(4),
                tokio::task::spawn_blocking(query_media_session),
            )
            .await
            {
                Ok(Ok(info)) => info,
                Ok(Err(err)) => {
                    warn!(error = %err, "media watcher blocking task failed");
                    continue;
                }
                Err(_) => {
                    warn!("media watcher poll timed out after 4s; keeping last known state");
                    continue;
                }
            };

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

#[cfg(test)]
mod tests {
    use super::{
        MediaPlaybackState, detect_image_mime, encode_base64, format_source_app,
        resolve_media_metadata,
    };

    #[test]
    fn encodes_rfc4648_base64_vectors() {
        assert_eq!(encode_base64(b""), "");
        assert_eq!(encode_base64(b"f"), "Zg==");
        assert_eq!(encode_base64(b"fo"), "Zm8=");
        assert_eq!(encode_base64(b"foo"), "Zm9v");
        assert_eq!(encode_base64(b"foobar"), "Zm9vYmFy");
    }

    #[test]
    fn detects_common_artwork_mime_types() {
        assert_eq!(
            detect_image_mime(&[0x89, b'P', b'N', b'G', 0x0d]),
            "image/png"
        );
        assert_eq!(detect_image_mime(b"RIFF1234WEBPVP8 "), "image/webp");
        assert_eq!(detect_image_mime(&[0xff, 0xd8, 0xff, 0xe0]), "image/jpeg");
    }

    #[test]
    fn formats_known_browser_and_player_aumids() {
        assert_eq!(format_source_app("Brave.exe"), "Brave");
        assert_eq!(format_source_app("CocCoc.exe"), "Cốc Cốc");
        assert_eq!(format_source_app("MSEdge"), "Edge");
        assert_eq!(
            format_source_app("Microsoft.ZuneMusic_8wekyb3d8bbwe!Microsoft.ZuneMusic"),
            "Media Player"
        );
        assert_eq!(format_source_app(""), "Media");
    }

    #[test]
    fn falls_back_to_now_playing_when_playing_session_lacks_metadata() {
        assert_eq!(
            resolve_media_metadata("", "", MediaPlaybackState::Playing),
            Some(("Now Playing".to_string(), String::new()))
        );
        assert_eq!(
            resolve_media_metadata("", "", MediaPlaybackState::Paused),
            None
        );
        assert_eq!(
            resolve_media_metadata("  Song  ", " Artist ", MediaPlaybackState::Playing),
            Some(("Song".to_string(), "Artist".to_string()))
        );
    }
}
