const DEFAULT_SETTINGS = {
  enabled: true,
  minSizeMb: 5,
  interceptUnknownSize: true,
  serverUrl: "http://127.0.0.1:47921",
  token: "",
};

const IGNORED_UNKNOWN_SIZE_EXTENSIONS = new Set([
  ".html",
  ".htm",
  ".txt",
  ".json",
  ".xml",
  ".svg",
  ".ico",
  ".crx",
]);

const HEALTH_TIMEOUT_MS = 800;
const HANDOFF_TIMEOUT_MS = 4000;

async function getSettings() {
  const stored = await chrome.storage.local.get(DEFAULT_SETTINGS);
  return { ...DEFAULT_SETTINGS, ...stored };
}

function isHttpUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

async function isKestrelRunning(serverUrl) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);
  try {
    const res = await fetch(`${serverUrl.replace(/\/$/, "")}/health`, {
      method: "GET",
      signal: controller.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function buildCookieHeader(targetUrl) {
  try {
    const cookies = await chrome.cookies.getAll({ url: targetUrl });
    if (!cookies || cookies.length === 0) return undefined;
    return cookies.map((c) => `${c.name}=${c.value}`).join("; ");
  } catch {
    return undefined;
  }
}

async function handoffToKestrel(settings, payload, endpoint = "/api/v1/intercept") {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HANDOFF_TIMEOUT_MS);
  try {
    const res = await fetch(
      `${settings.serverUrl.replace(/\/$/, "")}${endpoint}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${settings.token}`,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      },
    );
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({}));
      return { ok: false, error: errBody.error || `HTTP ${res.status}` };
    }
    const item = await res.json().catch(() => null);
    return { ok: true, item };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  } finally {
    clearTimeout(timer);
  }
}

function extractBaseFilename(rawPath) {
  if (!rawPath || typeof rawPath !== "string") return undefined;
  const parts = rawPath.split(/[/\\]/);
  const last = parts[parts.length - 1]?.trim();
  return last || undefined;
}

function extractExtension(nameOrPath) {
  if (!nameOrPath || typeof nameOrPath !== "string") return "";
  const base = nameOrPath.split(/[/\\]/).pop() || "";
  const dotIdx = base.lastIndexOf(".");
  if (dotIdx <= 0 || dotIdx === base.length - 1) return "";
  return base.slice(dotIdx).toLowerCase();
}

function hasIgnoredUnknownSizeExtension(downloadUrl, rawFilename) {
  const filenameExt = extractExtension(rawFilename);
  if (filenameExt && IGNORED_UNKNOWN_SIZE_EXTENSIONS.has(filenameExt)) {
    return true;
  }
  try {
    const pathnameExt = extractExtension(new URL(downloadUrl).pathname);
    if (pathnameExt && IGNORED_UNKNOWN_SIZE_EXTENSIONS.has(pathnameExt)) {
      return true;
    }
  } catch {
    // Ignore malformed URL edge cases.
  }
  return false;
}

chrome.downloads.onCreated.addListener(async (item) => {
  const settings = await getSettings();
  if (!settings.enabled || !settings.token) {
    return;
  }

  const downloadUrl = item.finalUrl || item.url;
  if (!isHttpUrl(downloadUrl)) {
    return;
  }

  const minBytes = Math.max(0, Number(settings.minSizeMb) || 0) * 1024 * 1024;
  const fileSize = typeof item.fileSize === "number" ? item.fileSize : -1;

  if (fileSize >= 0 && fileSize < minBytes) {
    return;
  }
  if (fileSize < 0) {
    if (!settings.interceptUnknownSize && minBytes > 0) {
      return;
    }
    if (hasIgnoredUnknownSizeExtension(downloadUrl, item.filename)) {
      return;
    }
  }

  // Fast check: if Kestrel desktop app is not running, let Chrome download normally.
  const alive = await isKestrelRunning(settings.serverUrl);
  if (!alive) {
    return;
  }

  const cookies = await buildCookieHeader(downloadUrl);
  const result = await handoffToKestrel(
    settings,
    {
      url: downloadUrl,
      filename: extractBaseFilename(item.filename),
      fileSizeBytes: fileSize > 0 ? fileSize : undefined,
      cookies,
      referer: item.referrer || undefined,
      userAgent: navigator.userAgent,
      source: "Chrome",
    },
    "/api/v1/intercept",
  );

  // Only cancel Chrome's download after Kestrel confirms handoff.
  if (result.ok) {
    try {
      await chrome.downloads.cancel(item.id);
      await chrome.downloads.erase({ id: item.id });
    } catch {
      // Download may have already completed or been cleared.
    }
  }
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "kestrel:send-url") {
    (async () => {
      const settings = await getSettings();
      if (!settings.token) {
        sendResponse({ ok: false, error: "Connect Kestrel token first." });
        return;
      }
      if (!isHttpUrl(message.url)) {
        sendResponse({ ok: false, error: "Active tab is not an HTTP(S) URL." });
        return;
      }
      const alive = await isKestrelRunning(settings.serverUrl);
      if (!alive) {
        sendResponse({ ok: false, error: "Kestrel desktop app is not running." });
        return;
      }
      const cookies = await buildCookieHeader(message.url);
      const res = await handoffToKestrel(
        settings,
        {
          url: message.url,
          cookies,
          referer: message.url,
          userAgent: navigator.userAgent,
          source: "Chrome",
        },
        "/api/v1/intercept",
      );
      sendResponse(res);
    })();
    return true;
  }
  return false;
});

const MEDIA_HOSTS = [
  "youtube.com",
  "youtu.be",
  "music.youtube.com",
  "tiktok.com",
  "facebook.com",
  "fb.watch",
  "instagram.com",
  "vimeo.com",
  "twitch.tv",
  "bilibili.com",
  "soundcloud.com",
  "dailymotion.com",
  "x.com",
  "twitter.com",
];

function isKnownMediaHost(rawUrl) {
  if (!isHttpUrl(rawUrl)) return false;
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return MEDIA_HOSTS.some((domain) => host === domain || host.endsWith(`.${domain}`));
  } catch {
    return false;
  }
}

async function reportMediaTabToKestrel(payload) {
  const settings = await getSettings();
  if (!settings.token) return;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1000);
  try {
    await fetch(`${settings.serverUrl.replace(/\/$/, "")}/api/v1/media-tab`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${settings.token}`,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
  } catch {
    // Ignore silently when Kestrel desktop app is not running.
  } finally {
    clearTimeout(timer);
  }
}

async function syncTabIfMedia(tab) {
  if (!tab || typeof tab.id !== "number" || !isHttpUrl(tab.url)) {
    return;
  }
  if (!tab.audible && !isKnownMediaHost(tab.url)) {
    return;
  }
  const cookies = await buildCookieHeader(tab.url);
  await reportMediaTabToKestrel({
    tabId: tab.id,
    url: tab.url,
    title: tab.title || "",
    audible: Boolean(tab.audible),
    cookies,
    userAgent: navigator.userAgent,
    removed: false,
  });
}

chrome.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
  if (
    changeInfo.audible !== undefined ||
    changeInfo.title !== undefined ||
    changeInfo.url !== undefined ||
    changeInfo.status === "complete"
  ) {
    void syncTabIfMedia(tab);
  }
});

chrome.tabs.onActivated.addListener(({ tabId }) => {
  void chrome.tabs
    .get(tabId)
    .then((tab) => syncTabIfMedia(tab))
    .catch(() => {});
});

chrome.tabs.onRemoved.addListener((tabId) => {
  void reportMediaTabToKestrel({
    tabId,
    url: "",
    title: "",
    audible: false,
    removed: true,
  });
});
