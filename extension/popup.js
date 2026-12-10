const DEFAULT_SETTINGS = {
  enabled: true,
  minSizeMb: 5,
  interceptUnknownSize: false,
  serverUrl: "http://127.0.0.1:47921",
  token: "",
};

const statusBadge = document.getElementById("status-badge");
const enabledToggle = document.getElementById("enabled-toggle");
const minSizeInput = document.getElementById("min-size-input");
const unknownSizeToggle = document.getElementById("unknown-size-toggle");
const serverUrlInput = document.getElementById("server-url-input");
const tokenInput = document.getElementById("token-input");
const pasteConnectBtn = document.getElementById("paste-connect-btn");
const saveConnectBtn = document.getElementById("save-connect-btn");
const sendTabBtn = document.getElementById("send-tab-btn");
const feedback = document.getElementById("feedback");

function setFeedback(text, kind = "") {
  feedback.textContent = text;
  feedback.className = `feedback ${kind ? `feedback-${kind}` : ""}`.trim();
}

function setBadge(text, style) {
  statusBadge.textContent = text;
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
    minSizeMb: Math.max(0, Number(minSizeInput.value) || 0),
    interceptUnknownSize: unknownSizeToggle.checked,
    serverUrl: parsed.serverUrl,
    token: parsed.token,
  };
  await chrome.storage.local.set(next);
  return next;
}

async function init() {
  const stored = await chrome.storage.local.get(DEFAULT_SETTINGS);
  const settings = { ...DEFAULT_SETTINGS, ...stored };

  enabledToggle.checked = Boolean(settings.enabled);
  minSizeInput.value = String(settings.minSizeMb);
  unknownSizeToggle.checked = Boolean(settings.interceptUnknownSize);
  serverUrlInput.value = settings.serverUrl;
  tokenInput.value = settings.token;

  await checkConnection(settings.serverUrl, settings.token);
}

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
        setFeedback("Sent active tab URL to Kestrel.", "ok");
      } else {
        setFeedback(response?.error || "Failed to send URL to Kestrel.", "err");
      }
    },
  );
});

void init();
