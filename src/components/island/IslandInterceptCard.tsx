import {
  DownloadSimple,
  FilmStrip,
  FolderOpen,
  CircleNotch,
  SlidersHorizontal,
  X,
} from "@phosphor-icons/react";

import { formatBytes } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import type {
  DownloadQualityPreset,
  PendingIntercept,
} from "../../lib/tauri";

const ISLAND_VIDEO_PRESETS: {
  id: DownloadQualityPreset;
  label: string;
  labelVi: string;
}[] = [
  { id: "best", label: "Best", labelVi: "Cao nhất" },
  { id: "1080p", label: "1080p", labelVi: "1080p" },
  { id: "720p", label: "720p", labelVi: "720p" },
  { id: "audio", label: "MP3", labelVi: "MP3" },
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
  const { tx } = useI18n();
  return (
    <div
      data-testid="island-intercept-card"
      className="flex h-full w-full flex-col justify-between"
    >
      {/* Top row: Detected download identity + dismiss */}
      <div className="flex items-center justify-between gap-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-island-sky-soft text-island-sky ring-1 ring-island-sky/35">
            {intercept.engine === "ytdlp" ? (
              <FilmStrip className="h-4 w-4" weight="duotone" />
            ) : (
              <DownloadSimple className="h-4 w-4" weight="duotone" />
            )}
          </div>
          <div className="min-w-0 leading-tight">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-[13px] font-semibold text-island-ink">
                {intercept.filename}
              </span>
              {queuedCount > 1 && (
                <span className="shrink-0 rounded-full bg-island-sunset-soft px-1.5 py-0.5 text-[11px] font-semibold text-island-sunset tabular-nums">
                  +{queuedCount - 1}
                </span>
              )}
            </div>
            <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-island-ink-muted tabular-nums">
              <span className="truncate">{intercept.host}</span>
              <span aria-hidden="true" className="text-island-ink-faint">
                ·
              </span>
              <span className="shrink-0 text-island-ink-secondary">
                {intercept.fileSizeBytes
                  ? formatBytes(intercept.fileSizeBytes)
                  : intercept.engine === "ytdlp"
                    ? tx("Video stream", "Luồng video")
                    : "Native ×16"}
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
          className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-full border border-island-chip-border bg-island-chip text-island-ink-muted transition-colors hover:border-island-border hover:bg-island-chip-hover hover:text-island-ink"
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
                    ? "border-island-sky bg-island-sky-soft text-island-ink"
                    : "border-island-chip-border bg-island-chip text-island-ink-muted hover:bg-island-chip-hover hover:text-island-ink"
                }`}
              >
                {tx(preset.label, preset.labelVi)}
              </button>
            );
          })}
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-island-chip-border bg-island-chip px-2.5 py-1.5 text-[11px] text-island-ink-muted">
          <span className="flex min-w-0 items-center gap-1.5">
            <FolderOpen className="h-3.5 w-3.5 shrink-0 text-island-sunset" />
            <span className="truncate">
              {tx("Save to", "Lưu vào")}{" "}
              <strong className="font-medium text-island-ink">
                {extractFolderBasename(intercept.saveDir)}
              </strong>
            </span>
          </span>
          <span className="shrink-0 font-mono text-[11px] text-island-sky">
            Native ×16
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
          className="h-8 cursor-pointer rounded-xl border border-island-chip-border bg-island-chip px-3 text-[11.5px] font-medium text-island-ink-secondary transition-colors hover:bg-island-chip-hover hover:text-island-ink"
        >
          {tx("Cancel", "Hủy")}
        </button>

        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onOpenOptions();
          }}
          aria-label="More download options"
          title={tx(
            "Rename file or change save folder in Dashboard",
            "Đổi tên tệp hoặc chọn thư mục lưu trong Bảng điều khiển",
          )}
          className="flex h-8 cursor-pointer items-center gap-1.5 rounded-xl border border-island-chip-border bg-island-chip px-2.5 text-[11.5px] font-medium text-island-ink transition-colors hover:bg-island-chip-hover"
        >
          <SlidersHorizontal className="h-3.5 w-3.5 text-island-sunset" />
          <span>{tx("Options", "Tùy chọn")}</span>
        </button>

        <button
          type="button"
          disabled={confirming}
          onClick={(event) => {
            event.stopPropagation();
            onConfirm();
          }}
          className="flex h-8 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-island-cta px-3 text-[12px] font-semibold text-island-cta-ink transition-colors hover:bg-island-cta-hover disabled:opacity-55"
        >
          {confirming ? (
            <CircleNotch className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <DownloadSimple className="h-3.5 w-3.5" />
          )}
          <span>
            {confirming
              ? tx("Starting...", "Đang bắt đầu...")
              : tx("Start Download", "Bắt đầu tải")}
          </span>
        </button>
      </div>
    </div>
  );
}
