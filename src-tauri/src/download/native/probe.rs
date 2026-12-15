use std::time::Duration;

use reqwest::header::{
    ACCEPT_ENCODING, CONTENT_DISPOSITION, CONTENT_LENGTH, CONTENT_RANGE, COOKIE, ETAG, HeaderMap,
    HeaderValue, LAST_MODIFIED, RANGE, REFERER, USER_AGENT,
};
use reqwest::{Client, StatusCode};
use url::Url;

use crate::download::routing::sanitize_filename;

/// Browser-grade User-Agent fallback so CDNs never reject bare client headers.
pub const DEFAULT_BROWSER_USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36";

const PROBE_TIMEOUT: Duration = Duration::from_secs(25);

#[derive(Debug, Clone)]
pub struct ProbeMetadata {
    pub final_url: String,
    pub host: String,
    pub total_bytes: Option<u64>,
    pub supports_ranges: bool,
    pub etag: Option<String>,
    pub last_modified: Option<String>,
    pub suggested_filename: Option<String>,
}

/// Builds request headers cleanly for both probes and segment workers.
/// Forces `Accept-Encoding: identity` so byte offsets in `Range` requests always map 1:1 to
/// raw file bytes without transparent gzip/br decompression skewing content length.
pub fn build_request_headers(
    user_agent: Option<&str>,
    referer: Option<&str>,
    cookies: Option<&str>,
) -> HeaderMap {
    let mut headers = HeaderMap::new();
    let ua = user_agent
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .unwrap_or(DEFAULT_BROWSER_USER_AGENT);
    if let Ok(val) = HeaderValue::from_str(ua) {
        headers.insert(USER_AGENT, val);
    }
    headers.insert(ACCEPT_ENCODING, HeaderValue::from_static("identity"));

    if let Some(ref_val) = referer.map(str::trim).filter(|v| !v.is_empty())
        && let Ok(val) = HeaderValue::from_str(ref_val)
    {
        headers.insert(REFERER, val);
    }
    if let Some(cookie_val) = cookies.map(str::trim).filter(|v| !v.is_empty())
        && let Ok(val) = HeaderValue::from_str(cookie_val)
    {
        headers.insert(COOKIE, val);
    }
    headers
}

/// Parses total byte length from an HTTP `Content-Range` header:
/// e.g. `"bytes 0-0/10485760"` -> `Some(10485760)`, `"bytes 0-0/*"` -> `None`.
pub fn parse_content_range_total(header_val: &str) -> Option<u64> {
    let trimmed = header_val.trim();
    let (_, total_part) = trimmed.rsplit_once('/')?;
    let total_str = total_part.trim();
    if total_str == "*" {
        return None;
    }
    total_str.parse::<u64>().ok()
}

/// Decodes RFC 5987 (`filename*=UTF-8''...`) or classic (`filename="..."`) filenames from an
/// HTTP `Content-Disposition` header, sanitizing path traversal and Windows-illegal chars.
pub fn parse_content_disposition_filename(header_val: &str) -> Option<String> {
    let mut ext_filename: Option<String> = None;
    let mut plain_filename: Option<String> = None;

    for raw_part in header_val.split(';') {
        let part = raw_part.trim();
        let Some((key_raw, val_raw)) = part.split_once('=') else {
            continue;
        };
        let key = key_raw.trim().to_ascii_lowercase();
        let val = val_raw.trim().trim_matches('"').trim();
        if val.is_empty() {
            continue;
        }

        if key == "filename*" {
            // Format: charset'language'percent-encoded-value (e.g. UTF-8''T%C3%A0i%20li%E1%BB%87u.pdf)
            let encoded = val.splitn(3, '\'').nth(2).unwrap_or(val).trim_matches('"');
            let decoded = percent_decode_utf8(encoded);
            if let Some(clean) = sanitize_filename(&decoded) {
                ext_filename = Some(clean);
            }
        } else if key == "filename" {
            let decoded = percent_decode_utf8(val);
            if let Some(clean) = sanitize_filename(&decoded) {
                plain_filename = Some(clean);
            }
        }
    }

    ext_filename.or(plain_filename)
}

fn percent_decode_utf8(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0usize;
    while i < bytes.len() {
        if bytes[i] == b'%'
            && i + 2 < bytes.len()
            && let (Some(hi), Some(lo)) = (hex_nibble(bytes[i + 1]), hex_nibble(bytes[i + 2]))
        {
            out.push((hi << 4) | lo);
            i += 3;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn hex_nibble(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

/// Formats an actionable error string for HTTP failure status codes.
pub fn format_http_status_error(status: StatusCode) -> String {
    match status {
        StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => format!(
            "HTTP {} — link may have expired or requires fresh browser cookies. Use Refresh URL to resume.",
            status
        ),
        StatusCode::GONE => format!(
            "HTTP {} — temporary download link expired. Use Refresh URL to resume.",
            status
        ),
        StatusCode::NOT_FOUND => format!("HTTP {} — remote file was not found.", status),
        StatusCode::TOO_MANY_REQUESTS => {
            "HTTP 429 Too Many Requests — server rate-limited connections.".to_string()
        }
        _ => format!("HTTP {} while connecting to download server.", status),
    }
}

/// Probes the remote server using `GET` with `Range: bytes=0-0` (resilient against CDNs that
/// block `HEAD`), automatically falling back to a plain `GET` probe if `Range` is rejected with
/// `416` (empty file) or `400`/`501`.
pub async fn probe_download(
    client: &Client,
    url: &str,
    base_headers: &HeaderMap,
) -> Result<ProbeMetadata, String> {
    let mut probe_headers = base_headers.clone();
    probe_headers.insert(RANGE, HeaderValue::from_static("bytes=0-0"));

    let response = client
        .get(url)
        .headers(probe_headers)
        .timeout(PROBE_TIMEOUT)
        .send()
        .await
        .map_err(|err| format!("Connection failed: {err}"))?;

    let status = response.status();
    if status == StatusCode::PARTIAL_CONTENT {
        return Ok(extract_metadata_from_response(&response, true));
    }
    if status.is_success() {
        // Server ignored Range and returned 200 OK; check Accept-Ranges header too.
        return Ok(extract_metadata_from_response(&response, false));
    }

    // Some servers return 416 for 0-byte files or 400/501 when Range is unsupported.
    if matches!(
        status,
        StatusCode::RANGE_NOT_SATISFIABLE | StatusCode::BAD_REQUEST | StatusCode::NOT_IMPLEMENTED
    ) {
        drop(response);
        let fallback = client
            .get(url)
            .headers(base_headers.clone())
            .timeout(PROBE_TIMEOUT)
            .send()
            .await
            .map_err(|err| format!("Connection failed: {err}"))?;
        if !fallback.status().is_success() {
            return Err(format_http_status_error(fallback.status()));
        }
        return Ok(extract_metadata_from_response(&fallback, false));
    }

    Err(format_http_status_error(status))
}

fn extract_metadata_from_response(
    response: &reqwest::Response,
    got_partial_content: bool,
) -> ProbeMetadata {
    let final_url = response.url().to_string();
    let host = response
        .url()
        .host_str()
        .map(ToString::to_string)
        .or_else(|| {
            Url::parse(&final_url)
                .ok()
                .and_then(|u| u.host_str().map(ToString::to_string))
        })
        .unwrap_or_else(|| "unknown".to_string());

    let headers = response.headers();
    let range_total = headers
        .get(CONTENT_RANGE)
        .and_then(|v| v.to_str().ok())
        .and_then(parse_content_range_total);

    let content_length = headers
        .get(CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.trim().parse::<u64>().ok());

    let total_bytes = if got_partial_content {
        range_total
    } else {
        content_length
    };

    // Because our probe explicitly sent `Range: bytes=0-0`, only treat the server as
    // range-capable when it actually honored the request with `206 Partial Content` and a
    // known total size (some CDNs advertise `Accept-Ranges: bytes` yet reply `200 OK`).
    let supports_ranges = got_partial_content && range_total.is_some();

    let etag = headers
        .get(ETAG)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let last_modified = headers
        .get(LAST_MODIFIED)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let suggested_filename = headers
        .get(CONTENT_DISPOSITION)
        .and_then(|v| v.to_str().ok())
        .and_then(parse_content_disposition_filename);

    ProbeMetadata {
        final_url,
        host,
        total_bytes,
        supports_ranges,
        etag,
        last_modified,
        suggested_filename,
    }
}
