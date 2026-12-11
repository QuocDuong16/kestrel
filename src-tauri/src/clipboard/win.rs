use std::ffi::OsStr;
use std::mem::size_of;
use std::os::windows::ffi::OsStrExt;
use std::path::Path;
use std::time::Duration;

use tauri::{AppHandle, Emitter};
use tracing::{debug, warn};
use windows::Win32::Foundation::{GlobalFree, HANDLE, HGLOBAL, POINT};
use windows::Win32::Graphics::Gdi::{BI_BITFIELDS, BI_RGB, BITMAPINFOHEADER};
use windows::Win32::System::DataExchange::{
    CloseClipboard, EmptyClipboard, GetClipboardData, GetClipboardSequenceNumber,
    IsClipboardFormatAvailable, OpenClipboard, RegisterClipboardFormatW, SetClipboardData,
};
use windows::Win32::System::Memory::{
    GMEM_MOVEABLE, GMEM_ZEROINIT, GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock,
};
use windows::Win32::System::Ole::{CF_DIB, CF_HDROP, CF_UNICODETEXT};
use windows::Win32::UI::Shell::DROPFILES;
use windows_core::{BOOL, w};

use super::store::{CLIPBOARD_UPDATED_EVENT, ClipboardStore, MAX_TEXT_BYTES};
use super::types::{CapturedClipboard, ClipboardEntry, ClipboardEntryKind};
use crate::uninstaller::safety::encode_base64;

const CLIPBOARD_POLL_INTERVAL: Duration = Duration::from_millis(500);
const MAX_IMAGE_DIM: u32 = 3840;
const THUMB_MAX_WIDTH: u32 = 160;

struct ClipboardGuard;

impl Drop for ClipboardGuard {
    fn drop(&mut self) {
        // SAFETY: Always paired with a successful `OpenClipboard` call.
        unsafe {
            let _ = CloseClipboard();
        }
    }
}

fn crc32(chunk_type: &[u8; 4], data: &[u8]) -> u32 {
    let mut crc = 0xFFFF_FFFFu32;
    for &byte in chunk_type.iter().chain(data.iter()) {
        crc ^= u32::from(byte);
        for _ in 0..8 {
            if (crc & 1) != 0 {
                crc = (crc >> 1) ^ 0xEDB8_8320;
            } else {
                crc >>= 1;
            }
        }
    }
    !crc
}

fn adler32(data: &[u8]) -> u32 {
    const MOD_ADLER: u32 = 65_521;
    let mut a = 1u32;
    let mut b = 0u32;
    for &byte in data {
        a = (a + u32::from(byte)) % MOD_ADLER;
        b = (b + a) % MOD_ADLER;
    }
    (b << 16) | a
}

fn push_png_chunk(out: &mut Vec<u8>, chunk_type: &[u8; 4], data: &[u8]) {
    out.extend_from_slice(&(data.len() as u32).to_be_bytes());
    out.extend_from_slice(chunk_type);
    out.extend_from_slice(data);
    out.extend_from_slice(&crc32(chunk_type, data).to_be_bytes());
}

/// Encodes RGBA8 pixels into valid PNG bytes (uncompressed stored DEFLATE blocks, zero external crates).
fn encode_rgba_to_png_bytes(width: u32, height: u32, rgba: &[u8]) -> Option<Vec<u8>> {
    let w_usize = usize::try_from(width).ok()?;
    let h_usize = usize::try_from(height).ok()?;
    let row_bytes = w_usize.checked_mul(4)?;
    let expected = row_bytes.checked_mul(h_usize)?;
    if width == 0 || height == 0 || rgba.len() != expected {
        return None;
    }

    let mut scanlines = Vec::with_capacity(h_usize.checked_mul(row_bytes + 1)?);
    for y in 0..h_usize {
        scanlines.push(0u8);
        let start = y * row_bytes;
        scanlines.extend_from_slice(&rgba[start..start + row_bytes]);
    }

    let mut zlib = Vec::with_capacity(scanlines.len() + 64);
    zlib.push(0x78);
    zlib.push(0x01);
    let mut offset = 0usize;
    while offset < scanlines.len() {
        let remaining = scanlines.len() - offset;
        let block_len = remaining.min(65_535);
        let is_final = offset + block_len >= scanlines.len();
        zlib.push(u8::from(is_final));
        let len_u16 = block_len as u16;
        zlib.extend_from_slice(&len_u16.to_le_bytes());
        zlib.extend_from_slice(&(!len_u16).to_le_bytes());
        zlib.extend_from_slice(&scanlines[offset..offset + block_len]);
        offset += block_len;
    }
    zlib.extend_from_slice(&adler32(&scanlines).to_be_bytes());

    let mut png = Vec::with_capacity(zlib.len() + 64);
    png.extend_from_slice(b"\x89PNG\r\n\x1a\n");
    let mut ihdr = [0u8; 13];
    ihdr[0..4].copy_from_slice(&width.to_be_bytes());
    ihdr[4..8].copy_from_slice(&height.to_be_bytes());
    ihdr[8] = 8; // bit depth
    ihdr[9] = 6; // RGBA
    push_png_chunk(&mut png, b"IHDR", &ihdr);
    push_png_chunk(&mut png, b"IDAT", &zlib);
    push_png_chunk(&mut png, b"IEND", &[]);
    Some(png)
}

fn downscale_rgba_for_thumbnail(width: u32, height: u32, rgba: &[u8]) -> (u32, u32, Vec<u8>) {
    if width <= THUMB_MAX_WIDTH {
        return (width, height, rgba.to_vec());
    }
    let thumb_w = THUMB_MAX_WIDTH;
    let thumb_h = ((u64::from(height) * u64::from(thumb_w)) / u64::from(width)).max(1) as u32;
    let mut out = vec![0u8; (thumb_w as usize) * (thumb_h as usize) * 4];
    for ty in 0..thumb_h {
        let sy = ((u64::from(ty) * u64::from(height)) / u64::from(thumb_h)) as usize;
        for tx in 0..thumb_w {
            let sx = ((u64::from(tx) * u64::from(width)) / u64::from(thumb_w)) as usize;
            let src_idx = (sy * (width as usize) + sx) * 4;
            let dst_idx = ((ty as usize) * (thumb_w as usize) + (tx as usize)) * 4;
            if src_idx + 4 <= rgba.len() && dst_idx + 4 <= out.len() {
                out[dst_idx..dst_idx + 4].copy_from_slice(&rgba[src_idx..src_idx + 4]);
            }
        }
    }
    (thumb_w, thumb_h, out)
}

/// Decodes our stored-block RGBA PNG back to `(width, height, rgba)` so `Ctrl+V` can place a native
/// `CF_DIB` bitmap onto the Windows clipboard alongside `CF_HDROP`.
fn decode_stored_png_to_rgba(png: &[u8]) -> Option<(u32, u32, Vec<u8>)> {
    if !png.starts_with(b"\x89PNG\r\n\x1a\n") {
        return None;
    }
    let mut pos = 8usize;
    let mut width = 0u32;
    let mut height = 0u32;
    let mut zlib = Vec::new();
    while pos + 12 <= png.len() {
        let len = u32::from_be_bytes([png[pos], png[pos + 1], png[pos + 2], png[pos + 3]]) as usize;
        let ctype = &png[pos + 4..pos + 8];
        let data_start = pos + 8;
        let data_end = data_start.checked_add(len)?;
        if data_end + 4 > png.len() {
            return None;
        }
        let data = &png[data_start..data_end];
        if ctype == b"IHDR" && data.len() == 13 && data[8] == 8 && data[9] == 6 {
            width = u32::from_be_bytes([data[0], data[1], data[2], data[3]]);
            height = u32::from_be_bytes([data[4], data[5], data[6], data[7]]);
        } else if ctype == b"IDAT" {
            zlib.extend_from_slice(data);
        } else if ctype == b"IEND" {
            break;
        }
        pos = data_end + 4;
    }
    if width == 0 || height == 0 || zlib.len() < 7 {
        return None;
    }
    let mut zpos = 2usize; // Skip zlib header
    let mut raw = Vec::new();
    while zpos + 5 <= zlib.len() {
        let bheader = zlib[zpos];
        let is_final = (bheader & 0x01) != 0;
        let btype = (bheader >> 1) & 0x03;
        if btype != 0 {
            return None;
        }
        let blen = u16::from_le_bytes([zlib[zpos + 1], zlib[zpos + 2]]) as usize;
        let start = zpos + 5;
        let end = start.checked_add(blen)?;
        if end > zlib.len() {
            return None;
        }
        raw.extend_from_slice(&zlib[start..end]);
        zpos = end;
        if is_final {
            break;
        }
    }
    let row_bytes = (width as usize).checked_mul(4)?;
    let stride = row_bytes + 1;
    if raw.len() != (height as usize).checked_mul(stride)? {
        return None;
    }
    let mut rgba = Vec::with_capacity((height as usize) * row_bytes);
    for y in 0..(height as usize) {
        let start = y * stride + 1;
        rgba.extend_from_slice(&raw[start..start + row_bytes]);
    }
    Some((width, height, rgba))
}

fn should_exclude_clipboard_content() -> bool {
    // SAFETY: Standard Win32 registered clipboard format queries while clipboard is open.
    unsafe {
        let exclude_fmt =
            RegisterClipboardFormatW(w!("ExcludeClipboardContentFromMonitorProcessing"));
        if exclude_fmt != 0 && IsClipboardFormatAvailable(exclude_fmt).is_ok() {
            return true;
        }

        let can_include_fmt = RegisterClipboardFormatW(w!("CanIncludeInClipboardHistory"));
        if can_include_fmt != 0
            && IsClipboardFormatAvailable(can_include_fmt).is_ok()
            && let Ok(handle) = GetClipboardData(can_include_fmt)
        {
            let hglobal = HGLOBAL(handle.0);
            let size = GlobalSize(hglobal);
            if size >= 4 {
                let ptr = GlobalLock(hglobal);
                if !ptr.is_null() {
                    let flag = *(ptr.cast::<u32>());
                    let _ = GlobalUnlock(hglobal);
                    if flag == 0 {
                        return true;
                    }
                }
            }
        }
    }
    false
}

fn read_clipboard_content() -> Option<CapturedClipboard> {
    // SAFETY: Paired with `ClipboardGuard` Drop -> `CloseClipboard`.
    if unsafe { OpenClipboard(None) }.is_err() {
        return None;
    }
    let _guard = ClipboardGuard;

    if should_exclude_clipboard_content() {
        debug!("skipping sensitive clipboard content flagged by privacy format");
        return None;
    }

    // 1. Prefer UTF-16 text when available.
    if unsafe { IsClipboardFormatAvailable(CF_UNICODETEXT.0 as u32) }.is_ok()
        && let Ok(handle) = unsafe { GetClipboardData(CF_UNICODETEXT.0 as u32) }
    {
        let hglobal = HGLOBAL(handle.0);
        let byte_size = unsafe { GlobalSize(hglobal) };
        if (2..=MAX_TEXT_BYTES * 2).contains(&byte_size) {
            let ptr = unsafe { GlobalLock(hglobal) };
            if !ptr.is_null() {
                let max_u16 = byte_size / 2;
                let slice = unsafe { std::slice::from_raw_parts(ptr.cast::<u16>(), max_u16) };
                let len = slice.iter().position(|&c| c == 0).unwrap_or(slice.len());
                let text = String::from_utf16_lossy(&slice[..len]);
                unsafe {
                    let _ = GlobalUnlock(hglobal);
                }
                if !text.trim().is_empty() && text.len() <= MAX_TEXT_BYTES {
                    return Some(CapturedClipboard::Text(text));
                }
            }
        }
    }

    // 2. Fallback to DIB bitmap screenshots (e.g., Win+Shift+S / Snipping Tool / PrintScreen).
    if unsafe { IsClipboardFormatAvailable(CF_DIB.0 as u32) }.is_ok()
        && let Ok(handle) = unsafe { GetClipboardData(CF_DIB.0 as u32) }
    {
        let hglobal = HGLOBAL(handle.0);
        let byte_size = unsafe { GlobalSize(hglobal) };
        if byte_size > size_of::<BITMAPINFOHEADER>() {
            let ptr = unsafe { GlobalLock(hglobal) };
            if !ptr.is_null() {
                let bytes = unsafe { std::slice::from_raw_parts(ptr.cast::<u8>(), byte_size) };
                let parsed = parse_dib_to_captured_image(bytes);
                unsafe {
                    let _ = GlobalUnlock(hglobal);
                }
                if parsed.is_some() {
                    return parsed;
                }
            }
        }
    }

    None
}

fn parse_dib_to_captured_image(bytes: &[u8]) -> Option<CapturedClipboard> {
    if bytes.len() < size_of::<BITMAPINFOHEADER>() {
        return None;
    }
    // SAFETY: Verified `bytes.len() >= size_of::<BITMAPINFOHEADER>()` and using unaligned read.
    let hdr = unsafe { std::ptr::read_unaligned(bytes.as_ptr().cast::<BITMAPINFOHEADER>()) };
    let header_size = usize::try_from(hdr.biSize).ok()?;
    if header_size < size_of::<BITMAPINFOHEADER>() || header_size > bytes.len() {
        return None;
    }
    let width = u32::try_from(hdr.biWidth).ok()?;
    let top_down = hdr.biHeight < 0;
    let height = hdr.biHeight.unsigned_abs();
    if width == 0 || height == 0 || width > MAX_IMAGE_DIM || height > MAX_IMAGE_DIM {
        return None;
    }

    let bpp = hdr.biBitCount;
    let compression = hdr.biCompression;
    if (bpp != 24 && bpp != 32) || (compression != BI_RGB.0 && compression != BI_BITFIELDS.0) {
        return None;
    }

    let palette_bytes = if hdr.biClrUsed > 0 {
        (hdr.biClrUsed as usize).checked_mul(4)?
    } else if compression == BI_BITFIELDS.0 && header_size == size_of::<BITMAPINFOHEADER>() {
        12
    } else {
        0
    };
    let pixel_offset = header_size.checked_add(palette_bytes)?;
    let pixels = bytes.get(pixel_offset..)?;

    let bytes_per_px = usize::from(bpp / 8);
    let raw_row = (width as usize).checked_mul(bytes_per_px)?;
    let row_stride = (raw_row + 3) & !3;
    if pixels.len() < row_stride.checked_mul(height as usize)? {
        return None;
    }

    let mut rgba = vec![
        0u8;
        (width as usize)
            .checked_mul(height as usize)?
            .checked_mul(4)?
    ];
    for y in 0..(height as usize) {
        let src_y = if top_down {
            y
        } else {
            (height as usize) - 1 - y
        };
        let src_row = &pixels[src_y * row_stride..src_y * row_stride + raw_row];
        let dst_row = &mut rgba[y * (width as usize) * 4..(y + 1) * (width as usize) * 4];
        for x in 0..(width as usize) {
            let s = x * bytes_per_px;
            let d = x * 4;
            dst_row[d] = src_row[s + 2]; // R
            dst_row[d + 1] = src_row[s + 1]; // G
            dst_row[d + 2] = src_row[s]; // B
            dst_row[d + 3] = 255; // Opaque screenshot alpha
        }
    }

    let png_bytes = encode_rgba_to_png_bytes(width, height, &rgba)?;
    let (tw, th, thumb_rgba) = downscale_rgba_for_thumbnail(width, height, &rgba);
    let thumb_png = encode_rgba_to_png_bytes(tw, th, &thumb_rgba)?;
    let thumbnail_data_url = format!("data:image/png;base64,{}", encode_base64(&thumb_png));

    Some(CapturedClipboard::Image {
        png_bytes,
        thumbnail_data_url,
        width,
        height,
    })
}

fn build_dib_hglobal(width: u32, height: u32, rgba: &[u8]) -> Result<HGLOBAL, String> {
    let hdr_size = size_of::<BITMAPINFOHEADER>();
    let pixel_bytes = (width as usize) * (height as usize) * 4;
    let total_bytes = hdr_size + pixel_bytes;

    // SAFETY: Allocates movable zero-initialized global memory for `CF_DIB`.
    let hglobal = unsafe { GlobalAlloc(GMEM_MOVEABLE | GMEM_ZEROINIT, total_bytes) }
        .map_err(|err| format!("GlobalAlloc failed for CF_DIB: {err}"))?;
    let ptr = unsafe { GlobalLock(hglobal) };
    if ptr.is_null() {
        unsafe {
            let _ = GlobalFree(Some(hglobal));
        }
        return Err("GlobalLock returned null for CF_DIB".to_string());
    }

    let hdr = BITMAPINFOHEADER {
        biSize: hdr_size as u32,
        biWidth: width as i32,
        biHeight: -(height as i32), // Top-down DIB
        biPlanes: 1,
        biBitCount: 32,
        biCompression: BI_RGB.0,
        biSizeImage: pixel_bytes as u32,
        ..Default::default()
    };

    // SAFETY: `ptr` holds `hdr_size + pixel_bytes` bytes.
    unsafe {
        std::ptr::copy_nonoverlapping(
            (&hdr as *const BITMAPINFOHEADER).cast::<u8>(),
            ptr.cast::<u8>(),
            hdr_size,
        );
        let dst = std::slice::from_raw_parts_mut(ptr.cast::<u8>().add(hdr_size), pixel_bytes);
        for (src_px, dst_px) in rgba
            .as_chunks::<4>()
            .0
            .iter()
            .zip(dst.as_chunks_mut::<4>().0.iter_mut())
        {
            dst_px[0] = src_px[2]; // B
            dst_px[1] = src_px[1]; // G
            dst_px[2] = src_px[0]; // R
            dst_px[3] = src_px[3]; // A
        }
        let _ = GlobalUnlock(hglobal);
    }

    Ok(hglobal)
}

fn build_single_file_hdrop(path: &Path) -> Result<HGLOBAL, String> {
    let mut wide: Vec<u16> = OsStr::new(path).encode_wide().collect();
    wide.push(0);
    wide.push(0);
    let hdr_size = size_of::<DROPFILES>();
    let total_bytes = hdr_size + wide.len() * 2;

    // SAFETY: Allocates movable global memory for `CF_HDROP`.
    let hglobal = unsafe { GlobalAlloc(GMEM_MOVEABLE | GMEM_ZEROINIT, total_bytes) }
        .map_err(|err| format!("GlobalAlloc failed for CF_HDROP: {err}"))?;
    let ptr = unsafe { GlobalLock(hglobal) };
    if ptr.is_null() {
        unsafe {
            let _ = GlobalFree(Some(hglobal));
        }
        return Err("GlobalLock returned null for CF_HDROP".to_string());
    }

    let header = DROPFILES {
        pFiles: hdr_size as u32,
        pt: POINT::default(),
        fNC: BOOL(0),
        fWide: BOOL(1),
    };
    // SAFETY: Buffer fits `DROPFILES` + UTF-16 path + double NUL.
    unsafe {
        std::ptr::copy_nonoverlapping(
            (&header as *const DROPFILES).cast::<u8>(),
            ptr.cast::<u8>(),
            hdr_size,
        );
        std::ptr::copy_nonoverlapping(
            wide.as_ptr().cast::<u8>(),
            ptr.cast::<u8>().add(hdr_size),
            wide.len() * 2,
        );
        let _ = GlobalUnlock(hglobal);
    }
    Ok(hglobal)
}

/// Spawns a lightweight 500ms sequence-number watcher (`GetClipboardSequenceNumber`) that only
/// opens the Windows clipboard when the OS sequence number actually changes.
pub fn spawn_clipboard_watcher(app: AppHandle, store: ClipboardStore) {
    tauri::async_runtime::spawn(async move {
        // SAFETY: `GetClipboardSequenceNumber` is thread-safe and read-only.
        let mut last_seq = unsafe { GetClipboardSequenceNumber() };
        let mut ticker = tokio::time::interval(CLIPBOARD_POLL_INTERVAL);
        ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);

        loop {
            ticker.tick().await;
            // SAFETY: Single atomic OS counter read — 0 allocations while idle.
            let seq = unsafe { GetClipboardSequenceNumber() };
            if seq == last_seq {
                continue;
            }
            last_seq = seq;

            let captured = tokio::task::spawn_blocking(read_clipboard_content)
                .await
                .ok()
                .flatten();

            let Some(content) = captured else {
                continue;
            };

            let updated = match content {
                CapturedClipboard::Text(text) => store.push_text(&text),
                CapturedClipboard::Image {
                    png_bytes,
                    thumbnail_data_url,
                    width,
                    height,
                } => store.push_image(&png_bytes, thumbnail_data_url, width, height),
            };

            if let Some(entries) = updated {
                let _ = app.emit(CLIPBOARD_UPDATED_EVENT, &entries);
            }
        }
    });
}

/// Writes a saved clipboard history entry back onto the Windows Clipboard (`CF_UNICODETEXT` for
/// text; both `CF_DIB` and `CF_HDROP` for images so `Ctrl+V` works across Zalo, Discord, Paint, and Gmail).
pub fn write_entry_to_clipboard(
    entry: &ClipboardEntry,
    store: &ClipboardStore,
) -> Result<(), String> {
    store.mark_self_write(entry.content_hash.clone());

    match entry.kind {
        ClipboardEntryKind::Text => {
            let text = entry
                .text
                .as_deref()
                .ok_or_else(|| "Clipboard entry has no text payload".to_string())?;
            crate::shelf::copy_text_to_clipboard(text)
        }
        ClipboardEntryKind::Image => {
            let path_str = entry
                .image_path
                .as_deref()
                .ok_or_else(|| "Clipboard image file is missing".to_string())?;
            let path = Path::new(path_str);
            if !path.is_file() {
                return Err("Clipboard image file no longer exists on disk".to_string());
            }

            let hdrop = build_single_file_hdrop(path)?;
            let dib_opt = std::fs::read(path)
                .ok()
                .and_then(|bytes| decode_stored_png_to_rgba(&bytes))
                .and_then(|(w, h, rgba)| build_dib_hglobal(w, h, &rgba).ok());

            // SAFETY: Opens clipboard, clears, sets both `CF_DIB` and `CF_HDROP`, then closes via guard.
            unsafe {
                if let Err(err) = OpenClipboard(None) {
                    let _ = GlobalFree(Some(hdrop));
                    if let Some(dib) = dib_opt {
                        let _ = GlobalFree(Some(dib));
                    }
                    return Err(format!("OpenClipboard failed: {err}"));
                }
                let _guard = ClipboardGuard;
                let _ = EmptyClipboard();

                if let Some(dib) = dib_opt
                    && let Err(err) = SetClipboardData(CF_DIB.0 as u32, Some(HANDLE(dib.0)))
                {
                    let _ = GlobalFree(Some(dib));
                    warn!(error = %err, "SetClipboardData(CF_DIB) failed; continuing with CF_HDROP");
                }

                if let Err(err) = SetClipboardData(CF_HDROP.0 as u32, Some(HANDLE(hdrop.0))) {
                    let _ = GlobalFree(Some(hdrop));
                    return Err(format!("SetClipboardData(CF_HDROP) failed: {err}"));
                }
            }

            Ok(())
        }
    }
}
