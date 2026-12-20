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

pub fn media_play_pause() -> Result<MediaSessionInfo, String> {
    if let Ok(mut guard) = mock_session().lock()
        && guard.active
    {
        guard.playback_state = match guard.playback_state {
            MediaPlaybackState::Playing => MediaPlaybackState::Paused,
            _ => MediaPlaybackState::Playing,
        };
    }
    debug!("media/mock: toggled play/pause");
    Ok(query_media_session())
}

pub fn media_seek(position_secs: u64) -> Result<MediaSessionInfo, String> {
    if let Ok(mut guard) = mock_session().lock()
        && guard.active
    {
        let max = guard.duration_seconds;
        let clamped = max.map_or(position_secs, |m| position_secs.min(m));
        guard.position_seconds = Some(clamped);
    }
    debug!("media/mock: seeked to {position_secs}s");
    Ok(query_media_session())
}

pub fn media_seek_to_live() -> Result<MediaSessionInfo, String> {
    if let Ok(mut guard) = mock_session().lock()
        && guard.active
    {
        // Live streams have no duration; jumping to live keeps the mock position at the end.
        guard.position_seconds = guard.duration_seconds;
    }
    debug!("media/mock: jumped back to live edge");
    Ok(query_media_session())
}

pub fn media_next() -> Result<MediaSessionInfo, String> {
    debug!("media/mock: skipped to next track");
    Ok(query_media_session())
}

pub fn media_previous() -> Result<MediaSessionInfo, String> {
    debug!("media/mock: skipped to previous track");
    Ok(query_media_session())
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
                thumbnail_data_url: None,
                position_seconds: Some(42),
                duration_seconds: Some(243),
            };
        }

        assert_eq!(
            query_media_session().playback_state,
            MediaPlaybackState::Playing
        );
        let toggled = media_play_pause().unwrap_or_else(|_| unreachable!());
        assert_eq!(toggled.playback_state, MediaPlaybackState::Paused);
        assert_eq!(
            query_media_session().playback_state,
            MediaPlaybackState::Paused
        );

        if let Ok(mut guard) = mock_session().lock() {
            *guard = MediaSessionInfo::default();
        }
    }
}
