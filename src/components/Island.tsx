import { AnimatePresence, motion } from "framer-motion";
import { Download, PackageX, Pin, PinOff } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { useClock } from "../hooks/useClock";
import {
  getSystemStatus,
  openDashboard,
  setIslandExpanded,
  type DashboardTab,
  type SystemStatus,
} from "../lib/tauri";
import { KestrelMark } from "./KestrelMark";

const COLLAPSED_WIDTH = 160;
const COLLAPSED_HEIGHT = 34;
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
  const closeTimerRef = useRef<number | null>(null);

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const expand = useCallback(() => {
    clearCloseTimer();
    if (!expanded) {
      void setIslandExpanded(true);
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
      void setIslandExpanded(true);
      setExpanded(true);
      setPinned(true);
    }
  }, [clearCloseTimer, pinned]);

  const handleOpenDashboard = useCallback(
    async (tab: DashboardTab) => {
      try {
        await openDashboard(tab);
      } finally {
        setPinned(false);
        setExpanded(false);
      }
    },
    [],
  );

  useEffect(() => {
    let active = true;
    void getSystemStatus().then((next) => {
      if (active) {
        setStatus(next);
      }
    });
    return () => {
      active = false;
      clearCloseTimer();
    };
  }, [clearCloseTimer]);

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

  return (
    <main className="flex h-full w-full items-start justify-center bg-transparent pt-1.5">
      <motion.section
        aria-label="Kestrel Dynamic Island"
        data-testid="dynamic-island"
        data-expanded={expanded ? "true" : "false"}
        initial={false}
        animate={{
          width: expanded ? EXPANDED_WIDTH : COLLAPSED_WIDTH,
          height: expanded ? EXPANDED_HEIGHT : COLLAPSED_HEIGHT,
          borderRadius: expanded ? 28 : 9999,
        }}
        transition={ISLAND_SPRING}
        onMouseEnter={expand}
        onMouseLeave={scheduleCollapse}
        onAnimationComplete={() => {
          if (!expanded) {
            void setIslandExpanded(false);
          }
        }}
        onClick={() => {
          if (!expanded) {
            void setIslandExpanded(true);
            setExpanded(true);
            setPinned(true);
          }
        }}
        className="relative overflow-hidden border border-white/[0.11] bg-[#07080b]/96 text-zinc-100 shadow-[0_14px_34px_-10px_rgba(0,0,0,0.88),inset_0_1px_0_rgba(255,255,255,0.14)] backdrop-blur-xl"
      >
        {/* Subtle top glossy specular rim */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-6 top-0 h-px bg-gradient-to-r from-transparent via-white/30 to-transparent"
        />

        <AnimatePresence mode="popLayout" initial={false}>
          {!expanded ? (
            <motion.div
              key="pill-collapsed"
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

              <div className="flex items-center gap-2">
                <span
                  data-testid="island-clock-compact"
                  className="tabular-nums text-[12.5px] font-medium tracking-tight text-zinc-100"
                >
                  {clock.timeShort}
                </span>
              </div>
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
              {/* Top status & clock row */}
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
                    aria-label={pinned ? "Unpin and collapse Island" : "Pin Island open"}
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

              {/* Action controls */}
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
            </motion.div>
          )}
        </AnimatePresence>
      </motion.section>
    </main>
  );
}
