import { AnimatePresence, motion } from "framer-motion";
import {
  AlertCircle,
  CheckCircle2,
  ClipboardList,
  Disc3,
  Download,
  Film,
  FolderOpen,
  Link2,
  Loader2,
  PackageX,
  Paperclip,
  Pause,
  Pin,
  PinOff,
  Play,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type DragEvent,
} from "react";

import { useClock } from "../hooks/useClock";
import { formatBytes, formatEta, formatSpeed } from "../lib/format";
import {
  EMPTY_DOWNLOADS_SNAPSHOT,
  EMPTY_MEDIA_SESSION,
  addShelfImage,
  addShelfPaths,
  addShelfText,
  clearClipboardHistory,
  clearShelf,
  confirmInterceptDownload,
  controlMediaNext,
  controlMediaPlayPause,
  controlMediaPrevious,
  convertShelfItems,
  copyClipboardEntry,
  copyShelfItems,
  dismissInterceptDownload,
  getDownloadsSnapshot,
  getMediaStatus,
  getPendingIntercepts,
  getSystemGlance,
  getSystemStatus,
  installFfmpeg,
  listClipboardHistory,
  listShelfItems,
  onClipboardUpdated,
  onDownloadsProgress,
  onIslandInterceptQueue,
  onIslandOpenClipboard,
  onIslandToggleExpand,
  onMediaStatus,
  onShelfConvertProgress,
  onWindowDragDrop,
  openDashboard,
  openDownloadFolder,
  openInterceptInDashboard,
  openMediaDownloadOptions,
  openShelfItemFolder,
  pauseDownload,
  removeClipboardEntry,
  removeShelfItem,
  resumeDownload,
  sendClipboardEntryToShelf,
  setIslandMode,
  setIslandToastActive,
  stageDownloadIntercept,
  startShelfDrag,
  toggleClipboardPin,
  type ClipboardEntry,
  type ConvertAction,
  type ConvertProgressEvent,
  type DashboardTab,
  type DownloadQualityPreset,
  type DownloadStatus,
  type DownloadsSnapshot,
  type IslandMode,
  type MediaSessionInfo,
  type PendingIntercept,
  type ShelfItem,
  type SystemGlance,
  type SystemStatus,
} from "../lib/tauri";
import { AudioVisualizer } from "./AudioVisualizer";
import { IslandClipboardView } from "./IslandClipboardView";
import { IslandShelfView } from "./IslandShelfView";
import { KestrelMark } from "./KestrelMark";
import { ProgressRing } from "./ProgressRing";
import { SystemGlanceStrip } from "./SystemGlanceStrip";

const COLLAPSED_WIDTH = 160;
const COLLAPSED_HEIGHT = 34;
const ACTIVE_PILL_WIDTH = 264;
const ACTIVE_PILL_HEIGHT = 38;
const EXPANDED_WIDTH = 388;
const EXPANDED_HEIGHT = 176;
const SHELF_EXPANDED_WIDTH = 404;
const SHELF_EXPANDED_HEIGHT = 236;
const HOVER_CLOSE_DELAY_MS = 220;
const TOAST_DURATION_MS = 3800;
const OPTIMISTIC_MEDIA_LOCK_MS = 700;
const GLANCE_POLL_MS = 1000;

const ISLAND_VIDEO_PRESETS: { id: DownloadQualityPreset; label: string }[] = [
  { id: "best", label: "Best" },
  { id: "1080p", label: "1080p" },
  { id: "720p", label: "720p" },
  { id: "audio", label: "MP3" },
];

function extractFolderBasename(rawDir: string): string {
  const parts = rawDir.replace(/[/\\]+$/, "").split(/[/\\]/);
  return parts[parts.length - 1] || rawDir;
}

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
  const [islandTab, setIslandTab] = useState<"main" | "shelf" | "clipboard">(
    "main",
  );
  const [dragActive, setDragActive] = useState(false);
  const [fileDragActive, setFileDragActive] = useState(false);
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [glance, setGlance] = useState<SystemGlance | null>(null);
  const [shelfItems, setShelfItems] = useState<ShelfItem[]>([]);
  const [clipboardEntries, setClipboardEntries] = useState<ClipboardEntry[]>(
    [],
  );
  const [convertProgress, setConvertProgress] =
    useState<ConvertProgressEvent | null>(null);
  const [ffmpegMissing, setFfmpegMissing] = useState(false);
  const [installingFfmpeg, setInstallingFfmpeg] = useState(false);
  const [downloads, setDownloads] = useState<DownloadsSnapshot>(
    EMPTY_DOWNLOADS_SNAPSHOT,
  );
  const [media, setMedia] = useState<MediaSessionInfo>(EMPTY_MEDIA_SESSION);
  const [livePositionSec, setLivePositionSec] = useState<number | null>(null);
  const [pendingIntercepts, setPendingIntercepts] = useState<
    PendingIntercept[]
  >([]);
  const [interceptQuality, setInterceptQuality] =
    useState<DownloadQualityPreset>("best");
  const [confirmingIntercept, setConfirmingIntercept] = useState(false);
  const [toast, setToast] = useState<IslandToast | null>(null);

  const closeTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const prevExpandedRef = useRef(false);
  const prevStatusesRef = useRef<Map<string, DownloadStatus>>(new Map());
  const mediaOptimisticLockUntilRef = useRef<number>(0);

  const primaryItem = downloads.primaryItem;
  const activeIntercept = pendingIntercepts[0] ?? null;
  const hasLiveDownload =
    downloads.activeCount > 0 ||
    (primaryItem !== null && primaryItem.status === "paused");
  const hasMedia = media.active;
  const hasShelfItems = shelfItems.length > 0;
  const hasCompactBanner =
    dragActive ||
    fileDragActive ||
    hasLiveDownload ||
    toast !== null ||
    hasMedia ||
    hasShelfItems;

  const isEffectiveExpanded =
    expanded || activeIntercept !== null || fileDragActive;
  const showingShelfView =
    !activeIntercept && (islandTab === "shelf" || fileDragActive);
  const showingClipboardView =
    !activeIntercept && !fileDragActive && islandTab === "clipboard";
  const showingTallDrawer = showingShelfView || showingClipboardView;

  const visualMode: IslandMode = isEffectiveExpanded
    ? showingTallDrawer
      ? "shelf"
      : "expanded"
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
      const openShelfDirectly =
        hasShelfItems && !hasLiveDownload && !hasMedia && !activeIntercept;
      const nextTab = openShelfDirectly ? "shelf" : islandTab;
      if (openShelfDirectly) {
        setIslandTab("shelf");
      }
      void setIslandMode(
        (nextTab === "shelf" || nextTab === "clipboard") && !activeIntercept
          ? "shelf"
          : "expanded",
      );
      setExpanded(true);
    }
  }, [
    activeIntercept,
    clearCloseTimer,
    expanded,
    hasLiveDownload,
    hasMedia,
    hasShelfItems,
    islandTab,
  ]);

  const scheduleCollapse = useCallback(() => {
    if (pinned || activeIntercept !== null || fileDragActive) {
      return;
    }
    clearCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      setExpanded(false);
      closeTimerRef.current = null;
    }, HOVER_CLOSE_DELAY_MS);
  }, [activeIntercept, clearCloseTimer, fileDragActive, pinned]);

  const handleTogglePin = useCallback(() => {
    clearCloseTimer();
    if (pinned) {
      setPinned(false);
      setExpanded(false);
    } else {
      void setIslandMode(showingTallDrawer ? "shelf" : "expanded");
      setExpanded(true);
      setPinned(true);
    }
  }, [clearCloseTimer, pinned, showingTallDrawer]);

  const handleOpenShelfTab = useCallback(() => {
    clearCloseTimer();
    setIslandTab("shelf");
    void setIslandMode("shelf");
    setExpanded(true);
  }, [clearCloseTimer]);

  const handleOpenClipboardTab = useCallback(() => {
    clearCloseTimer();
    setIslandTab("clipboard");
    void setIslandMode("shelf");
    setExpanded(true);
    void listClipboardHistory().then((entries) => {
      setClipboardEntries(entries);
    });
  }, [clearCloseTimer]);

  const handleSelectClipboardEntry = useCallback(
    async (entry: ClipboardEntry) => {
      clearCloseTimer();
      try {
        await copyClipboardEntry(entry.id);
        setPinned(false);
        setExpanded(false);
        setIslandTab("main");
        showToast({
          kind: "queued",
          title: "Copied — press Ctrl+V",
        });
      } catch (err) {
        showToast({
          kind: "error",
          title: err instanceof Error ? err.message : "Could not copy clip",
        });
      }
    },
    [clearCloseTimer, showToast],
  );

  const handleTogglePinClipboardEntry = useCallback(async (id: string) => {
    const next = await toggleClipboardPin(id);
    setClipboardEntries(next);
  }, []);

  const handleRemoveClipboardEntry = useCallback(async (id: string) => {
    const next = await removeClipboardEntry(id);
    setClipboardEntries(next);
  }, []);

  const handleClearClipboardHistory = useCallback(async () => {
    const next = await clearClipboardHistory();
    setClipboardEntries(next);
  }, []);

  const handleSendClipboardToShelf = useCallback(
    async (id: string) => {
      try {
        const items = await sendClipboardEntryToShelf(id);
        setShelfItems(items);
        setIslandTab("shelf");
        void setIslandMode("shelf");
      } catch (err) {
        showToast({
          kind: "error",
          title:
            err instanceof Error ? err.message : "Could not move clip to Shelf",
        });
      }
    },
    [showToast],
  );

  const handleSwitchToMainTab = useCallback(() => {
    clearCloseTimer();
    setIslandTab("main");
    void setIslandMode("expanded");
  }, [clearCloseTimer]);

  const handleDragShelfItems = useCallback(
    (ids: string[]) => {
      void startShelfDrag(ids).catch((err) => {
        showToast({
          kind: "error",
          title: err instanceof Error ? err.message : "Could not drag file",
        });
      });
    },
    [showToast],
  );

  const handleCopyShelfItems = useCallback(
    async (ids: string[]) => {
      try {
        await copyShelfItems(ids);
      } catch (err) {
        showToast({
          kind: "error",
          title: err instanceof Error ? err.message : "Copy failed",
        });
      }
    },
    [showToast],
  );

  const handleRemoveShelfItem = useCallback(async (id: string) => {
    const next = await removeShelfItem(id);
    setShelfItems(next);
    if (next.length === 0) {
      setFfmpegMissing(false);
    }
  }, []);

  const handleClearShelf = useCallback(async () => {
    const next = await clearShelf();
    setShelfItems(next);
    setFfmpegMissing(false);
    setConvertProgress(null);
  }, []);

  const handleOpenShelfFolder = useCallback((id: string) => {
    void openShelfItemFolder(id);
  }, []);

  const handleConvertShelfItems = useCallback(
    async (ids: string[], action: ConvertAction) => {
      setFfmpegMissing(false);
      try {
        const created = await convertShelfItems(ids, action);
        const refreshed = await listShelfItems();
        setShelfItems(refreshed);
        showToast({
          kind: "queued",
          title: `Ready on Shelf: ${created.name}`,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes("FFMPEG_MISSING")) {
          setFfmpegMissing(true);
        } else {
          showToast({
            kind: "error",
            title: msg || "Conversion failed",
          });
        }
      }
    },
    [showToast],
  );

  const handleInstallFfmpegFromShelf = useCallback(async () => {
    setInstallingFfmpeg(true);
    try {
      await installFfmpeg();
      setFfmpegMissing(false);
      showToast({
        kind: "queued",
        title: "FFmpeg installed — ready to convert",
      });
    } catch (err) {
      showToast({
        kind: "error",
        title: err instanceof Error ? err.message : "FFmpeg install failed",
      });
    } finally {
      setInstallingFfmpeg(false);
    }
  }, [showToast]);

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
        const staged = await stageDownloadIntercept({ url, source: "drop" });
        if (staged) {
          setPendingIntercepts((prev) => {
            if (prev.some((entry) => entry.id === staged.id)) {
              return prev;
            }
            return [...prev.filter((entry) => entry.url !== staged.url), staged];
          });
          setInterceptQuality("best");
          clearCloseTimer();
          void setIslandMode("expanded");
          setExpanded(true);
        }
      } catch (err) {
        showToast({
          kind: "error",
          title: err instanceof Error ? err.message : "Could not stage link",
        });
      }
    },
    [clearCloseTimer, showToast],
  );

  const handleConfirmIntercept = useCallback(async () => {
    if (!activeIntercept) return;
    setConfirmingIntercept(true);
    try {
      const preset =
        activeIntercept.engine === "ytdlp" ? interceptQuality : undefined;
      await confirmInterceptDownload(activeIntercept.id, preset);
      const remaining = pendingIntercepts.slice(1);
      setPendingIntercepts(remaining);
      setInterceptQuality("best");
      if (remaining.length === 0) {
        setPinned(false);
        setExpanded(false);
      }
      showToast({
        kind: "queued",
        title: `Started: ${activeIntercept.filename}`,
      });
    } catch (err) {
      showToast({
        kind: "error",
        title: err instanceof Error ? err.message : "Failed to start download",
      });
    } finally {
      setConfirmingIntercept(false);
    }
  }, [activeIntercept, interceptQuality, pendingIntercepts, showToast]);

  const handleOpenInterceptOptions = useCallback(async () => {
    if (!activeIntercept) return;
    try {
      await openInterceptInDashboard(activeIntercept.id);
      const remaining = pendingIntercepts.slice(1);
      setPendingIntercepts(remaining);
      if (remaining.length === 0) {
        setPinned(false);
        setExpanded(false);
      }
    } catch (err) {
      showToast({
        kind: "error",
        title:
          err instanceof Error ? err.message : "Could not open options dialog",
      });
    }
  }, [activeIntercept, pendingIntercepts, showToast]);

  const handleDismissIntercept = useCallback(async () => {
    if (!activeIntercept) return;
    await dismissInterceptDownload(activeIntercept.id);
    const remaining = pendingIntercepts.slice(1);
    setPendingIntercepts(remaining);
    setInterceptQuality("best");
    if (remaining.length === 0) {
      setPinned(false);
      setExpanded(false);
    }
  }, [activeIntercept, pendingIntercepts]);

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
    void listShelfItems().then((items) => {
      if (active) {
        setShelfItems(items);
      }
    });
    void listClipboardHistory().then((entries) => {
      if (active) {
        setClipboardEntries(entries);
      }
    });
    void getPendingIntercepts().then((queue) => {
      if (active && queue.length > 0) {
        setPendingIntercepts(queue);
        setInterceptQuality("best");
        clearCloseTimer();
        void setIslandMode("expanded");
        setExpanded(true);
      }
    });

    let unlistenDownloads: (() => void) | null = null;
    let unlistenMedia: (() => void) | null = null;
    let unlistenHotkey: (() => void) | null = null;
    let unlistenClipboardHotkey: (() => void) | null = null;
    let unlistenClipboardUpdated: (() => void) | null = null;
    let unlistenIntercept: (() => void) | null = null;
    let unlistenConvert: (() => void) | null = null;
    let unlistenDragDrop: (() => void) | null = null;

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

    void onIslandInterceptQueue((queue) => {
      if (!active) return;
      setPendingIntercepts(queue);
      if (queue.length > 0) {
        setInterceptQuality("best");
        clearCloseTimer();
        void setIslandMode("expanded");
        setExpanded(true);
      }
    }).then((fn) => {
      unlistenIntercept = fn;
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

    void onIslandOpenClipboard(() => {
      if (!active) return;
      clearCloseTimer();
      setIslandTab("clipboard");
      void setIslandMode("shelf");
      setExpanded(true);
      setPinned(true);
      void listClipboardHistory().then((entries) => {
        if (active) {
          setClipboardEntries(entries);
        }
      });
    }).then((fn) => {
      unlistenClipboardHotkey = fn;
    });

    void onClipboardUpdated((entries) => {
      if (active) {
        setClipboardEntries(entries);
      }
    }).then((fn) => {
      unlistenClipboardUpdated = fn;
    });

    void onShelfConvertProgress((event) => {
      if (!active) return;
      setConvertProgress(event);
      if (event.done) {
        void listShelfItems().then((items) => {
          if (active) {
            setShelfItems(items);
          }
        });
      }
    }).then((fn) => {
      unlistenConvert = fn;
    });

    void onWindowDragDrop((event) => {
      if (!active) return;
      if (event.type === "enter" || event.type === "over") {
        clearCloseTimer();
        setFileDragActive(true);
        setIslandTab("shelf");
        void setIslandMode("shelf");
      } else if (event.type === "drop") {
        setFileDragActive(false);
        const droppedPaths = event.paths ?? [];
        if (droppedPaths.length > 0) {
          clearCloseTimer();
          void addShelfPaths(droppedPaths).then((items) => {
            if (!active) return;
            setShelfItems(items);
            setIslandTab("shelf");
            void setIslandMode("shelf");
            setExpanded(true);
            setPinned(true);
          });
        }
      } else if (event.type === "leave") {
        setFileDragActive(false);
      }
    }).then((fn) => {
      unlistenDragDrop = fn;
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
      if (unlistenClipboardHotkey) unlistenClipboardHotkey();
      if (unlistenClipboardUpdated) unlistenClipboardUpdated();
      if (unlistenIntercept) unlistenIntercept();
      if (unlistenConvert) unlistenConvert();
      if (unlistenDragDrop) unlistenDragDrop();
    };
  }, [applyDownloadsSnapshot, applyIncomingMedia, clearCloseTimer]);

  // Poll System Glance (CPU / RAM / Net) ONLY while expanded so collapsed idle uses 0% CPU.
  useEffect(() => {
    if (!isEffectiveExpanded) {
      return;
    }
    let active = true;
    const sample = () => {
      void getSystemGlance()
        .then((next) => {
          if (active) {
            setGlance(next);
          }
        })
        .catch(() => {});
    };
    sample();
    const timer = window.setInterval(sample, GLANCE_POLL_MS);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [isEffectiveExpanded]);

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
    prevExpandedRef.current = isEffectiveExpanded;
    if (!isEffectiveExpanded && !wasExpanded) {
      void setIslandMode(hasCompactBanner ? "active" : "idle");
    }
  }, [hasCompactBanner, isEffectiveExpanded]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (activeIntercept) {
          void handleDismissIntercept();
          return;
        }
        if (expanded) {
          clearCloseTimer();
          setPinned(false);
          setExpanded(false);
        }
      }
    };
    const onPaste = (event: ClipboardEvent) => {
      if (!isEffectiveExpanded) {
        return;
      }
      const clipItems = event.clipboardData?.items;
      if (clipItems) {
        for (const clipItem of Array.from(clipItems)) {
          if (clipItem.type.startsWith("image/")) {
            const file = clipItem.getAsFile();
            if (file) {
              event.preventDefault();
              const ext = clipItem.type.split("/")[1] || "png";
              const reader = new FileReader();
              reader.onload = () => {
                if (typeof reader.result === "string") {
                  void addShelfImage(reader.result, ext).then((items) => {
                    setShelfItems(items);
                    setIslandTab("shelf");
                    void setIslandMode("shelf");
                    setPinned(true);
                  });
                }
              };
              reader.readAsDataURL(file);
              return;
            }
          }
        }
      }

      const pasted = event.clipboardData?.getData("text/plain") ?? "";
      const url = extractDroppedHttpUrl(pasted);
      if (url) {
        event.preventDefault();
        void enqueueDroppedOrPastedUrl(url);
        return;
      }

      const trimmed = pasted.trim();
      if (trimmed.length > 0) {
        event.preventDefault();
        void addShelfText(trimmed).then((items) => {
          setShelfItems(items);
          setIslandTab("shelf");
          void setIslandMode("shelf");
          setPinned(true);
        });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("paste", onPaste);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("paste", onPaste);
    };
  }, [
    activeIntercept,
    clearCloseTimer,
    enqueueDroppedOrPastedUrl,
    expanded,
    handleDismissIntercept,
    isEffectiveExpanded,
  ]);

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
    visualMode === "shelf"
      ? SHELF_EXPANDED_WIDTH
      : visualMode === "expanded"
        ? EXPANDED_WIDTH
        : visualMode === "active"
          ? ACTIVE_PILL_WIDTH
          : COLLAPSED_WIDTH;

  const targetHeight =
    visualMode === "shelf"
      ? SHELF_EXPANDED_HEIGHT
      : visualMode === "expanded"
        ? EXPANDED_HEIGHT
        : visualMode === "active"
          ? ACTIVE_PILL_HEIGHT
          : COLLAPSED_HEIGHT;

  // Use exact half-height pill radii (17px / 19px) instead of 9999px so Framer Motion's
  // spring never overshoots negative (which CSS clamps to 0px square corners mid-transition).
  const targetRadius =
    visualMode === "shelf" || visualMode === "expanded"
      ? 28
      : visualMode === "active"
        ? Math.round(ACTIVE_PILL_HEIGHT / 2)
        : Math.round(COLLAPSED_HEIGHT / 2);

  return (
    <main className="flex h-full w-full items-start justify-center bg-transparent pt-1.5">
      <motion.section
        aria-label="Kestrel Dynamic Island"
        data-testid="dynamic-island"
        data-expanded={isEffectiveExpanded ? "true" : "false"}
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
          if (!isEffectiveExpanded) {
            void setIslandMode(hasCompactBanner ? "active" : "idle");
          }
        }}
        onClick={() => {
          if (!isEffectiveExpanded && toast?.kind === "success" && toast.itemId) {
            void handleOpenFolder(toast.itemId);
            setToast(null);
            void setIslandToastActive(false);
            return;
          }
          if (!isEffectiveExpanded) {
            const nextMode =
              hasShelfItems && !hasLiveDownload && !hasMedia ? "shelf" : "expanded";
            if (nextMode === "shelf") {
              setIslandTab("shelf");
            }
            void setIslandMode(nextMode);
            setExpanded(true);
            setPinned(true);
          }
        }}
        className={`relative overflow-hidden border bg-[#131422]/96 text-[#E9E8F8] shadow-[0_16px_38px_-12px_rgba(10,11,24,0.88),inset_0_1px_0_rgba(233,232,248,0.14)] backdrop-blur-xl will-change-[width,height,border-radius] transition-colors ${
          dragActive || fileDragActive || activeIntercept !== null
            ? "border-[#8DB9F0]/80 ring-2 ring-[#8DB9F0]/35"
            : "border-[#2E314A]"
        }`}
        style={{ transform: "translateZ(0)" }}
      >
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-x-6 top-0 h-px bg-gradient-to-r from-transparent to-transparent ${
            activeIntercept !== null ? "via-[#8DB9F0]/85" : "via-[#E9E8F8]/35"
          }`}
        />

        <AnimatePresence mode="popLayout" initial={false}>
          {dragActive && !isEffectiveExpanded ? (
            <motion.div
              key="pill-drop"
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.94 }}
              transition={{ duration: 0.14, ease: "easeOut" }}
              className="flex h-full w-full items-center justify-center gap-2 px-3 text-xs font-semibold text-[#8DB9F0]"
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
                <KestrelMark className="h-3.5 w-3.5 text-[#8DB9F0]" />
                <span
                  className="h-1.5 w-1.5 rounded-full bg-emerald-400"
                  title="Kestrel standby"
                />
              </div>

              <span
                data-testid="island-clock-compact"
                className="tabular-nums text-[12.5px] font-medium tracking-tight text-[#E9E8F8]"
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
                <span className="truncate text-[12px] font-medium text-[#E9E8F8]">
                  {primaryItem.filename}
                </span>
                {downloads.activeCount > 1 && (
                  <span className="shrink-0 rounded-full bg-[#E9E8F8]/12 px-1.5 py-0.5 text-[11px] font-medium text-[#E9E8F8] tabular-nums">
                    +{downloads.activeCount - 1}
                  </span>
                )}
              </div>

              <span
                data-testid="island-download-speed"
                className={`shrink-0 tabular-nums text-[11.5px] font-semibold ${
                  primaryItem.status === "paused"
                    ? "text-[#F5B69E]"
                    : "text-[#8DB9F0]"
                }`}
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
                        ? "scale-100 ring-[#8DB9F0]/60"
                        : "scale-95 opacity-70 ring-[#E9E8F8]/20"
                    }`}
                  />
                ) : (
                  <span
                    className={`flex h-5.5 w-5.5 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[#8DB9F0]/35 via-[#E9E8F8]/20 to-[#F5B69E]/35 text-[#E9E8F8] ring-1 ring-[#E9E8F8]/15 ${
                      media.playbackState === "playing"
                        ? "kestrel-vinyl-spin"
                        : "opacity-65"
                    }`}
                  >
                    <Disc3 className="h-3.5 w-3.5" />
                  </span>
                )}
                <span className="truncate text-[12px] font-medium text-[#E9E8F8]">
                  {media.title || media.artist}
                </span>
              </div>
              <AudioVisualizer
                playing={media.playbackState === "playing"}
                size="compact"
              />
            </motion.div>
          ) : visualMode === "active" && hasShelfItems ? (
            <motion.div
              key="pill-shelf"
              data-testid="island-shelf-pill"
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.94 }}
              transition={{ duration: 0.14, ease: "easeOut" }}
              className="flex h-full w-full cursor-pointer items-center justify-between gap-2 px-3"
            >
              <div className="flex min-w-0 items-center gap-2">
                <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[#8DB9F0]/20 text-[#8DB9F0]">
                  <Paperclip className="h-3 w-3" />
                </span>
                <span className="truncate text-[12px] font-medium text-[#E9E8F8]">
                  {shelfItems.length === 1
                    ? shelfItems[0].name
                    : `${shelfItems.length} items on Shelf`}
                </span>
              </div>
              <span className="shrink-0 rounded-full bg-[#8DB9F0]/18 px-1.5 py-0.5 text-[10.5px] font-semibold tabular-nums text-[#8DB9F0]">
                Shelf
              </span>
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
              {activeIntercept ? (
                <div
                  data-testid="island-intercept-card"
                  className="flex h-full w-full flex-col justify-between"
                >
                  {/* Top row: Detected download identity + dismiss */}
                  <div className="flex items-center justify-between gap-2.5">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#8DB9F0]/20 text-[#8DB9F0] ring-1 ring-[#8DB9F0]/40">
                        {activeIntercept.engine === "ytdlp" ? (
                          <Film className="h-4 w-4" />
                        ) : (
                          <Download className="h-4 w-4" />
                        )}
                      </div>
                      <div className="min-w-0 leading-tight">
                        <div className="flex items-center gap-1.5">
                          <span className="truncate text-[13px] font-semibold text-[#E9E8F8]">
                            {activeIntercept.filename}
                          </span>
                          {pendingIntercepts.length > 1 && (
                            <span className="shrink-0 rounded-full bg-[#F5B69E]/25 px-1.5 py-0.5 text-[11px] font-semibold text-[#F5B69E] tabular-nums">
                              +{pendingIntercepts.length - 1}
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[#A8AACB] tabular-nums">
                          <span className="truncate">{activeIntercept.host}</span>
                          <span aria-hidden="true" className="text-[#686B8F]">
                            ·
                          </span>
                          <span className="shrink-0 text-[#E9E8F8]/90">
                            {activeIntercept.fileSizeBytes
                              ? formatBytes(activeIntercept.fileSizeBytes)
                              : activeIntercept.engine === "ytdlp"
                                ? "Video stream"
                                : "aria2c ×16"}
                          </span>
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        void handleDismissIntercept();
                      }}
                      aria-label="Cancel intercepted download"
                      title="Dismiss"
                      className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full border border-[#E9E8F8]/12 bg-[#E9E8F8]/[0.06] text-[#A8AACB] transition-colors hover:border-[#E9E8F8]/25 hover:bg-[#E9E8F8]/[0.14] hover:text-[#E9E8F8]"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  {/* Middle row: Inline options (video quality presets OR direct file summary) */}
                  {activeIntercept.engine === "ytdlp" ? (
                    <div
                      role="group"
                      aria-label="Video quality preset"
                      className="grid grid-cols-4 gap-1.5"
                    >
                      {ISLAND_VIDEO_PRESETS.map((preset) => {
                        const selected = interceptQuality === preset.id;
                        return (
                          <button
                            key={preset.id}
                            type="button"
                            aria-pressed={selected}
                            onClick={(event) => {
                              event.stopPropagation();
                              setInterceptQuality(preset.id);
                            }}
                            className={`h-7 cursor-pointer rounded-lg border text-[11.5px] font-medium transition-colors ${
                              selected
                                ? "border-[#8DB9F0] bg-[#8DB9F0]/22 text-[#E9E8F8]"
                                : "border-[#E9E8F8]/10 bg-[#E9E8F8]/[0.04] text-[#A8AACB] hover:bg-[#E9E8F8]/[0.1] hover:text-[#E9E8F8]"
                            }`}
                          >
                            {preset.label}
                          </button>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="flex items-center justify-between gap-2 rounded-lg border border-[#E9E8F8]/10 bg-[#E9E8F8]/[0.04] px-2.5 py-1.5 text-[11px] text-[#A8AACB]">
                      <span className="flex min-w-0 items-center gap-1.5">
                        <FolderOpen className="h-3.5 w-3.5 shrink-0 text-[#F5B69E]" />
                        <span className="truncate">
                          Save to{" "}
                          <strong className="font-medium text-[#E9E8F8]">
                            {extractFolderBasename(activeIntercept.saveDir)}
                          </strong>
                        </span>
                      </span>
                      <span className="shrink-0 font-mono text-[11px] text-[#8DB9F0]">
                        aria2c ×16
                      </span>
                    </div>
                  )}

                  {/* Bottom row: IDM-style Cancel / More Options / Start Download */}
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        void handleDismissIntercept();
                      }}
                      className="h-8 cursor-pointer rounded-xl border border-[#E9E8F8]/12 bg-[#E9E8F8]/[0.06] px-3 text-[11.5px] font-medium text-[#E9E8F8]/85 transition-colors hover:bg-[#E9E8F8]/[0.13] hover:text-[#E9E8F8]"
                    >
                      Cancel
                    </button>

                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        void handleOpenInterceptOptions();
                      }}
                      aria-label="More download options"
                      title="Rename file or change save folder in Dashboard"
                      className="flex h-8 cursor-pointer items-center gap-1.5 rounded-xl border border-[#E9E8F8]/12 bg-[#E9E8F8]/[0.06] px-2.5 text-[11.5px] font-medium text-[#E9E8F8] transition-colors hover:bg-[#E9E8F8]/[0.13]"
                    >
                      <SlidersHorizontal className="h-3.5 w-3.5 text-[#F5B69E]" />
                      <span>Options</span>
                    </button>

                    <button
                      type="button"
                      disabled={confirmingIntercept}
                      onClick={(event) => {
                        event.stopPropagation();
                        void handleConfirmIntercept();
                      }}
                      className="flex h-8 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#8DB9F0] px-3 text-[12px] font-semibold text-[#11182B] transition-colors hover:bg-[#A4C8F5] disabled:opacity-55"
                    >
                      {confirmingIntercept ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Download className="h-3.5 w-3.5" />
                      )}
                      <span>
                        {confirmingIntercept ? "Starting..." : "Start Download"}
                      </span>
                    </button>
                  </div>
                </div>
              ) : showingClipboardView ? (
                <IslandClipboardView
                  entries={clipboardEntries}
                  pinned={pinned}
                  hasOtherActivity={hasLiveDownload || hasMedia}
                  glance={glance}
                  onSwitchToMain={handleSwitchToMainTab}
                  onTogglePinIsland={handleTogglePin}
                  onSelectEntry={(entry) => {
                    void handleSelectClipboardEntry(entry);
                  }}
                  onTogglePinEntry={(id) => {
                    void handleTogglePinClipboardEntry(id);
                  }}
                  onSendToShelf={(id) => {
                    void handleSendClipboardToShelf(id);
                  }}
                  onRemoveEntry={(id) => {
                    void handleRemoveClipboardEntry(id);
                  }}
                  onClearUnpinned={() => {
                    void handleClearClipboardHistory();
                  }}
                />
              ) : showingShelfView ? (
                <IslandShelfView
                  items={shelfItems}
                  pinned={pinned}
                  hasOtherActivity={hasLiveDownload || hasMedia}
                  convertProgress={convertProgress}
                  ffmpegMissing={ffmpegMissing}
                  installingFfmpeg={installingFfmpeg}
                  glance={glance}
                  onSwitchToMain={handleSwitchToMainTab}
                  onTogglePin={handleTogglePin}
                  onDragItems={handleDragShelfItems}
                  onCopyItems={handleCopyShelfItems}
                  onOpenFolder={handleOpenShelfFolder}
                  onRemoveItem={(id) => {
                    void handleRemoveShelfItem(id);
                  }}
                  onClearAll={() => {
                    void handleClearShelf();
                  }}
                  onConvert={(ids, action) => {
                    void handleConvertShelfItems(ids, action);
                  }}
                  onInstallFfmpeg={() => {
                    void handleInstallFfmpegFromShelf();
                  }}
                />
              ) : hasLiveDownload && primaryItem ? (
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
                        <div className="truncate text-[13px] font-semibold text-[#E9E8F8]">
                          {primaryItem.filename}
                        </div>
                        <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[#A8AACB] tabular-nums">
                          <span
                            className={`font-medium ${
                              primaryItem.status === "paused"
                                ? "text-[#F5B69E]"
                                : "text-[#8DB9F0]"
                            }`}
                          >
                            {primaryItem.status === "paused"
                              ? "Paused"
                              : formatSpeed(primaryItem.speedBytesPerSec)}
                          </span>
                          <span aria-hidden="true" className="text-[#686B8F]">
                            ·
                          </span>
                          <span>{Math.round(primaryItem.progress)}%</span>
                          <span aria-hidden="true" className="text-[#686B8F]">
                            ·
                          </span>
                          <span>ETA {formatEta(primaryItem.etaSeconds)}</span>
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          handleOpenShelfTab();
                        }}
                        aria-label="Open File Shelf"
                        title="Open File Shelf"
                        className="flex h-7 cursor-pointer items-center gap-1 rounded-full border border-[#E9E8F8]/12 bg-[#E9E8F8]/[0.05] px-2 text-[10.5px] font-medium text-[#A8AACB] transition-colors hover:border-[#8DB9F0]/45 hover:bg-[#8DB9F0]/14 hover:text-[#E9E8F8]"
                      >
                        <Paperclip className="h-3 w-3 text-[#8DB9F0]" />
                        {shelfItems.length > 0 && (
                          <span className="tabular-nums text-[#8DB9F0]">
                            {shelfItems.length}
                          </span>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          handleTogglePin();
                        }}
                        aria-label={
                          pinned ? "Unpin and collapse Island" : "Pin Island open"
                        }
                        className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full border border-[#E9E8F8]/12 bg-[#E9E8F8]/[0.05] text-[#A8AACB] transition-colors hover:border-[#E9E8F8]/25 hover:bg-[#E9E8F8]/[0.12] hover:text-[#E9E8F8]"
                      >
                        {pinned ? (
                          <PinOff className="h-3.5 w-3.5" />
                        ) : (
                          <Pin className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E9E8F8]/[0.1]">
                    <div
                      className={`h-full rounded-full transition-[width] duration-300 ${
                        primaryItem.status === "paused"
                          ? "bg-[#F5B69E]"
                          : "bg-[#8DB9F0]"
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
                      className="flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-[#E9E8F8]/12 bg-[#E9E8F8]/[0.06] px-2.5 py-1.5 text-[11.5px] font-medium text-[#E9E8F8] transition-colors hover:border-[#8DB9F0]/50 hover:bg-[#8DB9F0]/18 disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      {primaryItem.status === "paused" ? (
                        <>
                          <Play className="h-3.5 w-3.5 text-[#8DB9F0]" />
                          <span>Resume</span>
                        </>
                      ) : (
                        <>
                          <Pause className="h-3.5 w-3.5 text-[#F5B69E]" />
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
                      className="flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-[#E9E8F8]/12 bg-[#E9E8F8]/[0.06] px-2.5 py-1.5 text-[11.5px] font-medium text-[#E9E8F8] transition-colors hover:border-[#E9E8F8]/25 hover:bg-[#E9E8F8]/[0.13]"
                    >
                      <FolderOpen className="h-3.5 w-3.5 text-[#A8AACB]" />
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
                      className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-[#8DB9F0]/35 bg-[#8DB9F0]/20 text-[#8DB9F0] transition-colors hover:bg-[#8DB9F0]/32"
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
                      className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-[#E9E8F8]/12 bg-[#E9E8F8]/[0.06] text-[#E9E8F8] transition-colors hover:bg-[#E9E8F8]/[0.14]"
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
                        className="relative h-11 w-11 shrink-0 overflow-hidden rounded-xl border border-[#E9E8F8]/18 bg-[#1B1D30] shadow-md"
                      >
                        {media.thumbnailDataUrl ? (
                          <img
                            src={media.thumbnailDataUrl}
                            alt=""
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-[#8DB9F0]/35 via-[#1C1E32] to-[#F5B69E]/30 text-[#E9E8F8]">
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
                        <div className="truncate text-[13px] font-semibold text-[#E9E8F8]">
                          {media.title || "Now Playing"}
                        </div>
                        <div className="mt-0.5 truncate text-[11.5px] text-[#A8AACB]">
                          {media.artist
                            ? `${media.artist} · ${media.sourceApp}`
                            : media.sourceApp}
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <AudioVisualizer
                        playing={media.playbackState === "playing"}
                        size="expanded"
                      />
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          handleOpenShelfTab();
                        }}
                        aria-label="Open File Shelf"
                        title="Open File Shelf"
                        className="flex h-7 cursor-pointer items-center gap-1 rounded-full border border-[#E9E8F8]/12 bg-[#E9E8F8]/[0.06] px-2 text-[10.5px] font-medium text-[#A8AACB] transition-colors hover:border-[#8DB9F0]/45 hover:bg-[#8DB9F0]/14 hover:text-[#E9E8F8]"
                      >
                        <Paperclip className="h-3 w-3 text-[#8DB9F0]" />
                        {shelfItems.length > 0 && (
                          <span className="tabular-nums text-[#8DB9F0]">
                            {shelfItems.length}
                          </span>
                        )}
                      </button>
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
                        className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full border border-[#E9E8F8]/12 bg-[#E9E8F8]/[0.06] text-[#A8AACB] transition-colors hover:border-[#E9E8F8]/25 hover:bg-[#E9E8F8]/[0.14] hover:text-[#E9E8F8]"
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
                    <div className="relative z-10 flex items-center gap-2 text-[11px] text-[#A8AACB] tabular-nums">
                      <span className="w-8 shrink-0 text-left">
                        {formatMediaClock(livePositionSec ?? media.positionSeconds ?? 0)}
                      </span>
                      <div className="h-1 flex-1 overflow-hidden rounded-full bg-[#E9E8F8]/[0.14]">
                        <div
                          className={`h-full rounded-full transition-[width] duration-500 ${
                            media.playbackState === "playing"
                              ? "bg-gradient-to-r from-[#8DB9F0] via-[#E9E8F8] to-[#F5B69E]"
                              : "bg-[#F5B69E]/60"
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
                    <div className="relative z-10 flex items-center justify-between text-[11px] text-[#A8AACB]">
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            media.playbackState === "playing"
                              ? "bg-[#8DB9F0]"
                              : "bg-[#F5B69E]"
                          }`}
                        />
                        <span>
                          {media.playbackState === "playing"
                            ? "Playing"
                            : "Paused"}
                        </span>
                      </span>
                      <span className="text-[#8284A6]">{media.sourceApp}</span>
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
                        className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl border border-[#E9E8F8]/12 bg-[#E9E8F8]/[0.06] text-[#E9E8F8] transition-colors hover:bg-[#E9E8F8]/[0.14] disabled:opacity-40"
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
                        className="flex h-8 w-11 cursor-pointer items-center justify-center rounded-xl bg-[#8DB9F0] text-[#11182B] transition-colors hover:bg-[#A4C8F5] active:scale-95"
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
                        className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl border border-[#E9E8F8]/12 bg-[#E9E8F8]/[0.06] text-[#E9E8F8] transition-colors hover:bg-[#E9E8F8]/[0.14] disabled:opacity-40"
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
                        className="flex h-8 cursor-pointer items-center gap-1.5 rounded-xl bg-[#8DB9F0] px-2.5 text-[11.5px] font-semibold text-[#11182B] transition-colors hover:bg-[#A4C8F5]"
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
                        className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl border border-[#E9E8F8]/12 bg-[#E9E8F8]/[0.06] text-[#E9E8F8] transition-colors hover:bg-[#E9E8F8]/[0.14]"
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
                      <div className="flex h-7 w-7 items-center justify-center rounded-full border border-[#8DB9F0]/25 bg-[#8DB9F0]/15">
                        <KestrelMark className="h-3.5 w-3.5 text-[#8DB9F0]" />
                      </div>
                      <div className="leading-tight">
                        <div
                          data-testid="island-clock-full"
                          className="tabular-nums text-[14px] font-semibold tracking-tight text-[#E9E8F8]"
                        >
                          {clock.timeFull}
                        </div>
                        <div className="flex items-center gap-1.5 text-[11px] text-[#A8AACB]">
                          <span>{clock.dateLabel}</span>
                          <span aria-hidden="true" className="text-[#686B8F]">
                            ·
                          </span>
                          <span className="inline-flex items-center gap-1 text-[#8DB9F0]">
                            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                            Drop files / URL
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {status?.platform === "linux-mock" && (
                        <span className="rounded-full border border-[#F5B69E]/30 bg-[#F5B69E]/15 px-2 py-0.5 text-[11px] font-medium text-[#F5B69E]">
                          Mock
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          handleOpenShelfTab();
                        }}
                        aria-label="Open File Shelf"
                        title="Open File Shelf & Quick Convert"
                        className="flex h-7 cursor-pointer items-center gap-1 rounded-full border border-[#E9E8F8]/12 bg-[#E9E8F8]/[0.05] px-2.5 text-[11px] font-medium text-[#C9CBE6] transition-colors hover:border-[#8DB9F0]/50 hover:bg-[#8DB9F0]/15 hover:text-[#E9E8F8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8DB9F0]"
                      >
                        <Paperclip className="h-3 w-3 text-[#8DB9F0]" />
                        <span>Shelf</span>
                        {shelfItems.length > 0 && (
                          <span className="rounded-full bg-[#8DB9F0]/22 px-1 text-[10px] font-semibold tabular-nums text-[#8DB9F0]">
                            {shelfItems.length}
                          </span>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          handleOpenClipboardTab();
                        }}
                        aria-label="Open Clipboard History"
                        title="Clipboard History (Alt+V)"
                        className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border border-[#E9E8F8]/12 bg-[#E9E8F8]/[0.05] text-[#A8AACB] transition-colors hover:border-[#F5B69E]/50 hover:bg-[#F5B69E]/15 hover:text-[#F5B69E] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8DB9F0]"
                      >
                        <ClipboardList className="h-3.5 w-3.5" />
                      </button>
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
                        className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border border-[#E9E8F8]/12 bg-[#E9E8F8]/[0.05] text-[#A8AACB] transition-colors hover:border-[#E9E8F8]/25 hover:bg-[#E9E8F8]/[0.12] hover:text-[#E9E8F8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8DB9F0]"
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
                      className="group flex cursor-pointer items-center gap-2.5 rounded-2xl border border-[#E9E8F8]/12 bg-[#E9E8F8]/[0.05] px-3 py-2 text-left transition-colors hover:border-[#8DB9F0]/50 hover:bg-[#8DB9F0]/14 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8DB9F0]"
                    >
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#8DB9F0]/18 text-[#8DB9F0] transition-colors group-hover:bg-[#8DB9F0]/28">
                        <Download className="h-3.5 w-3.5" />
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-[12.5px] font-medium text-[#E9E8F8]">
                          Downloads
                        </span>
                        <span className="block truncate text-[11px] text-[#A8AACB]">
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
                      className="group flex cursor-pointer items-center gap-2.5 rounded-2xl border border-[#E9E8F8]/12 bg-[#E9E8F8]/[0.05] px-3 py-2 text-left transition-colors hover:border-[#F5B69E]/50 hover:bg-[#F5B69E]/14 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F5B69E]"
                    >
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#F5B69E]/18 text-[#F5B69E] transition-colors group-hover:bg-[#F5B69E]/28">
                        <PackageX className="h-3.5 w-3.5" />
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-[12.5px] font-medium text-[#E9E8F8]">
                          Uninstaller
                        </span>
                        <span className="block truncate text-[11px] text-[#A8AACB]">
                          Deep clean
                        </span>
                      </span>
                    </button>
                  </div>

                  <SystemGlanceStrip glance={glance} />
                </>
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </motion.section>
    </main>
  );
}
