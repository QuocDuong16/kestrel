#[cfg(not(target_os = "windows"))]
mod mock;
#[cfg(target_os = "windows")]
mod win;

use std::collections::HashMap;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};

pub const HUD_EVENT: &str = "island:hud-event";
pub const PRIVACY_STATE_EVENT: &str = "island:privacy-state";

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PrivacySnapshot {
    pub mic_active_apps: Vec<String>,
    pub cam_active_apps: Vec<String>,
    pub mic_muted: bool,
    pub mic_device_name: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioSnapshot {
    pub percent: u8,
    pub muted: bool,
    pub device_name: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BluetoothDeviceBattery {
    pub device_name: String,
    pub battery_percent: u8,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct LockKeysSnapshot {
    pub caps_lock: bool,
    pub num_lock: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum SystemHudEvent {
    #[serde(rename_all = "camelCase")]
    Volume {
        percent: u8,
        muted: bool,
        device_name: String,
    },
    #[serde(rename_all = "camelCase")]
    Bluetooth {
        device_name: String,
        battery_percent: Option<u8>,
        connected: bool,
    },
    #[serde(rename_all = "camelCase")]
    LockKey { key: String, enabled: bool },
    #[serde(rename_all = "camelCase")]
    Mic { muted: bool, device_name: String },
    #[serde(rename_all = "camelCase")]
    Privacy {
        app_name: String,
        mic_active: bool,
        cam_active: bool,
    },
}

/// Normalizes a Windows `ConsentStore` subkey name (either `#`-delimited NonPackaged exe path
/// or Packaged UWP family name) into a clean human-readable app label.
#[cfg(any(target_os = "windows", test))]
pub fn normalize_consent_app_name(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("NonPackaged") {
        return None;
    }

    // NonPackaged keys encode paths with `#` separators, e.g. `C:#Users#me#...#Discord.exe`.
    let candidate = if trimmed.contains('#') {
        let leaf = trimmed.rsplit('#').next().unwrap_or(trimmed);
        leaf.strip_suffix(".exe")
            .or_else(|| leaf.strip_suffix(".EXE"))
            .unwrap_or(leaf)
    } else {
        // Packaged app key e.g. `Microsoft.WindowsCamera_8wekyb3d8bbwe`.
        let base = trimmed.split('_').next().unwrap_or(trimmed);
        base.rsplit('.').next().unwrap_or(base)
    };

    let lower = candidate.to_ascii_lowercase();
    if lower.is_empty() || lower == "kestrel" || lower == "svchost" || lower == "audiodg" {
        return None;
    }

    let pretty = match lower.as_str() {
        "chrome" => "Chrome".to_string(),
        "msedge" => "Edge".to_string(),
        "firefox" => "Firefox".to_string(),
        "brave" => "Brave".to_string(),
        "discord" | "discordptb" | "discordcanary" => "Discord".to_string(),
        "ms-teams" | "teams" => "Teams".to_string(),
        "zoom" => "Zoom".to_string(),
        "obs64" | "obs32" => "OBS".to_string(),
        "slack" => "Slack".to_string(),
        "telegram" => "Telegram".to_string(),
        "zalo" => "Zalo".to_string(),
        "skype" => "Skype".to_string(),
        "windowscamera" => "Camera".to_string(),
        "soundrecorder" => "Recorder".to_string(),
        _ => {
            let mut chars = candidate.chars();
            let first = chars.next()?;
            format!("{}{}", first.to_uppercase(), chars.as_str())
        }
    };
    Some(pretty)
}

pub fn get_privacy_snapshot() -> PrivacySnapshot {
    #[cfg(target_os = "windows")]
    {
        win::read_privacy_snapshot()
    }
    #[cfg(not(target_os = "windows"))]
    {
        mock::read_privacy_snapshot()
    }
}

pub fn toggle_mic_mute(app: &AppHandle) -> Result<PrivacySnapshot, String> {
    #[cfg(target_os = "windows")]
    {
        win::toggle_mic_mute()?;
    }
    #[cfg(not(target_os = "windows"))]
    {
        mock::toggle_mic_mute();
    }
    let snap = get_privacy_snapshot();
    let _ = app.emit(PRIVACY_STATE_EVENT, &snap);
    let _ = app.emit(
        HUD_EVENT,
        SystemHudEvent::Mic {
            muted: snap.mic_muted,
            device_name: snap.mic_device_name.clone(),
        },
    );
    Ok(snap)
}

pub fn get_audio_snapshot() -> AudioSnapshot {
    #[cfg(target_os = "windows")]
    {
        win::read_audio_snapshot().unwrap_or(AudioSnapshot {
            percent: 0,
            muted: false,
            device_name: "Audio".to_string(),
        })
    }
    #[cfg(not(target_os = "windows"))]
    {
        mock::read_audio_snapshot()
    }
}

pub fn set_system_volume(percent: u8) -> Result<AudioSnapshot, String> {
    let clamped = percent.min(100);
    #[cfg(target_os = "windows")]
    {
        win::set_system_volume(clamped)
    }
    #[cfg(not(target_os = "windows"))]
    {
        Ok(mock::set_system_volume(clamped))
    }
}

pub fn toggle_system_mute() -> Result<AudioSnapshot, String> {
    #[cfg(target_os = "windows")]
    {
        win::toggle_system_mute()
    }
    #[cfg(not(target_os = "windows"))]
    {
        Ok(mock::toggle_system_mute())
    }
}

/// Computes HUD events from a Bluetooth battery poll diff without firing noise on tiny 1% jitter.
pub fn diff_bluetooth_batteries(
    prev: &HashMap<String, u8>,
    current: &[BluetoothDeviceBattery],
) -> Vec<SystemHudEvent> {
    let mut events = Vec::new();
    let mut current_map: HashMap<&str, u8> = HashMap::new();

    for dev in current {
        current_map.insert(dev.device_name.as_str(), dev.battery_percent);
        match prev.get(&dev.device_name) {
            None => {
                events.push(SystemHudEvent::Bluetooth {
                    device_name: dev.device_name.clone(),
                    battery_percent: Some(dev.battery_percent),
                    connected: true,
                });
            }
            Some(&old_pct) => {
                // Notify on meaningful battery drops (e.g. crossing <= 20% or >= 10% change).
                let delta = old_pct.abs_diff(dev.battery_percent);
                let crossed_low = old_pct > 20 && dev.battery_percent <= 20;
                if crossed_low || delta >= 10 {
                    events.push(SystemHudEvent::Bluetooth {
                        device_name: dev.device_name.clone(),
                        battery_percent: Some(dev.battery_percent),
                        connected: true,
                    });
                }
            }
        }
    }

    for name in prev.keys() {
        if !current_map.contains_key(name.as_str()) {
            events.push(SystemHudEvent::Bluetooth {
                device_name: name.clone(),
                battery_percent: None,
                connected: false,
            });
        }
    }

    events
}

/// Spawns a single ultra-lightweight OS watcher thread monitoring system volume/mute/output
/// device switches, CapsLock/NumLock toggles, and Bluetooth battery connections for Dynamic Island.
pub fn spawn_hud_watcher(app: AppHandle) {
    let _ = std::thread::Builder::new()
        .name("kestrel-hud-watcher".to_string())
        .spawn(move || {
            #[cfg(target_os = "windows")]
            win::init_com_thread();

            let mut last_audio = read_audio_opt();
            // Clear initial async key-edge latches and seed baseline lock-key toggle states.
            let _ = poll_lock_edges();
            let initial_locks = read_locks();
            let last_caps = Arc::new(AtomicBool::new(initial_locks.caps_lock));
            let last_num = Arc::new(AtomicBool::new(initial_locks.num_lock));

            // Sync authoritative initial lock-key state once on the main GUI thread.
            {
                let caps_init = Arc::clone(&last_caps);
                let num_init = Arc::clone(&last_num);
                let _ = app.run_on_main_thread(move || {
                    let s = read_locks();
                    caps_init.store(s.caps_lock, Ordering::Relaxed);
                    num_init.store(s.num_lock, Ordering::Relaxed);
                });
            }

            let mut last_bt: HashMap<String, u8> = read_bluetooth_list()
                .into_iter()
                .map(|d| (d.device_name, d.battery_percent))
                .collect();
            let mut last_privacy = get_privacy_snapshot();

            let mut tick: u64 = 0;

            loop {
                std::thread::sleep(Duration::from_millis(120));
                tick = tick.wrapping_add(1);

                // 1. Volume / Mute / Default Output Device change
                if let Some(current_audio) = read_audio_opt() {
                    if let Some(ref prev) = last_audio
                        && *prev != current_audio
                    {
                        let _ = app.emit(
                            HUD_EVENT,
                            SystemHudEvent::Volume {
                                percent: current_audio.percent,
                                muted: current_audio.muted,
                                device_name: current_audio.device_name.clone(),
                            },
                        );
                    }
                    last_audio = Some(current_audio);
                }

                // 2. CapsLock / NumLock transitions: detect global press edge on any thread via
                // `GetAsyncKeyState`, then read authoritative toggle state on the main GUI thread
                // so Windows' thread-synced `GetKeyState` always reflects external app keypresses.
                let (caps_edge, num_edge) = poll_lock_edges();
                if caps_edge || num_edge || tick.is_multiple_of(8) {
                    let app_c = app.clone();
                    let caps_ref = Arc::clone(&last_caps);
                    let num_ref = Arc::clone(&last_num);
                    let _ = app.run_on_main_thread(move || {
                        let cur = read_locks();
                        let prev_caps = caps_ref.swap(cur.caps_lock, Ordering::AcqRel);
                        if cur.caps_lock != prev_caps {
                            let _ = app_c.emit(
                                HUD_EVENT,
                                SystemHudEvent::LockKey {
                                    key: "caps".to_string(),
                                    enabled: cur.caps_lock,
                                },
                            );
                        }
                        let prev_num = num_ref.swap(cur.num_lock, Ordering::AcqRel);
                        if cur.num_lock != prev_num {
                            let _ = app_c.emit(
                                HUD_EVENT,
                                SystemHudEvent::LockKey {
                                    key: "num".to_string(),
                                    enabled: cur.num_lock,
                                },
                            );
                        }
                    });
                }

                // 3. Bluetooth device connection & battery (~every 4.8 seconds)
                if tick.is_multiple_of(40) {
                    let current_bt = read_bluetooth_list();
                    let bt_events = diff_bluetooth_batteries(&last_bt, &current_bt);
                    for ev in bt_events {
                        let _ = app.emit(HUD_EVENT, ev);
                    }
                    last_bt = current_bt
                        .into_iter()
                        .map(|d| (d.device_name, d.battery_percent))
                        .collect();
                }

                // 4. Mic & Webcam Privacy Guard + global Mic Mute sync (~every 1.44 seconds)
                if tick.is_multiple_of(12) {
                    let current_privacy = get_privacy_snapshot();
                    if current_privacy != last_privacy {
                        let newly_active_app = current_privacy
                            .cam_active_apps
                            .iter()
                            .find(|a| !last_privacy.cam_active_apps.contains(a))
                            .or_else(|| {
                                current_privacy
                                    .mic_active_apps
                                    .iter()
                                    .find(|a| !last_privacy.mic_active_apps.contains(a))
                            })
                            .cloned();

                        let _ = app.emit(PRIVACY_STATE_EVENT, &current_privacy);

                        if let Some(app_name) = newly_active_app {
                            let mic_active = current_privacy.mic_active_apps.contains(&app_name);
                            let cam_active = current_privacy.cam_active_apps.contains(&app_name);
                            let _ = app.emit(
                                HUD_EVENT,
                                SystemHudEvent::Privacy {
                                    app_name,
                                    mic_active,
                                    cam_active,
                                },
                            );
                        } else if current_privacy.mic_muted != last_privacy.mic_muted {
                            let _ = app.emit(
                                HUD_EVENT,
                                SystemHudEvent::Mic {
                                    muted: current_privacy.mic_muted,
                                    device_name: current_privacy.mic_device_name.clone(),
                                },
                            );
                        }

                        last_privacy = current_privacy;
                    }
                }
            }
        });
}

fn read_audio_opt() -> Option<AudioSnapshot> {
    #[cfg(target_os = "windows")]
    {
        win::read_audio_snapshot().ok()
    }
    #[cfg(not(target_os = "windows"))]
    {
        Some(mock::read_audio_snapshot())
    }
}

fn read_locks() -> LockKeysSnapshot {
    #[cfg(target_os = "windows")]
    {
        win::read_lock_keys()
    }
    #[cfg(not(target_os = "windows"))]
    {
        mock::read_lock_keys()
    }
}

fn poll_lock_edges() -> (bool, bool) {
    #[cfg(target_os = "windows")]
    {
        win::poll_lock_key_press_edges()
    }
    #[cfg(not(target_os = "windows"))]
    {
        mock::poll_lock_key_press_edges()
    }
}

fn read_bluetooth_list() -> Vec<BluetoothDeviceBattery> {
    #[cfg(target_os = "windows")]
    {
        win::read_bluetooth_batteries()
    }
    #[cfg(not(target_os = "windows"))]
    {
        mock::read_bluetooth_batteries()
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use super::{
        BluetoothDeviceBattery, SystemHudEvent, diff_bluetooth_batteries,
        normalize_consent_app_name,
    };

    #[test]
    fn normalizes_windows_consent_store_app_names() {
        assert_eq!(
            normalize_consent_app_name(
                r"C:#Users#dev#AppData#Local#Discord#app-1.0.9163#Discord.exe"
            ),
            Some("Discord".to_string())
        );
        assert_eq!(
            normalize_consent_app_name("Microsoft.WindowsCamera_8wekyb3d8bbwe"),
            Some("Camera".to_string())
        );
        assert_eq!(
            normalize_consent_app_name(r"C:#Program Files#Google#Chrome#Application#chrome.exe"),
            Some("Chrome".to_string())
        );
        assert_eq!(normalize_consent_app_name("NonPackaged"), None);
        assert_eq!(
            normalize_consent_app_name(r"C:#Users#dev#AppData#Local#Kestrel#kestrel.exe"),
            None
        );
    }

    #[test]
    fn detects_bluetooth_connect_low_battery_and_disconnect_without_jitter() {
        let mut prev = HashMap::new();
        let ev1 = diff_bluetooth_batteries(
            &prev,
            &[BluetoothDeviceBattery {
                device_name: "AirPods Pro".to_string(),
                battery_percent: 85,
            }],
        );
        assert_eq!(
            ev1,
            vec![SystemHudEvent::Bluetooth {
                device_name: "AirPods Pro".to_string(),
                battery_percent: Some(85),
                connected: true,
            }]
        );

        prev.insert("AirPods Pro".to_string(), 85);
        // Tiny 2% drift should NOT spam HUD popups.
        assert!(
            diff_bluetooth_batteries(
                &prev,
                &[BluetoothDeviceBattery {
                    device_name: "AirPods Pro".to_string(),
                    battery_percent: 83,
                }],
            )
            .is_empty()
        );

        // Crossing low-battery threshold (<= 20%) MUST alert user.
        prev.insert("AirPods Pro".to_string(), 22);
        let ev_low = diff_bluetooth_batteries(
            &prev,
            &[BluetoothDeviceBattery {
                device_name: "AirPods Pro".to_string(),
                battery_percent: 19,
            }],
        );
        assert_eq!(ev_low.len(), 1);

        // Disconnecting emits connected = false.
        let ev_disc = diff_bluetooth_batteries(&prev, &[]);
        assert_eq!(
            ev_disc,
            vec![SystemHudEvent::Bluetooth {
                device_name: "AirPods Pro".to_string(),
                battery_percent: None,
                connected: false,
            }]
        );
    }
}
