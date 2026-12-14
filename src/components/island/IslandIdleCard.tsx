import {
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
          <div className="flex h-7 w-7 items-center justify-center rounded-full border border-[#8DB9F0]/25 bg-[#8DB9F0]/15">
            <KestrelMark className="h-3.5 w-3.5 text-[#8DB9F0]" />
          </div>
          <div className="leading-tight">
            <div
              data-testid="island-clock-full"
              className="tabular-nums text-[14px] font-semibold tracking-tight text-[#E9E8F8]"
            >
              {timeFull}
            </div>
            <div className="flex items-center gap-1.5 text-[11px] text-[#A8AACB]">
              <span>{dateLabel}</span>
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
              onOpenShelf();
            }}
            aria-label="Open File Shelf"
            title="Open File Shelf & Quick Convert"
            className="flex h-7 cursor-pointer items-center gap-1 rounded-full border border-[#E9E8F8]/12 bg-[#E9E8F8]/[0.05] px-2.5 text-[11px] font-medium text-[#C9CBE6] transition-colors hover:border-[#8DB9F0]/50 hover:bg-[#8DB9F0]/15 hover:text-[#E9E8F8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8DB9F0]"
          >
            <Paperclip className="h-3 w-3 text-[#8DB9F0]" />
            <span>Shelf</span>
            {shelfCount > 0 && (
              <span className="rounded-full bg-[#8DB9F0]/22 px-1 text-[11px] font-semibold tabular-nums text-[#8DB9F0]">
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
            className={`flex h-7 cursor-pointer items-center justify-center gap-1 rounded-full border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8DB9F0] ${
              focusActiveLabel
                ? "border-[#8DB9F0]/50 bg-[#8DB9F0]/15 px-2 text-[11px] font-semibold tabular-nums text-[#8DB9F0]"
                : "w-7 border-[#E9E8F8]/12 bg-[#E9E8F8]/[0.05] text-[#A8AACB] hover:border-[#8DB9F0]/50 hover:bg-[#8DB9F0]/15 hover:text-[#8DB9F0]"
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
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border border-[#E9E8F8]/12 bg-[#E9E8F8]/[0.05] text-[#A8AACB] transition-colors hover:border-[#E9E8F8]/25 hover:bg-[#E9E8F8]/[0.12] hover:text-[#E9E8F8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8DB9F0]"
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
          className="group flex cursor-pointer items-center gap-2.5 rounded-2xl border border-[#E9E8F8]/12 bg-[#E9E8F8]/[0.05] px-3 py-2 text-left transition-colors hover:border-[#8DB9F0]/50 hover:bg-[#8DB9F0]/14 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#8DB9F0]"
        >
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#8DB9F0]/18 text-[#8DB9F0] transition-colors group-hover:bg-[#8DB9F0]/28">
            <DownloadSimple className="h-4 w-4" weight="duotone" />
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
            onOpenDashboard("uninstaller");
          }}
          className="group flex cursor-pointer items-center gap-2.5 rounded-2xl border border-[#E9E8F8]/12 bg-[#E9E8F8]/[0.05] px-3 py-2 text-left transition-colors hover:border-[#F5B69E]/50 hover:bg-[#F5B69E]/14 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F5B69E]"
        >
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[#F5B69E]/18 text-[#F5B69E] transition-colors group-hover:bg-[#F5B69E]/28">
            <Package className="h-4 w-4" weight="duotone" />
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

      <SystemGlanceStrip glance={glance} boosting={boosting} onBoost={onBoost} />
    </>
  );
}
