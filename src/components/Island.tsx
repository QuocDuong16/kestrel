import { AnimatePresence, motion } from "framer-motion";
import {
  Download,
  FolderOpen,
  PackageX,
  Pause,
  Pin,
  PinOff,
  Play,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { useClock } from "../hooks/useClock";
import { formatEta, formatSpeed } from "../lib/format";
import {
  EMPTY_DOWNLOADS_SNAPSHOT,
  getDownloadsSnapshot,
  getSystemStatus,
  onDownloadsProgress,
  openDashboard,
  openDownloadFolder,
  pauseDownload,
  resumeDownload,
  setIslandMode,
  type DashboardTab,
  type DownloadsSnapshot,
  type IslandMode,
  type SystemStatus,
} from "../lib/tauri";
import { KestrelMark } from "./KestrelMark";
import { ProgressRing } from "./ProgressRing";

const COLLAPSED_WIDTH = 160;
const COLLAPSED_HEIGHT = 34;
const ACTIVE_PILL_WIDTH = 256;
const ACTIVE_PILL_HEIGHT = 38;
const EXPANDED_WIDTH = 380;
const EXPANDED_HEIGHT = 140;
const HOVER_CLOSE_DELAY_MS = 220;

const ISLAND_SPRING = {
  type: "spring" as const,
  stiffness: 430,
  damping: 32,
  mass: 0.8,
};

export function Island() {
  const clock = useClock();
  const [expanded, setExpanded] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [downloads, setDownloads] = useState<DownloadsSnapshot>(
    EMPTY_DOWNLOADS_SNAPSHOT,
  );
  const closeTimerRef = useRef<number | null>(null);
  const prevExpandedRef = useRef(false);

  const primaryItem = downloads.primaryItem;
  const hasLiveDownload =
    downloads.activeCount > 0 ||
    (primaryItem !== null && primaryItem.status === "paused");

  const visualMode: IslandMode = expanded
    ? "expanded"
    : hasLiveDownload
      ? "active"
      : "idle";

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

  const handleOpenDashboard = useCallback(async (tab: DashboardTab) => {
    try {
      await openDashboard(tab);
    } finally {
      setPinned(false);
      setExpanded(false);
    }
  }, []);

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

  const handleOpenFolder = useCallback(async () => {
    await openDownloadFolder(primaryItem?.id);
  }, [primaryItem]);

  useEffect(() => {
    let active = true;
    void getSystemStatus().then((next) => {
      if (active) {
        setStatus(next);
      }
    });
    void getDownloadsSnapshot().then((snap) => {
      if (active) {
        setDownloads(snap);
      }
    });

    let unlisten: (() => void) | null = null;
    void onDownloadsProgress((snap) => {
      if (active) {
        setDownloads(snap);
      }
    }).then((fn) => {
      unlisten = fn;
    });

    return () => {
      active = false;
      clearCloseTimer();
      if (unlisten) {
        unlisten();
      }
    };
  }, [clearCloseTimer]);

  // Sync host window bounds only when already collapsed and toggling between idle <-> active.
  // When collapsing from expanded -> collapsed, wait for Framer Motion's `onAnimationComplete`
  // so the OS window never clips the spring animation mid-flight.
  useEffect(() => {
    const wasExpanded = prevExpandedRef.current;
    prevExpandedRef.current = expanded;
    if (!expanded && !wasExpanded) {
      void setIslandMode(hasLiveDownload ? "active" : "idle");
    }
  }, [expanded, hasLiveDownload]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && expanded) {
        clearCloseTimer();
        setPinned(false);
        setExpanded(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [clearCloseTimer, expanded]);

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
        onAnimationComplete={() => {
          if (!expanded) {
            void setIslandMode(hasLiveDownload ? "active" : "idle");
          }
        }}
        onClick={() => {
          if (!expanded) {
            void setIslandMode("expanded");
            setExpanded(true);
            setPinned(true);
          }
        }}
        className="relative overflow-hidden border border-white/[0.11] bg-[#07080b]/96 text-zinc-100 shadow-[0_14px_34px_-10px_rgba(0,0,0,0.88),inset_0_1px_0_rgba(255,255,255,0.14)] backdrop-blur-xl"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-6 top-0 h-px bg-gradient-to-r from-transparent via-white/30 to-transparent"
        />

        <AnimatePresence mode="popLayout" initial={false}>
          {visualMode === "idle" ? (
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
          ) : visualMode === "active" && primaryItem ? (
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
                  <span className="shrink-0 rounded-full bg-white/10 px-1.5 py-0.5 text-[10px] font-medium text-zinc-300 tabular-nums">
                    +{downloads.activeCount - 1}
                  </span>
                )}
              </div>

              <span
                data-testid="island-download-speed"
                className="shrink-0 tabular-nums text-[11.5px] font-semibold text-amber-300"
              >
                {primaryItem.status === "paused"
                  ? "Paused"
                  : formatSpeed(downloads.totalSpeedBytesPerSec)}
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
                          <span className="font-medium text-amber-300">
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

                  {/* Thin progress bar */}
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.09]">
                    <div
                      className={`h-full rounded-full transition-[width] duration-300 ${
                        primaryItem.status === "paused"
                          ? "bg-slate-400"
                          : "bg-amber-400"
                      }`}
                      style={{
                        width: `${Math.max(2, Math.min(100, primaryItem.progress))}%`,
                      }}
                    />
                  </div>

                  {/* Quick controls: Pause/Resume, Open Folder, Dashboard */}
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        void handlePauseResume();
                      }}
                      disabled={primaryItem.engine === "ytdlp"}
                      className="flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-white/[0.1] bg-white/[0.06] px-2.5 py-1.5 text-[11.5px] font-medium text-zinc-100 transition-colors hover:border-amber-400/40 hover:bg-amber-400/15 disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      {primaryItem.status === "paused" ? (
                        <>
                          <Play className="h-3.5 w-3.5 text-amber-300" />
                          <span>Resume</span>
                        </>
                      ) : (
                        <>
                          <Pause className="h-3.5 w-3.5 text-amber-300" />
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
                      className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-white/[0.1] bg-amber-400/15 text-amber-300 transition-colors hover:bg-amber-400/25"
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
                      className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-white/[0.1] bg-sky-400/12 text-sky-300 transition-colors hover:bg-sky-400/22"
                    >
                      <PackageX className="h-3.5 w-3.5" />
                    </button>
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
                            Ready
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {status?.platform === "linux-mock" && (
                        <span className="rounded-full border border-amber-400/20 bg-amber-400/10 px-2 py-0.5 text-[10px] font-medium text-amber-300">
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
                      className="group flex cursor-pointer items-center gap-2.5 rounded-2xl border border-white/[0.09] bg-white/[0.05] px-3 py-2 text-left transition-colors hover:border-amber-400/40 hover:bg-amber-400/[0.11] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
                    >
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-400/15 text-amber-300 transition-colors group-hover:bg-amber-400/25">
                        <Download className="h-4 w-4" />
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-[12.5px] font-semibold text-zinc-100">
                          Downloads
                        </span>
                        <span className="block truncate text-[10.5px] text-zinc-400">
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
                      className="group flex cursor-pointer items-center gap-2.5 rounded-2xl border border-white/[0.09] bg-white/[0.05] px-3 py-2 text-left transition-colors hover:border-sky-400/40 hover:bg-sky-400/[0.11] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400"
                    >
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-sky-400/15 text-sky-300 transition-colors group-hover:bg-sky-400/25">
                        <PackageX className="h-4 w-4" />
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-[12.5px] font-semibold text-zinc-100">
                          Uninstaller
                        </span>
                        <span className="block truncate text-[10.5px] text-zinc-400">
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
