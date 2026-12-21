import { motion } from "framer-motion";
import {
  Bluetooth,
  CheckCircle,
  Coffee,
  DotsSix,
  Keyboard,
  Link,
  Microphone,
  MicrophoneSlash,
  Paperclip,
  Broadcast,
  SpeakerHigh,
  SpeakerSlash,
  Stop,
  Timer,
  VideoCamera,
  VinylRecord,
  WarningCircle,
} from "@phosphor-icons/react";

import type { FocusTimerState } from "../../hooks/useFocusTimer";
import { useI18n } from "../../lib/i18n";
import type {
  DownloadItem,
  IslandMode,
  MediaSessionInfo,
  PrivacySnapshot,
  RecordingStatus,
  ShelfItem,
  SystemHudEvent,
  TraceStatusSnapshot,
} from "../../lib/tauri";
import { AudioVisualizer } from "../AudioVisualizer";
import { KestrelMark } from "../KestrelMark";
import { ProgressRing } from "../ProgressRing";
import type { IslandToast } from "./IslandCompactPills";

interface IslandSideNotchProps {
  dragActive: boolean;
  visualMode: IslandMode;
  timeShort: string;
  hasLiveDownload: boolean;
  primaryItem: DownloadItem | null;
  hudEvent?: SystemHudEvent | null;
  recording?: RecordingStatus | null;
  activeTrace?: TraceStatusSnapshot | null;
  privacy?: PrivacySnapshot | null;
  toast: IslandToast | null;
  hasMedia: boolean;
  media: MediaSessionInfo;
  hasShelfItems: boolean;
  shelfItems: ShelfItem[];
  focusTimer: FocusTimerState;
  onStopRecording?: () => void;
  onFinishTrace?: () => void;
  onStartDrag: (event: React.MouseEvent) => void;
}

function splitClockParts(timeShort: string): [string, string] {
  const cleaned = timeShort.replace(/\s*[AP]M$/i, "").trim();
  const [hours = "--", mins = "--"] = cleaned.split(":");
  return [hours, mins];
}

export function IslandSideNotch({
  dragActive,
  visualMode,
  timeShort,
  hasLiveDownload,
  primaryItem,
  hudEvent = null,
  recording = null,
  activeTrace = null,
  privacy = null,
  toast,
  hasMedia,
  media,
  hasShelfItems,
  shelfItems,
  focusTimer,
  onStopRecording,
  onFinishTrace,
  onStartDrag,
}: IslandSideNotchProps) {
  const { tx } = useI18n();
  const dragGrip = (
    <button
      type="button"
      data-testid="island-notch-drag-handle"
      onMouseDown={onStartDrag}
      onClick={(event) => event.stopPropagation()}
      aria-label="Drag to reposition Dynamic Island"
      title={tx("Drag to move Island", "Kéo để di chuyển Island")}
      className="flex h-4 w-7 shrink-0 cursor-grab items-center justify-center rounded-full text-island-ink-faint transition-colors hover:bg-island-chip-hover hover:text-island-ink active:cursor-grabbing"
    >
      <DotsSix className="h-3.5 w-3.5" weight="bold" />
    </button>
  );

  if (dragActive) {
    return (
      <motion.div
        key="notch-drop"
        data-testid="island-side-notch"
        initial={{ opacity: 0, scale: 0.94 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.94 }}
        transition={{ duration: 0.14, ease: "easeOut" }}
        className="flex h-full w-full flex-col items-center justify-center gap-2 py-3 text-island-sky"
      >
        <Link className="h-4 w-4 shrink-0" weight="bold" />
        <span className="text-[11px] font-semibold">{tx("Drop", "Thả")}</span>
      </motion.div>
    );
  }

  if (
    recording &&
    (recording.state === "recording" || recording.state === "finalizing")
  ) {
    const m = Math.floor(recording.elapsedSec / 60)
      .toString()
      .padStart(2, "0");
    const s = (recording.elapsedSec % 60).toString().padStart(2, "0");
    return (
      <motion.div
        key="notch-recording"
        data-testid="island-side-notch"
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.95 }}
        transition={{ duration: 0.14, ease: "easeOut" }}
        className="flex h-full w-full flex-col items-center justify-between py-2.5"
      >
        <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-island-error-cta motion-reduce:animate-none" />
        <span className="font-mono text-[11px] font-bold tabular-nums text-island-ink">
          {recording.state === "finalizing" ? "..." : `${m}:${s}`}
        </span>
        {recording.state === "recording" ? (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onStopRecording?.();
            }}
            aria-label="Stop screen recording"
            className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full bg-island-error-cta text-island-error-cta-ink transition-opacity hover:opacity-90"
          >
            <Stop className="h-3 w-3" weight="fill" />
          </button>
        ) : (
          dragGrip
        )}
      </motion.div>
    );
  }

  if (activeTrace?.active) {
    const m = Math.floor(activeTrace.elapsedSecs / 60)
      .toString()
      .padStart(2, "0");
    const s = (activeTrace.elapsedSecs % 60).toString().padStart(2, "0");
    return (
      <motion.div
        key="notch-tracing"
        data-testid="island-side-notch"
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.95 }}
        transition={{ duration: 0.14, ease: "easeOut" }}
        className="flex h-full w-full flex-col items-center justify-between py-2.5"
      >
        <Broadcast className="h-4 w-4 text-island-sky" weight="bold" />
        <span className="font-mono text-[11px] font-bold tabular-nums text-island-ink">
          {m}:{s}
        </span>
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onFinishTrace?.();
          }}
          aria-label="Finish installation trace"
          title={tx("Finish & save trace", "Hoàn tất & lưu theo dõi")}
          className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full bg-island-sky-soft text-island-sky transition-colors hover:bg-island-sky hover:text-island-cta-ink"
        >
          <CheckCircle className="h-3.5 w-3.5" weight="fill" />
        </button>
      </motion.div>
    );
  }

  if (hudEvent) {
    return (
      <motion.div
        key="notch-hud"
        data-testid="island-side-notch"
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.95 }}
        transition={{ duration: 0.14, ease: "easeOut" }}
        className="flex h-full w-full cursor-pointer flex-col items-center justify-between py-3"
      >
        {hudEvent.kind === "volume" ? (
          <>
            {hudEvent.muted || hudEvent.percent === 0 ? (
              <SpeakerSlash className="h-4.5 w-4.5 text-island-sunset" weight="fill" />
            ) : (
              <SpeakerHigh className="h-4.5 w-4.5 text-island-sky" weight="fill" />
            )}
            <span className="font-mono text-[11px] font-semibold tabular-nums text-island-ink">
              {hudEvent.muted ? tx("Mute", "Tắt") : `${hudEvent.percent}%`}
            </span>
          </>
        ) : hudEvent.kind === "bluetooth" ? (
          <>
            <Bluetooth className="h-4.5 w-4.5 text-island-sky" weight="bold" />
            <span className="font-mono text-[11px] font-semibold tabular-nums text-island-ready">
              {hudEvent.batteryPercent !== null
                ? `${hudEvent.batteryPercent}%`
                : hudEvent.connected
                  ? "BT"
                  : "Off"}
            </span>
          </>
        ) : hudEvent.kind === "mic" ? (
          <>
            {hudEvent.muted ? (
              <MicrophoneSlash className="h-4.5 w-4.5 text-island-error" weight="fill" />
            ) : (
              <Microphone className="h-4.5 w-4.5 text-island-sunset" weight="fill" />
            )}
            <span className="font-mono text-[11px] font-semibold text-island-ink">
              {hudEvent.muted ? "MUTE" : "MIC"}
            </span>
          </>
        ) : hudEvent.kind === "privacy" ? (
          <>
            {hudEvent.camActive ? (
              <VideoCamera className="h-4.5 w-4.5 text-island-ready" weight="fill" />
            ) : (
              <Microphone className="h-4.5 w-4.5 text-island-sunset" weight="fill" />
            )}
            <span className="font-mono text-[11px] font-semibold text-island-ink">
              {hudEvent.camActive ? "CAM" : "MIC"}
            </span>
          </>
        ) : (
          <>
            <Keyboard className="h-4.5 w-4.5 text-island-sky" weight="duotone" />
            <span className="font-mono text-[11px] font-semibold text-island-ink">
              {hudEvent.key === "num" ? "NUM" : "CAPS"}
            </span>
          </>
        )}
        {dragGrip}
      </motion.div>
    );
  }

  if (visualMode === "idle") {
    const [hours, mins] = splitClockParts(timeShort);
    const camOn = (privacy?.camActiveApps.length ?? 0) > 0;
    const micOn = (privacy?.micActiveApps.length ?? 0) > 0;
    const micMuted = Boolean(privacy?.micMuted);
    return (
      <motion.div
        key="notch-idle"
        data-testid="island-side-notch"
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.95 }}
        transition={{ duration: 0.14, ease: "easeOut" }}
        className="flex h-full w-full cursor-pointer flex-col items-center justify-between py-2.5"
      >
        <div className="flex flex-col items-center gap-1">
          <KestrelMark className="h-3.5 w-3.5 text-island-sky" />
          {camOn || micOn || micMuted ? (
            <span className="flex items-center gap-0.5">
              {camOn && <span className="h-1.5 w-1.5 rounded-full bg-island-ready" />}
              {micOn && <span className="h-1.5 w-1.5 rounded-full bg-island-sunset" />}
              {micMuted && <span className="h-1.5 w-1.5 rounded-full bg-island-error" />}
            </span>
          ) : (
            <span
              className="h-1.5 w-1.5 rounded-full bg-island-ready"
              title="Kestrel standby"
            />
          )}
        </div>

        <div
          data-testid="island-clock-compact"
          aria-label={timeShort}
          className="flex flex-col items-center leading-[1.08] tabular-nums"
        >
          <span className="text-[13px] font-semibold tracking-tight text-island-ink">
            {hours}
          </span>
          <span className="text-[12px] font-medium tracking-tight text-island-ink-muted">
            {mins}
          </span>
        </div>

        {dragGrip}
      </motion.div>
    );
  }

  if (hasLiveDownload && primaryItem) {
    const pct = Math.round(primaryItem.progress);
    return (
      <motion.div
        key="notch-downloading"
        data-testid="island-side-notch"
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.95 }}
        transition={{ duration: 0.14, ease: "easeOut" }}
        className="flex h-full w-full cursor-pointer flex-col items-center justify-between py-3"
      >
        <ProgressRing
          progress={primaryItem.progress}
          size={28}
          strokeWidth={3}
          paused={primaryItem.status === "paused"}
        />

        <div className="flex flex-col items-center gap-0.5 tabular-nums">
          <span
            className={`text-[12px] font-semibold ${
              primaryItem.status === "paused" || primaryItem.phase === "merging"
                ? "text-island-sunset"
                : "text-island-sky"
            }`}
          >
            {pct}%
          </span>
          <span className="text-[11px] font-medium text-island-ink-muted">
            {primaryItem.status === "paused"
              ? tx("Pause", "Dừng")
              : primaryItem.phase === "merging"
                ? tx("Merge", "Ghép")
                : "DL"}
          </span>
        </div>

        {dragGrip}
      </motion.div>
    );
  }

  if (toast) {
    return (
      <motion.div
        key="notch-toast"
        data-testid="island-side-notch"
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.95 }}
        transition={{ duration: 0.14, ease: "easeOut" }}
        className="flex h-full w-full cursor-pointer flex-col items-center justify-between py-3"
      >
        {toast.kind === "error" ? (
          <WarningCircle className="h-4.5 w-4.5 text-island-sunset" weight="fill" />
        ) : (
          <CheckCircle className="h-4.5 w-4.5 text-island-ready" weight="fill" />
        )}
        <span className="text-[11px] font-semibold text-island-ink">
          {toast.kind === "error"
            ? tx("Err", "Lỗi")
            : toast.kind === "queued"
              ? tx("Add", "Thêm")
              : tx("Done", "Xong")}
        </span>
        {dragGrip}
      </motion.div>
    );
  }

  if (hasMedia) {
    const isPlaying = media.playbackState === "playing";
    return (
      <motion.div
        key="notch-media"
        data-testid="island-side-notch"
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.95 }}
        transition={{ duration: 0.14, ease: "easeOut" }}
        className="flex h-full w-full cursor-pointer flex-col items-center justify-between py-3"
      >
        <div
          className={`flex h-7 w-7 shrink-0 items-center justify-center overflow-hidden rounded-full border border-island-chip-border bg-island-recessed ${
            isPlaying ? "kestrel-vinyl-spin" : ""
          }`}
        >
          {media.thumbnailDataUrl ? (
            <img
              src={media.thumbnailDataUrl}
              alt=""
              className="h-full w-full object-cover"
            />
          ) : (
            <VinylRecord className="h-4 w-4 text-island-sky" />
          )}
        </div>

        <AudioVisualizer playing={isPlaying} size="compact" />

        {dragGrip}
      </motion.div>
    );
  }

  const hasActiveFocus =
    focusTimer.status === "running" || focusTimer.status === "paused";
  if (hasActiveFocus) {
    const [mins, secs] = focusTimer.formattedTime.split(":");
    const isBreak = focusTimer.phase === "break";
    const isCompleted = focusTimer.status === "completed";
    return (
      <motion.div
        key="notch-focus"
        data-testid="island-side-notch"
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.95 }}
        transition={{ duration: 0.14, ease: "easeOut" }}
        className="flex h-full w-full cursor-pointer flex-col items-center justify-between py-2.5"
      >
        <span
          className={`flex h-6 w-6 items-center justify-center rounded-full ${
            isCompleted
              ? "bg-island-ready-soft text-island-ready"
              : isBreak || focusTimer.status === "paused"
                ? "bg-island-sunset-soft text-island-sunset"
                : "bg-island-sky-soft text-island-sky"
          }`}
        >
          {isCompleted ? (
            <CheckCircle className="h-3.5 w-3.5" weight="fill" />
          ) : isBreak ? (
            <Coffee className="h-3.5 w-3.5" weight="duotone" />
          ) : (
            <Timer className="h-3.5 w-3.5" weight="duotone" />
          )}
        </span>

        <div className="flex flex-col items-center leading-[1.08] font-mono tabular-nums">
          <span
            className={`text-[13px] font-bold ${
              isCompleted
                ? "text-island-ready"
                : isBreak || focusTimer.status === "paused"
                  ? "text-island-sunset"
                  : "text-island-ink"
            }`}
          >
            {mins}
          </span>
          <span className="text-[11.5px] font-medium text-island-ink-muted">
            {secs}
          </span>
        </div>

        {dragGrip}
      </motion.div>
    );
  }

  if (hasShelfItems) {
    return (
      <motion.div
        key="notch-shelf"
        data-testid="island-side-notch"
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.95 }}
        transition={{ duration: 0.14, ease: "easeOut" }}
        className="flex h-full w-full cursor-pointer flex-col items-center justify-between py-3"
      >
        <Paperclip className="h-4 w-4 text-island-sky" weight="duotone" />
        <span className="rounded-full bg-island-sky-soft px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-island-sky">
          {shelfItems.length}
        </span>
        {dragGrip}
      </motion.div>
    );
  }

  return null;
}
