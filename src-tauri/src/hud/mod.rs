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

    use super::{BluetoothDeviceBattery, SystemHudEvent, diff_bluetooth_batteries};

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
