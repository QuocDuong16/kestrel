import { AnimatePresence, motion } from "framer-motion";
import {
  CrosshairSimple,
  DotsSix,
  ImageSquare,
  Link,
} from "@phosphor-icons/react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent as ReactMouseEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";

import { useClock } from "../hooks/useClock";
import { useFocusTimer, type FocusPhase } from "../hooks/useFocusTimer";
import { formatBytes } from "../lib/format";
import { useI18n } from "../lib/i18n";
import {
  DEFAULT_ISLAND_POSITION,
  EMPTY_DOWNLOADS_SNAPSHOT,
  EMPTY_MEDIA_SESSION,
  EMPTY_TRACE_STATUS,
  addShelfImage,
  addShelfPaths,
  addShelfText,
  cancelPostDownloadAction,
  clearShelf,
  confirmInterceptDownload,
  controlMediaNext,
  controlMediaPlayPause,
  controlMediaPrevious,
  controlMediaSeek,
  controlMediaSeekToLive,
  convertShelfItems,
  copyShelfItems,
  dismissInterceptDownload,
  finishInstallTrace,
  getActiveTraceStatus,
  getAppSettings,
  getDownloadsSnapshot,
  getIslandPosition,
  getMediaStatus,
  getPendingIntercepts,
  getPrivacySnapshot,
  getRecordingStatus,
  getSystemAudioSnapshot,
  getSystemGlance,
  getSystemStatus,
  installFfmpeg,
  listShelfItems,
  onAppThemeChanged,
  onDownloadsProgress,
  onInstallTraceProgress,
  onIslandCaptureNotice,
  onIslandDragPreview,
  onIslandHudEvent,
  onIslandInterceptQueue,
  onIslandPositionChanged,
  onIslandToggleExpand,
  onIslandUnifiedDrop,
  onMediaStatus,
  onPostActionCountdown,
  onPrivacyState,
  onRecordingState,
  onShelfConvertProgress,
  onSmartBoostTriggered,
  onWindowDragDrop,
  openCaptureFileLocation,
  openDashboard,
  openDownloadFolder,
  openDownloadedFile,
  openExternalUrl,
  openInterceptInDashboard,
  openMediaDownloadOptions,
  openShelfItemFolder,
  pauseDownload,
  removeShelfItem,
  resetIslandPosition,
  resumeDownload,
  runPcBoost,
  setIslandMode,
  setIslandToastActive,
  setSystemVolume,
  stageDownloadIntercept,
  startInstallTrace,
  startIslandDrag,
  startScreenCapture,
  startShelfDrag,
  stopScreenRecording,
  toggleMicMute,
  toggleSystemMute,
  type ConvertAction,
  type ConvertProgressEvent,
  type DashboardRouteTarget,
  type DownloadQualityPreset,
  type DownloadStatus,
  type DownloadsSnapshot,
  type IslandDock,
  type IslandMode,
  type IslandPosition,
  type MediaSessionInfo,
  type PendingIntercept,
  type PostActionCountdownEvent,
  type PrivacySnapshot,
  type RecordingStatus,
  type ShelfItem,
  type SystemAudioSnapshot,
  type SystemGlance,
  type SystemHudEvent,
  type SystemStatus,
  type TraceStatusSnapshot,
} from "../lib/tauri";
import {
  applyIslandTheme,
  applyTheme,
  normalizeIslandTheme,
  normalizeTheme,
  persistIslandThemeLocal,
  resolveEffectiveIslandTheme,
} from "../lib/theme";
import { IslandShelfView } from "./IslandShelfView";
import {
  ISLAND_ACTIVITY_TAB_ORDER,
  IslandActivityTabs,
  type IslandTab,
} from "./island/IslandActivityTabs";
import {
  IslandCompactPills,
  type IslandToast,
} from "./island/IslandCompactPills";
import { IslandCompletedCard } from "./island/IslandCompletedCard";
import { IslandDownloadCard } from "./island/IslandDownloadCard";
import { IslandFocusCard } from "./island/IslandFocusCard";
import { IslandIdleCard } from "./island/IslandIdleCard";
import { IslandInterceptCard } from "./island/IslandInterceptCard";
import { IslandMediaCard } from "./island/IslandMediaCard";
import { IslandSideNotch } from "./island/IslandSideNotch";

const COLLAPSED_WIDTH = 160;
const COLLAPSED_HEIGHT = 34;
const ACTIVE_PILL_WIDTH = 264;
const ACTIVE_PILL_HEIGHT = 38;
const SIDE_COLLAPSED_WIDTH = 42;
const SIDE_COLLAPSED_HEIGHT = 128;
const SIDE_ACTIVE_WIDTH = 46;
const SIDE_ACTIVE_HEIGHT = 156;
const EXPANDED_WIDTH = 428;
const EXPANDED_HEIGHT = 228;
const ACTIVITY_EXPANDED_HEIGHT = 256;
const SHELF_EXPANDED_WIDTH = 428;
const SHELF_EXPANDED_HEIGHT = 254;
const SHELF_WITH_TABS_HEIGHT = 276;
const HOVER_CLOSE_DELAY_MS = 220;
const WHEEL_SWITCH_COOLDOWN_MS = 220;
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
  const { lang, tx } = useI18n();
  const txRef = useRef(tx);
  useEffect(() => {
    txRef.current = tx;
  }, [tx]);
  const clock = useClock(lang);
  const [expanded, setExpanded] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [islandTab, setIslandTab] = useState<IslandTab>("main");
  const [dragActive, setDragActive] = useState(false);
  const [dragHint, setDragHint] = useState<"url" | "image" | null>(null);
  const [fileDragActive, setFileDragActive] = useState(false);
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [glance, setGlance] = useState<SystemGlance | null>(null);
  const [shelfItems, setShelfItems] = useState<ShelfItem[]>([]);
  const [convertProgress, setConvertProgress] =
    useState<ConvertProgressEvent | null>(null);
  const [ffmpegMissing, setFfmpegMissing] = useState(false);
  const [installingFfmpeg, setInstallingFfmpeg] = useState(false);
  const [downloads, setDownloads] = useState<DownloadsSnapshot>(
    EMPTY_DOWNLOADS_SNAPSHOT,
  );
  const [media, setMedia] = useState<MediaSessionInfo>(EMPTY_MEDIA_SESSION);
  const [livePositionSec, setLivePositionSec] = useState<number | null>(null);
  const [liveFeedback, setLiveFeedback] = useState<{
    kind: "ok" | "error";
    text: string;
  } | null>(null);
  const liveFeedbackTimerRef = useRef<number | null>(null);
  const [pendingIntercepts, setPendingIntercepts] = useState<
    PendingIntercept[]
  >([]);
  const [interceptQuality, setInterceptQuality] =
    useState<DownloadQualityPreset>("best");
  const [confirmingIntercept, setConfirmingIntercept] = useState(false);
  const [boosting, setBoosting] = useState(false);
  const [toast, setToast] = useState<IslandToast | null>(null);
  const [hudEvent, setHudEvent] = useState<SystemHudEvent | null>(null);
  const [audioSnapshot, setAudioSnapshot] =
    useState<SystemAudioSnapshot | null>(null);
  const [recording, setRecording] = useState<RecordingStatus | null>(null);
  const [activeTrace, setActiveTrace] =
    useState<TraceStatusSnapshot>(EMPTY_TRACE_STATUS);
  const [privacy, setPrivacy] = useState<PrivacySnapshot | null>(null);
  const [postActionCountdown, setPostActionCountdown] =
    useState<PostActionCountdownEvent | null>(null);
  const [islandPosition, setIslandPositionState] = useState<IslandPosition>(
    DEFAULT_ISLAND_POSITION,
  );
  const [draggingWindow, setDraggingWindow] = useState(false);
  const [dragCandidateDock, setDragCandidateDock] =
    useState<IslandDock | null>(null);

  const closeTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const hudTimerRef = useRef<number | null>(null);
  const prevExpandedRef = useRef(false);
  const prevExpandedForTallRef = useRef(false);
  const prevTallDrawerRef = useRef(false);
  const wheelLockUntilRef = useRef<number>(0);
  const prevStatusesRef = useRef<Map<string, DownloadStatus>>(new Map());
  const downloadsHydratedRef = useRef(false);
  const mediaOptimisticLockUntilRef = useRef<number>(0);

  // Sync Island theme (Follow App / Dark / Light) and saved dock position on mount + live events.
  useEffect(() => {
    let active = true;
    const syncThemePair = (rawAppTheme?: string, rawIslandTheme?: string) => {
      const appTheme = normalizeTheme(rawAppTheme);
      const islandTheme = normalizeIslandTheme(rawIslandTheme);
      persistIslandThemeLocal(islandTheme);
      applyTheme(appTheme);
      applyIslandTheme(resolveEffectiveIslandTheme(appTheme, islandTheme));
    };

    void getAppSettings()
      .then((settings) => {
        if (!active) return;
        syncThemePair(settings.theme, settings.islandTheme);
        if (settings.islandPosition) {
          setIslandPositionState(settings.islandPosition);
        }
      })
      .catch(() => {});

    void getIslandPosition()
      .then((pos) => {
        if (active) {
          setIslandPositionState(pos);
        }
      })
      .catch(() => {});

    void getSystemAudioSnapshot()
      .then((snap) => {
        if (active) {
          setAudioSnapshot(snap);
        }
      })
      .catch(() => {});

    void getRecordingStatus()
      .then((st) => {
        if (active) {
          setRecording(st.state === "idle" ? null : st);
        }
      })
      .catch(() => {});

    void getPrivacySnapshot()
      .then((snap) => {
        if (active) {
          setPrivacy(snap);
        }
      })
      .catch(() => {});

    void getActiveTraceStatus()
      .then((snap) => {
        if (active) {
          setActiveTrace(snap);
        }
      })
      .catch(() => {});

    let unlistenTheme: (() => void) | null = null;
    let unlistenPos: (() => void) | null = null;
    let unlistenDragPreview: (() => void) | null = null;
    let unlistenCaptureNotice: (() => void) | null = null;
    let unlistenHudEvent: (() => void) | null = null;
    let unlistenPostAction: (() => void) | null = null;
    let unlistenRecording: (() => void) | null = null;
    let unlistenPrivacy: (() => void) | null = null;
    let unlistenTrace: (() => void) | null = null;

    void onAppThemeChanged((payload) => {
      syncThemePair(payload.theme, payload.islandTheme);
    }).then((fn) => {
      if (!active) {
        fn();
        return;
      }
      unlistenTheme = fn;
    });

    void onIslandPositionChanged((pos) => {
      setIslandPositionState(pos);
    }).then((fn) => {
      if (!active) {
        fn();
        return;
      }
      unlistenPos = fn;
    });

    void onIslandDragPreview((preview) => {
      setDraggingWindow(preview.dragging);
      setDragCandidateDock(preview.dragging ? preview.candidateDock : null);
      if (!preview.dragging) {
        setPinned(false);
      }
    }).then((fn) => {
      if (!active) {
        fn();
        return;
      }
      unlistenDragPreview = fn;
    });

    void onIslandCaptureNotice((notice) => {
      if (notice.openShelf) {
        void listShelfItems()
          .then((items) => setShelfItems(items))
          .catch(() => {});
      }
      setToast({
        kind: "success",
        title: notice.title,
        saveDir: notice.filePath ?? undefined,
        url: notice.url ?? undefined,
        colorHex: notice.colorHex ?? undefined,
      });
      void setIslandToastActive(true);
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      toastTimerRef.current = window.setTimeout(() => {
        setToast(null);
        void setIslandToastActive(false);
        toastTimerRef.current = null;
      }, TOAST_DURATION_MS);
    }).then((fn) => {
      if (!active) {
        fn();
        return;
      }
      unlistenCaptureNotice = fn;
    });

    void onIslandHudEvent((ev) => {
      if (!active) return;
      setHudEvent(ev);
      if (ev.kind === "volume") {
        setAudioSnapshot({
          percent: ev.percent,
          muted: ev.muted,
          deviceName: ev.deviceName,
        });
      }
      void setIslandToastActive(true);
      if (hudTimerRef.current !== null) {
        window.clearTimeout(hudTimerRef.current);
      }
      const duration = ev.kind === "bluetooth" ? 3800 : 2200;
      hudTimerRef.current = window.setTimeout(() => {
        setHudEvent(null);
        if (toastTimerRef.current === null) {
          void setIslandToastActive(false);
        }
        hudTimerRef.current = null;
      }, duration);
    }).then((fn) => {
      if (!active) {
        fn();
        return;
      }
      unlistenHudEvent = fn;
    });

    void onPostActionCountdown((ev) => {
      if (!active) return;
      setPostActionCountdown(ev.active ? ev : null);
      void setIslandToastActive(ev.active);
    }).then((fn) => {
      if (!active) {
        fn();
        return;
      }
      unlistenPostAction = fn;
    });

    void onRecordingState((st) => {
      if (!active) return;
      if (st.state === "idle") {
        setRecording(null);
        if (toastTimerRef.current === null && hudTimerRef.current === null) {
          void setIslandToastActive(false);
        }
      } else if (st.state === "error") {
        setRecording(null);
        setToast({
          kind: "error",
          title:
            st.message ??
            txRef.current("Screen recording failed", "Quay màn hình thất bại"),
        });
      } else {
        setRecording(st);
        void setIslandToastActive(true);
      }
    }).then((fn) => {
      if (!active) {
        fn();
        return;
      }
      unlistenRecording = fn;
    });

    void onPrivacyState((snap) => {
      if (!active) return;
      setPrivacy(snap);
    }).then((fn) => {
      if (!active) {
        fn();
        return;
      }
      unlistenPrivacy = fn;
    });

    void onInstallTraceProgress((snap) => {
      if (!active) return;
      setActiveTrace(snap);
      if (snap.active) {
        void setIslandToastActive(true);
      } else if (toastTimerRef.current === null && hudTimerRef.current === null) {
        void setIslandToastActive(false);
      }
    }).then((fn) => {
      if (!active) {
        fn();
        return;
      }
      unlistenTrace = fn;
    });

    return () => {
      active = false;
      unlistenTheme?.();
      unlistenPos?.();
      unlistenDragPreview?.();
      unlistenCaptureNotice?.();
      unlistenHudEvent?.();
      unlistenPostAction?.();
      unlistenRecording?.();
      unlistenPrivacy?.();
      unlistenTrace?.();
      if (hudTimerRef.current !== null) {
        window.clearTimeout(hudTimerRef.current);
        hudTimerRef.current = null;
      }
    };
  }, []);

  const handleFocusComplete = useCallback((finishedPhase: FocusPhase) => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    setIslandTab("focus");
    void setIslandMode("expanded");
    setExpanded(true);
    setPinned(true);
    void setIslandToastActive(true);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast({
      kind: "success",
      title:
        finishedPhase === "focus"
          ? tx("Focus complete — take a 5m break", "Hết phiên tập trung — nghỉ 5 phút nhé")
          : tx("Break complete — ready to focus", "Hết giờ nghỉ — sẵn sàng tập trung"),
    });
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      void setIslandToastActive(false);
      toastTimerRef.current = null;
    }, COMPLETED_TOAST_DURATION_MS);
  }, [tx]);

  const focusTimer = useFocusTimer(handleFocusComplete);

  const primaryItem = downloads.primaryItem;
  const activeIntercept = pendingIntercepts[0] ?? null;
  const hasLiveDownload =
    downloads.activeCount > 0 ||
    (primaryItem !== null && primaryItem.status === "paused");
  const hasActiveFocus =
    focusTimer.status === "running" || focusTimer.status === "paused";
  const hasMedia = media.active;
  const hasBackgroundActivity =
    (hasLiveDownload && primaryItem !== null) || hasMedia;
  const hasShelfItems = shelfItems.length > 0;
  const isRecording =
    recording?.state === "recording" || recording?.state === "finalizing";
  const hasCompactBanner =
    dragActive ||
    fileDragActive ||
    isRecording ||
    activeTrace.active ||
    hasLiveDownload ||
    postActionCountdown !== null ||
    hudEvent !== null ||
    toast !== null ||
    hasActiveFocus ||
    hasMedia ||
    hasShelfItems;

  const isEffectiveExpanded =
    expanded || activeIntercept !== null || fileDragActive || dragActive;
  const showActivityTabBar =
    hasBackgroundActivity &&
    !activeIntercept &&
    !dragActive &&
    !fileDragActive &&
    !(toast?.kind === "success" && toast.itemId);
  const showingShelfView =
    !activeIntercept && !dragActive && (islandTab === "shelf" || fileDragActive);
  const showingFocusView =
    !activeIntercept &&
    !dragActive &&
    !fileDragActive &&
    islandTab === "focus";
  const showingToolsView =
    hasBackgroundActivity &&
    !activeIntercept &&
    !dragActive &&
    !fileDragActive &&
    islandTab === "tools";
  const showingTallDrawer = showingShelfView || showActivityTabBar;
  const activeActivityTab: IslandTab = showingShelfView
    ? "shelf"
    : showingFocusView
      ? "focus"
      : showingToolsView
        ? "tools"
        : "main";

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
      const openFocusDirectly =
        hasActiveFocus &&
        !hasLiveDownload &&
        !activeIntercept &&
        !(toast?.kind === "success" && toast.itemId);
      const openShelfDirectly =
        hasShelfItems &&
        !hasLiveDownload &&
        !hasActiveFocus &&
        !hasMedia &&
        !activeIntercept &&
        !(toast?.kind === "success" && toast.itemId);
      const nextTab = openFocusDirectly
        ? "focus"
        : openShelfDirectly
          ? "shelf"
          : islandTab;
      if (openFocusDirectly) {
        setIslandTab("focus");
      } else if (openShelfDirectly) {
        setIslandTab("shelf");
      }
      void setIslandMode(
        (nextTab === "shelf" || showActivityTabBar) && !activeIntercept
          ? "shelf"
          : "expanded",
      );
      setExpanded(true);
    }
  }, [
    activeIntercept,
    clearCloseTimer,
    expanded,
    hasActiveFocus,
    hasLiveDownload,
    hasMedia,
    hasShelfItems,
    islandTab,
    showActivityTabBar,
    toast,
  ]);

  const scheduleCollapse = useCallback(() => {
    if (
      pinned ||
      draggingWindow ||
      activeIntercept !== null ||
      fileDragActive ||
      dragActive
    ) {
      return;
    }
    if (toast?.kind === "success" && toast.itemId && toastTimerRef.current === null) {
      scheduleToastDismiss(1800);
    }
    clearCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      setExpanded(false);
      setIslandTab((prev) => (prev === "tools" ? "main" : prev));
      closeTimerRef.current = null;
    }, HOVER_CLOSE_DELAY_MS);
  }, [
    activeIntercept,
    clearCloseTimer,
    dragActive,
    draggingWindow,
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
      setIslandTab((prev) => (prev === "tools" ? "main" : prev));
    } else {
      void setIslandMode(showingTallDrawer ? "shelf" : "expanded");
      setExpanded(true);
      setPinned(true);
    }
  }, [clearCloseTimer, pinned, showingTallDrawer]);

  const handleSelectActivityTab = useCallback(
    (tab: IslandTab) => {
      clearCloseTimer();
      setIslandTab(tab);
      void setIslandMode(
        tab === "shelf" || showActivityTabBar ? "shelf" : "expanded",
      );
      setExpanded(true);
    },
    [clearCloseTimer, showActivityTabBar],
  );

  const handleOpenShelfTab = useCallback(() => {
    clearCloseTimer();
    setIslandTab("shelf");
    void setIslandMode("shelf");
    setExpanded(true);
  }, [clearCloseTimer]);

  const handleOpenFocusTab = useCallback(() => {
    clearCloseTimer();
    setIslandTab("focus");
    void setIslandMode(showActivityTabBar ? "shelf" : "expanded");
    setExpanded(true);
    setPinned(true);
  }, [clearCloseTimer, showActivityTabBar]);

  const handleSwitchToMainTab = useCallback(() => {
    clearCloseTimer();
    setIslandTab("main");
    void setIslandMode(showActivityTabBar ? "shelf" : "expanded");
  }, [clearCloseTimer, showActivityTabBar]);

  const handleDragShelfItems = useCallback(
    (ids: string[]) => {
      void startShelfDrag(ids).catch((err) => {
        showToast({
          kind: "error",
          title: err instanceof Error ? err.message : tx("Could not drag file", "Không thể kéo tệp"),
        });
      });
    },
    [showToast, tx],
  );

  const handleCopyShelfItems = useCallback(
    async (ids: string[]) => {
      try {
        await copyShelfItems(ids);
      } catch (err) {
        showToast({
          kind: "error",
          title: err instanceof Error ? err.message : tx("Copy failed", "Sao chép thất bại"),
        });
      }
    },
    [showToast, tx],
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
          title: tx(`Ready on Shelf: ${created.name}`, `Sẵn sàng trên Kệ: ${created.name}`),
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes("FFMPEG_MISSING")) {
          setFfmpegMissing(true);
        } else {
          showToast({
            kind: "error",
            title: msg || tx("Conversion failed", "Chuyển đổi thất bại"),
          });
        }
      }
    },
    [showToast, tx],
  );

  const handleInstallFfmpegFromShelf = useCallback(async () => {
    setInstallingFfmpeg(true);
    try {
      await installFfmpeg();
      setFfmpegMissing(false);
      showToast({
        kind: "queued",
        title: tx("FFmpeg installed — ready to convert", "Đã cài FFmpeg — sẵn sàng chuyển đổi"),
      });
    } catch (err) {
      showToast({
        kind: "error",
        title: err instanceof Error ? err.message : tx("FFmpeg install failed", "Cài FFmpeg thất bại"),
      });
    } finally {
      setInstallingFfmpeg(false);
    }
  }, [showToast, tx]);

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
        parts.push(tx(`${formatBytes(result.freedTempBytes)} temp`, `${formatBytes(result.freedTempBytes)} tệp tạm`));
      }
      const summary =
        parts.length > 0
          ? tx(`Freed ${parts.join(" · ")}`, `Đã giải phóng ${parts.join(" · ")}`)
          : tx(`Boosted ${result.trimmedProcesses} background apps`, `Đã tối ưu ${result.trimmedProcesses} ứng dụng nền`);
      showToast({
        kind: "success",
        title: summary,
      });
      setPinned(false);
      setExpanded(false);
    } catch (err) {
      showToast({
        kind: "error",
        title: err instanceof Error ? err.message : tx("PC Boost failed", "Tăng tốc PC thất bại"),
      });
    } finally {
      setBoosting(false);
    }
  }, [boosting, showToast, tx]);

  const handleOpenDashboard = useCallback(
    async (tab: DashboardRouteTarget) => {
      clearCloseTimer();
      try {
        await openDashboard(tab);
        setPinned(false);
        setExpanded(false);
        setIslandTab((prev) => (prev === "tools" ? "main" : prev));
      } catch (err) {
        showToast({
          kind: "error",
          title: err instanceof Error ? err.message : tx("Could not open Dashboard", "Không thể mở Bảng điều khiển"),
        });
      }
    },
    [clearCloseTimer, showToast, tx],
  );

  const handleFinishTraceFromIsland = useCallback(async () => {
    try {
      const saved = await finishInstallTrace();
      setActiveTrace(EMPTY_TRACE_STATUS);
      showToast({
        kind: "success",
        title: tx(
          `Saved trace: ${saved.displayName}`,
          `Đã lưu theo dõi: ${saved.displayName}`,
        ),
      });
    } catch (err) {
      showToast({
        kind: "error",
        title:
          err instanceof Error
            ? err.message
            : tx("Failed to save trace", "Lưu nhật ký thất bại"),
      });
    }
  }, [showToast, tx]);

  const handleInstallAndTraceCompleted = useCallback(
    async (completedToast: IslandToast) => {
      const filename =
        completedToast.filename ||
        completedToast.title.replace(/^Done:\s*/i, "").trim();
      const saveDir = completedToast.saveDir?.trim();
      if (!saveDir || !filename) {
        showToast({
          kind: "error",
          title: tx("Installer file path unavailable", "Không tìm thấy đường dẫn bộ cài"),
        });
        return;
      }
      const sep = saveDir.includes("\\") || /^[A-Za-z]:/.test(saveDir) ? "\\" : "/";
      const cleanDir = saveDir.replace(/[\\/]+$/, "");
      const installerPath = `${cleanDir}${sep}${filename}`;
      clearToast();
      setPinned(false);
      setExpanded(false);
      try {
        const snap = await startInstallTrace({
          mode: "installer",
          installerPath,
        });
        setActiveTrace(snap);
      } catch (err) {
        showToast({
          kind: "error",
          title:
            err instanceof Error
              ? err.message
              : tx("Could not start install trace", "Không thể bắt đầu theo dõi cài đặt"),
        });
      }
    },
    [clearToast, showToast, tx],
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

  const handleMediaSeek = useCallback(
    async (positionSecs: number) => {
      const duration = media.durationSeconds;
      const target =
        duration && duration > 0
          ? Math.max(0, Math.min(duration, Math.round(positionSecs)))
          : Math.max(0, Math.round(positionSecs));
      // Optimistic update: keep the bar where the user dropped it until SMTC catches up.
      mediaOptimisticLockUntilRef.current = Date.now() + OPTIMISTIC_MEDIA_LOCK_MS;
      setLivePositionSec(target);
      try {
        const updated = await controlMediaSeek(target);
        if (updated) {
          mediaOptimisticLockUntilRef.current = 0;
          applyIncomingMedia(updated, true);
        }
      } catch (err) {
        mediaOptimisticLockUntilRef.current = 0;
        showToast({
          kind: "error",
          title:
            err instanceof Error ? err.message : "Seeking is not supported here",
        });
      }
    },
    [applyIncomingMedia, media.durationSeconds, showToast],
  );

  // Live streams have no fixed duration, so seeking by seconds is impossible. Instead we jump
  // the player back to the live edge via the Kestrel Chrome Extension (or SMTC MaxSeekTime fallback).
  const handleMediaSeekToLive = useCallback(async () => {
    mediaOptimisticLockUntilRef.current = Date.now() + OPTIMISTIC_MEDIA_LOCK_MS;
    if (liveFeedbackTimerRef.current !== null) {
      window.clearTimeout(liveFeedbackTimerRef.current);
      liveFeedbackTimerRef.current = null;
    }
    try {
      const updated = await controlMediaSeekToLive();
      mediaOptimisticLockUntilRef.current = 0;
      if (updated) {
        applyIncomingMedia(updated, true);
      }
      setLiveFeedback({
        kind: "ok",
        text: tx("Jumped to live edge", "Đã nhảy về điểm trực tiếp"),
      });
      liveFeedbackTimerRef.current = window.setTimeout(() => {
        setLiveFeedback(null);
        liveFeedbackTimerRef.current = null;
      }, 2200);
    } catch (err) {
      mediaOptimisticLockUntilRef.current = 0;
      const msg =
        err instanceof Error
          ? err.message
          : typeof err === "string" && err.trim().length > 0
            ? err
            : tx("Cannot jump to live", "Không thể nhảy về live");
      setLiveFeedback({ kind: "error", text: msg });
      liveFeedbackTimerRef.current = window.setTimeout(() => {
        setLiveFeedback(null);
        liveFeedbackTimerRef.current = null;
      }, 4200);
      showToast({
        kind: "error",
        title: msg,
      });
    }
  }, [applyIncomingMedia, showToast, tx]);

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
        title: tx(`Started: ${activeIntercept.filename}`, `Đang tải: ${activeIntercept.filename}`),
      });
    } catch (err) {
      showToast({
        kind: "error",
        title: err instanceof Error ? err.message : tx("Failed to start download", "Không thể bắt đầu tải"),
      });
    } finally {
      setConfirmingIntercept(false);
    }
  }, [activeIntercept, interceptQuality, pendingIntercepts, showToast, tx]);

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
      const isHydrated = downloadsHydratedRef.current;
      for (const item of snap.items) {
        const prevStatus = prevMap.get(item.id);
        const transitionedFromLive =
          prevStatus === "active" || prevStatus === "queued";
        // Also catch ultra-fast downloads that start and finish within one 200ms poll tick.
        const finishedInSingleTick =
          isHydrated && prevStatus === undefined && item.status === "complete";
        if (transitionedFromLive || finishedInSingleTick) {
          if (item.status === "complete") {
            showToast({
              kind: "success",
              title: txRef.current(
                `Done: ${item.filename}`,
                `Xong: ${item.filename}`,
              ),
              itemId: item.id,
              filename: item.filename,
              fileSizeBytes: item.totalBytes || item.completedBytes,
              saveDir: item.saveDir,
            });
          } else if (item.status === "error") {
            showToast({
              kind: "error",
              title: txRef.current(
                `Failed: ${item.filename}`,
                `Lỗi: ${item.filename}`,
              ),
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
      downloadsHydratedRef.current = true;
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
    let unlistenIntercept: (() => void) | null = null;
    let unlistenConvert: (() => void) | null = null;
    let unlistenDragDrop: (() => void) | null = null;
    let unlistenUnifiedDrop: (() => void) | null = null;
    let unlistenSmartBoost: (() => void) | null = null;

    void onDownloadsProgress((snap) => {
      if (active) applyDownloadsSnapshot(snap);
    }).then((fn) => {
      if (!active) {
        fn();
        return;
      }
      unlistenDownloads = fn;
    });

    void onMediaStatus((nextMedia) => {
      if (active) applyIncomingMedia(nextMedia);
    }).then((fn) => {
      if (!active) {
        fn();
        return;
      }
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
      if (!active) {
        fn();
        return;
      }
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
          setIslandTab((prev) => (prev === "tools" ? "main" : prev));
        }
        return next;
      });
    }).then((fn) => {
      if (!active) {
        fn();
        return;
      }
      unlistenHotkey = fn;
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
      if (!active) {
        fn();
        return;
      }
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
      if (!active) {
        fn();
        return;
      }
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
      if (!active) {
        fn();
        return;
      }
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
      if (!active) {
        fn();
        return;
      }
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

  // Keep expanded host window height aligned when activity tab bar appears/disappears while open.
  useEffect(() => {
    const wasExpanded = prevExpandedForTallRef.current;
    const prevTall = prevTallDrawerRef.current;
    prevExpandedForTallRef.current = isEffectiveExpanded;
    prevTallDrawerRef.current = showingTallDrawer;
    if (
      isEffectiveExpanded &&
      ((!wasExpanded && showingTallDrawer) ||
        (wasExpanded && prevTall !== showingTallDrawer))
    ) {
      void setIslandMode(showingTallDrawer ? "shelf" : "expanded");
    }
  }, [isEffectiveExpanded, showingTallDrawer]);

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
          setIslandTab((prev) => (prev === "tools" ? "main" : prev));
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

  const handleStartIslandDrag = useCallback(
    async (event: ReactMouseEvent) => {
      if (event.button !== 0) return;
      event.stopPropagation();
      event.preventDefault();
      clearCloseTimer();
      setDraggingWindow(true);
      setDragCandidateDock(islandPosition.dock);
      try {
        await startIslandDrag();
      } catch {
        setDraggingWindow(false);
        setDragCandidateDock(null);
      }
    },
    [clearCloseTimer, islandPosition.dock],
  );

  // Safety net for non-Windows / browser preview where Rust mouse-button polling isn't active.
  useEffect(() => {
    if (!draggingWindow) return;
    const handleMouseUp = () => {
      setDraggingWindow(false);
      setDragCandidateDock(null);
    };
    window.addEventListener("mouseup", handleMouseUp);
    return () => window.removeEventListener("mouseup", handleMouseUp);
  }, [draggingWindow]);

  const handleStopRecording = useCallback(() => {
    void stopScreenRecording().catch(() => {});
  }, []);

  const handleToggleMicMute = useCallback(() => {
    void toggleMicMute()
      .then((snap) => setPrivacy(snap))
      .catch(() => {});
  }, []);

  const handleStartScreenCapture = useCallback(() => {
    clearCloseTimer();
    setPinned(false);
    setExpanded(false);
    setIslandTab((prev) => (prev === "tools" ? "main" : prev));
    void startScreenCapture().catch((err) => {
      showToast({
        kind: "error",
        title: err instanceof Error ? err.message : "Screen capture failed",
      });
    });
  }, [clearCloseTimer, showToast]);

  const handleWheelSwitchTab = useCallback(
    (event: ReactWheelEvent<HTMLElement>) => {
      if (!isEffectiveExpanded || !showActivityTabBar) {
        return;
      }
      const target = event.target as HTMLElement | null;
      const scrollable = target?.closest<HTMLElement>(
        '[data-island-scrollable="true"]',
      );
      if (scrollable && scrollable.scrollHeight > scrollable.clientHeight + 2) {
        return;
      }
      const delta =
        Math.abs(event.deltaX) > Math.abs(event.deltaY)
          ? event.deltaX
          : event.deltaY;
      if (Math.abs(delta) < 12) {
        return;
      }
      const now = Date.now();
      if (now < wheelLockUntilRef.current) {
        return;
      }
      const currentIdx = ISLAND_ACTIVITY_TAB_ORDER.indexOf(activeActivityTab);
      if (currentIdx < 0) return;
      const nextIdx = Math.max(
        0,
        Math.min(
          ISLAND_ACTIVITY_TAB_ORDER.length - 1,
          currentIdx + (delta > 0 ? 1 : -1),
        ),
      );
      if (nextIdx === currentIdx) {
        return;
      }
      wheelLockUntilRef.current = now + WHEEL_SWITCH_COOLDOWN_MS;
      handleSelectActivityTab(ISLAND_ACTIVITY_TAB_ORDER[nextIdx]);
    },
    [
      activeActivityTab,
      handleSelectActivityTab,
      isEffectiveExpanded,
      showActivityTabBar,
    ],
  );

  const handleResetIslandPosition = useCallback(async () => {
    clearCloseTimer();
    try {
      const next = await resetIslandPosition();
      setIslandPositionState(next);
    } catch {
      setIslandPositionState(DEFAULT_ISLAND_POSITION);
    }
  }, [clearCloseTimer]);

  const isSideEdgeDock =
    islandPosition.dock === "left" || islandPosition.dock === "right";
  const isSideNotch = isSideEdgeDock && !isEffectiveExpanded;
  const isBottomFloating =
    islandPosition.dock === "floating" && islandPosition.yPermille >= 680;

  const targetWidth =
    visualMode === "shelf"
      ? SHELF_EXPANDED_WIDTH
      : visualMode === "expanded"
        ? EXPANDED_WIDTH
        : isSideNotch
          ? visualMode === "active"
            ? SIDE_ACTIVE_WIDTH
            : SIDE_COLLAPSED_WIDTH
          : visualMode === "active"
            ? ACTIVE_PILL_WIDTH
            : COLLAPSED_WIDTH;

  const targetHeight =
    visualMode === "shelf"
      ? showingShelfView
        ? showActivityTabBar
          ? SHELF_WITH_TABS_HEIGHT
          : SHELF_EXPANDED_HEIGHT
        : ACTIVITY_EXPANDED_HEIGHT
      : visualMode === "expanded"
        ? EXPANDED_HEIGHT
        : isSideNotch
          ? visualMode === "active"
            ? SIDE_ACTIVE_HEIGHT
            : SIDE_COLLAPSED_HEIGHT
          : visualMode === "active"
            ? ACTIVE_PILL_HEIGHT
            : COLLAPSED_HEIGHT;

  // Use exact half-dimension pill radii instead of 9999px so Framer Motion's
  // spring never overshoots negative (which CSS clamps to 0px square corners mid-transition).
  const targetRadius =
    visualMode === "shelf" || visualMode === "expanded"
      ? 28
      : isSideNotch
        ? Math.round(targetWidth / 2)
        : visualMode === "active"
          ? Math.round(ACTIVE_PILL_HEIGHT / 2)
          : Math.round(COLLAPSED_HEIGHT / 2);

  const mainAlignClass =
    islandPosition.dock === "left"
      ? "items-center justify-start pl-1.5"
      : islandPosition.dock === "right"
        ? "items-center justify-end pr-1.5"
        : isBottomFloating
          ? "items-end justify-center pb-1.5"
          : "items-start justify-center pt-1.5";

  const dockBadgeLabel = draggingWindow
    ? dragCandidateDock === "left"
      ? tx("← Snap Left Notch", "← Gắn cạnh trái")
      : dragCandidateDock === "right"
        ? tx("Snap Right Notch →", "Gắn cạnh phải →")
        : dragCandidateDock === "top"
          ? tx("↑ Snap Top Center", "↑ Gắn giữa trên")
          : tx("Drop to Float", "Thả để nổi tự do")
    : islandPosition.dock === "left"
      ? tx("Left Notch", "Cạnh trái")
      : islandPosition.dock === "right"
        ? tx("Right Notch", "Cạnh phải")
        : islandPosition.dock === "floating"
          ? tx("Floating", "Nổi tự do")
          : null;

  return (
    <main className={`flex h-full w-full bg-transparent ${mainAlignClass}`}>
      <motion.section
        aria-label="Kestrel Dynamic Island"
        data-testid="dynamic-island"
        data-expanded={isEffectiveExpanded ? "true" : "false"}
        data-mode={visualMode}
        data-dock={islandPosition.dock}
        initial={false}
        animate={{
          width: targetWidth,
          height: targetHeight,
          borderRadius: targetRadius,
        }}
        transition={ISLAND_SPRING}
        onMouseEnter={expand}
        onMouseLeave={scheduleCollapse}
        onWheel={handleWheelSwitchTab}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        onAnimationComplete={() => {
          if (!isEffectiveExpanded) {
            void setIslandMode(hasCompactBanner ? "active" : "idle");
          }
        }}
        onClick={() => {
          if (draggingWindow) {
            return;
          }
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
          if (
            !isEffectiveExpanded &&
            toast?.kind === "success" &&
            toast.url
          ) {
            void openExternalUrl(toast.url).catch(() => {});
            setToast(null);
            void setIslandToastActive(false);
            return;
          }
          if (
            !isEffectiveExpanded &&
            toast?.kind === "success" &&
            !toast.itemId &&
            toast.saveDir
          ) {
            void openCaptureFileLocation(toast.saveDir);
            setToast(null);
            void setIslandToastActive(false);
            return;
          }
          if (!isEffectiveExpanded) {
            const openShelf = hasShelfItems && !hasLiveDownload && !hasMedia;
            const nextMode =
              openShelf || showActivityTabBar ? "shelf" : "expanded";
            if (openShelf) {
              setIslandTab("shelf");
            }
            void setIslandMode(nextMode);
            setExpanded(true);
            setPinned(true);
          }
        }}
        className={`relative overflow-hidden border bg-island-bg text-island-ink will-change-[width,height,border-radius] transition-colors ${
          dragActive || fileDragActive || activeIntercept !== null || draggingWindow
            ? "border-island-sky ring-2 ring-island-sky/35"
            : "border-island-border"
        }`}
        style={{
          transform: "translateZ(0)",
          boxShadow: isSideNotch
            ? "var(--island-side-shadow)"
            : "var(--island-shadow)",
        }}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-6 top-0 h-px"
          style={{
            background:
              activeIntercept !== null || draggingWindow
                ? "linear-gradient(90deg, transparent, var(--island-sky), transparent)"
                : "linear-gradient(90deg, transparent, var(--island-specular), transparent)",
          }}
        />
        {draggingWindow && dragCandidateDock === "left" && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-4 left-0 w-1 rounded-r-full bg-island-sky"
          />
        )}
        {draggingWindow && dragCandidateDock === "right" && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-4 right-0 w-1 rounded-l-full bg-island-sky"
          />
        )}

        <AnimatePresence mode="popLayout" initial={false}>
          {!isEffectiveExpanded ? (
            isSideNotch ? (
              <IslandSideNotch
                dragActive={dragActive}
                visualMode={visualMode}
                timeShort={clock.timeShort}
                hasLiveDownload={hasLiveDownload}
                primaryItem={primaryItem}
                hudEvent={hudEvent}
                recording={recording}
                activeTrace={activeTrace}
                privacy={privacy}
                toast={toast}
                hasMedia={hasMedia}
                media={media}
                hasShelfItems={hasShelfItems}
                shelfItems={shelfItems}
                focusTimer={focusTimer}
                onStopRecording={handleStopRecording}
                onFinishTrace={() => {
                  void handleFinishTraceFromIsland();
                }}
                onStartDrag={(event) => {
                  void handleStartIslandDrag(event);
                }}
              />
            ) : (
              <IslandCompactPills
                dragActive={dragActive}
                visualMode={visualMode}
                timeShort={clock.timeShort}
                hasLiveDownload={hasLiveDownload}
                primaryItem={primaryItem}
                downloads={downloads}
                hudEvent={hudEvent}
                postActionCountdown={postActionCountdown}
                recording={recording}
                activeTrace={activeTrace}
                privacy={privacy}
                toast={toast}
                hasMedia={hasMedia}
                media={media}
                hasShelfItems={hasShelfItems}
                shelfItems={shelfItems}
                focusTimer={focusTimer}
                onToastOpenFile={(id) => {
                  void handleOpenCompletedFile(id);
                }}
                onToastOpenFolder={(id) => {
                  void handleOpenCompletedFolder(id);
                }}
                onToastOpenUrl={(url) => {
                  clearToast();
                  void openExternalUrl(url).catch(() => {});
                }}
                onToggleMicMute={handleToggleMicMute}
                onStopRecording={handleStopRecording}
                onFinishTrace={() => {
                  void handleFinishTraceFromIsland();
                }}
                onCancelPostAction={() => {
                  setPostActionCountdown(null);
                  void setIslandToastActive(false);
                  void cancelPostDownloadAction();
                }}
                onHudAdjustVolume={(delta) => {
                  if (hudEvent?.kind !== "volume") return;
                  const next = Math.max(0, Math.min(100, hudEvent.percent + delta));
                  void setSystemVolume(next)
                    .then((snap) =>
                      setHudEvent({
                        kind: "volume",
                        percent: snap.percent,
                        muted: snap.muted,
                        deviceName: snap.deviceName,
                      }),
                    )
                    .catch(() => {});
                }}
                onHudToggleMute={() => {
                  void toggleSystemMute()
                    .then((snap) =>
                      setHudEvent({
                        kind: "volume",
                        percent: snap.percent,
                        muted: snap.muted,
                        deviceName: snap.deviceName,
                      }),
                    )
                    .catch(() => {});
                }}
              />
            )
          ) : (
            <motion.div
              key="pill-expanded"
              initial={{ opacity: 0, y: -4, filter: "blur(3px)" }}
              animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
              exit={{ opacity: 0, y: -3, filter: "blur(2px)" }}
              transition={{ duration: 0.18, ease: "easeOut" }}
              className="relative flex h-full w-full flex-col px-3.5 pt-1.5 pb-3"
            >
              {/* Floating System HUD feedback pill when Volume / Bluetooth / CapsLock fires while expanded */}
              {hudEvent && (
                <div
                  data-testid="island-expanded-hud-banner"
                  className="pointer-events-none absolute inset-x-3.5 top-1.5 z-30 flex h-7 items-center justify-between gap-2 rounded-full border border-island-sky/40 bg-island-bg/96 px-3 text-[11.5px] font-medium text-island-ink shadow-lg backdrop-blur-xl"
                >
                  {hudEvent.kind === "volume" ? (
                    <>
                      <span className="truncate text-island-ink-secondary">
                        {hudEvent.deviceName}
                      </span>
                      <div className="flex shrink-0 items-center gap-2">
                        <div className="h-1.5 w-16 overflow-hidden rounded-full bg-island-track">
                          <div
                            className={`h-full rounded-full ${
                              hudEvent.muted ? "bg-island-sunset" : "bg-island-sky"
                            }`}
                            style={{
                              width: `${hudEvent.muted ? 0 : hudEvent.percent}%`,
                            }}
                          />
                        </div>
                        <span className="w-8 text-right font-mono font-semibold tabular-nums text-island-sky">
                          {hudEvent.muted ? tx("Mute", "Tắt") : `${hudEvent.percent}%`}
                        </span>
                      </div>
                    </>
                  ) : hudEvent.kind === "bluetooth" ? (
                    <>
                      <span className="truncate">{hudEvent.deviceName}</span>
                      <span className="shrink-0 font-mono font-semibold tabular-nums text-island-ready">
                        {hudEvent.connected
                          ? hudEvent.batteryPercent !== null
                            ? `${hudEvent.batteryPercent}%`
                            : tx("Connected", "Đã kết nối")
                          : tx("Disconnected", "Ngắt kết nối")}
                      </span>
                    </>
                  ) : hudEvent.kind === "mic" ? (
                    <>
                      <span className="truncate">{hudEvent.deviceName}</span>
                      <span
                        className={`shrink-0 font-mono font-semibold ${
                          hudEvent.muted ? "text-island-error" : "text-island-sunset"
                        }`}
                      >
                        {hudEvent.muted ? tx("MUTED", "ĐÃ TẮT") : tx("LIVE", "BẬT")}
                      </span>
                    </>
                  ) : hudEvent.kind === "privacy" ? (
                    <>
                      <span className="truncate">{hudEvent.appName}</span>
                      <span className="shrink-0 font-mono font-semibold text-island-ready">
                        {hudEvent.camActive && hudEvent.micActive
                          ? "Cam & Mic"
                          : hudEvent.camActive
                            ? "Camera"
                            : "Mic"}
                      </span>
                    </>
                  ) : (
                    <>
                      <span>
                        {hudEvent.key === "num" ? "Num Lock" : "Caps Lock"}
                      </span>
                      <span
                        className={`font-mono font-semibold ${
                          hudEvent.enabled
                            ? "text-island-sky"
                            : "text-island-ink-muted"
                        }`}
                      >
                        {hudEvent.enabled ? tx("ON", "BẬT") : tx("OFF", "TẮT")}
                      </span>
                    </>
                  )}
                </div>
              )}

              {/* Top Drag Handle & Re-center Micro-Bar */}
              <div className="mb-1.5 flex h-4.5 shrink-0 items-center justify-between gap-2">
                <div className="flex min-w-0 flex-1 items-center">
                  {dockBadgeLabel && (
                    <span
                      data-testid="island-dock-badge"
                      className={`truncate rounded-full px-1.5 py-0.5 text-[11px] font-medium leading-none ${
                        draggingWindow
                          ? "bg-island-sky-soft text-island-sky"
                          : "bg-island-chip text-island-ink-muted"
                      }`}
                    >
                      {dockBadgeLabel}
                    </span>
                  )}
                </div>

                <button
                  type="button"
                  data-testid="island-drag-handle"
                  onMouseDown={(event) => {
                    void handleStartIslandDrag(event);
                  }}
                  onClick={(event) => event.stopPropagation()}
                  aria-label="Drag to move Dynamic Island"
                  title={tx(
                    "Drag to move Island — snaps to Top, Left, or Right edge",
                    "Kéo để di chuyển Island — tự hít vào cạnh Trên, Trái hoặc Phải",
                  )}
                  className="flex h-4.5 w-14 shrink-0 cursor-grab items-center justify-center rounded-full border border-transparent bg-island-chip text-island-ink-muted transition-colors hover:border-island-sky/40 hover:bg-island-sky-soft hover:text-island-sky active:cursor-grabbing"
                >
                  <DotsSix className="h-3.5 w-3.5" weight="bold" />
                </button>

                <div className="flex min-w-0 flex-1 items-center justify-end">
                  {islandPosition.dock !== "top" && (
                    <button
                      type="button"
                      data-testid="island-recenter-btn"
                      onClick={(event) => {
                        event.stopPropagation();
                        void handleResetIslandPosition();
                      }}
                      aria-label="Reset Dynamic Island to Top Center"
                      title={tx("Snap back to Top Center", "Đưa về giữa cạnh trên")}
                      className="inline-flex h-4.5 cursor-pointer items-center gap-1 rounded-full border border-island-sky/35 bg-island-sky-soft px-2 text-[11px] font-medium leading-none text-island-sky transition-colors hover:border-island-sky"
                    >
                      <CrosshairSimple className="h-3 w-3 shrink-0" />
                      <span>{tx("Center", "Về giữa")}</span>
                    </button>
                  )}
                </div>
              </div>

              {showActivityTabBar && (
                <IslandActivityTabs
                  activeTab={activeActivityTab}
                  primaryKind={
                    hasLiveDownload && primaryItem ? "download" : "media"
                  }
                  mediaPlaying={media.playbackState === "playing"}
                  downloadProgress={
                    hasLiveDownload && primaryItem
                      ? primaryItem.progress
                      : undefined
                  }
                  shelfCount={shelfItems.length}
                  focusActiveLabel={
                    hasActiveFocus ? focusTimer.formattedTime : null
                  }
                  onSelectTab={handleSelectActivityTab}
                />
              )}

              <div className="flex min-h-0 flex-1 flex-col justify-between">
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
                  className="flex h-full w-full flex-col items-center justify-center gap-2.5 rounded-2xl border border-dashed border-island-sky/60 bg-island-sky-soft px-4 text-center"
                >
                  <div className="flex h-10 w-10 items-center justify-center rounded-full border border-island-sky/40 bg-island-sky-soft text-island-sky">
                    {dragHint === "image" ? (
                      <ImageSquare className="h-5 w-5" />
                    ) : (
                      <Link className="h-5 w-5" />
                    )}
                  </div>
                  <div className="space-y-0.5">
                    <div className="text-[13px] font-semibold text-island-ink">
                      {dragHint === "image"
                        ? tx("Drop image to download", "Thả ảnh vào để tải xuống")
                        : tx("Drop link to download", "Thả đường dẫn để tải xuống")}
                    </div>
                    <div className="text-[11px] text-island-ink-muted">
                      {tx(
                        "Release to open Quick Download options right here",
                        "Thả tay để mở tùy chọn Tải nhanh ngay tại đây",
                      )}
                    </div>
                  </div>
                </div>
              ) : showingFocusView ? (
                <IslandFocusCard
                  timer={focusTimer}
                  pinned={pinned}
                  glance={glance}
                  boosting={boosting}
                  onBoost={() => {
                    void handlePcBoost();
                  }}
                  onOpenProcesses={() => {
                    void handleOpenDashboard("cleaner:processes");
                  }}
                  onBack={handleSwitchToMainTab}
                  showBackButton={!showActivityTabBar}
                  onTogglePin={handleTogglePin}
                />
              ) : showingShelfView ? (
                <IslandShelfView
                  items={shelfItems}
                  pinned={pinned}
                  hasOtherActivity={hasLiveDownload || hasMedia}
                  showBackButton={!showActivityTabBar}
                  convertProgress={convertProgress}
                  ffmpegMissing={ffmpegMissing}
                  installingFfmpeg={installingFfmpeg}
                  glance={glance}
                  boosting={boosting}
                  onBoost={() => {
                    void handlePcBoost();
                  }}
                  onOpenProcesses={() => {
                    void handleOpenDashboard("cleaner:processes");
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
              ) : showingToolsView ? (
                <IslandIdleCard
                  timeFull={clock.timeFull}
                  dateLabel={clock.dateLabel}
                  status={status}
                  glance={glance}
                  privacy={privacy}
                  recording={recording}
                  activeTrace={activeTrace}
                  pinned={pinned}
                  shelfCount={shelfItems.length}
                  boosting={boosting}
                  onBoost={() => {
                    void handlePcBoost();
                  }}
                  onOpenProcesses={() => {
                    void handleOpenDashboard("cleaner:processes");
                  }}
                  onCaptureScreen={handleStartScreenCapture}
                  onToggleMicMute={handleToggleMicMute}
                  onStopRecording={handleStopRecording}
                  onFinishTrace={() => {
                    void handleFinishTraceFromIsland();
                  }}
                  onOpenShelf={handleOpenShelfTab}
                  onOpenFocus={handleOpenFocusTab}
                  focusActiveLabel={
                    hasActiveFocus ? focusTimer.formattedTime : null
                  }
                  onTogglePin={handleTogglePin}
                  onOpenDashboard={(tab) => {
                    void handleOpenDashboard(tab);
                  }}
                />
              ) : hasLiveDownload && primaryItem ? (
                <IslandDownloadCard
                  item={primaryItem}
                  pinned={pinned}
                  shelfCount={shelfItems.length}
                  showShelfButton={!showActivityTabBar}
                  glance={glance}
                  boosting={boosting}
                  onBoost={() => {
                    void handlePcBoost();
                  }}
                  onOpenProcesses={() => {
                    void handleOpenDashboard("cleaner:processes");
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
                  onOpenProcesses={() => {
                    void handleOpenDashboard("cleaner:processes");
                  }}
                  onOpenFile={() => {
                    void handleOpenCompletedFile(toast.itemId!);
                  }}
                  onOpenFolder={() => {
                    void handleOpenCompletedFolder(toast.itemId!);
                  }}
                  onInstallAndTrace={() => {
                    void handleInstallAndTraceCompleted(toast);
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
                  showShelfButton={!showActivityTabBar}
                  audio={audioSnapshot}
                  glance={glance}
                  boosting={boosting}
                  onBoost={() => {
                    void handlePcBoost();
                  }}
                  onOpenProcesses={() => {
                    void handleOpenDashboard("cleaner:processes");
                  }}
                  onSetVolume={(percent) => {
                    setAudioSnapshot((prev) =>
                      prev ? { ...prev, percent, muted: false } : prev,
                    );
                    void setSystemVolume(percent)
                      .then((snap) => setAudioSnapshot(snap))
                      .catch(() => {});
                  }}
                  onToggleMute={() => {
                    void toggleSystemMute()
                      .then((snap) => setAudioSnapshot(snap))
                      .catch(() => {});
                  }}
                  onOpenShelf={handleOpenShelfTab}
                  onTogglePin={handleTogglePin}
                  onStep={(dir) => {
                    void handleMediaStep(dir);
                  }}
                  onSeek={(secs) => {
                    void handleMediaSeek(secs);
                  }}
                  onSeekToLive={
                    media.active && media.durationSeconds === null
                      ? () => {
                          void handleMediaSeekToLive();
                        }
                      : undefined
                  }
                  liveFeedback={liveFeedback}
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
                  privacy={privacy}
                  recording={recording}
                  activeTrace={activeTrace}
                  pinned={pinned}
                  shelfCount={shelfItems.length}
                  boosting={boosting}
                  onBoost={() => {
                    void handlePcBoost();
                  }}
                  onOpenProcesses={() => {
                    void handleOpenDashboard("cleaner:processes");
                  }}
                  onCaptureScreen={handleStartScreenCapture}
                  onToggleMicMute={handleToggleMicMute}
                  onStopRecording={handleStopRecording}
                  onFinishTrace={() => {
                    void handleFinishTraceFromIsland();
                  }}
                  onOpenShelf={handleOpenShelfTab}
                  onOpenFocus={handleOpenFocusTab}
                  focusActiveLabel={
                    hasActiveFocus ? focusTimer.formattedTime : null
                  }
                  onTogglePin={handleTogglePin}
                  onOpenDashboard={(tab) => {
                    void handleOpenDashboard(tab);
                  }}
                />
              )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.section>
    </main>
  );
}
