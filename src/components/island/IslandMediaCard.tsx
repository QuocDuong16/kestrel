import { AnimatePresence, motion } from "framer-motion";
import { useState } from "react";
import {
  VinylRecord,
  DownloadSimple,
  FastForward,
  Package,
  Paperclip,
  Pause,
  PushPin,
  PushPinSlash,
  Play,
  Rewind,
  SkipBack,
  SkipForward,
  SpeakerHigh,
  SpeakerLow,
  SpeakerSlash,
  SquaresFour,
} from "@phosphor-icons/react";

import { useI18n } from "../../lib/i18n";
import type {
  DashboardTab,
  MediaSessionInfo,
  SystemAudioSnapshot,
  SystemGlance,
} from "../../lib/tauri";
import { AudioVisualizer } from "../AudioVisualizer";
import { SystemGlanceStrip } from "../SystemGlanceStrip";

const SEEK_STEP_SECONDS = 5;
const SEEK_STEP_LARGE_SECONDS = 10;
const SEEK_STEP_SHIFT_SECONDS = 10;

function formatMediaClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hours > 0) {
    return `${hours}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

interface IslandMediaCardProps {
  media: MediaSessionInfo;
  livePositionSec: number | null;
  pinned: boolean;
  shelfCount: number;
  showShelfButton?: boolean;
  audio?: SystemAudioSnapshot | null;
  glance: SystemGlance | null;
  boosting: boolean;
  onBoost: () => void;
  onOpenProcesses?: () => void;
  onSetVolume?: (percent: number) => void;
  onToggleMute?: () => void;
  onOpenShelf: () => void;
  onTogglePin: () => void;
  onStep: (direction: "next" | "previous") => void;
  onSeek?: (positionSecs: number) => void;
  /** Jumps a live stream back to its newest point; shown when the stream has no seekable duration. */
  onSeekToLive?: () => void;
  /** Brief inline status shown on the card after clicking LIVE. */
  liveFeedback?: { kind: "ok" | "error"; text: string } | null;
  onPlayPause: () => void;
  onDownloadMedia: () => void;
  onOpenDashboard: (tab: DashboardTab) => void;
}

export function IslandMediaCard({
  media,
  livePositionSec,
  pinned,
  shelfCount,
  showShelfButton = true,
  audio = null,
  glance,
  boosting,
  onBoost,
  onOpenProcesses,
  onSetVolume,
  onToggleMute,
  onOpenShelf,
  onTogglePin,
  onStep,
  onSeek,
  onSeekToLive,
  liveFeedback = null,
  onPlayPause,
  onDownloadMedia,
  onOpenDashboard,
}: IslandMediaCardProps) {
  const { tx } = useI18n();
  // While the user drags the timeline, show their draft position instead of SMTC's.
  const [seekDraft, setSeekDraft] = useState<number | null>(null);

  const duration = media.durationSeconds ?? 0;
  const seekable = onSeek !== undefined && duration > 0;
  const currentPosition = Math.min(
    duration,
    seekDraft ?? livePositionSec ?? media.positionSeconds ?? 0,
  );

  /** Seeks relative to the current position (used by ±10s buttons and arrow keys). */
  const seekRelative = (delta: number) => {
    if (!seekable) return;
    const target = Math.max(0, Math.min(duration, currentPosition + delta));
    if (target !== currentPosition) onSeek?.(target);
  };

  return (
    <>
      {media.thumbnailDataUrl && (
        <img
          src={media.thumbnailDataUrl}
          alt=""
          aria-hidden="true"
          className={`pointer-events-none absolute -inset-4 h-[140%] w-[140%] object-cover blur-2xl transition-opacity duration-500 ${
            media.playbackState === "playing" ? "opacity-[0.22]" : "opacity-[0.09]"
          }`}
        />
      )}

      <div className="relative z-10 flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <motion.div
            animate={{
              scale: media.playbackState === "playing" ? 1 : 0.9,
              opacity: media.playbackState === "playing" ? 1 : 0.72,
            }}
            transition={{
              type: "spring",
              stiffness: 420,
              damping: 26,
            }}
            className="relative h-11 w-11 shrink-0 overflow-hidden rounded-xl border border-island-chip-border bg-island-recessed shadow-md"
          >
            {media.thumbnailDataUrl ? (
              <img
                src={media.thumbnailDataUrl}
                alt=""
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center bg-island-sky-soft text-island-sky">
                <VinylRecord
                  className={`h-5 w-5 ${
                    media.playbackState === "playing" ? "kestrel-vinyl-spin" : ""
                  }`}
                />
              </div>
            )}
          </motion.div>

          <div className="min-w-0 leading-tight">
            <div className="truncate text-[13px] font-semibold text-island-ink">
              {media.title || tx("Now Playing", "Đang phát")}
            </div>
            <div className="mt-0.5 truncate text-[11.5px] text-island-ink-muted">
              {media.artist
                ? `${media.artist} · ${media.sourceApp}`
                : media.sourceApp}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <AudioVisualizer
            playing={media.playbackState === "playing"}
            size="expanded"
          />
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

      {duration > 0 ? (
        (() => {
          const played = currentPosition;
          const percent = Math.max(2, Math.min(100, (played / duration) * 100));
          const commitSeek = () => {
            if (seekDraft === null) return;
            onSeek?.(seekDraft);
            setSeekDraft(null);
          };
          return (
            <div className="relative z-10 flex items-center gap-2 text-[11px] text-island-ink-muted tabular-nums">
              <span className="min-w-8 shrink-0 text-left">
                {formatMediaClock(played)}
              </span>
              <div
                className="group relative flex h-4 flex-1 items-center"
                data-testid="island-media-timeline"
                onDoubleClick={(event) => {
                  if (!seekable) return;
                  // YouTube-style double-click: left half rewinds, right half skips ahead.
                  event.stopPropagation();
                  const rect = event.currentTarget.getBoundingClientRect();
                  const middle = rect.left + rect.width / 2;
                  seekRelative(
                    event.clientX < middle
                      ? -SEEK_STEP_LARGE_SECONDS
                      : SEEK_STEP_LARGE_SECONDS,
                  );
                }}
              >
                {seekable && (
                  <input
                    type="range"
                    min={0}
                    max={duration}
                    step={1}
                    value={Math.round(played)}
                    aria-label={tx("Seek playback position", "Tua vị trí phát")}
                    aria-valuetext={`${formatMediaClock(played)} / ${formatMediaClock(duration)}`}
                    onChange={(event) => setSeekDraft(Number(event.target.value))}
                    onPointerUp={commitSeek}
                    onBlur={commitSeek}
                    onKeyDown={(event) => {
                      // Native arrows move 1s; make them useful: 5s, or 10s with Shift.
                      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
                        event.preventDefault();
                        const step = event.shiftKey
                          ? SEEK_STEP_SHIFT_SECONDS
                          : SEEK_STEP_SECONDS;
                        seekRelative(
                          event.key === "ArrowLeft" ? -step : step,
                        );
                      } else if (event.key === "Enter") {
                        commitSeek();
                      }
                    }}
                    className="peer absolute inset-0 z-10 h-4 w-full cursor-pointer appearance-none bg-transparent opacity-0"
                  />
                )}
                <div className="absolute inset-x-0 h-1 overflow-hidden rounded-full bg-island-track peer-focus-visible:ring-2 peer-focus-visible:ring-island-sky peer-focus-visible:ring-offset-1 peer-focus-visible:ring-offset-island-bg">
                  <div
                    className={`h-full rounded-full transition-[width] duration-500 ${
                      media.playbackState === "playing"
                        ? "bg-gradient-to-r from-island-sky via-island-ink to-island-sunset"
                        : "bg-island-sunset/65"
                    }`}
                    style={{ width: `${percent}%` }}
                  />
                </div>
                <div
                  aria-hidden="true"
                  className={`pointer-events-none absolute h-2.5 w-2.5 -translate-x-1/2 rounded-full bg-island-ink shadow-sm transition-transform ${
                    seekable ? "scale-0 group-hover:scale-100 peer-focus-visible:scale-100" : ""
                  }`}
                  style={{ left: `${percent}%` }}
                />
              </div>
              <span className="min-w-8 shrink-0 text-right">
                {formatMediaClock(duration)}
              </span>
            </div>
          );
        })()
      ) : (
        <div className="relative z-10 flex items-center gap-2.5 text-[11px] text-island-ink-muted">
          <span className="inline-flex shrink-0 items-center gap-1.5">
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                media.playbackState === "playing"
                  ? "kestrel-live-pulse bg-island-sky"
                  : "bg-island-sunset"
              }`}
            />
            <span className="font-medium text-island-ink-secondary">
              {media.playbackState === "playing"
                ? tx("Playing", "Đang phát")
                : tx("Paused", "Tạm dừng")}
            </span>
          </span>

          <div className="relative h-1 flex-1 overflow-hidden rounded-full bg-island-track">
            {media.playbackState === "playing" ? (
              <div className="kestrel-live-wave h-full w-3/5 rounded-full bg-gradient-to-r from-island-sky/25 via-island-sky to-island-sunset" />
            ) : (
              <div className="h-full w-1/3 rounded-full bg-island-sunset/55" />
            )}
          </div>

          {onSeekToLive ? (
            <button
              type="button"
              data-testid="island-media-live-btn"
              onClick={(event) => {
                event.stopPropagation();
                onSeekToLive();
              }}
              aria-label={tx("Jump to live", "Nhảy về live")}
              title={
                liveFeedback?.text ??
                tx(
                  "Jump back to the newest point of this stream",
                  "Nhảy về điểm mới nhất của luồng stream",
                )
              }
              className={`inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold tracking-wide transition-colors ${
                liveFeedback?.kind === "ok"
                  ? "border-island-ready/50 bg-island-ready-soft text-island-ready"
                  : liveFeedback?.kind === "error"
                    ? "border-island-error-border bg-island-error-soft text-island-error"
                    : "border-island-chip-border bg-island-chip text-island-ink-secondary hover:border-island-sunset/45 hover:bg-island-sunset/15 hover:text-island-ink"
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  liveFeedback?.kind === "ok"
                    ? "bg-island-ready"
                    : liveFeedback?.kind === "error"
                      ? "bg-island-error"
                      : "bg-island-sunset"
                }`}
              />
              <span>
                {liveFeedback?.kind === "ok"
                  ? tx("LIVE ✓", "LIVE ✓")
                  : "LIVE"}
              </span>
            </button>
          ) : (
            <span className="shrink-0 text-island-ink-faint">{media.sourceApp}</span>
          )}
        </div>
      )}

      {liveFeedback?.kind === "error" && (
        <div
          role="status"
          data-testid="island-media-live-error"
          className="relative z-10 truncate text-[11px] font-medium text-island-error"
          title={liveFeedback.text}
        >
          {liveFeedback.text}
        </div>
      )}

      <div className="relative z-10 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          {media.canPrevious && media.canNext ? (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onStep("previous");
              }}
              aria-label="Previous track"
              className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl border border-island-chip-border bg-island-chip text-island-ink transition-colors hover:bg-island-chip-hover"
            >
              <SkipBack className="h-3.5 w-3.5" weight="fill" />
            </button>
          ) : seekable ? (
            <button
              type="button"
              data-testid="island-media-rewind-btn"
              onClick={(event) => {
                event.stopPropagation();
                seekRelative(-SEEK_STEP_LARGE_SECONDS);
              }}
              aria-label={tx("Rewind 10 seconds", "Tua lại 10 giây")}
              title={tx("Rewind 10 seconds", "Tua lại 10 giây")}
              className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl border border-island-chip-border bg-island-chip text-island-ink transition-colors hover:bg-island-chip-hover"
            >
              <Rewind className="h-3.5 w-3.5" weight="fill" />
            </button>
          ) : (
            <button
              type="button"
              disabled
              aria-label="Previous track"
              className="flex h-8 w-8 items-center justify-center rounded-xl border border-island-chip-border bg-island-chip text-island-ink opacity-40"
            >
              <SkipBack className="h-3.5 w-3.5" weight="fill" />
            </button>
          )}

          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onPlayPause();
            }}
            aria-label={
              media.playbackState === "playing" ? "Pause media" : "Play media"
            }
            className="flex h-8 w-11 cursor-pointer items-center justify-center rounded-xl bg-island-cta text-island-cta-ink transition-colors hover:bg-island-cta-hover active:scale-95"
          >
            <AnimatePresence mode="wait" initial={false}>
              {media.playbackState === "playing" ? (
                <motion.span
                  key="icon-pause"
                  initial={{ opacity: 0, scale: 0.65 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.65 }}
                  transition={{ duration: 0.12 }}
                  className="flex items-center justify-center"
                >
                  <Pause className="h-3.5 w-3.5" weight="fill" />
                </motion.span>
              ) : (
                <motion.span
                  key="icon-play"
                  initial={{ opacity: 0, scale: 0.65 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.65 }}
                  transition={{ duration: 0.12 }}
                  className="flex items-center justify-center"
                >
                  <Play className="ml-0.5 h-3.5 w-3.5" weight="fill" />
                </motion.span>
              )}
            </AnimatePresence>
          </button>

          {media.canPrevious && media.canNext ? (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onStep("next");
              }}
              aria-label="Next track"
              className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl border border-island-chip-border bg-island-chip text-island-ink transition-colors hover:bg-island-chip-hover"
            >
              <SkipForward className="h-3.5 w-3.5" weight="fill" />
            </button>
          ) : seekable ? (
            <button
              type="button"
              data-testid="island-media-forward-btn"
              onClick={(event) => {
                event.stopPropagation();
                seekRelative(SEEK_STEP_LARGE_SECONDS);
              }}
              aria-label={tx("Forward 10 seconds", "Tua tới 10 giây")}
              title={tx("Forward 10 seconds", "Tua tới 10 giây")}
              className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl border border-island-chip-border bg-island-chip text-island-ink transition-colors hover:bg-island-chip-hover"
            >
              <FastForward className="h-3.5 w-3.5" weight="fill" />
            </button>
          ) : (
            <button
              type="button"
              disabled
              aria-label="Next track"
              className="flex h-8 w-8 items-center justify-center rounded-xl border border-island-chip-border bg-island-chip text-island-ink opacity-40"
            >
              <SkipForward className="h-3.5 w-3.5" weight="fill" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onDownloadMedia();
            }}
            aria-label="Download current media"
            title={tx("Download this playing video/audio", "Tải video/nhạc đang phát này")}
            className="flex h-8 cursor-pointer items-center gap-1.5 rounded-xl bg-island-cta px-2.5 text-[11.5px] font-semibold text-island-cta-ink transition-colors hover:bg-island-cta-hover"
          >
            <DownloadSimple className="h-3.5 w-3.5" />
            <span>{tx("Save", "Lưu")}</span>
          </button>
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onOpenDashboard("downloads");
            }}
            aria-label="Open Downloads Dashboard"
            title="Open Downloads Dashboard"
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl border border-island-chip-border bg-island-chip text-island-sky transition-colors hover:border-island-sky/45 hover:bg-island-sky-soft hover:text-island-ink"
          >
            <SquaresFour className="h-3.5 w-3.5" weight="duotone" />
          </button>
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onOpenDashboard("uninstaller");
            }}
            aria-label="Open Uninstaller Dashboard"
            title="Open Uninstaller Dashboard"
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl border border-island-chip-border bg-island-chip text-island-ink transition-colors hover:bg-island-chip-hover"
          >
            <Package className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {audio && (
        <div
          data-testid="island-media-volume-bar"
          onClick={(e) => e.stopPropagation()}
          onWheel={(e) => {
            if (!onSetVolume) return;
            e.stopPropagation();
            const next = Math.max(
              0,
              Math.min(100, audio.percent + (e.deltaY < 0 ? 4 : -4)),
            );
            onSetVolume(next);
          }}
          className="relative z-10 flex items-center gap-2 pt-0.5 text-[11px] text-island-ink-muted"
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleMute?.();
            }}
            aria-label={audio.muted ? "Unmute system audio" : "Mute system audio"}
            title={audio.muted ? "Unmute" : `Mute (${audio.deviceName})`}
            className="flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-md text-island-ink-secondary transition-colors hover:bg-island-chip-hover hover:text-island-ink"
          >
            {audio.muted || audio.percent === 0 ? (
              <SpeakerSlash className="h-3.5 w-3.5 text-island-sunset" weight="fill" />
            ) : audio.percent < 50 ? (
              <SpeakerLow className="h-3.5 w-3.5 text-island-sky" weight="fill" />
            ) : (
              <SpeakerHigh className="h-3.5 w-3.5 text-island-sky" weight="fill" />
            )}
          </button>

          <input
            type="range"
            min={0}
            max={100}
            value={audio.muted ? 0 : audio.percent}
            aria-label="System volume"
            onChange={(e) => onSetVolume?.(Number(e.target.value))}
            className="h-1 flex-1 cursor-pointer accent-island-sky"
          />

          <span className="w-8 shrink-0 text-right font-mono text-[11px] font-medium tabular-nums text-island-ink-secondary">
            {audio.muted ? tx("Mute", "Tắt") : `${audio.percent}%`}
          </span>
        </div>
      )}

      <div className="relative z-10">
        <SystemGlanceStrip
          glance={glance}
          boosting={boosting}
          onBoost={onBoost}
          onOpenProcesses={onOpenProcesses}
        />
      </div>
    </>
  );
}
