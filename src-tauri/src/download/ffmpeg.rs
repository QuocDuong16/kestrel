use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};
use tokio::io::AsyncReadExt;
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

static INSTALLING: AtomicBool = AtomicBool::new(false);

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

    if INSTALLING.load(Ordering::Relaxed) {
        return FfmpegStatus {
            installed: false,
            path: None,
            dir: None,
            source: None,
            state: FfmpegInstallState::Downloading,
            progress: None,
            message: Some("Downloading FFmpeg...".to_string()),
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

/// Parses curl `--progress-bar` / stderr percentage updates like `##### 42.5%`.
pub fn parse_curl_progress_chunk(chunk: &str) -> Option<f64> {
    let mut latest: Option<f64> = None;
    for token in chunk.split(|ch: char| ch.is_whitespace() || ch == '\r') {
        if let Some(num_str) = token.strip_suffix('%')
            && let Ok(val) = num_str.parse::<f64>()
            && val.is_finite()
            && (0.0..=100.0).contains(&val)
        {
            latest = Some(val);
        }
    }
    latest
}

fn emit_status(app: &AppHandle, status: &FfmpegStatus) {
    let _ = app.emit(FFMPEG_STATUS_EVENT, status);
}

struct InstallGuard;

impl Drop for InstallGuard {
    fn drop(&mut self) {
        INSTALLING.store(false, Ordering::Release);
    }
}

fn configure_background_command(cmd: &mut Command) {
    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let _ = cmd;
}

async fn download_archive_with_progress(
    app: &AppHandle,
    url: &str,
    dest: &Path,
) -> Result<(), String> {
    let curl_bin = if cfg!(target_os = "windows") {
        "curl.exe"
    } else {
        "curl"
    };

    let mut cmd = Command::new(curl_bin);
    configure_background_command(&mut cmd);
    cmd.args([
        "-fL",
        "--retry",
        "2",
        "--connect-timeout",
        "20",
        "--progress-bar",
        "-o",
    ])
    .arg(dest)
    .arg(url)
    .stdout(std::process::Stdio::null())
    .stderr(std::process::Stdio::piped())
    .kill_on_drop(true);

    let mut child = cmd
        .spawn()
        .map_err(|err| format!("failed to launch {curl_bin} for FFmpeg download: {err}"))?;

    let mut last_reported_pct: i32 = -1;
    if let Some(mut stderr) = child.stderr.take() {
        let mut buf = [0u8; 512];
        loop {
            match stderr.read(&mut buf).await {
                Ok(0) => break,
                Ok(n) => {
                    let text = String::from_utf8_lossy(&buf[..n]);
                    if let Some(pct) = parse_curl_progress_chunk(&text) {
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
                Err(_) => break,
            }
        }
    }

    let status = child
        .wait()
        .await
        .map_err(|err| format!("failed waiting on FFmpeg download: {err}"))?;
    if !status.success() {
        return Err(format!(
            "FFmpeg download failed (curl exited with status {status})."
        ));
    }
    Ok(())
}

#[cfg(target_os = "windows")]
async fn extract_ffmpeg_archive(
    archive_path: &Path,
    extract_dir: &Path,
    target_bin_dir: &Path,
) -> Result<PathBuf, String> {
    fs::create_dir_all(extract_dir)
        .map_err(|err| format!("failed to create extraction temp directory: {err}"))?;
    fs::create_dir_all(target_bin_dir)
        .map_err(|err| format!("failed to create managed bin directory: {err}"))?;

    // Pass paths through environment variables to avoid PowerShell quoting/injection issues.
    let ps_script = concat!(
        "Expand-Archive -LiteralPath $env:KESTREL_ZIP_PATH -DestinationPath $env:KESTREL_EXTRACT_DIR -Force; ",
        "$ff = Get-ChildItem -LiteralPath $env:KESTREL_EXTRACT_DIR -Filter 'ffmpeg.exe' -Recurse | Select-Object -First 1; ",
        "if (-not $ff) { throw 'ffmpeg.exe not found inside downloaded archive' }; ",
        "Copy-Item -LiteralPath $ff.FullName -Destination (Join-Path $env:KESTREL_BIN_DIR 'ffmpeg.exe') -Force; ",
        "$fp = Get-ChildItem -LiteralPath $env:KESTREL_EXTRACT_DIR -Filter 'ffprobe.exe' -Recurse | Select-Object -First 1; ",
        "if ($fp) { Copy-Item -LiteralPath $fp.FullName -Destination (Join-Path $env:KESTREL_BIN_DIR 'ffprobe.exe') -Force }"
    );

    let mut cmd = Command::new("powershell.exe");
    configure_background_command(&mut cmd);
    cmd.args(["-NoProfile", "-NonInteractive", "-Command", ps_script])
        .env("KESTREL_ZIP_PATH", archive_path)
        .env("KESTREL_EXTRACT_DIR", extract_dir)
        .env("KESTREL_BIN_DIR", target_bin_dir);

    let output = cmd
        .output()
        .await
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

    let output = Command::new("tar")
        .args(["-xJf"])
        .arg(archive_path)
        .arg("-C")
        .arg(extract_dir)
        .output()
        .await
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
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null());

    let status = cmd
        .status()
        .await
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
                progress: Some(100.0),
                message: Some("Extracting ffmpeg binary...".to_string()),
            },
        );

        let exe_path = extract_ffmpeg_archive(&archive_path, &extract_dir, &target_bin_dir).await?;
        verify_ffmpeg_binary(&exe_path).await?;
        Ok(exe_path)
    }
    .await;

    // Always clean up temporary archive & extracted tree.
    let _ = fs::remove_dir_all(&work_dir);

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
            emit_status(&app, &ready);
            Ok(ready)
        }
        Err(err) => {
            warn!(error = %err, "on-demand FFmpeg installation failed");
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

    info!(dir = %managed_dir.display(), "removed managed FFmpeg binaries");
    let status = current_ffmpeg_status();
    emit_status(app, &status);
    Ok(status)
}

#[cfg(test)]
mod tests {
    use super::{managed_ffmpeg_dir, parse_curl_progress_chunk};

    #[test]
    fn resolves_managed_bin_path_under_kestrel_bin() {
        let dir = managed_ffmpeg_dir();
        let text = dir.display().to_string().replace('\\', "/");
        assert!(text.ends_with("/kestrel/bin"));
    }

    #[test]
    fn parses_curl_progress_percentages() {
        assert_eq!(parse_curl_progress_chunk("##### 12.4%"), Some(12.4));
        assert_eq!(
            parse_curl_progress_chunk("\r### 45.0%\r##### 67.8%"),
            Some(67.8)
        );
        assert_eq!(parse_curl_progress_chunk("no percent here"), None);
    }
}
