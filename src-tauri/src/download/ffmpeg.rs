use std::env;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{OnceLock, RwLock};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};
use tokio::process::Command;
use tracing::{info, warn};
use uuid::Uuid;

pub const FFMPEG_STATUS_EVENT: &str = "ffmpeg:status";

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[cfg(target_os = "windows")]
const FFMPEG_DOWNLOAD_URL: &str =
    "https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip";

#[cfg(not(target_os = "windows"))]
const FFMPEG_DOWNLOAD_URL: &str = "https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-linux64-gpl.tar.xz";

const DOWNLOAD_CONNECT_TIMEOUT: Duration = Duration::from_secs(20);
const DOWNLOAD_READ_TIMEOUT: Duration = Duration::from_secs(45);
const EXTRACT_TIMEOUT: Duration = Duration::from_secs(90);
const VERIFY_TIMEOUT: Duration = Duration::from_secs(20);
const DOWNLOAD_PROGRESS_MAX: f64 = 90.0;
const UNKNOWN_TOTAL_STEP_BYTES: u64 = 512 * 1024;

static INSTALLING: AtomicBool = AtomicBool::new(false);
static LIVE_STATUS: OnceLock<RwLock<Option<FfmpegStatus>>> = OnceLock::new();

fn live_status_slot() -> &'static RwLock<Option<FfmpegStatus>> {
    LIVE_STATUS.get_or_init(|| RwLock::new(None))
}

fn set_live_status(status: Option<FfmpegStatus>) {
    if let Ok(mut guard) = live_status_slot().write() {
        *guard = status;
    }
}

fn get_live_status() -> Option<FfmpegStatus> {
    live_status_slot()
        .read()
        .ok()
        .and_then(|guard| guard.clone())
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum FfmpegInstallState {
    Missing,
    Downloading,
    Extracting,
    Ready,
    Error,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FfmpegStatus {
    pub installed: bool,
    pub path: Option<String>,
    pub dir: Option<String>,
    pub source: Option<String>,
    pub state: FfmpegInstallState,
    pub progress: Option<f64>,
    pub message: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ResolvedFfmpeg {
    pub exe_path: PathBuf,
    pub dir: PathBuf,
    pub source: &'static str,
}

pub fn ffmpeg_executable_name() -> &'static str {
    if cfg!(target_os = "windows") {
        "ffmpeg.exe"
    } else {
        "ffmpeg"
    }
}

/// Returns `%LocalAppData%\kestrel\bin` on Windows (and `~/.local/share/kestrel/bin` on Linux).
pub fn managed_ffmpeg_dir() -> PathBuf {
    dirs::data_local_dir()
        .or_else(dirs::home_dir)
        .unwrap_or_else(|| PathBuf::from("."))
        .join("kestrel")
        .join("bin")
}

/// Resolves FFmpeg from (1) Kestrel's managed bin directory, (2) alongside the app binary,
/// or (3) the system `PATH`.
pub fn resolve_ffmpeg_location() -> Option<ResolvedFfmpeg> {
    let exe_name = ffmpeg_executable_name();

    let managed_dir = managed_ffmpeg_dir();
    let managed_exe = managed_dir.join(exe_name);
    if managed_exe.is_file() {
        return Some(ResolvedFfmpeg {
            exe_path: managed_exe,
            dir: managed_dir,
            source: "managed",
        });
    }

    if let Ok(current_exe) = env::current_exe()
        && let Some(dir) = current_exe.parent()
    {
        let beside = dir.join(exe_name);
        if beside.is_file() {
            return Some(ResolvedFfmpeg {
                exe_path: beside,
                dir: dir.to_path_buf(),
                source: "bundled",
            });
        }
        let in_binaries = dir.join("binaries").join(exe_name);
        if in_binaries.is_file() {
            return Some(ResolvedFfmpeg {
                exe_path: in_binaries,
                dir: dir.join("binaries"),
                source: "bundled",
            });
        }
    }

    if let Some(path_var) = env::var_os("PATH") {
        for entry in env::split_paths(&path_var) {
            let candidate = entry.join(exe_name);
            if candidate.is_file() {
                return Some(ResolvedFfmpeg {
                    exe_path: candidate,
                    dir: entry,
                    source: "system",
                });
            }
        }
    }

    None
}

pub fn current_ffmpeg_status() -> FfmpegStatus {
    if INSTALLING.load(Ordering::Acquire) {
        if let Some(cached) = get_live_status() {
            return cached;
        }
        return FfmpegStatus {
            installed: false,
            path: None,
            dir: None,
            source: None,
            state: FfmpegInstallState::Downloading,
            progress: Some(0.0),
            message: Some("Downloading FFmpeg...".to_string()),
        };
    }

    if let Some(found) = resolve_ffmpeg_location() {
        return FfmpegStatus {
            installed: true,
            path: Some(found.exe_path.display().to_string()),
            dir: Some(found.dir.display().to_string()),
            source: Some(found.source.to_string()),
            state: FfmpegInstallState::Ready,
            progress: Some(100.0),
            message: Some(format!("FFmpeg ready ({})", found.source)),
        };
    }

    FfmpegStatus {
        installed: false,
        path: None,
        dir: None,
        source: None,
        state: FfmpegInstallState::Missing,
        progress: None,
        message: Some(
            "Install FFmpeg on-demand to unlock 1080p/4K video+audio merging in yt-dlp."
                .to_string(),
        ),
    }
}

/// Maps downloaded bytes to a `0.0..=90.0` percentage (reserving `90..=100` for extraction/verify).
/// When `total == 0` (`Content-Length` absent), uses a smooth asymptotic ramp capped at `85.0`.
pub fn compute_download_progress_pct(received: u64, total: u64) -> f64 {
    if total > 0 {
        ((received as f64 / total as f64).clamp(0.0, 1.0) * DOWNLOAD_PROGRESS_MAX)
            .clamp(0.0, DOWNLOAD_PROGRESS_MAX)
    } else {
        let mib = received as f64 / (1024.0 * 1024.0);
        // Approaches 85% smoothly around ~100+ MiB without stalling or exceeding 85%.
        (85.0 * (1.0 - (-mib / 35.0).exp())).clamp(0.0, 85.0)
    }
}

fn emit_status(app: &AppHandle, status: &FfmpegStatus) {
    match status.state {
        FfmpegInstallState::Downloading | FfmpegInstallState::Extracting => {
            set_live_status(Some(status.clone()));
        }
        FfmpegInstallState::Missing | FfmpegInstallState::Ready | FfmpegInstallState::Error => {
            set_live_status(None);
        }
    }
    let _ = app.emit(FFMPEG_STATUS_EVENT, status);
}

struct InstallGuard;

impl Drop for InstallGuard {
    fn drop(&mut self) {
        INSTALLING.store(false, Ordering::Release);
        set_live_status(None);
    }
}

fn configure_background_command(cmd: &mut Command) {
    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let _ = cmd;
}

fn spawn_temp_cleanup(work_dir: PathBuf) {
    tokio::task::spawn_blocking(move || {
        let _ = fs::remove_dir_all(&work_dir);
    });
}

async fn download_archive_with_progress(
    app: &AppHandle,
    url: &str,
    dest: &Path,
) -> Result<(), String> {
    let client = reqwest::Client::builder()
        .user_agent("Kestrel-FFmpeg-Installer/1.0")
        .connect_timeout(DOWNLOAD_CONNECT_TIMEOUT)
        .read_timeout(DOWNLOAD_READ_TIMEOUT)
        .build()
        .map_err(|err| format!("Failed initializing HTTP client for FFmpeg: {err}"))?;

    let mut resp = client
        .get(url)
        .send()
        .await
        .map_err(|err| format!("Failed downloading FFmpeg: {err}"))?;
    if !resp.status().is_success() {
        return Err(format!("FFmpeg download failed (HTTP {}).", resp.status()));
    }

    let total = resp.content_length().unwrap_or(0);
    let part_path = dest.with_extension("part");
    let mut file = fs::File::create(&part_path)
        .map_err(|err| format!("Failed creating temp FFmpeg archive file: {err}"))?;

    let mut received: u64 = 0;
    let mut last_reported_pct: i32 = -1;
    let mut last_unknown_step: u64 = 0;

    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|err| format!("FFmpeg download interrupted: {err}"))?
    {
        file.write_all(&chunk)
            .map_err(|err| format!("Failed writing FFmpeg archive: {err}"))?;
        received = received.saturating_add(chunk.len() as u64);

        let should_emit = if total > 0 {
            true
        } else {
            let step = received / UNKNOWN_TOTAL_STEP_BYTES;
            if step > last_unknown_step {
                last_unknown_step = step;
                true
            } else {
                false
            }
        };

        if should_emit {
            let pct = compute_download_progress_pct(received, total);
            let rounded = pct.round() as i32;
            if rounded != last_reported_pct {
                last_reported_pct = rounded;
                emit_status(
                    app,
                    &FfmpegStatus {
                        installed: false,
                        path: None,
                        dir: None,
                        source: None,
                        state: FfmpegInstallState::Downloading,
                        progress: Some(pct),
                        message: Some(format!("Downloading FFmpeg ({rounded}%)...")),
                    },
                );
            }
        }
    }

    file.flush()
        .map_err(|err| format!("Failed flushing FFmpeg archive: {err}"))?;
    drop(file);

    if dest.exists() {
        let _ = fs::remove_file(dest);
    }
    fs::rename(&part_path, dest)
        .map_err(|err| format!("Failed finalizing downloaded FFmpeg archive: {err}"))?;

    if received == 0 {
        return Err("FFmpeg download produced an empty archive.".to_string());
    }

    Ok(())
}

#[cfg(target_os = "windows")]
async fn extract_ffmpeg_archive(
    archive_path: &Path,
    _extract_dir: &Path,
    target_bin_dir: &Path,
) -> Result<PathBuf, String> {
    fs::create_dir_all(target_bin_dir)
        .map_err(|err| format!("failed to create managed bin directory: {err}"))?;

    // Extract ONLY `ffmpeg.exe` and `ffprobe.exe` directly via .NET ZipFile (under ~1s) instead
    // of unpacking the entire ~250 MB zip with PowerShell `Expand-Archive`.
    // Pass paths through environment variables to avoid PowerShell quoting/injection issues.
    let ps_script = concat!(
        "$ErrorActionPreference = 'Stop'; ",
        "Add-Type -AssemblyName System.IO.Compression.FileSystem; ",
        "$zip = [System.IO.Compression.ZipFile]::OpenRead($env:KESTREL_ZIP_PATH); ",
        "try { ",
        "  $ffEntry = $zip.Entries | Where-Object { $_.Name -ieq 'ffmpeg.exe' } | Select-Object -First 1; ",
        "  if (-not $ffEntry) { throw 'ffmpeg.exe not found inside downloaded archive' }; ",
        "  $ffTmp = Join-Path $env:KESTREL_BIN_DIR 'ffmpeg.exe.tmp'; ",
        "  $ffDst = Join-Path $env:KESTREL_BIN_DIR 'ffmpeg.exe'; ",
        "  [System.IO.Compression.ZipFileExtensions]::ExtractToFile($ffEntry, $ffTmp, $true); ",
        "  Move-Item -LiteralPath $ffTmp -Destination $ffDst -Force; ",
        "  $fpEntry = $zip.Entries | Where-Object { $_.Name -ieq 'ffprobe.exe' } | Select-Object -First 1; ",
        "  if ($fpEntry) { ",
        "    $fpTmp = Join-Path $env:KESTREL_BIN_DIR 'ffprobe.exe.tmp'; ",
        "    $fpDst = Join-Path $env:KESTREL_BIN_DIR 'ffprobe.exe'; ",
        "    [System.IO.Compression.ZipFileExtensions]::ExtractToFile($fpEntry, $fpTmp, $true); ",
        "    Move-Item -LiteralPath $fpTmp -Destination $fpDst -Force; ",
        "  } ",
        "} finally { ",
        "  $zip.Dispose(); ",
        "}"
    );

    let mut cmd = Command::new("powershell.exe");
    configure_background_command(&mut cmd);
    cmd.args(["-NoProfile", "-NonInteractive", "-Command", ps_script])
        .env("KESTREL_ZIP_PATH", archive_path)
        .env("KESTREL_BIN_DIR", target_bin_dir)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    let output = tokio::time::timeout(EXTRACT_TIMEOUT, cmd.output())
        .await
        .map_err(|_| "FFmpeg extraction timed out after 90 seconds.".to_string())?
        .map_err(|err| format!("failed to launch PowerShell archive extractor: {err}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(format!(
            "Failed to extract FFmpeg archive: {}",
            if stderr.is_empty() {
                "unknown error"
            } else {
                &stderr
            }
        ));
    }

    Ok(target_bin_dir.join("ffmpeg.exe"))
}

#[cfg(not(target_os = "windows"))]
fn find_file_recursive(root: &Path, filename: &str) -> Option<PathBuf> {
    let entries = fs::read_dir(root).ok()?;
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_file() && path.file_name().and_then(|n| n.to_str()) == Some(filename) {
            return Some(path);
        }
        if path.is_dir()
            && let Some(found) = find_file_recursive(&path, filename)
        {
            return Some(found);
        }
    }
    None
}

#[cfg(not(target_os = "windows"))]
async fn extract_ffmpeg_archive(
    archive_path: &Path,
    extract_dir: &Path,
    target_bin_dir: &Path,
) -> Result<PathBuf, String> {
    use std::os::unix::fs::PermissionsExt;

    fs::create_dir_all(extract_dir)
        .map_err(|err| format!("failed to create extraction temp directory: {err}"))?;
    fs::create_dir_all(target_bin_dir)
        .map_err(|err| format!("failed to create managed bin directory: {err}"))?;

    let mut cmd = Command::new("tar");
    cmd.args(["-xJf"])
        .arg(archive_path)
        .arg("-C")
        .arg(extract_dir)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    let output = tokio::time::timeout(EXTRACT_TIMEOUT, cmd.output())
        .await
        .map_err(|_| "FFmpeg extraction timed out after 90 seconds.".to_string())?
        .map_err(|err| format!("failed to launch tar to extract FFmpeg: {err}"))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(format!("Failed to extract FFmpeg tar.xz: {stderr}"));
    }

    let found_ffmpeg = find_file_recursive(extract_dir, "ffmpeg")
        .ok_or_else(|| "ffmpeg binary not found inside downloaded archive".to_string())?;
    let dest_ffmpeg = target_bin_dir.join("ffmpeg");
    fs::copy(&found_ffmpeg, &dest_ffmpeg)
        .map_err(|err| format!("failed to copy ffmpeg into managed bin dir: {err}"))?;
    fs::set_permissions(&dest_ffmpeg, fs::Permissions::from_mode(0o755))
        .map_err(|err| format!("failed to mark ffmpeg executable: {err}"))?;

    if let Some(found_ffprobe) = find_file_recursive(extract_dir, "ffprobe") {
        let dest_ffprobe = target_bin_dir.join("ffprobe");
        if fs::copy(&found_ffprobe, &dest_ffprobe).is_ok() {
            let _ = fs::set_permissions(&dest_ffprobe, fs::Permissions::from_mode(0o755));
        }
    }

    Ok(dest_ffmpeg)
}

async fn verify_ffmpeg_binary(exe_path: &Path) -> Result<(), String> {
    let mut cmd = Command::new(exe_path);
    configure_background_command(&mut cmd);
    cmd.arg("-version")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true);

    let status = tokio::time::timeout(VERIFY_TIMEOUT, cmd.status())
        .await
        .map_err(|_| "FFmpeg verification timed out after 20 seconds.".to_string())?
        .map_err(|err| format!("failed executing downloaded FFmpeg binary: {err}"))?;
    if status.success() {
        Ok(())
    } else {
        Err(format!("Downloaded FFmpeg verification failed ({status})."))
    }
}

/// Downloads and extracts FFmpeg on demand into `%LocalAppData%\kestrel\bin\ffmpeg.exe`
/// (or `~/.local/share/kestrel/bin/ffmpeg` on Linux), emitting live `ffmpeg:status` events.
pub async fn install_ffmpeg_on_demand(app: AppHandle) -> Result<FfmpegStatus, String> {
    if let Some(existing) = resolve_ffmpeg_location() {
        let status = FfmpegStatus {
            installed: true,
            path: Some(existing.exe_path.display().to_string()),
            dir: Some(existing.dir.display().to_string()),
            source: Some(existing.source.to_string()),
            state: FfmpegInstallState::Ready,
            progress: Some(100.0),
            message: Some(format!("FFmpeg already available ({})", existing.source)),
        };
        emit_status(&app, &status);
        return Ok(status);
    }

    if INSTALLING
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return Err("FFmpeg download is already in progress.".to_string());
    }
    let _guard = InstallGuard;

    let target_bin_dir = managed_ffmpeg_dir();
    let work_dir = env::temp_dir().join(format!("kestrel-ffmpeg-{}", Uuid::new_v4().simple()));
    let archive_name = if cfg!(target_os = "windows") {
        "ffmpeg-essentials.zip"
    } else {
        "ffmpeg-linux64.tar.xz"
    };
    let archive_path = work_dir.join(archive_name);
    let extract_dir = work_dir.join("extracted");

    if let Err(err) = fs::create_dir_all(&work_dir) {
        let msg = format!("failed to prepare temporary workspace for FFmpeg: {err}");
        emit_status(
            &app,
            &FfmpegStatus {
                installed: false,
                path: None,
                dir: None,
                source: None,
                state: FfmpegInstallState::Error,
                progress: None,
                message: Some(msg.clone()),
            },
        );
        return Err(msg);
    }

    emit_status(
        &app,
        &FfmpegStatus {
            installed: false,
            path: None,
            dir: None,
            source: None,
            state: FfmpegInstallState::Downloading,
            progress: Some(0.0),
            message: Some("Downloading FFmpeg...".to_string()),
        },
    );

    let result: Result<PathBuf, String> = async {
        download_archive_with_progress(&app, FFMPEG_DOWNLOAD_URL, &archive_path).await?;

        emit_status(
            &app,
            &FfmpegStatus {
                installed: false,
                path: None,
                dir: None,
                source: None,
                state: FfmpegInstallState::Extracting,
                progress: Some(92.0),
                message: Some("Extracting FFmpeg binary...".to_string()),
            },
        );

        let exe_path = extract_ffmpeg_archive(&archive_path, &extract_dir, &target_bin_dir).await?;

        emit_status(
            &app,
            &FfmpegStatus {
                installed: false,
                path: None,
                dir: None,
                source: None,
                state: FfmpegInstallState::Extracting,
                progress: Some(97.0),
                message: Some("Verifying FFmpeg...".to_string()),
            },
        );

        verify_ffmpeg_binary(&exe_path).await?;
        Ok(exe_path)
    }
    .await;

    match result {
        Ok(exe_path) => {
            info!(path = %exe_path.display(), "installed on-demand FFmpeg binary");
            let ready = FfmpegStatus {
                installed: true,
                path: Some(exe_path.display().to_string()),
                dir: Some(target_bin_dir.display().to_string()),
                source: Some("managed".to_string()),
                state: FfmpegInstallState::Ready,
                progress: Some(100.0),
                message: Some("FFmpeg installed — 1080p/4K merging enabled.".to_string()),
            };
            // Emit Ready BEFORE temp cleanup so Windows Defender file locks never stall the UI.
            emit_status(&app, &ready);
            spawn_temp_cleanup(work_dir);
            Ok(ready)
        }
        Err(err) => {
            warn!(error = %err, "on-demand FFmpeg installation failed");
            spawn_temp_cleanup(work_dir);
            let failed = FfmpegStatus {
                installed: false,
                path: None,
                dir: None,
                source: None,
                state: FfmpegInstallState::Error,
                progress: None,
                message: Some(err.clone()),
            };
            emit_status(&app, &failed);
            Err(err)
        }
    }
}

/// Removes Kestrel's managed on-demand FFmpeg binaries (`ffmpeg` + `ffprobe`) from
/// `%LocalAppData%\kestrel\bin` without touching any user-installed system FFmpeg in `PATH`.
pub fn remove_managed_ffmpeg(app: &AppHandle) -> Result<FfmpegStatus, String> {
    if INSTALLING.load(Ordering::Acquire) {
        return Err("Wait for FFmpeg installation to finish before removing.".to_string());
    }

    let managed_dir = managed_ffmpeg_dir();
    let binaries = if cfg!(target_os = "windows") {
        ["ffmpeg.exe", "ffprobe.exe"]
    } else {
        ["ffmpeg", "ffprobe"]
    };

    for name in binaries {
        let target = managed_dir.join(name);
        if target.is_file() {
            fs::remove_file(&target)
                .map_err(|err| format!("Failed removing managed {name}: {err}"))?;
        }
    }

    set_live_status(None);
    info!(dir = %managed_dir.display(), "removed managed FFmpeg binaries");
    let status = current_ffmpeg_status();
    emit_status(app, &status);
    Ok(status)
}

#[cfg(test)]
mod tests {
    use super::{compute_download_progress_pct, managed_ffmpeg_dir};

    #[test]
    fn resolves_managed_bin_path_under_kestrel_bin() {
        let dir = managed_ffmpeg_dir();
        let text = dir.display().to_string().replace('\\', "/");
        assert!(text.ends_with("/kestrel/bin"));
    }

    #[test]
    fn computes_bounded_download_progress_percentages() {
        assert_eq!(compute_download_progress_pct(0, 100), 0.0);
        assert_eq!(compute_download_progress_pct(50, 100), 45.0);
        assert_eq!(compute_download_progress_pct(100, 100), 90.0);
        assert_eq!(compute_download_progress_pct(150, 100), 90.0);

        let unknown_start = compute_download_progress_pct(0, 0);
        let unknown_mid = compute_download_progress_pct(25 * 1024 * 1024, 0);
        let unknown_huge = compute_download_progress_pct(2 * 1024 * 1024 * 1024, 0);
        assert_eq!(unknown_start, 0.0);
        assert!(unknown_mid > 0.0 && unknown_mid < 85.0);
        assert!(unknown_huge <= 85.0);
    }
}
