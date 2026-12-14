/// Encodes a top-down 32-bit BGRA framebuffer into an uncompressed Windows BMP (54-byte header
/// + top-down 32-bit BGRA pixel payload) in ~1–2ms without any external image crate.
pub fn encode_bgra_to_bmp(
    width: u32,
    height: u32,
    top_down_bgra: &[u8],
) -> Result<Vec<u8>, String> {
    let w = usize::try_from(width).map_err(|_| "invalid bitmap width".to_string())?;
    let h = usize::try_from(height).map_err(|_| "invalid bitmap height".to_string())?;
    if w == 0 || h == 0 {
        return Err("cannot encode empty bitmap".to_string());
    }
    let expected = w
        .checked_mul(h)
        .and_then(|n| n.checked_mul(4))
        .ok_or_else(|| "bitmap dimensions overflow".to_string())?;
    if top_down_bgra.len() < expected {
        return Err("bitmap pixel buffer shorter than width * height * 4".to_string());
    }

    const FILE_HEADER_LEN: usize = 14;
    const INFO_HEADER_LEN: usize = 40;
    const HEADER_TOTAL: usize = FILE_HEADER_LEN + INFO_HEADER_LEN;

    let file_size = u32::try_from(HEADER_TOTAL + expected)
        .map_err(|_| "bitmap file exceeds 4GB BMP limit".to_string())?;
    let pixel_bytes_u32 = u32::try_from(expected).unwrap_or(0);
    let height_neg = -(i32::try_from(height).map_err(|_| "bitmap height too large".to_string())?);

    let mut out = Vec::with_capacity(HEADER_TOTAL + expected);
    // BITMAPFILEHEADER (14 bytes)
    out.extend_from_slice(b"BM");
    out.extend_from_slice(&file_size.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out.extend_from_slice(&(HEADER_TOTAL as u32).to_le_bytes());

    // BITMAPINFOHEADER (40 bytes) — negative biHeight declares top-down scanline order.
    out.extend_from_slice(&(INFO_HEADER_LEN as u32).to_le_bytes());
    out.extend_from_slice(&(width as i32).to_le_bytes());
    out.extend_from_slice(&height_neg.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes()); // biPlanes
    out.extend_from_slice(&32u16.to_le_bytes()); // biBitCount
    out.extend_from_slice(&0u32.to_le_bytes()); // BI_RGB
    out.extend_from_slice(&pixel_bytes_u32.to_le_bytes());
    out.extend_from_slice(&0i32.to_le_bytes());
    out.extend_from_slice(&0i32.to_le_bytes());
    out.extend_from_slice(&0u32.to_le_bytes());
    out.extend_from_slice(&0u32.to_le_bytes());

    // Copy BGRA pixels and force alpha = 255 on every pixel.
    // Win32 `BitBlt` from the screen DC frequently leaves the 4th byte as `0x00`, which Chromium
    // treats as fully transparent if any layered pixel has non-zero alpha.
    for px in top_down_bgra[..expected].as_chunks::<4>().0 {
        out.push(px[0]);
        out.push(px[1]);
        out.push(px[2]);
        out.push(255);
    }
    Ok(out)
}

/// Converts top-down 32-bit RGBA bytes (from HTML5 Canvas `ImageData`) into a standard bottom-up
/// 32-bit `CF_DIB` block (`BITMAPINFOHEADER` + BGRA pixels) for maximum Windows Clipboard
/// compatibility across Zalo, Word, Paint, Discord, and Chrome.
#[cfg(any(target_os = "windows", test))]
pub fn rgba_to_cf_dib(width: u32, height: u32, top_down_rgba: &[u8]) -> Result<Vec<u8>, String> {
    let w = usize::try_from(width).map_err(|_| "invalid DIB width".to_string())?;
    let h = usize::try_from(height).map_err(|_| "invalid DIB height".to_string())?;
    if w == 0 || h == 0 {
        return Err("cannot build empty CF_DIB".to_string());
    }
    let row_bytes = w
        .checked_mul(4)
        .ok_or_else(|| "DIB row stride overflow".to_string())?;
    let pixel_bytes = row_bytes
        .checked_mul(h)
        .ok_or_else(|| "DIB buffer overflow".to_string())?;
    if top_down_rgba.len() < pixel_bytes {
        return Err("RGBA buffer shorter than width * height * 4".to_string());
    }

    const INFO_HEADER_LEN: usize = 40;
    let mut out = Vec::with_capacity(INFO_HEADER_LEN + pixel_bytes);

    out.extend_from_slice(&(INFO_HEADER_LEN as u32).to_le_bytes());
    out.extend_from_slice(&(width as i32).to_le_bytes());
    out.extend_from_slice(&(height as i32).to_le_bytes()); // Positive biHeight = bottom-up DIB
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&32u16.to_le_bytes());
    out.extend_from_slice(&0u32.to_le_bytes()); // BI_RGB
    out.extend_from_slice(&(u32::try_from(pixel_bytes).unwrap_or(0)).to_le_bytes());
    out.extend_from_slice(&0i32.to_le_bytes());
    out.extend_from_slice(&0i32.to_le_bytes());
    out.extend_from_slice(&0u32.to_le_bytes());
    out.extend_from_slice(&0u32.to_le_bytes());

    // Write rows bottom-to-top while swizzling RGBA -> BGRA (opaque alpha = 255 for clean pasting).
    for y in (0..h).rev() {
        let row = &top_down_rgba[y * row_bytes..(y + 1) * row_bytes];
        for px in row.as_chunks::<4>().0 {
            out.push(px[2]); // B
            out.push(px[1]); // G
            out.push(px[0]); // R
            out.push(255); // A
        }
    }

    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::{encode_bgra_to_bmp, rgba_to_cf_dib};

    #[test]
    fn encodes_valid_top_down_32bit_bmp() {
        // Alpha = 0 mimics Win32 GDI BitBlt output and must be normalized to opaque 255.
        let bgra = vec![
            10, 20, 30, 0, 40, 50, 60, 0, 70, 80, 90, 0, 100, 110, 120, 255,
        ];
        let bmp = encode_bgra_to_bmp(2, 2, &bgra).unwrap_or_else(|_| unreachable!());
        assert_eq!(&bmp[0..2], b"BM");
        assert_eq!(bmp.len(), 54 + 16);
        assert_eq!(i32::from_le_bytes([bmp[18], bmp[19], bmp[20], bmp[21]]), 2);
        assert_eq!(i32::from_le_bytes([bmp[22], bmp[23], bmp[24], bmp[25]]), -2);
        assert_eq!(&bmp[54..58], &[10, 20, 30, 255]);
    }

    #[test]
    fn converts_top_down_rgba_into_bottom_up_cf_dib_bgra() {
        // Row 0 (top): red pixel; Row 1 (bottom): blue pixel
        let rgba = vec![255, 0, 0, 255, 0, 0, 255, 255];
        let dib = rgba_to_cf_dib(1, 2, &rgba).unwrap_or_else(|_| unreachable!());
        assert_eq!(dib.len(), 40 + 8);
        assert_eq!(i32::from_le_bytes([dib[8], dib[9], dib[10], dib[11]]), 2);
        // Bottom row (originally row 1 = blue RGBA [0,0,255,255]) comes first as BGRA [255,0,0,255]
        assert_eq!(&dib[40..44], &[255, 0, 0, 255]);
        // Top row (originally row 0 = red RGBA [255,0,0,255]) comes second as BGRA [0,0,255,255]
        assert_eq!(&dib[44..48], &[0, 0, 255, 255]);
    }
}
