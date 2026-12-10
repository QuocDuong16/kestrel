use std::sync::atomic::{AtomicI32, AtomicU64, Ordering};
use std::sync::{Arc, RwLock};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_updater::UpdaterExt;
use tracing::{debug, info, warn};

use crate::download::DownloadManager;
use crate::settings::{PendingReleaseNotes, SettingsStore};
use crate::tray;

pub const UPDATER_AVAILABLE_EVENT: &str = "updater:available";
pub const UPDATER_PROGRESS_EVENT: &str = "updater:progress";
const STARTUP_CHECK_DELAY: Duration = Duration::from_secs(5);

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WhatsNewNotice {
    pub version: String,
    pub body: Option<String>,
    pub date: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub available: bool,
    pub configured: bool,
    pub current_version: String,
    pub latest_version: Option<String>,
    pub body: Option<String>,
    pub date: Option<String>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgressEvent {
    pub stage: String,
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
    pub percent: Option<f64>,
    pub message: String,
}

#[derive(Default)]
pub struct UpdaterState {
    cached: RwLock<Option<UpdateCheckResult>>,
}

impl UpdaterState {
    pub fn get(&self) -> Option<UpdateCheckResult> {
        self.cached.read().ok().and_then(|guard| guard.clone())
    }

    pub fn set(&self, result: UpdateCheckResult) {
        if let Ok(mut guard) = self.cached.write() {
            *guard = Some(result);
        }
    }
}

/// Validates that a configured Tauri updater minisign public key is real and not a placeholder.
pub fn is_valid_configured_pubkey(raw: Option<&str>) -> bool {
    let Some(trimmed) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return false;
    };
    let upper = trimmed.to_ascii_uppercase();
    if upper.starts_with("REPLACE_WITH")
        || upper.starts_with("YOUR_")
        || upper.starts_with("TODO")
        || upper.contains("PLACEHOLDER")
    {
        return false;
    }
    trimmed.len() >= 32
        && trimmed.chars().all(|ch| {
            ch.is_ascii_alphanumeric() || matches!(ch, '+' | '/' | '=' | '_' | '-' | '\n' | '\r')
        })
}

fn resolve_effective_pubkey(app: &AppHandle) -> Option<String> {
    if let Ok(env_key) = std::env::var("KESTREL_UPDATER_PUBKEY")
        && is_valid_configured_pubkey(Some(&env_key))
    {
        return Some(env_key.trim().to_string());
    }

    let config_key = app
        .config()
        .plugins
        .0
        .get("updater")
        .and_then(|cfg| cfg.get("pubkey"))
        .and_then(|v| v.as_str());

    if is_valid_configured_pubkey(config_key) {
        config_key.map(|s| s.trim().to_string())
    } else {
        None
    }
}

/// Checks GitHub Releases (`latest.json`) for a newer signed Kestrel release.
/// Gracefully handles unconfigured pubkeys, dev builds, and offline hosts without crashing.
pub async fn check_for_updates(app: &AppHandle, silent: bool) -> UpdateCheckResult {
    let current_version = env!("CARGO_PKG_VERSION").to_string();

    let Some(pubkey) = resolve_effective_pubkey(app) else {
        debug!("updater pubkey not configured; skipping remote update check");
        let result = UpdateCheckResult {
            available: false,
            configured: false,
            current_version,
            latest_version: None,
            body: None,
            date: None,
            message: "Auto-update signing public key is not configured yet (set plugins.updater.pubkey in tauri.conf.json).".to_string(),
        };
        if let Some(state) = app.try_state::<UpdaterState>() {
            state.set(result.clone());
        }
        return result;
    };

    let builder = match app.updater_builder().pubkey(pubkey).build() {
        Ok(updater) => updater,
        Err(err) => {
            if silent {
                debug!(error = %err, "background updater init skipped");
            } else {
                warn!(error = %err, "failed to initialize updater client");
            }
            return UpdateCheckResult {
                available: false,
                configured: false,
                current_version,
                latest_version: None,
                body: None,
                date: None,
                message: format!("Updater configuration invalid: {err}"),
            };
        }
    };

    match builder.check().await {
        Ok(Some(update)) => {
            let latest = update.version.clone();
            let date_str = update.date.map(|dt| {
                format!(
                    "{:04}-{:02}-{:02}",
                    dt.year(),
                    u8::from(dt.month()),
                    dt.day()
                )
            });
            let result = UpdateCheckResult {
                available: true,
                configured: true,
                current_version,
                latest_version: Some(latest.clone()),
                body: update.body.clone(),
                date: date_str,
                message: format!("Kestrel v{latest} is ready to install."),
            };

            info!(version = %latest, "new Kestrel release available");
            if let Some(state) = app.try_state::<UpdaterState>() {
                state.set(result.clone());
            }
            tray::show_update_available_item(app, &latest);
            let _ = app.emit(UPDATER_AVAILABLE_EVENT, &result);
            result
        }
        Ok(None) => {
            let result = UpdateCheckResult {
                available: false,
                configured: true,
                current_version,
                latest_version: None,
                body: None,
                date: None,
                message: "You are running the latest version of Kestrel.".to_string(),
            };
            if let Some(state) = app.try_state::<UpdaterState>() {
                state.set(result.clone());
            }
            result
        }
        Err(err) => {
            if silent {
                debug!(error = %err, "silent startup update check skipped (offline or unavailable)");
            } else {
                warn!(error = %err, "update check failed");
            }
            UpdateCheckResult {
                available: false,
                configured: true,
                current_version,
                latest_version: None,
                body: None,
                date: None,
                message: if silent {
                    "Could not reach update server while offline.".to_string()
                } else {
                    format!("Could not check for updates: {err}")
                },
            }
        }
    }
}

/// Downloads the signed update package, verifies its signature, emits live progress events,
/// shuts down background sidecars cleanly, and restarts Kestrel into the new version.
pub async fn install_update(app: &AppHandle) -> Result<(), String> {
    let Some(pubkey) = resolve_effective_pubkey(app) else {
        return Err(
            "Updater public key is not configured yet (set plugins.updater.pubkey in tauri.conf.json)."
                .to_string(),
        );
    };

    let updater = app
        .updater_builder()
        .pubkey(pubkey)
        .build()
        .map_err(|err| format!("failed to build updater: {err}"))?;

    let Some(update) = updater
        .check()
        .await
        .map_err(|err| format!("failed to query release metadata: {err}"))?
    else {
        return Err("No update is currently available.".to_string());
    };

    let target_version = update.version.clone();
    let target_body = update.body.clone();
    let target_date = update.date.map(|dt| {
        format!(
            "{:04}-{:02}-{:02}",
            dt.year(),
            u8::from(dt.month()),
            dt.day()
        )
    });

    let _ = app.emit(
        UPDATER_PROGRESS_EVENT,
        &UpdateProgressEvent {
            stage: "downloading".to_string(),
            downloaded_bytes: 0,
            total_bytes: None,
            percent: Some(0.0),
            message: format!("Downloading Kestrel v{target_version}..."),
        },
    );

    let downloaded = Arc::new(AtomicU64::new(0));
    let last_pct = Arc::new(AtomicI32::new(-1));
    let app_for_chunk = app.clone();
    let app_for_finish = app.clone();
    let version_for_chunk = update.version.clone();

    let downloaded_for_chunk = Arc::clone(&downloaded);
    let last_pct_for_chunk = Arc::clone(&last_pct);
    let pending_notes_for_finish = PendingReleaseNotes {
        version: target_version.clone(),
        body: target_body.clone(),
        date: target_date.clone(),
    };

    let install_res = update
        .download_and_install(
            move |chunk_length, content_length| {
                let total_so_far = downloaded_for_chunk
                    .fetch_add(u64::try_from(chunk_length).unwrap_or(0), Ordering::Relaxed)
                    .saturating_add(u64::try_from(chunk_length).unwrap_or(0));

                let percent = content_length
                    .filter(|&len| len > 0)
                    .map(|len| ((total_so_far as f64 / len as f64) * 100.0).clamp(0.0, 100.0));
                let rounded = percent.map_or(-1, |p| p.round() as i32);
                let prev = last_pct_for_chunk.swap(rounded, Ordering::Relaxed);

                if rounded != prev || percent.is_none() {
                    let _ = app_for_chunk.emit(
                        UPDATER_PROGRESS_EVENT,
                        &UpdateProgressEvent {
                            stage: "downloading".to_string(),
                            downloaded_bytes: total_so_far,
                            total_bytes: content_length,
                            percent,
                            message: match percent {
                                Some(p) => format!(
                                    "Downloading Kestrel v{version_for_chunk} ({:.0}%)...",
                                    p
                                ),
                                None => format!("Downloading Kestrel v{version_for_chunk}..."),
                            },
                        },
                    );
                }
            },
            move || {
                // Persist release notes and shut down background sidecars BEFORE the Windows NSIS
                // installer launches, because NSIS kills `kestrel.exe` immediately and cannot
                // overwrite `aria2c.exe` / `yt-dlp.exe` while those child processes hold locks.
                if let Some(settings) = app_for_finish.try_state::<SettingsStore>() {
                    let _ = settings.update(|s| {
                        s.pending_release_notes = Some(pending_notes_for_finish.clone());
                    });
                }
                if let Some(manager) = app_for_finish.try_state::<DownloadManager>() {
                    manager.shutdown();
                    std::thread::sleep(Duration::from_millis(250));
                }

                let _ = app_for_finish.emit(
                    UPDATER_PROGRESS_EVENT,
                    &UpdateProgressEvent {
                        stage: "installing".to_string(),
                        downloaded_bytes: downloaded.load(Ordering::Relaxed),
                        total_bytes: None,
                        percent: Some(100.0),
                        message: "Verifying signature and applying update...".to_string(),
                    },
                );
            },
        )
        .await;

    if let Err(err) = install_res {
        let _ = app.emit(
            UPDATER_PROGRESS_EVENT,
            &UpdateProgressEvent {
                stage: "error".to_string(),
                downloaded_bytes: 0,
                total_bytes: None,
                percent: None,
                message: format!("Update failed: {err}"),
            },
        );
        return Err(format!("Failed to install update: {err}"));
    }

    let _ = app.emit(
        UPDATER_PROGRESS_EVENT,
        &UpdateProgressEvent {
            stage: "restarting".to_string(),
            downloaded_bytes: 0,
            total_bytes: None,
            percent: Some(100.0),
            message: "Update installed. Restarting Kestrel...".to_string(),
        },
    );

    if let Some(settings) = app.try_state::<SettingsStore>() {
        let _ = settings.update(|s| {
            s.pending_release_notes = Some(PendingReleaseNotes {
                version: target_version.clone(),
                body: target_body.clone(),
                date: target_date.clone(),
            });
        });
    }

    if let Some(manager) = app.try_state::<DownloadManager>() {
        manager.shutdown();
    }
    app.restart();
}

/// Evaluates whether the user should see a post-update "What's New" notice for `current_version`.
/// On a brand-new install (`last_seen_version == None` and no pending notes), records the current
/// version silently without showing an update notice.
pub fn resolve_whats_new_notice(
    store: &SettingsStore,
    current_version: &str,
) -> Option<WhatsNewNotice> {
    let snapshot = store.get();

    if let Some(pending) = snapshot.pending_release_notes
        && pending.version == current_version
    {
        return Some(WhatsNewNotice {
            version: pending.version,
            body: pending.body,
            date: pending.date,
        });
    }

    match snapshot.last_seen_version.as_deref() {
        None => {
            // Fresh install: seed baseline version quietly so first-time users aren't prompted.
            let _ = store.update(|s| {
                s.last_seen_version = Some(current_version.to_string());
                s.pending_release_notes = None;
            });
            None
        }
        Some(prev) if prev != current_version => Some(WhatsNewNotice {
            version: current_version.to_string(),
            body: None,
            date: None,
        }),
        Some(_) => None,
    }
}

pub fn dismiss_whats_new_notice(
    store: &SettingsStore,
    current_version: &str,
) -> Result<(), String> {
    store
        .update(|s| {
            s.last_seen_version = Some(current_version.to_string());
            s.pending_release_notes = None;
        })
        .map(|_| ())
}

/// Runs a single silent background update check 5 seconds after application startup.
pub fn spawn_startup_update_check(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(STARTUP_CHECK_DELAY).await;
        let _ = check_for_updates(&app, true).await;
    });
}

#[cfg(test)]
mod tests {
    use std::fs;

    use uuid::Uuid;

    use crate::settings::{PendingReleaseNotes, SettingsStore};

    use super::{dismiss_whats_new_notice, is_valid_configured_pubkey, resolve_whats_new_notice};

    #[test]
    fn rejects_empty_and_placeholder_updater_pubkeys() {
        assert!(!is_valid_configured_pubkey(None));
        assert!(!is_valid_configured_pubkey(Some("")));
        assert!(!is_valid_configured_pubkey(Some(
            "REPLACE_WITH_TAURI_UPDATER_PUBLIC_KEY"
        )));
        assert!(!is_valid_configured_pubkey(Some("TODO_INSERT_KEY")));
        assert!(!is_valid_configured_pubkey(Some("short")));
    }

    #[test]
    fn accepts_valid_base64_minisign_pubkey() {
        assert!(is_valid_configured_pubkey(Some(
            "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IEFCQ0RFRjAxMjM0NTY3ODkK"
        )));
    }

    #[test]
    fn shows_whats_new_after_update_and_clears_on_dismiss() {
        let dir = std::env::temp_dir().join(format!("kestrel-whatsnew-{}", Uuid::new_v4()));
        let store = SettingsStore::load_at(dir.join("settings.json"));

        // Fresh install: no popup, seeds last_seen_version = 0.1.0.
        assert_eq!(resolve_whats_new_notice(&store, "0.1.0"), None);
        assert_eq!(store.get().last_seen_version.as_deref(), Some("0.1.0"));

        // Simulate in-app update storing pending release notes for 0.2.0.
        let _ = store.update(|s| {
            s.pending_release_notes = Some(PendingReleaseNotes {
                version: "0.2.0".to_string(),
                body: Some("### Added\n- New Island media controls".to_string()),
                date: Some("2026-12-15".to_string()),
            });
        });

        let notice = resolve_whats_new_notice(&store, "0.2.0").unwrap_or_else(|| unreachable!());
        assert_eq!(notice.version, "0.2.0");
        assert!(
            notice
                .body
                .as_deref()
                .is_some_and(|b| b.contains("media controls"))
        );

        dismiss_whats_new_notice(&store, "0.2.0").unwrap_or_else(|_| unreachable!());
        assert_eq!(resolve_whats_new_notice(&store, "0.2.0"), None);
        assert_eq!(store.get().last_seen_version.as_deref(), Some("0.2.0"));
        assert!(store.get().pending_release_notes.is_none());

        let _ = fs::remove_dir_all(&dir);
    }
}
