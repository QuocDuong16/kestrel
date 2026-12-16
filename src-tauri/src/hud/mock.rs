use std::sync::atomic::{AtomicBool, AtomicU8, Ordering};

use super::{AudioSnapshot, BluetoothDeviceBattery, LockKeysSnapshot, PrivacySnapshot};

static MOCK_VOLUME: AtomicU8 = AtomicU8::new(64);
static MOCK_MUTED: AtomicBool = AtomicBool::new(false);
static MOCK_MIC_MUTED: AtomicBool = AtomicBool::new(false);

pub fn read_audio_snapshot() -> AudioSnapshot {
    AudioSnapshot {
        percent: MOCK_VOLUME.load(Ordering::Relaxed),
        muted: MOCK_MUTED.load(Ordering::Relaxed),
        device_name: "Studio Speakers".to_string(),
    }
}

pub fn set_system_volume(percent: u8) -> AudioSnapshot {
    let clamped = percent.min(100);
    MOCK_VOLUME.store(clamped, Ordering::Relaxed);
    if clamped > 0 {
        MOCK_MUTED.store(false, Ordering::Relaxed);
    }
    read_audio_snapshot()
}

pub fn toggle_system_mute() -> AudioSnapshot {
    let prev = MOCK_MUTED.fetch_xor(true, Ordering::Relaxed);
    AudioSnapshot {
        percent: MOCK_VOLUME.load(Ordering::Relaxed),
        muted: !prev,
        device_name: "Studio Speakers".to_string(),
    }
}

pub fn read_lock_keys() -> LockKeysSnapshot {
    LockKeysSnapshot {
        caps_lock: false,
        num_lock: true,
    }
}

pub fn poll_lock_key_press_edges() -> (bool, bool) {
    (false, false)
}

pub fn read_bluetooth_batteries() -> Vec<BluetoothDeviceBattery> {
    Vec::new()
}

pub fn read_privacy_snapshot() -> PrivacySnapshot {
    PrivacySnapshot {
        mic_active_apps: Vec::new(),
        cam_active_apps: Vec::new(),
        mic_muted: MOCK_MIC_MUTED.load(Ordering::Relaxed),
        mic_device_name: "Built-in Microphone".to_string(),
    }
}

pub fn toggle_mic_mute() -> bool {
    !MOCK_MIC_MUTED.fetch_xor(true, Ordering::Relaxed)
}
