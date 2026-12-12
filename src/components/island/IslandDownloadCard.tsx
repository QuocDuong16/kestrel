import {
  DownloadSimple,
  FolderOpen,
  Package,
  Paperclip,
  Pause,
  PushPin,
  PushPinSlash,
  Play,
} from "@phosphor-icons/react";

import { formatEta, formatSpeed } from "../../lib/format";
import type {
  DashboardTab,
  DownloadItem,
  SystemGlance,
} from "../../lib/tauri";
import { ChunkProgressBar } from "../ChunkProgressBar";
import { ProgressRing } from "../ProgressRing";
import { SystemGlanceStrip } from "../SystemGlanceStrip";

interface IslandDownloadCardProps {
  item: DownloadItem;
  pinned: boolean;
  shelfCount: number;
  glance: SystemGlance | null;
  boosting: boolean;
  onBoost: () => void;
  onOpenShelf: () => void;
  onTogglePin: () => void;
  onPauseResume: () => void;
  onOpenFolder: () => void;
  onOpenDashboard: (tab: DashboardTab) => void;
}

export function IslandDownloadCard({
  item,
  pinned,
  shelfCount,
  glance,
  boosting,
  onBoost,
  onOpenShelf,
  onTogglePin,
  onPauseResume,
  onOpenFolder,
  onOpenDashboard,
}: IslandDownloadCardProps) {
  return (
    <>
      <div className="flex items-center justify-between gap-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <ProgressRing
            progress={item.progress}
            size={30}
            strokeWidth={3}
            paused={item.status === "paused"}
          />
          <div className="min-w-0 leading-tight">
            <div className="truncate text-[13px] font-semibold text-[#E9E8F8]">
              {item.filename}
            </div>
            <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[#A8AACB] tabular-nums">
              <span
                className={`font-medium ${
                  item.status === "paused" || item.phase === "merging"
                    ? "text-[#F5B69E]"
                    : "text-[#8DB9F0]"
                }`}
              >
                {item.status === "paused"
                  ? "Paused"
                  : item.phase === "merging"
                    ? "Merging (FFmpeg)"
                    : formatSpeed(item.speedBytesPerSec)}
              </span>
              <span aria-hidden="true" className="text-[#686B8F]">
                ·
              </span>
              <span>{Math.round(item.progress)}%</span>
              {item.engine === "aria2" && item.connections > 0 && (
                <>
                  <span aria-hidden="true" className="text-[#686B8F]">
                    ·
                  </span>
                  <span className="font-mono text-[11px] text-[#C9CBE6]">
                    {item.connections}/{item.maxConnections ?? 16}×
                  </span>
                </>
              )}
              {item.phase !== "merging" && (
                <>
                  <span aria-hidden="true" className="text-[#686B8F]">
                    ·
                  </span>
                  <span>ETA {formatEta(item.etaSeconds)}</span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onOpenShelf();
            }}
            aria-label="Open File Shelf"
            title="Open File Shelf"
            className="flex h-7 cursor-pointer items-center gap-1 rounded-full border border-[#E9E8F8]/12 bg-[#E9E8F8]/[0.05] px-2 text-[11px] font-medium text-[#A8AACB] transition-colors hover:border-[#8DB9F0]/45 hover:bg-[#8DB9F0]/14 hover:text-[#E9E8F8]"
          >
            <Paperclip className="h-3 w-3 text-[#8DB9F0]" />
            {shelfCount > 0 && (
              <span className="tabular-nums text-[#8DB9F0]">{shelfCount}</span>
            )}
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
            className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full border border-[#E9E8F8]/12 bg-[#E9E8F8]/[0.05] text-[#A8AACB] transition-colors hover:border-[#E9E8F8]/25 hover:bg-[#E9E8F8]/[0.12] hover:text-[#E9E8F8]"
          >
            {pinned ? (
              <PushPinSlash className="h-3.5 w-3.5" />
            ) : (
              <PushPin className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </div>

      <ChunkProgressBar
        progress={item.progress}
        status={item.status}
        phase={item.phase}
        chunkMap={item.chunkMap}
        size="compact"
        tone="island"
      />

      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onPauseResume();
          }}
          disabled={item.engine === "ytdlp"}
          className="flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-[#E9E8F8]/12 bg-[#E9E8F8]/[0.06] px-2.5 py-1.5 text-[11.5px] font-medium text-[#E9E8F8] transition-colors hover:border-[#8DB9F0]/50 hover:bg-[#8DB9F0]/18 disabled:cursor-not-allowed disabled:opacity-45"
        >
          {item.status === "paused" ? (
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
            onOpenFolder();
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
            onOpenDashboard("downloads");
          }}
          aria-label="Open Downloads Dashboard"
          title="Open Downloads Dashboard"
          className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-[#8DB9F0]/35 bg-[#8DB9F0]/20 text-[#8DB9F0] transition-colors hover:bg-[#8DB9F0]/32"
        >
          <DownloadSimple className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onOpenDashboard("uninstaller");
          }}
          aria-label="Open Uninstaller Dashboard"
          title="Open Uninstaller"
          className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-[#E9E8F8]/12 bg-[#E9E8F8]/[0.06] text-[#E9E8F8] transition-colors hover:bg-[#E9E8F8]/[0.14]"
        >
          <Package className="h-3.5 w-3.5" />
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
