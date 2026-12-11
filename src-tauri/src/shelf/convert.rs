use std::path::{Path, PathBuf};
use std::process::Stdio;

use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;
use tracing::{debug, info};
use uuid::Uuid;

use super::store::ShelfStore;
use super::types::{ConvertAction, ConvertProgressEvent, ShelfItem};
use crate::download::ffmpeg::resolve_ffmpeg_location;

pub const SHELF_CONVERT_PROGRESS_EVENT: &str = "shelf:convert-progress";

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Builds a non-colliding output path right beside `input` (e.g. `clip_compressed.mp4`,
/// `clip_compressed_1.mp4`) so user files are never overwritten.
pub fn build_output_path(input: &Path, suffix: &str, new_ext: &str) -> PathBuf {
    let parent = input.parent().unwrap_or_else(|| Path::new("."));
    let stem = input
        .file_stem()
        .and_then(|s| s.to_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("kestrel-output");
    let ext = new_ext.trim_start_matches('.');

    let base_name = if ext.is_empty() {
        format!("{stem}{suffix}")
    } else {
        format!("{stem}{suffix}.{ext}")
    };
    let candidate = parent.join(&base_name);
    if !candidate.exists() {
        return candidate;
    }

    for idx in 1..=999 {
        let numbered = if ext.is_empty() {
            format!("{stem}{suffix}_{idx}")
        } else {
            format!("{stem}{suffix}_{idx}.{ext}")
        };
        let next = parent.join(numbered);
        if !next.exists() {
            return next;
        }
    }

    parent.join(format!("{stem}{suffix}-{}.{ext}", Uuid::new_v4().simple()))
}

/// Builds deterministic FFmpeg arguments for each quick media action.
pub fn build_ffmpeg_convert_args(
    action: ConvertAction,
    input: &Path,
    output: &Path,
) -> Result<Vec<String>, String> {
    let input_str = input.display().to_string();
    let output_str = output.display().to_string();

    let mut args = vec![
        "-y".to_string(),
        "-hide_banner".to_string(),
        "-loglevel".to_string(),
        "error".to_string(),
        "-progress".to_string(),
        "pipe:1".to_string(),
        "-nostats".to_string(),
        "-i".to_string(),
        input_str,
    ];

    match action {
        ConvertAction::CompressVideo => {
            // Fast 720p H.264/AAC preset that stays tiny and plays natively in Zalo/Discord/iOS/Android.
            args.extend([
                "-vf".to_string(),
                "scale='min(1280,iw)':-2".to_string(),
                "-c:v".to_string(),
                "libx264".to_string(),
                "-preset".to_string(),
                "veryfast".to_string(),
                "-crf".to_string(),
                "28".to_string(),
                "-pix_fmt".to_string(),
                "yuv420p".to_string(),
                "-c:a".to_string(),
                "aac".to_string(),
                "-b:a".to_string(),
                "128k".to_string(),
                "-movflags".to_string(),
                "+faststart".to_string(),
            ]);
        }
        ConvertAction::ExtractMp3 => {
            args.extend([
                "-vn".to_string(),
                "-c:a".to_string(),
                "libmp3lame".to_string(),
                "-b:a".to_string(),
                "192k".to_string(),
            ]);
        }
        ConvertAction::ConvertWebp => {
            args.extend([
                "-frames:v".to_string(),
                "1".to_string(),
                "-c:v".to_string(),
                "libwebp".to_string(),
                "-quality".to_string(),
                "82".to_string(),
            ]);
        }
        ConvertAction::ConvertJpg => {
            args.extend([
                "-frames:v".to_string(),
                "1".to_string(),
                "-q:v".to_string(),
                "3".to_string(),
            ]);
        }
        ConvertAction::CompressZip => {
            return Err("ZIP compression does not use FFmpeg".to_string());
        }
    }

    args.push(output_str);
    Ok(args)
}

/// Parses `Duration: HH:MM:SS.xx` from `ffmpeg -i` stderr into microseconds.
pub fn parse_ffmpeg_duration_us(stderr_text: &str) -> Option<u64> {
    let idx = stderr_text.find("Duration:")?;
    let rest = stderr_text[idx + "Duration:".len()..].trim_start();
    let token = rest.split(',').next()?.trim();
    let parts: Vec<&str> = token.split(':').collect();
    if parts.len() != 3 {
        return None;
    }
    let hours: f64 = parts[0].parse().ok()?;
    let mins: f64 = parts[1].parse().ok()?;
    let secs: f64 = parts[2].parse().ok()?;
    let total_secs = hours * 3600.0 + mins * 60.0 + secs;
    if !total_secs.is_finite() || total_secs <= 0.0 {
        return None;
    }
    Some((total_secs * 1_000_000.0) as u64)
}

async fn probe_duration_us(ffmpeg_bin: &Path, input: &Path) -> Option<u64> {
    let mut cmd = Command::new(ffmpeg_bin);
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let output = cmd
        .args(["-hide_banner", "-i"])
        .arg(input)
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .output()
        .await
        .ok()?;
    let stderr = String::from_utf8_lossy(&output.stderr);
    parse_ffmpeg_duration_us(&stderr)
}

fn emit_progress(app: &AppHandle, event: &ConvertProgressEvent) {
    let _ = app.emit(SHELF_CONVERT_PROGRESS_EVENT, event);
}

async fn run_zip_compress(
    app: &AppHandle,
    store: &ShelfStore,
    items: &[ShelfItem],
    job_id: &str,
) -> Result<ShelfItem, String> {
    let first = items
        .first()
        .ok_or_else(|| "No shelf items selected for ZIP compression".to_string())?;
    let first_path = PathBuf::from(&first.path);
    let output_path = if items.len() == 1 {
        build_output_path(&first_path, "", "zip")
    } else {
        let parent = first_path.parent().unwrap_or_else(|| Path::new("."));
        let anchor = parent.join("kestrel-bundle.tmp");
        build_output_path(&anchor, "", "zip")
    };

    emit_progress(
        app,
        &ConvertProgressEvent {
            job_id: job_id.to_string(),
            action: ConvertAction::CompressZip,
            label: ConvertAction::CompressZip.label().to_string(),
            percent: 20.0,
            done: false,
            error: None,
            output_item: None,
        },
    );

    let result = compress_to_zip_native(items, &output_path).await;
    match result {
        Ok(()) => {
            let updated = store.add_paths(&[output_path.display().to_string()]);
            let out_item = updated
                .into_iter()
                .find(|it| it.path == output_path.display().to_string())
                .ok_or_else(|| "ZIP archive was created but could not be indexed".to_string())?;
            emit_progress(
                app,
                &ConvertProgressEvent {
                    job_id: job_id.to_string(),
                    action: ConvertAction::CompressZip,
                    label: format!("Created {}", out_item.name),
                    percent: 100.0,
                    done: true,
                    error: None,
                    output_item: Some(out_item.clone()),
                },
            );
            Ok(out_item)
        }
        Err(err) => {
            emit_progress(
                app,
                &ConvertProgressEvent {
                    job_id: job_id.to_string(),
                    action: ConvertAction::CompressZip,
                    label: "ZIP compression failed".to_string(),
                    percent: 0.0,
                    done: true,
                    error: Some(err.clone()),
                    output_item: None,
                },
            );
            Err(err)
        }
    }
}

async fn compress_to_zip_native(items: &[ShelfItem], output_zip: &Path) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        // Windows 10/11 ships native bsdtar (`tar.exe -a -c -f`), which supports `.zip`,
        // Unicode paths, multiple directories via `-C`, and never flashes a console window.
        let mut cmd = Command::new("tar.exe");
        cmd.creation_flags(CREATE_NO_WINDOW);
        cmd.arg("-a").arg("-c").arg("-f").arg(output_zip);
        for item in items {
            let p = Path::new(&item.path);
            let parent = p.parent().unwrap_or_else(|| Path::new("."));
            let name = p
                .file_name()
                .and_then(|n| n.to_str())
                .ok_or_else(|| format!("invalid path for zip: {}", item.path))?;
            cmd.arg("-C").arg(parent).arg(name);
        }
        let out = cmd
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .output()
            .await
            .map_err(|err| format!("failed to launch Windows tar.exe: {err}"))?;
        if !out.status.success() {
            let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
            return Err(if stderr.is_empty() {
                "Windows tar.exe failed to build ZIP archive".to_string()
            } else {
                stderr
            });
        }
        Ok(())
    }

    #[cfg(not(target_os = "windows"))]
    {
        // Use standard `zip` if available on Linux dev, else Python's stdlib `zipfile`.
        let mut py = Command::new("python3");
        py.arg("-c")
            .arg(
                "import os, sys, zipfile\nout = sys.argv[1]\nwith zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as zf:\n  for p in sys.argv[2:]:\n    if os.path.isdir(p):\n      base = os.path.dirname(os.path.abspath(p))\n      for root, _, files in os.walk(p):\n        for f in files:\n          fp = os.path.join(root, f)\n          zf.write(fp, os.path.relpath(fp, base))\n    else:\n      zf.write(p, os.path.basename(p))\n",
            )
            .arg(output_zip);
        for item in items {
            py.arg(&item.path);
        }
        let out = py
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .output()
            .await
            .map_err(|err| format!("failed to run zip helper: {err}"))?;
        if !out.status.success() {
            let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
            return Err(if stderr.is_empty() {
                "Failed to build ZIP archive".to_string()
            } else {
                stderr
            });
        }
        Ok(())
    }
}

pub async fn run_convert_action(
    app: &AppHandle,
    store: &ShelfStore,
    item_ids: Vec<String>,
    action: ConvertAction,
) -> Result<ShelfItem, String> {
    let selected = store.items_for_ids(&item_ids);
    if selected.is_empty() {
        return Err("No items available on the File Shelf".to_string());
    }

    let job_id = Uuid::new_v4().to_string();
    if action == ConvertAction::CompressZip {
        return run_zip_compress(app, store, &selected, &job_id).await;
    }

    let ffmpeg_bin = resolve_ffmpeg_location()
        .map(|resolved| resolved.exe_path)
        .ok_or_else(|| {
            "FFMPEG_MISSING: FFmpeg is not installed yet. Click 'Install FFmpeg' to enable media conversion.".to_string()
        })?;

    let target = &selected[0];
    let input_path = PathBuf::from(&target.path);
    if !input_path.exists() {
        return Err(format!("Source file no longer exists: {}", target.name));
    }

    let (suffix, ext) = match action {
        ConvertAction::CompressVideo => ("_compressed", "mp4"),
        ConvertAction::ExtractMp3 => ("", "mp3"),
        ConvertAction::ConvertWebp => ("", "webp"),
        ConvertAction::ConvertJpg => ("", "jpg"),
        ConvertAction::CompressZip => unreachable!(),
    };
    let output_path = build_output_path(&input_path, suffix, ext);
    let args = build_ffmpeg_convert_args(action, &input_path, &output_path)?;

    emit_progress(
        app,
        &ConvertProgressEvent {
            job_id: job_id.clone(),
            action,
            label: action.label().to_string(),
            percent: 5.0,
            done: false,
            error: None,
            output_item: None,
        },
    );

    let duration_us = if matches!(
        action,
        ConvertAction::CompressVideo | ConvertAction::ExtractMp3
    ) {
        probe_duration_us(&ffmpeg_bin, &input_path).await
    } else {
        None
    };

    let mut cmd = Command::new(&ffmpeg_bin);
    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let mut child = cmd
        .args(&args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|err| format!("failed to launch FFmpeg: {err}"))?;

    if let Some(stdout) = child.stdout.take() {
        let mut lines = BufReader::new(stdout).lines();
        let mut last_pct = 5.0f32;
        while let Ok(Some(line)) = lines.next_line().await {
            if let Some(raw_us) = line.strip_prefix("out_time_us=")
                && let Ok(curr_us) = raw_us.trim().parse::<u64>()
                && let Some(total_us) = duration_us
                && total_us > 0
            {
                let pct = ((curr_us as f64 / total_us as f64) * 100.0).clamp(5.0, 99.0) as f32;
                if pct - last_pct >= 2.0 {
                    last_pct = pct;
                    emit_progress(
                        app,
                        &ConvertProgressEvent {
                            job_id: job_id.clone(),
                            action,
                            label: action.label().to_string(),
                            percent: pct,
                            done: false,
                            error: None,
                            output_item: None,
                        },
                    );
                }
            }
        }
    }

    let output = child
        .wait_with_output()
        .await
        .map_err(|err| format!("failed while waiting for FFmpeg: {err}"))?;

    if !output.status.success() {
        let _ = std::fs::remove_file(&output_path);
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let message = if stderr.is_empty() {
            format!("FFmpeg exited with code {:?}", output.status.code())
        } else {
            stderr
        };
        emit_progress(
            app,
            &ConvertProgressEvent {
                job_id,
                action,
                label: "Conversion failed".to_string(),
                percent: 0.0,
                done: true,
                error: Some(message.clone()),
                output_item: None,
            },
        );
        return Err(message);
    }

    let updated = store.add_paths(&[output_path.display().to_string()]);
    let out_item = updated
        .into_iter()
        .find(|it| it.path == output_path.display().to_string())
        .ok_or_else(|| "Converted file was written but could not be added to Shelf".to_string())?;

    info!(
        action = ?action,
        output = %out_item.path,
        size = out_item.size_bytes,
        "quick shelf conversion completed"
    );
    debug!(job_id = %job_id, "emitting shelf conversion completion event");

    emit_progress(
        app,
        &ConvertProgressEvent {
            job_id,
            action,
            label: format!("Ready: {}", out_item.name),
            percent: 100.0,
            done: true,
            error: None,
            output_item: Some(out_item.clone()),
        },
    );

    Ok(out_item)
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use std::fs;
    use std::path::Path;

    use super::{build_ffmpeg_convert_args, build_output_path, parse_ffmpeg_duration_us};
    use crate::shelf::types::ConvertAction;

    #[test]
    fn builds_non_colliding_output_paths_beside_source() {
        let dir = std::env::temp_dir().join(format!("kestrel-conv-test-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).expect("create temp dir");
        let src = dir.join("clip.mov");
        fs::write(&src, b"movie").expect("write source");

        let first = build_output_path(&src, "_compressed", "mp4");
        assert_eq!(first, dir.join("clip_compressed.mp4"));

        fs::write(&first, b"existing").expect("write collision");
        let second = build_output_path(&src, "_compressed", "mp4");
        assert_eq!(second, dir.join("clip_compressed_1.mp4"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn builds_expected_ffmpeg_arguments_for_media_actions() {
        let args = build_ffmpeg_convert_args(
            ConvertAction::CompressVideo,
            Path::new("/tmp/in.mov"),
            Path::new("/tmp/in_compressed.mp4"),
        )
        .expect("compress args");
        assert!(args.contains(&"libx264".to_string()));
        assert!(args.contains(&"28".to_string()));
        assert!(args.contains(&"+faststart".to_string()));

        let mp3 = build_ffmpeg_convert_args(
            ConvertAction::ExtractMp3,
            Path::new("/tmp/in.mp4"),
            Path::new("/tmp/in.mp3"),
        )
        .expect("mp3 args");
        assert!(mp3.contains(&"-vn".to_string()));
        assert!(mp3.contains(&"libmp3lame".to_string()));

        let webp = build_ffmpeg_convert_args(
            ConvertAction::ConvertWebp,
            Path::new("/tmp/photo.png"),
            Path::new("/tmp/photo.webp"),
        )
        .expect("webp args");
        assert!(webp.contains(&"libwebp".to_string()));
    }

    #[test]
    fn parses_ffmpeg_duration_string_to_microseconds() {
        let sample = "  Duration: 00:01:30.50, start: 0.000000, bitrate: 1500 kb/s";
        assert_eq!(parse_ffmpeg_duration_us(sample), Some(90_500_000));
        assert_eq!(parse_ffmpeg_duration_us("Duration: N/A"), None);
    }
}
