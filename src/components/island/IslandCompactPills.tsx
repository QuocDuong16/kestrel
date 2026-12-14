import { motion } from "framer-motion";
import {
  ArrowSquareOut,
  WarningCircle,
  CheckCircle,
  VinylRecord,
  FolderOpen,
  Link,
  Paperclip,
} from "@phosphor-icons/react";

import { formatSpeed } from "../../lib/format";
import type {
  DownloadItem,
  DownloadsSnapshot,
  IslandMode,
  MediaSessionInfo,
  ShelfItem,
} from "../../lib/tauri";
import { AudioVisualizer } from "../AudioVisualizer";
import { KestrelMark } from "../KestrelMark";
import { ProgressRing } from "../ProgressRing";

export interface IslandToast {
  kind: "success" | "error" | "queued";
  title: string;
  itemId?: string;
  filename?: string;
  fileSizeBytes?: number;
  saveDir?: string;
}

interface IslandCompactPillsProps {
  dragActive: boolean;
  visualMode: IslandMode;
  timeShort: string;
  hasLiveDownload: boolean;
  primaryItem: DownloadItem | null;
  downloads: DownloadsSnapshot;
  toast: IslandToast | null;
  hasMedia: boolean;
  media: MediaSessionInfo;
  hasShelfItems: boolean;
  shelfItems: ShelfItem[];
  onToastOpenFile?: (itemId: string) => void;
  onToastOpenFolder?: (itemId: string) => void;
}

export function IslandCompactPills({
  dragActive,
  visualMode,
  timeShort,
  hasLiveDownload,
  primaryItem,
  downloads,
  toast,
  hasMedia,
  media,
  hasShelfItems,
  shelfItems,
  onToastOpenFile,
  onToastOpenFolder,
}: IslandCompactPillsProps) {
  if (dragActive) {
    return (
      <motion.div
        key="pill-drop"
        initial={{ opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.94 }}
        transition={{ duration: 0.14, ease: "easeOut" }}
        className="flex h-full w-full items-center justify-center gap-2 px-3 text-xs font-semibold text-[#8DB9F0]"
      >
        <Link className="h-3.5 w-3.5 shrink-0" />
        <span>Drop link to download</span>
      </motion.div>
    );
  }

  if (visualMode === "idle") {
    return (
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
          {timeShort}
        </span>
      </motion.div>
    );
  }

  if (hasLiveDownload && primaryItem) {
    return (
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
    );
  }

  if (toast) {
    return (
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
            <WarningCircle className="h-4 w-4 shrink-0 text-rose-400" />
          ) : (
            <CheckCircle className="h-4 w-4 shrink-0 text-emerald-400" />
          )}
          <span
            className={`truncate text-[12px] font-medium ${
              toast.kind === "error" ? "text-rose-200" : "text-emerald-100"
            }`}
          >
            {toast.title}
          </span>
        </div>
        {toast.kind === "success" && toast.itemId && (
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onToastOpenFile?.(toast.itemId!);
              }}
              aria-label="Open downloaded file"
              title="Open file"
              className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full bg-emerald-400/15 text-emerald-200 transition-colors hover:bg-emerald-400/30"
            >
              <ArrowSquareOut className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onToastOpenFolder?.(toast.itemId!);
              }}
              aria-label="Open containing folder"
              title="Open folder"
              className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full bg-emerald-400/15 text-emerald-200 transition-colors hover:bg-emerald-400/30"
            >
              <FolderOpen className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </motion.div>
    );
  }

  if (hasMedia) {
    return (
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
              <VinylRecord className="h-3.5 w-3.5" />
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
    );
  }

  if (hasShelfItems) {
    return (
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
        <span className="shrink-0 rounded-full bg-[#8DB9F0]/18 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-[#8DB9F0]">
          Shelf
        </span>
      </motion.div>
    );
  }

  return null;
}
