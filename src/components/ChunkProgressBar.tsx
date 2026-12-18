import type { DownloadStatus } from "../lib/tauri";

interface ChunkProgressBarProps {
  progress: number;
  status: DownloadStatus;
  phase?: string | null;
  chunkMap?: number[];
  size?: "compact" | "row" | "inspector";
  tone?: "dashboard" | "island";
}

/**
 * IDM-style segmented chunk progress bar driven by Kestrel Native segment maps (`0..=100`% per bucket).
 * Falls back gracefully to a smooth single bar for single-stream files or `yt-dlp` streams,
 * and shows an animated muxing shimmer when `yt-dlp` enters the FFmpeg merge phase.
 */
export function ChunkProgressBar({
  progress,
  status,
  phase,
  chunkMap,
  size = "row",
  tone = "dashboard",
}: ChunkProgressBarProps) {
  const isComplete = status === "complete";
  const isPaused = status === "paused";
  const isError = status === "error";
  const isMerging = phase === "merging" && !isComplete && !isError;

  const heightClass =
    size === "inspector"
      ? "h-3"
      : size === "compact"
        ? "h-1.5"
        : "h-[5px]";

  const trackBg = tone === "island" ? "bg-island-track" : "bg-track";

  if (isMerging) {
    return (
      <div
        data-testid="chunk-progress-merging"
        className={`relative w-full overflow-hidden rounded-full ${heightClass} ${trackBg}`}
      >
        <div
          className={`h-full w-full animate-pulse rounded-full bg-gradient-to-r motion-reduce:animate-none ${
            tone === "island"
              ? "from-island-sky via-island-sunset to-island-sky"
              : "from-sky-accent via-sunset-accent to-sky-accent"
          }`}
          style={{ opacity: 0.92 }}
        />
      </div>
    );
  }

  const segments = chunkMap && chunkMap.length > 1 ? chunkMap : null;

  if (segments) {
    const gapClass = size === "inspector" ? "gap-[2px]" : "gap-[1.5px]";
    const segRadius = size === "inspector" ? "rounded-[3px]" : "rounded-[1.5px]";
    const fillColor = isComplete
      ? tone === "island"
        ? "bg-island-ready"
        : "bg-status-ready-dot"
      : isError
        ? tone === "island"
          ? "bg-island-error"
          : "bg-status-error"
        : isPaused
          ? tone === "island"
            ? "bg-island-sunset"
            : "bg-sunset-accent"
          : tone === "island"
            ? "bg-island-sky"
            : "bg-sky-accent";

    return (
      <div
        data-testid="chunk-progress-segmented"
        className={`flex w-full items-stretch ${heightClass} ${gapClass}`}
        aria-label={`Segmented download progress ${Math.round(progress)}%`}
      >
        {segments.map((pct, idx) => {
          const clamped = isComplete ? 100 : Math.max(0, Math.min(100, pct));
          const isPartial =
            !isComplete && !isPaused && !isError && clamped > 0 && clamped < 100;
          return (
            <div
              key={idx}
              className={`relative flex-1 overflow-hidden ${segRadius} ${trackBg}`}
            >
              {clamped > 0 && (
                <div
                  className={`h-full transition-[width] duration-200 ${fillColor} ${
                    isPartial ? "animate-pulse" : ""
                  }`}
                  style={{ width: `${clamped}%` }}
                />
              )}
            </div>
          );
        })}
      </div>
    );
  }

  const solidFill = isComplete
    ? tone === "island"
      ? "bg-island-ready"
      : "bg-status-ready-dot"
    : isError
      ? tone === "island"
        ? "bg-island-error"
        : "bg-status-error"
      : isPaused
        ? tone === "island"
          ? "bg-island-sunset"
          : "bg-sunset-accent"
        : tone === "island"
          ? "bg-island-sky"
          : "bg-sky-accent";

  return (
    <div
      data-testid="chunk-progress-solid"
      className={`w-full overflow-hidden rounded-full ${heightClass} ${trackBg}`}
    >
      <div
        className={`h-full rounded-full transition-[width] duration-200 ${solidFill}`}
        style={{
          width: `${Math.max(size === "compact" ? 2 : 0, Math.min(100, progress))}%`,
        }}
      />
    </div>
  );
}
