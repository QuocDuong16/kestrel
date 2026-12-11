export const DEFAULT_SETTINGS = {
  enabled: true,
  minSizeMb: 1,
  interceptUnknownSize: true,
  alwaysInterceptKnownTypes: true,
  serverUrl: "http://127.0.0.1:47921",
  token: "",
};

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
  ".zip",
  ".rar",
  ".7z",
  ".tar",
  ".gz",
  ".tgz",
  ".bz2",
  ".xz",
  ".zst",
  ".exe",
  ".msi",
  ".msix",
  ".dmg",
  ".pkg",
  ".deb",
  ".rpm",
  ".appimage",
  ".iso",
  ".img",
  ".apk",
  ".mp4",
  ".mkv",
  ".webm",
  ".mov",
  ".avi",
  ".mp3",
  ".flac",
  ".wav",
  ".m4a",
  ".pdf",
]);

export function isHttpUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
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
 * Decides whether Kestrel should intercept a Chrome download item.
 * Returns `{ intercept: boolean, reason: string, fileSizeBytes?: number, extension: string }`.
 */
export function evaluateDownloadIntercept(item, rawSettings) {
  const settings = { ...DEFAULT_SETTINGS, ...rawSettings };
  if (!settings.enabled) {
    return { intercept: false, reason: "disabled", extension: "" };
  }
  if (!settings.token) {
    return { intercept: false, reason: "no-token", extension: "" };
  }

  const downloadUrl = item?.finalUrl || item?.url || "";
  if (!isHttpUrl(downloadUrl)) {
    const reason =
      typeof downloadUrl === "string" && downloadUrl.startsWith("blob:")
        ? "blob-url"
        : "non-http";
    return { intercept: false, reason, extension: "" };
  }

  const extension = resolveDownloadExtension(downloadUrl, item?.filename);
  const knownSize = resolveKnownFileSize(item);
  const minBytes = Math.max(0, Number(settings.minSizeMb) || 0) * 1024 * 1024;

  // Always intercept archives, installers, and media files (e.g. .zip, .exe, .mp4)
  // even when smaller than minSizeMb, matching IDM behavior.
  if (
    settings.alwaysInterceptKnownTypes &&
    extension &&
    ALWAYS_INTERCEPT_EXTENSIONS.has(extension)
  ) {
    return {
      intercept: true,
      reason: "known-type",
      fileSizeBytes: knownSize > 0 ? knownSize : undefined,
      extension,
    };
  }

  if (knownSize > 0) {
    if (knownSize < minBytes) {
      return {
        intercept: false,
        reason: "below-min-size",
        fileSizeBytes: knownSize,
        extension,
      };
    }
    return {
      intercept: true,
      reason: "size-threshold",
      fileSizeBytes: knownSize,
      extension,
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
    reason: "unknown-size",
    fileSizeBytes: undefined,
    extension,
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
