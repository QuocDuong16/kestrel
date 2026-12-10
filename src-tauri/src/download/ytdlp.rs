use std::env;
use std::path::Path;

use tauri::AppHandle;
use tauri_plugin_shell::ShellExt;
use tauri_plugin_shell::process::CommandEvent;
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::sync::oneshot;
use tracing::debug;

#[derive(Debug, Clone, PartialEq)]
pub struct YtDlpProgress {
    pub percent: f64,
    pub total_bytes: Option<u64>,
    pub speed_bytes_per_sec: Option<u64>,
    pub eta_seconds: Option<u64>,
}

/// Handle used to cancel a running `yt-dlp` download task cleanly.
pub struct YtDlpTaskHandle {
    cancel_tx: Option<oneshot::Sender<()>>,
}

impl YtDlpTaskHandle {
    pub fn cancel(&mut self) {
        if let Some(tx) = self.cancel_tx.take() {
            let _ = tx.send(());
        }
    }
}

/// Checks whether `ffmpeg` is available beside the executable or on `PATH`.
pub fn has_ffmpeg_available() -> bool {
    let exe_name = if cfg!(target_os = "windows") {
        "ffmpeg.exe"
    } else {
        "ffmpeg"
    };

    if let Ok(current_exe) = env::current_exe()
        && let Some(dir) = current_exe.parent()
        && (dir.join(exe_name).is_file() || dir.join("binaries").join(exe_name).is_file())
    {
        return true;
    }

    if let Some(path_var) = env::var_os("PATH") {
        for entry in env::split_paths(&path_var) {
            if entry.join(exe_name).is_file() {
                return true;
            }
        }
    }

    false
}

#[allow(clippy::too_many_arguments)]
pub fn build_ytdlp_args(
    url: &str,
    save_dir: &Path,
    filename: Option<&str>,
    cookies: Option<&str>,
    user_agent: Option<&str>,
    referer: Option<&str>,
    has_ffmpeg: bool,
) -> Vec<String> {
    let output_template = match filename {
        Some(name) if !name.trim().is_empty() => save_dir.join(name).display().to_string(),
        _ => save_dir.join("%(title).120s.%(ext)s").display().to_string(),
    };

    let mut args = vec![
        "--newline".to_string(),
        "--no-playlist".to_string(),
        "--continue".to_string(),
        "--progress-template".to_string(),
        "download:KESTREL_PROGRESS|%(progress._percent_str)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s".to_string(),
        "-o".to_string(),
        output_template,
    ];

    if !has_ffmpeg {
        // Without ffmpeg available for stream muxing, download a single progressive stream
        // containing both video and audio so yt-dlp never fails at the [Merger] stage.
        args.push("-f".to_string());
        args.push("best[ext=mp4]/best".to_string());
    }

    if let Some(ua) = user_agent.filter(|v| !v.trim().is_empty()) {
        args.push("--user-agent".to_string());
        args.push(ua.to_string());
    }
    if let Some(ref_val) = referer.filter(|v| !v.trim().is_empty()) {
        args.push("--referer".to_string());
        args.push(ref_val.to_string());
    }
    if let Some(cookie_val) = cookies.filter(|v| !v.trim().is_empty()) {
        args.push("--add-header".to_string());
        args.push(format!("Cookie:{cookie_val}"));
    }

    args.push("--".to_string());
    args.push(url.to_string());
    args
}

fn parse_optional_u64(raw: &str) -> Option<u64> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed == "NA" || trimmed == "None" {
        return None;
    }
    trimmed
        .parse::<f64>()
        .ok()
        .filter(|v| v.is_finite() && *v >= 0.0)
        .map(|v| v.round() as u64)
}

/// Parses our structured `KESTREL_PROGRESS|...` line emitted by `yt-dlp`.
pub fn parse_ytdlp_progress_line(line: &str) -> Option<YtDlpProgress> {
    let payload = line.trim().strip_prefix("KESTREL_PROGRESS|")?;
    let parts: Vec<&str> = payload.split('|').collect();
    if parts.len() < 5 {
        return None;
    }
    let percent = parts[0]
        .trim()
        .trim_end_matches('%')
        .trim()
        .parse::<f64>()
        .ok()?
        .clamp(0.0, 100.0);
    let total_bytes = parse_optional_u64(parts[1]).or_else(|| parse_optional_u64(parts[2]));
    let speed_bytes_per_sec = parse_optional_u64(parts[3]);
    let eta_seconds = parse_optional_u64(parts[4]);

    Some(YtDlpProgress {
        percent,
        total_bytes,
        speed_bytes_per_sec,
        eta_seconds,
    })
}

/// Extracts a destination path from yt-dlp output lines like `[download] Destination: /path/video.mp4`.
pub fn parse_ytdlp_destination_line(line: &str) -> Option<String> {
    let trimmed = line.trim();
    if let Some(rest) = trimmed.strip_prefix("[download] Destination:") {
        let path = rest.trim();
        if !path.is_empty() {
            return Some(path.to_string());
        }
    }
    if let Some(rest) = trimmed.strip_prefix("[Merger] Merging formats into \"") {
        let path = rest.trim_end_matches('"').trim();
        if !path.is_empty() {
            return Some(path.to_string());
        }
    }
    None
}

/// Spawns `yt-dlp` via Tauri v2 sidecar (falling back to system `yt-dlp` on Linux dev)
/// and returns a cancellation handle.
pub fn spawn_ytdlp<FLine, FDone>(
    app: &AppHandle,
    args: Vec<String>,
    on_line: FLine,
    on_done: FDone,
) -> Result<YtDlpTaskHandle, String>
where
    FLine: Fn(&str) + Send + Sync + 'static,
    FDone: Fn(Result<(), String>) + Send + Sync + 'static,
{
    let (cancel_tx, mut cancel_rx) = oneshot::channel::<()>();

    if let Ok(cmd) = app.shell().sidecar("binaries/yt-dlp")
        && let Ok((mut rx, child)) = cmd.args(&args).spawn()
    {
        tauri::async_runtime::spawn(async move {
            let mut last_err: Option<String> = None;
            let mut exit_code: Option<i32> = None;
            let mut child_opt = Some(child);
            loop {
                tokio::select! {
                    _ = &mut cancel_rx => {
                        if let Some(c) = child_opt.take() {
                            let _ = c.kill();
                        }
                        on_done(Err("Cancelled by user".to_string()));
                        return;
                    }
                    event = rx.recv() => {
                        let Some(event) = event else { break; };
                        match event {
                            CommandEvent::Stdout(bytes) => {
                                let line = String::from_utf8_lossy(&bytes);
                                on_line(&line);
                            }
                            CommandEvent::Stderr(bytes) => {
                                let line = String::from_utf8_lossy(&bytes).trim().to_string();
                                if !line.is_empty() {
                                    debug!(stderr = %line, "yt-dlp sidecar stderr");
                                    last_err = Some(line);
                                }
                            }
                            CommandEvent::Terminated(payload) => {
                                exit_code = payload.code;
                                break;
                            }
                            _ => {}
                        }
                    }
                }
            }
            if exit_code == Some(0) {
                on_done(Ok(()));
            } else {
                on_done(Err(last_err.unwrap_or_else(|| {
                    format!("yt-dlp exited with status {:?}", exit_code)
                })));
            }
        });
        return Ok(YtDlpTaskHandle {
            cancel_tx: Some(cancel_tx),
        });
    }

    let mut child = tokio::process::Command::new("yt-dlp")
        .args(&args)
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|err| {
            format!(
                "yt-dlp engine unavailable (install yt-dlp or run `make sidecars-fetch`): {err}"
            )
        })?;

    let stdout = child.stdout.take();
    let stderr = child.stderr.take();

    tauri::async_runtime::spawn(async move {
        let mut out_lines = stdout.map(|s| BufReader::new(s).lines());
        let mut err_lines = stderr.map(|s| BufReader::new(s).lines());
        let mut last_err: Option<String> = None;

        loop {
            tokio::select! {
                _ = &mut cancel_rx => {
                    let _ = child.start_kill();
                    on_done(Err("Cancelled by user".to_string()));
                    return;
                }
                line = async {
                    match out_lines.as_mut() {
                        Some(reader) => reader.next_line().await.ok().flatten(),
                        None => std::future::pending().await,
                    }
                } => {
                    match line {
                        Some(text) => on_line(&text),
                        None => {
                            out_lines = None;
                            if err_lines.is_none() {
                                break;
                            }
                        }
                    }
                }
                line = async {
                    match err_lines.as_mut() {
                        Some(reader) => reader.next_line().await.ok().flatten(),
                        None => std::future::pending().await,
                    }
                } => {
                    match line {
                        Some(text) => {
                            if !text.trim().is_empty() {
                                last_err = Some(text);
                            }
                        }
                        None => {
                            err_lines = None;
                            if out_lines.is_none() {
                                break;
                            }
                        }
                    }
                }
            }
        }

        match child.wait().await {
            Ok(status) if status.success() => on_done(Ok(())),
            Ok(status) => {
                on_done(Err(last_err.unwrap_or_else(|| {
                    format!("yt-dlp exited with status {status}")
                })))
            }
            Err(err) => on_done(Err(format!("failed waiting on yt-dlp: {err}"))),
        }
    });

    Ok(YtDlpTaskHandle {
        cancel_tx: Some(cancel_tx),
    })
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use super::{build_ytdlp_args, parse_ytdlp_destination_line, parse_ytdlp_progress_line};

    #[test]
    fn selects_progressive_format_when_ffmpeg_is_missing() {
        let without_ffmpeg = build_ytdlp_args(
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
            Path::new("/downloads"),
            None,
            None,
            None,
            None,
            false,
        );
        assert!(without_ffmpeg.contains(&"-f".to_string()));
        assert!(without_ffmpeg.contains(&"best[ext=mp4]/best".to_string()));

        let with_ffmpeg = build_ytdlp_args(
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
            Path::new("/downloads"),
            None,
            None,
            None,
            None,
            true,
        );
        assert!(!with_ffmpeg.contains(&"-f".to_string()));
    }

    #[test]
    fn parses_structured_ytdlp_progress_line() {
        let parsed = parse_ytdlp_progress_line("KESTREL_PROGRESS| 42.5%|104857600|NA|5242880.0|12")
            .unwrap_or_else(|| unreachable!());
        assert!((parsed.percent - 42.5).abs() < f64::EPSILON);
        assert_eq!(parsed.total_bytes, Some(104_857_600));
        assert_eq!(parsed.speed_bytes_per_sec, Some(5_242_880));
        assert_eq!(parsed.eta_seconds, Some(12));
    }

    #[test]
    fn parses_destination_and_merger_lines() {
        assert_eq!(
            parse_ytdlp_destination_line("[download] Destination: /downloads/demo.mp4"),
            Some("/downloads/demo.mp4".to_string())
        );
        assert_eq!(
            parse_ytdlp_destination_line("[Merger] Merging formats into \"/downloads/demo.mkv\""),
            Some("/downloads/demo.mkv".to_string())
        );
    }
}
