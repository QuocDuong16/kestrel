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

/// Marker written only when Kestrel itself installed Tesseract 5 via its on-demand installer.
/// Used by both Settings removal and the NSIS uninstaller so pre-existing user installs are untouched.
#[cfg(target_os = "windows")]
pub fn managed_tesseract_marker_path() -> PathBuf {
    dirs::data_local_dir()
        .or_else(dirs::home_dir)
        .unwrap_or_else(|| PathBuf::from("."))
        .join("kestrel")
        .join("bin")
        .join("tesseract_managed.marker")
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
    find_tesseract_binary().is_some() && has_valid_traineddata(&tessdata, "vie")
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

fn sample_border_background_rgb(width: u32, height: u32, rgba: &[u8]) -> ([f32; 3], f32) {
    let w = width as usize;
    let h = height as usize;
    let step_x = (w / 64).max(1);
    let step_y = (h / 64).max(1);

    let mut rs = Vec::new();
    let mut gs = Vec::new();
    let mut bs = Vec::new();

    let mut push_px = |x: usize, y: usize| {
        let idx = (y * w + x) * 4;
        rs.push(rgba[idx]);
        gs.push(rgba[idx + 1]);
        bs.push(rgba[idx + 2]);
    };

    for x in (0..w).step_by(step_x) {
        push_px(x, 0);
        if h > 1 {
            push_px(x, h - 1);
        }
    }
    if h > 2 {
        for y in (1..(h - 1)).step_by(step_y) {
            push_px(0, y);
            if w > 1 {
                push_px(w - 1, y);
            }
        }
    }

    if rs.is_empty() {
        return ([255.0, 255.0, 255.0], 255.0);
    }

    let mut r_sorted = rs.clone();
    let mut g_sorted = gs.clone();
    let mut b_sorted = bs.clone();
    r_sorted.sort_unstable();
    g_sorted.sort_unstable();
    b_sorted.sort_unstable();
    let mid = r_sorted.len() / 2;
    let bg = [
        f32::from(r_sorted[mid]),
        f32::from(g_sorted[mid]),
        f32::from(b_sorted[mid]),
    ];

    let mut dists: Vec<f32> = rs
        .iter()
        .zip(gs.iter())
        .zip(bs.iter())
        .map(|((&r, &g), &b)| {
            let dr = f32::from(r) - bg[0];
            let dg = f32::from(g) - bg[1];
            let db = f32::from(b) - bg[2];
            (dr * dr + dg * dg + db * db).sqrt()
        })
        .collect();
    dists.sort_by(|a, b| a.total_cmp(b));
    let p85_idx = ((dists.len() as f32) * 0.85)
        .floor()
        .min((dists.len().saturating_sub(1)) as f32) as usize;
    (bg, dists[p85_idx])
}

/// Pure-Rust OCR image preprocessor (~4–12ms):
/// 1. For uniform-background UI crops (light mode, dark mode, or colored banners), computes
///    Euclidean RGB color distance from the border median background so saturated colored text
///    (e.g. blue headers `#3B82F6` or muted gray labels `#8A909E`) becomes crisp dark ink on pure
///    white without losing thin Vietnamese diacritics (`ằ`, `ấ`, `ả`, `ệ`).
/// 2. Falls back to Rec.601 luminance + auto dark-mode inversion for complex/photo backgrounds.
/// 3. Adaptively upscales small crops 3× (medium 2×) into Tesseract's ~35px sweet spot.
/// 4. Applies a gentle 3×3 unsharp mask after upscaling and adds a 16px pure-white border.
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

    let (bg_rgb, border_p85) = sample_border_background_rgb(width, height, rgba);
    let mut luma = vec![255u8; px_count];

    if border_p85 < 32.0 {
        // Uniform background path: RGB Euclidean distance preserves colored & muted diacritics.
        let mut dists = vec![0.0f32; px_count];
        let mut hist = [0u32; 512];
        for (idx, px) in rgba.as_chunks::<4>().0.iter().enumerate() {
            let dr = f32::from(px[0]) - bg_rgb[0];
            let dg = f32::from(px[1]) - bg_rgb[1];
            let db = f32::from(px[2]) - bg_rgb[2];
            let raw = (dr * dr + dg * dg + db * db).sqrt();
            let clean = (raw - 8.0).max(0.0);
            dists[idx] = clean;
            let bin = (clean.round() as usize).min(511);
            hist[bin] = hist[bin].saturating_add(1);
        }

        let target = (((px_count as f64) * 0.995) as u32).max(1);
        let mut acc = 0u32;
        let mut p995 = 128.0f32;
        for (bin, &count) in hist.iter().enumerate() {
            acc = acc.saturating_add(count);
            if acc >= target {
                p995 = bin as f32;
                break;
            }
        }
        let scale_max = p995.max(48.0);
        for (idx, &d) in dists.iter().enumerate() {
            let norm = (d / scale_max).clamp(0.0, 1.0);
            let ink = norm.powf(0.80);
            luma[idx] = ((1.0 - ink) * 255.0).round().clamp(0.0, 255.0) as u8;
        }
    } else {
        // Complex / multi-tone background fallback: Rec.601 luminance + dark-mode inversion.
        let mut sum_luma: u64 = 0;
        for (idx, px) in rgba.as_chunks::<4>().0.iter().enumerate() {
            let y = ((u32::from(px[0]) * 77 + u32::from(px[1]) * 150 + u32::from(px[2]) * 29) >> 8)
                as u8;
            luma[idx] = y;
            sum_luma = sum_luma.saturating_add(u64::from(y));
        }

        let avg_luma = sum_luma as f64 / px_count as f64;
        if avg_luma < 128.0 {
            for v in &mut luma {
                *v = 255u8.saturating_sub(*v);
            }
        }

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
    }

    // Adaptive 3× / 2× bilinear upscale into Tesseract's optimal ~35px glyph height.
    let scale: u32 = if width < 900 && height < 350 {
        3
    } else if width < 1400 && height < 800 {
        2
    } else {
        1
    };
    let scaled_w = (width * scale).min(2400);
    let scaled_h = (height * scale).min(2400);

    let src_w = width as usize;
    let src_h = height as usize;
    let max_sx = src_w.saturating_sub(1);
    let max_sy = src_h.saturating_sub(1);
    let sw = scaled_w as usize;
    let sh = scaled_h as usize;
    let mut scaled_gray = vec![255u8; sw * sh];

    for dy in 0..sh {
        let fy = if sh > 1 {
            (dy as f32) * (max_sy as f32) / ((sh - 1) as f32)
        } else {
            0.0
        };
        let y0 = (fy.floor() as usize).min(max_sy);
        let y1 = (y0 + 1).min(max_sy);
        let ty = fy - (y0 as f32);

        let dst_row = dy * sw;

        for dx in 0..sw {
            let fx = if sw > 1 {
                (dx as f32) * (max_sx as f32) / ((sw - 1) as f32)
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
            scaled_gray[dst_row + dx] = (top + (bot - top) * ty).round().clamp(0.0, 255.0) as u8;
        }
    }

    // Mild 3×3 unsharp mask restores crisp edges on upscaled Vietnamese diacritics.
    let final_gray = if scale >= 2 && sw >= 3 && sh >= 3 {
        let mut sharp = scaled_gray.clone();
        for y in 1..(sh - 1) {
            let r_prev = (y - 1) * sw;
            let r_curr = y * sw;
            let r_next = (y + 1) * sw;
            for x in 1..(sw - 1) {
                let sum = u32::from(scaled_gray[r_prev + x - 1])
                    + u32::from(scaled_gray[r_prev + x])
                    + u32::from(scaled_gray[r_prev + x + 1])
                    + u32::from(scaled_gray[r_curr + x - 1])
                    + u32::from(scaled_gray[r_curr + x])
                    + u32::from(scaled_gray[r_curr + x + 1])
                    + u32::from(scaled_gray[r_next + x - 1])
                    + u32::from(scaled_gray[r_next + x])
                    + u32::from(scaled_gray[r_next + x + 1]);
                let blur = (sum as f32) / 9.0;
                let center = f32::from(scaled_gray[r_curr + x]);
                let boosted = center + 0.45 * (center - blur);
                sharp[r_curr + x] = boosted.round().clamp(0.0, 255.0) as u8;
            }
        }
        sharp
    } else {
        scaled_gray
    };

    let out_w = scaled_w + OCR_BORDER_PADDING_PX * 2;
    let out_h = scaled_h + OCR_BORDER_PADDING_PX * 2;
    let mut bgra = vec![255u8; (out_w as usize) * (out_h as usize) * 4];
    for dy in 0..sh {
        let dst_row = (dy + OCR_BORDER_PADDING_PX as usize) * (out_w as usize);
        let src_row = dy * sw;
        for dx in 0..sw {
            let val = final_gray[src_row + dx];
            let out_idx = (dst_row + dx + OCR_BORDER_PADDING_PX as usize) * 4;
            bgra[out_idx] = val;
            bgra[out_idx + 1] = val;
            bgra[out_idx + 2] = val;
            bgra[out_idx + 3] = 255;
        }
    }

    Ok((out_w, out_h, bgra))
}

/// Runs Tesseract 5 LSTM (`-l vie --oem 1 --psm 6 --dpi 300`) on the preprocessed crop.
/// Using `tessdata_best/vie.traineddata` alone handles both Vietnamese diacritics and embedded
/// English/Latin identifiers without English dictionary bias stripping uppercase accents (`BẰNG CẤP`).
pub fn run_tesseract_ocr(width: u32, height: u32, rgba: &[u8]) -> Result<String, String> {
    let tesseract_bin =
        find_tesseract_binary().ok_or_else(|| "Tesseract binary not found".to_string())?;
    let tessdata_dir = managed_tessdata_dir();
    if !has_valid_traineddata(&tessdata_dir, "vie") {
        return Err("Vietnamese traineddata model is missing".to_string());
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
        .arg("vie")
        .arg("--oem")
        .arg("1")
        .arg("--psm")
        .arg("6")
        .arg("--dpi")
        .arg("300")
        .arg("-c")
        .arg("preserve_interword_spaces=1");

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
    if let Ok(mut guard) = LIVE_OCR_STATUS.write() {
        *guard = None;
    }

    match result {
        Ok(()) => {
            #[cfg(target_os = "windows")]
            let final_status = current_ocr_pack_status();
            #[cfg(not(target_os = "windows"))]
            let final_status = OcrPackStatus {
                state: "ready".to_string(),
                vietnamese_ready: true,
                active_engine: "tesseract-vi".to_string(),
                progress: Some(100.0),
                message: Some("Vietnamese + English OCR pack ready (Linux mock)".to_string()),
                tesseract_path: Some("/usr/bin/tesseract".to_string()),
            };
            emit_ocr_status(&app, &final_status);
            Ok(final_status)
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
async fn install_vietnamese_ocr_pack_inner(app: &AppHandle) -> Result<(), String> {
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

        // Record that Kestrel itself installed Tesseract so Remove / Uninstall can clean it up.
        let marker = managed_tesseract_marker_path();
        if let Some(parent) = marker.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let _ = fs::write(&marker, "kestrel-managed-tesseract-5.5.0");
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
            99.0,
        )
        .await?;
    }

    info!("Vietnamese + English Tesseract 5 OCR pack installed successfully");
    Ok(())
}

#[cfg(target_os = "windows")]
fn find_tesseract_uninstaller() -> Option<PathBuf> {
    let mut dirs_to_check: Vec<PathBuf> = Vec::new();
    if let Some(bin) = find_tesseract_binary()
        && let Some(parent) = bin.parent()
    {
        dirs_to_check.push(parent.to_path_buf());
    }
    dirs_to_check.push(PathBuf::from(r"C:\Program Files\Tesseract-OCR"));
    dirs_to_check.push(PathBuf::from(r"C:\Program Files (x86)\Tesseract-OCR"));
    if let Some(local) = dirs::data_local_dir() {
        dirs_to_check.push(local.join("Programs").join("Tesseract-OCR"));
    }

    // UB-Mannheim's Tesseract 5.5 NSIS installer ships `tesseract-uninstall.exe` (older builds use `uninstall.exe`).
    for dir in dirs_to_check {
        for exe_name in ["tesseract-uninstall.exe", "uninstall.exe"] {
            let candidate = dir.join(exe_name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

#[cfg(target_os = "windows")]
fn run_elevated_silent_uninstaller(uninstaller: &Path) -> Result<(), String> {
    use std::mem::size_of;
    use windows::Win32::Foundation::{CloseHandle, WAIT_OBJECT_0, WAIT_TIMEOUT};
    use windows::Win32::System::Threading::{TerminateProcess, WaitForSingleObject};
    use windows::Win32::UI::Shell::{SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW, ShellExecuteExW};
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
    use windows::core::{HSTRING, PCWSTR, w};

    const UNINSTALL_TIMEOUT_MS: u32 = 60_000;
    let file_wide = HSTRING::from(uninstaller.as_os_str());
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
        ShellExecuteExW(&mut sei)
            .map_err(|err| format!("Tesseract uninstaller was cancelled or blocked ({err})"))?;
        if !sei.hProcess.is_invalid() {
            let wait_res = WaitForSingleObject(sei.hProcess, UNINSTALL_TIMEOUT_MS);
            if wait_res == WAIT_TIMEOUT {
                let _ = TerminateProcess(sei.hProcess, 1);
                let _ = CloseHandle(sei.hProcess);
                return Err("Tesseract uninstaller timed out after 60 seconds.".to_string());
            }
            let _ = CloseHandle(sei.hProcess);
            if wait_res != WAIT_OBJECT_0 {
                return Err("Failed waiting for Tesseract uninstaller to finish.".to_string());
            }
        }
    }

    // NSIS uninstallers copy themselves to %TEMP% and spawn an async cleanup child before exiting;
    // poll briefly so `tesseract.exe` and its Uninstall registry entry finish disappearing cleanly.
    for _ in 0..32 {
        if find_tesseract_binary().is_none() {
            break;
        }
        std::thread::sleep(Duration::from_millis(250));
    }
    Ok(())
}

/// Removes the on-demand Vietnamese OCR models (`%LOCALAPPDATA%\kestrel\bin\tessdata`) and
/// invokes Tesseract's NSIS silent uninstaller (`tesseract-uninstall.exe /S`) cleanly on Windows.
pub async fn remove_vietnamese_ocr_pack(app: AppHandle) -> Result<OcrPackStatus, String> {
    if OCR_INSTALLING.load(Ordering::Acquire) {
        return Err("Wait for OCR installation to finish before removing.".to_string());
    }

    let tessdata = managed_tessdata_dir();
    if tessdata.exists() {
        fs::remove_dir_all(&tessdata)
            .map_err(|err| format!("Failed removing OCR model data: {err}"))?;
    }

    let managed_dir = managed_tesseract_dir();
    if managed_dir.exists() {
        let _ = fs::remove_dir_all(&managed_dir);
    }

    #[cfg(target_os = "windows")]
    {
        let marker = managed_tesseract_marker_path();
        if let Some(uninst) = find_tesseract_uninstaller() {
            let uninst_clone = uninst.clone();
            if let Err(err) =
                tokio::task::spawn_blocking(move || run_elevated_silent_uninstaller(&uninst_clone))
                    .await
                    .map_err(|err| format!("Tesseract uninstaller thread panicked: {err}"))
                    .and_then(|res| res)
            {
                warn!(error = %err, "Tesseract silent uninstall skipped/failed; models still removed");
            }
        }
        if marker.is_file() {
            let _ = fs::remove_file(&marker);
        }
        info!("Removed Vietnamese OCR pack and invoked Tesseract silent uninstaller");
    }

    if let Ok(mut guard) = LIVE_OCR_STATUS.write() {
        *guard = None;
    }

    let status = current_ocr_pack_status();
    emit_ocr_status(&app, &status);
    Ok(status)
}

#[cfg(not(target_os = "windows"))]
async fn install_vietnamese_ocr_pack_inner(app: &AppHandle) -> Result<(), String> {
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
    Ok(())
}

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use super::{OCR_BORDER_PADDING_PX, preprocess_rgba_for_ocr};

    #[test]
    fn dark_mode_crop_auto_inverts_upscales_3x_and_adds_white_padding() {
        // 40×20 dark-mode screenshot (#131422 background with bright white center block).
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
        assert_eq!(out_w, w * 3 + OCR_BORDER_PADDING_PX * 2);
        assert_eq!(out_h, h * 3 + OCR_BORDER_PADDING_PX * 2);

        // Outer padding corner (0, 0) must be pure white (255, 255, 255, 255).
        assert_eq!(&bgra[0..4], &[255, 255, 255, 255]);

        // Dark background inside crop mapped to pure white (> 240).
        let bg_idx =
            (((OCR_BORDER_PADDING_PX + 2) * out_w + (OCR_BORDER_PADDING_PX + 2)) * 4) as usize;
        assert!(
            bgra[bg_idx] > 240,
            "expected inverted light bg, got {}",
            bgra[bg_idx]
        );

        // Bright text block at center mapped to crisp dark ink (< 40).
        let fg_idx =
            (((OCR_BORDER_PADDING_PX + 30) * out_w + (OCR_BORDER_PADDING_PX + 60)) * 4) as usize;
        assert!(
            bgra[fg_idx] < 40,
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
        assert!(bgra[bg_idx] > 240);
        let fg_idx =
            (((OCR_BORDER_PADDING_PX + 15) * out_w + (OCR_BORDER_PADDING_PX + 30)) * 4) as usize;
        assert!(bgra[fg_idx] < 40);
    }

    #[test]
    fn blue_vietnamese_header_and_gray_subtitle_preserve_strong_ink_contrast() {
        // Models "#F5F6FA" background with "#3B82F6" blue title, anti-aliased blue diacritic
        // (130, 175, 250), and "#8A909E" gray subtitle.
        let w = 60u32;
        let h = 30u32;
        let mut rgba = vec![0u8; (w * h * 4) as usize];
        for px in rgba.as_chunks_mut::<4>().0.iter_mut() {
            *px = [245, 246, 250, 255];
        }
        // Saturated blue heading stroke at (10..20, 6..12)
        for gy in 6..12 {
            for gx in 10..20 {
                let idx = ((gy * w + gx) * 4) as usize;
                rgba[idx..idx + 4].copy_from_slice(&[59, 130, 246, 255]);
            }
        }
        // Anti-aliased light-blue diacritic block at (30..36, 6..10)
        for gy in 6..10 {
            for gx in 30..36 {
                let idx = ((gy * w + gx) * 4) as usize;
                rgba[idx..idx + 4].copy_from_slice(&[130, 175, 250, 255]);
            }
        }
        // Muted gray subtitle stroke at (15..25, 18..24)
        for gy in 18..24 {
            for gx in 15..25 {
                let idx = ((gy * w + gx) * 4) as usize;
                rgba[idx..idx + 4].copy_from_slice(&[138, 144, 158, 255]);
            }
        }

        let (out_w, _out_h, bgra) = preprocess_rgba_for_ocr(w, h, &rgba).expect("preprocess ok");
        let px_val = |src_x: u32, src_y: u32| -> u8 {
            let ox = OCR_BORDER_PADDING_PX + src_x * 3;
            let oy = OCR_BORDER_PADDING_PX + src_y * 3;
            bgra[((oy * out_w + ox) * 4) as usize]
        };

        assert!(px_val(2, 2) >= 250, "background must remain pure white");
        assert!(
            px_val(15, 9) < 30,
            "blue header must map to crisp black ink, got {}",
            px_val(15, 9)
        );
        assert!(
            px_val(33, 8) < 120,
            "anti-aliased blue diacritic must stay dark enough for Otsu, got {}",
            px_val(33, 8)
        );
        assert!(
            px_val(20, 21) < 75,
            "muted gray subtitle must stay crisp dark ink, got {}",
            px_val(20, 21)
        );
    }
}
