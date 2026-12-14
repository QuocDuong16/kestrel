import {
  Camera,
  DownloadSimple,
  Package,
  Paperclip,
  PushPin,
  PushPinSlash,
  Sparkle,
  Timer,
} from "@phosphor-icons/react";

import type { DashboardTab, SystemGlance, SystemStatus } from "../../lib/tauri";
import { KestrelMark } from "../KestrelMark";
import { SystemGlanceStrip } from "../SystemGlanceStrip";

interface IslandIdleCardProps {
  timeFull: string;
  dateLabel: string;
  status: SystemStatus | null;
  glance: SystemGlance | null;
  pinned: boolean;
  shelfCount: number;
  boosting: boolean;
  onBoost: () => void;
  onCaptureScreen: () => void;
  onOpenShelf: () => void;
  onOpenFocus: () => void;
  focusActiveLabel?: string | null;
  onTogglePin: () => void;
  onOpenDashboard: (tab: DashboardTab) => void;
}

export function IslandIdleCard({
  timeFull,
  dateLabel,
  status,
  glance,
  pinned,
  shelfCount,
  boosting,
  onBoost,
  onCaptureScreen,
  onOpenShelf,
  onOpenFocus,
  focusActiveLabel,
  onTogglePin,
  onOpenDashboard,
}: IslandIdleCardProps) {
  return (
    <>
      {/* Clean, breathable single-line header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-island-sky/30 bg-island-sky-soft">
            <KestrelMark className="h-3.5 w-3.5 text-island-sky" />
          </div>
          <div className="flex min-w-0 items-baseline gap-2">
            <span
              data-testid="island-clock-full"
              className="shrink-0 tabular-nums text-[14px] font-semibold tracking-tight text-island-ink"
            >
              {timeFull}
            </span>
            <span className="inline-flex min-w-0 items-center gap-1.5 truncate text-[11.5px] text-island-ink-muted">
              <span
                aria-hidden="true"
                className="h-1.5 w-1.5 shrink-0 rounded-full bg-island-ready"
              />
              <span className="truncate">{dateLabel}</span>
            </span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {status?.platform === "linux-mock" && (
            <span className="rounded-full border border-island-sunset/35 bg-island-sunset-soft px-2 py-0.5 text-[11px] font-medium text-island-sunset">
              Mock
            </span>
          )}
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onTogglePin();
            }}
            aria-label={
              pinned ? "Unpin and collapse Island" : "Pin Island open"
            }
            title={pinned ? "Unpin and collapse" : "Pin open"}
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border border-island-chip-border bg-island-chip text-island-ink-muted transition-colors hover:border-island-border hover:bg-island-chip-hover hover:text-island-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-island-sky"
          >
            {pinned ? (
              <PushPinSlash className="h-3.5 w-3.5" />
            ) : (
              <PushPin className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* 4 balanced Quick Tools pills */}
      <div
        role="group"
        aria-label="Quick tools"
        className="grid grid-cols-4 gap-1.5"
      >
        <button
          type="button"
          data-testid="island-capture-btn"
          onClick={(event) => {
            event.stopPropagation();
            onCaptureScreen();
          }}
          aria-label="Capture screenshot"
          title="Capture Screenshot (Alt+S)"
          className="flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-island-chip-border bg-island-chip px-2 text-[11.5px] font-medium text-island-ink-secondary transition-colors hover:border-island-sky/50 hover:bg-island-sky-soft hover:text-island-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-island-sky"
        >
          <Camera className="h-3.5 w-3.5 shrink-0 text-island-sky" weight="duotone" />
          <span className="truncate">Capture</span>
        </button>

        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onOpenShelf();
          }}
          aria-label="Open File Shelf"
          title="Open File Shelf & Quick Convert"
          className="flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-island-chip-border bg-island-chip px-2 text-[11.5px] font-medium text-island-ink-secondary transition-colors hover:border-island-sky/50 hover:bg-island-sky-soft hover:text-island-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-island-sky"
        >
          <Paperclip className="h-3.5 w-3.5 shrink-0 text-island-sky" weight="duotone" />
          <span className="truncate">Shelf</span>
          {shelfCount > 0 && (
            <span className="rounded-full bg-island-sky-soft px-1 text-[11px] font-semibold tabular-nums text-island-sky">
              {shelfCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onOpenFocus();
          }}
          aria-label="Open Focus Timer"
          title="Focus / Pomodoro Timer"
          className={`flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-xl border px-2 text-[11.5px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-island-sky ${
            focusActiveLabel
              ? "border-island-sky/50 bg-island-sky-soft font-semibold tabular-nums text-island-sky"
              : "border-island-chip-border bg-island-chip text-island-ink-secondary hover:border-island-sky/50 hover:bg-island-sky-soft hover:text-island-ink"
          }`}
        >
          <Timer
            className="h-3.5 w-3.5 shrink-0 text-island-sky"
            weight="duotone"
          />
          <span className="truncate tabular-nums">
            {focusActiveLabel ?? "Focus"}
          </span>
        </button>

        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onOpenDashboard("cleaner");
          }}
          aria-label="Open PC Cleaner & Health Check"
          title="PC Health Check & Deep Cleaner"
          className="flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-island-chip-border bg-island-chip px-2 text-[11.5px] font-medium text-island-ink-secondary transition-colors hover:border-island-sunset/50 hover:bg-island-sunset-soft hover:text-island-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-island-sunset"
        >
          <Sparkle
            className="h-3.5 w-3.5 shrink-0 text-island-sunset"
            weight="duotone"
          />
          <span className="truncate">Cleaner</span>
        </button>
      </div>

      {/* 2 primary Dashboard launchers */}
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onOpenDashboard("downloads");
          }}
          className="group flex cursor-pointer items-center gap-2.5 rounded-2xl border border-island-chip-border bg-island-chip px-3 py-1.5 text-left transition-colors hover:border-island-sky/50 hover:bg-island-sky-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-island-sky"
        >
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-island-sky-soft text-island-sky transition-colors">
            <DownloadSimple className="h-4 w-4" weight="duotone" />
          </span>
          <span className="min-w-0">
            <span className="block truncate text-[12.5px] font-medium text-island-ink">
              Downloads
            </span>
            <span className="block truncate text-[11px] text-island-ink-muted">
              Queue &amp; links
            </span>
          </span>
        </button>

        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onOpenDashboard("uninstaller");
          }}
          className="group flex cursor-pointer items-center gap-2.5 rounded-2xl border border-island-chip-border bg-island-chip px-3 py-1.5 text-left transition-colors hover:border-island-sunset/50 hover:bg-island-sunset-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-island-sunset"
        >
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-island-sunset-soft text-island-sunset transition-colors">
            <Package className="h-4 w-4" weight="duotone" />
          </span>
          <span className="min-w-0">
            <span className="block truncate text-[12.5px] font-medium text-island-ink">
              Uninstaller
            </span>
            <span className="block truncate text-[11px] text-island-ink-muted">
              Deep clean
            </span>
          </span>
        </button>
      </div>

      <SystemGlanceStrip
        glance={glance}
        boosting={boosting}
        onBoost={onBoost}
      />
    </>
  );
}
