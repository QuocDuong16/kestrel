import {
  Camera,
  DownloadSimple,
  Package,
  Paperclip,
  PushPin,
  PushPinSlash,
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
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="flex h-7 w-7 items-center justify-center rounded-full border border-island-sky/30 bg-island-sky-soft">
            <KestrelMark className="h-3.5 w-3.5 text-island-sky" />
          </div>
          <div className="leading-tight">
            <div
              data-testid="island-clock-full"
              className="tabular-nums text-[14px] font-semibold tracking-tight text-island-ink"
            >
              {timeFull}
            </div>
            <div className="flex items-center gap-1.5 text-[11px] text-island-ink-muted">
              <span>{dateLabel}</span>
              <span aria-hidden="true" className="text-island-ink-faint">
                ·
              </span>
              <span className="inline-flex items-center gap-1 text-island-sky">
                <span className="h-1.5 w-1.5 rounded-full bg-island-ready" />
                Drop files / URL
              </span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {status?.platform === "linux-mock" && (
            <span className="rounded-full border border-island-sunset/35 bg-island-sunset-soft px-2 py-0.5 text-[11px] font-medium text-island-sunset">
              Mock
            </span>
          )}
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onOpenShelf();
            }}
            aria-label="Open File Shelf"
            title="Open File Shelf & Quick Convert"
            className="flex h-7 cursor-pointer items-center gap-1 rounded-full border border-island-chip-border bg-island-chip px-2.5 text-[11px] font-medium text-island-ink-secondary transition-colors hover:border-island-sky/50 hover:bg-island-sky-soft hover:text-island-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-island-sky"
          >
            <Paperclip className="h-3 w-3 text-island-sky" />
            <span>Shelf</span>
            {shelfCount > 0 && (
              <span className="rounded-full bg-island-sky-soft px-1 text-[11px] font-semibold tabular-nums text-island-sky">
                {shelfCount}
              </span>
            )}
          </button>
          <button
            type="button"
            data-testid="island-capture-btn"
            onClick={(event) => {
              event.stopPropagation();
              onCaptureScreen();
            }}
            aria-label="Capture screenshot"
            title="Capture Screenshot (Alt+S)"
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border border-island-chip-border bg-island-chip text-island-ink-muted transition-colors hover:border-island-sky/50 hover:bg-island-sky-soft hover:text-island-sky focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-island-sky"
          >
            <Camera className="h-3.5 w-3.5" weight="duotone" />
          </button>
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onOpenFocus();
            }}
            aria-label="Open Focus Timer"
            title="Focus / Pomodoro Timer"
            className={`flex h-7 cursor-pointer items-center justify-center gap-1 rounded-full border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-island-sky ${
              focusActiveLabel
                ? "border-island-sky/50 bg-island-sky-soft px-2 text-[11px] font-semibold tabular-nums text-island-sky"
                : "w-7 border-island-chip-border bg-island-chip text-island-ink-muted hover:border-island-sky/50 hover:bg-island-sky-soft hover:text-island-sky"
            }`}
          >
            <Timer className="h-3.5 w-3.5 shrink-0" weight={focusActiveLabel ? "duotone" : "regular"} />
            {focusActiveLabel && <span>{focusActiveLabel}</span>}
          </button>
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

      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onOpenDashboard("downloads");
          }}
          className="group flex cursor-pointer items-center gap-2.5 rounded-2xl border border-island-chip-border bg-island-chip px-3 py-2 text-left transition-colors hover:border-island-sky/50 hover:bg-island-sky-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-island-sky"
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
          className="group flex cursor-pointer items-center gap-2.5 rounded-2xl border border-island-chip-border bg-island-chip px-3 py-2 text-left transition-colors hover:border-island-sunset/50 hover:bg-island-sunset-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-island-sunset"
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

      <SystemGlanceStrip glance={glance} boosting={boosting} onBoost={onBoost} />
    </>
  );
}
