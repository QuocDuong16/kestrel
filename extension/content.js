(() => {
  if (window.__KESTREL_VIDEO_SNIFFER_LOADED__) return;
  window.__KESTREL_VIDEO_SNIFFER_LOADED__ = true;

  const HOST_ID = "kestrel-video-sniffer-host";
  let currentStreams = [];
  let featureEnabled = true;
  let dismissedForPage = false;
  let popoverOpen = false;
  let feedbackText = "";
  let feedbackTimer = null;
  let hostEl = null;
  let shadowRoot = null;
  let positionRaf = null;

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return "";
    if (bytes >= 1024 * 1024 * 1024) {
      return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
    }
    if (bytes >= 1024 * 1024) {
      return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    }
    return `${Math.round(bytes / 1024)} KB`;
  }

  function findPrimaryVideoRect() {
    const videos = Array.from(document.querySelectorAll("video"));
    let best = null;
    let bestArea = 0;
    for (const v of videos) {
      const rect = v.getBoundingClientRect();
      if (rect.width < 180 || rect.height < 110) continue;
      if (
        rect.bottom < 0 ||
        rect.right < 0 ||
        rect.top > window.innerHeight ||
        rect.left > window.innerWidth
      ) {
        continue;
      }
      const area = rect.width * rect.height;
      if (area > bestArea) {
        bestArea = area;
        best = rect;
      }
    }
    return best;
  }

  function updateHostPosition() {
    if (!hostEl) return;
    if (document.fullscreenElement) {
      hostEl.style.display = "none";
      return;
    }
    hostEl.style.display = "block";
    const videoRect = findPrimaryVideoRect();
    if (videoRect) {
      const top = Math.max(10, Math.min(window.innerHeight - 52, Math.round(videoRect.top + 10)));
      const right = Math.max(
        10,
        Math.min(window.innerWidth - 180, Math.round(window.innerWidth - videoRect.right + 10)),
      );
      hostEl.style.top = `${top}px`;
      hostEl.style.right = `${right}px`;
    } else {
      hostEl.style.top = "14px";
      hostEl.style.right = "14px";
    }
  }

  function schedulePosition() {
    if (positionRaf !== null) return;
    positionRaf = window.requestAnimationFrame(() => {
      positionRaf = null;
      updateHostPosition();
    });
  }

  function ensureHost() {
    if (hostEl && shadowRoot) return;
    hostEl = document.createElement("div");
    hostEl.id = HOST_ID;
    hostEl.style.cssText =
      "position:fixed;top:14px;right:14px;z-index:2147483646;pointer-events:auto;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;";
    shadowRoot = hostEl.attachShadow({ mode: "open" });

    const style = document.createElement("style");
    style.textContent = `
      * { box-sizing: border-box; margin: 0; padding: 0; }
      .wrap { position: relative; display: flex; flex-direction: column; align-items: flex-end; gap: 6px; }
      .pill {
        display: inline-flex; align-items: center; gap: 6px;
        background: rgba(15, 18, 30, 0.92); color: #f8fafc;
        border: 1px solid rgba(125, 179, 255, 0.42);
        border-radius: 999px; padding: 5px 10px;
        font-size: 12px; font-weight: 600; line-height: 1;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.38);
        backdrop-filter: blur(10px);
      }
      .pill-btn {
        display: inline-flex; align-items: center; gap: 6px;
        background: none; border: none; color: inherit; cursor: pointer;
        font: inherit; padding: 1px 2px;
      }
      .pill-btn:hover { color: #93c5fd; }
      .dot { width: 7px; height: 7px; border-radius: 999px; background: #38bdf8; flex-shrink: 0; }
      .count {
        background: rgba(56, 189, 248, 0.2); color: #7dd3fc;
        border-radius: 999px; padding: 2px 6px; font-size: 10.5px; font-weight: 700;
      }
      .close-btn {
        display: inline-flex; align-items: center; justify-content: center;
        width: 18px; height: 18px; border-radius: 999px; border: none;
        background: rgba(255,255,255,0.08); color: #94a3b8;
        cursor: pointer; font-size: 12px; line-height: 1; margin-left: 2px;
      }
      .close-btn:hover { background: rgba(255,255,255,0.18); color: #fff; }
      .popover {
        width: 310px; max-height: 290px; overflow-y: auto;
        background: rgba(15, 18, 30, 0.96); color: #f8fafc;
        border: 1px solid rgba(148, 163, 184, 0.25);
        border-radius: 14px; padding: 8px;
        box-shadow: 0 16px 40px rgba(0, 0, 0, 0.5);
        backdrop-filter: blur(14px);
      }
      .pop-head {
        display: flex; align-items: center; justify-content: space-between;
        padding: 4px 6px 8px; border-bottom: 1px solid rgba(148, 163, 184, 0.16);
        font-size: 11px; font-weight: 700; color: #cbd5e1;
      }
      .row {
        display: flex; align-items: center; justify-content: space-between; gap: 8px;
        padding: 7px 6px; border-radius: 8px; margin-top: 4px;
        background: rgba(255, 255, 255, 0.03);
      }
      .row:hover { background: rgba(56, 189, 248, 0.1); }
      .meta { min-width: 0; flex: 1; }
      .tags { display: flex; align-items: center; gap: 5px; margin-bottom: 3px; }
      .fmt {
        font-size: 10px; font-weight: 700; padding: 1px 5px; border-radius: 4px;
        background: rgba(56, 189, 248, 0.2); color: #7dd3fc; text-transform: uppercase;
      }
      .fmt-hls, .fmt-dash { background: rgba(168, 85, 247, 0.24); color: #d8b4fe; }
      .sz { font-size: 10.5px; color: #94a3b8; font-family: ui-monospace, monospace; }
      .name {
        font-size: 11.5px; font-weight: 500; color: #f1f5f9;
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      }
      .dl-btn {
        flex-shrink: 0; border: none; border-radius: 7px;
        background: #38bdf8; color: #082f49;
        font-size: 11px; font-weight: 700; padding: 5px 9px; cursor: pointer;
      }
      .dl-btn:hover { background: #7dd3fc; }
      .dl-btn:disabled { opacity: 0.55; cursor: default; }
      .toast {
        font-size: 11px; padding: 4px 10px; border-radius: 999px;
        background: rgba(16, 185, 129, 0.92); color: #fff; font-weight: 600;
        box-shadow: 0 6px 16px rgba(0,0,0,0.3);
      }
    `;
    shadowRoot.appendChild(style);
    const rootDiv = document.createElement("div");
    rootDiv.className = "wrap";
    shadowRoot.appendChild(rootDiv);
    document.documentElement.appendChild(hostEl);

    window.addEventListener("scroll", schedulePosition, { passive: true });
    window.addEventListener("resize", schedulePosition, { passive: true });
    document.addEventListener("fullscreenchange", schedulePosition);
  }

  function removeHost() {
    if (hostEl) {
      hostEl.remove();
      hostEl = null;
      shadowRoot = null;
    }
  }

  function showToast(msg) {
    feedbackText = msg;
    if (feedbackTimer) clearTimeout(feedbackTimer);
    render();
    feedbackTimer = setTimeout(() => {
      feedbackText = "";
      render();
    }, 2400);
  }

  function triggerStreamDownload(stream, btnEl) {
    if (btnEl) {
      btnEl.disabled = true;
      btnEl.textContent = "...";
    }
    try {
      chrome.runtime.sendMessage(
        {
          type: "kestrel:download-stream",
          stream,
          pageUrl: window.location.href,
          tabTitle: document.title || "",
        },
        (res) => {
          void chrome.runtime?.lastError;
          if (btnEl) {
            btnEl.disabled = false;
            btnEl.textContent = "Download";
          }
          if (res?.ok) {
            popoverOpen = false;
            showToast("Sent to Kestrel");
          } else {
            showToast(res?.error || "Kestrel offline");
          }
        },
      );
    } catch {
      if (btnEl) {
        btnEl.disabled = false;
        btnEl.textContent = "Download";
      }
      showToast("Reload page after extension update");
    }
  }

  function render() {
    if (!featureEnabled || dismissedForPage || currentStreams.length === 0) {
      removeHost();
      return;
    }
    ensureHost();
    updateHostPosition();
    const wrap = shadowRoot.querySelector(".wrap");
    if (!wrap) return;
    wrap.replaceChildren();

    const pill = document.createElement("div");
    pill.className = "pill";

    const mainBtn = document.createElement("button");
    mainBtn.type = "button";
    mainBtn.className = "pill-btn";
    mainBtn.title = "Download detected video stream with Kestrel";

    const dot = document.createElement("span");
    dot.className = "dot";
    const label = document.createElement("span");
    label.textContent = "Kestrel · Download video";
    const count = document.createElement("span");
    count.className = "count";
    count.textContent = String(currentStreams.length);

    mainBtn.append(dot, label, count);
    mainBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      if (currentStreams.length === 1 && !popoverOpen) {
        triggerStreamDownload(currentStreams[0], null);
      } else {
        popoverOpen = !popoverOpen;
        render();
      }
    });

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "close-btn";
    closeBtn.textContent = "×";
    closeBtn.title = "Hide on this page";
    closeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      dismissedForPage = true;
      popoverOpen = false;
      render();
    });

    pill.append(mainBtn, closeBtn);
    wrap.appendChild(pill);

    if (feedbackText) {
      const toast = document.createElement("div");
      toast.className = "toast";
      toast.textContent = feedbackText;
      wrap.appendChild(toast);
    }

    if (popoverOpen) {
      const pop = document.createElement("div");
      pop.className = "popover";

      const head = document.createElement("div");
      head.className = "pop-head";
      head.textContent = `Detected Video Streams (${currentStreams.length})`;
      pop.appendChild(head);

      for (const stream of currentStreams) {
        const row = document.createElement("div");
        row.className = "row";

        const meta = document.createElement("div");
        meta.className = "meta";

        const tags = document.createElement("div");
        tags.className = "tags";
        const fmt = document.createElement("span");
        fmt.className = `fmt fmt-${stream.kind || "video"}`;
        fmt.textContent = stream.formatLabel || "VIDEO";
        tags.appendChild(fmt);

        if (stream.qualityHint) {
          const q = document.createElement("span");
          q.className = "sz";
          q.textContent = stream.qualityHint;
          tags.appendChild(q);
        }
        const szText = formatBytes(stream.contentLength);
        if (szText) {
          const sz = document.createElement("span");
          sz.className = "sz";
          sz.textContent = szText;
          tags.appendChild(sz);
        }

        const name = document.createElement("div");
        name.className = "name";
        name.title = stream.url;
        name.textContent = stream.filename || stream.host || stream.url;

        meta.append(tags, name);

        const dl = document.createElement("button");
        dl.type = "button";
        dl.className = "dl-btn";
        dl.textContent = "Download";
        dl.addEventListener("click", (e) => {
          e.stopPropagation();
          triggerStreamDownload(stream, dl);
        });

        row.append(meta, dl);
        pop.appendChild(row);
      }

      wrap.appendChild(pop);
    }
  }

  function findPrimaryVideoElement() {
    const ytMain = document.querySelector("video.html5-main-video");
    if (ytMain instanceof HTMLVideoElement) {
      return ytMain;
    }
    const videos = Array.from(document.querySelectorAll("video"));
    let best = null;
    let bestScore = -1;
    for (const v of videos) {
      if (!(v instanceof HTMLVideoElement)) continue;
      const rect = v.getBoundingClientRect();
      const area = Math.max(0, rect.width) * Math.max(0, rect.height);
      const hasMedia = v.readyState > 0 ? 10_000_000 : 0;
      const score = hasMedia + area;
      if (score > bestScore) {
        bestScore = score;
        best = v;
      }
    }
    return best;
  }

  function jumpPrimaryVideoToLive() {
    const host = window.location.hostname.toLowerCase();
    const isYouTube =
      host === "youtube.com" ||
      host.endsWith(".youtube.com") ||
      host === "youtu.be";

    const video = findPrimaryVideoElement();

    // On YouTube, trust the native `.ytp-live-badge` button completely: never overwrite
    // `video.currentTime` right after clicking it (which races with YouTube's async live seek
    // and can push `currentTime` past EOF, triggering Autoplay to skip to the next video).
    if (isYouTube) {
      const badge = document.querySelector("button.ytp-live-badge, .ytp-live-badge");
      if (badge instanceof HTMLElement) {
        const alreadyLive = badge.classList.contains("ytp-live-badge-is-livehead");
        if (!alreadyLive) {
          badge.click();
        }
        if (video && video.paused) {
          void video.play().catch(() => {});
        }
        return { ok: true };
      }
    }

    // Non-YouTube livestreams (Twitch, Facebook Live, Kick, etc.): only seek when the media is
    // genuinely a live/unbounded stream (`duration === Infinity`) and keep a 2.5s safety margin
    // behind the seekable buffer edge so we never fire `ended`.
    if (video) {
      try {
        const isUnboundedLive =
          !Number.isFinite(video.duration) || video.duration === 0;
        if (isUnboundedLive && video.seekable && video.seekable.length > 0) {
          const liveEnd = video.seekable.end(video.seekable.length - 1);
          if (Number.isFinite(liveEnd) && liveEnd > 3 && liveEnd - video.currentTime > 4) {
            video.currentTime = Math.max(0, liveEnd - 2.5);
          }
        }
        if (video.paused) {
          void video.play().catch(() => {});
        }
        return { ok: true };
      } catch {
        // Ignore player-imposed seek restrictions.
      }
    }

    return { ok: false, message: "No active live video player found in this tab." };
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg?.type === "kestrel:tab-streams-updated") {
      currentStreams = Array.isArray(msg.streams) ? msg.streams : [];
      if (currentStreams.length === 0) {
        popoverOpen = false;
      }
      render();
      return undefined;
    }
    if (msg?.type === "kestrel:seek-to-live") {
      sendResponse(jumpPrimaryVideoToLive());
      return true;
    }
    return undefined;
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && "floatingVideoButton" in changes) {
      featureEnabled = changes.floatingVideoButton.newValue !== false;
      render();
    }
  });

  try {
    chrome.storage.local.get({ floatingVideoButton: true }, (stored) => {
      if (chrome.runtime?.lastError) return;
      featureEnabled = stored?.floatingVideoButton !== false;
      try {
        chrome.runtime.sendMessage({ type: "kestrel:get-my-tab-streams" }, (res) => {
          if (chrome.runtime?.lastError) return;
          if (res?.ok && Array.isArray(res.streams)) {
            currentStreams = res.streams;
            render();
          }
        });
      } catch {
        // Ignore invalidated extension context.
      }
    });
  } catch {
    // Ignore invalidated extension context.
  }
})();
