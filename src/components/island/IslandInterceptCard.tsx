import {
  DownloadSimple,
  FilmStrip,
  FolderOpen,
  CircleNotch,
  SlidersHorizontal,
  X,
} from "@phosphor-icons/react";

import { formatBytes } from "../../lib/format";
import type {
  DownloadQualityPreset,
  PendingIntercept,
} from "../../lib/tauri";

const ISLAND_VIDEO_PRESETS: { id: DownloadQualityPreset; label: string }[] = [
  { id: "best", label: "Best" },
  { id: "1080p", label: "1080p" },
  { id: "720p", label: "720p" },
  { id: "audio", label: "MP3" },
];

function extractFolderBasename(rawDir: string): string {
  const parts = rawDir.replace(/[/\\]+$/, "").split(/[/\\]/);
  return parts[parts.length - 1] || rawDir;
}

interface IslandInterceptCardProps {
  intercept: PendingIntercept;
  queuedCount: number;
  quality: DownloadQualityPreset;
  confirming: boolean;
  onSelectQuality: (preset: DownloadQualityPreset) => void;
  onDismiss: () => void;
  onOpenOptions: () => void;
  onConfirm: () => void;
}

export function IslandInterceptCard({
  intercept,
  queuedCount,
  quality,
  confirming,
  onSelectQuality,
  onDismiss,
  onOpenOptions,
  onConfirm,
}: IslandInterceptCardProps) {
  return (
    <div
      data-testid="island-intercept-card"
      className="flex h-full w-full flex-col justify-between"
    >
      {/* Top row: Detected download identity + dismiss */}
      <div className="flex items-center justify-between gap-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#8DB9F0]/20 text-[#8DB9F0] ring-1 ring-[#8DB9F0]/40">
            {intercept.engine === "ytdlp" ? (
              <FilmStrip className="h-4 w-4" weight="duotone" />
            ) : (
              <DownloadSimple className="h-4 w-4" weight="duotone" />
            )}
          </div>
          <div className="min-w-0 leading-tight">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-[13px] font-semibold text-[#E9E8F8]">
                {intercept.filename}
              </span>
              {queuedCount > 1 && (
                <span className="shrink-0 rounded-full bg-[#F5B69E]/25 px-1.5 py-0.5 text-[11px] font-semibold text-[#F5B69E] tabular-nums">
                  +{queuedCount - 1}
                </span>
              )}
            </div>
            <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-[#A8AACB] tabular-nums">
              <span className="truncate">{intercept.host}</span>
              <span aria-hidden="true" className="text-[#686B8F]">
                ·
              </span>
              <span className="shrink-0 text-[#E9E8F8]/90">
                {intercept.fileSizeBytes
                  ? formatBytes(intercept.fileSizeBytes)
                  : intercept.engine === "ytdlp"
                    ? "Video stream"
                    : "aria2c ×16"}
              </span>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onDismiss();
          }}
          aria-label="Cancel intercepted download"
          title="Dismiss"
          className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full border border-[#E9E8F8]/12 bg-[#E9E8F8]/[0.06] text-[#A8AACB] transition-colors hover:border-[#E9E8F8]/25 hover:bg-[#E9E8F8]/[0.14] hover:text-[#E9E8F8]"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Middle row: Inline options (video quality presets OR direct file summary) */}
      {intercept.engine === "ytdlp" ? (
        <div
          role="group"
          aria-label="Video quality preset"
          className="grid grid-cols-4 gap-1.5"
        >
          {ISLAND_VIDEO_PRESETS.map((preset) => {
            const selected = quality === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                aria-pressed={selected}
                onClick={(event) => {
                  event.stopPropagation();
                  onSelectQuality(preset.id);
                }}
                className={`h-7 cursor-pointer rounded-lg border text-[11.5px] font-medium transition-colors ${
                  selected
                    ? "border-[#8DB9F0] bg-[#8DB9F0]/22 text-[#E9E8F8]"
                    : "border-[#E9E8F8]/10 bg-[#E9E8F8]/[0.04] text-[#A8AACB] hover:bg-[#E9E8F8]/[0.1] hover:text-[#E9E8F8]"
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-[#E9E8F8]/10 bg-[#E9E8F8]/[0.04] px-2.5 py-1.5 text-[11px] text-[#A8AACB]">
          <span className="flex min-w-0 items-center gap-1.5">
            <FolderOpen className="h-3.5 w-3.5 shrink-0 text-[#F5B69E]" />
            <span className="truncate">
              Save to{" "}
              <strong className="font-medium text-[#E9E8F8]">
                {extractFolderBasename(intercept.saveDir)}
              </strong>
            </span>
          </span>
          <span className="shrink-0 font-mono text-[11px] text-[#8DB9F0]">
            aria2c ×16
          </span>
        </div>
      )}

      {/* Bottom row: IDM-style Cancel / More Options / Start Download */}
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onDismiss();
          }}
          className="h-8 cursor-pointer rounded-xl border border-[#E9E8F8]/12 bg-[#E9E8F8]/[0.06] px-3 text-[11.5px] font-medium text-[#E9E8F8]/85 transition-colors hover:bg-[#E9E8F8]/[0.13] hover:text-[#E9E8F8]"
        >
          Cancel
        </button>

        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onOpenOptions();
          }}
          aria-label="More download options"
          title="Rename file or change save folder in Dashboard"
          className="flex h-8 cursor-pointer items-center gap-1.5 rounded-xl border border-[#E9E8F8]/12 bg-[#E9E8F8]/[0.06] px-2.5 text-[11.5px] font-medium text-[#E9E8F8] transition-colors hover:bg-[#E9E8F8]/[0.13]"
        >
          <SlidersHorizontal className="h-3.5 w-3.5 text-[#F5B69E]" />
          <span>Options</span>
        </button>

        <button
          type="button"
          disabled={confirming}
          onClick={(event) => {
            event.stopPropagation();
            onConfirm();
          }}
          className="flex h-8 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-[#8DB9F0] px-3 text-[12px] font-semibold text-[#11182B] transition-colors hover:bg-[#A4C8F5] disabled:opacity-55"
        >
          {confirming ? (
            <CircleNotch className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <DownloadSimple className="h-3.5 w-3.5" />
          )}
          <span>{confirming ? "Starting..." : "Start Download"}</span>
        </button>
      </div>
    </div>
  );
}
