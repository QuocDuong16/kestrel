use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use windows::Media::Control::{
    GlobalSystemMediaTransportControlsSession, GlobalSystemMediaTransportControlsSessionManager,
    GlobalSystemMediaTransportControlsSessionMediaProperties,
    GlobalSystemMediaTransportControlsSessionPlaybackStatus,
};
use windows::Storage::Streams::DataReader;

use super::{MediaPlaybackState, MediaSessionInfo, detect_image_mime, encode_base64};

const MAX_THUMBNAIL_BYTES: u32 = 256 * 1024;
const TICKS_PER_SECOND: i64 = 10_000_000;

struct CachedThumbnail {
    key: String,
    data_url: Option<String>,
}

fn thumbnail_cache() -> &'static Mutex<Option<CachedThumbnail>> {
    static CACHE: OnceLock<Mutex<Option<CachedThumbnail>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(None))
}

fn current_smtc_session() -> Option<GlobalSystemMediaTransportControlsSession> {
    let manager = GlobalSystemMediaTransportControlsSessionManager::RequestAsync()
        .ok()?
        .join()
        .ok()?;

    // Prefer an actively playing session when multiple players (e.g. Chrome + Spotify) exist.
    if let Ok(sessions) = manager.GetSessions() {
        let count = sessions.Size().unwrap_or(0);
        for idx in 0..count {
            if let Ok(candidate) = sessions.GetAt(idx)
                && let Ok(info) = candidate.GetPlaybackInfo()
                && info.PlaybackStatus().ok()
                    == Some(GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing)
            {
                return Some(candidate);
            }
        }
    }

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

fn read_thumbnail_data_url(
    props: &GlobalSystemMediaTransportControlsSessionMediaProperties,
    cache_key: &str,
) -> Option<String> {
    if let Ok(guard) = thumbnail_cache().lock()
        && let Some(cached) = guard.as_ref()
        && cached.key == cache_key
    {
        return cached.data_url.clone();
    }

    let extracted = (|| -> Option<String> {
        let thumb_ref = props.Thumbnail().ok()?;
        let stream = thumb_ref.OpenReadAsync().ok()?.join().ok()?;
        let size_u64 = stream.Size().ok()?;
        if size_u64 == 0 {
            return None;
        }
        let read_len = u32::try_from(size_u64.min(u64::from(MAX_THUMBNAIL_BYTES))).ok()?;
        let reader = DataReader::CreateDataReader(&stream).ok()?;
        let loaded = reader.LoadAsync(read_len).ok()?.join().ok()?;
        if loaded == 0 {
            return None;
        }
        let mut bytes = vec![0u8; loaded as usize];
        reader.ReadBytes(&mut bytes).ok()?;

        let content_type = stream
            .ContentType()
            .ok()
            .map(|ct| ct.to_string_lossy())
            .filter(|ct| ct.starts_with("image/"));
        let mime = content_type
            .as_deref()
            .unwrap_or_else(|| detect_image_mime(&bytes));
        Some(format!("data:{mime};base64,{}", encode_base64(&bytes)))
    })();

    if let Ok(mut guard) = thumbnail_cache().lock() {
        *guard = Some(CachedThumbnail {
            key: cache_key.to_string(),
            data_url: extracted.clone(),
        });
    }

    extracted
}

fn query_timeline_seconds(
    session: &GlobalSystemMediaTransportControlsSession,
) -> (Option<u64>, Option<u64>) {
    let Ok(timeline) = session.GetTimelineProperties() else {
        return (None, None);
    };
    let start_ticks = timeline.StartTime().map(|t| t.duration).unwrap_or(0);
    let end_ticks = timeline.EndTime().map(|t| t.duration).unwrap_or(0);
    let pos_ticks = timeline.Position().map(|t| t.duration).unwrap_or(0);

    let duration_ticks = end_ticks.saturating_sub(start_ticks);
    if duration_ticks <= 0 {
        return (None, None);
    }
    let elapsed_ticks = pos_ticks
        .saturating_sub(start_ticks)
        .clamp(0, duration_ticks);
    let position_seconds = u64::try_from(elapsed_ticks / TICKS_PER_SECOND).ok();
    let duration_seconds = u64::try_from(duration_ticks / TICKS_PER_SECOND).ok();
    (position_seconds, duration_seconds)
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
        GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing
        | GlobalSystemMediaTransportControlsSessionPlaybackStatus::Changing => {
            MediaPlaybackState::Playing
        }
        GlobalSystemMediaTransportControlsSessionPlaybackStatus::Paused
        | GlobalSystemMediaTransportControlsSessionPlaybackStatus::Opened => {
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
    let source_app = format_source_app(&source_raw);

    let cache_key = format!("{source_app}|{title}|{artist}");
    let thumbnail_data_url = props
        .as_ref()
        .and_then(|p| read_thumbnail_data_url(p, &cache_key));
    let (position_seconds, duration_seconds) = query_timeline_seconds(&session);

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
        source_app,
        playback_state,
        can_next,
        can_previous,
        thumbnail_data_url,
        position_seconds,
        duration_seconds,
    }
}

pub fn media_play_pause() -> Result<MediaSessionInfo, String> {
    let session =
        current_smtc_session().ok_or_else(|| "No active Windows media session.".to_string())?;
    let initial_status = session
        .GetPlaybackInfo()
        .ok()
        .and_then(|info| info.PlaybackStatus().ok());

    let expected_state = match initial_status {
        Some(GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing) => {
            let paused = session
                .TryPauseAsync()
                .ok()
                .and_then(|op| op.join().ok())
                .unwrap_or(false);
            if !paused {
                let _ = session.TryTogglePlayPauseAsync().and_then(|op| op.join());
            }
            MediaPlaybackState::Paused
        }
        Some(GlobalSystemMediaTransportControlsSessionPlaybackStatus::Paused)
        | Some(GlobalSystemMediaTransportControlsSessionPlaybackStatus::Opened) => {
            let played = session
                .TryPlayAsync()
                .ok()
                .and_then(|op| op.join().ok())
                .unwrap_or(false);
            if !played {
                let _ = session.TryTogglePlayPauseAsync().and_then(|op| op.join());
            }
            MediaPlaybackState::Playing
        }
        _ => {
            session
                .TryTogglePlayPauseAsync()
                .map_err(|err| format!("SMTC play/pause failed: {err}"))?
                .join()
                .map_err(|err| format!("SMTC play/pause join failed: {err}"))?;
            MediaPlaybackState::Playing
        }
    };

    // Wait briefly for browsers like Chrome to publish the updated PlaybackStatus to SMTC.
    for _ in 0..5 {
        std::thread::sleep(Duration::from_millis(70));
        let refreshed = query_media_session();
        if refreshed.active && refreshed.playback_state == expected_state {
            return Ok(refreshed);
        }
    }

    let mut fallback = query_media_session();
    if fallback.active {
        fallback.playback_state = expected_state;
    }
    Ok(fallback)
}

pub fn media_next() -> Result<MediaSessionInfo, String> {
    let session =
        current_smtc_session().ok_or_else(|| "No active Windows media session.".to_string())?;
    session
        .TrySkipNextAsync()
        .map_err(|err| format!("SMTC next track failed: {err}"))?
        .join()
        .map_err(|err| format!("SMTC next track join failed: {err}"))?;
    std::thread::sleep(Duration::from_millis(120));
    Ok(query_media_session())
}

pub fn media_previous() -> Result<MediaSessionInfo, String> {
    let session =
        current_smtc_session().ok_or_else(|| "No active Windows media session.".to_string())?;
    session
        .TrySkipPreviousAsync()
        .map_err(|err| format!("SMTC previous track failed: {err}"))?
        .join()
        .map_err(|err| format!("SMTC previous track join failed: {err}"))?;
    std::thread::sleep(Duration::from_millis(120));
    Ok(query_media_session())
}
