use std::fs;
use std::path::{Path, PathBuf};

use uuid::Uuid;

use super::filter::{sanitize_traced_files, sanitize_traced_registry};
use super::types::{TracedFileEntry, TracedProgram, TracedRegistryEntry};

pub fn default_traces_dir() -> PathBuf {
    dirs::data_local_dir()
        .or_else(dirs::home_dir)
        .unwrap_or_else(|| PathBuf::from("."))
        .join("kestrel")
        .join("traces")
}

fn validate_trace_id(id: &str) -> Result<&str, String> {
    let trimmed = id.trim();
    if trimmed.is_empty()
        || trimmed.len() > 80
        || !trimmed
            .chars()
            .all(|ch| ch.is_ascii_alphanumeric() || ch == '-' || ch == '_')
    {
        return Err("Invalid trace program ID".to_string());
    }
    Ok(trimmed)
}

fn trace_file_path(dir: &Path, id: &str) -> Result<PathBuf, String> {
    let valid = validate_trace_id(id)?;
    Ok(dir.join(format!("{valid}.json")))
}

fn normalize_trace_for_storage(mut trace: TracedProgram) -> TracedProgram {
    trace.display_name = trace.display_name.trim().to_string();
    if trace.display_name.is_empty() {
        trace.display_name = "Traced Application".to_string();
    }
    if validate_trace_id(&trace.id).is_err() {
        trace.id = Uuid::new_v4().to_string();
    }
    trace.files = sanitize_traced_files(trace.files);
    trace.registry_entries = sanitize_traced_registry(trace.registry_entries);
    trace.total_size_bytes = trace
        .files
        .iter()
        .fold(0u64, |acc, f| acc.saturating_add(f.size_bytes));
    trace
}

pub fn list_traced_programs_in(dir: &Path) -> Vec<TracedProgram> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut programs = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|ext| ext.to_str()) != Some("json") {
            continue;
        }
        let Ok(raw) = fs::read_to_string(&path) else {
            continue;
        };
        if let Ok(parsed) = serde_json::from_str::<TracedProgram>(&raw) {
            programs.push(parsed);
        }
    }
    programs.sort_by_key(|p| std::cmp::Reverse(p.traced_at_ms));
    programs
}

pub fn load_traced_program_in(dir: &Path, id: &str) -> Result<TracedProgram, String> {
    let path = trace_file_path(dir, id)?;
    let raw = fs::read_to_string(&path)
        .map_err(|err| format!("Failed to read traced program '{id}': {err}"))?;
    serde_json::from_str(&raw)
        .map_err(|err| format!("Failed to parse traced program '{id}': {err}"))
}

pub fn save_traced_program_in(dir: &Path, trace: TracedProgram) -> Result<TracedProgram, String> {
    let normalized = normalize_trace_for_storage(trace);
    fs::create_dir_all(dir).map_err(|err| format!("Failed to create traces directory: {err}"))?;
    let path = trace_file_path(dir, &normalized.id)?;
    let tmp_path = path.with_extension("json.tmp");
    let payload = serde_json::to_string_pretty(&normalized)
        .map_err(|err| format!("Failed to serialize trace log: {err}"))?;
    fs::write(&tmp_path, payload)
        .map_err(|err| format!("Failed to write temporary trace file: {err}"))?;
    fs::rename(&tmp_path, &path).map_err(|err| format!("Failed to commit trace file: {err}"))?;
    Ok(normalized)
}

pub fn update_traced_program_items_in(
    dir: &Path,
    id: &str,
    files: Vec<TracedFileEntry>,
    registry_entries: Vec<TracedRegistryEntry>,
) -> Result<TracedProgram, String> {
    let mut existing = load_traced_program_in(dir, id)?;
    existing.files = files;
    existing.registry_entries = registry_entries;
    save_traced_program_in(dir, existing)
}

pub fn delete_traced_program_in(dir: &Path, id: &str) -> Result<(), String> {
    let path = trace_file_path(dir, id)?;
    if path.exists() {
        fs::remove_file(&path)
            .map_err(|err| format!("Failed to delete trace log '{id}': {err}"))?;
    }
    Ok(())
}

pub fn export_traced_program_in(dir: &Path, id: &str, dest_path: &Path) -> Result<String, String> {
    let trace = load_traced_program_in(dir, id)?;
    let payload = serde_json::to_string_pretty(&trace)
        .map_err(|err| format!("Failed to serialize trace log for export: {err}"))?;
    fs::write(dest_path, payload)
        .map_err(|err| format!("Failed to write exported trace JSON: {err}"))?;
    Ok(dest_path.display().to_string())
}

pub fn import_traced_program_in(dir: &Path, src_path: &Path) -> Result<TracedProgram, String> {
    let raw = fs::read_to_string(src_path)
        .map_err(|err| format!("Failed to read trace JSON file: {err}"))?;
    let mut parsed: TracedProgram = serde_json::from_str(&raw)
        .map_err(|err| format!("Invalid Kestrel trace JSON format: {err}"))?;
    if parsed.display_name.trim().is_empty() {
        return Err("Trace JSON is missing displayName".to_string());
    }
    // Always assign a safe unique ID if missing or colliding so imports never overwrite existing traces.
    let collides = trace_file_path(dir, &parsed.id).is_ok_and(|p| p.exists());
    if validate_trace_id(&parsed.id).is_err() || collides {
        parsed.id = Uuid::new_v4().to_string();
    }
    save_traced_program_in(dir, parsed)
}

pub fn list_traced_programs() -> Vec<TracedProgram> {
    list_traced_programs_in(&default_traces_dir())
}

pub fn load_traced_program(id: &str) -> Result<TracedProgram, String> {
    load_traced_program_in(&default_traces_dir(), id)
}

pub fn save_traced_program(trace: TracedProgram) -> Result<TracedProgram, String> {
    save_traced_program_in(&default_traces_dir(), trace)
}

pub fn update_traced_program_items(
    id: &str,
    files: Vec<TracedFileEntry>,
    registry_entries: Vec<TracedRegistryEntry>,
) -> Result<TracedProgram, String> {
    update_traced_program_items_in(&default_traces_dir(), id, files, registry_entries)
}

pub fn delete_traced_program(id: &str) -> Result<(), String> {
    delete_traced_program_in(&default_traces_dir(), id)
}

pub fn export_traced_program_json(id: &str, dest_path: &Path) -> Result<String, String> {
    export_traced_program_in(&default_traces_dir(), id, dest_path)
}

pub fn import_traced_program_json(src_path: &Path) -> Result<TracedProgram, String> {
    import_traced_program_in(&default_traces_dir(), src_path)
}

#[cfg(test)]
mod tests {
    use std::fs;

    use uuid::Uuid;

    use super::{
        delete_traced_program_in, export_traced_program_in, import_traced_program_in,
        list_traced_programs_in, save_traced_program_in, update_traced_program_items_in,
    };
    use crate::uninstaller::trace::types::{TracedFileEntry, TracedProgram, TracedRegistryEntry};

    fn sample_trace(id: &str) -> TracedProgram {
        TracedProgram {
            id: id.to_string(),
            display_name: "PixelForge 2.0".to_string(),
            publisher: Some("PixelForge Labs".to_string()),
            display_version: Some("2.0.1".to_string()),
            installer_path: Some(r"C:\Downloads\PixelForgeSetup.exe".to_string()),
            icon_data_url: None,
            matched_app_id: None,
            install_location: Some(r"C:\Program Files\PixelForge".to_string()),
            uninstall_string: Some(r"C:\Program Files\PixelForge\unins000.exe".to_string()),
            traced_at_ms: 1_700_000_000_000,
            duration_secs: 35,
            files: vec![
                TracedFileEntry {
                    path: r"C:\Program Files\PixelForge".to_string(),
                    is_dir: true,
                    size_bytes: 50_000_000,
                    child_count: 140,
                },
                TracedFileEntry {
                    path: r"C:\Windows\System32\blocked.dll".to_string(),
                    is_dir: false,
                    size_bytes: 4_096,
                    child_count: 0,
                },
            ],
            registry_entries: vec![
                TracedRegistryEntry {
                    path: r"HKCU\Software\PixelForge".to_string(),
                    value_name: None,
                    is_key: true,
                },
                TracedRegistryEntry {
                    path: r"HKLM\SYSTEM\CurrentControlSet\Services\Blocked".to_string(),
                    value_name: None,
                    is_key: true,
                },
            ],
            total_size_bytes: 0,
        }
    }

    #[test]
    fn persists_updates_exports_imports_and_re_enforces_blocklist() {
        let dir = std::env::temp_dir().join(format!("kestrel-trace-store-{}", Uuid::new_v4()));
        let saved = save_traced_program_in(&dir, sample_trace("trace-alpha"))
            .unwrap_or_else(|_| unreachable!());

        // Layer 1 blocklist stripped blocked items on save
        assert_eq!(saved.files.len(), 1);
        assert_eq!(saved.registry_entries.len(), 1);
        assert_eq!(saved.total_size_bytes, 50_000_000);

        let listed = list_traced_programs_in(&dir);
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].id, "trace-alpha");

        // Update items
        let updated =
            update_traced_program_items_in(&dir, "trace-alpha", saved.files.clone(), Vec::new())
                .unwrap_or_else(|_| unreachable!());
        assert!(updated.registry_entries.is_empty());

        // Export & re-import with poisoned blocked entries injected into external file
        let export_dir =
            std::env::temp_dir().join(format!("kestrel-trace-export-{}", Uuid::new_v4()));
        fs::create_dir_all(&export_dir).unwrap_or_else(|_| unreachable!());
        let export_file = export_dir.join("exported.json");
        export_traced_program_in(&dir, "trace-alpha", &export_file)
            .unwrap_or_else(|_| unreachable!());

        let poisoned = sample_trace("trace-alpha");
        fs::write(
            &export_file,
            serde_json::to_string_pretty(&poisoned).unwrap_or_else(|_| unreachable!()),
        )
        .unwrap_or_else(|_| unreachable!());

        let imported =
            import_traced_program_in(&dir, &export_file).unwrap_or_else(|_| unreachable!());
        assert_ne!(imported.id, "trace-alpha");
        assert_eq!(imported.files.len(), 1);
        assert_eq!(imported.registry_entries.len(), 1);

        // Delete rejects path traversal
        assert!(delete_traced_program_in(&dir, "../escape").is_err());
        delete_traced_program_in(&dir, "trace-alpha").unwrap_or_else(|_| unreachable!());
        assert_eq!(list_traced_programs_in(&dir).len(), 1);

        let _ = fs::remove_dir_all(&export_dir);
        let _ = fs::remove_dir_all(&dir);
    }
}
