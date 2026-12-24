use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, RwLock};

use serde::{Deserialize, Serialize};
use tracing::warn;

pub const DEFAULT_GLOBAL_SHORTCUT: &str = "Alt+K";
pub const DEFAULT_CAPTURE_SHORTCUT: &str = "Alt+S";
pub const DEFAULT_THEME: &str = "light";
pub const DEFAULT_ISLAND_THEME: &str = "follow";
pub const DEFAULT_LANGUAGE: &str = "en";
pub const DEFAULT_SMART_BOOST_THRESHOLD: u8 = 85;
pub const DEFAULT_DOWNLOAD_CONNECTIONS: u32 = 16;
pub const DEFAULT_AUTO_CATEGORIZE_DOWNLOADS: bool = true;
pub const DEFAULT_MAX_CONCURRENT_DOWNLOADS: u32 = 3;
pub const DEFAULT_DOWNLOAD_SPEED_LIMIT_BPS: u64 = 0;
pub const DEFAULT_CONTEXT_MENU_TRACE_ENABLED: bool = true;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum IslandDock {
    #[default]
    Top,
    Left,
    Right,
    Floating,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IslandPosition {
    #[serde(default)]
    pub dock: IslandDock,
    /// Horizontal anchor ratio in permille (`0..=1000`), used for Floating mode.
    #[serde(default = "default_x_permille")]
    pub x_permille: u16,
    /// Vertical anchor ratio in permille (`0..=1000`), used for Left/Right Edge and Floating modes.
    #[serde(default = "default_y_permille")]
    pub y_permille: u16,
}

fn default_x_permille() -> u16 {
    500
}

fn default_y_permille() -> u16 {
    360
}

impl Default for IslandPosition {
    fn default() -> Self {
        Self {
            dock: IslandDock::Top,
            x_permille: default_x_permille(),
            y_permille: default_y_permille(),
        }
    }
}

impl IslandPosition {
    pub fn sanitized(self) -> Self {
        match self.dock {
            IslandDock::Top => Self {
                dock: IslandDock::Top,
                x_permille: 500,
                y_permille: 0,
            },
            IslandDock::Left => Self {
                dock: IslandDock::Left,
                x_permille: 0,
                y_permille: self.y_permille.clamp(80, 920),
            },
            IslandDock::Right => Self {
                dock: IslandDock::Right,
                x_permille: 1000,
                y_permille: self.y_permille.clamp(80, 920),
            },
            IslandDock::Floating => Self {
                dock: IslandDock::Floating,
                x_permille: self.x_permille.clamp(0, 1000),
                y_permille: self.y_permille.clamp(0, 1000),
            },
        }
    }
}

pub fn normalize_download_connections(raw: u32) -> u32 {
    match raw {
        4 | 8 | 16 => raw,
        0..=6 => 4,
        7..=12 => 8,
        _ => 16,
    }
}

pub fn normalize_theme(raw: &str) -> &'static str {
    if raw.eq_ignore_ascii_case("dark") {
        "dark"
    } else {
        "light"
    }
}

pub fn normalize_island_theme(raw: &str) -> &'static str {
    if raw.eq_ignore_ascii_case("dark") {
        "dark"
    } else if raw.eq_ignore_ascii_case("light") {
        "light"
    } else {
        "follow"
    }
}

pub fn normalize_language(raw: &str) -> &'static str {
    if raw.trim().eq_ignore_ascii_case("vi") {
        "vi"
    } else {
        "en"
    }
}

pub fn normalize_capture_shortcut(raw: &str) -> &'static str {
    match raw.trim() {
        "Ctrl+Shift+S" | "Control+Shift+S" => "Ctrl+Shift+S",
        "PrintScreen" | "PrtSc" => "PrintScreen",
        _ => DEFAULT_CAPTURE_SHORTCUT,
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingReleaseNotes {
    pub version: String,
    pub body: Option<String>,
    pub date: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    #[serde(default)]
    pub auto_hide_when_idle: bool,
    #[serde(default)]
    pub default_download_dir: Option<String>,
    #[serde(default = "default_shortcut")]
    pub global_shortcut: String,
    #[serde(default = "default_capture_shortcut")]
    pub capture_shortcut: String,
    #[serde(default)]
    pub capture_save_dir: Option<String>,
    #[serde(default)]
    pub last_seen_version: Option<String>,
    #[serde(default)]
    pub pending_release_notes: Option<PendingReleaseNotes>,
    #[serde(default = "default_theme")]
    pub theme: String,
    #[serde(default = "default_island_theme")]
    pub island_theme: String,
    #[serde(default)]
    pub island_position: IslandPosition,
    #[serde(default)]
    pub smart_boost_enabled: bool,
    #[serde(default = "default_smart_boost_threshold")]
    pub smart_boost_threshold_percent: u8,
    #[serde(default = "default_download_connections")]
    pub download_connections: u32,
    #[serde(default = "default_auto_categorize_downloads")]
    pub auto_categorize_downloads: bool,
    #[serde(default = "default_max_concurrent_downloads")]
    pub max_concurrent_downloads: u32,
    #[serde(default)]
    pub download_speed_limit_bps: u64,
    #[serde(default = "default_language")]
    pub language: String,
    #[serde(default)]
    pub onboarding_completed: bool,
    #[serde(default = "default_context_menu_trace_enabled")]
    pub context_menu_trace_enabled: bool,
}

fn default_shortcut() -> String {
    DEFAULT_GLOBAL_SHORTCUT.to_string()
}

fn default_capture_shortcut() -> String {
    DEFAULT_CAPTURE_SHORTCUT.to_string()
}

fn default_theme() -> String {
    DEFAULT_THEME.to_string()
}

fn default_island_theme() -> String {
    DEFAULT_ISLAND_THEME.to_string()
}

fn default_smart_boost_threshold() -> u8 {
    DEFAULT_SMART_BOOST_THRESHOLD
}

fn default_download_connections() -> u32 {
    DEFAULT_DOWNLOAD_CONNECTIONS
}

fn default_auto_categorize_downloads() -> bool {
    DEFAULT_AUTO_CATEGORIZE_DOWNLOADS
}

fn default_max_concurrent_downloads() -> u32 {
    DEFAULT_MAX_CONCURRENT_DOWNLOADS
}

fn default_language() -> String {
    DEFAULT_LANGUAGE.to_string()
}

fn default_context_menu_trace_enabled() -> bool {
    DEFAULT_CONTEXT_MENU_TRACE_ENABLED
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            auto_hide_when_idle: false,
            default_download_dir: None,
            global_shortcut: default_shortcut(),
            capture_shortcut: default_capture_shortcut(),
            capture_save_dir: None,
            last_seen_version: None,
            pending_release_notes: None,
            theme: default_theme(),
            island_theme: default_island_theme(),
            island_position: IslandPosition::default(),
            smart_boost_enabled: false,
            smart_boost_threshold_percent: DEFAULT_SMART_BOOST_THRESHOLD,
            download_connections: DEFAULT_DOWNLOAD_CONNECTIONS,
            auto_categorize_downloads: DEFAULT_AUTO_CATEGORIZE_DOWNLOADS,
            max_concurrent_downloads: DEFAULT_MAX_CONCURRENT_DOWNLOADS,
            download_speed_limit_bps: DEFAULT_DOWNLOAD_SPEED_LIMIT_BPS,
            language: default_language(),
            onboarding_completed: false,
            context_menu_trace_enabled: DEFAULT_CONTEXT_MENU_TRACE_ENABLED,
        }
    }
}

#[derive(Clone)]
pub struct SettingsStore {
    path: PathBuf,
    inner: Arc<RwLock<AppSettings>>,
}

pub fn default_settings_path() -> PathBuf {
    dirs::data_local_dir()
        .or_else(dirs::home_dir)
        .unwrap_or_else(|| PathBuf::from("."))
        .join("kestrel")
        .join("settings.json")
}

pub fn load_settings_from_path(path: &Path) -> AppSettings {
    let Ok(raw) = fs::read_to_string(path) else {
        return AppSettings::default();
    };
    serde_json::from_str(&raw).unwrap_or_default()
}

pub fn save_settings_to_path(path: &Path, settings: &AppSettings) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)
            .map_err(|err| format!("failed to create settings directory: {err}"))?;
    }
    let payload = serde_json::to_string_pretty(settings)
        .map_err(|err| format!("failed to serialize settings: {err}"))?;
    let tmp_path = path.with_extension("json.tmp");
    fs::write(&tmp_path, payload).map_err(|err| format!("failed to write settings file: {err}"))?;
    #[cfg(target_os = "windows")]
    if path.exists() {
        let _ = fs::remove_file(path);
    }
    fs::rename(&tmp_path, path).map_err(|err| format!("failed to replace settings file: {err}"))?;
    Ok(())
}

impl SettingsStore {
    pub fn load_default() -> Self {
        Self::load_at(default_settings_path())
    }

    pub fn load_at(path: PathBuf) -> Self {
        let loaded = load_settings_from_path(&path);
        Self {
            path,
            inner: Arc::new(RwLock::new(loaded)),
        }
    }

    pub fn get(&self) -> AppSettings {
        self.inner
            .read()
            .map(|guard| guard.clone())
            .unwrap_or_default()
    }

    pub fn update<F>(&self, mutate: F) -> Result<AppSettings, String>
    where
        F: FnOnce(&mut AppSettings),
    {
        let next = {
            let mut guard = self
                .inner
                .write()
                .map_err(|_| "settings lock poisoned".to_string())?;
            mutate(&mut guard);
            guard.clone()
        };
        if let Err(err) = save_settings_to_path(&self.path, &next) {
            warn!(error = %err, "failed to persist updated settings");
            return Err(err);
        }
        Ok(next)
    }
}

#[cfg(test)]
mod tests {
    use std::fs;

    use uuid::Uuid;

    use super::{
        AppSettings, DEFAULT_DOWNLOAD_CONNECTIONS, DEFAULT_GLOBAL_SHORTCUT, DEFAULT_ISLAND_THEME,
        DEFAULT_THEME, IslandDock, IslandPosition, SettingsStore, normalize_download_connections,
        normalize_island_theme, normalize_theme,
    };

    #[test]
    fn persists_and_reloads_app_settings() {
        let dir = std::env::temp_dir().join(format!("kestrel-settings-{}", Uuid::new_v4()));
        let file = dir.join("settings.json");

        let store = SettingsStore::load_at(file.clone());
        assert_eq!(store.get(), AppSettings::default());
        assert_eq!(store.get().global_shortcut, DEFAULT_GLOBAL_SHORTCUT);
        assert_eq!(store.get().theme, DEFAULT_THEME);
        assert_eq!(store.get().island_theme, DEFAULT_ISLAND_THEME);
        assert_eq!(store.get().island_position, IslandPosition::default());
        assert!(!store.get().auto_hide_when_idle);
        assert!(!store.get().smart_boost_enabled);
        assert_eq!(store.get().smart_boost_threshold_percent, 85);
        assert_eq!(
            store.get().download_connections,
            DEFAULT_DOWNLOAD_CONNECTIONS
        );
        assert!(store.get().auto_categorize_downloads);

        let updated = store
            .update(|s| {
                s.auto_hide_when_idle = true;
                s.default_download_dir = Some("/tmp/kestrel-dl".to_string());
                s.theme = normalize_theme("DARK").to_string();
                s.island_theme = normalize_island_theme("LIGHT").to_string();
                s.island_position = IslandPosition {
                    dock: IslandDock::Right,
                    x_permille: 950,
                    y_permille: 420,
                }
                .sanitized();
                s.smart_boost_enabled = true;
                s.smart_boost_threshold_percent = 80;
                s.download_connections = normalize_download_connections(8);
                s.auto_categorize_downloads = false;
            })
            .unwrap_or_else(|_| unreachable!());
        assert!(updated.auto_hide_when_idle);
        assert!(updated.smart_boost_enabled);
        assert_eq!(updated.smart_boost_threshold_percent, 80);
        assert_eq!(updated.download_connections, 8);
        assert!(!updated.auto_categorize_downloads);
        assert_eq!(updated.theme, "dark");
        assert_eq!(updated.island_theme, "light");
        assert_eq!(updated.island_position.dock, IslandDock::Right);
        assert_eq!(normalize_theme("anything-else"), "light");
        assert_eq!(normalize_island_theme("dark"), "dark");
        assert_eq!(normalize_island_theme("unknown"), "follow");
        assert_eq!(normalize_download_connections(2), 4);
        assert_eq!(normalize_download_connections(8), 8);
        assert_eq!(normalize_download_connections(32), 16);

        let reloaded = SettingsStore::load_at(file);
        assert_eq!(reloaded.get(), updated);

        let _ = fs::remove_dir_all(&dir);
    }
}
