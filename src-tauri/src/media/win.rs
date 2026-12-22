use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use windows::Media::Control::{
    GlobalSystemMediaTransportControlsSession, GlobalSystemMediaTransportControlsSessionManager,
    GlobalSystemMediaTransportControlsSessionMediaProperties,
    GlobalSystemMediaTransportControlsSessionPlaybackStatus,
};
use windows::Storage::Streams::DataReader;
use windows::Win32::System::Com::{COINIT_MULTITHREADED, CoInitializeEx, CoUninitialize};

use super::{
    MediaPlaybackState, MediaSessionInfo, detect_image_mime, encode_base64, format_source_app,
    resolve_media_metadata,
};

const MAX_THUMBNAIL_BYTES: u32 = 256 * 1024;
const TICKS_PER_SECOND: i64 = 10_000_000;

/// RAII guard ensuring the current worker thread has a valid WinRT/COM MTA apartment before
/// calling `GlobalSystemMediaTransportControlsSessionManager::RequestAsync()` or session methods.
/// Safely tolerates threads that are already initialized as STA (`RPC_E_CHANGED_MODE`).
struct ComMtaGuard {
    should_uninit: bool,
}

impl ComMtaGuard {
    fn enter() -> Self {
        // SAFETY: `CoInitializeEx` initializes COM on the current thread; if it returns S_OK or
        // S_FALSE (`is_ok()`), we balance it with `CoUninitialize()` on drop.
        let hr = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
        Self {
            should_uninit: hr.is_ok(),
        }
    }
}

impl Drop for ComMtaGuard {
    fn drop(&mut self) {
        if self.should_uninit {
            // SAFETY: Paired strictly with a successful `CoInitializeEx` on this thread.
            unsafe {
                CoUninitialize();
            }
        }
    }
}

struct CachedThumbnail {
    key: String,
    data_url: Option<String>,
}

fn thumbnail_cache() -> &'static Mutex<Option<CachedThumbnail>> {
    static CACHE: OnceLock<Mutex<Option<CachedThumbnail>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(None))
}

fn session_manager_cache()
-> &'static Mutex<Option<GlobalSystemMediaTransportControlsSessionManager>> {
    static MANAGER: OnceLock<Mutex<Option<GlobalSystemMediaTransportControlsSessionManager>>> =
        OnceLock::new();
    MANAGER.get_or_init(|| Mutex::new(None))
}

fn acquire_session_manager(
    force_refresh: bool,
) -> Option<GlobalSystemMediaTransportControlsSessionManager> {
    if !force_refresh
        && let Ok(guard) = session_manager_cache().lock()
        && let Some(existing) = guard.as_ref()
    {
        return Some(existing.clone());
    }

    let fresh = GlobalSystemMediaTransportControlsSessionManager::RequestAsync()
        .ok()?
        .join()
        .ok()?;

    if let Ok(mut guard) = session_manager_cache().lock() {
        *guard = Some(fresh.clone());
    }
    Some(fresh)
}

fn pick_best_session(
    manager: &GlobalSystemMediaTransportControlsSessionManager,
) -> Result<Option<GlobalSystemMediaTransportControlsSession>, windows::core::Error> {
    // Prefer an actively Playing session, then Changing (buffering/switching), when multiple
    // players (e.g. Chrome + Spotify) exist simultaneously.
    let sessions = manager.GetSessions()?;
    let count = sessions.Size().unwrap_or(0);
    let mut changing_fallback: Option<GlobalSystemMediaTransportControlsSession> = None;
    for idx in 0..count {
        if let Ok(candidate) = sessions.GetAt(idx)
            && let Ok(info) = candidate.GetPlaybackInfo()
            && let Ok(status) = info.PlaybackStatus()
        {
            if status == GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing {
                return Ok(Some(candidate));
            }
            if changing_fallback.is_none()
                && status == GlobalSystemMediaTransportControlsSessionPlaybackStatus::Changing
            {
                changing_fallback = Some(candidate);
            }
        }
    }
    if changing_fallback.is_some() {
        return Ok(changing_fallback);
    }

    Ok(manager.GetCurrentSession().ok())
}

fn current_smtc_session() -> Option<GlobalSystemMediaTransportControlsSession> {
    if let Some(manager) = acquire_session_manager(false)
        && let Ok(session) = pick_best_session(&manager)
    {
        return session;
    }

    // Cached manager may have become stale (e.g. Windows Media Service restarted); retry fresh once.
    let fresh = acquire_session_manager(true)?;
    pick_best_session(&fresh).ok().flatten()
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
    let _com = ComMtaGuard::enter();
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
    let raw_title = props
        .as_ref()
        .and_then(|p| p.Title().ok())
        .map(|s| s.to_string_lossy().trim().to_string())
        .unwrap_or_default();
    let raw_artist = props
        .as_ref()
        .and_then(|p| p.Artist().ok())
        .map(|s| s.to_string_lossy().trim().to_string())
        .unwrap_or_default();

    let Some((title, artist)) = resolve_media_metadata(&raw_title, &raw_artist, playback_state)
    else {
        return MediaSessionInfo::default();
    };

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
    let _com = ComMtaGuard::enter();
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

pub fn media_seek(position_secs: u64) -> Result<MediaSessionInfo, String> {
    let _com = ComMtaGuard::enter();
    let session =
        current_smtc_session().ok_or_else(|| "No active Windows media session.".to_string())?;

    let seekable = session
        .GetPlaybackInfo()
        .ok()
        .and_then(|info| info.Controls().ok())
        .and_then(|controls| controls.IsPlaybackPositionEnabled().ok())
        .unwrap_or(false);
    if !seekable {
        return Err(
            "This app does not allow seeking from outside players (no timeline control)."
                .to_string(),
        );
    }

    let ticks = i64::try_from(position_secs)
        .ok()
        .and_then(|secs| secs.checked_mul(TICKS_PER_SECOND))
        .ok_or_else(|| "Requested seek position is out of range.".to_string())?;

    session
        .TryChangePlaybackPositionAsync(ticks)
        .map_err(|err| format!("SMTC seek failed: {err}"))?
        .join()
        .map_err(|err| format!("SMTC seek join failed: {err}"))?;

    // SMTC reports the new position asynchronously; give it a beat before re-reading.
    std::thread::sleep(Duration::from_millis(120));
    Ok(query_media_session())
}

/// Jumps a live stream back to its newest point (the live edge) via Windows SMTC.
///
/// Checks both `EndTime` and `MaxSeekTime` because some players expose a seekable DVR ceiling in
/// `MaxSeekTime` even when `EndTime` is 0. For Chromium/YouTube livestreams that expose neither
/// (`duration = Infinity`), `control_media_seek_to_live` first routes through the Kestrel Chrome
/// Extension WebSocket bridge before falling back here.
pub fn media_seek_to_live() -> Result<MediaSessionInfo, String> {
    let _com = ComMtaGuard::enter();
    let session =
        current_smtc_session().ok_or_else(|| "No active Windows media session.".to_string())?;

    let timeline = session
        .GetTimelineProperties()
        .map_err(|err| format!("SMTC timeline unavailable: {err}"))?;
    let start_ticks = timeline.StartTime().map(|t| t.duration).unwrap_or(0);
    let end_ticks = timeline.EndTime().map(|t| t.duration).unwrap_or(0);
    let max_seek_ticks = timeline.MaxSeekTime().map(|t| t.duration).unwrap_or(0);
    let pos_ticks = timeline.Position().map(|t| t.duration).unwrap_or(0);
    let live_edge = end_ticks.max(max_seek_ticks);
    if live_edge <= start_ticks {
        return Err(
            "Stream does not expose a live edge via Windows SMTC — connect Kestrel Chrome Extension for YouTube live."
                .to_string(),
        );
    }

    // Keep a 3s safety margin behind the reported live edge: YouTube DASH segments are 2-5s and
    // seeking within 0.5s of EOF can trip HTML5 `ended` -> Autoplay skipping to the next video.
    // If playback is already within 4s of the live edge, simply resume without risking a seek.
    const LIVE_EDGE_MARGIN_TICKS: i64 = 3 * TICKS_PER_SECOND;
    const ALREADY_LIVE_THRESHOLD_TICKS: i64 = 4 * TICKS_PER_SECOND;
    let behind_ticks = live_edge.saturating_sub(pos_ticks);
    if behind_ticks > ALREADY_LIVE_THRESHOLD_TICKS {
        let target_ticks = live_edge
            .saturating_sub(LIVE_EDGE_MARGIN_TICKS)
            .max(start_ticks);
        // Note: Chromium's SMTC handler executes the seek asynchronously and often returns
        // `Ok(false)` for live streams even when the jump succeeds, so only fail on WinRT errors.
        let _ = session
            .TryChangePlaybackPositionAsync(target_ticks)
            .map_err(|err| format!("SMTC live seek failed: {err}"))?
            .join()
            .map_err(|err| format!("SMTC live seek join failed: {err}"))?;
    }
    let _ = session.TryPlayAsync().and_then(|op| op.join());

    std::thread::sleep(Duration::from_millis(120));
    Ok(query_media_session())
}

pub fn media_next() -> Result<MediaSessionInfo, String> {
    let _com = ComMtaGuard::enter();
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
    let _com = ComMtaGuard::enter();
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
