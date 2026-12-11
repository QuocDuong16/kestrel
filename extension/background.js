import {
  DEFAULT_SETTINGS,
  evaluateDownloadIntercept,
  extractBaseFilename,
  isHttpUrl,
} from "./intercept-rules.js";

const HANDOFF_TIMEOUT_MS = 3500;
const HEALTH_TIMEOUT_MS = 800;

async function getSettings() {
  const stored = await chrome.storage.local.get(DEFAULT_SETTINGS);
  return { ...DEFAULT_SETTINGS, ...stored };
}

async function recordLastStatus(text) {
  try {
    await chrome.storage.local.set({
      lastInterceptStatus: text,
      lastInterceptAt: Date.now(),
    });
  } catch {
    // Ignore storage quota / transient errors.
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

/**
 * Intercept downloads at `onDeterminingFilename` rather than `onCreated`:
 * - Redirects (`finalUrl`), `Content-Disposition` filename (`.zip`, `.exe`, etc.),
 *   and `fileSize` are already resolved.
 * - Returning `true` holds Chrome from finalizing the file while we hand it off to
 *   Kestrel's Dynamic Island, eliminating race conditions on fast ZIP downloads.
 */
chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
  let suggested = false;
  const finishSuggest = () => {
    if (!suggested) {
      suggested = true;
      try {
        suggest();
      } catch {
        // Download was already cancelled or cleared.
      }
    }
  };

  (async () => {
    const settings = await getSettings();
    const decision = evaluateDownloadIntercept(item, settings);

    if (!decision.intercept) {
      if (decision.reason === "blob-url") {
        await recordLastStatus(
          `Chrome kept browser-generated file (${extractBaseFilename(item.filename) || "blob"})`,
        );
      }
      finishSuggest();
      return;
    }

    const downloadUrl = item.finalUrl || item.url;
    const filename = extractBaseFilename(item.filename);

    // Pause Chrome's download immediately so fast small files (like .zip archives)
    // do not finish saving to disk while we hand off to Kestrel.
    let paused = false;
    try {
      await chrome.downloads.pause(item.id);
      paused = true;
    } catch {
      // Some downloads cannot be paused before first byte; continue handoff.
    }

    const cookies = await buildCookieHeader(downloadUrl);
    const result = await handoffToKestrel(
      settings,
      {
        url: downloadUrl,
        filename,
        fileSizeBytes: decision.fileSizeBytes,
        cookies,
        referer: item.referrer || undefined,
        userAgent: navigator.userAgent,
        source: "Chrome",
      },
      "/api/v1/intercept",
    );

    if (result.ok) {
      try {
        await chrome.downloads.cancel(item.id);
        await chrome.downloads.erase({ id: item.id });
      } catch {
        // Download may have already been cancelled.
      }
      await recordLastStatus(`Sent to Island: ${filename || downloadUrl}`);
      finishSuggest();
      return;
    }

    // Kestrel is offline or rejected the token — seamlessly fall back to Chrome.
    if (paused) {
      try {
        await chrome.downloads.resume(item.id);
      } catch {
        // Ignore if Chrome already resumed or completed.
      }
    }
    await recordLastStatus(
      `Fallback to Chrome (${result.error || "Kestrel offline"})`,
    );
    finishSuggest();
  })().catch(() => {
    finishSuggest();
  });

  return true;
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
