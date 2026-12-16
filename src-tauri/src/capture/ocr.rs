use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{LazyLock, RwLock};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};
#[cfg(target_os = "windows")]
use tracing::info;
use tracing::warn;
use uuid::Uuid;

use super::bmp::encode_bgra_to_bmp;

pub const OCR_STATUS_EVENT: &str = "capture:ocr-status";

#[cfg(target_os = "windows")]
const TESSERACT_WIN64_SETUP_URL: &str = "https://github.com/tesseract-ocr/tesseract/releases/download/5.5.0/tesseract-ocr-w64-setup-5.5.0.20241111.exe";
#[cfg(target_os = "windows")]
const TESSDATA_VIE_BEST_URL: &str =
    "https://raw.githubusercontent.com/tesseract-ocr/tessdata_best/main/vie.traineddata";
#[cfg(target_os = "windows")]
const TESSDATA_ENG_FAST_URL: &str =
    "https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/main/eng.traineddata";

const MIN_VALID_TRAINEDDATA_BYTES: u64 = 100_000;
const OCR_BORDER_PADDING_PX: u32 = 16;

static OCR_INSTALLING: AtomicBool = AtomicBool::new(false);
static LIVE_OCR_STATUS: LazyLock<RwLock<Option<OcrPackStatus>>> =
    LazyLock::new(|| RwLock::new(None));

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OcrPackStatus {
    pub state: String,
    pub vietnamese_ready: bool,
    pub active_engine: String,
    pub progress: Option<f64>,
    pub message: Option<String>,
    pub tesseract_path: Option<String>,
}

pub fn managed_tesseract_dir() -> PathBuf {
    dirs::data_local_dir()
        .or_else(dirs::home_dir)
        .unwrap_or_else(|| PathBuf::from("."))
        .join("kestrel")
        .join("bin")
        .join("tesseract")
}

pub fn managed_tessdata_dir() -> PathBuf {
    dirs::data_local_dir()
        .or_else(dirs::home_dir)
        .unwrap_or_else(|| PathBuf::from("."))
        .join("kestrel")
        .join("bin")
        .join("tessdata")
}

/// Locates an installed Tesseract 5 binary: prefers Kestrel's managed portable folder, then
/// standard Windows / Unix install locations, then `PATH`.
pub fn find_tesseract_binary() -> Option<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        let mut candidates = vec![
            managed_tesseract_dir().join("tesseract.exe"),
            PathBuf::from(r"C:\Program Files\Tesseract-OCR\tesseract.exe"),
            PathBuf::from(r"C:\Program Files (x86)\Tesseract-OCR\tesseract.exe"),
        ];
        if let Some(local) = dirs::data_local_dir() {
            candidates.push(
                local
                    .join("Programs")
                    .join("Tesseract-OCR")
                    .join("tesseract.exe"),
            );
        }
        for c in candidates {
            if c.is_file() {
                return Some(c);
            }
        }
        if let Ok(path_var) = std::env::var("PATH") {
            for dir in std::env::split_paths(&path_var) {
                let candidate = dir.join("tesseract.exe");
                if candidate.is_file() {
                    return Some(candidate);
                }
            }
        }
        None
    }

    #[cfg(not(target_os = "windows"))]
    {
        let managed = managed_tesseract_dir().join("tesseract");
        if managed.is_file() {
            return Some(managed);
        }
        if let Ok(path_var) = std::env::var("PATH") {
            for dir in std::env::split_paths(&path_var) {
                let candidate = dir.join("tesseract");
                if candidate.is_file() {
                    return Some(candidate);
                }
            }
        }
        None
    }
}

fn has_valid_traineddata(dir: &Path, lang: &str) -> bool {
    let p = dir.join(format!("{lang}.traineddata"));
    fs::metadata(&p)
        .map(|m| m.is_file() && m.len() >= MIN_VALID_TRAINEDDATA_BYTES)
        .unwrap_or(false)
}

pub fn is_vietnamese_pack_ready() -> bool {
    let tessdata = managed_tessdata_dir();
    find_tesseract_binary().is_some()
        && has_valid_traineddata(&tessdata, "vie")
        && has_valid_traineddata(&tessdata, "eng")
}

pub fn current_ocr_pack_status() -> OcrPackStatus {
    if OCR_INSTALLING.load(Ordering::Acquire) {
        if let Ok(guard) = LIVE_OCR_STATUS.read()
            && let Some(live) = guard.as_ref()
        {
            return live.clone();
        }
        return OcrPackStatus {
            state: "installing".to_string(),
            vietnamese_ready: false,
            active_engine: "windows-ocr".to_string(),
            progress: Some(5.0),
            message: Some("Preparing Vietnamese + English OCR pack...".to_string()),
            tesseract_path: find_tesseract_binary().map(|p| p.display().to_string()),
        };
    }

    let bin = find_tesseract_binary();
    let ready = is_vietnamese_pack_ready();
    OcrPackStatus {
        state: if ready {
            "ready".to_string()
        } else {
            "missing".to_string()
        },
        vietnamese_ready: ready,
        active_engine: if ready {
            "tesseract-vi".to_string()
        } else {
            "windows-ocr".to_string()
        },
        progress: ready.then_some(100.0),
        message: if ready {
            Some("Tesseract 5 LSTM (Tiếng Việt + English) ready".to_string())
        } else {
            Some("Using Windows OCR (English). Install Vietnamese pack (~36 MB) for accurate diacritics.".to_string())
        },
        tesseract_path: bin.map(|p| p.display().to_string()),
    }
}

/// Pure-Rust OCR image preprocessor (~3–8ms):
/// 1. Converts RGBA8 -> grayscale luminance & auto-inverts Dark Mode screenshots (`avg_luma < 128`)
///    so OCR always sees sharp dark ink on a pure white background.
/// 2. Applies 2%–98% histogram contrast normalization to boost faint/muted UI labels.
/// 3. Upscales small crops 2× via smooth bilinear interpolation into Tesseract's ~30px sweet spot.
/// 4. Adds a 16px pure-white border margin so edge glyphs are never clipped.
///
/// Returns `(out_width, out_height, top_down_bgra)`.
pub fn preprocess_rgba_for_ocr(
    width: u32,
    height: u32,
    rgba: &[u8],
) -> Result<(u32, u32, Vec<u8>), String> {
    let px_count = (width as usize)
        .checked_mul(height as usize)
        .ok_or_else(|| "OCR image dimensions overflow".to_string())?;
    let expected = px_count
        .checked_mul(4)
        .ok_or_else(|| "OCR buffer size overflow".to_string())?;
    if width == 0 || height == 0 || rgba.len() != expected {
        return Err("Invalid RGBA buffer for OCR preprocessing".to_string());
    }

    let mut luma = vec![0u8; px_count];
    let mut sum_luma: u64 = 0;
    for (idx, px) in rgba.as_chunks::<4>().0.iter().enumerate() {
        let y =
            ((u32::from(px[0]) * 77 + u32::from(px[1]) * 150 + u32::from(px[2]) * 29) >> 8) as u8;
        luma[idx] = y;
        sum_luma = sum_luma.saturating_add(u64::from(y));
    }

    // Dark-mode detection: invert so OCR receives black text on white background.
    let avg_luma = sum_luma as f64 / px_count as f64;
    if avg_luma < 128.0 {
        for v in &mut luma {
            *v = 255u8.saturating_sub(*v);
        }
    }

    // Gentle 0.5%–99.5% contrast stretch so even sparse thin text inside a wide box stays crisp.
    let mut hist = [0u32; 256];
    for &v in &luma {
        hist[usize::from(v)] = hist[usize::from(v)].saturating_add(1);
    }
    let low_cut = (((px_count as f64) * 0.005) as u32).max(1);
    let high_cut = (((px_count as f64) * 0.995) as u32).max(low_cut);
    let mut acc = 0u32;
    let mut lo = 0u8;
    let mut hi = 255u8;
    let mut found_lo = false;
    for (val, &count) in hist.iter().enumerate() {
        acc = acc.saturating_add(count);
        if !found_lo && acc >= low_cut {
            lo = val as u8;
            found_lo = true;
        }
        if acc >= high_cut {
            hi = val as u8;
            break;
        }
    }
    if hi > lo.saturating_add(12) {
        let span = f32::from(hi - lo);
        for v in &mut luma {
            let norm = ((f32::from(v.saturating_sub(lo)) / span) * 255.0).clamp(0.0, 255.0);
            *v = norm.round() as u8;
        }
    }

    // Adaptive 2× bilinear upscale for typical UI/paragraph text crops.
    let scale: u32 = if width < 1200 && height < 700 { 2 } else { 1 };
    let scaled_w = (width * scale).min(2400);
    let scaled_h = (height * scale).min(2400);

    let out_w = scaled_w + OCR_BORDER_PADDING_PX * 2;
    let out_h = scaled_h + OCR_BORDER_PADDING_PX * 2;
    let mut bgra = vec![255u8; (out_w as usize) * (out_h as usize) * 4];

    let src_w = width as usize;
    let src_h = height as usize;
    let max_sx = src_w.saturating_sub(1);
    let max_sy = src_h.saturating_sub(1);

    for dy in 0..scaled_h {
        let fy = if scaled_h > 1 {
            (dy as f32) * (max_sy as f32) / ((scaled_h - 1) as f32)
        } else {
            0.0
        };
        let y0 = (fy.floor() as usize).min(max_sy);
        let y1 = (y0 + 1).min(max_sy);
        let ty = fy - (y0 as f32);

        let dst_row = ((dy + OCR_BORDER_PADDING_PX) as usize) * (out_w as usize);

        for dx in 0..scaled_w {
            let fx = if scaled_w > 1 {
                (dx as f32) * (max_sx as f32) / ((scaled_w - 1) as f32)
            } else {
                0.0
            };
            let x0 = (fx.floor() as usize).min(max_sx);
            let x1 = (x0 + 1).min(max_sx);
            let tx = fx - (x0 as f32);

            let p00 = f32::from(luma[y0 * src_w + x0]);
            let p10 = f32::from(luma[y0 * src_w + x1]);
            let p01 = f32::from(luma[y1 * src_w + x0]);
            let p11 = f32::from(luma[y1 * src_w + x1]);

            let top = p00 + (p10 - p00) * tx;
            let bot = p01 + (p11 - p01) * tx;
            let val = (top + (bot - top) * ty).round().clamp(0.0, 255.0) as u8;

            let out_idx = (dst_row + (dx + OCR_BORDER_PADDING_PX) as usize) * 4;
            bgra[out_idx] = val;
            bgra[out_idx + 1] = val;
            bgra[out_idx + 2] = val;
            bgra[out_idx + 3] = 255;
        }
    }

    Ok((out_w, out_h, bgra))
}

/// Runs Tesseract 5 LSTM (`-l vie+eng --oem 1 --psm 6`) on the preprocessed crop.
pub fn run_tesseract_ocr(width: u32, height: u32, rgba: &[u8]) -> Result<String, String> {
    let tesseract_bin =
        find_tesseract_binary().ok_or_else(|| "Tesseract binary not found".to_string())?;
    let tessdata_dir = managed_tessdata_dir();
    if !has_valid_traineddata(&tessdata_dir, "vie") || !has_valid_traineddata(&tessdata_dir, "eng")
    {
        return Err("Vietnamese/English traineddata files are missing".to_string());
    }

    let (out_w, out_h, bgra) = preprocess_rgba_for_ocr(width, height, rgba)?;
    let bmp_bytes = encode_bgra_to_bmp(out_w, out_h, &bgra)?;

    let tmp_bmp = std::env::temp_dir().join(format!("kestrel-ocr-{}.bmp", Uuid::new_v4().simple()));
    fs::write(&tmp_bmp, &bmp_bytes)
        .map_err(|err| format!("Failed writing temp OCR image: {err}"))?;

    let mut cmd = Command::new(&tesseract_bin);
    cmd.arg(&tmp_bmp)
        .arg("stdout")
        .arg("--tessdata-dir")
        .arg(&tessdata_dir)
        .arg("-l")
        .arg("vie+eng")
        .arg("--oem")
        .arg("1")
        .arg("--psm")
        .arg("6");

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let output_res = cmd.output();
    let _ = fs::remove_file(&tmp_bmp);

    let output =
        output_res.map_err(|err| format!("Failed launching Tesseract OCR engine: {err}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        return Err(format!(
            "Tesseract OCR exited with error: {}",
            stderr.trim()
        ));
    }

    let text = String::from_utf8_lossy(&output.stdout);
    let cleaned_lines: Vec<&str> = text
        .lines()
        .map(str::trim_end)
        .filter(|line| !line.trim().is_empty())
        .collect();
    Ok(cleaned_lines.join("\n"))
}

fn emit_ocr_status(app: &AppHandle, status: &OcrPackStatus) {
    if let Ok(mut guard) = LIVE_OCR_STATUS.write() {
        *guard = Some(status.clone());
    }
    let _ = app.emit(OCR_STATUS_EVENT, status);
}

#[cfg(target_os = "windows")]
async fn download_file_with_progress(
    client: &reqwest::Client,
    url: &str,
    dest: &Path,
    app: &AppHandle,
    label: &str,
    start_pct: f64,
    end_pct: f64,
) -> Result<(), String> {
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent)
            .map_err(|err| format!("Failed creating OCR directory: {err}"))?;
    }

    let mut resp = client
        .get(url)
        .send()
        .await
        .map_err(|err| format!("Failed downloading {label}: {err}"))?;
    if !resp.status().is_success() {
        return Err(format!(
            "Failed downloading {label} (HTTP {})",
            resp.status()
        ));
    }
    let total = resp.content_length().unwrap_or(0);
    let tmp_path = dest.with_extension("kestrel.tmp");
    let mut file = fs::File::create(&tmp_path)
        .map_err(|err| format!("Failed creating temp file for {label}: {err}"))?;

    let mut received: u64 = 0;
    let mut last_emitted_pct = -1.0f64;
    use std::io::Write;
    while let Some(chunk) = resp
        .chunk()
        .await
        .map_err(|err| format!("Download interrupted for {label}: {err}"))?
    {
        file.write_all(&chunk)
            .map_err(|err| format!("Failed writing {label}: {err}"))?;
        received = received.saturating_add(chunk.len() as u64);
        if total > 0 {
            let ratio = (received as f64 / total as f64).clamp(0.0, 1.0);
            let pct = start_pct + ratio * (end_pct - start_pct);
            if (pct - last_emitted_pct).abs() >= 2.0 {
                last_emitted_pct = pct;
                emit_ocr_status(
                    app,
                    &OcrPackStatus {
                        state: "installing".to_string(),
                        vietnamese_ready: false,
                        active_engine: "windows-ocr".to_string(),
                        progress: Some(pct),
                        message: Some(format!("{label} ({:.0}%)", pct)),
                        tesseract_path: None,
                    },
                );
            }
        }
    }
    drop(file);

    if dest.exists() {
        let _ = fs::remove_file(dest);
    }
    fs::rename(&tmp_path, dest)
        .map_err(|err| format!("Failed committing {label} to disk: {err}"))?;
    Ok(())
}

#[cfg(target_os = "windows")]
fn run_elevated_tesseract_silent_setup(installer: &Path) -> Result<(), String> {
    use std::mem::size_of;
    use windows::Win32::Foundation::{CloseHandle, WAIT_OBJECT_0, WAIT_TIMEOUT};
    use windows::Win32::System::Threading::{TerminateProcess, WaitForSingleObject};
    use windows::Win32::UI::Shell::{SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW, ShellExecuteExW};
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
    use windows::core::{HSTRING, PCWSTR, w};

    const SETUP_TIMEOUT_MS: u32 = 120_000;
    let file_wide = HSTRING::from(installer.as_os_str());
    // Pass ONLY `/S` (standard NSIS silent install -> `C:\Program Files\Tesseract-OCR`).
    // Combining `/D=` with UB-Mannheim's MULTIUSER NSIS installer is known to hang/abort silently.
    let params_wide = HSTRING::from("/S");

    // SAFETY: Standard Win32 ShellExecuteExW elevation + bounded process wait; handle closed cleanly.
    unsafe {
        let mut sei = SHELLEXECUTEINFOW {
            cbSize: size_of::<SHELLEXECUTEINFOW>() as u32,
            fMask: SEE_MASK_NOCLOSEPROCESS,
            lpVerb: w!("runas"),
            lpFile: PCWSTR(file_wide.as_ptr()),
            lpParameters: PCWSTR(params_wide.as_ptr()),
            nShow: SW_SHOWNORMAL.0,
            ..Default::default()
        };
        ShellExecuteExW(&mut sei).map_err(|err| {
            format!("Tesseract installer was cancelled or blocked by UAC ({err})")
        })?;
        if !sei.hProcess.is_invalid() {
            let wait_res = WaitForSingleObject(sei.hProcess, SETUP_TIMEOUT_MS);
            if wait_res == WAIT_TIMEOUT {
                let _ = TerminateProcess(sei.hProcess, 1);
                let _ = CloseHandle(sei.hProcess);
                return Err(
                    "Tesseract installer timed out after 2 minutes. Please retry or install UB-Mannheim Tesseract manually."
                        .to_string(),
                );
            }
            let _ = CloseHandle(sei.hProcess);
            if wait_res != WAIT_OBJECT_0 {
                return Err("Failed waiting for Tesseract installer to finish.".to_string());
            }
        }
    }

    if find_tesseract_binary().is_none() {
        return Err(
            "Tesseract installer finished, but tesseract.exe was not found on this PC.".to_string(),
        );
    }
    Ok(())
}

/// Downloads and configures Tesseract 5 LSTM + official Vietnamese (`tessdata_best/vie.traineddata`)
/// and English (`tessdata_fast/eng.traineddata`) models on demand (~0 MB added to Kestrel installer).
pub async fn install_vietnamese_ocr_pack(app: AppHandle) -> Result<OcrPackStatus, String> {
    if is_vietnamese_pack_ready() {
        let ready = current_ocr_pack_status();
        emit_ocr_status(&app, &ready);
        return Ok(ready);
    }

    if OCR_INSTALLING.swap(true, Ordering::AcqRel) {
        return Ok(current_ocr_pack_status());
    }

    let result = install_vietnamese_ocr_pack_inner(&app).await;
    OCR_INSTALLING.store(false, Ordering::Release);

    match result {
        Ok(status) => {
            emit_ocr_status(&app, &status);
            Ok(status)
        }
        Err(err) => {
            warn!(error = %err, "Vietnamese OCR pack installation failed");
            let failed = OcrPackStatus {
                state: "error".to_string(),
                vietnamese_ready: false,
                active_engine: "windows-ocr".to_string(),
                progress: None,
                message: Some(err.clone()),
                tesseract_path: find_tesseract_binary().map(|p| p.display().to_string()),
            };
            emit_ocr_status(&app, &failed);
            Err(err)
        }
    }
}

#[cfg(target_os = "windows")]
async fn install_vietnamese_ocr_pack_inner(app: &AppHandle) -> Result<OcrPackStatus, String> {
    let client = reqwest::Client::builder()
        .user_agent("Kestrel-OCR-Installer/1.0")
        .connect_timeout(Duration::from_secs(20))
        .read_timeout(Duration::from_secs(30))
        .build()
        .map_err(|err| format!("Failed initializing HTTP client: {err}"))?;

    emit_ocr_status(
        app,
        &OcrPackStatus {
            state: "installing".to_string(),
            vietnamese_ready: false,
            active_engine: "windows-ocr".to_string(),
            progress: Some(2.0),
            message: Some("Preparing Vietnamese OCR pack...".to_string()),
            tesseract_path: None,
        },
    );

    if find_tesseract_binary().is_none() {
        let tmp_setup = std::env::temp_dir().join(format!(
            "kestrel-tesseract-5.5.0-{}.exe",
            Uuid::new_v4().simple()
        ));
        download_file_with_progress(
            &client,
            TESSERACT_WIN64_SETUP_URL,
            &tmp_setup,
            app,
            "Downloading Tesseract 5.5 engine",
            2.0,
            55.0,
        )
        .await?;

        emit_ocr_status(
            app,
            &OcrPackStatus {
                state: "installing".to_string(),
                vietnamese_ready: false,
                active_engine: "windows-ocr".to_string(),
                progress: Some(58.0),
                message: Some(
                    "Installing Tesseract 5.5 (approve Windows UAC prompt)...".to_string(),
                ),
                tesseract_path: None,
            },
        );

        let setup_clone = tmp_setup.clone();
        let install_res =
            tokio::task::spawn_blocking(move || run_elevated_tesseract_silent_setup(&setup_clone))
                .await
                .map_err(|err| format!("Tesseract setup thread panicked: {err}"))?;
        let _ = fs::remove_file(&tmp_setup);
        install_res?;
    }

    let tessdata = managed_tessdata_dir();
    fs::create_dir_all(&tessdata)
        .map_err(|err| format!("Failed creating tessdata folder: {err}"))?;

    if !has_valid_traineddata(&tessdata, "vie") {
        download_file_with_progress(
            &client,
            TESSDATA_VIE_BEST_URL,
            &tessdata.join("vie.traineddata"),
            app,
            "Downloading Vietnamese LSTM model (best accuracy)",
            62.0,
            88.0,
        )
        .await?;
    }

    if !has_valid_traineddata(&tessdata, "eng") {
        download_file_with_progress(
            &client,
            TESSDATA_ENG_FAST_URL,
            &tessdata.join("eng.traineddata"),
            app,
            "Downloading English LSTM model",
            88.0,
            99.0,
        )
        .await?;
    }

    info!("Vietnamese + English Tesseract 5 OCR pack installed successfully");
    Ok(current_ocr_pack_status())
}

#[cfg(not(target_os = "windows"))]
async fn install_vietnamese_ocr_pack_inner(app: &AppHandle) -> Result<OcrPackStatus, String> {
    emit_ocr_status(
        app,
        &OcrPackStatus {
            state: "installing".to_string(),
            vietnamese_ready: false,
            active_engine: "windows-ocr".to_string(),
            progress: Some(50.0),
            message: Some("Simulating Vietnamese OCR pack install on Linux...".to_string()),
            tesseract_path: None,
        },
    );
    tokio::time::sleep(Duration::from_millis(250)).await;
    Ok(OcrPackStatus {
        state: "ready".to_string(),
        vietnamese_ready: true,
        active_engine: "tesseract-vi".to_string(),
        progress: Some(100.0),
        message: Some("Vietnamese + English OCR pack ready (Linux mock)".to_string()),
        tesseract_path: Some("/usr/bin/tesseract".to_string()),
    })
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use super::{OCR_BORDER_PADDING_PX, preprocess_rgba_for_ocr};

    #[test]
    fn dark_mode_crop_auto_inverts_upscales_2x_and_adds_white_padding() {
        // 40×20 dark-mode screenshot (#131422 background with bright white center pixel).
        let w = 40u32;
        let h = 20u32;
        let mut rgba = vec![0u8; (w * h * 4) as usize];
        for px in rgba.as_chunks_mut::<4>().0.iter_mut() {
            *px = [19, 20, 34, 255];
        }
        // Bright white 4×4 "glyph" block centered around (20, 10)
        for gy in 8..12 {
            for gx in 18..22 {
                let idx = ((gy * w + gx) * 4) as usize;
                rgba[idx..idx + 4].copy_from_slice(&[245, 245, 255, 255]);
            }
        }

        let (out_w, out_h, bgra) = preprocess_rgba_for_ocr(w, h, &rgba).expect("preprocess ok");
        assert_eq!(out_w, w * 2 + OCR_BORDER_PADDING_PX * 2);
        assert_eq!(out_h, h * 2 + OCR_BORDER_PADDING_PX * 2);

        // Outer padding corner (0, 0) must be pure white (255, 255, 255, 255).
        assert_eq!(&bgra[0..4], &[255, 255, 255, 255]);

        // Dark background inside crop was auto-inverted to bright/white (> 200).
        let bg_idx =
            (((OCR_BORDER_PADDING_PX + 2) * out_w + (OCR_BORDER_PADDING_PX + 2)) * 4) as usize;
        assert!(
            bgra[bg_idx] > 200,
            "expected inverted light bg, got {}",
            bgra[bg_idx]
        );

        // Bright text block at center was inverted to dark ink (< 60).
        let fg_idx =
            (((OCR_BORDER_PADDING_PX + 20) * out_w + (OCR_BORDER_PADDING_PX + 40)) * 4) as usize;
        assert!(
            bgra[fg_idx] < 60,
            "expected inverted dark text, got {}",
            bgra[fg_idx]
        );
    }

    #[test]
    fn light_mode_crop_preserves_dark_text_on_white_background() {
        let w = 20u32;
        let h = 10u32;
        let mut rgba = vec![250u8; (w * h * 4) as usize];
        for gy in 3..7 {
            for gx in 8..12 {
                let idx = ((gy * w + gx) * 4) as usize;
                rgba[idx..idx + 4].copy_from_slice(&[10, 10, 10, 255]);
            }
        }

        let (out_w, _out_h, bgra) = preprocess_rgba_for_ocr(w, h, &rgba).expect("preprocess ok");
        let bg_idx =
            (((OCR_BORDER_PADDING_PX + 2) * out_w + (OCR_BORDER_PADDING_PX + 2)) * 4) as usize;
        assert!(bgra[bg_idx] > 200);
        let fg_idx =
            (((OCR_BORDER_PADDING_PX + 10) * out_w + (OCR_BORDER_PADDING_PX + 20)) * 4) as usize;
        assert!(bgra[fg_idx] < 60);
    }
}
