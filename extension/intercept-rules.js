export const DEFAULT_SETTINGS = {
  enabled: true,
  minSizeMb: 1,
  interceptUnknownSize: true,
  alwaysInterceptKnownTypes: true,
  interceptAllDownloads: false,
  serverUrl: "http://127.0.0.1:47921",
  token: "",
};

export const BLOB_HINT_TTL_MS = 120_000;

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
