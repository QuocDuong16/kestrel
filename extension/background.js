import {
  BLOB_HINT_TTL_MS,
  CONTEXT_MENU_ITEM_ID,
  CONTEXT_MENU_PAGE_ID,
  DEFAULT_SETTINGS,
  REQUEST_AUTH_TTL_MS,
  STREAM_TTL_MS,
  buildSniffedStreamFilename,
  evaluateDownloadIntercept,
  extractBaseFilename,
  extractDetectedStream,
  extractOrigin,
  extractRequestAuthHeaders,
  extractWebRequestCandidate,
  isBrowserOnlyEphemeralDownload,
  isHttpUrl,
  lookupCapturedRequestHeaders,
  mergeCookieHeaders,
  mergeTabStreams,
  resolveBlobUpstreamCandidate,
  resolveContextMenuTarget,
} from "./intercept-rules.js";

const HANDOFF_TIMEOUT_MS = 3500;
const HEALTH_TIMEOUT_MS = 900;
const WS_PING_INTERVAL_MS = 20_000;
const MAX_CANDIDATES = 60;
const MAX_REQUEST_AUTH_ENTRIES = 80;
const BROWSER_HANDOFF_TTL_MS = 10 * 60 * 1000;
const MAX_BROWSER_HANDOFFS = 40;
const SESSION_CANDIDATES_KEY = "kestrelRecentDownloadCandidates";
const SESSION_STREAMS_KEY = "kestrelDetectedStreamsByTab";
const SESSION_HANDOFFS_KEY = "kestrelPendingBrowserHandoffs";
const HEALTH_ALARM_NAME = "kestrel-health-badge";

let cachedSettings = null;
let recentCandidates = [];
let sessionCandidatesLoaded = false;
// Ephemeral in-memory ring buffer only (never persisted to chrome.storage).
let recentRequestAuth = [];
let pendingBrowserHandoffs = new Map();
let sessionHandoffsLoaded = false;
let tabStreams = new Map();
let sessionStreamsLoaded = false;
let badgeFlashTimer = null;
let bridgeWs = null;
let bridgeWsUrl = "";
let bridgeWsPingTimer = null;

async function hydrateSettings() {
  const stored = await chrome.storage.local.get(DEFAULT_SETTINGS);
  cachedSettings = { ...DEFAULT_SETTINGS, ...stored };
  return cachedSettings;
}

async function getSettings() {
  if (cachedSettings) {
    return cachedSettings;
  }
  return hydrateSettings();
}

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== "local") return;
  if (!cachedSettings) {
    void hydrateSettings().then(() => refreshConnectionBadge());
    return;
  }
  let settingsChanged = false;
  for (const key of Object.keys(DEFAULT_SETTINGS)) {
    if (key in changes) {
      cachedSettings[key] = changes[key].newValue;
      settingsChanged = true;
    }
  }
  if (settingsChanged) {
    void refreshConnectionBadge();
  }
});

function pruneCandidates(list, now = Date.now()) {
  return list
    .filter((entry) => entry && now - (entry.recordedAt || 0) <= BLOB_HINT_TTL_MS)
    .slice(-MAX_CANDIDATES);
}

async function loadCandidates() {
  const now = Date.now();
  if (!sessionCandidatesLoaded && chrome.storage?.session) {
    sessionCandidatesLoaded = true;
    try {
      const stored = await chrome.storage.session.get(SESSION_CANDIDATES_KEY);
      const fromSession = Array.isArray(stored?.[SESSION_CANDIDATES_KEY])
        ? stored[SESSION_CANDIDATES_KEY]
        : [];
      if (fromSession.length > 0) {
        const merged = [...fromSession, ...recentCandidates];
        const byUrl = new Map();
        for (const item of merged) {
          if (item?.url) {
            byUrl.set(item.url, item);
          }
        }
        recentCandidates = pruneCandidates(Array.from(byUrl.values()), now);
      }
    } catch {
      // Ignore session storage errors on older Chromium builds.
    }
  }
  recentCandidates = pruneCandidates(recentCandidates, now);
  return recentCandidates;
}

function recordCandidate(candidate) {
  const now = Date.now();
  recentCandidates = pruneCandidates(
    [...recentCandidates.filter((c) => c.url !== candidate.url), candidate],
    now,
  );
  if (chrome.storage?.session) {
    void chrome.storage.session
      .set({ [SESSION_CANDIDATES_KEY]: recentCandidates })
      .catch(() => {});
  }
}

async function loadTabStreamsMap() {
  const now = Date.now();
  if (!sessionStreamsLoaded && chrome.storage?.session) {
    sessionStreamsLoaded = true;
    try {
      const stored = await chrome.storage.session.get(SESSION_STREAMS_KEY);
      const rawObj = stored?.[SESSION_STREAMS_KEY];
      if (rawObj && typeof rawObj === "object") {
        for (const [key, list] of Object.entries(rawObj)) {
          const id = Number.parseInt(key, 10);
          if (!Number.isFinite(id) || !Array.isArray(list)) continue;
          const fresh = list.filter(
            (s) => s && now - (s.recordedAt || 0) <= STREAM_TTL_MS,
          );
          if (fresh.length > 0 && !tabStreams.has(id)) {
            tabStreams.set(id, fresh);
          }
        }
      }
    } catch {
      // Ignore session storage errors on older Chromium builds.
    }
  }
  return tabStreams;
}

function persistTabStreamsMap() {
  if (!chrome.storage?.session) return;
  const serialized = {};
  for (const [tabId, list] of tabStreams.entries()) {
    if (Array.isArray(list) && list.length > 0) {
      serialized[String(tabId)] = list;
    }
  }
  void chrome.storage.session
    .set({ [SESSION_STREAMS_KEY]: serialized })
    .catch(() => {});
}

function updateTabStreamBadge(tabId) {
  if (!chrome.action || typeof tabId !== "number" || tabId < 0) return;
  const list = tabStreams.get(tabId) || [];
  try {
    if (list.length > 0) {
      void chrome.action.setBadgeText({ tabId, text: String(list.length) });
      void chrome.action.setBadgeBackgroundColor({ tabId, color: "#2A5EA8" });
      void chrome.action.setTitle({
        tabId,
        title: `Kestrel — ${list.length} downloadable video stream${list.length > 1 ? "s" : ""} detected on this tab`,
      });
    } else {
      void chrome.action.setBadgeText({ tabId, text: "" });
    }
  } catch {
    // Tab may have closed before badge update completed.
  }
}

function notifyTabStreams(tabId, streams) {
  if (!chrome.tabs?.sendMessage || typeof tabId !== "number" || tabId < 0) {
    return;
  }
  try {
    void chrome.tabs
      .sendMessage(tabId, {
        type: "kestrel:tab-streams-updated",
        streams: Array.isArray(streams) ? streams : [],
      })
      ?.catch(() => {});
  } catch {
    // Ignore tabs where content script cannot run (chrome://, PDF viewer, etc.).
  }
}

function recordDetectedStream(stream) {
  const existing = tabStreams.get(stream.tabId) || [];
  const merged = mergeTabStreams(existing, stream, 10);
  tabStreams.set(stream.tabId, merged);
  persistTabStreamsMap();
  updateTabStreamBadge(stream.tabId);
  notifyTabStreams(stream.tabId, merged);
}

function clearStreamsForTab(tabId) {
  if (typeof tabId !== "number" || tabId < 0) return;
  if (tabStreams.delete(tabId)) {
    persistTabStreamsMap();
  }
  updateTabStreamBadge(tabId);
  notifyTabStreams(tabId, []);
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

function setToolbarBadge(text, color, title) {
  if (!chrome.action) return;
  try {
    void chrome.action.setBadgeText({ text });
    if (color) {
      void chrome.action.setBadgeBackgroundColor({ color });
    }
    if (title) {
      void chrome.action.setTitle({ title });
    }
  } catch {
    // Ignore transient action errors.
  }
}

function flashSuccessBadge(filename) {
  if (badgeFlashTimer !== null) {
    clearTimeout(badgeFlashTimer);
  }
  setToolbarBadge(
    "✓",
    "#10B981",
    `Kestrel intercepted: ${filename || "download"}`,
  );
  badgeFlashTimer = setTimeout(() => {
    badgeFlashTimer = null;
    void refreshConnectionBadge();
  }, 2200);
}

async function checkBridgeHealth(settings) {
  const base = (settings.serverUrl || DEFAULT_SETTINGS.serverUrl).replace(/\/$/, "");
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);
  try {
    const res = await fetch(`${base}/health`, {
      method: "GET",
      signal: controller.signal,
    });
    if (!res.ok) return { state: "offline" };
    if (!settings.token) return { state: "no-token" };
    const authRes = await fetch(`${base}/api/v1/downloads`, {
      method: "GET",
      headers: { Authorization: `Bearer ${settings.token}` },
      signal: controller.signal,
    });
    if (authRes.status === 401) return { state: "bad-token" };
    return authRes.ok ? { state: "connected" } : { state: "offline" };
  } catch {
    return { state: "offline" };
  } finally {
    clearTimeout(timer);
  }
}

async function refreshConnectionBadge() {
  const settings = await getSettings();
  if (!settings.enabled) {
    setToolbarBadge("II", "#D97706", "Kestrel Download Bridge — Interception paused");
    return;
  }
  if (!settings.token) {
    setToolbarBadge("!", "#DC2626", "Kestrel Download Bridge — Token needed (click to connect)");
    return;
  }
  const health = await checkBridgeHealth(settings);
  if (health.state === "connected") {
    setToolbarBadge("", "#10B981", "Kestrel Download Bridge — Connected & intercepting");
    void ensureBridgeWebSocket(settings);
  } else if (health.state === "bad-token") {
    closeBridgeWebSocket();
    setToolbarBadge("!", "#DC2626", "Kestrel Download Bridge — Invalid token (paste fresh token)");
  } else {
    closeBridgeWebSocket();
    setToolbarBadge("OFF", "#64748B", "Kestrel Download Bridge — Desktop app offline");
  }
}

function closeBridgeWebSocket() {
  if (bridgeWsPingTimer !== null) {
    clearInterval(bridgeWsPingTimer);
    bridgeWsPingTimer = null;
  }
  if (bridgeWs) {
    try {
      bridgeWs.close();
    } catch {
      // Ignore close errors.
    }
    bridgeWs = null;
    bridgeWsUrl = "";
  }
}

function normalizeMediaTitle(raw) {
  return String(raw || "")
    .replace(/^\(\d+\)\s*/, "")
    .replace(/\s*[-–|]\s*(YouTube|Twitch|Kick|Facebook)\s*$/i, "")
    .trim()
    .toLowerCase();
}

async function sendSeekToLiveToTab(tabId) {
  try {
    const res = await chrome.tabs.sendMessage(tabId, {
      type: "kestrel:seek-to-live",
    });
    return res?.ok ? { ok: true } : { ok: false, message: res?.message };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : String(err),
    };
  }
}

async function handleSeekToLiveCommand(cmd) {
  const candidates = [];
  const seenIds = new Set();
  const pushCandidate = (tab) => {
    if (tab && typeof tab.id === "number" && !seenIds.has(tab.id) && isHttpUrl(tab.url)) {
      seenIds.add(tab.id);
      candidates.push(tab);
    }
  };

  if (typeof cmd.tabId === "number") {
    try {
      const exactTab = await chrome.tabs.get(cmd.tabId);
      pushCandidate(exactTab);
    } catch {
      // Tab may have been closed; fall through to tab query.
    }
  }

  try {
    const allTabs = await chrome.tabs.query({});
    const wantedTitle = normalizeMediaTitle(cmd.title);
    const scored = [];
    for (const tab of allTabs) {
      if (!tab || typeof tab.id !== "number" || seenIds.has(tab.id) || !isHttpUrl(tab.url)) {
        continue;
      }
      const tabTitle = normalizeMediaTitle(tab.title);
      const urlLower = tab.url.toLowerCase();
      const isYouTube =
        urlLower.includes("youtube.com/watch") ||
        urlLower.includes("youtube.com/live") ||
        urlLower.includes("youtu.be/");
      const isMediaHost = isYouTube || isKnownMediaHost(tab.url);

      let score = 0;
      if (wantedTitle && tabTitle) {
        if (tabTitle === wantedTitle) score += 100;
        else if (tabTitle.includes(wantedTitle) || wantedTitle.includes(tabTitle)) score += 70;
      }
      if (tab.audible) score += 40;
      if (isYouTube) score += 25;
      else if (isMediaHost) score += 15;
      if (tab.active) score += 5;

      if (score >= 25) {
        scored.push({ tab, score });
      }
    }
    scored.sort((a, b) => b.score - a.score);
    for (const entry of scored.slice(0, 4)) {
      pushCandidate(entry.tab);
    }
  } catch {
    // Ignore query errors.
  }

  let lastError = "No matching browser livestream tab found.";
  for (const tab of candidates) {
    const res = await sendSeekToLiveToTab(tab.id);
    if (res.ok) {
      return { ok: true };
    }
    if (res.message) {
      lastError = res.message;
    }
  }
  return { ok: false, message: lastError };
}

async function ensureBridgeWebSocket(explicitSettings = null) {
  const settings = explicitSettings || (await getSettings());
  if (!settings?.token) {
    closeBridgeWebSocket();
    return;
  }
  const base = (settings.serverUrl || DEFAULT_SETTINGS.serverUrl)
    .replace(/\/$/, "")
    .replace(/^http:/i, "ws:")
    .replace(/^https:/i, "wss:");
  const targetUrl = `${base}/ws?token=${encodeURIComponent(settings.token)}`;

  if (
    bridgeWs &&
    bridgeWsUrl === targetUrl &&
    (bridgeWs.readyState === WebSocket.OPEN ||
      bridgeWs.readyState === WebSocket.CONNECTING)
  ) {
    return;
  }

  closeBridgeWebSocket();
  try {
    const ws = new WebSocket(targetUrl);
    bridgeWs = ws;
    bridgeWsUrl = targetUrl;

    ws.onopen = () => {
      if (bridgeWs !== ws) return;
      if (bridgeWsPingTimer !== null) clearInterval(bridgeWsPingTimer);
      bridgeWsPingTimer = setInterval(() => {
        if (bridgeWs === ws && ws.readyState === WebSocket.OPEN) {
          try {
            ws.send(JSON.stringify({ type: "kestrel:ping" }));
          } catch {
            // Ignore transient send errors.
          }
        }
      }, WS_PING_INTERVAL_MS);
    };

    ws.onmessage = (event) => {
      if (bridgeWs !== ws || typeof event.data !== "string") return;
      let msg;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }
      if (msg?.type === "kestrel:media-seek-to-live" && msg.requestId) {
        void handleSeekToLiveCommand(msg).then((result) => {
          if (bridgeWs === ws && ws.readyState === WebSocket.OPEN) {
            try {
              ws.send(
                JSON.stringify({
                  type: "kestrel:command-ack",
                  requestId: msg.requestId,
                  ok: Boolean(result.ok),
                  message: result.message || null,
                }),
              );
            } catch {
              // Ignore send error on closing socket.
            }
          }
        });
      }
    };

    ws.onclose = () => {
      if (bridgeWs === ws) {
        if (bridgeWsPingTimer !== null) {
          clearInterval(bridgeWsPingTimer);
          bridgeWsPingTimer = null;
        }
        bridgeWs = null;
        bridgeWsUrl = "";
      }
    };

    ws.onerror = () => {
      // onclose will clean up cleanly.
    };
  } catch {
    bridgeWs = null;
    bridgeWsUrl = "";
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

function sameRegistrableBase(urlA, urlB) {
  try {
    const a = new URL(urlA).hostname.toLowerCase().split(".").slice(-2).join(".");
    const b = new URL(urlB).hostname.toLowerCase().split(".").slice(-2).join(".");
    return Boolean(a && b && a === b);
  } catch {
    return false;
  }
}

function persistBrowserHandoffs() {
  if (!chrome.storage?.session) return;
  const serialized = {};
  for (const [id, entry] of pendingBrowserHandoffs.entries()) {
    serialized[String(id)] = entry;
  }
  void chrome.storage.session
    .set({ [SESSION_HANDOFFS_KEY]: serialized })
    .catch(() => {});
}

async function loadBrowserHandoffs() {
  const now = Date.now();
  if (!sessionHandoffsLoaded && chrome.storage?.session) {
    sessionHandoffsLoaded = true;
    try {
      const stored = await chrome.storage.session.get(SESSION_HANDOFFS_KEY);
      const rawObj = stored?.[SESSION_HANDOFFS_KEY];
      if (rawObj && typeof rawObj === "object") {
        for (const [key, entry] of Object.entries(rawObj)) {
          const id = Number.parseInt(key, 10);
          if (
            Number.isFinite(id) &&
            entry &&
            now - (entry.recordedAt || 0) <= BROWSER_HANDOFF_TTL_MS &&
            !pendingBrowserHandoffs.has(id)
          ) {
            pendingBrowserHandoffs.set(id, entry);
          }
        }
      }
    } catch {
      // Ignore session storage errors on older Chromium builds.
    }
  }
  for (const [id, entry] of pendingBrowserHandoffs.entries()) {
    if (!entry || now - (entry.recordedAt || 0) > BROWSER_HANDOFF_TTL_MS) {
      pendingBrowserHandoffs.delete(id);
    }
  }
  return pendingBrowserHandoffs;
}

async function trackBrowserHandoff(downloadId, entry) {
  if (typeof downloadId !== "number" || downloadId < 0) return;
  await loadBrowserHandoffs();
  pendingBrowserHandoffs.set(downloadId, {
    url: entry.url || "",
    filename: entry.filename || undefined,
    source: entry.source || "Chrome (Session)",
    recordedAt: Date.now(),
  });
  if (pendingBrowserHandoffs.size > MAX_BROWSER_HANDOFFS) {
    const oldestKey = pendingBrowserHandoffs.keys().next().value;
    if (oldestKey !== undefined) {
      pendingBrowserHandoffs.delete(oldestKey);
    }
  }
  persistBrowserHandoffs();
}

function recordRequestAuth(entry) {
  const now = Date.now();
  recentRequestAuth = [
    ...recentRequestAuth.filter(
      (item) => item && now - (item.recordedAt || 0) <= REQUEST_AUTH_TTL_MS && item.url !== entry.url,
    ),
    entry,
  ].slice(-MAX_REQUEST_AUTH_ENTRIES);
}

async function collectCookiesForUrl(url, topLevelSite) {
  if (!isHttpUrl(url)) return [];
  const byName = new Map();
  const addList = (list) => {
    if (!Array.isArray(list)) return;
    for (const c of list) {
      if (c?.name && !byName.has(c.name)) {
        byName.set(c.name, c.value ?? "");
      }
    }
  };
  try {
    addList(await chrome.cookies.getAll({ url }));
  } catch {
    // Ignore restricted URLs.
  }
  // Scope CHIPS partitioned cookie queries to the real top-level site to avoid cross-site pollution.
  if (topLevelSite && isHttpUrl(topLevelSite)) {
    try {
      const origin = new URL(topLevelSite).origin;
      addList(await chrome.cookies.getAll({ url, partitionKey: { topLevelSite: origin } }));
    } catch {
      // Older Chromium without partitionKey filter.
    }
  }
  return Array.from(byName.entries());
}

async function buildCookieHeader(targetUrl, fallbackPageUrl) {
  try {
    const merged = new Map();
    for (const [k, v] of await collectCookiesForUrl(targetUrl, fallbackPageUrl)) {
      merged.set(k, v);
    }
    if (
      fallbackPageUrl &&
      isHttpUrl(fallbackPageUrl) &&
      (merged.size === 0 || sameRegistrableBase(targetUrl, fallbackPageUrl))
    ) {
      for (const [k, v] of await collectCookiesForUrl(fallbackPageUrl, fallbackPageUrl)) {
        if (!merged.has(k)) {
          merged.set(k, v);
        }
      }
    }
    if (merged.size === 0) return undefined;
    return Array.from(merged.entries())
      .map(([k, v]) => `${k}=${v}`)
      .join("; ");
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
      return {
        ok: false,
        status: res.status,
        error: errBody.error || `HTTP ${res.status}`,
      };
    }
    const item = await res.json().catch(() => null);
    return { ok: true, status: res.status, item };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Passive MV3 webRequest sniffer: records recent downloadable HTTP(S) responses
 * (Content-Disposition attachments, installer/archive/media MIME types, known extensions)
 * so SPA `fetch() -> blob:` downloads (Microsoft Store, SharePoint, web installers) can be
 * traced back to their real upstream URL and handed off to Kestrel.
 */
if (chrome.webRequest?.onHeadersReceived) {
  const onHeadersReceived = (details) => {
    const candidate = extractWebRequestCandidate(details);
    if (candidate) {
      recordCandidate(candidate);
    }
    const stream = extractDetectedStream(details);
    if (stream) {
      recordDetectedStream(stream);
    }
  };
  try {
    chrome.webRequest.onHeadersReceived.addListener(
      onHeadersReceived,
      { urls: ["http://*/*", "https://*/*"] },
      ["responseHeaders", "extraHeaders"],
    );
  } catch {
    chrome.webRequest.onHeadersReceived.addListener(
      onHeadersReceived,
      { urls: ["http://*/*", "https://*/*"] },
      ["responseHeaders"],
    );
  }
}

if (chrome.webRequest?.onBeforeSendHeaders) {
  const onBeforeSendHeaders = (details) => {
    const auth = extractRequestAuthHeaders(details);
    if (auth) {
      recordRequestAuth(auth);
    }
  };
  try {
    chrome.webRequest.onBeforeSendHeaders.addListener(
      onBeforeSendHeaders,
      { urls: ["http://*/*", "https://*/*"] },
      ["requestHeaders", "extraHeaders"],
    );
  } catch {
    chrome.webRequest.onBeforeSendHeaders.addListener(
      onBeforeSendHeaders,
      { urls: ["http://*/*", "https://*/*"] },
      ["requestHeaders"],
    );
  }
}

/**
 * Intercept downloads at `onDeterminingFilename`:
 * - Redirects (`finalUrl`), `Content-Disposition` filename, `mime`, and `fileSize` are resolved.
 * - Immediately pauses Chrome's transfer at 0ms when settings are hydrated so fast small
 *   installers/archives (e.g. 794 KB `.exe` / 15 KB `.zip`) never finish saving to disk first.
 * - Resolves SPA `blob:` downloads (e.g. Microsoft Store installers) back to their real HTTP(S)
 *   source via the `webRequest.onHeadersReceived` ring buffer.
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

  // Hold Chrome's network transfer synchronously at 0ms when we already know Kestrel is enabled.
  const rawUrl = item.finalUrl || item.url || "";
  if (isBrowserOnlyEphemeralDownload(rawUrl)) {
    // Critical: do NOT pause or cancel single-use/session-bound exports (e.g. Gemini chat files);
    // pausing closes Chrome's active stream and breaks resume as well. Let Chrome finish, then
    // hand the saved file off to Kestrel on `chrome.downloads.onChanged` for folder sorting & toast.
    const baseName = extractBaseFilename(item.filename) || "download";
    finishSuggest();
    void (async () => {
      const settings = await getSettings();
      if (settings.enabled && settings.token) {
        await trackBrowserHandoff(item.id, {
          url: rawUrl,
          filename: extractBaseFilename(item.filename),
          source: "Chrome (Session)",
        });
      }
      await recordLastStatus(`Chrome kept session-bound download (${baseName})`);
    })();
    return;
  }
  const maybeCandidateUrl =
    typeof rawUrl === "string" &&
    (rawUrl.startsWith("http://") ||
      rawUrl.startsWith("https://") ||
      rawUrl.startsWith("blob:"));
  let earlyPausePromise = null;
  if (maybeCandidateUrl && (!cachedSettings || (cachedSettings.enabled && cachedSettings.token))) {
    earlyPausePromise = chrome.downloads
      .pause(item.id)
      .then(() => true)
      .catch(() => false);
  }

  (async () => {
    const settings = await getSettings();
    let paused = earlyPausePromise ? await earlyPausePromise : false;

    const resumeIfPaused = async () => {
      if (paused) {
        paused = false;
        try {
          await chrome.downloads.resume(item.id);
        } catch {
          // Ignore if Chrome already resumed or completed.
        }
      }
    };

    let resolvedBlobCandidate = null;
    if (typeof rawUrl === "string" && rawUrl.startsWith("blob:")) {
      const candidates = await loadCandidates();
      resolvedBlobCandidate = resolveBlobUpstreamCandidate(item, candidates);
    }

    const decision = evaluateDownloadIntercept(item, settings, resolvedBlobCandidate);

    if (!decision.intercept) {
      await resumeIfPaused();
      const baseName = extractBaseFilename(item.filename) || "download";
      if (decision.reason === "no-token") {
        setToolbarBadge("!", "#DC2626", "Kestrel — Connect token to intercept downloads");
        await recordLastStatus(`Skipped (${baseName}): Token not connected`);
      } else if (decision.reason === "disabled") {
        await recordLastStatus(`Skipped (${baseName}): Interception paused`);
      } else if (decision.reason === "blob-url") {
        if (settings.enabled && settings.token) {
          await trackBrowserHandoff(item.id, {
            url: rawUrl,
            filename: extractBaseFilename(item.filename),
            source: "Chrome (Blob)",
          });
        }
        await recordLastStatus(`Chrome kept browser-generated file (${baseName})`);
      } else if (decision.reason === "browser-ephemeral") {
        if (settings.enabled && settings.token) {
          await trackBrowserHandoff(item.id, {
            url: rawUrl,
            filename: extractBaseFilename(item.filename),
            source: "Chrome (Session)",
          });
        }
        await recordLastStatus(`Chrome kept session-bound download (${baseName})`);
      } else if (decision.reason === "below-min-size") {
        await recordLastStatus(
          `Skipped (${baseName}): Below ${settings.minSizeMb} MB threshold`,
        );
      }
      finishSuggest();
      return;
    }

    const downloadUrl = decision.downloadUrl || rawUrl;
    const filename = decision.filename || extractBaseFilename(item.filename);

    if (!paused) {
      try {
        await chrome.downloads.pause(item.id);
        paused = true;
      } catch {
        // Some downloads cannot be paused before first byte; continue handoff.
      }
    }

    const captured = lookupCapturedRequestHeaders(
      [downloadUrl, item.finalUrl, item.url],
      recentRequestAuth,
    );
    const referer =
      item.referrer ||
      captured?.referer ||
      (decision.resolvedFromBlob ? extractOrigin(rawUrl) || undefined : undefined);
    const fallbackCookies = await buildCookieHeader(downloadUrl, referer);
    const cookies = mergeCookieHeaders(captured?.cookie, fallbackCookies);

    const result = await handoffToKestrel(
      settings,
      {
        url: downloadUrl,
        filename,
        fileSizeBytes: decision.fileSizeBytes,
        cookies,
        referer,
        userAgent: navigator.userAgent,
        source: decision.resolvedFromBlob ? "Chrome (Web App)" : "Chrome",
      },
      "/api/v1/intercept",
    );

    if (result.ok) {
      let cancelled = false;
      try {
        await chrome.downloads.cancel(item.id);
        cancelled = true;
      } catch {
        // Download may have already been cancelled.
      }
      if (cancelled) {
        // Once cancelled, skip `suggest()` before `erase()` deletes `item.id` from Chrome's
        // DownloadManager (otherwise Chrome logs `Unchecked runtime.lastError: Invalid downloadId`).
        suggested = true;
        try {
          await chrome.downloads.erase({ id: item.id });
        } catch {
          // Ignore if already erased.
        }
      } else {
        finishSuggest();
      }
      flashSuccessBadge(result.item?.filename || filename);
      await recordLastStatus(
        result.item?.refreshed
          ? `Refreshed expired link & resumed: ${result.item.filename || filename || downloadUrl}`
          : decision.resolvedFromBlob
            ? `Sent to Island (traced web app): ${filename || downloadUrl}`
            : `Sent to Island: ${filename || downloadUrl}`,
      );
      return;
    }

    // Kestrel is offline or rejected the token — seamlessly fall back to Chrome.
    await resumeIfPaused();
    if (result.status === 401) {
      setToolbarBadge("!", "#DC2626", "Kestrel — Invalid token");
    } else {
      setToolbarBadge("OFF", "#64748B", "Kestrel — Desktop app offline");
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

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === "kestrel:refresh-badge") {
    void hydrateSettings()
      .then(() => refreshConnectionBadge())
      .then(() => sendResponse({ ok: true }));
    return true;
  }

  if (message?.type === "kestrel:get-my-tab-streams") {
    void (async () => {
      await loadTabStreamsMap();
      const tabId = typeof sender?.tab?.id === "number" ? sender.tab.id : -1;
      const streams = tabId >= 0 ? tabStreams.get(tabId) || [] : [];
      sendResponse({ ok: true, streams });
    })();
    return true;
  }

  if (message?.type === "kestrel:get-tab-streams") {
    void (async () => {
      await loadTabStreamsMap();
      const tabId = typeof message.tabId === "number" ? message.tabId : -1;
      const streams = tabId >= 0 ? tabStreams.get(tabId) || [] : [];
      sendResponse({ ok: true, streams });
    })();
    return true;
  }

  if (message?.type === "kestrel:clear-tab-streams") {
    const tabId = typeof message.tabId === "number" ? message.tabId : -1;
    clearStreamsForTab(tabId);
    sendResponse({ ok: true });
    return false;
  }

  if (message?.type === "kestrel:download-stream") {
    void (async () => {
      const settings = await getSettings();
      if (!settings.token) {
        sendResponse({ ok: false, error: "Connect Kestrel token first." });
        return;
      }
      const stream = message.stream;
      if (!stream || !isHttpUrl(stream.url)) {
        sendResponse({ ok: false, error: "Invalid video stream URL." });
        return;
      }
      const alive = await isKestrelRunning(settings.serverUrl);
      if (!alive) {
        sendResponse({ ok: false, error: "Kestrel desktop app is not running." });
        return;
      }
      const cookies = await buildCookieHeader(
        stream.url,
        isHttpUrl(message.pageUrl) ? message.pageUrl : undefined,
      );
      const filename = buildSniffedStreamFilename(stream, message.tabTitle);
      const res = await handoffToKestrel(
        settings,
        {
          url: stream.url,
          filename,
          fileSizeBytes:
            typeof stream.contentLength === "number" && stream.contentLength > 0
              ? stream.contentLength
              : undefined,
          cookies,
          referer: isHttpUrl(message.pageUrl) ? message.pageUrl : undefined,
          userAgent: navigator.userAgent,
          source: `Chrome ${stream.formatLabel || "Video"} Sniffer`,
        },
        "/api/v1/intercept",
      );
      if (res.ok) {
        flashSuccessBadge(filename);
        await recordLastStatus(
          res.item?.refreshed
            ? `Refreshed expired link & resumed: ${res.item.filename || filename}`
            : `Sent ${stream.formatLabel || "video"} stream to Island: ${filename}`,
        );
      }
      sendResponse(res);
    })();
    return true;
  }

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
      if (res.ok) {
        flashSuccessBadge(message.url);
      }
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
  void ensureBridgeWebSocket();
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

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (typeof changeInfo.url === "string") {
    clearStreamsForTab(tabId);
  }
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
  clearStreamsForTab(tabId);
  void reportMediaTabToKestrel({
    tabId,
    url: "",
    title: "",
    audible: false,
    removed: true,
  });
});

function registerContextMenus() {
  if (!chrome.contextMenus) return;
  const ignoreLastError = () => {
    void chrome.runtime?.lastError;
  };
  chrome.contextMenus.removeAll(() => {
    ignoreLastError();
    chrome.contextMenus.create(
      {
        id: CONTEXT_MENU_ITEM_ID,
        title: "Download with Kestrel",
        contexts: ["link", "image", "video", "audio"],
      },
      ignoreLastError,
    );
    chrome.contextMenus.create(
      {
        id: CONTEXT_MENU_PAGE_ID,
        title: "Download Page Video with Kestrel",
        contexts: ["page"],
        documentUrlPatterns: ["http://*/*", "https://*/*"],
      },
      ignoreLastError,
    );
  });
}

function ensureHealthAlarm() {
  if (!chrome.alarms) return;
  try {
    chrome.alarms.create(HEALTH_ALARM_NAME, { periodInMinutes: 1 });
  } catch {
    // Ignore if alarms unavailable.
  }
}

if (chrome.alarms?.onAlarm) {
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === HEALTH_ALARM_NAME) {
      void refreshConnectionBadge();
    }
  });
}

chrome.runtime.onInstalled.addListener(() => {
  registerContextMenus();
  ensureHealthAlarm();
  void hydrateSettings().then(() => refreshConnectionBadge());
});

chrome.runtime.onStartup.addListener(() => {
  registerContextMenus();
  ensureHealthAlarm();
  void hydrateSettings().then(() => refreshConnectionBadge());
});

if (chrome.contextMenus?.onClicked) {
  chrome.contextMenus.onClicked.addListener((info, tab) => {
    void (async () => {
      const target = resolveContextMenuTarget(info, tab);
      if (!target.ok) {
        await recordLastStatus(target.error);
        return;
      }

      const settings = await getSettings();
      if (!settings.token) {
        await recordLastStatus("Connect Kestrel token in popup before downloading.");
        return;
      }

      const alive = await isKestrelRunning(settings.serverUrl);
      if (!alive) {
        await recordLastStatus("Kestrel app is offline — launch Kestrel and retry.");
        return;
      }

      const cookies = await buildCookieHeader(target.url);
      const res = await handoffToKestrel(
        settings,
        {
          url: target.url,
          filename: target.filename,
          cookies,
          referer: target.referer,
          userAgent: navigator.userAgent,
          source: target.source,
        },
        "/api/v1/intercept",
      );

      if (res.ok) {
        flashSuccessBadge(target.filename);
        await recordLastStatus(
          `Sent to Island: ${target.filename || target.url}`,
        );
      } else {
        await recordLastStatus(
          `Right-click handoff failed (${res.error || "Kestrel rejected request"})`,
        );
      }
    })();
  });
}

if (chrome.downloads?.onChanged) {
  chrome.downloads.onChanged.addListener((delta) => {
    const nextState = delta?.state?.current;
    if (nextState !== "complete" && nextState !== "interrupted") {
      return;
    }
    void (async () => {
      const map = await loadBrowserHandoffs();
      const entry = map.get(delta.id);
      if (!entry) return;
      map.delete(delta.id);
      persistBrowserHandoffs();

      if (nextState === "interrupted") {
        return;
      }

      const settings = await getSettings();
      if (!settings.enabled || !settings.token) {
        return;
      }

      const results = await chrome.downloads.search({ id: delta.id });
      const found = Array.isArray(results) ? results[0] : null;
      if (!found?.filename) {
        return;
      }

      const res = await handoffToKestrel(
        settings,
        {
          filePath: found.filename,
          url: entry.url || found.finalUrl || found.url,
          filename: extractBaseFilename(found.filename) || entry.filename,
          fileSizeBytes: found.fileSize > 0 ? found.fileSize : undefined,
          source: entry.source,
        },
        "/api/v1/browser-complete",
      );

      if (res.ok) {
        if (res.item?.moved) {
          try {
            await chrome.downloads.erase({ id: delta.id });
          } catch {
            // Ignore if Chrome already cleared the record.
          }
        }
        const finalName =
          res.item?.item?.filename ||
          extractBaseFilename(found.filename) ||
          entry.filename ||
          "download";
        flashSuccessBadge(finalName);
        await recordLastStatus(
          res.item?.moved
            ? `Organized in Kestrel: ${finalName}`
            : `Logged in Kestrel: ${finalName}`,
        );
      }
    })();
  });
}

// Warm settings cache & sync toolbar badge whenever the MV3 service worker wakes up.
ensureHealthAlarm();
void hydrateSettings().then(() => refreshConnectionBadge());
