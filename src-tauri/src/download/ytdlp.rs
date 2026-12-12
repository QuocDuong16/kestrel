use std::path::Path;

use tauri::AppHandle;
use tauri_plugin_shell::ShellExt;
use tauri_plugin_shell::process::CommandEvent;
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::sync::oneshot;
use tracing::debug;

/// Sidecar binary name resolved next to the app executable (`tauri-build` strips `binaries/`).
pub const YTDLP_SIDECAR_NAME: &str = "yt-dlp";

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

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

fn sanitize_ytdlp_output_name(raw: &str) -> String {
    let trimmed = raw.trim();
    let lower = trimmed.to_ascii_lowercase();
    for manifest_ext in [".m3u8", ".m3u", ".mpd"] {
        if let Some(stem) = lower.strip_suffix(manifest_ext) {
            let clean_stem = trimmed[..stem.len()].trim();
            if !clean_stem.is_empty() {
                return format!("{clean_stem}.%(ext)s");
            }
            return "%(title).120s.%(ext)s".to_string();
        }
    }
    trimmed.to_string()
}

#[allow(clippy::too_many_arguments)]
pub fn build_ytdlp_args(
    url: &str,
    save_dir: &Path,
    filename: Option<&str>,
    cookies: Option<&str>,
    user_agent: Option<&str>,
    referer: Option<&str>,
    ffmpeg_location: Option<&Path>,
    quality_preset: Option<&str>,
) -> Vec<String> {
    let output_template = match filename {
        Some(name) if !name.trim().is_empty() => save_dir
            .join(sanitize_ytdlp_output_name(name))
            .display()
            .to_string(),
        _ => save_dir.join("%(title).120s.%(ext)s").display().to_string(),
    };

    let mut args = vec![
        "--newline".to_string(),
        "--no-playlist".to_string(),
        "--continue".to_string(),
        "--concurrent-fragments".to_string(),
        "8".to_string(),
        "--progress-template".to_string(),
        "download:KESTREL_PROGRESS|%(progress._percent_str)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s".to_string(),
        "-o".to_string(),
        output_template,
    ];

    let preset = quality_preset
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("best");

    if let Some(ffmpeg_dir) = ffmpeg_location {
        args.push("--ffmpeg-location".to_string());
        args.push(ffmpeg_dir.display().to_string());
        match preset {
            "1080p" => {
                args.push("-f".to_string());
                args.push("bestvideo[height<=1080]+bestaudio/best[height<=1080]/best".to_string());
                args.push("--merge-output-format".to_string());
                args.push("mp4".to_string());
            }
            "720p" => {
                args.push("-f".to_string());
                args.push("bestvideo[height<=720]+bestaudio/best[height<=720]/best".to_string());
                args.push("--merge-output-format".to_string());
                args.push("mp4".to_string());
            }
            "audio" => {
                args.push("-x".to_string());
                args.push("--audio-format".to_string());
                args.push("mp3".to_string());
                args.push("--audio-quality".to_string());
                args.push("0".to_string());
            }
            _ => {}
        }
    } else {
        // Without ffmpeg available for stream muxing, choose progressive single-stream formats
        // so yt-dlp never fails at the [Merger] stage.
        match preset {
            "1080p" => {
                args.push("-f".to_string());
                args.push("best[height<=1080][ext=mp4]/best[height<=1080]/best".to_string());
            }
            "720p" => {
                args.push("-f".to_string());
                args.push("best[height<=720][ext=mp4]/best[height<=720]/best".to_string());
            }
            "audio" => {
                args.push("-f".to_string());
                args.push("bestaudio[ext=m4a]/bestaudio/best".to_string());
            }
            _ => {
                args.push("-f".to_string());
                args.push("best[ext=mp4]/best".to_string());
            }
        }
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

/// Detects yt-dlp pipeline phase transitions (`downloading_video` -> `downloading_audio` -> `merging`).
pub fn parse_ytdlp_phase_line(line: &str, stream_count: usize) -> Option<(String, String)> {
    let trimmed = line.trim();
    if trimmed.starts_with("[Merger]")
        || trimmed.starts_with("[VideoRemuxer]")
        || trimmed.starts_with("[Fixup")
    {
        return Some((
            "merging".to_string(),
            "Merging video + audio (FFmpeg)".to_string(),
        ));
    }
    if trimmed.starts_with("[ExtractAudio]") {
        return Some((
            "merging".to_string(),
            "Extracting audio (FFmpeg)".to_string(),
        ));
    }
    if let Some(dest) = trimmed.strip_prefix("[download] Destination:") {
        let lower = dest.to_ascii_lowercase();
        if stream_count >= 2
            || lower.ends_with(".m4a")
            || lower.ends_with(".opus")
            || lower.ends_with(".mp3")
            || lower.contains(".f140.")
            || lower.contains(".f251.")
        {
            return Some((
                "downloading_audio".to_string(),
                "Downloading audio stream (2/2)".to_string(),
            ));
        }
        return Some((
            "downloading_video".to_string(),
            "Downloading video stream (1/2)".to_string(),
        ));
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

    if let Ok(cmd) = app.shell().sidecar(YTDLP_SIDECAR_NAME)
        && let Ok((mut rx, child)) = cmd.args(&args).set_process_group(true).spawn()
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

    let mut fallback_cmd = tokio::process::Command::new("yt-dlp");
    #[cfg(target_os = "windows")]
    fallback_cmd.creation_flags(CREATE_NO_WINDOW);
    let mut child = fallback_cmd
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

/// Resolves a media title/artist query to its exact YouTube watch URL using bundled `yt-dlp`.
/// Used as a seamless fallback when the Chrome Extension is not yet paired.
pub async fn resolve_video_url_by_query(app: &AppHandle, query: &str) -> Result<String, String> {
    let clean_query = query.trim();
    if clean_query.is_empty() {
        return Err("Media title is empty.".to_string());
    }

    let search_expr = format!("ytsearch1:{clean_query}");
    let args = vec![
        "--no-playlist".to_string(),
        "--no-warnings".to_string(),
        "--skip-download".to_string(),
        "--print".to_string(),
        "webpage_url".to_string(),
        search_expr,
    ];

    if let Ok(cmd) = app.shell().sidecar(YTDLP_SIDECAR_NAME)
        && let Ok(output) = cmd.args(&args).set_process_group(true).output().await
        && output.status.success()
    {
        let stdout = String::from_utf8_lossy(&output.stdout);
        if let Some(url) = stdout
            .lines()
            .map(str::trim)
            .find(|line| line.starts_with("http://") || line.starts_with("https://"))
        {
            return Ok(url.to_string());
        }
    }

    let mut fallback = tokio::process::Command::new("yt-dlp");
    #[cfg(target_os = "windows")]
    fallback.creation_flags(CREATE_NO_WINDOW);
    let output = fallback
        .args(&args)
        .output()
        .await
        .map_err(|err| format!("could not resolve video link via yt-dlp: {err}"))?;

    if !output.status.success() {
        return Err("Could not locate a matching video URL automatically.".to_string());
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    stdout
        .lines()
        .map(str::trim)
        .find(|line| line.starts_with("http://") || line.starts_with("https://"))
        .map(ToString::to_string)
        .ok_or_else(|| "No matching video URL found.".to_string())
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use super::{
        YTDLP_SIDECAR_NAME, build_ytdlp_args, parse_ytdlp_destination_line,
        parse_ytdlp_progress_line,
    };

    #[test]
    fn sidecar_name_omits_subdirectory_prefix() {
        assert_eq!(YTDLP_SIDECAR_NAME, "yt-dlp");
        assert!(!YTDLP_SIDECAR_NAME.contains('/'));
        assert!(!YTDLP_SIDECAR_NAME.contains('\\'));
    }

    #[test]
    fn passes_ffmpeg_location_when_present_and_falls_back_when_missing() {
        let without_ffmpeg = build_ytdlp_args(
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
            Path::new("/downloads"),
            None,
            None,
            None,
            None,
            None,
            None,
        );
        assert!(without_ffmpeg.contains(&"-f".to_string()));
        assert!(without_ffmpeg.contains(&"best[ext=mp4]/best".to_string()));
        assert!(!without_ffmpeg.contains(&"--ffmpeg-location".to_string()));

        let with_ffmpeg = build_ytdlp_args(
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
            Path::new("/downloads"),
            None,
            None,
            None,
            None,
            Some(Path::new(r"C:\Users\dev\AppData\Local\kestrel\bin")),
            None,
        );
        assert!(!with_ffmpeg.contains(&"-f".to_string()));
        assert!(with_ffmpeg.contains(&"--ffmpeg-location".to_string()));
        assert!(with_ffmpeg.contains(&r"C:\Users\dev\AppData\Local\kestrel\bin".to_string()));

        let audio_mp3 = build_ytdlp_args(
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
            Path::new("/downloads"),
            None,
            None,
            None,
            None,
            Some(Path::new(r"C:\Users\dev\AppData\Local\kestrel\bin")),
            Some("audio"),
        );
        assert!(audio_mp3.contains(&"-x".to_string()));
        assert!(audio_mp3.contains(&"mp3".to_string()));

        let hd_720 = build_ytdlp_args(
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
            Path::new("/downloads"),
            None,
            None,
            None,
            None,
            None,
            Some("720p"),
        );
        assert!(hd_720.contains(&"best[height<=720][ext=mp4]/best[height<=720]/best".to_string()));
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
        assert_eq!(
            super::parse_ytdlp_phase_line("[download] Destination: /downloads/demo.f137.mp4", 1)
                .map(|(p, _)| p),
            Some("downloading_video".to_string())
        );
        assert_eq!(
            super::parse_ytdlp_phase_line("[download] Destination: /downloads/demo.f140.m4a", 2)
                .map(|(p, _)| p),
            Some("downloading_audio".to_string())
        );
        assert_eq!(
            super::parse_ytdlp_phase_line(
                "[Merger] Merging formats into \"/downloads/demo.mp4\"",
                2
            )
            .map(|(p, _)| p),
            Some("merging".to_string())
        );
    }

    #[test]
    fn rewrites_manifest_filename_extensions_and_enables_concurrent_fragments() {
        let args = build_ytdlp_args(
            "https://cdn.example.com/live/master.m3u8",
            Path::new("/downloads"),
            Some("Lesson 01.m3u8"),
            None,
            None,
            Some("https://lms.example.com/course"),
            None,
            None,
        );
        assert!(args.contains(&"--concurrent-fragments".to_string()));
        assert!(args.contains(&"8".to_string()));
        assert!(args.iter().any(|a| a.ends_with("Lesson 01.%(ext)s")));
    }
}
