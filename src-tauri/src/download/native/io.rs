use std::fs::{File, OpenOptions};
use std::io;
use std::path::Path;
use std::sync::Arc;

/// Cross-platform positional writer allowing multiple async workers to flush buffered chunks
/// directly into their disjoint byte offsets in `<filename>.kestrel.part` with zero merge step.
#[derive(Clone)]
pub struct PositionalFile {
    file: Arc<File>,
}

impl PositionalFile {
    pub fn open_or_create(path: &Path, expected_total_bytes: Option<u64>) -> Result<Self, String> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)
                .map_err(|err| format!("Failed to create destination folder: {err}"))?;
        }
        let file = OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(path)
            .map_err(|err| format!("Failed to open partial file {}: {err}", path.display()))?;

        // Pre-size sparse/contiguous file on ranged downloads so NTFS avoids excessive fragmentation.
        if let Some(total) = expected_total_bytes
            && total > 0
        {
            let current_len = file.metadata().map(|m| m.len()).unwrap_or(0);
            if current_len < total
                && let Err(err) = file.set_len(total)
            {
                // Non-fatal if filesystem forbids pre-allocation; positional writes will extend file.
                tracing::debug!(error = %err, total, "skipped pre-allocation on partial file");
            }
        }

        Ok(Self {
            file: Arc::new(file),
        })
    }

    pub fn truncate_zero(&self) -> Result<(), String> {
        self.file
            .set_len(0)
            .map_err(|err| format!("Failed to reset partial file: {err}"))
    }

    /// Writes `data` completely at exact byte `offset` on a blocking thread pool thread so the
    /// Tokio reactor stays responsive under high-throughput NVMe/HDD flushes.
    pub async fn write_all_at(&self, offset: u64, data: Vec<u8>) -> Result<(), String> {
        if data.is_empty() {
            return Ok(());
        }
        let file = Arc::clone(&self.file);
        tokio::task::spawn_blocking(move || write_all_at_sync(&file, offset, &data))
            .await
            .map_err(|err| format!("Disk writer task panicked: {err}"))?
            .map_err(|err| format!("Failed writing to disk at offset {offset}: {err}"))
    }

    pub async fn sync_data(&self) -> Result<(), String> {
        let file = Arc::clone(&self.file);
        tokio::task::spawn_blocking(move || file.sync_data())
            .await
            .map_err(|err| format!("Disk sync task panicked: {err}"))?
            .map_err(|err| format!("Failed flushing download to disk: {err}"))
    }
}

#[cfg(target_os = "windows")]
fn write_all_at_sync(file: &File, mut offset: u64, mut buf: &[u8]) -> io::Result<()> {
    use std::os::windows::fs::FileExt;
    while !buf.is_empty() {
        let written = file.seek_write(buf, offset)?;
        if written == 0 {
            return Err(io::Error::new(
                io::ErrorKind::WriteZero,
                "failed to write whole buffer at offset",
            ));
        }
        offset = offset.saturating_add(written as u64);
        buf = &buf[written..];
    }
    Ok(())
}

#[cfg(unix)]
fn write_all_at_sync(file: &File, offset: u64, buf: &[u8]) -> io::Result<()> {
    use std::os::unix::fs::FileExt;
    file.write_all_at(buf, offset)
}

/// Atomically promotes `<file>.kestrel.part` to `<file>` and cleans up `<file>.kestrel.state`.
pub fn finalize_partial_file(
    part_path: &Path,
    final_path: &Path,
    state_path: &Path,
) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    if final_path.exists() {
        let _ = std::fs::remove_file(final_path);
    }
    std::fs::rename(part_path, final_path).map_err(|err| {
        format!(
            "Failed finalizing downloaded file {}: {err}",
            final_path.display()
        )
    })?;
    let _ = std::fs::remove_file(state_path);
    Ok(())
}
