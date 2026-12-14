import { AnimatePresence, motion } from "framer-motion";
import { ImageSquare, Link } from "@phosphor-icons/react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type DragEvent,
} from "react";

import { useClock } from "../hooks/useClock";
import { formatBytes } from "../lib/format";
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
  onIslandUnifiedDrop,
  onMediaStatus,
  onShelfConvertProgress,
  onSmartBoostTriggered,
  onWindowDragDrop,
  openDashboard,
  openDownloadFolder,
  openDownloadedFile,
  openInterceptInDashboard,
  openMediaDownloadOptions,
  openShelfItemFolder,
  pauseDownload,
  removeClipboardEntry,
  removeShelfItem,
  resumeDownload,
  runPcBoost,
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
import { IslandClipboardView } from "./IslandClipboardView";
import { IslandShelfView } from "./IslandShelfView";
import {
  IslandCompactPills,
  type IslandToast,
} from "./island/IslandCompactPills";
import { IslandCompletedCard } from "./island/IslandCompletedCard";
import { IslandDownloadCard } from "./island/IslandDownloadCard";
import { IslandIdleCard } from "./island/IslandIdleCard";
import { IslandInterceptCard } from "./island/IslandInterceptCard";
import { IslandMediaCard } from "./island/IslandMediaCard";

const COLLAPSED_WIDTH = 160;
const COLLAPSED_HEIGHT = 34;
const ACTIVE_PILL_WIDTH = 264;
const ACTIVE_PILL_HEIGHT = 38;
const EXPANDED_WIDTH = 388;
const EXPANDED_HEIGHT = 196;
const SHELF_EXPANDED_WIDTH = 404;
const SHELF_EXPANDED_HEIGHT = 236;
const HOVER_CLOSE_DELAY_MS = 220;
const TOAST_DURATION_MS = 3800;
const COMPLETED_TOAST_DURATION_MS = 6500;
const OPTIMISTIC_MEDIA_LOCK_MS = 700;
const GLANCE_POLL_MS = 1000;

const ISLAND_SPRING = {
  type: "spring" as const,
  stiffness: 430,
  damping: 32,
  mass: 0.8,
};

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

function extractDroppedHtmlUrl(html: string): string | null {
  if (!html) return null;
  const decode = (v: string) =>
    v
      .replace(/&amp;/g, "&")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'");
  const imgMatch = html.match(/<img\b[^>]*\bsrc=["'](https?:\/\/[^"']+)["']/i);
  if (imgMatch?.[1]) {
    return decode(imgMatch[1]);
  }
  const anchorMatch = html.match(/<a\b[^>]*\bhref=["'](https?:\/\/[^"']+)["']/i);
  if (anchorMatch?.[1]) {
    return decode(anchorMatch[1]);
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
  const [dragHint, setDragHint] = useState<"url" | "image" | null>(null);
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
  const [boosting, setBoosting] = useState(false);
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
    expanded || activeIntercept !== null || fileDragActive || dragActive;
  const showingShelfView =
    !activeIntercept && !dragActive && (islandTab === "shelf" || fileDragActive);
  const showingClipboardView =
    !activeIntercept &&
    !dragActive &&
    !fileDragActive &&
    islandTab === "clipboard";
  const showingTallDrawer = showingShelfView || showingClipboardView;

  const visualMode: IslandMode = isEffectiveExpanded
    ? showingTallDrawer
      ? "shelf"
      : "expanded"
    : hasCompactBanner
      ? "active"
      : "idle";

  const clearToast = useCallback(() => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToast(null);
    void setIslandToastActive(false);
  }, []);

  const scheduleToastDismiss = useCallback((durationMs: number) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      void setIslandToastActive(false);
      toastTimerRef.current = null;
    }, durationMs);
  }, []);

  const showToast = useCallback(
    (nextToast: IslandToast) => {
      setToast(nextToast);
      void setIslandToastActive(true);
      const duration =
        nextToast.kind === "success" && nextToast.itemId
          ? COMPLETED_TOAST_DURATION_MS
          : TOAST_DURATION_MS;
      scheduleToastDismiss(duration);
    },
    [scheduleToastDismiss],
  );

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const expand = useCallback(() => {
    clearCloseTimer();
    // Pause completed-download toast auto-dismiss while the user is hovering to click Open File / Folder.
    if (toast?.kind === "success" && toast.itemId && toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    if (!expanded) {
      const openShelfDirectly =
        hasShelfItems &&
        !hasLiveDownload &&
        !hasMedia &&
        !activeIntercept &&
        !(toast?.kind === "success" && toast.itemId);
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
    toast,
  ]);

  const scheduleCollapse = useCallback(() => {
    if (pinned || activeIntercept !== null || fileDragActive || dragActive) {
      return;
    }
    if (toast?.kind === "success" && toast.itemId && toastTimerRef.current === null) {
      scheduleToastDismiss(1800);
    }
    clearCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      setExpanded(false);
      closeTimerRef.current = null;
    }, HOVER_CLOSE_DELAY_MS);
  }, [
    activeIntercept,
    clearCloseTimer,
    dragActive,
    fileDragActive,
    pinned,
    scheduleToastDismiss,
    toast,
  ]);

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

  const handlePcBoost = useCallback(async () => {
    if (boosting) return;
    setBoosting(true);
    try {
      const result = await runPcBoost();
      void getSystemGlance()
        .then((next) => setGlance(next))
        .catch(() => {});
      const parts: string[] = [];
      if (result.freedRamBytes > 0) {
        parts.push(`${formatBytes(result.freedRamBytes)} RAM`);
      }
      if (result.freedTempBytes > 0) {
        parts.push(`${formatBytes(result.freedTempBytes)} temp`);
      }
      const summary =
        parts.length > 0
          ? `Freed ${parts.join(" · ")}`
          : `Boosted ${result.trimmedProcesses} background apps`;
      showToast({
        kind: "success",
        title: summary,
      });
      setPinned(false);
      setExpanded(false);
    } catch (err) {
      showToast({
        kind: "error",
        title: err instanceof Error ? err.message : "PC Boost failed",
      });
    } finally {
      setBoosting(false);
    }
  }, [boosting, showToast]);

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

  const applyIncomingMedia = useCallback(
    (next: MediaSessionInfo, force = false) => {
      setMedia((prev) => {
        if (
          !force &&
          Date.now() < mediaOptimisticLockUntilRef.current &&
          next.active
        ) {
          return {
            ...next,
            playbackState: prev.playbackState,
          };
        }
        return next;
      });
      setLivePositionSec(next.positionSeconds);
    },
    [],
  );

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

  const handleOpenCompletedFile = useCallback(
    async (itemId: string) => {
      clearCloseTimer();
      clearToast();
      setPinned(false);
      setExpanded(false);
      try {
        await openDownloadedFile(itemId);
      } catch (err) {
        showToast({
          kind: "error",
          title: err instanceof Error ? err.message : "Could not open file",
        });
      }
    },
    [clearCloseTimer, clearToast, showToast],
  );

  const handleOpenCompletedFolder = useCallback(
    async (itemId: string) => {
      clearCloseTimer();
      clearToast();
      setPinned(false);
      setExpanded(false);
      await handleOpenFolder(itemId);
    },
    [clearCloseTimer, clearToast, handleOpenFolder],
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
              filename: item.filename,
              fileSizeBytes: item.totalBytes || item.completedBytes,
              saveDir: item.saveDir,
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
      if (active) setStatus(next);
    });
    void getDownloadsSnapshot().then((snap) => {
      if (active) applyDownloadsSnapshot(snap);
    });
    void getMediaStatus().then((nextMedia) => {
      if (active) applyIncomingMedia(nextMedia, true);
    });
    void listShelfItems().then((items) => {
      if (active) setShelfItems(items);
    });
    void listClipboardHistory().then((entries) => {
      if (active) setClipboardEntries(entries);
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
    let unlistenUnifiedDrop: (() => void) | null = null;
    let unlistenSmartBoost: (() => void) | null = null;

    void onDownloadsProgress((snap) => {
      if (active) applyDownloadsSnapshot(snap);
    }).then((fn) => {
      unlistenDownloads = fn;
    });

    void onMediaStatus((nextMedia) => {
      if (active) applyIncomingMedia(nextMedia);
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
        if (active) setClipboardEntries(entries);
      });
    }).then((fn) => {
      unlistenClipboardHotkey = fn;
    });

    void onClipboardUpdated((entries) => {
      if (active) setClipboardEntries(entries);
    }).then((fn) => {
      unlistenClipboardUpdated = fn;
    });

    void onShelfConvertProgress((event) => {
      if (!active) return;
      setConvertProgress(event);
      if (event.done) {
        void listShelfItems().then((items) => {
          if (active) setShelfItems(items);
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

    void onIslandUnifiedDrop((event) => {
      if (!active) return;
      if (event.type === "enter") {
        clearCloseTimer();
        if (event.hint === "files" || event.hint === "text") {
          setDragActive(false);
          setDragHint(null);
          setFileDragActive(true);
          setIslandTab("shelf");
          void setIslandMode("shelf");
        } else {
          setFileDragActive(false);
          setDragHint(event.hint === "image" ? "image" : "url");
          setDragActive(true);
          void setIslandMode("expanded");
        }
      } else if (event.type === "leave") {
        setFileDragActive(false);
        setDragActive(false);
        setDragHint(null);
      } else if (event.type === "dropFiles") {
        setFileDragActive(false);
        setDragActive(false);
        setDragHint(null);
        if (event.paths.length > 0) {
          clearCloseTimer();
          void addShelfPaths(event.paths).then((items) => {
            if (!active) return;
            setShelfItems(items);
            setIslandTab("shelf");
            void setIslandMode("shelf");
            setExpanded(true);
            setPinned(true);
          });
        }
      } else if (event.type === "dropUrl") {
        setFileDragActive(false);
        setDragActive(false);
        setDragHint(null);
        clearCloseTimer();
        void enqueueDroppedOrPastedUrl(event.url);
      } else if (event.type === "dropText") {
        setFileDragActive(false);
        setDragActive(false);
        setDragHint(null);
        const trimmed = event.text.trim();
        if (trimmed.length > 0) {
          clearCloseTimer();
          void addShelfText(trimmed).then((items) => {
            if (!active) return;
            setShelfItems(items);
            setIslandTab("shelf");
            void setIslandMode("shelf");
            setExpanded(true);
            setPinned(true);
          });
        }
      }
    }).then((fn) => {
      unlistenUnifiedDrop = fn;
    });

    void onSmartBoostTriggered((evt) => {
      if (!active) return;
      const parts: string[] = [];
      if (evt.freedRamBytes > 0) {
        parts.push(`${formatBytes(evt.freedRamBytes)} RAM`);
      }
      if (evt.freedTempBytes > 0) {
        parts.push(`${formatBytes(evt.freedTempBytes)} temp`);
      }
      showToast({
        kind: "success",
        title:
          parts.length > 0
            ? `Smart Boost · Freed ${parts.join(" · ")}`
            : "Smart Boost completed",
      });
    }).then((fn) => {
      unlistenSmartBoost = fn;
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
      if (unlistenUnifiedDrop) unlistenUnifiedDrop();
      if (unlistenSmartBoost) unlistenSmartBoost();
    };
  }, [
    applyDownloadsSnapshot,
    applyIncomingMedia,
    clearCloseTimer,
    enqueueDroppedOrPastedUrl,
    showToast,
  ]);

  // Poll System Glance (CPU / RAM / Net) ONLY while expanded so collapsed idle uses 0% CPU.
  useEffect(() => {
    if (!isEffectiveExpanded) {
      return;
    }
    let active = true;
    const sample = () => {
      void getSystemGlance()
        .then((next) => {
          if (active) setGlance(next);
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

  const handleDragOver = useCallback(
    (event: DragEvent<HTMLElement>) => {
      event.preventDefault();
      event.dataTransfer.dropEffect = "copy";
      clearCloseTimer();
      setDragActive(true);
      void setIslandMode("expanded");
    },
    [clearCloseTimer],
  );

  const handleDragLeave = useCallback(() => {
    setDragActive(false);
    setDragHint(null);
  }, []);

  const handleDrop = useCallback(
    (event: DragEvent<HTMLElement>) => {
      event.preventDefault();
      setDragActive(false);
      setDragHint(null);
      const htmlData = event.dataTransfer.getData("text/html");
      const htmlUrl = extractDroppedHtmlUrl(htmlData);
      const uriData =
        event.dataTransfer.getData("text/uri-list") ||
        event.dataTransfer.getData("text/plain");
      const url = extractDroppedHttpUrl(uriData) ?? htmlUrl;
      if (url) {
        void enqueueDroppedOrPastedUrl(url);
        return;
      }
      const plainText = event.dataTransfer.getData("text/plain").trim();
      if (plainText.length > 0) {
        clearCloseTimer();
        void addShelfText(plainText).then((items) => {
          setShelfItems(items);
          setIslandTab("shelf");
          void setIslandMode("shelf");
          setExpanded(true);
          setPinned(true);
        });
      }
    },
    [clearCloseTimer, enqueueDroppedOrPastedUrl],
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
          if (
            !isEffectiveExpanded &&
            toast?.kind === "success" &&
            toast.itemId
          ) {
            void handleOpenFolder(toast.itemId);
            setToast(null);
            void setIslandToastActive(false);
            return;
          }
          if (!isEffectiveExpanded) {
            const nextMode =
              hasShelfItems && !hasLiveDownload && !hasMedia
                ? "shelf"
                : "expanded";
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
          {!isEffectiveExpanded ? (
            <IslandCompactPills
              dragActive={dragActive}
              visualMode={visualMode}
              timeShort={clock.timeShort}
              hasLiveDownload={hasLiveDownload}
              primaryItem={primaryItem}
              downloads={downloads}
              toast={toast}
              hasMedia={hasMedia}
              media={media}
              hasShelfItems={hasShelfItems}
              shelfItems={shelfItems}
              onToastOpenFile={(id) => {
                void handleOpenCompletedFile(id);
              }}
              onToastOpenFolder={(id) => {
                void handleOpenCompletedFolder(id);
              }}
            />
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
                <IslandInterceptCard
                  intercept={activeIntercept}
                  queuedCount={pendingIntercepts.length}
                  quality={interceptQuality}
                  confirming={confirmingIntercept}
                  onSelectQuality={setInterceptQuality}
                  onDismiss={() => {
                    void handleDismissIntercept();
                  }}
                  onOpenOptions={() => {
                    void handleOpenInterceptOptions();
                  }}
                  onConfirm={() => {
                    void handleConfirmIntercept();
                  }}
                />
              ) : dragActive ? (
                <div
                  data-testid="island-url-drop-zone"
                  className="flex h-full w-full flex-col items-center justify-center gap-2.5 rounded-2xl border border-dashed border-[#8DB9F0]/60 bg-[#8DB9F0]/[0.08] px-4 text-center"
                >
                  <div className="flex h-10 w-10 items-center justify-center rounded-full border border-[#8DB9F0]/40 bg-[#8DB9F0]/18 text-[#8DB9F0]">
                    {dragHint === "image" ? (
                      <ImageSquare className="h-5 w-5" />
                    ) : (
                      <Link className="h-5 w-5" />
                    )}
                  </div>
                  <div className="space-y-0.5">
                    <div className="text-[13px] font-semibold text-[#E9E8F8]">
                      {dragHint === "image"
                        ? "Drop image to download"
                        : "Drop link to download"}
                    </div>
                    <div className="text-[11px] text-[#A8AACB]">
                      Release to open Quick Download options right here
                    </div>
                  </div>
                </div>
              ) : showingClipboardView ? (
                <IslandClipboardView
                  entries={clipboardEntries}
                  pinned={pinned}
                  hasOtherActivity={hasLiveDownload || hasMedia}
                  glance={glance}
                  boosting={boosting}
                  onBoost={() => {
                    void handlePcBoost();
                  }}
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
                  boosting={boosting}
                  onBoost={() => {
                    void handlePcBoost();
                  }}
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
                <IslandDownloadCard
                  item={primaryItem}
                  pinned={pinned}
                  shelfCount={shelfItems.length}
                  glance={glance}
                  boosting={boosting}
                  onBoost={() => {
                    void handlePcBoost();
                  }}
                  onOpenShelf={handleOpenShelfTab}
                  onTogglePin={handleTogglePin}
                  onPauseResume={() => {
                    void handlePauseResume();
                  }}
                  onOpenFolder={() => {
                    void handleOpenFolder();
                  }}
                  onOpenDashboard={(tab) => {
                    void handleOpenDashboard(tab);
                  }}
                />
              ) : toast?.kind === "success" && toast.itemId ? (
                <IslandCompletedCard
                  toast={toast}
                  glance={glance}
                  boosting={boosting}
                  onBoost={() => {
                    void handlePcBoost();
                  }}
                  onOpenFile={() => {
                    void handleOpenCompletedFile(toast.itemId!);
                  }}
                  onOpenFolder={() => {
                    void handleOpenCompletedFolder(toast.itemId!);
                  }}
                  onDismiss={() => {
                    clearToast();
                    setPinned(false);
                    setExpanded(false);
                  }}
                />
              ) : hasMedia ? (
                <IslandMediaCard
                  media={media}
                  livePositionSec={livePositionSec}
                  pinned={pinned}
                  shelfCount={shelfItems.length}
                  glance={glance}
                  boosting={boosting}
                  onBoost={() => {
                    void handlePcBoost();
                  }}
                  onOpenShelf={handleOpenShelfTab}
                  onTogglePin={handleTogglePin}
                  onStep={(dir) => {
                    void handleMediaStep(dir);
                  }}
                  onPlayPause={() => {
                    void handleMediaPlayPause();
                  }}
                  onDownloadMedia={() => {
                    void handleDownloadCurrentMedia();
                  }}
                  onOpenDashboard={(tab) => {
                    void handleOpenDashboard(tab);
                  }}
                />
              ) : (
                <IslandIdleCard
                  timeFull={clock.timeFull}
                  dateLabel={clock.dateLabel}
                  status={status}
                  glance={glance}
                  pinned={pinned}
                  shelfCount={shelfItems.length}
                  boosting={boosting}
                  onBoost={() => {
                    void handlePcBoost();
                  }}
                  onOpenShelf={handleOpenShelfTab}
                  onOpenClipboard={handleOpenClipboardTab}
                  onTogglePin={handleTogglePin}
                  onOpenDashboard={(tab) => {
                    void handleOpenDashboard(tab);
                  }}
                />
              )}
            </motion.div>
          )}
        </AnimatePresence>
      </motion.section>
    </main>
  );
}
