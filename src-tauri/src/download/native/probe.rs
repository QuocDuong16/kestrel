use std::time::Duration;

use reqwest::header::{
    ACCEPT, ACCEPT_ENCODING, CONTENT_DISPOSITION, CONTENT_LENGTH, CONTENT_RANGE, COOKIE, ETAG,
    HeaderMap, HeaderName, HeaderValue, LAST_MODIFIED, LOCATION, RANGE, REFERER, SET_COOKIE,
    USER_AGENT,
};
use reqwest::{Client, StatusCode};
use url::Url;

use crate::download::routing::sanitize_filename;

/// Browser-grade User-Agent fallback so CDNs never reject bare client headers.
pub const DEFAULT_BROWSER_USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36";

const DEFAULT_BROWSER_ACCEPT: &str =
    "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";
const SEC_FETCH_DEST: HeaderName = HeaderName::from_static("sec-fetch-dest");
const SEC_FETCH_MODE: HeaderName = HeaderName::from_static("sec-fetch-mode");
const SEC_FETCH_SITE: HeaderName = HeaderName::from_static("sec-fetch-site");
const SEC_FETCH_USER: HeaderName = HeaderName::from_static("sec-fetch-user");

const PROBE_TIMEOUT: Duration = Duration::from_secs(25);
const MAX_REDIRECT_HOPS: usize = 10;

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

pub struct ProbeOutcome {
    pub metadata: ProbeMetadata,
    /// Headers ready for subsequent segment/stream requests (with `Range` stripped and any
    /// same-site redirect `Set-Cookie` values merged into `Cookie`).
    pub effective_headers: HeaderMap,
    /// Open `200 OK` response body when the server ignored `Range` or required a plain `GET`
    /// fallback, allowing single-stream and one-time URLs to finish without issuing a second `GET`.
    pub initial_stream: Option<reqwest::Response>,
}

/// Extracts a lowercase registrable site key (e.g. `contribution.usercontent.google.com` ->
/// `google.com`, `gemini.google.com` -> `google.com`). Returns the exact host for IP literals
/// and single-label hosts like `localhost`.
pub fn registrable_site(url: &Url) -> Option<String> {
    let host = url
        .host_str()?
        .trim()
        .trim_end_matches('.')
        .to_ascii_lowercase();
    if host.is_empty() {
        return None;
    }
    if host == "localhost"
        || host.parse::<std::net::Ipv4Addr>().is_ok()
        || host.parse::<std::net::Ipv6Addr>().is_ok()
        || host.starts_with('[')
    {
        return Some(host);
    }
    let parts: Vec<&str> = host.split('.').collect();
    if parts.len() <= 2 {
        return Some(host);
    }
    let last = parts[parts.len() - 1];
    let second_last = parts[parts.len() - 2];
    Some(format!("{second_last}.{last}"))
}

/// Returns `true` when two URLs share the same registrable site (e.g. Google subdomains).
pub fn same_registrable_site(a: &Url, b: &Url) -> bool {
    match (registrable_site(a), registrable_site(b)) {
        (Some(sa), Some(sb)) => sa == sb,
        _ => false,
    }
}

/// Computes Chrome's `Sec-Fetch-Site` header value for a navigation download request.
pub fn compute_sec_fetch_site(target: &Url, referer: Option<&str>) -> &'static str {
    let Some(ref_str) = referer.map(str::trim).filter(|v| !v.is_empty()) else {
        return "none";
    };
    let Ok(ref_url) = Url::parse(ref_str) else {
        return "none";
    };
    if !matches!(ref_url.scheme(), "http" | "https") {
        return "none";
    }
    if ref_url.scheme() == target.scheme()
        && ref_url.host_str() == target.host_str()
        && ref_url.port_or_known_default() == target.port_or_known_default()
    {
        "same-origin"
    } else if same_registrable_site(&ref_url, target) {
        "same-site"
    } else {
        "cross-site"
    }
}

/// Merges `Set-Cookie` header values (`name=value; ...`) into an existing `Cookie` header string,
/// updating duplicate names in place and preserving order.
pub fn merge_set_cookie_headers(
    existing_cookie: Option<&str>,
    set_cookies: &[&str],
) -> Option<String> {
    let mut pairs: Vec<(String, String)> = Vec::new();
    let mut upsert = |raw_pair: &str| {
        let pair = raw_pair.trim();
        let Some((name_raw, val_raw)) = pair.split_once('=') else {
            return;
        };
        let name = name_raw.trim();
        if name.is_empty() {
            return;
        }
        let value = val_raw.trim().to_string();
        if let Some((_, existing_val)) = pairs.iter_mut().find(|(k, _)| k == name) {
            *existing_val = value;
        } else {
            pairs.push((name.to_string(), value));
        }
    };

    if let Some(existing) = existing_cookie {
        for segment in existing.split(';') {
            upsert(segment);
        }
    }
    for header in set_cookies {
        if let Some(name_value) = header.split(';').next() {
            upsert(name_value);
        }
    }

    if pairs.is_empty() {
        return None;
    }
    Some(
        pairs
            .into_iter()
            .map(|(k, v)| format!("{k}={v}"))
            .collect::<Vec<_>>()
            .join("; "),
    )
}

/// Filters out any cookie segment containing non-ASCII or control bytes so a single bad cookie
/// never causes `HeaderValue::from_str` to drop the entire `Cookie` header.
pub fn sanitize_cookie_header(raw: &str) -> Option<String> {
    let valid: Vec<&str> = raw
        .split(';')
        .map(str::trim)
        .filter(|seg| {
            !seg.is_empty() && seg.contains('=') && seg.bytes().all(|b| (0x20..=0x7E).contains(&b))
        })
        .collect();
    if valid.is_empty() {
        None
    } else {
        Some(valid.join("; "))
    }
}

/// Builds request headers cleanly for both probes and segment workers.
/// Forces `Accept-Encoding: identity` so byte offsets in `Range` requests always map 1:1 to
/// raw file bytes without transparent gzip/br decompression skewing content length.
pub fn build_request_headers(
    target_url: Option<&str>,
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
    headers.insert(ACCEPT, HeaderValue::from_static(DEFAULT_BROWSER_ACCEPT));
    headers.insert(ACCEPT_ENCODING, HeaderValue::from_static("identity"));
    headers.insert(SEC_FETCH_DEST, HeaderValue::from_static("document"));
    headers.insert(SEC_FETCH_MODE, HeaderValue::from_static("navigate"));
    headers.insert(SEC_FETCH_USER, HeaderValue::from_static("?1"));

    let sec_fetch_site = target_url
        .and_then(|raw| Url::parse(raw).ok())
        .map_or("none", |target| compute_sec_fetch_site(&target, referer));
    headers.insert(SEC_FETCH_SITE, HeaderValue::from_static(sec_fetch_site));

    if let Some(ref_val) = referer.map(str::trim).filter(|v| !v.is_empty())
        && let Ok(val) = HeaderValue::from_str(ref_val)
    {
        headers.insert(REFERER, val);
    }
    if let Some(cookie_val) = cookies.and_then(sanitize_cookie_header)
        && let Ok(val) = HeaderValue::from_str(&cookie_val)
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

fn is_redirect_status(status: StatusCode) -> bool {
    matches!(
        status,
        StatusCode::MOVED_PERMANENTLY
            | StatusCode::FOUND
            | StatusCode::SEE_OTHER
            | StatusCode::TEMPORARY_REDIRECT
            | StatusCode::PERMANENT_REDIRECT
    )
}

/// Follows up to `MAX_REDIRECT_HOPS` redirects using a `Policy::none()` client so cookies are
/// preserved & merged with `Set-Cookie` across same-site hops (e.g. `contribution.usercontent.google.com`
/// <-> `accounts.google.com`) while never leaking `Cookie` headers to unrelated cross-site hosts.
async fn send_with_same_site_redirects(
    no_redirect_client: &Client,
    url: &str,
    headers: &HeaderMap,
    timeout: Duration,
) -> Result<(reqwest::Response, HeaderMap), String> {
    let mut current_url = Url::parse(url).map_err(|err| format!("Invalid download URL: {err}"))?;
    let mut current_headers = headers.clone();

    for hop in 0..=MAX_REDIRECT_HOPS {
        let response = no_redirect_client
            .get(current_url.as_str())
            .headers(current_headers.clone())
            .timeout(timeout)
            .send()
            .await
            .map_err(|err| format!("Connection failed: {err}"))?;

        if !is_redirect_status(response.status()) {
            let mut effective_headers = current_headers;
            effective_headers.remove(RANGE);
            return Ok((response, effective_headers));
        }

        if hop == MAX_REDIRECT_HOPS {
            return Err(format!(
                "Too many redirects (exceeded {MAX_REDIRECT_HOPS})."
            ));
        }

        let Some(location_raw) = response
            .headers()
            .get(LOCATION)
            .and_then(|v| v.to_str().ok())
            .map(str::trim)
            .filter(|v| !v.is_empty())
        else {
            let mut effective_headers = current_headers;
            effective_headers.remove(RANGE);
            return Ok((response, effective_headers));
        };

        let next_url = current_url
            .join(location_raw)
            .map_err(|err| format!("Invalid redirect Location URL: {err}"))?;
        if !matches!(next_url.scheme(), "http" | "https") {
            return Err("Redirected to unsupported non-HTTP scheme.".to_string());
        }

        let set_cookies: Vec<String> = response
            .headers()
            .get_all(SET_COOKIE)
            .iter()
            .filter_map(|v| v.to_str().ok().map(ToString::to_string))
            .collect();
        let set_cookie_refs: Vec<&str> = set_cookies.iter().map(String::as_str).collect();

        if same_registrable_site(&current_url, &next_url) {
            let existing = current_headers.get(COOKIE).and_then(|v| v.to_str().ok());
            if let Some(merged) = merge_set_cookie_headers(existing, &set_cookie_refs)
                && let Some(clean) = sanitize_cookie_header(&merged)
                && let Ok(val) = HeaderValue::from_str(&clean)
            {
                current_headers.insert(COOKIE, val);
            }
            let referer = current_headers.get(REFERER).and_then(|v| v.to_str().ok());
            current_headers.insert(
                SEC_FETCH_SITE,
                HeaderValue::from_static(compute_sec_fetch_site(&next_url, referer)),
            );
        } else {
            // Never leak cookies across unrelated sites on redirect.
            current_headers.remove(COOKIE);
            current_headers.insert(SEC_FETCH_SITE, HeaderValue::from_static("cross-site"));
        }

        current_url = next_url;
    }

    Err(format!(
        "Too many redirects (exceeded {MAX_REDIRECT_HOPS})."
    ))
}

/// Probes the remote server using `GET` with `Range: bytes=0-0` (resilient against CDNs that
/// block `HEAD`), automatically falling back to a plain `GET` probe if `Range` is rejected with
/// `403`/`416`/`400`/`501`, and reusing open `200 OK` responses so single-stream / one-time URLs
/// never trigger a second `GET`.
pub async fn probe_download(
    no_redirect_client: &Client,
    url: &str,
    base_headers: &HeaderMap,
) -> Result<ProbeOutcome, String> {
    let mut probe_headers = base_headers.clone();
    probe_headers.insert(RANGE, HeaderValue::from_static("bytes=0-0"));

    let (response, effective_headers) =
        send_with_same_site_redirects(no_redirect_client, url, &probe_headers, PROBE_TIMEOUT)
            .await?;

    let status = response.status();
    if status == StatusCode::PARTIAL_CONTENT {
        let metadata = extract_metadata_from_response(&response, true);
        return Ok(ProbeOutcome {
            metadata,
            effective_headers,
            initial_stream: None,
        });
    }
    if status.is_success() {
        // Server ignored Range and returned 200 OK: keep this stream open to avoid a second GET!
        let metadata = extract_metadata_from_response(&response, false);
        return Ok(ProbeOutcome {
            metadata,
            effective_headers,
            initial_stream: Some(response),
        });
    }

    // Some authenticated/signed endpoints (e.g. Google/Gemini usercontent) reject `Range` probes
    // with 403, while empty files return 416 and non-range servers return 400/501.
    if matches!(
        status,
        StatusCode::FORBIDDEN
            | StatusCode::RANGE_NOT_SATISFIABLE
            | StatusCode::BAD_REQUEST
            | StatusCode::NOT_IMPLEMENTED
    ) {
        drop(response);
        let mut plain_headers = base_headers.clone();
        plain_headers.remove(RANGE);
        let (fallback, fallback_headers) =
            send_with_same_site_redirects(no_redirect_client, url, &plain_headers, PROBE_TIMEOUT)
                .await?;
        if !fallback.status().is_success() {
            return Err(format_http_status_error(fallback.status()));
        }
        let metadata = extract_metadata_from_response(&fallback, false);
        return Ok(ProbeOutcome {
            metadata,
            effective_headers: fallback_headers,
            initial_stream: Some(fallback),
        });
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
