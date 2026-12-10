use std::sync::{Mutex, OnceLock};

use tracing::debug;

use super::{MediaPlaybackState, MediaSessionInfo};

fn mock_session() -> &'static Mutex<MediaSessionInfo> {
    static SESSION: OnceLock<Mutex<MediaSessionInfo>> = OnceLock::new();
    SESSION.get_or_init(|| Mutex::new(MediaSessionInfo::default()))
}

/// Linux development stub for Windows SMTC media detection.
pub fn query_media_session() -> MediaSessionInfo {
    mock_session()
        .lock()
        .map(|guard| guard.clone())
        .unwrap_or_default()
}

pub fn media_play_pause() -> Result<(), String> {
    if let Ok(mut guard) = mock_session().lock()
        && guard.active
    {
        guard.playback_state = match guard.playback_state {
            MediaPlaybackState::Playing => MediaPlaybackState::Paused,
            _ => MediaPlaybackState::Playing,
        };
    }
    debug!("media/mock: toggled play/pause");
    Ok(())
}

pub fn media_next() -> Result<(), String> {
    debug!("media/mock: skipped to next track");
    Ok(())
}

pub fn media_previous() -> Result<(), String> {
    debug!("media/mock: skipped to previous track");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{
        MediaPlaybackState, MediaSessionInfo, media_play_pause, mock_session, query_media_session,
    };

    #[test]
    fn mock_media_toggles_playback_state() {
        if let Ok(mut guard) = mock_session().lock() {
            *guard = MediaSessionInfo {
                active: true,
                title: "Midnight City".to_string(),
                artist: "M83".to_string(),
                source_app: "Spotify".to_string(),
                playback_state: MediaPlaybackState::Playing,
                can_next: true,
                can_previous: true,
            };
        }

        assert_eq!(
            query_media_session().playback_state,
            MediaPlaybackState::Playing
        );
        assert!(media_play_pause().is_ok());
        assert_eq!(
            query_media_session().playback_state,
            MediaPlaybackState::Paused
        );

        if let Ok(mut guard) = mock_session().lock() {
            *guard = MediaSessionInfo::default();
        }
    }
}
