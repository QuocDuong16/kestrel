use std::fs;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use tracing::info;
#[cfg(target_os = "windows")]
use tracing::warn;

use super::types::{CaptureNoticePayload, ISLAND_CAPTURE_NOTICE_EVENT};
use super::{civil_from_days, resolve_capture_save_dir};
use crate::download::ffmpeg::resolve_ffmpeg_location;
use crate::island::ISLAND_LABEL;
use crate::settings::SettingsStore;
use crate::shelf::ShelfStore;
use crate::state::AppState;

pub const RECORDING_STATE_EVENT: &str = "capture:recording-state";
#[cfg(target_os = "windows")]
pub const FFMPEG_MISSING_ERROR_PREFIX: &str = "FFMPEG_MISSING:";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RecordingFormat {
    Mp4,
    Gif,
}

impl RecordingFormat {
    pub fn parse(raw: &str) -> Self {
        if raw.trim().eq_ignore_ascii_case("gif") {
            Self::Gif
        } else {
            Self::Mp4
        }
    }

    pub fn extension(self) -> &'static str {
        match self {
            Self::Mp4 => "mp4",
            Self::Gif => "gif",
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            Self::Mp4 => "MP4",
            Self::Gif => "GIF",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordingStatus {
    pub state: String,
    pub format: Option<RecordingFormat>,
    pub elapsed_sec: u64,
    pub width: u32,
    pub height: u32,
    pub output_path: Option<String>,
    pub message: Option<String>,
}

impl Default for RecordingStatus {
    fn default() -> Self {
        Self {
            state: "idle".to_string(),
            format: None,
            elapsed_sec: 0,
            width: 0,
            height: 0,
            output_path: None,
            message: None,
        }
    }
}

struct ActiveRecordingSession {
    stop_flag: Arc<AtomicBool>,
    #[cfg(target_os = "windows")]
    stdin_tx: Option<std::sync::mpsc::Sender<()>>,
    #[cfg(target_os = "windows")]
    border_hwnd: isize,
}

#[derive(Clone, Default)]
pub struct ScreenRecorderState {
    status: Arc<Mutex<RecordingStatus>>,
    session: Arc<Mutex<Option<ActiveRecordingSession>>>,
}

impl ScreenRecorderState {
    pub fn current_status(&self) -> RecordingStatus {
        self.status.lock().map(|g| g.clone()).unwrap_or_default()
    }

    fn set_status(&self, app: &AppHandle, next: RecordingStatus) {
        if let Ok(mut guard) = self.status.lock() {
            *guard = next.clone();
        }
        let _ = app.emit(RECORDING_STATE_EVENT, &next);
    }

    pub fn is_active(&self) -> bool {
        self.session.lock().map(|g| g.is_some()).unwrap_or(false)
    }
}

/// Ensures recording width/height are even integers >= 16 so H.264 (`yuv420p`) and GIF encoders
/// never reject odd-pixel screen crops.
pub fn normalize_recording_dimensions(width: u32, height: u32) -> (u32, u32) {
    let w = (width.max(16) / 2) * 2;
    let h = (height.max(16) / 2) * 2;
    (w.max(16), h.max(16))
}

pub fn generate_recording_filename(format: RecordingFormat) -> String {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    let days = secs / 86_400;
    let rem = secs % 86_400;
    let hour = rem / 3600;
    let minute = (rem % 3600) / 60;
    let second = rem % 60;
    let (year, month, day) = civil_from_days(days as i64);
    format!(
        "Kestrel_Rec_{year:04}{month:02}{day:02}_{hour:02}{minute:02}{second:02}.{}",
        format.extension()
    )
}

/// Builds clean FFmpeg `gdigrab` command arguments for Windows MP4 or high-palette GIF recording.
#[cfg(any(target_os = "windows", test))]
pub fn build_ffmpeg_record_args(
    x: i32,
    y: i32,
    width: u32,
    height: u32,
    format: RecordingFormat,
    output_path: &Path,
) -> Vec<String> {
    let (w, h) = normalize_recording_dimensions(width, height);
    let fps = match format {
        RecordingFormat::Mp4 => "30",
        RecordingFormat::Gif => "15",
    };

    let mut args = vec![
        "-y".to_string(),
        "-hide_banner".to_string(),
        "-loglevel".to_string(),
        "error".to_string(),
        "-f".to_string(),
        "gdigrab".to_string(),
        "-framerate".to_string(),
        fps.to_string(),
        "-offset_x".to_string(),
        x.to_string(),
        "-offset_y".to_string(),
        y.to_string(),
        "-video_size".to_string(),
        format!("{w}x{h}"),
        "-i".to_string(),
        "desktop".to_string(),
    ];

    match format {
        RecordingFormat::Mp4 => {
            args.extend([
                "-c:v".to_string(),
                "libx264".to_string(),
                "-preset".to_string(),
                "ultrafast".to_string(),
                "-crf".to_string(),
                "22".to_string(),
                "-pix_fmt".to_string(),
                "yuv420p".to_string(),
                "-movflags".to_string(),
                "+faststart".to_string(),
            ]);
        }
        RecordingFormat::Gif => {
            args.extend([
                "-vf".to_string(),
                "scale='min(960,iw)':-2:flags=lanczos,split[s0][s1];[s0]palettegen=max_colors=128:stats_mode=diff[p];[s1][p]paletteuse=dither=bayer:bayer_scale=3".to_string(),
                "-loop".to_string(),
                "0".to_string(),
            ]);
        }
    }

    args.push(output_path.display().to_string());
    args
}

fn finalize_recording_to_shelf(
    app: &AppHandle,
    output_path: &Path,
    format: RecordingFormat,
    width: u32,
    height: u32,
    elapsed_sec: u64,
) {
    let saved_str = output_path.display().to_string();
    let filename = output_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("recording");

    let items = app
        .state::<ShelfStore>()
        .add_paths(std::slice::from_ref(&saved_str));
    app.state::<AppState>()
        .set_has_shelf_items(!items.is_empty());

    let title = format!("Saved {} ({elapsed_sec}s) · Added to Shelf", format.label());
    info!(file = %filename, elapsed_sec, "screen recording completed and added to File Shelf");

    if let Some(window) = app.get_webview_window(ISLAND_LABEL) {
        let _ = window.emit(
            ISLAND_CAPTURE_NOTICE_EVENT,
            &CaptureNoticePayload {
                action: "record".to_string(),
                title,
                width,
                height,
                file_path: Some(saved_str),
                open_shelf: true,
                url: None,
                color_hex: None,
            },
        );
    }
}

/// Pre-flight validation called BEFORE closing the capture overlay so missing FFmpeg or an
/// already-active recording can surface an actionable error right inside the overlay.
pub fn ensure_can_start_recording(app: &AppHandle) -> Result<(), String> {
    let recorder = app.state::<ScreenRecorderState>();
    if recorder.is_active() {
        return Err("A screen recording is already in progress.".to_string());
    }
    #[cfg(target_os = "windows")]
    if resolve_ffmpeg_location().is_none() {
        return Err(format!(
            "{FFMPEG_MISSING_ERROR_PREFIX} FFmpeg is required for MP4/GIF recording. Install it in 1 click from Dashboard → Settings."
        ));
    }
    Ok(())
}

/// Starts a background region screen recording (MP4 or GIF) and streams live elapsed seconds
/// to Dynamic Island. On stop, automatically drops the finished clip into File Shelf.
pub fn start_recording(
    app: &AppHandle,
    screen_x: i32,
    screen_y: i32,
    width: u32,
    height: u32,
    format: RecordingFormat,
) -> Result<RecordingStatus, String> {
    let recorder = app.state::<ScreenRecorderState>();
    if recorder.is_active() {
        return Err("A screen recording is already in progress.".to_string());
    }

    let (norm_w, norm_h) = normalize_recording_dimensions(width, height);
    let settings = app.state::<SettingsStore>().get();
    let save_dir = resolve_capture_save_dir(settings.capture_save_dir.as_deref());
    fs::create_dir_all(&save_dir)
        .map_err(|err| format!("Failed creating recordings folder: {err}"))?;
    let output_path = save_dir.join(generate_recording_filename(format));

    #[cfg(target_os = "windows")]
    {
        let ffmpeg = resolve_ffmpeg_location().ok_or_else(|| {
            format!(
                "{FFMPEG_MISSING_ERROR_PREFIX} FFmpeg is required for MP4/GIF recording. Install it in 1 click from Dashboard → Settings."
            )
        })?;

        let args =
            build_ffmpeg_record_args(screen_x, screen_y, norm_w, norm_h, format, &output_path);

        use std::io::Write;
        use std::os::windows::process::CommandExt;
        use std::process::{Command, Stdio};
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;

        let mut cmd = Command::new(&ffmpeg.exe_path);
        cmd.args(&args)
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .creation_flags(CREATE_NO_WINDOW);

        let mut child = cmd
            .spawn()
            .map_err(|err| format!("Failed starting FFmpeg recorder: {err}"))?;
        let mut child_stdin = child.stdin.take();

        let border_hwnd = super::win::spawn_recording_border(screen_x, screen_y, norm_w, norm_h);
        let stop_flag = Arc::new(AtomicBool::new(false));
        let (stdin_tx, stdin_rx) = std::sync::mpsc::channel::<()>();

        if let Ok(mut guard) = recorder.session.lock() {
            *guard = Some(ActiveRecordingSession {
                stop_flag: Arc::clone(&stop_flag),
                stdin_tx: Some(stdin_tx),
                border_hwnd,
            });
        }

        let initial = RecordingStatus {
            state: "recording".to_string(),
            format: Some(format),
            elapsed_sec: 0,
            width: norm_w,
            height: norm_h,
            output_path: Some(output_path.display().to_string()),
            message: Some(format!("Recording {} ({norm_w}×{norm_h})", format.label())),
        };
        recorder.set_status(app, initial.clone());

        let app_clone = app.clone();
        let recorder_clone = (*recorder).clone();
        let out_clone = output_path.clone();

        let _ = std::thread::Builder::new()
            .name("kestrel-screen-recorder".to_string())
            .spawn(move || {
                let started = Instant::now();
                let mut last_sec = 0u64;
                let mut graceful_sent = false;
                let mut graceful_sent_at: Option<Instant> = None;

                loop {
                    if !graceful_sent
                        && (stop_flag.load(Ordering::Acquire) || stdin_rx.try_recv().is_ok())
                    {
                        graceful_sent = true;
                        graceful_sent_at = Some(Instant::now());
                        recorder_clone.set_status(
                            &app_clone,
                            RecordingStatus {
                                state: "finalizing".to_string(),
                                format: Some(format),
                                elapsed_sec: started.elapsed().as_secs(),
                                width: norm_w,
                                height: norm_h,
                                output_path: Some(out_clone.display().to_string()),
                                message: Some(format!("Finalizing {}...", format.label())),
                            },
                        );
                        if let Some(mut stdin) = child_stdin.take() {
                            let _ = stdin.write_all(b"q\n");
                            let _ = stdin.flush();
                        }
                    }

                    match child.try_wait() {
                        Ok(Some(exit_status)) => {
                            let elapsed = started.elapsed().as_secs().max(1);
                            super::win::close_recording_border(border_hwnd);
                            if let Ok(mut guard) = recorder_clone.session.lock() {
                                *guard = None;
                            }

                            let file_ok = fs::metadata(&out_clone)
                                .map(|m| m.is_file() && m.len() > 256)
                                .unwrap_or(false);

                            if file_ok {
                                recorder_clone.set_status(&app_clone, RecordingStatus::default());
                                finalize_recording_to_shelf(
                                    &app_clone, &out_clone, format, norm_w, norm_h, elapsed,
                                );
                            } else {
                                let err_msg = format!(
                                    "Recording failed (FFmpeg exited with {:?})",
                                    exit_status.code()
                                );
                                warn!(error = %err_msg, "screen recording failed");
                                recorder_clone.set_status(
                                    &app_clone,
                                    RecordingStatus {
                                        state: "error".to_string(),
                                        format: Some(format),
                                        elapsed_sec: elapsed,
                                        width: norm_w,
                                        height: norm_h,
                                        output_path: None,
                                        message: Some(err_msg),
                                    },
                                );
                            }
                            break;
                        }
                        Ok(None) => {
                            if let Some(sent_at) = graceful_sent_at
                                && sent_at.elapsed() >= Duration::from_secs(8)
                            {
                                let _ = child.kill();
                            }
                            if !graceful_sent {
                                let elapsed = started.elapsed().as_secs();
                                if elapsed != last_sec {
                                    last_sec = elapsed;
                                    recorder_clone.set_status(
                                        &app_clone,
                                        RecordingStatus {
                                            state: "recording".to_string(),
                                            format: Some(format),
                                            elapsed_sec: elapsed,
                                            width: norm_w,
                                            height: norm_h,
                                            output_path: Some(out_clone.display().to_string()),
                                            message: Some(format!(
                                                "Recording {} ({norm_w}×{norm_h})",
                                                format.label()
                                            )),
                                        },
                                    );
                                }
                            }
                            std::thread::sleep(Duration::from_millis(120));
                        }
                        Err(err) => {
                            super::win::close_recording_border(border_hwnd);
                            if let Ok(mut guard) = recorder_clone.session.lock() {
                                *guard = None;
                            }
                            warn!(error = %err, "failed polling FFmpeg recorder");
                            recorder_clone.set_status(&app_clone, RecordingStatus::default());
                            break;
                        }
                    }
                }
            });

        Ok(initial)
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = (screen_x, screen_y, resolve_ffmpeg_location);
        let stop_flag = Arc::new(AtomicBool::new(false));
        if let Ok(mut guard) = recorder.session.lock() {
            *guard = Some(ActiveRecordingSession {
                stop_flag: Arc::clone(&stop_flag),
            });
        }

        let initial = RecordingStatus {
            state: "recording".to_string(),
            format: Some(format),
            elapsed_sec: 0,
            width: norm_w,
            height: norm_h,
            output_path: Some(output_path.display().to_string()),
            message: Some(format!(
                "Recording {} ({norm_w}×{norm_h}) [Linux mock]",
                format.label()
            )),
        };
        recorder.set_status(app, initial.clone());

        let app_clone = app.clone();
        let recorder_clone = (*recorder).clone();
        let out_clone = output_path.clone();

        let _ = std::thread::Builder::new()
            .name("kestrel-screen-recorder-mock".to_string())
            .spawn(move || {
                let started = Instant::now();
                let mut last_sec = 0u64;
                while !stop_flag.load(Ordering::Acquire) {
                    let elapsed = started.elapsed().as_secs();
                    if elapsed != last_sec {
                        last_sec = elapsed;
                        recorder_clone.set_status(
                            &app_clone,
                            RecordingStatus {
                                state: "recording".to_string(),
                                format: Some(format),
                                elapsed_sec: elapsed,
                                width: norm_w,
                                height: norm_h,
                                output_path: Some(out_clone.display().to_string()),
                                message: Some(format!("Recording {}", format.label())),
                            },
                        );
                    }
                    std::thread::sleep(Duration::from_millis(120));
                }

                let elapsed = started.elapsed().as_secs().max(1);
                let _ = fs::write(&out_clone, b"kestrel-mock-recording");
                if let Ok(mut guard) = recorder_clone.session.lock() {
                    *guard = None;
                }
                recorder_clone.set_status(&app_clone, RecordingStatus::default());
                finalize_recording_to_shelf(
                    &app_clone, &out_clone, format, norm_w, norm_h, elapsed,
                );
            });

        Ok(initial)
    }
}

/// Signals the active screen recording to stop gracefully and finalize the MP4/GIF file.
pub fn stop_recording(app: &AppHandle) -> RecordingStatus {
    let recorder = app.state::<ScreenRecorderState>();
    if let Ok(mut guard) = recorder.session.lock()
        && let Some(active) = guard.as_mut()
    {
        active.stop_flag.store(true, Ordering::Release);
        #[cfg(target_os = "windows")]
        {
            if let Some(tx) = active.stdin_tx.take() {
                let _ = tx.send(());
            }
            super::win::close_recording_border(active.border_hwnd);
        }
    }
    recorder.current_status()
}

#[cfg(test)]
mod tests {
    use std::path::Path;

    use super::{
        RecordingFormat, build_ffmpeg_record_args, generate_recording_filename,
        normalize_recording_dimensions,
    };

    #[test]
    fn rounds_odd_recording_dimensions_to_even_h264_safe_sizes() {
        assert_eq!(normalize_recording_dimensions(301, 199), (300, 198));
        assert_eq!(normalize_recording_dimensions(5, 7), (16, 16));
        assert_eq!(normalize_recording_dimensions(1920, 1080), (1920, 1080));
    }

    #[test]
    fn builds_valid_mp4_and_gif_gdigrab_arguments() {
        let mp4_args = build_ffmpeg_record_args(
            100,
            200,
            641,
            361,
            RecordingFormat::Mp4,
            Path::new("C:\\out.mp4"),
        );
        assert!(mp4_args.contains(&"gdigrab".to_string()));
        assert!(mp4_args.contains(&"640x360".to_string()));
        assert!(mp4_args.contains(&"libx264".to_string()));
        assert!(mp4_args.contains(&"+faststart".to_string()));

        let gif_args = build_ffmpeg_record_args(
            0,
            0,
            800,
            450,
            RecordingFormat::Gif,
            Path::new("C:\\out.gif"),
        );
        assert!(gif_args.contains(&"15".to_string()));
        assert!(gif_args.iter().any(|a| a.contains("palettegen")));
        assert!(gif_args.iter().any(|a| a.contains("paletteuse")));
    }

    #[test]
    fn generates_sortable_recording_filenames() {
        let mp4 = generate_recording_filename(RecordingFormat::Mp4);
        assert!(mp4.starts_with("Kestrel_Rec_") && mp4.ends_with(".mp4"));
        let gif = generate_recording_filename(RecordingFormat::Gif);
        assert!(gif.starts_with("Kestrel_Rec_") && gif.ends_with(".gif"));
    }
}
