use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use uuid::Uuid;

use super::rules::{classify_dev_artifact_dir, is_temp_file_old_enough};
use super::types::{
    CleanupTargetFailure, DeepCleanReport, DevProjectArtifact, DevScanProgressEvent, LargeFileItem,
};
use crate::uninstaller::safety::{is_blocked_fs_path, normalize_windows_path};

const MAX_DIR_MEASURE_ENTRIES: usize = 25_000;
const MAX_DEV_WALK_DEPTH: usize = 4;
const MAX_LARGE_FILE_DEPTH: usize = 5;
const MAX_LARGE_FILE_RESULTS: usize = 80;

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn modified_ms(meta: &fs::Metadata) -> Option<u64> {
    meta.modified()
        .ok()?
        .duration_since(UNIX_EPOCH)
        .ok()
        .and_then(|d| u64::try_from(d.as_millis()).ok())
}

/// Measures total bytes and file count inside `root` (bounded so huge directories never stall UI),
/// and reports `access_denied = true` when the root folder exists but cannot be enumerated without
/// Administrator privileges (e.g. `C:\Windows\Temp`, `C:\Windows\Prefetch`).
/// When `respect_min_age` is true, counts only files older than `MIN_TEMP_FILE_AGE_SECS`.
pub fn measure_directory_checked(root: &Path, respect_min_age: bool) -> (u64, usize, bool) {
    if !root.exists() {
        return (0, 0, false);
    }
    let root_entries = match fs::read_dir(root) {
        Ok(entries) => entries,
        Err(err) => {
            return (0, 0, err.kind() == std::io::ErrorKind::PermissionDenied);
        }
    };
    let now = now_secs();
    let mut total_bytes = 0u64;
    let mut file_count = 0usize;
    let mut visited = 0usize;
    let mut stack: Vec<PathBuf> = Vec::new();

    for entry in root_entries.flatten() {
        visited += 1;
        if visited > MAX_DIR_MEASURE_ENTRIES {
            return (total_bytes, file_count, false);
        }
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        if meta.is_symlink() {
            continue;
        }
        if meta.is_dir() {
            stack.push(entry.path());
        } else {
            if respect_min_age {
                let age = meta
                    .modified()
                    .ok()
                    .and_then(|m| m.duration_since(UNIX_EPOCH).ok())
                    .map(|d| now.saturating_sub(d.as_secs()))
                    .unwrap_or(0);
                if !is_temp_file_old_enough(age) {
                    continue;
                }
            }
            total_bytes = total_bytes.saturating_add(meta.len());
            file_count += 1;
        }
    }

    while let Some(dir) = stack.pop() {
        let Ok(entries) = fs::read_dir(dir) else {
            continue;
        };
        for entry in entries.flatten() {
            visited += 1;
            if visited > MAX_DIR_MEASURE_ENTRIES {
                return (total_bytes, file_count, false);
            }
            let Ok(meta) = entry.metadata() else {
                continue;
            };
            if meta.is_symlink() {
                continue;
            }
            if meta.is_dir() {
                stack.push(entry.path());
            } else {
                if respect_min_age {
                    let age = meta
                        .modified()
                        .ok()
                        .and_then(|m| m.duration_since(UNIX_EPOCH).ok())
                        .map(|d| now.saturating_sub(d.as_secs()))
                        .unwrap_or(0);
                    if !is_temp_file_old_enough(age) {
                        continue;
                    }
                }
                total_bytes = total_bytes.saturating_add(meta.len());
                file_count += 1;
            }
        }
    }

    (total_bytes, file_count, false)
}

/// Measures total bytes and file count inside `root` (bounded so huge directories never stall UI).
/// When `respect_min_age` is true, counts only files older than `MIN_TEMP_FILE_AGE_SECS`.
pub fn measure_directory(root: &Path, respect_min_age: bool) -> (u64, usize) {
    let (bytes, count, _) = measure_directory_checked(root, respect_min_age);
    (bytes, count)
}

/// Permanently deletes files (and resulting empty subdirectories) inside `root` WITHOUT deleting
/// `root` itself. Skips files locked by running apps and (optionally) files modified < 15 mins ago.
#[cfg(any(target_os = "windows", test))]
pub fn clean_directory_contents(root: &Path, respect_min_age: bool) -> (u64, usize, usize) {
    if !root.is_dir() {
        return (0, 0, 0);
    }
    let now = now_secs();
    let mut freed_bytes = 0u64;
    let mut deleted_files = 0usize;
    let mut skipped_files = 0usize;
    let mut dirs_to_prune: Vec<PathBuf> = Vec::new();
    let mut stack = vec![root.to_path_buf()];

    while let Some(dir) = stack.pop() {
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let Ok(meta) = entry.metadata() else {
                skipped_files += 1;
                continue;
            };
            if meta.is_symlink() {
                continue;
            }
            if meta.is_dir() {
                dirs_to_prune.push(path.clone());
                stack.push(path);
            } else {
                if respect_min_age {
                    let age = meta
                        .modified()
                        .ok()
                        .and_then(|m| m.duration_since(UNIX_EPOCH).ok())
                        .map(|d| now.saturating_sub(d.as_secs()))
                        .unwrap_or(0);
                    if !is_temp_file_old_enough(age) {
                        skipped_files += 1;
                        continue;
                    }
                }
                let size = meta.len();
                if fs::remove_file(&path).is_ok() {
                    freed_bytes = freed_bytes.saturating_add(size);
                    deleted_files += 1;
                } else {
                    skipped_files += 1;
                }
            }
        }
    }

    // Remove now-empty child folders bottom-up (never removing `root` itself).
    for dir in dirs_to_prune.into_iter().rev() {
        let _ = fs::remove_dir(&dir);
    }

    (freed_bytes, deleted_files, skipped_files)
}

/// Scans user-selected Workspace roots for stale `target/`, `node_modules/`, `.next/`, and `dist/`
/// directories (verified by sibling `Cargo.toml` / `package.json`) older than `min_age_days`,
/// reporting live progress for each walked root and measured folder.
pub fn scan_dev_projects_with_progress<F>(
    roots: &[String],
    min_age_days: u64,
    mut on_progress: F,
) -> Result<Vec<DevProjectArtifact>, String>
where
    F: FnMut(DevScanProgressEvent),
{
    let now = now_secs();
    let mut results = Vec::new();
    let mut seen = HashSet::new();

    for raw_root in roots {
        let root_path = PathBuf::from(raw_root.trim());
        if !root_path.is_dir() {
            continue;
        }
        let mut scanned_dirs = 0u64;
        let mut measured_bytes = 0u64;
        let mut stack = vec![(root_path, 0usize)];
        while let Some((dir, depth)) = stack.pop() {
            let Ok(entries) = fs::read_dir(&dir) else {
                continue;
            };
            scanned_dirs += 1;
            if scanned_dirs.is_multiple_of(200) {
                on_progress(DevScanProgressEvent {
                    root: raw_root.clone(),
                    phase: "walking".to_string(),
                    scanned_dirs,
                    found_artifacts: results.len(),
                    measured_bytes,
                    current_path: dir.display().to_string(),
                });
            }
            for entry in entries.flatten() {
                let path = entry.path();
                let Ok(meta) = entry.metadata() else {
                    continue;
                };
                if meta.is_symlink() || !meta.is_dir() {
                    continue;
                }

                let fname = entry.file_name().to_string_lossy().to_string();
                if fname == ".git" || fname == ".hg" || fname == ".svn" {
                    continue;
                }

                if let Some(kind) = classify_dev_artifact_dir(&path) {
                    let path_str = path.display().to_string();
                    if is_blocked_fs_path(&path_str)
                        || !seen.insert(normalize_windows_path(&path_str))
                    {
                        continue;
                    }
                    on_progress(DevScanProgressEvent {
                        root: raw_root.clone(),
                        phase: "measuring".to_string(),
                        scanned_dirs,
                        found_artifacts: results.len(),
                        measured_bytes,
                        current_path: path_str.clone(),
                    });
                    let mod_secs = meta
                        .modified()
                        .ok()
                        .and_then(|m| m.duration_since(UNIX_EPOCH).ok())
                        .map(|d| d.as_secs())
                        .unwrap_or(now);
                    let age_days = now.saturating_sub(mod_secs) / 86_400;
                    if age_days < min_age_days {
                        continue;
                    }
                    let (size_bytes, _) = measure_directory(&path, false);
                    measured_bytes = measured_bytes.saturating_add(size_bytes);
                    if size_bytes < 1024 * 1024 {
                        continue;
                    }
                    let project_name = path
                        .parent()
                        .and_then(|p| p.file_name())
                        .and_then(|n| n.to_str())
                        .unwrap_or("project")
                        .to_string();
                    results.push(DevProjectArtifact {
                        id: Uuid::new_v4().to_string(),
                        project_name,
                        kind: kind.to_string(),
                        path: path_str,
                        size_bytes,
                        last_modified_ms: mod_secs.saturating_mul(1000),
                        age_days,
                    });
                    // Do not recurse inside `node_modules/` or `target/`!
                    continue;
                }

                if depth < MAX_DEV_WALK_DEPTH {
                    stack.push((path, depth + 1));
                }
            }
        }
    }

    results.sort_by_key(|a| std::cmp::Reverse(a.size_bytes));
    Ok(results)
}

/// Finds large user files (`>= min_size_mb`) across Downloads, Desktop, Documents, and Videos.
pub fn scan_large_files(min_size_mb: u64) -> Result<Vec<LargeFileItem>, String> {
    let threshold_bytes = min_size_mb.max(10).saturating_mul(1024 * 1024);
    let mut roots: Vec<(&'static str, PathBuf)> = Vec::new();
    if let Some(d) = dirs::download_dir() {
        roots.push(("Downloads", d));
    }
    if let Some(d) = dirs::desktop_dir() {
        roots.push(("Desktop", d));
    }
    if let Some(d) = dirs::document_dir() {
        roots.push(("Documents", d));
    }
    if let Some(d) = dirs::video_dir() {
        roots.push(("Videos", d));
    }

    let mut found = Vec::new();
    let mut seen = HashSet::new();

    for (label, root_dir) in roots {
        if !root_dir.is_dir() {
            continue;
        }
        let mut stack = vec![(root_dir, 0usize)];
        let mut visited = 0usize;
        while let Some((dir, depth)) = stack.pop() {
            let Ok(entries) = fs::read_dir(&dir) else {
                continue;
            };
            for entry in entries.flatten() {
                visited += 1;
                if visited > 15_000 {
                    break;
                }
                let path = entry.path();
                let Ok(meta) = entry.metadata() else {
                    continue;
                };
                if meta.is_symlink() {
                    continue;
                }
                if meta.is_dir() {
                    if depth < MAX_LARGE_FILE_DEPTH {
                        let fname = entry.file_name().to_string_lossy().to_string();
                        if fname != "node_modules" && fname != ".git" {
                            stack.push((path, depth + 1));
                        }
                    }
                    continue;
                }
                if meta.len() < threshold_bytes {
                    continue;
                }
                let path_str = path.display().to_string();
                if is_blocked_fs_path(&path_str) || !seen.insert(normalize_windows_path(&path_str))
                {
                    continue;
                }
                let name = entry.file_name().to_string_lossy().to_string();
                let extension = path
                    .extension()
                    .and_then(|e| e.to_str())
                    .map(|e| e.to_ascii_lowercase())
                    .unwrap_or_default();
                found.push(LargeFileItem {
                    id: Uuid::new_v4().to_string(),
                    name,
                    path: path_str,
                    folder_label: label.to_string(),
                    extension,
                    size_bytes: meta.len(),
                    modified_at_ms: modified_ms(&meta),
                });
            }
        }
    }

    found.sort_by_key(|a| std::cmp::Reverse(a.size_bytes));
    found.truncate(MAX_LARGE_FILE_RESULTS);
    Ok(found)
}

/// Safely moves selected Large Files or Dev Project artifact directories into the OS Recycle Bin
/// via `trash::delete`, enforcing Layer 1 system path blocklist.
pub fn trash_cleaner_paths(paths: &[String]) -> Result<DeepCleanReport, String> {
    let mut report = DeepCleanReport::default();

    for raw in paths {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        if is_blocked_fs_path(trimmed) {
            report.failed_targets.push(CleanupTargetFailure {
                target_id: trimmed.to_string(),
                error: "Blocked by Layer 1 safety blocklist".to_string(),
            });
            continue;
        }
        let path = PathBuf::from(trimmed);
        if !path.exists() {
            continue;
        }
        let size = if path.is_dir() {
            measure_directory(&path, false).0
        } else {
            fs::metadata(&path).map(|m| m.len()).unwrap_or(0)
        };

        match trash::delete(&path) {
            Ok(()) => {
                report.freed_bytes = report.freed_bytes.saturating_add(size);
                report.deleted_files += 1;
                report.cleared_targets.push(trimmed.to_string());
            }
            Err(err) => {
                report.failed_targets.push(CleanupTargetFailure {
                    target_id: trimmed.to_string(),
                    error: format!("Could not move to Recycle Bin: {err}"),
                });
            }
        }
    }

    Ok(report)
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use std::fs;

    use super::{clean_directory_contents, scan_dev_projects_with_progress};

    #[test]
    fn clean_directory_contents_skips_fresh_files_when_age_guard_is_enabled() {
        let dir = std::env::temp_dir().join(format!("kestrel-temp-guard-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).expect("create dir");
        let fresh = dir.join("installer.tmp");
        fs::write(&fresh, b"fresh-installer-data").expect("write fresh");

        // Age guard enabled -> freshly written file must be skipped!
        let (freed, deleted, skipped) = clean_directory_contents(&dir, true);
        assert_eq!(freed, 0);
        assert_eq!(deleted, 0);
        assert_eq!(skipped, 1);
        assert!(fresh.exists());

        // Age guard disabled (explicit user cache wipe) -> deleted while preserving container dir!
        let (freed2, deleted2, _) = clean_directory_contents(&dir, false);
        assert_eq!(freed2, 20);
        assert_eq!(deleted2, 1);
        assert!(dir.is_dir());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn scans_rust_and_node_artifacts_in_workspace() {
        let ws = std::env::temp_dir().join(format!("kestrel-ws-scan-{}", uuid::Uuid::new_v4()));
        let crate_dir = ws.join("sample-app");
        fs::create_dir_all(crate_dir.join("target")).expect("create target");
        fs::write(crate_dir.join("Cargo.toml"), "[package]").expect("cargo toml");
        fs::write(
            crate_dir.join("target").join("big.rlib"),
            vec![0u8; 2 * 1024 * 1024],
        )
        .expect("write artifact");

        let mut progress_events = Vec::new();
        let found = scan_dev_projects_with_progress(&[ws.display().to_string()], 0, |evt| {
            progress_events.push(evt);
        })
        .expect("scan dev");
        assert_eq!(found.len(), 1);
        assert!(!progress_events.is_empty());
        assert!(progress_events.iter().any(|e| e.phase == "measuring"));
        assert_eq!(found[0].project_name, "sample-app");
        assert_eq!(found[0].kind, "rust-target");
        assert!(found[0].size_bytes >= 2 * 1024 * 1024);

        let _ = fs::remove_dir_all(&ws);
    }
}
