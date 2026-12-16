use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QrDecodeResult {
    pub payload: String,
    pub is_url: bool,
}

fn try_decode_luma(width: usize, height: usize, luma: &[u8]) -> Option<String> {
    let mut prepared =
        rqrr::PreparedImage::prepare_from_greyscale(width, height, |x, y| luma[y * width + x]);
    for grid in prepared.detect_grids() {
        if let Ok((_meta, content)) = grid.decode() {
            let trimmed = content.trim().to_string();
            if !trimmed.is_empty() {
                return Some(trimmed);
            }
        }
    }
    None
}

/// Decodes a QR code 100% offline from a top-down RGBA8 capture buffer using pure-Rust `rqrr`.
/// Automatically retries on an inverted luminance buffer so white-on-dark QR codes decode reliably.
pub fn decode_qr_from_rgba(width: u32, height: u32, rgba: &[u8]) -> Result<QrDecodeResult, String> {
    let w = width as usize;
    let h = height as usize;
    let px_count = w
        .checked_mul(h)
        .ok_or_else(|| "QR image dimensions overflow".to_string())?;
    let expected = px_count
        .checked_mul(4)
        .ok_or_else(|| "QR buffer size overflow".to_string())?;
    if w < 16 || h < 16 || rgba.len() != expected {
        return Err("Selection is too small or invalid for QR decoding".to_string());
    }

    // Add a 12px quiet zone around the crop so tightly-cropped QR codes still meet ISO quiet-zone rules.
    const PAD: usize = 12;
    let pw = w + PAD * 2;
    let ph = h + PAD * 2;
    let mut luma = vec![255u8; pw * ph];

    for y in 0..h {
        let src_row = y * w;
        let dst_row = (y + PAD) * pw + PAD;
        for x in 0..w {
            let idx = (src_row + x) * 4;
            let r = u32::from(rgba[idx]);
            let g = u32::from(rgba[idx + 1]);
            let b = u32::from(rgba[idx + 2]);
            luma[dst_row + x] = ((r * 77 + g * 150 + b * 29) >> 8) as u8;
        }
    }

    let decoded = try_decode_luma(pw, ph, &luma).or_else(|| {
        // Retry with inverted luminance for dark-mode light-on-dark QR codes.
        let mut inverted = vec![255u8; pw * ph];
        for y in 0..h {
            let dst_row = (y + PAD) * pw + PAD;
            for x in 0..w {
                inverted[dst_row + x] = 255u8.saturating_sub(luma[dst_row + x]);
            }
        }
        try_decode_luma(pw, ph, &inverted)
    });

    match decoded {
        Some(payload) => {
            let lower = payload.to_ascii_lowercase();
            let is_url = lower.starts_with("http://") || lower.starts_with("https://");
            Ok(QrDecodeResult { payload, is_url })
        }
        None => Err("No readable QR code found in selection".to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::decode_qr_from_rgba;

    #[test]
    fn rejects_empty_or_blank_image_cleanly() {
        let w = 64u32;
        let h = 64u32;
        let blank = vec![255u8; (w * h * 4) as usize];
        let err = decode_qr_from_rgba(w, h, &blank);
        assert!(err.is_err());
    }

    #[test]
    fn rejects_too_small_or_mismatched_buffer() {
        let tiny = vec![0u8; 8 * 8 * 4];
        assert!(decode_qr_from_rgba(8, 8, &tiny).is_err());
        assert!(decode_qr_from_rgba(32, 32, &tiny).is_err());
    }
}
