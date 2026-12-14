use std::path::{Path, PathBuf};

use url::Url;

use super::types::DownloadEngine;

const COMPRESSED_EXTENSIONS: &[&str] = &[
    "zip", "rar", "7z", "tar", "gz", "tgz", "bz2", "xz", "zst", "lz4", "cab", "iso", "img",
];

const PROGRAM_EXTENSIONS: &[&str] = &[
    "exe",
    "msi",
    "msix",
    "msixbundle",
    "appx",
    "appxbundle",
    "dmg",
    "pkg",
    "deb",
    "rpm",
    "appimage",
    "apk",
    "xapk",
    "apkm",
    "vsix",
    "bat",
    "cmd",
    "ps1",
    "sh",
];

const DOCUMENT_EXTENSIONS: &[&str] = &[
    "pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "txt", "md", "csv", "epub", "rtf", "odt",
    "ods", "odp", "pages", "numbers",
];

const MUSIC_EXTENSIONS: &[&str] = &[
    "mp3", "flac", "wav", "m4a", "aac", "ogg", "opus", "wma", "alac", "aiff",
];

const VIDEO_EXTENSIONS: &[&str] = &[
    "mp4", "mkv", "webm", "mov", "avi", "m4v", "flv", "wmv", "mpg", "mpeg", "3gp", "m3u8", "mpd",
];

const IMAGE_EXTENSIONS: &[&str] = &[
    "png", "jpg", "jpeg", "webp", "gif", "svg", "avif", "bmp", "ico", "tif", "tiff",
];

/// Maps a filename and download engine/preset into IDM-style category subfolders
/// (`Compressed`, `Programs`, `Documents`, `Music`, `Video`, `Images`, `Other`).
pub fn resolve_category_subfolder(
    filename: &str,
    engine: DownloadEngine,
    quality_preset: Option<&str>,
) -> &'static str {
    if engine == DownloadEngine::YtDlp {
        if quality_preset.is_some_and(|p| p.trim().eq_ignore_ascii_case("audio")) {
            return "Music";
        }
        return "Video";
    }

    let Some(ext) = Path::new(filename)
        .extension()
        .and_then(|e| e.to_str())
        .map(str::to_ascii_lowercase)
    else {
        return "Other";
    };

    if COMPRESSED_EXTENSIONS.contains(&ext.as_str()) {
        "Compressed"
    } else if PROGRAM_EXTENSIONS.contains(&ext.as_str()) {
        "Programs"
    } else if DOCUMENT_EXTENSIONS.contains(&ext.as_str()) {
        "Documents"
    } else if MUSIC_EXTENSIONS.contains(&ext.as_str()) {
        "Music"
    } else if VIDEO_EXTENSIONS.contains(&ext.as_str()) {
        "Video"
    } else if IMAGE_EXTENSIONS.contains(&ext.as_str()) {
        "Images"
    } else {
        "Other"
    }
}

/// Resolves the final save directory, appending an IDM-style category subfolder when enabled.
pub fn resolve_target_save_dir(
    base_dir: &Path,
    auto_categorize: bool,
    filename: &str,
    engine: DownloadEngine,
    quality_preset: Option<&str>,
) -> PathBuf {
    if !auto_categorize {
        return base_dir.to_path_buf();
    }
    base_dir.join(resolve_category_subfolder(filename, engine, quality_preset))
}

const DIRECT_FILE_EXTENSIONS: &[&str] = &[
    ".zip",
    ".rar",
    ".7z",
    ".tar",
    ".gz",
    ".xz",
    ".bz2",
    ".iso",
    ".img",
    ".exe",
    ".msi",
    ".dmg",
    ".pkg",
    ".deb",
    ".rpm",
    ".apk",
    ".pdf",
    ".mp4",
    ".mkv",
    ".webm",
    ".mp3",
    ".flac",
    ".wav",
    ".png",
    ".jpg",
    ".jpeg",
    ".webp",
    ".bin",
    ".AppImage",
];

/// Validates that a download URL uses `http` or `https` and has a valid host.
pub fn validate_download_url(raw: &str) -> Result<Url, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Download URL cannot be empty.".to_string());
    }
    let parsed = Url::parse(trimmed).map_err(|err| format!("Invalid download URL: {err}"))?;
    match parsed.scheme() {
        "http" | "https" => {}
        scheme => {
            return Err(format!(
                "Unsupported URL scheme '{scheme}'. Only http and https are allowed."
            ));
        }
    }
    if parsed.host_str().is_none() {
        return Err("Download URL must contain a valid hostname.".to_string());
    }
    Ok(parsed)
}

/// Returns true when the URL points directly to an HLS (`.m3u8`) or DASH (`.mpd`)
/// adaptive streaming manifest that must be downloaded & muxed via `yt-dlp` + FFmpeg.
pub fn is_streaming_manifest_url(url: &Url) -> bool {
    let path_lower = url.path().to_ascii_lowercase();
    path_lower.ends_with(".m3u8")
        || path_lower.ends_with(".m3u")
        || path_lower.ends_with(".mpd")
        || path_lower.ends_with(".ism/manifest")
}

/// Returns true when the URL points to a video streaming platform or adaptive stream manifest
/// that should fall back to the `yt-dlp` sidecar instead of direct HTTP download via `aria2c`.
pub fn is_video_platform_url(url: &Url) -> bool {
    if is_streaming_manifest_url(url) {
        return true;
    }

    let Some(host) = url.host_str() else {
        return false;
    };
    let host_lower = host.to_ascii_lowercase();
    let path_lower = url.path().to_ascii_lowercase();

    // Direct downloadable files (even hosted on a media CDN) belong to aria2c.
    if DIRECT_FILE_EXTENSIONS
        .iter()
        .any(|ext| path_lower.ends_with(&ext.to_ascii_lowercase()))
    {
        return false;
    }

    matches_domain(&host_lower, "youtube.com")
        || matches_domain(&host_lower, "youtu.be")
        || matches_domain(&host_lower, "tiktok.com")
        || matches_domain(&host_lower, "fb.watch")
        || matches_domain(&host_lower, "vimeo.com")
        || matches_domain(&host_lower, "twitch.tv")
        || matches_domain(&host_lower, "bilibili.com")
        || matches_domain(&host_lower, "dailymotion.com")
        || (matches_domain(&host_lower, "facebook.com")
            && (path_lower.contains("/watch")
                || path_lower.contains("/reel")
                || path_lower.contains("/videos")))
        || (matches_domain(&host_lower, "instagram.com")
            && (path_lower.contains("/reel") || path_lower.contains("/p/")))
        || ((matches_domain(&host_lower, "x.com") || matches_domain(&host_lower, "twitter.com"))
            && path_lower.contains("/status/"))
}

fn matches_domain(host: &str, domain: &str) -> bool {
    host == domain
        || host
            .strip_suffix(domain)
            .is_some_and(|prefix| prefix.ends_with('.'))
}

/// Strips directory traversal, path separators, control characters, and Windows-illegal characters.
pub fn sanitize_filename(raw: &str) -> Option<String> {
    let candidate = raw
        .trim()
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or_default()
        .trim();

    if candidate.is_empty() || candidate == "." || candidate == ".." {
        return None;
    }

    let cleaned: String = candidate
        .chars()
        .filter(|ch| !ch.is_control())
        .map(|ch| match ch {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
            _ => ch,
        })
        .collect();

    let trimmed = cleaned.trim().trim_end_matches('.');
    if trimmed.is_empty() || trimmed == "." || trimmed == ".." {
        return None;
    }
    Some(trimmed.to_string())
}

/// Infers a sensible default filename from the URL path when none was supplied.
pub fn infer_filename_from_url(url: &Url) -> String {
    if let Some(last_segment) = url
        .path_segments()
        .and_then(|mut segments| segments.rfind(|segment| !segment.is_empty()))
        && let Some(sanitized) = sanitize_filename(last_segment)
    {
        return sanitized;
    }

    url.host_str()
        .and_then(sanitize_filename)
        .map(|host| format!("{host}-download"))
        .unwrap_or_else(|| "download".to_string())
}

pub fn compute_progress_percent(total_bytes: u64, completed_bytes: u64) -> f64 {
    if total_bytes == 0 {
        return 0.0;
    }
    let ratio = (completed_bytes as f64 / total_bytes as f64) * 100.0;
    ratio.clamp(0.0, 100.0)
}

pub fn compute_eta_seconds(
    total_bytes: u64,
    completed_bytes: u64,
    speed_bytes_per_sec: u64,
) -> Option<u64> {
    if total_bytes == 0 || speed_bytes_per_sec == 0 || completed_bytes >= total_bytes {
        return None;
    }
    let remaining = total_bytes.saturating_sub(completed_bytes);
    Some(remaining.div_ceil(speed_bytes_per_sec))
}

#[cfg(test)]
mod tests {
    use super::{
        compute_eta_seconds, compute_progress_percent, infer_filename_from_url,
        is_video_platform_url, sanitize_filename, validate_download_url,
    };

    #[test]
    fn validates_http_and_rejects_unsafe_schemes() {
        assert!(validate_download_url("https://example.com/file.zip").is_ok());
        assert!(validate_download_url("http://127.0.0.1:8080/a.bin").is_ok());
        assert!(validate_download_url("file:///etc/passwd").is_err());
        assert!(validate_download_url("javascript:alert(1)").is_err());
        assert!(validate_download_url("   ").is_err());
    }

    #[test]
    fn routes_video_platforms_to_ytdlp_and_direct_files_to_aria2() {
        let yt = validate_download_url("https://www.youtube.com/watch?v=dQw4w9WgXcQ")
            .unwrap_or_else(|_| unreachable!());
        assert!(is_video_platform_url(&yt));

        let short_yt = validate_download_url("https://youtu.be/dQw4w9WgXcQ")
            .unwrap_or_else(|_| unreachable!());
        assert!(is_video_platform_url(&short_yt));

        let tiktok = validate_download_url("https://www.tiktok.com/@user/video/123456")
            .unwrap_or_else(|_| unreachable!());
        assert!(is_video_platform_url(&tiktok));

        let fb = validate_download_url("https://www.facebook.com/watch/?v=999")
            .unwrap_or_else(|_| unreachable!());
        assert!(is_video_platform_url(&fb));

        let direct_iso = validate_download_url("https://releases.ubuntu.com/24.04/ubuntu.iso")
            .unwrap_or_else(|_| unreachable!());
        assert!(!is_video_platform_url(&direct_iso));

        let direct_mp4 = validate_download_url("https://cdn.youtube.com/assets/sample.mp4")
            .unwrap_or_else(|_| unreachable!());
        assert!(!is_video_platform_url(&direct_mp4));

        let hls_manifest =
            validate_download_url("https://cdn.example.com/hls/master.m3u8?token=abc")
                .unwrap_or_else(|_| unreachable!());
        assert!(is_video_platform_url(&hls_manifest));

        let dash_manifest = validate_download_url("https://stream.example.com/video/manifest.mpd")
            .unwrap_or_else(|_| unreachable!());
        assert!(is_video_platform_url(&dash_manifest));
    }

    #[test]
    fn sanitizes_traversal_and_illegal_windows_chars() {
        assert_eq!(
            sanitize_filename("../../evil:file?.zip"),
            Some("evil_file_.zip".to_string())
        );
        assert_eq!(sanitize_filename(".."), None);
        assert_eq!(sanitize_filename("   "), None);
    }

    #[test]
    fn infers_filename_and_computes_progress_eta() {
        let url = validate_download_url("https://example.com/releases/kestrel-0.1.0.exe")
            .unwrap_or_else(|_| unreachable!());
        assert_eq!(infer_filename_from_url(&url), "kestrel-0.1.0.exe");
        assert!((compute_progress_percent(200, 50) - 25.0).abs() < f64::EPSILON);
        assert_eq!(compute_eta_seconds(1000, 200, 100), Some(8));
        assert_eq!(compute_eta_seconds(1000, 1000, 100), None);
        assert_eq!(compute_eta_seconds(1000, 200, 0), None);
    }

    #[test]
    fn categorizes_downloads_into_idm_subfolders_when_enabled() {
        use std::path::Path;

        use super::{resolve_category_subfolder, resolve_target_save_dir};
        use crate::download::types::DownloadEngine;

        assert_eq!(
            resolve_category_subfolder("ubuntu-26.04.iso", DownloadEngine::Aria2, None),
            "Compressed"
        );
        assert_eq!(
            resolve_category_subfolder("kestrel-ext.zip", DownloadEngine::Aria2, None),
            "Compressed"
        );
        assert_eq!(
            resolve_category_subfolder("SpotifySetup.exe", DownloadEngine::Aria2, None),
            "Programs"
        );
        assert_eq!(
            resolve_category_subfolder("report.pdf", DownloadEngine::Aria2, None),
            "Documents"
        );
        assert_eq!(
            resolve_category_subfolder("track.flac", DownloadEngine::Aria2, None),
            "Music"
        );
        assert_eq!(
            resolve_category_subfolder("movie.mp4", DownloadEngine::Aria2, None),
            "Video"
        );
        assert_eq!(
            resolve_category_subfolder("wallpaper.png", DownloadEngine::Aria2, None),
            "Images"
        );
        assert_eq!(
            resolve_category_subfolder("youtube-clip", DownloadEngine::YtDlp, Some("1080p")),
            "Video"
        );
        assert_eq!(
            resolve_category_subfolder("youtube-song", DownloadEngine::YtDlp, Some("audio")),
            "Music"
        );
        assert_eq!(
            resolve_category_subfolder("unknown.dat", DownloadEngine::Aria2, None),
            "Other"
        );
        assert_eq!(
            resolve_category_subfolder("README", DownloadEngine::Aria2, None),
            "Other"
        );

        let base = Path::new("/Users/dev/Downloads");
        assert_eq!(
            resolve_target_save_dir(base, true, "setup.msi", DownloadEngine::Aria2, None),
            Path::new("/Users/dev/Downloads/Programs")
        );
        assert_eq!(
            resolve_target_save_dir(base, true, "custom.bin", DownloadEngine::Aria2, None),
            Path::new("/Users/dev/Downloads/Other")
        );
        assert_eq!(
            resolve_target_save_dir(base, false, "setup.msi", DownloadEngine::Aria2, None),
            base
        );
    }
}
