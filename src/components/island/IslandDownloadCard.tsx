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
import { useI18n } from "../../lib/i18n";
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
  showShelfButton?: boolean;
  glance: SystemGlance | null;
  boosting: boolean;
  onBoost: () => void;
  onOpenProcesses?: () => void;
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
  showShelfButton = true,
  glance,
  boosting,
  onBoost,
  onOpenProcesses,
  onOpenShelf,
  onTogglePin,
  onPauseResume,
  onOpenFolder,
  onOpenDashboard,
}: IslandDownloadCardProps) {
  const { tx } = useI18n();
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
            <div className="truncate text-[13px] font-semibold text-island-ink">
              {item.filename}
            </div>
            <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-island-ink-muted tabular-nums">
              <span
                className={`font-medium ${
                  item.status === "paused" || item.phase === "merging"
                    ? "text-island-sunset"
                    : "text-island-sky"
                }`}
              >
                {item.status === "paused"
                  ? tx("Paused", "Tạm dừng")
                  : item.phase === "merging"
                    ? tx("Merging (FFmpeg)", "Đang ghép (FFmpeg)")
                    : formatSpeed(item.speedBytesPerSec)}
              </span>
              <span aria-hidden="true" className="text-island-ink-faint">
                ·
              </span>
              <span>{Math.round(item.progress)}%</span>
              {item.engine === "aria2" && item.connections > 0 && (
                <>
                  <span aria-hidden="true" className="text-island-ink-faint">
                    ·
                  </span>
                  <span className="font-mono text-[11px] text-island-ink-secondary">
                    {item.connections}/{item.maxConnections ?? 16}×
                  </span>
                </>
              )}
              {item.phase !== "merging" && (
                <>
                  <span aria-hidden="true" className="text-island-ink-faint">
                    ·
                  </span>
                  <span>{tx("ETA", "Còn")} {formatEta(item.etaSeconds)}</span>
                </>
              )}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {showShelfButton && (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onOpenShelf();
              }}
              aria-label="Open File Shelf"
              title="Open File Shelf"
              className="flex h-7 cursor-pointer items-center gap-1 rounded-full border border-island-chip-border bg-island-chip px-2 text-[11px] font-medium text-island-ink-muted transition-colors hover:border-island-sky/45 hover:bg-island-sky-soft hover:text-island-ink"
            >
              <Paperclip className="h-3 w-3 text-island-sky" />
              {shelfCount > 0 && (
                <span className="tabular-nums text-island-sky">{shelfCount}</span>
              )}
            </button>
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
            className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full border border-island-chip-border bg-island-chip text-island-ink-muted transition-colors hover:border-island-border hover:bg-island-chip-hover hover:text-island-ink"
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
          className="flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-island-chip-border bg-island-chip px-2.5 py-1.5 text-[11.5px] font-medium text-island-ink transition-colors hover:border-island-sky/50 hover:bg-island-sky-soft disabled:cursor-not-allowed disabled:opacity-45"
        >
          {item.status === "paused" ? (
            <>
              <Play className="h-3.5 w-3.5 text-island-sky" />
              <span>{tx("Resume", "Tiếp tục")}</span>
            </>
          ) : (
            <>
              <Pause className="h-3.5 w-3.5 text-island-sunset" />
              <span>{tx("Pause", "Tạm dừng")}</span>
            </>
          )}
        </button>

        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onOpenFolder();
          }}
          className="flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-island-chip-border bg-island-chip px-2.5 py-1.5 text-[11.5px] font-medium text-island-ink transition-colors hover:border-island-border hover:bg-island-chip-hover"
        >
          <FolderOpen className="h-3.5 w-3.5 text-island-ink-muted" />
          <span>{tx("Folder", "Thư mục")}</span>
        </button>

        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onOpenDashboard("downloads");
          }}
          aria-label="Open Downloads Dashboard"
          title="Open Downloads Dashboard"
          className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-island-sky/35 bg-island-sky-soft text-island-sky transition-colors hover:border-island-sky/60"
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
          className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-island-chip-border bg-island-chip text-island-ink transition-colors hover:bg-island-chip-hover"
        >
          <Package className="h-3.5 w-3.5" />
        </button>
      </div>

      <SystemGlanceStrip
        glance={glance}
        boosting={boosting}
        onBoost={onBoost}
        onOpenProcesses={onOpenProcesses}
      />
    </>
  );
}
