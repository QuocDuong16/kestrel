use std::time::{Duration, Instant};

use tauri::{AppHandle, Emitter, Manager};
use tracing::{info, warn};

use super::types::SmartBoostEvent;
use crate::media::{MediaPlaybackState, query_media_session};
use crate::settings::SettingsStore;
use crate::state::AppState;
use crate::telemetry::sample_system_glance;

pub const SMART_BOOST_EVENT: &str = "cleaner:smart-boost";

const POLL_INTERVAL: Duration = Duration::from_secs(30);
const BOOST_COOLDOWN: Duration = Duration::from_secs(30 * 60);

/// Background watcher that triggers a quiet Zero-UAC PC Boost when Smart Boost is explicitly
/// enabled by the user, RAM reaches the configured threshold, no fullscreen game/video is active,
/// and the 30-minute cooldown has elapsed.
pub fn spawn_smart_boost_watcher(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut last_boost_at: Option<Instant> = None;

        // Wait briefly after startup so initial app boot stabilizes.
        tokio::time::sleep(Duration::from_secs(20)).await;

        loop {
            tokio::time::sleep(POLL_INTERVAL).await;

            let settings = app.state::<SettingsStore>().get();
            if !settings.smart_boost_enabled {
                continue;
            }

            let state = app.state::<AppState>();
            if state.is_fullscreen_hidden() {
                continue;
            }

            if last_boost_at.is_some_and(|t| t.elapsed() < BOOST_COOLDOWN) {
                continue;
            }

            let threshold = f32::from(settings.smart_boost_threshold_percent.clamp(70, 95));
            let glance = tokio::task::spawn_blocking(sample_system_glance).await.ok();
            let Some(glance) = glance else {
                continue;
            };
            if glance.memory_percent < threshold {
                continue;
            }

            let active_media = tokio::task::spawn_blocking(|| {
                let session = query_media_session();
                if session.active && session.playback_state == MediaPlaybackState::Playing {
                    Some(session.source_app)
                } else {
                    None
                }
            })
            .await
            .ok()
            .flatten();

            let boost_res =
                tokio::task::spawn_blocking(move || super::run_pc_boost(active_media.as_deref()))
                    .await;

            match boost_res {
                Ok(Ok(result)) => {
                    last_boost_at = Some(Instant::now());
                    info!(
                        ram_before = glance.memory_percent,
                        freed_ram = result.freed_ram_bytes,
                        freed_temp = result.freed_temp_bytes,
                        "Smart Boost triggered automatically"
                    );
                    let payload = SmartBoostEvent {
                        ram_percent_before: glance.memory_percent,
                        freed_ram_bytes: result.freed_ram_bytes,
                        freed_temp_bytes: result.freed_temp_bytes,
                    };
                    let _ = app.emit(SMART_BOOST_EVENT, payload);
                }
                Ok(Err(err)) => {
                    warn!(error = %err, "Smart Boost attempt failed");
                }
                Err(err) => {
                    warn!(error = %err, "Smart Boost background task panicked");
                }
            }
        }
    });
}
