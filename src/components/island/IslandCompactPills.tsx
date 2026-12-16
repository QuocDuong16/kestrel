import { motion } from "framer-motion";
import {
  ArrowSquareOut,
  BatteryHigh,
  BatteryLow,
  BatteryMedium,
  Bluetooth,
  CheckCircle,
  Coffee,
  FolderOpen,
  Keyboard,
  Link,
  Paperclip,
  Power,
  SpeakerHigh,
  SpeakerLow,
  SpeakerSlash,
  Timer,
  VinylRecord,
  WarningCircle,
} from "@phosphor-icons/react";

import type { FocusTimerState } from "../../hooks/useFocusTimer";
import { formatSpeed } from "../../lib/format";
import type {
  DownloadItem,
  DownloadsSnapshot,
  IslandMode,
  MediaSessionInfo,
  PostActionCountdownEvent,
  ShelfItem,
  SystemHudEvent,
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
  hudEvent?: SystemHudEvent | null;
  postActionCountdown?: PostActionCountdownEvent | null;
  toast: IslandToast | null;
  hasMedia: boolean;
  media: MediaSessionInfo;
  hasShelfItems: boolean;
  shelfItems: ShelfItem[];
  focusTimer: FocusTimerState;
  onToastOpenFile?: (itemId: string) => void;
  onToastOpenFolder?: (itemId: string) => void;
  onHudAdjustVolume?: (delta: number) => void;
  onHudToggleMute?: () => void;
  onCancelPostAction?: () => void;
}

export function IslandCompactPills({
  dragActive,
  visualMode,
  timeShort,
  hasLiveDownload,
  primaryItem,
  downloads,
  hudEvent = null,
  postActionCountdown = null,
  toast,
  hasMedia,
  media,
  hasShelfItems,
  shelfItems,
  focusTimer,
  onToastOpenFile,
  onToastOpenFolder,
  onHudAdjustVolume,
  onHudToggleMute,
  onCancelPostAction,
}: IslandCompactPillsProps) {
  if (dragActive) {
    return (
      <motion.div
        key="pill-drop"
        initial={{ opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.94 }}
        transition={{ duration: 0.14, ease: "easeOut" }}
        className="flex h-full w-full items-center justify-center gap-2 px-3 text-xs font-semibold text-island-sky"
      >
        <Link className="h-3.5 w-3.5 shrink-0" />
        <span>Drop link to download</span>
      </motion.div>
    );
  }

  if (postActionCountdown?.active) {
    return (
      <motion.div
        key="pill-post-action-countdown"
        data-testid="island-post-action-countdown"
        initial={{ opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.94 }}
        transition={{ duration: 0.14, ease: "easeOut" }}
        className="flex h-full w-full items-center justify-between gap-2 px-3"
      >
        <div className="flex min-w-0 items-center gap-2">
          <Power className="h-4 w-4 shrink-0 text-island-sunset" weight="bold" />
          <span className="truncate text-[12px] font-semibold tabular-nums text-island-ink">
            {postActionCountdown.action === "shutdown" ? "Shutdown" : "Sleep"} in{" "}
            {postActionCountdown.remainingSecs}s
          </span>
        </div>
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onCancelPostAction?.();
          }}
          className="shrink-0 cursor-pointer rounded-full bg-island-sunset-soft px-2.5 py-0.5 text-[11px] font-semibold text-island-sunset transition-colors hover:bg-island-sunset hover:text-[#11182B]"
        >
          Cancel
        </button>
      </motion.div>
    );
  }

  if (hudEvent) {
    if (hudEvent.kind === "volume") {
      const effectivePct = hudEvent.muted ? 0 : hudEvent.percent;
      const SpeakerIcon =
        hudEvent.muted || hudEvent.percent === 0
          ? SpeakerSlash
          : hudEvent.percent < 50
            ? SpeakerLow
            : SpeakerHigh;
      return (
        <motion.div
          key="pill-hud-volume"
          data-testid="island-hud-volume"
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.94 }}
          transition={{ duration: 0.14, ease: "easeOut" }}
          onWheel={(event) => {
            if (!onHudAdjustVolume) return;
            event.stopPropagation();
            onHudAdjustVolume(event.deltaY < 0 ? 4 : -4);
          }}
          className="flex h-full w-full cursor-pointer items-center justify-between gap-2.5 px-3"
        >
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onHudToggleMute?.();
              }}
              aria-label={hudEvent.muted ? "Unmute audio" : "Mute audio"}
              className="flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-full text-island-sky transition-colors hover:bg-island-chip-hover"
            >
              <SpeakerIcon
                className={`h-4 w-4 ${
                  hudEvent.muted ? "text-island-sunset" : "text-island-sky"
                }`}
                weight="fill"
              />
            </button>
            <span className="truncate text-[11.5px] font-medium text-island-ink">
              {hudEvent.deviceName}
            </span>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <div className="h-1.5 w-16 overflow-hidden rounded-full bg-island-track">
              <div
                className={`h-full rounded-full transition-[width] duration-150 ${
                  hudEvent.muted ? "bg-island-sunset" : "bg-island-sky"
                }`}
                style={{ width: `${effectivePct}%` }}
              />
            </div>
            <span className="w-8 text-right font-mono text-[11.5px] font-semibold tabular-nums text-island-ink">
              {hudEvent.muted ? "Mute" : `${hudEvent.percent}%`}
            </span>
          </div>
        </motion.div>
      );
    }

    if (hudEvent.kind === "bluetooth") {
      const bat = hudEvent.batteryPercent;
      const BatteryIcon =
        bat !== null && bat <= 20
          ? BatteryLow
          : bat !== null && bat <= 60
            ? BatteryMedium
            : BatteryHigh;
      return (
        <motion.div
          key="pill-hud-bluetooth"
          data-testid="island-hud-bluetooth"
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.94 }}
          transition={{ duration: 0.14, ease: "easeOut" }}
          className="flex h-full w-full cursor-pointer items-center justify-between gap-2.5 px-3"
        >
          <div className="flex min-w-0 items-center gap-2">
            <Bluetooth
              className={`h-4 w-4 shrink-0 ${
                hudEvent.connected ? "text-island-sky" : "text-island-ink-muted"
              }`}
              weight="bold"
            />
            <span className="truncate text-[12px] font-medium text-island-ink">
              {hudEvent.deviceName}
            </span>
          </div>

          {hudEvent.connected && bat !== null ? (
            <span
              className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${
                bat <= 20
                  ? "bg-island-sunset-soft text-island-sunset"
                  : "bg-island-ready-soft text-island-ready"
              }`}
            >
              <BatteryIcon className="h-3.5 w-3.5" weight="fill" />
              <span>{bat}%</span>
            </span>
          ) : (
            <span className="shrink-0 text-[11px] font-medium text-island-ink-muted">
              {hudEvent.connected ? "Connected" : "Disconnected"}
            </span>
          )}
        </motion.div>
      );
    }

    return (
      <motion.div
        key="pill-hud-lockkey"
        data-testid="island-hud-lockkey"
        initial={{ opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.94 }}
        transition={{ duration: 0.14, ease: "easeOut" }}
        className="flex h-full w-full cursor-pointer items-center justify-between gap-2 px-3.5"
      >
        <div className="flex items-center gap-2">
          <Keyboard
            className={`h-4 w-4 shrink-0 ${
              hudEvent.enabled ? "text-island-sky" : "text-island-ink-muted"
            }`}
            weight="duotone"
          />
          <span className="text-[12px] font-medium text-island-ink">
            {hudEvent.key === "num" ? "Num Lock" : "Caps Lock"}
          </span>
        </div>
        <span
          className={`rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold ${
            hudEvent.enabled
              ? "bg-island-sky-soft text-island-sky"
              : "bg-island-chip text-island-ink-muted"
          }`}
        >
          {hudEvent.enabled ? "ON" : "OFF"}
        </span>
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
          <KestrelMark className="h-3.5 w-3.5 text-island-sky" />
          <span
            className="h-1.5 w-1.5 rounded-full bg-island-ready"
            title="Kestrel standby"
          />
        </div>

        <span
          data-testid="island-clock-compact"
          className="tabular-nums text-[12.5px] font-medium tracking-tight text-island-ink"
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
          <span className="truncate text-[12px] font-medium text-island-ink">
            {primaryItem.filename}
          </span>
          {downloads.activeCount > 1 && (
            <span className="shrink-0 rounded-full bg-island-chip-hover px-1.5 py-0.5 text-[11px] font-medium text-island-ink tabular-nums">
              +{downloads.activeCount - 1}
            </span>
          )}
        </div>

        <span
          data-testid="island-download-speed"
          className={`shrink-0 tabular-nums text-[11.5px] font-semibold ${
            primaryItem.status === "paused"
              ? "text-island-sunset"
              : "text-island-sky"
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
            <WarningCircle className="h-4 w-4 shrink-0 text-status-error" />
          ) : (
            <CheckCircle className="h-4 w-4 shrink-0 text-island-ready" />
          )}
          <span
            className={`truncate text-[12px] font-medium ${
              toast.kind === "error" ? "text-status-error" : "text-island-ink"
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
              className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full bg-island-ready-soft text-island-ready transition-colors hover:bg-island-sky-soft hover:text-island-sky"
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
              className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full bg-island-ready-soft text-island-ready transition-colors hover:bg-island-sky-soft hover:text-island-sky"
            >
              <FolderOpen className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
      </motion.div>
    );
  }

  const hasActiveFocus =
    focusTimer.status === "running" || focusTimer.status === "paused";

  if (hasActiveFocus) {
    const isBreak = focusTimer.phase === "break";
    const isPaused = focusTimer.status === "paused";
    return (
      <motion.div
        key="pill-focus"
        data-testid="island-focus-pill"
        initial={{ opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.94 }}
        transition={{ duration: 0.14, ease: "easeOut" }}
        className="flex h-full w-full cursor-pointer items-center justify-between gap-2.5 px-3"
      >
        <div className="flex min-w-0 items-center gap-2">
          <ProgressRing
            progress={focusTimer.progress}
            size={20}
            strokeWidth={2.4}
            paused={isPaused || isBreak}
          />
          {isBreak ? (
            <Coffee className="h-3.5 w-3.5 shrink-0 text-island-sunset" weight="duotone" />
          ) : (
            <Timer className="h-3.5 w-3.5 shrink-0 text-island-sky" weight="duotone" />
          )}
          <span className="truncate text-[12px] font-medium text-island-ink">
            {isPaused ? "Paused" : isBreak ? "Break" : "Focus"}
          </span>
        </div>

        <span
          data-testid="island-focus-pill-time"
          className={`shrink-0 font-mono text-[12px] font-semibold tabular-nums ${
            isPaused || isBreak ? "text-island-sunset" : "text-island-sky"
          }`}
        >
          {focusTimer.formattedTime}
        </span>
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
                  ? "scale-100 ring-island-sky/60"
                  : "scale-95 opacity-70 ring-island-chip-border"
              }`}
            />
          ) : (
            <span
              className={`flex h-5.5 w-5.5 shrink-0 items-center justify-center rounded-full bg-island-sky-soft text-island-sky ring-1 ring-island-chip-border ${
                media.playbackState === "playing"
                  ? "kestrel-vinyl-spin"
                  : "opacity-65"
              }`}
            >
              <VinylRecord className="h-3.5 w-3.5" />
            </span>
          )}
          <span className="truncate text-[12px] font-medium text-island-ink">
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
          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-island-sky-soft text-island-sky">
            <Paperclip className="h-3 w-3" />
          </span>
          <span className="truncate text-[12px] font-medium text-island-ink">
            {shelfItems.length === 1
              ? shelfItems[0].name
              : `${shelfItems.length} items on Shelf`}
          </span>
        </div>
        <span className="shrink-0 rounded-full bg-island-sky-soft px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-island-sky">
          Shelf
        </span>
      </motion.div>
    );
  }

  return null;
}
