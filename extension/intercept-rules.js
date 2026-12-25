export const DEFAULT_SETTINGS = {
  enabled: true,
  floatingVideoButton: true,
  minSizeMb: 1,
  interceptUnknownSize: true,
  alwaysInterceptKnownTypes: true,
  interceptAllDownloads: false,
  serverUrl: "http://127.0.0.1:47921",
  token: "",
};

export const BLOB_HINT_TTL_MS = 120_000;
export const REQUEST_AUTH_TTL_MS = 60_000;

function stripUrlHash(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return "";
  const hashIdx = rawUrl.indexOf("#");
  return hashIdx >= 0 ? rawUrl.slice(0, hashIdx) : rawUrl;
}

/**
 * Extracts verified request auth headers (`Cookie`, `Referer`, `Authorization`) observed by
 * `chrome.webRequest.onBeforeSendHeaders` so Kestrel receives the exact headers Chrome sends
 * (including HttpOnly / CHIPS partitioned cookies on Google/Gemini downloads).
 */
export function extractRequestAuthHeaders(details, now = Date.now()) {
  const url = typeof details?.url === "string" ? details.url : "";
  if (!isHttpUrl(url) || isLoopbackUrl(url)) {
    return null;
  }
  const headers = Array.isArray(details?.requestHeaders) ? details.requestHeaders : [];
  let cookie;
  let referer;
  let authorization;

  for (const header of headers) {
    const name = typeof header?.name === "string" ? header.name.toLowerCase() : "";
    const value = typeof header?.value === "string" ? header.value.trim() : "";
    if (!value) continue;
    if (name === "cookie") {
      cookie = value;
    } else if (name === "referer") {
      referer = value;
    } else if (name === "authorization") {
      authorization = value;
    }
  }

  if (!cookie && !referer && !authorization) {
    return null;
  }

  return {
    url: stripUrlHash(url),
    cookie,
    referer,
    authorization,
    recordedAt: now,
  };
}

/**
 * Finds the freshest non-expired captured request header record matching any candidate URL.
 */
export function lookupCapturedRequestHeaders(urls, entries, now = Date.now()) {
  if (!Array.isArray(urls) || !Array.isArray(entries) || entries.length === 0) {
    return null;
  }
  const normalizedTargets = new Set(
    urls
      .filter((u) => typeof u === "string" && u.length > 0)
      .map((u) => stripUrlHash(u)),
  );
  if (normalizedTargets.size === 0) {
    return null;
  }

  let best = null;
  for (const entry of entries) {
    if (!entry || !entry.url) continue;
    if (now - (entry.recordedAt || 0) > REQUEST_AUTH_TTL_MS) continue;
    if (!normalizedTargets.has(stripUrlHash(entry.url))) continue;
    if (!best || (entry.recordedAt || 0) >= (best.recordedAt || 0)) {
      best = entry;
    }
  }
  return best;
}

/**
 * Merges two semicolon-separated Cookie header strings, preferring `primary` on duplicate names.
 */
export function mergeCookieHeaders(primary, secondary) {
  const merged = new Map();
  const ingest = (raw) => {
    if (!raw || typeof raw !== "string") return;
    for (const segment of raw.split(";")) {
      const part = segment.trim();
      const eqIdx = part.indexOf("=");
      if (eqIdx <= 0) continue;
      const name = part.slice(0, eqIdx).trim();
      const value = part.slice(eqIdx + 1).trim();
      if (name && !merged.has(name)) {
        merged.set(name, value);
      }
    }
  };
  ingest(primary);
  ingest(secondary);
  if (merged.size === 0) return undefined;
  return Array.from(merged.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join("; ");
}

export const IGNORED_UNKNOWN_SIZE_EXTENSIONS = new Set([
  ".html",
  ".htm",
  ".txt",
  ".json",
  ".xml",
  ".svg",
  ".ico",
  ".crx",
]);

export const ALWAYS_INTERCEPT_EXTENSIONS = new Set([
  // Archives
  ".zip",
  ".rar",
  ".7z",
  ".tar",
  ".gz",
  ".tgz",
  ".bz2",
  ".xz",
  ".zst",
  ".lz4",
  // Installers & OS packages
  ".exe",
  ".msi",
  ".msix",
  ".msixbundle",
  ".appx",
  ".appxbundle",
  ".cab",
  ".dmg",
  ".pkg",
  ".deb",
  ".rpm",
  ".appimage",
  ".iso",
  ".img",
  ".vhd",
  ".vhdx",
  ".apk",
  ".xapk",
  ".apkm",
  ".vsix",
  // Video & Audio
  ".mp4",
  ".mkv",
  ".webm",
  ".mov",
  ".avi",
  ".m4v",
  ".flv",
  ".wmv",
  ".mp3",
  ".flac",
  ".wav",
  ".m4a",
  ".aac",
  ".ogg",
  ".opus",
  // Documents & Torrents
  ".pdf",
  ".epub",
  ".doc",
  ".docx",
  ".xls",
  ".xlsx",
  ".ppt",
  ".pptx",
  ".torrent",
]);

export const ALWAYS_INTERCEPT_MIME_TYPES = new Set([
  "application/x-msdownload",
  "application/x-dosexec",
  "application/x-msdos-program",
  "application/vnd.microsoft.portable-executable",
  "application/x-msi",
  "application/msix",
  "application/msixbundle",
  "application/appx",
  "application/appxbundle",
  "application/vnd.ms-cab-compressed",
  "application/octet-stream",
  "application/force-download",
  "application/x-download",
  "application/binary",
  "application/zip",
  "application/x-zip-compressed",
  "application/x-rar-compressed",
  "application/vnd.rar",
  "application/x-7z-compressed",
  "application/gzip",
  "application/x-gzip",
  "application/x-tar",
  "application/x-bzip2",
  "application/x-xz",
  "application/zstd",
  "application/x-iso9660-image",
  "application/x-apple-diskimage",
  "application/vnd.debian.binary-package",
  "application/x-rpm",
  "application/vnd.android.package-archive",
  "application/pdf",
  "application/epub+zip",
  "application/x-bittorrent",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
]);

export function normalizeMime(rawMime) {
  if (!rawMime || typeof rawMime !== "string") return "";
  return rawMime.split(";")[0].trim().toLowerCase();
}

export function isDownloadableMime(rawMime) {
  const mime = normalizeMime(rawMime);
  if (!mime) return false;
  if (ALWAYS_INTERCEPT_MIME_TYPES.has(mime)) return true;
  return mime.startsWith("video/") || mime.startsWith("audio/");
}

export function isHttpUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Identifies single-use / browser-session-bound ephemeral export endpoints where Chrome has
 * already consumed the token or holds the only valid transfer context. These must stay inside
 * Chrome untouched (never paused, cancelled, or handed off to an external HTTP client).
 *
 * Intentionally does NOT match `drive.usercontent.google.com` so Google Drive downloads continue
 * to be accelerated by Kestrel.
 */
export function isBrowserOnlyEphemeralDownload(rawUrl) {
  if (!isHttpUrl(rawUrl)) return false;
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname;
    if (host === "contribution.usercontent.google.com") {
      return true;
    }
    if (
      (host === "chatgpt.com" || host.endsWith(".chatgpt.com")) &&
      path.startsWith("/backend-api/")
    ) {
      return true;
    }
    if (
      (host === "claude.ai" || host.endsWith(".claude.ai")) &&
      path.startsWith("/api/")
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function isLoopbackUrl(rawUrl) {
  if (!isHttpUrl(rawUrl)) return false;
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return host === "127.0.0.1" || host === "localhost" || host === "[::1]";
  } catch {
    return false;
  }
}

export function extractOrigin(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return "";
  const candidate = rawUrl.startsWith("blob:") ? rawUrl.slice(5) : rawUrl;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.origin.toLowerCase();
    }
    return "";
  } catch {
    return "";
  }
}

export function extractBaseFilename(rawPath) {
  if (!rawPath || typeof rawPath !== "string") return undefined;
  const parts = rawPath.split(/[/\\]/);
  const last = parts[parts.length - 1]?.trim();
  return last || undefined;
}

export function extractExtension(nameOrPath) {
  if (!nameOrPath || typeof nameOrPath !== "string") return "";
  const base = nameOrPath.split(/[/\\]/).pop() || "";
  const dotIdx = base.lastIndexOf(".");
  if (dotIdx <= 0 || dotIdx === base.length - 1) return "";
  return base.slice(dotIdx).toLowerCase();
}

export function normalizeFilenameForMatch(rawName) {
  const base = extractBaseFilename(rawName);
  if (!base) return "";
  // Strip Chrome's duplicate suffix like `file (1).exe` -> `file.exe`.
  const dotIdx = base.lastIndexOf(".");
  if (dotIdx > 0) {
    const stem = base.slice(0, dotIdx).replace(/\s*\(\d+\)$/, "").trim();
    const ext = base.slice(dotIdx);
    return `${stem}${ext}`.toLowerCase();
  }
  return base.replace(/\s*\(\d+\)$/, "").trim().toLowerCase();
}

export function parseContentDisposition(headerValue) {
  if (!headerValue || typeof headerValue !== "string") {
    return { isAttachment: false, filename: undefined };
  }
  const isAttachment = /^\s*attachment\b/i.test(headerValue);

  // Prefer RFC 5987 `filename*=UTF-8''...` when present.
  const extMatch = headerValue.match(/filename\*\s*=\s*(?:UTF-8''|[^']*'[^']*')([^;\r\n]+)/i);
  if (extMatch?.[1]) {
    try {
      const decoded = extractBaseFilename(decodeURIComponent(extMatch[1].trim().replace(/^["']|["']$/g, "")));
      if (decoded) {
        return { isAttachment, filename: decoded };
      }
    } catch {
      // Fall through to standard `filename=` parsing.
    }
  }

  const quotedMatch = headerValue.match(/filename\s*=\s*"([^"\r\n]+)"/i);
  if (quotedMatch?.[1]) {
    return { isAttachment, filename: extractBaseFilename(quotedMatch[1]) };
  }

  const unquotedMatch = headerValue.match(/filename\s*=\s*([^;\r\n]+)/i);
  if (unquotedMatch?.[1]) {
    return {
      isAttachment,
      filename: extractBaseFilename(unquotedMatch[1].trim().replace(/^["']|["']$/g, "")),
    };
  }

  return { isAttachment, filename: undefined };
}

export function resolveDownloadExtension(downloadUrl, rawFilename) {
  const filenameExt = extractExtension(rawFilename);
  if (filenameExt) {
    return filenameExt;
  }
  try {
    return extractExtension(new URL(downloadUrl).pathname);
  } catch {
    return "";
  }
}

export function resolveKnownFileSize(item) {
  const fileSize = typeof item?.fileSize === "number" ? item.fileSize : -1;
  const totalBytes = typeof item?.totalBytes === "number" ? item.totalBytes : -1;
  const best = Math.max(fileSize, totalBytes);
  // Chrome reports `0` or `-1` before Content-Length is known (or on chunked transfers).
  return best > 0 ? best : -1;
}

/**
 * Extracts a downloadable response hint from a `chrome.webRequest.onHeadersReceived` event.
 * Used to trace modern SPA `fetch() -> URL.createObjectURL(blob)` downloads (e.g. Microsoft Store,
 * SharePoint, web installers) back to their real upstream HTTP(S) URL.
 */
export function extractWebRequestCandidate(details, now = Date.now()) {
  const url = typeof details?.url === "string" ? details.url : "";
  if (!isHttpUrl(url) || isLoopbackUrl(url)) {
    return null;
  }
  if (typeof details?.statusCode === "number" && (details.statusCode < 200 || details.statusCode >= 300)) {
    return null;
  }

  const headers = Array.isArray(details?.responseHeaders) ? details.responseHeaders : [];
  let contentDisposition = "";
  let contentType = "";
  let contentLengthRaw = "";

  for (const header of headers) {
    const name = typeof header?.name === "string" ? header.name.toLowerCase() : "";
    const value = typeof header?.value === "string" ? header.value : "";
    if (name === "content-disposition") {
      contentDisposition = value;
    } else if (name === "content-type") {
      contentType = value;
    } else if (name === "content-length") {
      contentLengthRaw = value;
    }
  }

  const parsedCd = parseContentDisposition(contentDisposition);
  const mime = normalizeMime(contentType);
  const contentLengthNum = Number.parseInt(contentLengthRaw, 10);
  const contentLength = Number.isFinite(contentLengthNum) && contentLengthNum > 0 ? contentLengthNum : -1;

  let urlFilename;
  try {
    const candidate = extractBaseFilename(decodeURIComponent(new URL(url).pathname));
    if (candidate && extractExtension(candidate)) {
      urlFilename = candidate;
    }
  } catch {
    urlFilename = undefined;
  }

  const filename = parsedCd.filename || urlFilename;
  const ext = resolveDownloadExtension(url, filename);
  const downloadableMime = isDownloadableMime(mime) && !IGNORED_UNKNOWN_SIZE_EXTENSIONS.has(ext);
  const downloadableExt = Boolean(ext && ALWAYS_INTERCEPT_EXTENSIONS.has(ext));

  if (!parsedCd.isAttachment && !downloadableMime && !downloadableExt) {
    return null;
  }

  const initiatorOrigin = extractOrigin(details?.initiator || details?.documentUrl || "");
  return {
    url,
    tabId: typeof details?.tabId === "number" ? details.tabId : -1,
    initiatorOrigin,
    filename,
    mime,
    contentLength,
    hasAttachmentDisposition: parsedCd.isAttachment,
    isDownloadableMime: downloadableMime,
    isDownloadableExt: downloadableExt,
    recordedAt: now,
  };
}

/**
 * Matches a Chrome `blob:` download (e.g. Microsoft Store `Spotify - Music and Podcasts Installer.exe`)
 * back to its real upstream HTTP(S) response observed via `webRequest.onHeadersReceived`.
 * Returns `null` for genuine offline/client-generated blobs (canvas exports, decrypted local files).
 */
export function resolveBlobUpstreamCandidate(item, candidates, now = Date.now()) {
  if (!Array.isArray(candidates) || candidates.length === 0) {
    return null;
  }

  const rawUrl = item?.finalUrl || item?.url || "";
  if (typeof rawUrl !== "string" || !rawUrl.startsWith("blob:")) {
    return null;
  }

  const blobOrigin = extractOrigin(rawUrl);
  const itemFilename = normalizeFilenameForMatch(item?.filename);
  const itemExt = extractExtension(item?.filename);
  const itemSize = resolveKnownFileSize(item);

  let bestCandidate = null;
  let bestScore = 0;

  for (const candidate of candidates) {
    if (!candidate || !isHttpUrl(candidate.url)) continue;
    if (now - (candidate.recordedAt || 0) > BLOB_HINT_TTL_MS) continue;
    const isDownloadable =
      Boolean(candidate.hasAttachmentDisposition) ||
      Boolean(candidate.isDownloadableMime) ||
      Boolean(candidate.isDownloadableExt);
    if (!isDownloadable) continue;

    let score = 0;
    const candFilename = normalizeFilenameForMatch(candidate.filename);
    const candExt = resolveDownloadExtension(candidate.url, candidate.filename);

    if (itemFilename && candFilename && itemFilename === candFilename) {
      score += 100;
    }
    if (itemSize > 0 && candidate.contentLength > 0 && candidate.contentLength === itemSize) {
      score += 85;
    }
    if (itemExt && candExt && itemExt === candExt) {
      score += 50;
    }
    if (blobOrigin && candidate.initiatorOrigin && blobOrigin === candidate.initiatorOrigin) {
      score += 25;
    }
    if (candidate.hasAttachmentDisposition) {
      score += 30;
    }
    if (candidate.isDownloadableMime) {
      score += 20;
    }
    if (candidate.isDownloadableExt) {
      score += 20;
    }

    if (
      score >= 80 &&
      (score > bestScore ||
        (score === bestScore && (candidate.recordedAt || 0) > (bestCandidate?.recordedAt || 0)))
    ) {
      bestScore = score;
      bestCandidate = candidate;
    }
  }

  return bestCandidate;
}

/**
 * Decides whether Kestrel should intercept a Chrome download item.
 * Returns `{ intercept, reason, downloadUrl?, filename?, fileSizeBytes?, extension, resolvedFromBlob? }`.
 */
export function evaluateDownloadIntercept(item, rawSettings, resolvedBlobCandidate = null) {
  const settings = { ...DEFAULT_SETTINGS, ...rawSettings };
  if (!settings.enabled) {
    return { intercept: false, reason: "disabled", extension: "" };
  }
  if (!settings.token) {
    return { intercept: false, reason: "no-token", extension: "" };
  }

  const rawDownloadUrl = item?.finalUrl || item?.url || "";
  let downloadUrl = rawDownloadUrl;
  let resolvedFromBlob = false;

  if (!isHttpUrl(downloadUrl)) {
    const isBlob = typeof rawDownloadUrl === "string" && rawDownloadUrl.startsWith("blob:");
    if (isBlob && resolvedBlobCandidate && isHttpUrl(resolvedBlobCandidate.url)) {
      downloadUrl = resolvedBlobCandidate.url;
      resolvedFromBlob = true;
    } else {
      return {
        intercept: false,
        reason: isBlob ? "blob-url" : "non-http",
        extension: "",
      };
    }
  }

  const effectiveFilename =
    extractBaseFilename(item?.filename) ||
    (resolvedFromBlob ? resolvedBlobCandidate?.filename : undefined);
  const effectiveMime = normalizeMime(item?.mime) || (resolvedFromBlob ? resolvedBlobCandidate?.mime || "" : "");
  const extension = resolveDownloadExtension(downloadUrl, effectiveFilename);
  if (isBrowserOnlyEphemeralDownload(downloadUrl)) {
    return {
      intercept: false,
      reason: "browser-ephemeral",
      extension,
    };
  }
  const itemSize = resolveKnownFileSize(item);
  const candidateSize =
    resolvedFromBlob && typeof resolvedBlobCandidate?.contentLength === "number" && resolvedBlobCandidate.contentLength > 0
      ? resolvedBlobCandidate.contentLength
      : -1;
  const knownSize = itemSize > 0 ? itemSize : candidateSize;
  const minBytes = Math.max(0, Number(settings.minSizeMb) || 0) * 1024 * 1024;

  // Optional IDM Strict Mode: catch every HTTP(S) download except unknown-size web pages/configs.
  if (settings.interceptAllDownloads) {
    if (knownSize <= 0 && extension && IGNORED_UNKNOWN_SIZE_EXTENSIONS.has(extension)) {
      return { intercept: false, reason: "ignored-web-extension", extension };
    }
    return {
      intercept: true,
      reason: resolvedFromBlob ? "blob-upstream" : "all-downloads",
      downloadUrl,
      filename: effectiveFilename,
      fileSizeBytes: knownSize > 0 ? knownSize : undefined,
      extension,
      resolvedFromBlob,
    };
  }

  // Always intercept archives, installers, documents, and media files (by extension OR MIME type)
  // even when smaller than minSizeMb, matching IDM behavior.
  const matchesKnownExtension = Boolean(extension && ALWAYS_INTERCEPT_EXTENSIONS.has(extension));
  const matchesKnownMime = Boolean(
    isDownloadableMime(effectiveMime) &&
      !(extension && IGNORED_UNKNOWN_SIZE_EXTENSIONS.has(extension)),
  );

  if (settings.alwaysInterceptKnownTypes && (matchesKnownExtension || matchesKnownMime)) {
    return {
      intercept: true,
      reason: resolvedFromBlob ? "blob-upstream" : matchesKnownExtension ? "known-type" : "known-mime",
      downloadUrl,
      filename: effectiveFilename,
      fileSizeBytes: knownSize > 0 ? knownSize : undefined,
      extension,
      resolvedFromBlob,
    };
  }

  if (knownSize > 0) {
    if (knownSize < minBytes) {
      return {
        intercept: false,
        reason: "below-min-size",
        downloadUrl,
        filename: effectiveFilename,
        fileSizeBytes: knownSize,
        extension,
        resolvedFromBlob,
      };
    }
    return {
      intercept: true,
      reason: resolvedFromBlob ? "blob-upstream" : "size-threshold",
      downloadUrl,
      filename: effectiveFilename,
      fileSizeBytes: knownSize,
      extension,
      resolvedFromBlob,
    };
  }

  // Size is unknown (fileSize <= 0):
  if (!settings.interceptUnknownSize && minBytes > 0) {
    return { intercept: false, reason: "unknown-size-disabled", extension };
  }
  if (extension && IGNORED_UNKNOWN_SIZE_EXTENSIONS.has(extension)) {
    return { intercept: false, reason: "ignored-web-extension", extension };
  }

  return {
    intercept: true,
    reason: resolvedFromBlob ? "blob-upstream" : "unknown-size",
    downloadUrl,
    filename: effectiveFilename,
    fileSizeBytes: undefined,
    extension,
    resolvedFromBlob,
  };
}

export const CONTEXT_MENU_ITEM_ID = "kestrel-download-target";
export const CONTEXT_MENU_PAGE_ID = "kestrel-download-page-video";

/**
 * Resolves the target HTTP(S) download URL, referer, and optional filename hint from a
 * Chrome `contextMenus.onClicked` payload.
 *
 * Special-cases `<video>`/`<audio>` elements whose `srcUrl` is a `blob:` MSE stream
 * (YouTube, Facebook, TikTok, etc.) by falling back to `pageUrl` so `yt-dlp` resolves it.
 */
export function resolveContextMenuTarget(info, tab) {
  const pageUrl = isHttpUrl(info?.pageUrl)
    ? info.pageUrl
    : isHttpUrl(tab?.url)
      ? tab.url
      : undefined;

  if (info?.menuItemId === CONTEXT_MENU_PAGE_ID) {
    if (!pageUrl) {
      return { ok: false, error: "This page does not have an HTTP(S) URL." };
    }
    return {
      ok: true,
      url: pageUrl,
      referer: pageUrl,
      filename: undefined,
      source: "Chrome Menu",
    };
  }

  const srcUrl = typeof info?.srcUrl === "string" ? info.srcUrl : "";
  const linkUrl = typeof info?.linkUrl === "string" ? info.linkUrl : "";
  const mediaType = info?.mediaType || "";

  if (isHttpUrl(srcUrl)) {
    let filename;
    try {
      filename = extractBaseFilename(decodeURIComponent(new URL(srcUrl).pathname));
    } catch {
      filename = undefined;
    }
    return {
      ok: true,
      url: srcUrl,
      referer: pageUrl,
      filename,
      source: "Chrome Menu",
    };
  }

  if ((mediaType === "video" || mediaType === "audio") && srcUrl.startsWith("blob:") && pageUrl) {
    return {
      ok: true,
      url: pageUrl,
      referer: pageUrl,
      filename: undefined,
      source: "Chrome Menu",
    };
  }

  if (isHttpUrl(linkUrl)) {
    let filename;
    try {
      const candidate = extractBaseFilename(decodeURIComponent(new URL(linkUrl).pathname));
      if (candidate && extractExtension(candidate)) {
        filename = candidate;
      }
    } catch {
      filename = undefined;
    }
    return {
      ok: true,
      url: linkUrl,
      referer: pageUrl,
      filename,
      source: "Chrome Menu",
    };
  }

  if (pageUrl) {
    return {
      ok: true,
      url: pageUrl,
      referer: pageUrl,
      filename: undefined,
      source: "Chrome Menu",
    };
  }

  return {
    ok: false,
    error: "No downloadable HTTP(S) link, image, or media URL found here.",
  };
}

export const STREAM_TTL_MS = 30 * 60 * 1000;
export const MIN_PROGRESSIVE_VIDEO_BYTES = 512 * 1024;

const HLS_MIME_TYPES = new Set([
  "application/vnd.apple.mpegurl",
  "application/x-mpegurl",
  "audio/mpegurl",
  "audio/x-mpegurl",
  "vnd.apple.mpegurl",
]);

const DASH_MIME_TYPES = new Set(["application/dash+xml"]);

const IGNORED_STREAM_SEGMENT_EXTENSIONS = new Set([
  ".ts",
  ".m4s",
  ".cmfv",
  ".cmfa",
  ".vtt",
  ".srt",
  ".key",
  ".jpg",
  ".jpeg",
  ".png",
  ".webp",
  ".gif",
]);

const IGNORED_STREAM_MIME_TYPES = new Set([
  "video/mp2t",
  "video/iso.segment",
  "audio/iso.segment",
]);

const DIRECT_VIDEO_STREAM_EXTENSIONS = new Set([
  ".mp4",
  ".webm",
  ".mkv",
  ".m4v",
  ".mov",
]);

function parseContentRangeTotal(headerValue) {
  if (!headerValue || typeof headerValue !== "string") return -1;
  const match = headerValue.match(/\/(\d+)\s*$/);
  if (!match?.[1]) return -1;
  const parsed = Number.parseInt(match[1], 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : -1;
}

function detectQualityHint(rawUrl) {
  const lower = String(rawUrl || "").toLowerCase();
  if (/(?:^|[^0-9])(2160p|4k)(?:[^0-9a-z]|$)/i.test(lower)) return "4K";
  if (/(?:^|[^0-9])1440p(?:[^0-9a-z]|$)/i.test(lower)) return "1440p";
  if (/(?:^|[^0-9])1080p(?:[^0-9a-z]|$)/i.test(lower)) return "1080p";
  if (/(?:^|[^0-9])720p(?:[^0-9a-z]|$)/i.test(lower)) return "720p";
  if (/(?:^|[^0-9])480p(?:[^0-9a-z]|$)/i.test(lower)) return "480p";
  if (/(?:^|[^0-9])360p(?:[^0-9a-z]|$)/i.test(lower)) return "360p";
  if (/(?:^|[/_-])(master|manifest|playlist)(?:[._/-]|$)/i.test(lower)) return "Master";
  return "";
}

/**
 * Passively detects HLS (`.m3u8`), DASH (`.mpd`), and progressive video streams (`.mp4`/`.webm`)
 * from `chrome.webRequest.onHeadersReceived` so Kestrel can download embedded videos on any
 * non-DRM website via `yt-dlp` + FFmpeg.
 */
export function extractDetectedStream(details, now = Date.now()) {
  const url = typeof details?.url === "string" ? details.url : "";
  const tabId = typeof details?.tabId === "number" ? details.tabId : -1;
  if (tabId < 0 || !isHttpUrl(url) || isLoopbackUrl(url)) {
    return null;
  }
  if (typeof details?.statusCode === "number" && (details.statusCode < 200 || details.statusCode >= 300)) {
    return null;
  }

  let parsedUrl;
  try {
    parsedUrl = new URL(url);
  } catch {
    return null;
  }

  const host = parsedUrl.hostname.toLowerCase();
  const pathLower = parsedUrl.pathname.toLowerCase();

  // Skip YouTube/GoogleVideo split adaptive chunks (yt-dlp handles the YouTube tab URL directly).
  if (host.endsWith("googlevideo.com") || pathLower.includes("/videoplayback")) {
    return null;
  }

  const headers = Array.isArray(details?.responseHeaders) ? details.responseHeaders : [];
  let contentType = "";
  let contentLengthRaw = "";
  let contentRange = "";
  for (const header of headers) {
    const name = typeof header?.name === "string" ? header.name.toLowerCase() : "";
    const value = typeof header?.value === "string" ? header.value : "";
    if (name === "content-type") {
      contentType = value;
    } else if (name === "content-length") {
      contentLengthRaw = value;
    } else if (name === "content-range") {
      contentRange = value;
    }
  }

  const mime = normalizeMime(contentType);
  const ext = extractExtension(pathLower);
  if (IGNORED_STREAM_SEGMENT_EXTENSIONS.has(ext) || IGNORED_STREAM_MIME_TYPES.has(mime)) {
    return null;
  }

  const rangeTotal = parseContentRangeTotal(contentRange);
  const lenNum = Number.parseInt(contentLengthRaw, 10);
  const contentLength =
    rangeTotal > 0 ? rangeTotal : Number.isFinite(lenNum) && lenNum > 0 ? lenNum : -1;

  const isHls = ext === ".m3u8" || ext === ".m3u" || HLS_MIME_TYPES.has(mime);
  const isDash = ext === ".mpd" || pathLower.endsWith(".ism/manifest") || DASH_MIME_TYPES.has(mime);
  const isProgressiveVideo =
    !isHls &&
    !isDash &&
    (DIRECT_VIDEO_STREAM_EXTENSIONS.has(ext) || (mime.startsWith("video/") && !IGNORED_STREAM_MIME_TYPES.has(mime)));

  if (!isHls && !isDash && !isProgressiveVideo) {
    return null;
  }

  if (isProgressiveVideo && contentLength > 0 && contentLength < MIN_PROGRESSIVE_VIDEO_BYTES) {
    return null;
  }

  let filename = "";
  try {
    filename = extractBaseFilename(decodeURIComponent(parsedUrl.pathname)) || "";
  } catch {
    filename = extractBaseFilename(parsedUrl.pathname) || "";
  }

  const qualityHint = detectQualityHint(url);
  const kind = isHls ? "hls" : isDash ? "dash" : "video";
  const formatLabel = isHls
    ? "HLS"
    : isDash
      ? "DASH"
      : ext
        ? ext.slice(1).toUpperCase()
        : "VIDEO";
  const priority =
    isHls && qualityHint === "Master"
      ? 4
      : isDash
        ? 3
        : isHls
          ? 2
          : 1;

  return {
    url,
    tabId,
    kind,
    formatLabel,
    qualityHint,
    host,
    filename: filename || `${host}-${kind}`,
    contentLength,
    priority,
    recordedAt: now,
  };
}

export function mergeTabStreams(existingList, incoming, maxItems = 10, now = Date.now()) {
  const base = Array.isArray(existingList) ? existingList : [];
  const filtered = base.filter(
    (item) =>
      item &&
      item.url !== incoming.url &&
      now - (item.recordedAt || 0) <= STREAM_TTL_MS,
  );
  filtered.push(incoming);
  filtered.sort((a, b) => {
    if ((b.priority || 0) !== (a.priority || 0)) {
      return (b.priority || 0) - (a.priority || 0);
    }
    return (b.recordedAt || 0) - (a.recordedAt || 0);
  });
  return filtered.slice(0, maxItems);
}

export function buildSniffedStreamFilename(stream, tabTitle) {
  const cleanTitle = String(tabTitle || "")
    .replace(/[<>:"/\\|?*\u0000-\u001F]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 96);

  if (stream?.kind === "hls" || stream?.kind === "dash") {
    if (cleanTitle) {
      return `${cleanTitle}.mp4`;
    }
    const stem = String(stream?.filename || "stream").replace(/\.(m3u8|m3u|mpd)$/i, "").trim();
    return `${stem || "stream"}.mp4`;
  }

  const ext = extractExtension(stream?.filename) || ".mp4";
  const rawName = extractBaseFilename(stream?.filename) || "";
  const isGeneric = /^(video|media|stream|index|play|chunk|\d+)(\.[a-z0-9]+)?$/i.test(rawName);
  if (rawName && !isGeneric) {
    return rawName;
  }
  if (cleanTitle) {
    return `${cleanTitle}${ext}`;
  }
  return rawName || `video${ext}`;
}
