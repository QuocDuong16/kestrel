import { AnimatePresence, motion } from "framer-motion";
import {
  AlertCircle,
  CheckCircle2,
  Disc3,
  Download,
  FolderOpen,
  Link2,
  PackageX,
  Pause,
  Pin,
  PinOff,
  Play,
  SkipBack,
  SkipForward,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type DragEvent,
} from "react";

import { useClock } from "../hooks/useClock";
import { formatEta, formatSpeed } from "../lib/format";
import {
  EMPTY_DOWNLOADS_SNAPSHOT,
  EMPTY_MEDIA_SESSION,
  addDownload,
  controlMediaNext,
  controlMediaPlayPause,
  controlMediaPrevious,
  getDownloadsSnapshot,
  getMediaStatus,
  getSystemStatus,
  onDownloadsProgress,
  onIslandToggleExpand,
  onMediaStatus,
  openDashboard,
  openDownloadFolder,
  openMediaDownloadOptions,
  pauseDownload,
  resumeDownload,
  setIslandMode,
  setIslandToastActive,
  type DashboardTab,
  type DownloadStatus,
  type DownloadsSnapshot,
  type IslandMode,
  type MediaSessionInfo,
  type SystemStatus,
} from "../lib/tauri";
import { AudioVisualizer } from "./AudioVisualizer";
import { KestrelMark } from "./KestrelMark";
import { ProgressRing } from "./ProgressRing";

const COLLAPSED_WIDTH = 160;
const COLLAPSED_HEIGHT = 34;
const ACTIVE_PILL_WIDTH = 264;
const ACTIVE_PILL_HEIGHT = 38;
const EXPANDED_WIDTH = 384;
const EXPANDED_HEIGHT = 158;
const HOVER_CLOSE_DELAY_MS = 220;
const TOAST_DURATION_MS = 3800;
const OPTIMISTIC_MEDIA_LOCK_MS = 700;

function formatMediaClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

const ISLAND_SPRING = {
  type: "spring" as const,
  stiffness: 430,
  damping: 32,
  mass: 0.8,
};

interface IslandToast {
  kind: "success" | "error" | "queued";
  title: string;
  itemId?: string;
}

function extractDroppedHttpUrl(raw: string): string | null {
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#"));
  for (const candidate of lines) {
    if (/^https?:\/\/\S+/i.test(candidate)) {
      return candidate;
    }
  }
  return null;
}

export function Island() {
  const clock = useClock();
  const [expanded, setExpanded] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [downloads, setDownloads] = useState<DownloadsSnapshot>(
    EMPTY_DOWNLOADS_SNAPSHOT,
  );
  const [media, setMedia] = useState<MediaSessionInfo>(EMPTY_MEDIA_SESSION);
  const [livePositionSec, setLivePositionSec] = useState<number | null>(null);
  const [toast, setToast] = useState<IslandToast | null>(null);

  const closeTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const prevExpandedRef = useRef(false);
  const prevStatusesRef = useRef<Map<string, DownloadStatus>>(new Map());
  const mediaOptimisticLockUntilRef = useRef<number>(0);

  const primaryItem = downloads.primaryItem;
  const hasLiveDownload =
    downloads.activeCount > 0 ||
    (primaryItem !== null && primaryItem.status === "paused");
  const hasMedia = media.active;
  const hasCompactBanner =
    dragActive || hasLiveDownload || toast !== null || hasMedia;

  const visualMode: IslandMode = expanded
    ? "expanded"
    : hasCompactBanner
      ? "active"
      : "idle";

  const showToast = useCallback((nextToast: IslandToast) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast(nextToast);
    void setIslandToastActive(true);
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      void setIslandToastActive(false);
      toastTimerRef.current = null;
    }, TOAST_DURATION_MS);
  }, []);

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const expand = useCallback(() => {
    clearCloseTimer();
    if (!expanded) {
      void setIslandMode("expanded");
      setExpanded(true);
    }
  }, [clearCloseTimer, expanded]);

  const scheduleCollapse = useCallback(() => {
    if (pinned) {
      return;
    }
    clearCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      setExpanded(false);
      closeTimerRef.current = null;
    }, HOVER_CLOSE_DELAY_MS);
  }, [clearCloseTimer, pinned]);

  const handleTogglePin = useCallback(() => {
    clearCloseTimer();
    if (pinned) {
      setPinned(false);
      setExpanded(false);
    } else {
      void setIslandMode("expanded");
      setExpanded(true);
      setPinned(true);
    }
  }, [clearCloseTimer, pinned]);

  const handleOpenDashboard = useCallback(
    async (tab: DashboardTab) => {
      clearCloseTimer();
      try {
        await openDashboard(tab);
        setPinned(false);
        setExpanded(false);
      } catch (err) {
        showToast({
          kind: "error",
          title: err instanceof Error ? err.message : "Could not open Dashboard",
        });
      }
    },
    [clearCloseTimer, showToast],
  );

  const applyIncomingMedia = useCallback((next: MediaSessionInfo, force = false) => {
    setMedia((prev) => {
      if (!force && Date.now() < mediaOptimisticLockUntilRef.current && next.active) {
        return {
          ...next,
          playbackState: prev.playbackState,
        };
      }
      return next;
    });
    setLivePositionSec(next.positionSeconds);
  }, []);

  const handleMediaPlayPause = useCallback(async () => {
    mediaOptimisticLockUntilRef.current = Date.now() + OPTIMISTIC_MEDIA_LOCK_MS;
    setMedia((prev) => ({
      ...prev,
      playbackState: prev.playbackState === "playing" ? "paused" : "playing",
    }));
    try {
      const updated = await controlMediaPlayPause();
      if (updated) {
        mediaOptimisticLockUntilRef.current = 0;
        applyIncomingMedia(updated, true);
      }
    } catch (err) {
      mediaOptimisticLockUntilRef.current = 0;
      showToast({
        kind: "error",
        title: err instanceof Error ? err.message : "Media control failed",
      });
    }
  }, [applyIncomingMedia, showToast]);

  const handleMediaStep = useCallback(
    async (direction: "next" | "previous") => {
      try {
        const updated =
          direction === "next"
            ? await controlMediaNext()
            : await controlMediaPrevious();
        if (updated) {
          applyIncomingMedia(updated, true);
        }
      } catch (err) {
        showToast({
          kind: "error",
          title: err instanceof Error ? err.message : "Media skip failed",
        });
      }
    },
    [applyIncomingMedia, showToast],
  );

  const handleDownloadCurrentMedia = useCallback(async () => {
    clearCloseTimer();
    try {
      await openMediaDownloadOptions(media);
      setPinned(false);
      setExpanded(false);
    } catch (err) {
      showToast({
        kind: "error",
        title:
          err instanceof Error ? err.message : "Could not open download options",
      });
    }
  }, [clearCloseTimer, media, showToast]);

  const handlePauseResume = useCallback(async () => {
    if (!primaryItem) {
      return;
    }
    if (primaryItem.status === "paused") {
      await resumeDownload(primaryItem.id);
    } else {
      await pauseDownload(primaryItem.id);
    }
  }, [primaryItem]);

  const handleOpenFolder = useCallback(
    async (itemId?: string) => {
      await openDownloadFolder(itemId ?? primaryItem?.id);
    },
    [primaryItem],
  );

  const enqueueDroppedOrPastedUrl = useCallback(
    async (url: string) => {
      try {
        const created = await addDownload({ url });
        showToast({
          kind: "queued",
          title: `Queued: ${created?.filename ?? url}`,
          itemId: created?.id,
        });
      } catch (err) {
        showToast({
          kind: "error",
          title: err instanceof Error ? err.message : "Could not queue link",
        });
      }
    },
    [showToast],
  );

  // Detect active/queued -> complete/error transitions for the 4-second completion toast.
  const applyDownloadsSnapshot = useCallback(
    (snap: DownloadsSnapshot) => {
      const prevMap = prevStatusesRef.current;
      for (const item of snap.items) {
        const prevStatus = prevMap.get(item.id);
        if (prevStatus === "active" || prevStatus === "queued") {
          if (item.status === "complete") {
            showToast({
              kind: "success",
              title: `Done: ${item.filename}`,
              itemId: item.id,
            });
          } else if (item.status === "error") {
            showToast({
              kind: "error",
              title: `Failed: ${item.filename}`,
              itemId: item.id,
            });
          }
        }
      }
      const nextMap = new Map<string, DownloadStatus>();
      for (const item of snap.items) {
        nextMap.set(item.id, item.status);
      }
      prevStatusesRef.current = nextMap;
      setDownloads(snap);
    },
    [showToast],
  );

  useEffect(() => {
    let active = true;
    void getSystemStatus().then((next) => {
      if (active) {
        setStatus(next);
      }
    });
    void getDownloadsSnapshot().then((snap) => {
      if (active) {
        applyDownloadsSnapshot(snap);
      }
    });
    void getMediaStatus().then((nextMedia) => {
      if (active) {
        applyIncomingMedia(nextMedia, true);
      }
    });

    let unlistenDownloads: (() => void) | null = null;
    let unlistenMedia: (() => void) | null = null;
    let unlistenHotkey: (() => void) | null = null;

    void onDownloadsProgress((snap) => {
      if (active) {
        applyDownloadsSnapshot(snap);
      }
    }).then((fn) => {
      unlistenDownloads = fn;
    });

    void onMediaStatus((nextMedia) => {
      if (active) {
        applyIncomingMedia(nextMedia);
      }
    }).then((fn) => {
      unlistenMedia = fn;
    });

    void onIslandToggleExpand(() => {
      if (!active) return;
      clearCloseTimer();
      setExpanded((prev) => {
        const next = !prev;
        if (next) {
          void setIslandMode("expanded");
          setPinned(true);
        } else {
          setPinned(false);
        }
        return next;
      });
    }).then((fn) => {
      unlistenHotkey = fn;
    });

    return () => {
      active = false;
      clearCloseTimer();
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      if (unlistenDownloads) unlistenDownloads();
      if (unlistenMedia) unlistenMedia();
      if (unlistenHotkey) unlistenHotkey();
    };
  }, [applyDownloadsSnapshot, applyIncomingMedia, clearCloseTimer]);

  // Smooth 1-second local timeline progression while a media session is actively playing.
  useEffect(() => {
    if (
      !media.active ||
      media.playbackState !== "playing" ||
      media.durationSeconds === null ||
      media.durationSeconds <= 0
    ) {
      return;
    }
    const maxSec = media.durationSeconds;
    const timer = window.setInterval(() => {
      setLivePositionSec((prev) =>
        prev === null ? null : Math.min(maxSec, prev + 1),
      );
    }, 1000);
    return () => window.clearInterval(timer);
  }, [media.active, media.durationSeconds, media.playbackState]);

  // Sync host window bounds only when already collapsed and toggling between idle <-> active.
  // When collapsing from expanded -> collapsed, wait for Framer Motion's `onAnimationComplete`
  // so the OS window never clips the spring animation mid-flight.
  useEffect(() => {
    const wasExpanded = prevExpandedRef.current;
    prevExpandedRef.current = expanded;
    if (!expanded && !wasExpanded) {
      void setIslandMode(hasCompactBanner ? "active" : "idle");
    }
  }, [expanded, hasCompactBanner]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && expanded) {
        clearCloseTimer();
        setPinned(false);
        setExpanded(false);
      }
    };
    const onPaste = (event: ClipboardEvent) => {
      if (!expanded) {
        return;
      }
      const pasted = event.clipboardData?.getData("text/plain") ?? "";
      const url = extractDroppedHttpUrl(pasted);
      if (url) {
        event.preventDefault();
        void enqueueDroppedOrPastedUrl(url);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("paste", onPaste);
    };
  }, [clearCloseTimer, enqueueDroppedOrPastedUrl, expanded]);

  const handleDragOver = useCallback((event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
    setDragActive(true);
  }, []);

  const handleDragLeave = useCallback(() => {
    setDragActive(false);
  }, []);

  const handleDrop = useCallback(
    (event: DragEvent<HTMLElement>) => {
      event.preventDefault();
      setDragActive(false);
      const uriData =
        event.dataTransfer.getData("text/uri-list") ||
        event.dataTransfer.getData("text/plain");
      const url = extractDroppedHttpUrl(uriData);
      if (url) {
        void enqueueDroppedOrPastedUrl(url);
      }
    },
    [enqueueDroppedOrPastedUrl],
  );

  const targetWidth =
    visualMode === "expanded"
      ? EXPANDED_WIDTH
      : visualMode === "active"
        ? ACTIVE_PILL_WIDTH
        : COLLAPSED_WIDTH;

  const targetHeight =
    visualMode === "expanded"
      ? EXPANDED_HEIGHT
      : visualMode === "active"
        ? ACTIVE_PILL_HEIGHT
        : COLLAPSED_HEIGHT;

  const targetRadius = visualMode === "expanded" ? 28 : 9999;

  return (
    <main className="flex h-full w-full items-start justify-center bg-transparent pt-1.5">
      <motion.section
        aria-label="Kestrel Dynamic Island"
        data-testid="dynamic-island"
        data-expanded={expanded ? "true" : "false"}
        data-mode={visualMode}
        initial={false}
        animate={{
          width: targetWidth,
          height: targetHeight,
          borderRadius: targetRadius,
        }}
        transition={ISLAND_SPRING}
        onMouseEnter={expand}
        onMouseLeave={scheduleCollapse}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        onAnimationComplete={() => {
          if (!expanded) {
            void setIslandMode(hasCompactBanner ? "active" : "idle");
          }
        }}
        onClick={() => {
          if (!expanded && toast?.kind === "success" && toast.itemId) {
            void handleOpenFolder(toast.itemId);
            setToast(null);
            void setIslandToastActive(false);
            return;
          }
          if (!expanded) {
            void setIslandMode("expanded");
            setExpanded(true);
            setPinned(true);
          }
        }}
        className={`relative overflow-hidden border bg-[#111114]/96 text-zinc-100 shadow-[0_14px_34px_-10px_rgba(0,0,0,0.88),inset_0_1px_0_rgba(255,255,255,0.1)] backdrop-blur-xl transition-colors ${
          dragActive
            ? "border-[#3b82f6]/80 ring-2 ring-[#3b82f6]/35"
            : "border-[#2e2e36]"
        }`}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-6 top-0 h-px bg-gradient-to-r from-transparent via-white/30 to-transparent"
        />

        <AnimatePresence mode="popLayout" initial={false}>
          {dragActive && !expanded ? (
            <motion.div
              key="pill-drop"
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.94 }}
              transition={{ duration: 0.14, ease: "easeOut" }}
              className="flex h-full w-full items-center justify-center gap-2 px-3 text-xs font-semibold text-[#60a5fa]"
            >
              <Link2 className="h-3.5 w-3.5 shrink-0" />
              <span>Drop link to download</span>
            </motion.div>
          ) : visualMode === "idle" ? (
            <motion.div
              key="pill-idle"
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.94 }}
              transition={{ duration: 0.14, ease: "easeOut" }}
              className="flex h-full w-full cursor-pointer items-center justify-between px-3.5"
            >
              <div className="flex items-center gap-2">
                <KestrelMark className="h-3.5 w-3.5 text-zinc-100" />
                <span
                  className="h-1.5 w-1.5 rounded-full bg-emerald-400"
                  title="Kestrel standby"
                />
              </div>

              <span
                data-testid="island-clock-compact"
                className="tabular-nums text-[12.5px] font-medium tracking-tight text-zinc-100"
              >
                {clock.timeShort}
              </span>
            </motion.div>
          ) : visualMode === "active" && hasLiveDownload && primaryItem ? (
            <motion.div
              key="pill-downloading"
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.94 }}
              transition={{ duration: 0.14, ease: "easeOut" }}
              className="flex h-full w-full cursor-pointer items-center justify-between gap-2.5 px-3"
            >
              <div className="flex min-w-0 items-center gap-2">
                <ProgressRing
                  progress={
                    downloads.activeCount > 1
                      ? downloads.overallProgress
                      : primaryItem.progress
                  }
                  size={20}
                  strokeWidth={2.4}
                  paused={primaryItem.status === "paused"}
                />
                <span className="truncate text-[12px] font-medium text-zinc-100">
                  {primaryItem.filename}
                </span>
                {downloads.activeCount > 1 && (
                  <span className="shrink-0 rounded-full bg-white/10 px-1.5 py-0.5 text-[11px] font-medium text-zinc-300 tabular-nums">
                    +{downloads.activeCount - 1}
                  </span>
                )}
              </div>

              <span
                data-testid="island-download-speed"
                className="shrink-0 tabular-nums text-[11.5px] font-semibold text-[#60a5fa]"
              >
                {primaryItem.status === "paused"
                  ? "Paused"
                  : formatSpeed(downloads.totalSpeedBytesPerSec)}
              </span>
            </motion.div>
          ) : visualMode === "active" && toast ? (
            <motion.div
              key="pill-toast"
              data-testid="island-toast"
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.94 }}
              transition={{ duration: 0.14, ease: "easeOut" }}
              className="flex h-full w-full cursor-pointer items-center justify-between gap-2 px-3"
            >
              <div className="flex min-w-0 items-center gap-2">
                {toast.kind === "error" ? (
                  <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
                ) : (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                )}
                <span
                  className={`truncate text-[12px] font-medium ${
                    toast.kind === "error" ? "text-rose-200" : "text-emerald-100"
                  }`}
                >
                  {toast.title}
                </span>
              </div>
              {toast.kind === "success" && (
                <FolderOpen className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
              )}
            </motion.div>
          ) : visualMode === "active" && hasMedia ? (
            <motion.div
              key="pill-media"
              data-testid="island-media-pill"
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.94 }}
              transition={{ duration: 0.14, ease: "easeOut" }}
              className="flex h-full w-full cursor-pointer items-center justify-between gap-2.5 px-2.5"
            >
              <div className="flex min-w-0 items-center gap-2">
                {media.thumbnailDataUrl ? (
                  <img
                    src={media.thumbnailDataUrl}
                    alt=""
                    className={`h-5.5 w-5.5 shrink-0 rounded-md object-cover ring-1 transition-all duration-300 ${
                      media.playbackState === "playing"
                        ? "scale-100 ring-[#3b82f6]/50"
                        : "scale-95 opacity-70 ring-white/15"
                    }`}
                  />
                ) : (
                  <span
                    className={`flex h-5.5 w-5.5 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#2563eb]/35 to-[#34d399]/30 text-[#93c5fd] ring-1 ring-white/10 ${
                      media.playbackState === "playing"
                        ? "kestrel-vinyl-spin"
                        : "opacity-65"
                    }`}
                  >
                    <Disc3 className="h-3.5 w-3.5" />
                  </span>
                )}
                <span className="truncate text-[12px] font-medium text-zinc-100">
                  {media.title || media.artist}
                </span>
              </div>
              <AudioVisualizer
                playing={media.playbackState === "playing"}
                size="compact"
              />
            </motion.div>
          ) : (
            <motion.div
              key="pill-expanded"
              initial={{ opacity: 0, y: -4, filter: "blur(3px)" }}
              animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
              exit={{ opacity: 0, y: -3, filter: "blur(2px)" }}
              transition={{ duration: 0.18, ease: "easeOut" }}
              className="flex h-full w-full flex-col justify-between p-3.5"
            >
              {hasLiveDownload && primaryItem ? (
                <>
                  <div className="flex items-center justify-between gap-2.5">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <ProgressRing
                        progress={primaryItem.progress}
                        size={30}
                        strokeWidth={3}
                        paused={primaryItem.status === "paused"}
                      />
                      <div className="min-w-0 leading-tight">
                        <div className="truncate text-[13px] font-semibold text-zinc-50">
                          {primaryItem.filename}
                        </div>
                        <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-zinc-400 tabular-nums">
                          <span className="font-medium text-[#60a5fa]">
                            {primaryItem.status === "paused"
                              ? "Paused"
                              : formatSpeed(primaryItem.speedBytesPerSec)}
                          </span>
                          <span aria-hidden="true" className="text-zinc-600">
                            ·
                          </span>
                          <span>{Math.round(primaryItem.progress)}%</span>
                          <span aria-hidden="true" className="text-zinc-600">
                            ·
                          </span>
                          <span>ETA {formatEta(primaryItem.etaSeconds)}</span>
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        handleTogglePin();
                      }}
                      aria-label={
                        pinned ? "Unpin and collapse Island" : "Pin Island open"
                      }
                      className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full border border-white/10 bg-white/[0.04] text-zinc-400 transition-colors hover:border-white/20 hover:bg-white/[0.1] hover:text-zinc-100"
                    >
                      {pinned ? (
                        <PinOff className="h-3.5 w-3.5" />
                      ) : (
                        <Pin className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>

                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.09]">
                    <div
                      className={`h-full rounded-full transition-[width] duration-300 ${
                        primaryItem.status === "paused"
                          ? "bg-slate-400"
                          : "bg-[#3b82f6]"
                      }`}
                      style={{
                        width: `${Math.max(2, Math.min(100, primaryItem.progress))}%`,
                      }}
                    />
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        void handlePauseResume();
                      }}
                      disabled={primaryItem.engine === "ytdlp"}
                      className="flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-white/[0.1] bg-white/[0.06] px-2.5 py-1.5 text-[11.5px] font-medium text-zinc-100 transition-colors hover:border-[#3b82f6]/45 hover:bg-[#2563eb]/20 disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      {primaryItem.status === "paused" ? (
                        <>
                          <Play className="h-3.5 w-3.5 text-[#60a5fa]" />
                          <span>Resume</span>
                        </>
                      ) : (
                        <>
                          <Pause className="h-3.5 w-3.5 text-[#60a5fa]" />
                          <span>Pause</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        void handleOpenFolder();
                      }}
                      className="flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-white/[0.1] bg-white/[0.06] px-2.5 py-1.5 text-[11.5px] font-medium text-zinc-100 transition-colors hover:border-white/20 hover:bg-white/[0.12]"
                    >
                      <FolderOpen className="h-3.5 w-3.5 text-zinc-300" />
                      <span>Folder</span>
                    </button>

                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        void handleOpenDashboard("downloads");
                      }}
                      aria-label="Open Downloads Dashboard"
                      title="Open Downloads Dashboard"
                      className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-white/[0.1] bg-[#2563eb]/25 text-[#93c5fd] transition-colors hover:bg-[#2563eb]/40"
                    >
                      <Download className="h-3.5 w-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        void handleOpenDashboard("uninstaller");
                      }}
                      aria-label="Open Uninstaller Dashboard"
                      title="Open Uninstaller"
                      className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-white/[0.1] bg-white/[0.06] text-zinc-200 transition-colors hover:bg-white/[0.14]"
                    >
                      <PackageX className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </>
              ) : hasMedia ? (
                <>
                  {/* Ambient artwork aura softly bleeding inside the dark obsidian capsule */}
                  {media.thumbnailDataUrl && (
                    <img
                      src={media.thumbnailDataUrl}
                      alt=""
                      aria-hidden="true"
                      className={`pointer-events-none absolute -inset-4 h-[140%] w-[140%] object-cover blur-2xl transition-opacity duration-500 ${
                        media.playbackState === "playing"
                          ? "opacity-[0.22]"
                          : "opacity-[0.09]"
                      }`}
                    />
                  )}

                  <div className="relative z-10 flex items-center justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-3">
                      <motion.div
                        animate={{
                          scale: media.playbackState === "playing" ? 1 : 0.9,
                          opacity: media.playbackState === "playing" ? 1 : 0.72,
                        }}
                        transition={{
                          type: "spring",
                          stiffness: 420,
                          damping: 26,
                        }}
                        className="relative h-11 w-11 shrink-0 overflow-hidden rounded-xl border border-white/15 bg-[#1b1c22] shadow-md"
                      >
                        {media.thumbnailDataUrl ? (
                          <img
                            src={media.thumbnailDataUrl}
                            alt=""
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-[#2563eb]/35 via-[#1a1b22] to-[#34d399]/25 text-[#93c5fd]">
                            <Disc3
                              className={`h-5 w-5 ${
                                media.playbackState === "playing"
                                  ? "kestrel-vinyl-spin"
                                  : ""
                              }`}
                            />
                          </div>
                        )}
                      </motion.div>

                      <div className="min-w-0 leading-tight">
                        <div className="truncate text-[13px] font-semibold text-zinc-50">
                          {media.title || "Now Playing"}
                        </div>
                        <div className="mt-0.5 truncate text-[11.5px] text-zinc-400">
                          {media.artist
                            ? `${media.artist} · ${media.sourceApp}`
                            : media.sourceApp}
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      <AudioVisualizer
                        playing={media.playbackState === "playing"}
                        size="expanded"
                      />
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          handleTogglePin();
                        }}
                        aria-label={
                          pinned
                            ? "Unpin and collapse Island"
                            : "Pin Island open"
                        }
                        className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full border border-white/10 bg-white/[0.05] text-zinc-400 transition-colors hover:border-white/20 hover:bg-white/[0.12] hover:text-zinc-100"
                      >
                        {pinned ? (
                          <PinOff className="h-3.5 w-3.5" />
                        ) : (
                          <Pin className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Live playback timeline bar (or calm live indicator when player omits duration) */}
                  {media.durationSeconds !== null && media.durationSeconds > 0 ? (
                    <div className="relative z-10 flex items-center gap-2 text-[11px] text-zinc-400 tabular-nums">
                      <span className="w-8 shrink-0 text-left">
                        {formatMediaClock(livePositionSec ?? media.positionSeconds ?? 0)}
                      </span>
                      <div className="h-1 flex-1 overflow-hidden rounded-full bg-white/[0.12]">
                        <div
                          className={`h-full rounded-full transition-[width] duration-500 ${
                            media.playbackState === "playing"
                              ? "bg-gradient-to-r from-[#2563eb] via-[#3b82f6] to-[#34d399]"
                              : "bg-zinc-500"
                          }`}
                          style={{
                            width: `${Math.max(
                              2,
                              Math.min(
                                100,
                                (((livePositionSec ?? media.positionSeconds ?? 0) /
                                  media.durationSeconds) *
                                  100),
                              ),
                            )}%`,
                          }}
                        />
                      </div>
                      <span className="w-8 shrink-0 text-right">
                        {formatMediaClock(media.durationSeconds)}
                      </span>
                    </div>
                  ) : (
                    <div className="relative z-10 flex items-center justify-between text-[11px] text-zinc-400">
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            media.playbackState === "playing"
                              ? "bg-emerald-400"
                              : "bg-zinc-500"
                          }`}
                        />
                        <span>
                          {media.playbackState === "playing"
                            ? "Playing"
                            : "Paused"}
                        </span>
                      </span>
                      <span className="text-zinc-500">{media.sourceApp}</span>
                    </div>
                  )}

                  <div className="relative z-10 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={!media.canPrevious}
                        onClick={(event) => {
                          event.stopPropagation();
                          void handleMediaStep("previous");
                        }}
                        aria-label="Previous track"
                        className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl border border-white/[0.1] bg-white/[0.06] text-zinc-200 transition-colors hover:bg-white/[0.14] disabled:opacity-40"
                      >
                        <SkipBack className="h-3.5 w-3.5" />
                      </button>

                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          void handleMediaPlayPause();
                        }}
                        aria-label={
                          media.playbackState === "playing"
                            ? "Pause media"
                            : "Play media"
                        }
                        className="flex h-8 w-11 cursor-pointer items-center justify-center rounded-xl bg-[#2563eb] text-white transition-colors hover:bg-[#3b82f6] active:scale-95"
                      >
                        <AnimatePresence mode="wait" initial={false}>
                          {media.playbackState === "playing" ? (
                            <motion.span
                              key="icon-pause"
                              initial={{ opacity: 0, scale: 0.65 }}
                              animate={{ opacity: 1, scale: 1 }}
                              exit={{ opacity: 0, scale: 0.65 }}
                              transition={{ duration: 0.12 }}
                              className="flex items-center justify-center"
                            >
                              <Pause className="h-3.5 w-3.5 fill-current" />
                            </motion.span>
                          ) : (
                            <motion.span
                              key="icon-play"
                              initial={{ opacity: 0, scale: 0.65 }}
                              animate={{ opacity: 1, scale: 1 }}
                              exit={{ opacity: 0, scale: 0.65 }}
                              transition={{ duration: 0.12 }}
                              className="flex items-center justify-center"
                            >
                              <Play className="ml-0.5 h-3.5 w-3.5 fill-current" />
                            </motion.span>
                          )}
                        </AnimatePresence>
                      </button>

                      <button
                        type="button"
                        disabled={!media.canNext}
                        onClick={(event) => {
                          event.stopPropagation();
                          void handleMediaStep("next");
                        }}
                        aria-label="Next track"
                        className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl border border-white/[0.1] bg-white/[0.06] text-zinc-200 transition-colors hover:bg-white/[0.14] disabled:opacity-40"
                      >
                        <SkipForward className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          void handleDownloadCurrentMedia();
                        }}
                        aria-label="Download current media"
                        title="Open Download Options for this media"
                        className="flex h-8 cursor-pointer items-center gap-1.5 rounded-xl bg-[#2563eb] px-2.5 text-[11.5px] font-semibold text-white transition-colors hover:bg-[#3b82f6]"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>Download</span>
                      </button>
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          void handleOpenDashboard("uninstaller");
                        }}
                        aria-label="Open Uninstaller Dashboard"
                        className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl border border-white/[0.1] bg-white/[0.06] text-zinc-200 transition-colors hover:bg-white/[0.14]"
                      >
                        <PackageX className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </>
              ) : (
                <>
                  {/* Idle expanded state: Clock + Status + Dashboard shortcuts */}
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <div className="flex h-7 w-7 items-center justify-center rounded-full border border-white/10 bg-white/[0.05]">
                        <KestrelMark className="h-3.5 w-3.5 text-zinc-100" />
                      </div>
                      <div className="leading-tight">
                        <div
                          data-testid="island-clock-full"
                          className="tabular-nums text-[14px] font-semibold tracking-tight text-zinc-50"
                        >
                          {clock.timeFull}
                        </div>
                        <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
                          <span>{clock.dateLabel}</span>
                          <span aria-hidden="true" className="text-zinc-600">
                            ·
                          </span>
                          <span className="inline-flex items-center gap-1 text-emerald-400">
                            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                            Drop / Ctrl+V URL
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {status?.platform === "linux-mock" && (
                        <span className="rounded-full border border-amber-400/20 bg-amber-400/10 px-2 py-0.5 text-[11px] font-medium text-amber-300">
                          Mock
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          handleTogglePin();
                        }}
                        aria-label={
                          pinned
                            ? "Unpin and collapse Island"
                            : "Pin Island open"
                        }
                        title={pinned ? "Unpin and collapse" : "Pin open"}
                        className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border border-white/10 bg-white/[0.04] text-zinc-400 transition-colors hover:border-white/20 hover:bg-white/[0.1] hover:text-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
                      >
                        {pinned ? (
                          <PinOff className="h-3.5 w-3.5" />
                        ) : (
                          <Pin className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        void handleOpenDashboard("downloads");
                      }}
                      className="group flex cursor-pointer items-center gap-2.5 rounded-2xl border border-white/[0.09] bg-white/[0.05] px-3 py-2 text-left transition-colors hover:border-[#3b82f6]/45 hover:bg-white/[0.1] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3b82f6]"
                    >
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white/[0.07] text-zinc-200 transition-colors group-hover:bg-[#2563eb]/25 group-hover:text-[#93c5fd]">
                        <Download className="h-3.5 w-3.5" />
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-[12.5px] font-medium text-zinc-100">
                          Downloads
                        </span>
                        <span className="block truncate text-[11px] text-zinc-500">
                          Queue &amp; links
                        </span>
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        void handleOpenDashboard("uninstaller");
                      }}
                      className="group flex cursor-pointer items-center gap-2.5 rounded-2xl border border-white/[0.09] bg-white/[0.05] px-3 py-2 text-left transition-colors hover:border-white/20 hover:bg-white/[0.1] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
                    >
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-white/[0.07] text-zinc-200 transition-colors group-hover:bg-white/[0.14] group-hover:text-zinc-50">
                        <PackageX className="h-3.5 w-3.5" />
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-[12.5px] font-medium text-zinc-100">
                          Uninstaller
                        </span>
                        <span className="block truncate text-[11px] text-zinc-500">
                          Deep clean
                        </span>
                      </span>
                    </button>
                  </div>
                </>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </motion.section>
    </main>
  );
}
