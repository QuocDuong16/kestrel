import { AnimatePresence, motion } from "framer-motion";
import {
  VinylRecord,
  DownloadSimple,
  Package,
  Paperclip,
  Pause,
  PushPin,
  PushPinSlash,
  Play,
  SkipBack,
  SkipForward,
  SquaresFour,
} from "@phosphor-icons/react";

import type {
  DashboardTab,
  MediaSessionInfo,
  SystemGlance,
} from "../../lib/tauri";
import { AudioVisualizer } from "../AudioVisualizer";
import { SystemGlanceStrip } from "../SystemGlanceStrip";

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
  glance: SystemGlance | null;
  boosting: boolean;
  onBoost: () => void;
  onOpenShelf: () => void;
  onTogglePin: () => void;
  onStep: (direction: "next" | "previous") => void;
  onPlayPause: () => void;
  onDownloadMedia: () => void;
  onOpenDashboard: (tab: DashboardTab) => void;
}

export function IslandMediaCard({
  media,
  livePositionSec,
  pinned,
  shelfCount,
  glance,
  boosting,
  onBoost,
  onOpenShelf,
  onTogglePin,
  onStep,
  onPlayPause,
  onDownloadMedia,
  onOpenDashboard,
}: IslandMediaCardProps) {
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
            className="relative h-11 w-11 shrink-0 overflow-hidden rounded-xl border border-[#E9E8F8]/18 bg-[#1B1D30] shadow-md"
          >
            {media.thumbnailDataUrl ? (
              <img
                src={media.thumbnailDataUrl}
                alt=""
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center bg-gradient-to-br from-[#8DB9F0]/35 via-[#1C1E32] to-[#F5B69E]/30 text-[#E9E8F8]">
                <VinylRecord
                  className={`h-5 w-5 ${
                    media.playbackState === "playing" ? "kestrel-vinyl-spin" : ""
                  }`}
                />
              </div>
            )}
          </motion.div>

          <div className="min-w-0 leading-tight">
            <div className="truncate text-[13px] font-semibold text-[#E9E8F8]">
              {media.title || "Now Playing"}
            </div>
            <div className="mt-0.5 truncate text-[11.5px] text-[#A8AACB]">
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
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onOpenShelf();
            }}
            aria-label="Open File Shelf"
            title="Open File Shelf"
            className="flex h-7 cursor-pointer items-center gap-1 rounded-full border border-[#E9E8F8]/12 bg-[#E9E8F8]/[0.06] px-2 text-[11px] font-medium text-[#A8AACB] transition-colors hover:border-[#8DB9F0]/45 hover:bg-[#8DB9F0]/14 hover:text-[#E9E8F8]"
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
            className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full border border-[#E9E8F8]/12 bg-[#E9E8F8]/[0.06] text-[#A8AACB] transition-colors hover:border-[#E9E8F8]/25 hover:bg-[#E9E8F8]/[0.14] hover:text-[#E9E8F8]"
          >
            {pinned ? (
              <PushPinSlash className="h-3.5 w-3.5" />
            ) : (
              <PushPin className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </div>

      {media.durationSeconds !== null && media.durationSeconds > 0 ? (
        <div className="relative z-10 flex items-center gap-2 text-[11px] text-[#A8AACB] tabular-nums">
          <span className="w-8 shrink-0 text-left">
            {formatMediaClock(livePositionSec ?? media.positionSeconds ?? 0)}
          </span>
          <div className="h-1 flex-1 overflow-hidden rounded-full bg-[#E9E8F8]/[0.14]">
            <div
              className={`h-full rounded-full transition-[width] duration-500 ${
                media.playbackState === "playing"
                  ? "bg-gradient-to-r from-[#8DB9F0] via-[#E9E8F8] to-[#F5B69E]"
                  : "bg-[#F5B69E]/60"
              }`}
              style={{
                width: `${Math.max(
                  2,
                  Math.min(
                    100,
                    ((livePositionSec ?? media.positionSeconds ?? 0) /
                      media.durationSeconds) *
                      100,
                  ),
                )}%`,
              }}
            />
          </div>
          <span className="w-8 shrink-0 text-right">
            {formatMediaClock(media.durationSeconds)}
          </span>
        </div>
      ) : (
        <div className="relative z-10 flex items-center gap-2.5 text-[11px] text-[#A8AACB]">
          <span className="inline-flex shrink-0 items-center gap-1.5">
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                media.playbackState === "playing"
                  ? "kestrel-live-pulse bg-[#8DB9F0]"
                  : "bg-[#F5B69E]"
              }`}
            />
            <span className="font-medium text-[#C9CBE6]">
              {media.playbackState === "playing" ? "Playing" : "Paused"}
            </span>
          </span>

          <div className="relative h-1 flex-1 overflow-hidden rounded-full bg-[#E9E8F8]/[0.12]">
            {media.playbackState === "playing" ? (
              <div className="kestrel-live-wave h-full w-3/5 rounded-full bg-gradient-to-r from-[#8DB9F0]/20 via-[#8DB9F0] to-[#F5B69E]" />
            ) : (
              <div className="h-full w-1/3 rounded-full bg-[#F5B69E]/45" />
            )}
          </div>

          <span className="shrink-0 text-[#8284A6]">{media.sourceApp}</span>
        </div>
      )}

      <div className="relative z-10 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={!media.canPrevious}
            onClick={(event) => {
              event.stopPropagation();
              onStep("previous");
            }}
            aria-label="Previous track"
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl border border-[#E9E8F8]/12 bg-[#E9E8F8]/[0.06] text-[#E9E8F8] transition-colors hover:bg-[#E9E8F8]/[0.14] disabled:opacity-40"
          >
            <SkipBack className="h-3.5 w-3.5" weight="fill" />
          </button>

          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onPlayPause();
            }}
            aria-label={
              media.playbackState === "playing" ? "Pause media" : "Play media"
            }
            className="flex h-8 w-11 cursor-pointer items-center justify-center rounded-xl bg-[#8DB9F0] text-[#11182B] transition-colors hover:bg-[#A4C8F5] active:scale-95"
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

          <button
            type="button"
            disabled={!media.canNext}
            onClick={(event) => {
              event.stopPropagation();
              onStep("next");
            }}
            aria-label="Next track"
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl border border-[#E9E8F8]/12 bg-[#E9E8F8]/[0.06] text-[#E9E8F8] transition-colors hover:bg-[#E9E8F8]/[0.14] disabled:opacity-40"
          >
            <SkipForward className="h-3.5 w-3.5" weight="fill" />
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onDownloadMedia();
            }}
            aria-label="Download current media"
            title="Download this playing video/audio"
            className="flex h-8 cursor-pointer items-center gap-1.5 rounded-xl bg-[#8DB9F0] px-2.5 text-[11.5px] font-semibold text-[#11182B] transition-colors hover:bg-[#A4C8F5]"
          >
            <DownloadSimple className="h-3.5 w-3.5" />
            <span>Save</span>
          </button>
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onOpenDashboard("downloads");
            }}
            aria-label="Open Downloads Dashboard"
            title="Open Downloads Dashboard"
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl border border-[#E9E8F8]/12 bg-[#E9E8F8]/[0.06] text-[#8DB9F0] transition-colors hover:border-[#8DB9F0]/45 hover:bg-[#8DB9F0]/14 hover:text-[#E9E8F8]"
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
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl border border-[#E9E8F8]/12 bg-[#E9E8F8]/[0.06] text-[#E9E8F8] transition-colors hover:bg-[#E9E8F8]/[0.14]"
          >
            <Package className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="relative z-10">
        <SystemGlanceStrip
          glance={glance}
          boosting={boosting}
          onBoost={onBoost}
        />
      </div>
    </>
  );
}
