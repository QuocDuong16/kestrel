import {
  AlertCircle,
  Disc3,
  Download,
  FolderOpen,
  Link2,
  Loader2,
  Music,
  Sparkles,
  Video,
  X,
} from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";

import {
  resolveMediaUrl,
  type AddDownloadInput,
  type BridgeInfo,
  type DownloadPrefill,
  type DownloadQualityPreset,
  type FfmpegStatus,
} from "../lib/tauri";

interface DownloadOptionsModalProps {
  prefill: DownloadPrefill;
  bridge: BridgeInfo | null;
  ffmpeg: FfmpegStatus | null;
  onClose: () => void;
  onPickFolder: () => Promise<void>;
  onConfirm: (input: AddDownloadInput) => Promise<void>;
}

const QUALITY_OPTIONS: {
  id: DownloadQualityPreset;
  label: string;
  captionWithFfmpeg: string;
  captionNoFfmpeg: string;
  icon: typeof Sparkles;
}[] = [
  {
    id: "best",
    label: "Best Quality",
    captionWithFfmpeg: "Up to 4K / 1080p",
    captionNoFfmpeg: "Best single MP4",
    icon: Sparkles,
  },
  {
    id: "1080p",
    label: "1080p MP4",
    captionWithFfmpeg: "Full HD merged",
    captionNoFfmpeg: "Up to 1080p MP4",
    icon: Video,
  },
  {
    id: "720p",
    label: "720p MP4",
    captionWithFfmpeg: "HD fast download",
    captionNoFfmpeg: "HD MP4 stream",
    icon: Video,
  },
  {
    id: "audio",
    label: "Audio Only",
    captionWithFfmpeg: "High-bitrate MP3",
    captionNoFfmpeg: "Original M4A audio",
    icon: Music,
  },
];

export function DownloadOptionsModal({
  prefill,
  bridge,
  ffmpeg,
  onClose,
  onPickFolder,
  onConfirm,
}: DownloadOptionsModalProps) {
  const [url, setUrl] = useState(prefill.url ?? "");
  const [filename, setFilename] = useState("");
  const [qualityPreset, setQualityPreset] =
    useState<DownloadQualityPreset>("best");
  const [resolving, setResolving] = useState(
    Boolean(!prefill.url && prefill.title?.trim()),
  );
  const [resolveNote, setResolveNote] = useState<string | null>(
    prefill.url && prefill.urlSource === "extension"
      ? "Captured exact tab URL & cookies from Chrome Extension."
      : null,
  );
  const [resolveError, setResolveError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  // If Chrome Extension didn't supply the URL, auto-resolve the video link from the playing title.
  useEffect(() => {
    if (prefill.url || !prefill.title?.trim()) {
      return;
    }
    let active = true;

    void resolveMediaUrl(prefill.title, prefill.artist)
      .then((foundUrl) => {
        if (!active) return;
        setUrl((current) => (current.trim() ? current : foundUrl));
        setResolveNote("Resolved video link automatically via yt-dlp.");
      })
      .catch((err) => {
        if (!active) return;
        setResolveError(
          err instanceof Error
            ? err.message
            : "Could not resolve link automatically — paste the URL below or connect the Chrome Extension.",
        );
      })
      .finally(() => {
        if (active) {
          setResolving(false);
        }
      });

    return () => {
      active = false;
    };
  }, [prefill.artist, prefill.title, prefill.url]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const cleanUrl = url.trim();
    if (!cleanUrl) return;
    setSubmitting(true);
    try {
      await onConfirm({
        url: cleanUrl,
        filename: filename.trim() || undefined,
        cookies: prefill.cookies ?? undefined,
        referer: prefill.referer ?? undefined,
        userAgent: prefill.userAgent ?? undefined,
        qualityPreset,
      });
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  const hasFfmpeg = Boolean(ffmpeg?.installed);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="download-options-modal-title"
        onClick={(event) => event.stopPropagation()}
        className="w-full max-w-lg overflow-hidden rounded-lg border border-[#2f2f37] bg-[#1a1a1e] text-zinc-100"
      >
        {/* Header with detected media artwork & title */}
        <div className="flex items-start justify-between gap-3 border-b border-[#27272d] px-4 py-3.5">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-md border border-[#2d2d35] bg-[#121215]">
              {prefill.thumbnailDataUrl ? (
                <img
                  src={prefill.thumbnailDataUrl}
                  alt=""
                  className="h-full w-full object-cover"
                />
              ) : (
                <Disc3 className="h-5 w-5 text-[#60a5fa]" />
              )}
            </div>
            <div className="min-w-0">
              <h3
                id="download-options-modal-title"
                className="truncate text-sm font-semibold text-zinc-100"
              >
                {prefill.title || "Download Media"}
              </h3>
              <p className="mt-0.5 truncate text-xs text-zinc-400">
                {[prefill.artist, prefill.sourceApp]
                  .filter(Boolean)
                  .join(" · ") || "Confirm link and quality options"}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close download options"
            className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-zinc-400 transition-colors hover:bg-[#27272e] hover:text-zinc-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        <form onSubmit={(event) => void handleSubmit(event)}>
          <div className="space-y-4 p-4 text-xs">
            {/* URL input */}
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label
                  htmlFor="prefill-url-input"
                  className="text-[11px] font-medium text-zinc-400"
                >
                  Media URL
                </label>
                {resolving && (
                  <span className="inline-flex items-center gap-1.5 text-[11px] text-[#60a5fa]">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    <span>Finding video link...</span>
                  </span>
                )}
              </div>

              <div className="flex h-9 items-center gap-2 rounded-md border border-[#2d2d34] bg-[#121215] px-2.5 transition-colors focus-within:border-[#3b82f6]">
                <Link2 className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                <input
                  id="prefill-url-input"
                  type="url"
                  value={url}
                  onChange={(event) => setUrl(event.target.value)}
                  placeholder={
                    resolving
                      ? "Resolving link from playing media..."
                      : "https://www.youtube.com/watch?v=..."
                  }
                  required
                  className="min-w-0 flex-1 bg-transparent font-mono text-[11.5px] text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
                />
              </div>

              {resolveNote && !resolving && (
                <p className="mt-1.5 text-[11px] text-emerald-400">
                  {resolveNote}
                </p>
              )}
              {resolveError && !url.trim() && (
                <p className="mt-1.5 flex items-center gap-1.5 text-[11px] text-amber-300">
                  <AlertCircle className="h-3 w-3 shrink-0" />
                  <span>{resolveError}</span>
                </p>
              )}
            </div>

            {/* Quality preset selector */}
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-[11px] font-medium text-zinc-400">
                  Quality &amp; Format
                </span>
                {!hasFfmpeg && (
                  <span className="text-[11px] text-zinc-500">
                    Install FFmpeg in Downloads for 1080p/4K &amp; MP3 merging
                  </span>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2">
                {QUALITY_OPTIONS.map((opt) => {
                  const Icon = opt.icon;
                  const selected = qualityPreset === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setQualityPreset(opt.id)}
                      aria-pressed={selected}
                      className={`flex cursor-pointer items-center gap-2.5 rounded-md border px-3 py-2 text-left transition-colors ${
                        selected
                          ? "border-[#3b82f6] bg-[#2563eb]/15 text-zinc-50"
                          : "border-[#2c2c33] bg-[#141417] text-zinc-300 hover:border-[#3c3c45] hover:bg-[#1c1c21]"
                      }`}
                    >
                      <Icon
                        className={`h-3.5 w-3.5 shrink-0 ${
                          selected ? "text-[#60a5fa]" : "text-zinc-500"
                        }`}
                      />
                      <span className="min-w-0">
                        <span className="block text-xs font-medium leading-tight">
                          {opt.label}
                        </span>
                        <span className="mt-0.5 block text-[11px] text-zinc-500">
                          {hasFfmpeg
                            ? opt.captionWithFfmpeg
                            : opt.captionNoFfmpeg}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Optional filename + save folder */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="prefill-filename-input"
                  className="mb-1.5 block text-[11px] font-medium text-zinc-400"
                >
                  Filename (optional)
                </label>
                <input
                  id="prefill-filename-input"
                  type="text"
                  value={filename}
                  onChange={(event) => setFilename(event.target.value)}
                  placeholder="Auto from video title"
                  className="h-9 w-full rounded-md border border-[#2d2d34] bg-[#121215] px-2.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-[#3b82f6] focus:outline-none"
                />
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-[11px] font-medium text-zinc-400">
                    Save folder
                  </span>
                  <button
                    type="button"
                    onClick={() => void onPickFolder()}
                    className="cursor-pointer text-[11px] font-medium text-[#60a5fa] hover:underline"
                  >
                    Change
                  </button>
                </div>
                <div
                  title={bridge?.defaultDownloadDir ?? "~/Downloads"}
                  className="flex h-9 items-center gap-1.5 rounded-md border border-[#2d2d34] bg-[#121215] px-2.5 font-mono text-[11px] text-zinc-400"
                >
                  <FolderOpen className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                  <span className="truncate">
                    {bridge?.defaultDownloadDir ?? "~/Downloads"}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Footer */}
          <div className="flex items-center justify-end gap-2 border-t border-[#27272d] bg-[#16161a] px-4 py-3">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-8 cursor-pointer items-center rounded-md border border-[#2e2e35] bg-[#222227] px-3 text-xs font-medium text-zinc-300 transition-colors hover:border-[#3d3d46] hover:bg-[#2a2a31] hover:text-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || !url.trim()}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md bg-[#2563eb] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#3b82f6] disabled:cursor-not-allowed disabled:opacity-45"
            >
              {submitting ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Download className="h-3.5 w-3.5" />
              )}
              <span>{submitting ? "Starting..." : "Start Download"}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
