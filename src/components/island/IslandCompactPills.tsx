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
  Microphone,
  MicrophoneSlash,
  Paperclip,
  Power,
  Broadcast,
  SpeakerHigh,
  SpeakerLow,
  SpeakerSlash,
  Stop,
  Timer,
  VideoCamera,
  VinylRecord,
  WarningCircle,
} from "@phosphor-icons/react";

import type { FocusTimerState } from "../../hooks/useFocusTimer";
import { formatSpeed } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import type {
  DownloadItem,
  DownloadsSnapshot,
  IslandMode,
  MediaSessionInfo,
  PostActionCountdownEvent,
  PrivacySnapshot,
  RecordingStatus,
  ShelfItem,
  SystemHudEvent,
  TraceStatusSnapshot,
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
  url?: string;
  colorHex?: string;
}

function formatRecTime(secs: number): string {
  const m = Math.floor(secs / 60)
    .toString()
    .padStart(2, "0");
  const s = (secs % 60).toString().padStart(2, "0");
  return `${m}:${s}`;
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
  recording?: RecordingStatus | null;
  activeTrace?: TraceStatusSnapshot | null;
  privacy?: PrivacySnapshot | null;
  toast: IslandToast | null;
  hasMedia: boolean;
  media: MediaSessionInfo;
  hasShelfItems: boolean;
  shelfItems: ShelfItem[];
  focusTimer: FocusTimerState;
  onToastOpenFile?: (itemId: string) => void;
  onToastOpenFolder?: (itemId: string) => void;
  onToastOpenUrl?: (url: string) => void;
  onHudAdjustVolume?: (delta: number) => void;
  onHudToggleMute?: () => void;
  onToggleMicMute?: () => void;
  onStopRecording?: () => void;
  onFinishTrace?: () => void;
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
  recording = null,
  activeTrace = null,
  privacy = null,
  toast,
  hasMedia,
  media,
  hasShelfItems,
  shelfItems,
  focusTimer,
  onToastOpenFile,
  onToastOpenFolder,
  onToastOpenUrl,
  onHudAdjustVolume,
  onHudToggleMute,
  onToggleMicMute,
  onStopRecording,
  onFinishTrace,
  onCancelPostAction,
}: IslandCompactPillsProps) {
  const { tx } = useI18n();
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
        <span>{tx("Drop link to download", "Thả đường dẫn để tải")}</span>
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
            {postActionCountdown.action === "shutdown"
              ? tx(
                  `Shutdown in ${postActionCountdown.remainingSecs}s`,
                  `Tắt máy sau ${postActionCountdown.remainingSecs}s`,
                )
              : tx(
                  `Sleep in ${postActionCountdown.remainingSecs}s`,
                  `Ngủ máy sau ${postActionCountdown.remainingSecs}s`,
                )}
          </span>
        </div>
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onCancelPostAction?.();
          }}
          className="shrink-0 cursor-pointer rounded-full bg-island-sunset-soft px-2.5 py-0.5 text-[11px] font-semibold text-island-sunset transition-colors hover:bg-island-sunset hover:text-island-cta-ink"
        >
          {tx("Cancel", "Hủy")}
        </button>
      </motion.div>
    );
  }

  if (
    recording &&
    (recording.state === "recording" || recording.state === "finalizing")
  ) {
    const isFinalizing = recording.state === "finalizing";
    return (
      <motion.div
        key="pill-recording"
        data-testid="island-recording-pill"
        initial={{ opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.94 }}
        transition={{ duration: 0.14, ease: "easeOut" }}
        className="flex h-full w-full items-center justify-between gap-2 px-3"
      >
        <div className="flex min-w-0 items-center gap-2">
          <span
            className={`h-2.5 w-2.5 shrink-0 rounded-full bg-island-error-cta ${
              isFinalizing ? "opacity-60" : "animate-pulse motion-reduce:animate-none"
            }`}
          />
          <span className="font-mono text-[12px] font-semibold tabular-nums text-island-ink">
            {isFinalizing
              ? tx("Saving...", "Đang lưu...")
              : `REC ${formatRecTime(recording.elapsedSec)}`}
          </span>
          {recording.format && (
            <span className="rounded bg-island-error-soft px-1.5 py-0.5 font-mono text-[11px] font-bold uppercase text-island-error">
              {recording.format}
            </span>
          )}
        </div>
        {!isFinalizing && (
          <button
            type="button"
            data-testid="island-stop-rec-btn"
            onClick={(event) => {
              event.stopPropagation();
              onStopRecording?.();
            }}
            aria-label="Stop screen recording"
            className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-full bg-island-error-cta px-2.5 text-[11px] font-semibold text-island-error-cta-ink transition-opacity hover:opacity-90"
          >
            <Stop className="h-3 w-3" weight="fill" />
            <span>{tx("Stop", "Dừng")}</span>
          </button>
        )}
      </motion.div>
    );
  }

  if (activeTrace?.active) {
    const totalCount = activeTrace.filesDetected + activeTrace.dirsDetected;
    return (
      <motion.div
        key="pill-tracing"
        data-testid="island-tracing-pill"
        initial={{ opacity: 0, scale: 0.96 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.94 }}
        transition={{ duration: 0.14, ease: "easeOut" }}
        className="flex h-full w-full items-center justify-between gap-2 px-3"
      >
        <div className="flex min-w-0 items-center gap-2">
          <span className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-island-sky motion-reduce:animate-none" />
          <Broadcast className="h-3.5 w-3.5 shrink-0 text-island-sky" weight="bold" />
          <span className="truncate font-mono text-[11.5px] font-semibold tabular-nums text-island-ink">
            +{totalCount} · {formatRecTime(activeTrace.elapsedSecs)}
          </span>
        </div>
        <button
          type="button"
          data-testid="island-finish-trace-btn"
          onClick={(event) => {
            event.stopPropagation();
            onFinishTrace?.();
          }}
          aria-label="Finish installation trace"
          className="inline-flex h-6 shrink-0 cursor-pointer items-center rounded-full bg-island-sky-soft px-2.5 text-[11px] font-semibold text-island-sky transition-colors hover:bg-island-sky hover:text-island-cta-ink"
        >
          {tx("Finish", "Xong")}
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
              {hudEvent.muted ? tx("Mute", "Tắt") : `${hudEvent.percent}%`}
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
              {hudEvent.connected
                ? tx("Connected", "Đã kết nối")
                : tx("Disconnected", "Ngắt kết nối")}
            </span>
          )}
        </motion.div>
      );
    }

    if (hudEvent.kind === "mic") {
      return (
        <motion.div
          key="pill-hud-mic"
          data-testid="island-hud-mic"
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.94 }}
          transition={{ duration: 0.14, ease: "easeOut" }}
          className="flex h-full w-full cursor-pointer items-center justify-between gap-2 px-3.5"
        >
          <div className="flex min-w-0 items-center gap-2">
            {hudEvent.muted ? (
              <MicrophoneSlash
                className="h-4 w-4 shrink-0 text-island-error"
                weight="fill"
              />
            ) : (
              <Microphone
                className="h-4 w-4 shrink-0 text-island-sunset"
                weight="fill"
              />
            )}
            <span className="truncate text-[12px] font-medium text-island-ink">
              {hudEvent.deviceName}
            </span>
          </div>
          <span
            className={`shrink-0 rounded-full px-2 py-0.5 font-mono text-[11px] font-semibold ${
              hudEvent.muted
                ? "bg-island-error-soft text-island-error"
                : "bg-island-sunset-soft text-island-sunset"
            }`}
          >
            {hudEvent.muted ? tx("MUTED", "ĐÃ TẮT") : tx("LIVE", "BẬT")}
          </span>
        </motion.div>
      );
    }

    if (hudEvent.kind === "privacy") {
      return (
        <motion.div
          key="pill-hud-privacy"
          data-testid="island-hud-privacy"
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.94 }}
          transition={{ duration: 0.14, ease: "easeOut" }}
          className="flex h-full w-full cursor-pointer items-center justify-between gap-2 px-3"
        >
          <div className="flex min-w-0 items-center gap-2">
            {hudEvent.camActive ? (
              <VideoCamera
                className="h-4 w-4 shrink-0 text-island-ready"
                weight="fill"
              />
            ) : (
              <Microphone
                className="h-4 w-4 shrink-0 text-island-sunset"
                weight="fill"
              />
            )}
            <span className="truncate text-[12px] font-medium text-island-ink">
              {hudEvent.appName} ·{" "}
              {hudEvent.camActive && hudEvent.micActive
                ? "Cam & Mic"
                : hudEvent.camActive
                  ? "Camera"
                  : "Mic"}
            </span>
          </div>
          {hudEvent.micActive && onToggleMicMute && (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onToggleMicMute();
              }}
              className="shrink-0 cursor-pointer rounded-full bg-island-chip px-2 py-0.5 text-[11px] font-semibold text-island-ink transition-colors hover:bg-island-error-soft hover:text-island-error"
            >
              {tx("Mute", "Tắt mic")}
            </button>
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
          {hudEvent.enabled ? tx("ON", "BẬT") : tx("OFF", "TẮT")}
        </span>
      </motion.div>
    );
  }

  if (visualMode === "idle") {
    const camOn = (privacy?.camActiveApps.length ?? 0) > 0;
    const micOn = (privacy?.micActiveApps.length ?? 0) > 0;
    const micMuted = Boolean(privacy?.micMuted);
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
          {camOn || micOn || micMuted ? (
            <span className="flex items-center gap-1">
              {camOn && (
                <span
                  data-testid="island-privacy-cam-dot"
                  className="h-2 w-2 rounded-full bg-island-ready"
                  title={`Camera active: ${privacy?.camActiveApps.join(", ")}`}
                />
              )}
              {micOn && (
                <span
                  data-testid="island-privacy-mic-dot"
                  className="h-2 w-2 rounded-full bg-island-sunset"
                  title={`Mic active: ${privacy?.micActiveApps.join(", ")}`}
                />
              )}
              {micMuted && (
                <MicrophoneSlash
                  data-testid="island-privacy-mic-muted"
                  className="h-3 w-3 text-island-error"
                  weight="fill"
                />
              )}
            </span>
          ) : (
            <span
              className="h-1.5 w-1.5 rounded-full bg-island-ready"
              title="Kestrel standby"
            />
          )}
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
            ? tx("Paused", "Tạm dừng")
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
          {toast.colorHex ? (
            <span
              className="h-3.5 w-3.5 shrink-0 rounded-full ring-1 ring-white/40"
              style={{ backgroundColor: toast.colorHex }}
            />
          ) : toast.kind === "error" ? (
            <WarningCircle className="h-4 w-4 shrink-0 text-island-error" />
          ) : (
            <CheckCircle className="h-4 w-4 shrink-0 text-island-ready" />
          )}
          <span
            className={`truncate text-[12px] font-medium ${
              toast.kind === "error" ? "text-island-error" : "text-island-ink"
            }`}
          >
            {toast.title}
          </span>
        </div>
        {toast.kind === "success" && toast.url && (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onToastOpenUrl?.(toast.url!);
            }}
            aria-label="Open decoded URL"
            title={toast.url}
            className="inline-flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-full bg-island-sky-soft px-2.5 text-[11px] font-semibold text-island-sky transition-colors hover:bg-island-sky hover:text-island-cta-ink"
          >
            <ArrowSquareOut className="h-3 w-3" weight="bold" />
            <span>{tx("Open", "Mở")}</span>
          </button>
        )}
        {toast.kind === "success" && toast.itemId && (
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onToastOpenFile?.(toast.itemId!);
              }}
              aria-label="Open downloaded file"
              title={tx("Open file", "Mở tệp")}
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
              title={tx("Open folder", "Mở thư mục")}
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
            {isPaused
              ? tx("Paused", "Tạm dừng")
              : isBreak
                ? tx("Break", "Giải lao")
                : tx("Focus", "Tập trung")}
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
              : tx(`${shelfItems.length} items on Shelf`, `${shelfItems.length} mục trên Kệ`)}
          </span>
        </div>
        <span className="shrink-0 rounded-full bg-island-sky-soft px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-island-sky">
          {tx("Shelf", "Kệ")}
        </span>
      </motion.div>
    );
  }

  return null;
}
