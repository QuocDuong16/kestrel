use std::collections::HashMap;
use std::mem::size_of;

use windows::Win32::Devices::DeviceAndDriverInstallation::{
    DIGCF_ALLCLASSES, DIGCF_PRESENT, SP_DEVINFO_DATA, SetupDiDestroyDeviceInfoList,
    SetupDiEnumDeviceInfo, SetupDiGetClassDevsW, SetupDiGetDeviceInstanceIdW,
    SetupDiGetDevicePropertyW,
};
use windows::Win32::Devices::FunctionDiscovery::PKEY_Device_FriendlyName;
use windows::Win32::Devices::Properties::{
    DEVPKEY_Device_FriendlyName, DEVPKEY_NAME, DEVPROP_TYPE_BYTE, DEVPROP_TYPE_STRING, DEVPROPTYPE,
};
use windows::Win32::Foundation::DEVPROPKEY;
use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
use windows::Win32::Media::Audio::{
    IMMDeviceEnumerator, MMDeviceEnumerator, eCapture, eCommunications, eConsole, eRender,
};
use windows::Win32::System::Com::StructuredStorage::PropVariantClear;
use windows::Win32::System::Com::{
    CLSCTX_ALL, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx, STGM_READ,
};
use windows::Win32::System::Registry::{
    HKEY, HKEY_CURRENT_USER, KEY_READ, REG_QWORD, REG_VALUE_TYPE, RegCloseKey, RegEnumKeyExW,
    RegOpenKeyExW, RegQueryValueExW,
};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, GetKeyState, VK_CAPITAL, VK_NUMLOCK,
};
use windows::core::{GUID, HSTRING, PCWSTR, PWSTR};

use super::{
    AudioSnapshot, BluetoothDeviceBattery, LockKeysSnapshot, PrivacySnapshot,
    normalize_consent_app_name,
};

/// Official Windows 10/11 PnP property key for Bluetooth HFP/GATT battery percentage (`0..=100`).
/// `{104EA319-6EE2-4701-BD47-8DDBF425BBE5}, 2`
const DEVPKEY_BLUETOOTH_BATTERY: DEVPROPKEY = DEVPROPKEY {
    fmtid: GUID::from_u128(0x104E_A319_6EE2_4701_BD47_8DDB_F425_BBE5),
    pid: 2,
};

pub fn init_com_thread() {
    // SAFETY: Standard multithreaded COM initialization on the dedicated HUD thread.
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    }
}

fn read_default_endpoint_volume() -> Result<(IAudioEndpointVolume, String), String> {
    // SAFETY: Standard CoreAudio COM calls; interfaces are ref-counted via `windows` crate RAII.
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        let enumerator: IMMDeviceEnumerator =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
                .map_err(|err| format!("MMDeviceEnumerator failed: {err}"))?;
        let device = enumerator
            .GetDefaultAudioEndpoint(eRender, eConsole)
            .map_err(|err| format!("No default audio output device: {err}"))?;

        let mut friendly_name = "Audio".to_string();
        if let Ok(store) = device.OpenPropertyStore(STGM_READ)
            && let Ok(mut prop) = store.GetValue(&PKEY_Device_FriendlyName)
        {
            let text = prop.to_string();
            if !text.trim().is_empty() {
                friendly_name = clean_audio_device_name(&text);
            }
            let _ = PropVariantClear(&mut prop);
        }

        let endpoint_vol: IAudioEndpointVolume = device
            .Activate(CLSCTX_ALL, None)
            .map_err(|err| format!("IAudioEndpointVolume activate failed: {err}"))?;

        Ok((endpoint_vol, friendly_name))
    }
}

fn clean_audio_device_name(raw: &str) -> String {
    // Strip noisy driver suffix e.g. "Headphones (AirPods Pro Stereo)" -> "AirPods Pro"
    let trimmed = raw.trim();
    if let Some(open) = trimmed.find('(')
        && let Some(close) = trimmed.rfind(')')
        && close > open + 1
    {
        let inner = trimmed[open + 1..close]
            .replace("Stereo", "")
            .replace("Hands-Free AG Audio", "")
            .replace("Hands-Free", "")
            .trim()
            .to_string();
        if !inner.is_empty() && inner.len() >= 3 {
            return inner;
        }
    }
    trimmed.to_string()
}

pub fn read_audio_snapshot() -> Result<AudioSnapshot, String> {
    let (vol, device_name) = read_default_endpoint_volume()?;
    // SAFETY: Valid COM interface pointer returned from `read_default_endpoint_volume`.
    unsafe {
        let scalar = vol
            .GetMasterVolumeLevelScalar()
            .map_err(|err| format!("GetMasterVolumeLevelScalar failed: {err}"))?;
        let muted = vol.GetMute().map(|b| b.as_bool()).unwrap_or(false);
        let percent = (scalar.clamp(0.0, 1.0) * 100.0).round() as u8;
        Ok(AudioSnapshot {
            percent,
            muted,
            device_name,
        })
    }
}

pub fn set_system_volume(percent: u8) -> Result<AudioSnapshot, String> {
    let (vol, device_name) = read_default_endpoint_volume()?;
    let scalar = (f32::from(percent.min(100)) / 100.0).clamp(0.0, 1.0);
    // SAFETY: Valid COM interface pointer.
    unsafe {
        vol.SetMasterVolumeLevelScalar(scalar, std::ptr::null())
            .map_err(|err| format!("SetMasterVolumeLevelScalar failed: {err}"))?;
        if percent > 0 {
            let _ = vol.SetMute(false, std::ptr::null());
        }
        let muted = vol.GetMute().map(|b| b.as_bool()).unwrap_or(false);
        Ok(AudioSnapshot {
            percent: percent.min(100),
            muted,
            device_name,
        })
    }
}

pub fn toggle_system_mute() -> Result<AudioSnapshot, String> {
    let (vol, device_name) = read_default_endpoint_volume()?;
    // SAFETY: Valid COM interface pointer.
    unsafe {
        let was_muted = vol.GetMute().map(|b| b.as_bool()).unwrap_or(false);
        vol.SetMute(!was_muted, std::ptr::null())
            .map_err(|err| format!("SetMute failed: {err}"))?;
        let scalar = vol.GetMasterVolumeLevelScalar().unwrap_or(0.0);
        let percent = (scalar.clamp(0.0, 1.0) * 100.0).round() as u8;
        Ok(AudioSnapshot {
            percent,
            muted: !was_muted,
            device_name,
        })
    }
}

pub fn read_lock_keys() -> LockKeysSnapshot {
    // SAFETY: Read-only Win32 keyboard toggle state query (`bit 0` = toggled on).
    // Must be called on the main GUI thread so Win32's thread input state stays synced.
    unsafe {
        let caps_lock = (GetKeyState(i32::from(VK_CAPITAL.0)) & 1) != 0;
        let num_lock = (GetKeyState(i32::from(VK_NUMLOCK.0)) & 1) != 0;
        LockKeysSnapshot {
            caps_lock,
            num_lock,
        }
    }
}

/// Checks global asynchronous press edges (`GetAsyncKeyState`) from any background thread
/// without needing a message queue. Returns `(caps_pressed, num_pressed)`.
pub fn poll_lock_key_press_edges() -> (bool, bool) {
    // SAFETY: `GetAsyncKeyState` is thread-safe and reads global physical key state.
    unsafe {
        let caps = (GetAsyncKeyState(i32::from(VK_CAPITAL.0)) & 1) != 0;
        let num = (GetAsyncKeyState(i32::from(VK_NUMLOCK.0)) & 1) != 0;
        (caps, num)
    }
}

fn read_dev_string_prop(
    dev_info: windows::Win32::Devices::DeviceAndDriverInstallation::HDEVINFO,
    dev_data: &SP_DEVINFO_DATA,
    key: &DEVPROPKEY,
) -> Option<String> {
    let mut prop_type = DEVPROPTYPE(0);
    let mut buf = [0u8; 512];
    let mut required = 0u32;
    // SAFETY: Standard SetupAPI property query into stack buffer.
    let ok = unsafe {
        SetupDiGetDevicePropertyW(
            dev_info,
            dev_data,
            key,
            &mut prop_type,
            Some(&mut buf),
            Some(&mut required),
            0,
        )
        .is_ok()
    };
    if !ok || prop_type != DEVPROP_TYPE_STRING || required < 2 {
        return None;
    }
    let u16_len = (required as usize).min(buf.len()) / 2;
    let wide: Vec<u16> = buf[..u16_len * 2]
        .as_chunks::<2>()
        .0
        .iter()
        .map(|c| u16::from_le_bytes(*c))
        .take_while(|&w| w != 0)
        .collect();
    let s = String::from_utf16_lossy(&wide).trim().to_string();
    (!s.is_empty()).then_some(s)
}

/// Enumerates currently connected Bluetooth devices that expose Windows `DEVPKEY_Bluetooth_Battery`
/// (AirPods, Sony/Bose/JBL headsets, Bluetooth mice, keyboards, controllers).
pub fn read_bluetooth_batteries() -> Vec<BluetoothDeviceBattery> {
    let mut found: HashMap<String, u8> = HashMap::new();

    // SAFETY: Read-only SetupAPI PnP device enumeration; handle always destroyed before returning.
    unsafe {
        let Ok(dev_info) =
            SetupDiGetClassDevsW(None, PCWSTR::null(), None, DIGCF_PRESENT | DIGCF_ALLCLASSES)
        else {
            return Vec::new();
        };

        let mut idx = 0u32;
        loop {
            let mut dev_data = SP_DEVINFO_DATA {
                cbSize: size_of::<SP_DEVINFO_DATA>() as u32,
                ..Default::default()
            };
            if SetupDiEnumDeviceInfo(dev_info, idx, &mut dev_data).is_err() {
                break;
            }
            idx += 1;

            // Fast filter: only inspect Bluetooth (`BTHENUM` / `BTHLE`) device nodes.
            let mut id_buf = [0u16; 260];
            if SetupDiGetDeviceInstanceIdW(dev_info, &dev_data, Some(&mut id_buf), None).is_err() {
                continue;
            }
            let id_len = id_buf.iter().position(|&c| c == 0).unwrap_or(id_buf.len());
            let inst_id = String::from_utf16_lossy(&id_buf[..id_len]);
            let upper = inst_id.to_ascii_uppercase();
            if !upper.starts_with("BTHENUM\\") && !upper.starts_with("BTHLE\\") {
                continue;
            }

            let mut prop_type = DEVPROPTYPE(0);
            let mut battery_buf = [0u8; 4];
            let mut req_size = 0u32;
            let got_bat = SetupDiGetDevicePropertyW(
                dev_info,
                &dev_data,
                &DEVPKEY_BLUETOOTH_BATTERY,
                &mut prop_type,
                Some(&mut battery_buf),
                Some(&mut req_size),
                0,
            )
            .is_ok();

            if !got_bat || prop_type != DEVPROP_TYPE_BYTE || req_size == 0 {
                continue;
            }
            let pct = battery_buf[0];
            if pct > 100 {
                continue;
            }

            let name = read_dev_string_prop(dev_info, &dev_data, &DEVPKEY_Device_FriendlyName)
                .or_else(|| read_dev_string_prop(dev_info, &dev_data, &DEVPKEY_NAME))
                .map(|raw| {
                    raw.replace("Hands-Free AG", "")
                        .replace("Hands-Free", "")
                        .replace("Avrcp Transport", "")
                        .trim()
                        .to_string()
                })
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "Bluetooth Device".to_string());

            found.insert(name, pct);
        }

        let _ = SetupDiDestroyDeviceInfoList(dev_info);
    }

    let mut list: Vec<BluetoothDeviceBattery> = found
        .into_iter()
        .map(|(device_name, battery_percent)| BluetoothDeviceBattery {
            device_name,
            battery_percent,
        })
        .collect();
    list.sort_by(|a, b| a.device_name.cmp(&b.device_name));
    list
}

fn read_default_capture_endpoint_volume() -> Result<(IAudioEndpointVolume, String), String> {
    // SAFETY: Standard CoreAudio COM calls; RAII interfaces auto-released on drop.
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        let enumerator: IMMDeviceEnumerator =
            CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)
                .map_err(|err| format!("MMDeviceEnumerator failed: {err}"))?;
        let device = enumerator
            .GetDefaultAudioEndpoint(eCapture, eCommunications)
            .or_else(|_| enumerator.GetDefaultAudioEndpoint(eCapture, eConsole))
            .map_err(|err| format!("No default microphone device: {err}"))?;

        let mut friendly_name = "Microphone".to_string();
        if let Ok(store) = device.OpenPropertyStore(STGM_READ)
            && let Ok(mut prop) = store.GetValue(&PKEY_Device_FriendlyName)
        {
            let text = prop.to_string();
            if !text.trim().is_empty() {
                friendly_name = clean_audio_device_name(&text);
            }
            let _ = PropVariantClear(&mut prop);
        }

        let endpoint_vol: IAudioEndpointVolume = device
            .Activate(CLSCTX_ALL, None)
            .map_err(|err| format!("Capture IAudioEndpointVolume activate failed: {err}"))?;
        Ok((endpoint_vol, friendly_name))
    }
}

pub fn read_mic_mute_state() -> (bool, String) {
    match read_default_capture_endpoint_volume() {
        Ok((vol, name)) => {
            // SAFETY: Valid COM pointer.
            let muted = unsafe { vol.GetMute().map(|b| b.as_bool()).unwrap_or(false) };
            (muted, name)
        }
        Err(_) => (false, "Microphone".to_string()),
    }
}

pub fn toggle_mic_mute() -> Result<bool, String> {
    let (vol, _name) = read_default_capture_endpoint_volume()?;
    // SAFETY: Valid COM pointer.
    unsafe {
        let was_muted = vol.GetMute().map(|b| b.as_bool()).unwrap_or(false);
        vol.SetMute(!was_muted, std::ptr::null())
            .map_err(|err| format!("Failed toggling microphone mute: {err}"))?;
        Ok(!was_muted)
    }
}

fn read_reg_u64(hkey: HKEY, value_name: &str) -> Option<u64> {
    let wide = HSTRING::from(value_name);
    let mut reg_type = REG_VALUE_TYPE(0);
    let mut buf = [0u8; 8];
    let mut size = buf.len() as u32;
    // SAFETY: Read-only Registry QWORD query into stack buffer.
    let status = unsafe {
        RegQueryValueExW(
            hkey,
            PCWSTR(wide.as_ptr()),
            None,
            Some(&mut reg_type),
            Some(buf.as_mut_ptr()),
            Some(&mut size),
        )
    };
    if status.is_ok() && reg_type == REG_QWORD && size == 8 {
        Some(u64::from_le_bytes(buf))
    } else {
        None
    }
}

fn collect_active_consent_subkeys(reg_path: &str, out: &mut Vec<String>) {
    let wide_path = HSTRING::from(reg_path);
    let mut root = HKEY::default();
    // SAFETY: Read-only HKCU registry enumeration; all opened keys are explicitly closed.
    unsafe {
        if RegOpenKeyExW(
            HKEY_CURRENT_USER,
            PCWSTR(wide_path.as_ptr()),
            Some(0),
            KEY_READ,
            &mut root,
        )
        .is_err()
        {
            return;
        }

        let mut idx = 0u32;
        loop {
            let mut name_buf = [0u16; 512];
            let mut name_len = name_buf.len() as u32;
            let enum_res = RegEnumKeyExW(
                root,
                idx,
                Some(PWSTR(name_buf.as_mut_ptr())),
                &mut name_len,
                None,
                None,
                None,
                None,
            );
            if enum_res.is_err() {
                break;
            }
            idx += 1;

            let subkey_name = String::from_utf16_lossy(&name_buf[..name_len as usize]);
            if subkey_name.eq_ignore_ascii_case("NonPackaged") {
                continue;
            }

            let wide_sub = HSTRING::from(subkey_name.as_str());
            let mut sub_key = HKEY::default();
            if RegOpenKeyExW(
                root,
                PCWSTR(wide_sub.as_ptr()),
                Some(0),
                KEY_READ,
                &mut sub_key,
            )
            .is_ok()
            {
                let start = read_reg_u64(sub_key, "LastUsedTimeStart").unwrap_or(0);
                let stop = read_reg_u64(sub_key, "LastUsedTimeStop").unwrap_or(1);
                let _ = RegCloseKey(sub_key);

                if start > 0
                    && stop == 0
                    && let Some(clean_name) = normalize_consent_app_name(&subkey_name)
                    && !out.contains(&clean_name)
                {
                    out.push(clean_name);
                }
            }
        }

        let _ = RegCloseKey(root);
    }
}

fn read_active_capability_apps(capability: &str) -> Vec<String> {
    let mut apps = Vec::new();
    let base = format!(
        r"SOFTWARE\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\{capability}"
    );
    let non_packaged = format!(r"{base}\NonPackaged");
    collect_active_consent_subkeys(&base, &mut apps);
    collect_active_consent_subkeys(&non_packaged, &mut apps);
    apps.sort();
    apps
}

pub fn read_privacy_snapshot() -> PrivacySnapshot {
    let (mic_muted, mic_device_name) = read_mic_mute_state();
    PrivacySnapshot {
        mic_active_apps: read_active_capability_apps("microphone"),
        cam_active_apps: read_active_capability_apps("webcam"),
        mic_muted,
        mic_device_name,
    }
}
