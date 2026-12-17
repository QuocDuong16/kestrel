import { DEFAULT_SETTINGS } from "./intercept-rules.js";

const statusBadge = document.getElementById("status-badge");
const statusBadgeText = document.getElementById("status-badge-text");
const themeToggleBtn = document.getElementById("theme-toggle-btn");
const themeIconMoon = document.getElementById("theme-icon-moon");
const themeIconSun = document.getElementById("theme-icon-sun");
const enabledToggle = document.getElementById("enabled-toggle");
const floatingVideoToggle = document.getElementById("floating-video-toggle");
const allDownloadsToggle = document.getElementById("all-downloads-toggle");
const knownTypesToggle = document.getElementById("known-types-toggle");
const minSizeInput = document.getElementById("min-size-input");
const unknownSizeToggle = document.getElementById("unknown-size-toggle");
const serverUrlInput = document.getElementById("server-url-input");
const tokenInput = document.getElementById("token-input");
const pasteConnectBtn = document.getElementById("paste-connect-btn");
const saveConnectBtn = document.getElementById("save-connect-btn");
const sendTabBtn = document.getElementById("send-tab-btn");
const feedback = document.getElementById("feedback");
const streamsPanel = document.getElementById("streams-panel");
const streamsCount = document.getElementById("streams-count");
const streamsList = document.getElementById("streams-list");
const clearStreamsBtn = document.getElementById("clear-streams-btn");

let currentTheme = "light";
let activeTabInfo = null;

function formatStreamBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  }
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.round(bytes / 1024)} KB`;
}

function renderDetectedStreams(streams) {
  const list = Array.isArray(streams) ? streams : [];
  if (list.length === 0) {
    streamsPanel.hidden = true;
    streamsList.replaceChildren();
    streamsCount.textContent = "0";
    return;
  }

  streamsPanel.hidden = false;
  streamsCount.textContent = String(list.length);
  const frag = document.createDocumentFragment();

  for (const stream of list) {
    const item = document.createElement("div");
    item.className = "stream-item";

    const meta = document.createElement("div");
    meta.className = "stream-meta";

    const topLine = document.createElement("div");
    topLine.className = "stream-top";

    const fmtPill = document.createElement("span");
    fmtPill.className = `stream-pill stream-pill-${stream.kind || "video"}`;
    fmtPill.textContent = stream.formatLabel || "VIDEO";
    topLine.appendChild(fmtPill);

    if (stream.qualityHint) {
      const qual = document.createElement("span");
      qual.className = "stream-tag";
      qual.textContent = stream.qualityHint;
      topLine.appendChild(qual);
    }

    const sizeText = formatStreamBytes(stream.contentLength);
    if (sizeText) {
      const sz = document.createElement("span");
      sz.className = "stream-size";
      sz.textContent = sizeText;
      topLine.appendChild(sz);
    }

    const nameEl = document.createElement("div");
    nameEl.className = "stream-name";
    nameEl.title = stream.url;
    nameEl.textContent = stream.filename || stream.host || stream.url;

    const hostEl = document.createElement("div");
    hostEl.className = "stream-host";
    hostEl.textContent = stream.host || "";

    meta.appendChild(topLine);
    meta.appendChild(nameEl);
    meta.appendChild(hostEl);

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "stream-dl-btn";
    btn.textContent = "Download";
    btn.addEventListener("click", () => {
      btn.disabled = true;
      btn.textContent = "Sending...";
      chrome.runtime.sendMessage(
        {
          type: "kestrel:download-stream",
          stream,
          pageUrl: activeTabInfo?.url || "",
          tabTitle: activeTabInfo?.title || "",
        },
        (response) => {
          btn.disabled = false;
          btn.textContent = "Download";
          if (response?.ok) {
            setFeedback(
              `Sent ${stream.formatLabel || "video"} stream to Kestrel Island.`,
              "ok",
            );
          } else {
            setFeedback(
              response?.error || "Failed to send video stream to Kestrel.",
              "err",
            );
          }
        },
      );
    });

    item.appendChild(meta);
    item.appendChild(btn);
    frag.appendChild(item);
  }

  streamsList.replaceChildren(frag);
}

async function loadActiveTabStreams() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    activeTabInfo = tab || null;
    if (!tab || typeof tab.id !== "number") {
      renderDetectedStreams([]);
      return;
    }
    chrome.runtime.sendMessage(
      { type: "kestrel:get-tab-streams", tabId: tab.id },
      (response) => {
        if (chrome.runtime.lastError) {
          renderDetectedStreams([]);
          return;
        }
        renderDetectedStreams(response?.streams || []);
      },
    );
  } catch {
    renderDetectedStreams([]);
  }
}

function applyPopupTheme(theme) {
  currentTheme = theme === "dark" ? "dark" : "light";
  document.documentElement.dataset.theme = currentTheme;
  const isDark = currentTheme === "dark";
  themeIconMoon.hidden = isDark;
  themeIconSun.hidden = !isDark;
  themeToggleBtn.title = isDark
    ? "Switch to Twilight Light"
    : "Switch to Midnight Dark";
}

function setFeedback(text, kind = "") {
  feedback.textContent = text;
  feedback.className = `feedback ${kind ? `feedback-${kind}` : ""}`.trim();
}

function setBadge(text, style) {
  statusBadgeText.textContent = text;
  statusBadge.className = `badge badge-${style}`;
}

function parsePairingInput(raw, fallbackUrl) {
  const trimmed = raw.trim();
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed);
      if (typeof parsed.token === "string") {
        return {
          token: parsed.token.trim(),
          serverUrl:
            typeof parsed.url === "string" && parsed.url.trim()
              ? parsed.url.trim()
              : fallbackUrl,
        };
      }
    } catch {
      // Fall through to raw token handling.
    }
  }
  return { token: trimmed, serverUrl: fallbackUrl };
}

async function checkConnection(serverUrl, token) {
  const base = (serverUrl || DEFAULT_SETTINGS.serverUrl).replace(/\/$/, "");
  try {
    const health = await fetch(`${base}/health`);
    if (!health.ok) {
      setBadge("App offline", "offline");
      return false;
    }
    if (!token) {
      setBadge("Token needed", "warn");
      return false;
    }
    const authCheck = await fetch(`${base}/api/v1/downloads`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (authCheck.status === 401) {
      setBadge("Invalid token", "warn");
      return false;
    }
    if (authCheck.ok) {
      setBadge("Connected", "connected");
      return true;
    }
    setBadge("Error", "warn");
    return false;
  } catch {
    setBadge("App offline", "offline");
    return false;
  }
}

async function saveSettings(override = {}) {
  const parsed = parsePairingInput(
    override.token ?? tokenInput.value,
    override.serverUrl ?? (serverUrlInput.value.trim() || DEFAULT_SETTINGS.serverUrl),
  );
  serverUrlInput.value = parsed.serverUrl;
  tokenInput.value = parsed.token;

  const next = {
    enabled: enabledToggle.checked,
    floatingVideoButton: floatingVideoToggle.checked,
    interceptAllDownloads: allDownloadsToggle.checked,
    alwaysInterceptKnownTypes: knownTypesToggle.checked,
    minSizeMb: Math.max(0, Number(minSizeInput.value) || 0),
    interceptUnknownSize: unknownSizeToggle.checked,
    serverUrl: parsed.serverUrl,
    token: parsed.token,
  };
  await chrome.storage.local.set(next);
  try {
    void chrome.runtime
      .sendMessage({ type: "kestrel:refresh-badge" })
      ?.catch(() => {});
  } catch {
    // Ignore if service worker is waking up.
  }
  return next;
}

async function init() {
  const stored = await chrome.storage.local.get({
    ...DEFAULT_SETTINGS,
    lastInterceptStatus: "",
    popupTheme: "",
  });
  const settings = { ...DEFAULT_SETTINGS, ...stored };

  const initialTheme =
    stored.popupTheme === "dark" || stored.popupTheme === "light"
      ? stored.popupTheme
      : window.matchMedia?.("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light";
  applyPopupTheme(initialTheme);

  enabledToggle.checked = Boolean(settings.enabled);
  floatingVideoToggle.checked = settings.floatingVideoButton !== false;
  allDownloadsToggle.checked = Boolean(settings.interceptAllDownloads);
  knownTypesToggle.checked = Boolean(settings.alwaysInterceptKnownTypes);
  minSizeInput.value = String(settings.minSizeMb);
  unknownSizeToggle.checked = Boolean(settings.interceptUnknownSize);
  serverUrlInput.value = settings.serverUrl;
  tokenInput.value = settings.token;

  if (stored.lastInterceptStatus) {
    setFeedback(stored.lastInterceptStatus);
  }

  await Promise.all([
    checkConnection(settings.serverUrl, settings.token),
    loadActiveTabStreams(),
  ]);
}

clearStreamsBtn.addEventListener("click", () => {
  if (!activeTabInfo || typeof activeTabInfo.id !== "number") return;
  chrome.runtime.sendMessage(
    { type: "kestrel:clear-tab-streams", tabId: activeTabInfo.id },
    () => {
      renderDetectedStreams([]);
      setFeedback("Cleared detected streams for this tab.", "ok");
    },
  );
});

themeToggleBtn.addEventListener("click", () => {
  const next = currentTheme === "dark" ? "light" : "dark";
  applyPopupTheme(next);
  void chrome.storage.local.set({ popupTheme: next });
});

enabledToggle.addEventListener("change", () => {
  void saveSettings().then(() =>
    setFeedback(
      enabledToggle.checked
        ? "Auto-interception enabled."
        : "Auto-interception paused.",
      "ok",
    ),
  );
});

floatingVideoToggle.addEventListener("change", () => {
  void saveSettings().then(() =>
    setFeedback(
      floatingVideoToggle.checked
        ? "Floating video download button enabled on web pages."
        : "Floating video button hidden (streams still available in popup).",
      "ok",
    ),
  );
});

allDownloadsToggle.addEventListener("change", () => {
  void saveSettings().then(() =>
    setFeedback(
      allDownloadsToggle.checked
        ? "IDM mode enabled: catching all Chrome downloads."
        : "Switched back to smart type + size rules.",
      "ok",
    ),
  );
});

knownTypesToggle.addEventListener("change", () => {
  void saveSettings().then(() =>
    setFeedback(
      knownTypesToggle.checked
        ? "Archives, installers & media will always open on Dynamic Island."
        : "Now using min file size threshold for all file types.",
      "ok",
    ),
  );
});

minSizeInput.addEventListener("change", () => {
  void saveSettings().then(() =>
    setFeedback(`Threshold updated to ${minSizeInput.value} MB.`, "ok"),
  );
});

unknownSizeToggle.addEventListener("change", () => {
  void saveSettings();
});

saveConnectBtn.addEventListener("click", async () => {
  const settings = await saveSettings();
  const ok = await checkConnection(settings.serverUrl, settings.token);
  setFeedback(
    ok
      ? "Connected to Kestrel desktop app."
      : "Could not authenticate with Kestrel. Copy a fresh token from Dashboard.",
    ok ? "ok" : "err",
  );
});

pasteConnectBtn.addEventListener("click", async () => {
  try {
    const clip = await navigator.clipboard.readText();
    if (!clip.trim()) {
      setFeedback("Clipboard is empty. Click 'Copy Token' in Kestrel first.", "err");
      return;
    }
    const settings = await saveSettings({ token: clip });
    const ok = await checkConnection(settings.serverUrl, settings.token);
    setFeedback(
      ok
        ? "Token pasted and connected to Kestrel."
        : "Token saved, but Kestrel did not accept it or is offline.",
      ok ? "ok" : "err",
    );
  } catch {
    setFeedback("Paste directly into the token field and click Save & Test.", "err");
  }
});

sendTabBtn.addEventListener("click", async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.url) {
    setFeedback("No active tab URL found.", "err");
    return;
  }
  chrome.runtime.sendMessage(
    { type: "kestrel:send-url", url: tab.url },
    (response) => {
      if (response?.ok) {
        setFeedback("Sent active tab URL to Kestrel Island.", "ok");
      } else {
        setFeedback(response?.error || "Failed to send URL to Kestrel.", "err");
      }
    },
  );
});

void init();
