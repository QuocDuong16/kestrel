use windows::Media::Control::{
    GlobalSystemMediaTransportControlsSession, GlobalSystemMediaTransportControlsSessionManager,
    GlobalSystemMediaTransportControlsSessionPlaybackStatus,
};

use super::{MediaPlaybackState, MediaSessionInfo};

fn current_smtc_session() -> Option<GlobalSystemMediaTransportControlsSession> {
    let manager = GlobalSystemMediaTransportControlsSessionManager::RequestAsync()
        .ok()?
        .join()
        .ok()?;
    manager.GetCurrentSession().ok()
}

fn format_source_app(raw_id: &str) -> String {
    let trimmed = raw_id.trim();
    if trimmed.is_empty() {
        return "Media".to_string();
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower.contains("spotify") {
        return "Spotify".to_string();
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
    if lower.contains("vlc") {
        return "VLC".to_string();
    }
    trimmed
        .rsplit(['\\', '/', '!'])
        .next()
        .unwrap_or(trimmed)
        .trim_end_matches(".exe")
        .to_string()
}

/// Queries the active Windows Global System Media Transport Controls (SMTC) session.
pub fn query_media_session() -> MediaSessionInfo {
    let Some(session) = current_smtc_session() else {
        return MediaSessionInfo::default();
    };

    let Ok(playback_info) = session.GetPlaybackInfo() else {
        return MediaSessionInfo::default();
    };
    let status = playback_info
        .PlaybackStatus()
        .unwrap_or(GlobalSystemMediaTransportControlsSessionPlaybackStatus::Stopped);

    let playback_state = match status {
        GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing => {
            MediaPlaybackState::Playing
        }
        GlobalSystemMediaTransportControlsSessionPlaybackStatus::Paused => {
            MediaPlaybackState::Paused
        }
        _ => MediaPlaybackState::Stopped,
    };

    if playback_state == MediaPlaybackState::Stopped {
        return MediaSessionInfo::default();
    }

    let props = session
        .TryGetMediaPropertiesAsync()
        .ok()
        .and_then(|op| op.join().ok());
    let title = props
        .as_ref()
        .and_then(|p| p.Title().ok())
        .map(|s| s.to_string_lossy().trim().to_string())
        .unwrap_or_default();
    let artist = props
        .as_ref()
        .and_then(|p| p.Artist().ok())
        .map(|s| s.to_string_lossy().trim().to_string())
        .unwrap_or_default();

    if title.is_empty() && artist.is_empty() {
        return MediaSessionInfo::default();
    }

    let source_raw = session
        .SourceAppUserModelId()
        .map(|s| s.to_string_lossy())
        .unwrap_or_default();

    let controls = playback_info.Controls().ok();
    let can_next = controls
        .as_ref()
        .and_then(|c| c.IsNextEnabled().ok())
        .unwrap_or(true);
    let can_previous = controls
        .as_ref()
        .and_then(|c| c.IsPreviousEnabled().ok())
        .unwrap_or(true);

    MediaSessionInfo {
        active: true,
        title,
        artist,
        source_app: format_source_app(&source_raw),
        playback_state,
        can_next,
        can_previous,
    }
}

pub fn media_play_pause() -> Result<(), String> {
    let session =
        current_smtc_session().ok_or_else(|| "No active Windows media session.".to_string())?;
    session
        .TryTogglePlayPauseAsync()
        .map_err(|err| format!("SMTC play/pause failed: {err}"))?
        .join()
        .map_err(|err| format!("SMTC play/pause join failed: {err}"))?;
    Ok(())
}

pub fn media_next() -> Result<(), String> {
    let session =
        current_smtc_session().ok_or_else(|| "No active Windows media session.".to_string())?;
    session
        .TrySkipNextAsync()
        .map_err(|err| format!("SMTC next track failed: {err}"))?
        .join()
        .map_err(|err| format!("SMTC next track join failed: {err}"))?;
    Ok(())
}

pub fn media_previous() -> Result<(), String> {
    let session =
        current_smtc_session().ok_or_else(|| "No active Windows media session.".to_string())?;
    session
        .TrySkipPreviousAsync()
        .map_err(|err| format!("SMTC previous track failed: {err}"))?
        .join()
        .map_err(|err| format!("SMTC previous track join failed: {err}"))?;
    Ok(())
}
