#[cfg(not(target_os = "windows"))]
mod mock;
#[cfg(target_os = "windows")]
mod win;

#[cfg(target_os = "windows")]
use serde::Serialize;

#[cfg(target_os = "windows")]
pub const ISLAND_UNIFIED_DROP_EVENT: &str = "island:unified-drop";

#[cfg(not(target_os = "windows"))]
pub use mock::install_island_drop_target;
#[cfg(target_os = "windows")]
pub use win::install_island_drop_target;

/// Event emitted to the Dynamic Island WebView when external files, browser links, browser images,
/// or text snippets are hovered over or dropped onto the Island.
#[cfg(target_os = "windows")]
#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum UnifiedDropPayload {
    Enter {
        hint: String,
    },
    Leave,
    DropFiles {
        paths: Vec<String>,
    },
    DropUrl {
        url: String,
        #[serde(rename = "isImage")]
        is_image: bool,
    },
    DropText {
        text: String,
    },
}

#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg(any(target_os = "windows", test))]
pub enum BrowserDropKind {
    Url { url: String, is_image: bool },
    Text(String),
}

#[cfg(any(target_os = "windows", test))]
fn decode_basic_html_entities(raw: &str) -> String {
    raw.replace("&amp;", "&")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
}

#[cfg(any(target_os = "windows", test))]
pub fn extract_http_url_from_text(raw: &str) -> Option<String> {
    let cleaned = raw.trim_matches('\0');
    for line in cleaned.lines() {
        let trimmed = line.trim().trim_matches('\0');
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        let lower = trimmed.to_ascii_lowercase();
        if (lower.starts_with("http://") || lower.starts_with("https://"))
            && !trimmed.chars().any(char::is_whitespace)
        {
            return Some(trimmed.to_string());
        }
    }
    None
}

#[cfg(any(target_os = "windows", test))]
fn extract_html_attr_url(html: &str, tag_prefix: &str, attr_name: &str) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    let mut cursor = 0usize;
    while let Some(rel_tag) = lower[cursor..].find(tag_prefix) {
        let tag_start = cursor + rel_tag;
        let Some(rel_end) = lower[tag_start..].find('>') else {
            break;
        };
        let tag_end = tag_start + rel_end;
        let tag_raw = &html[tag_start..tag_end];
        let tag_lower = &lower[tag_start..tag_end];

        let mut attr_cursor = 0usize;
        let pattern = format!("{attr_name}=");
        while let Some(rel_attr) = tag_lower[attr_cursor..].find(&pattern) {
            let attr_pos = attr_cursor + rel_attr;
            let boundary_ok = attr_pos == 0
                || tag_lower.as_bytes()[attr_pos - 1].is_ascii_whitespace()
                || tag_lower.as_bytes()[attr_pos - 1] == b'<';
            let val_start = attr_pos + pattern.len();
            if boundary_ok && val_start < tag_raw.len() {
                let rest = &tag_raw[val_start..];
                let extracted = if let Some(after_q) = rest.strip_prefix('"') {
                    after_q.split('"').next()
                } else if let Some(after_q) = rest.strip_prefix('\'') {
                    after_q.split('\'').next()
                } else {
                    rest.split_whitespace().next()
                };
                if let Some(candidate) = extracted {
                    let decoded = decode_basic_html_entities(candidate.trim());
                    let dec_lower = decoded.to_ascii_lowercase();
                    if dec_lower.starts_with("http://") || dec_lower.starts_with("https://") {
                        return Some(decoded);
                    }
                }
            }
            attr_cursor = val_start;
        }
        cursor = tag_end + 1;
    }
    None
}

#[cfg(any(target_os = "windows", test))]
pub fn extract_image_src_from_html(html: &str) -> Option<String> {
    extract_html_attr_url(html, "<img", "src")
}

#[cfg(any(target_os = "windows", test))]
pub fn extract_anchor_href_from_html(html: &str) -> Option<String> {
    extract_html_attr_url(html, "<a", "href")
}

#[cfg(any(target_os = "windows", test))]
fn looks_like_image_url(url: &str) -> bool {
    let base = url
        .split(['?', '#'])
        .next()
        .unwrap_or(url)
        .to_ascii_lowercase();
    [
        ".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp", ".avif", ".svg", ".ico",
    ]
    .iter()
    .any(|ext| base.ends_with(ext))
}

/// Resolves browser drag-and-drop OLE formats (`UniformResourceLocatorW`, `HTML Format`,
/// `CF_UNICODETEXT`) into a download URL (link or image) or a File Shelf text snippet.
#[cfg(any(target_os = "windows", test))]
pub fn resolve_browser_drop(
    url_format: Option<&str>,
    html_format: Option<&str>,
    unicode_text: Option<&str>,
) -> Option<BrowserDropKind> {
    let direct_url = url_format
        .and_then(extract_http_url_from_text)
        .or_else(|| unicode_text.and_then(extract_http_url_from_text));
    let html_img = html_format.and_then(extract_image_src_from_html);
    let html_href = html_format.and_then(extract_anchor_href_from_html);

    // 1. Standalone image dragged from a web page (no wrapping anchor link, or URL equals the image)
    if let Some(img_url) = html_img {
        let same_as_direct = direct_url.as_deref() == Some(img_url.as_str());
        if html_href.is_none() || same_as_direct || direct_url.is_none() {
            return Some(BrowserDropKind::Url {
                url: img_url,
                is_image: true,
            });
        }
    }

    // 2. Direct link dragged from address bar or web page
    if let Some(url) = direct_url {
        let is_image = looks_like_image_url(&url);
        return Some(BrowserDropKind::Url { url, is_image });
    }

    // 3. Anchor href from HTML fragment
    if let Some(href) = html_href {
        let is_image = looks_like_image_url(&href);
        return Some(BrowserDropKind::Url {
            url: href,
            is_image,
        });
    }

    // 4. Plain selected text dragged from browser or editor -> File Shelf snippet
    if let Some(text) = unicode_text
        .map(|s| s.trim_matches('\0').trim())
        .filter(|s| !s.is_empty())
    {
        return Some(BrowserDropKind::Text(text.to_string()));
    }

    None
}

#[cfg(test)]
mod tests {
    use super::{
        BrowserDropKind, extract_anchor_href_from_html, extract_http_url_from_text,
        extract_image_src_from_html, resolve_browser_drop,
    };

    #[test]
    fn extracts_browser_urls_images_and_text_from_ole_payloads() {
        assert_eq!(
            extract_http_url_from_text("https://example.com/archive.zip\0\0"),
            Some("https://example.com/archive.zip".to_string())
        );

        let cf_html = r#"Version:0.9
StartHTML:00000097
<html><body><!--StartFragment--><img alt="pic" src="https://cdn.example.com/img.png?w=800&amp;q=90"><!--EndFragment--></body></html>"#;
        assert_eq!(
            extract_image_src_from_html(cf_html),
            Some("https://cdn.example.com/img.png?w=800&q=90".to_string())
        );

        // Standalone browser image resolves as image URL
        assert_eq!(
            resolve_browser_drop(None, Some(cf_html), None),
            Some(BrowserDropKind::Url {
                url: "https://cdn.example.com/img.png?w=800&q=90".to_string(),
                is_image: true,
            })
        );

        // Link dragged from Chrome address bar or anchor resolves as URL
        let link_html = r#"<a href="https://github.com/QuocDuong16/kestrel/releases">Releases</a>"#;
        assert_eq!(
            extract_anchor_href_from_html(link_html),
            Some("https://github.com/QuocDuong16/kestrel/releases".to_string())
        );
        assert_eq!(
            resolve_browser_drop(
                Some("https://github.com/QuocDuong16/kestrel/releases"),
                Some(link_html),
                Some("https://github.com/QuocDuong16/kestrel/releases"),
            ),
            Some(BrowserDropKind::Url {
                url: "https://github.com/QuocDuong16/kestrel/releases".to_string(),
                is_image: false,
            })
        );

        // Selected plain text resolves to File Shelf text snippet
        assert_eq!(
            resolve_browser_drop(None, None, Some("  hello world snippet  ")),
            Some(BrowserDropKind::Text("hello world snippet".to_string()))
        );
    }
}
