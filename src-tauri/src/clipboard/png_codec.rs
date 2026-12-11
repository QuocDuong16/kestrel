use miniz_oxide::deflate::compress_to_vec_zlib;
use miniz_oxide::inflate::decompress_to_vec_zlib;

const THUMB_MAX_WIDTH: u32 = 160;
const PNG_SIGNATURE: &[u8; 8] = b"\x89PNG\r\n\x1a\n";
const PNG_COMPRESSION_LEVEL: u8 = 6;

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

fn push_png_chunk(out: &mut Vec<u8>, chunk_type: &[u8; 4], data: &[u8]) {
    out.extend_from_slice(&(data.len() as u32).to_be_bytes());
    out.extend_from_slice(chunk_type);
    out.extend_from_slice(data);
    out.extend_from_slice(&crc32(chunk_type, data).to_be_bytes());
}

/// Encodes RGBA8 pixels into real zlib-compressed PNG bytes using PNG Sub filtering (filter type 1)
/// and `miniz_oxide` DEFLATE level 6. Reduces a typical 1080p desktop screenshot from ~8 MB raw
/// down to ~150–400 KB while preserving exact lossless pixel fidelity.
pub fn encode_rgba_to_png_bytes(width: u32, height: u32, rgba: &[u8]) -> Option<Vec<u8>> {
    let w_usize = usize::try_from(width).ok()?;
    let h_usize = usize::try_from(height).ok()?;
    let row_bytes = w_usize.checked_mul(4)?;
    let expected = row_bytes.checked_mul(h_usize)?;
    if width == 0 || height == 0 || rgba.len() != expected {
        return None;
    }

    // Apply PNG Sub filter (type 1) per scanline: each byte stores `(x - left_pixel_channel) mod 256`,
    // which dramatically improves DEFLATE compression ratios on desktop UI screenshots.
    let mut scanlines = Vec::with_capacity(h_usize.checked_mul(row_bytes + 1)?);
    for y in 0..h_usize {
        scanlines.push(1u8); // Filter type 1: Sub
        let row = &rgba[y * row_bytes..(y + 1) * row_bytes];
        for i in 0..row_bytes {
            let left = if i >= 4 { row[i - 4] } else { 0 };
            scanlines.push(row[i].wrapping_sub(left));
        }
    }

    let compressed = compress_to_vec_zlib(&scanlines, PNG_COMPRESSION_LEVEL);

    let mut png = Vec::with_capacity(compressed.len() + 64);
    png.extend_from_slice(PNG_SIGNATURE);
    let mut ihdr = [0u8; 13];
    ihdr[0..4].copy_from_slice(&width.to_be_bytes());
    ihdr[4..8].copy_from_slice(&height.to_be_bytes());
    ihdr[8] = 8; // bit depth
    ihdr[9] = 6; // RGBA
    push_png_chunk(&mut png, b"IHDR", &ihdr);
    push_png_chunk(&mut png, b"IDAT", &compressed);
    push_png_chunk(&mut png, b"IEND", &[]);
    Some(png)
}

/// Decodes an 8-bit RGBA PNG (supporting uncompressed stored blocks and real zlib-compressed
/// `IDAT` streams with filter types 0–4) back into `(width, height, rgba)` for `CF_DIB` restore.
pub fn decode_png_to_rgba(png: &[u8]) -> Option<(u32, u32, Vec<u8>)> {
    if !png.starts_with(PNG_SIGNATURE) {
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
    if width == 0 || height == 0 || zlib.is_empty() {
        return None;
    }

    let raw = decompress_to_vec_zlib(&zlib).ok()?;
    let w_usize = usize::try_from(width).ok()?;
    let h_usize = usize::try_from(height).ok()?;
    let row_bytes = w_usize.checked_mul(4)?;
    let stride = row_bytes.checked_add(1)?;
    if raw.len() != h_usize.checked_mul(stride)? {
        return None;
    }

    let mut rgba = vec![0u8; h_usize.checked_mul(row_bytes)?];
    for y in 0..h_usize {
        let filter = raw[y * stride];
        let src = &raw[y * stride + 1..y * stride + 1 + row_bytes];
        let dst_start = y * row_bytes;
        for i in 0..row_bytes {
            let a = if i >= 4 { rgba[dst_start + i - 4] } else { 0 };
            let b = if y > 0 {
                rgba[dst_start - row_bytes + i]
            } else {
                0
            };
            let c = if y > 0 && i >= 4 {
                rgba[dst_start - row_bytes + i - 4]
            } else {
                0
            };
            let recon = match filter {
                0 => src[i],
                1 => src[i].wrapping_add(a),
                2 => src[i].wrapping_add(b),
                3 => src[i].wrapping_add(((u16::from(a) + u16::from(b)) / 2) as u8),
                4 => src[i].wrapping_add(paeth_predictor(a, b, c)),
                _ => return None,
            };
            rgba[dst_start + i] = recon;
        }
    }

    Some((width, height, rgba))
}

fn paeth_predictor(a: u8, b: u8, c: u8) -> u8 {
    let a = i32::from(a);
    let b = i32::from(b);
    let c = i32::from(c);
    let p = a + b - c;
    let pa = (p - a).abs();
    let pb = (p - b).abs();
    let pc = (p - c).abs();
    if pa <= pb && pa <= pc {
        a as u8
    } else if pb <= pc {
        b as u8
    } else {
        c as u8
    }
}

pub fn downscale_rgba_for_thumbnail(width: u32, height: u32, rgba: &[u8]) -> (u32, u32, Vec<u8>) {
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

#[cfg(test)]
#[allow(clippy::expect_used)]
mod tests {
    use super::{decode_png_to_rgba, downscale_rgba_for_thumbnail, encode_rgba_to_png_bytes};

    #[test]
    fn compresses_1080p_desktop_screenshot_and_round_trips_losslessly() {
        let width = 1920u32;
        let height = 1080u32;
        let raw_len = (width as usize) * (height as usize) * 4;
        let mut rgba = vec![0u8; raw_len];

        // Simulate realistic desktop UI regions (solid sidebar, gradient header, cards).
        for y in 0..height as usize {
            for x in 0..width as usize {
                let idx = (y * width as usize + x) * 4;
                if x < 240 {
                    rgba[idx] = 24;
                    rgba[idx + 1] = 26;
                    rgba[idx + 2] = 40;
                    rgba[idx + 3] = 255;
                } else {
                    rgba[idx] = ((x / 16) % 256) as u8;
                    rgba[idx + 1] = ((y / 8) % 256) as u8;
                    rgba[idx + 2] = 220;
                    rgba[idx + 3] = 255;
                }
            }
        }

        let png = encode_rgba_to_png_bytes(width, height, &rgba).expect("encode png");
        // Raw 1080p RGBA is 8.29 MB; compressed desktop PNG must be well under 250 KB!
        assert!(
            png.len() < 250 * 1024,
            "expected compressed 1080p PNG < 250 KB, got {} bytes",
            png.len()
        );

        let (dec_w, dec_h, decoded) = decode_png_to_rgba(&png).expect("decode png");
        assert_eq!((dec_w, dec_h), (width, height));
        assert_eq!(decoded, rgba);

        let (tw, th, thumb) = downscale_rgba_for_thumbnail(width, height, &rgba);
        assert_eq!((tw, th), (160, 90));
        assert_eq!(thumb.len(), 160 * 90 * 4);
    }
}
