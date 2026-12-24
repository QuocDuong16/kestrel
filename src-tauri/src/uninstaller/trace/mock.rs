#![cfg(not(target_os = "windows"))]

use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::thread::{self, JoinHandle};
use std::time::Duration;

use super::types::{TracedFileEntry, TracedRegistryEntry};
use crate::uninstaller::types::InstalledApp;

pub struct ActivePlatformTrace {
    stop_flag: Arc<AtomicBool>,
    files_detected: Arc<AtomicUsize>,
    dirs_detected: Arc<AtomicUsize>,
    installer_exited: Arc<AtomicBool>,
    watched_roots: Vec<String>,
    worker: Option<JoinHandle<()>>,
}

impl ActivePlatformTrace {
    pub fn start(extra_drives: &[String], installer_path: Option<&str>) -> Result<Self, String> {
        let stop_flag = Arc::new(AtomicBool::new(false));
        let files_detected = Arc::new(AtomicUsize::new(12));
        let dirs_detected = Arc::new(AtomicUsize::new(3));
        let installer_exited = Arc::new(AtomicBool::new(false));

        let mut watched_roots = vec![
            r"C:\Program Files".to_string(),
            r"C:\Program Files (x86)".to_string(),
            r"C:\ProgramData".to_string(),
            r"C:\Users\dev\AppData\Local".to_string(),
            r"C:\Users\dev\AppData\Roaming".to_string(),
            r"C:\Users\dev\Desktop".to_string(),
        ];
        for drive in extra_drives {
            let trimmed = drive.trim();
            if !trimmed.is_empty() {
                watched_roots.push(trimmed.to_string());
            }
        }

        let stop_c = Arc::clone(&stop_flag);
        let files_c = Arc::clone(&files_detected);
        let dirs_c = Arc::clone(&dirs_detected);
        let exited_c = Arc::clone(&installer_exited);
        let has_installer = installer_path.is_some();

        let worker = thread::Builder::new()
            .name("kestrel-trace-mock".to_string())
            .spawn(move || {
                for tick in 0..30u32 {
                    if stop_c.load(Ordering::Relaxed) {
                        break;
                    }
                    thread::sleep(Duration::from_millis(500));
                    if stop_c.load(Ordering::Relaxed) {
                        break;
                    }
                    files_c.fetch_add(7, Ordering::Relaxed);
                    if tick % 3 == 0 {
                        dirs_c.fetch_add(1, Ordering::Relaxed);
                    }
                    if has_installer && tick == 6 {
                        exited_c.store(true, Ordering::Relaxed);
                    }
                }
            })
            .ok();

        Ok(Self {
            stop_flag,
            files_detected,
            dirs_detected,
            installer_exited,
            watched_roots,
            worker,
        })
    }

    pub fn counts(&self) -> (usize, usize) {
        (
            self.files_detected.load(Ordering::Relaxed),
            self.dirs_detected.load(Ordering::Relaxed),
        )
    }

    pub fn installer_exited(&self) -> bool {
        self.installer_exited.load(Ordering::Relaxed)
    }

    pub fn watched_roots(&self) -> Vec<String> {
        self.watched_roots.clone()
    }

    pub fn stop_without_saving(mut self) {
        self.stop_flag.store(true, Ordering::Relaxed);
        if let Some(handle) = self.worker.take() {
            let _ = handle.join();
        }
    }

    pub fn finish(
        mut self,
    ) -> (
        Vec<TracedFileEntry>,
        Vec<TracedRegistryEntry>,
        Option<InstalledApp>,
    ) {
        self.stop_flag.store(true, Ordering::Relaxed);
        if let Some(handle) = self.worker.take() {
            let _ = handle.join();
        }

        let files = vec![
            TracedFileEntry {
                path: r"C:\Program Files\TracedStudio".to_string(),
                is_dir: true,
                size_bytes: 64_250_000,
                child_count: 142,
            },
            TracedFileEntry {
                path: r"C:\Users\dev\AppData\Roaming\TracedStudio".to_string(),
                is_dir: true,
                size_bytes: 4_120_000,
                child_count: 18,
            },
            TracedFileEntry {
                path: r"C:\Users\dev\Desktop\TracedStudio.lnk".to_string(),
                is_dir: false,
                size_bytes: 1_840,
                child_count: 0,
            },
        ];

        let registry_entries = vec![
            TracedRegistryEntry {
                path: r"HKCU\Software\TracedStudio".to_string(),
                value_name: None,
                is_key: true,
            },
            TracedRegistryEntry {
                path: r"HKLM\SOFTWARE\TracedStudio".to_string(),
                value_name: None,
                is_key: true,
            },
            TracedRegistryEntry {
                path: r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run".to_string(),
                value_name: Some("TracedStudioHelper".to_string()),
                is_key: false,
            },
        ];

        (files, registry_entries, None)
    }
}

pub fn probe_fs_entry(path: &str) -> Option<(bool, u64, Option<u64>)> {
    let is_dir = !path
        .rsplit(['\\', '/'])
        .next()
        .is_some_and(|leaf| leaf.contains('.'));
    let size = if is_dir { 24_500_000 } else { 1_840 };
    Some((is_dir, size, None))
}

pub fn registry_entry_exists(_key_path: &str, _value_name: Option<&str>) -> bool {
    true
}

pub fn set_shell_context_menu(_enabled: bool, _language: &str) -> Result<(), String> {
    Ok(())
}
