import {
  WarningCircle,
  VinylRecord,
  DownloadSimple,
  FolderOpen,
  Stack,
  Link,
  CircleNotch,
  MusicNotes,
  Sparkle,
  VideoCamera,
  X,
  Lightning,
} from "@phosphor-icons/react";
import { useEffect, useState, type FormEvent } from "react";

import { formatBytes } from "../lib/format";
import { useI18n } from "../lib/i18n";
import {
  resolveMediaUrl,
  type AddDownloadInput,
  type BridgeInfo,
  type DownloadPrefill,
  type DownloadQualityPreset,
  type FfmpegStatus,
} from "../lib/tauri";
import { FileTypeBadge } from "./FileTypeBadge";

interface DownloadOptionsModalProps {
  prefill: DownloadPrefill;
  bridge: BridgeInfo | null;
  ffmpeg: FfmpegStatus | null;
  maxConnections?: number;
  autoCategorize?: boolean;
  onClose: () => void;
  onPickFolder: () => Promise<void>;
  onConfirm: (input: AddDownloadInput) => Promise<void>;
}

function previewCategorySubfolder(
  nameOrUrl: string,
  isDirectFile: boolean,
  qualityPreset: DownloadQualityPreset,
): string {
  if (!isDirectFile) {
    return qualityPreset === "audio" ? "Music" : "Video";
  }
  const clean = nameOrUrl.split(/[?#]/)[0] ?? "";
  const dot = clean.lastIndexOf(".");
  if (dot <= 0 || dot === clean.length - 1) return "Other";
  const ext = clean.slice(dot + 1).toLowerCase();
  if (
    ["zip", "rar", "7z", "tar", "gz", "tgz", "bz2", "xz", "zst", "lz4", "cab", "iso", "img"].includes(
      ext,
    )
  ) {
    return "Compressed";
  }
  if (
    [
      "exe",
      "msi",
      "msix",
      "msixbundle",
      "appx",
      "appxbundle",
      "dmg",
      "pkg",
      "deb",
      "rpm",
      "appimage",
      "apk",
      "xapk",
      "apkm",
      "vsix",
      "bat",
      "cmd",
      "ps1",
      "sh",
    ].includes(ext)
  ) {
    return "Programs";
  }
  if (
    [
      "pdf",
      "doc",
      "docx",
      "xls",
      "xlsx",
      "ppt",
      "pptx",
      "txt",
      "md",
      "csv",
      "epub",
      "rtf",
      "odt",
      "ods",
      "odp",
      "pages",
      "numbers",
    ].includes(ext)
  ) {
    return "Documents";
  }
  if (
    ["mp3", "flac", "wav", "m4a", "aac", "ogg", "opus", "wma", "alac", "aiff"].includes(
      ext,
    )
  ) {
    return "Music";
  }
  if (
    ["mp4", "mkv", "webm", "mov", "avi", "m4v", "flv", "wmv", "mpg", "mpeg", "3gp", "m3u8", "mpd"].includes(
      ext,
    )
  ) {
    return "Video";
  }
  if (
    ["png", "jpg", "jpeg", "webp", "gif", "svg", "avif", "bmp", "ico", "tif", "tiff"].includes(
      ext,
    )
  ) {
    return "Images";
  }
  return "Other";
}

const QUALITY_OPTIONS: {
  id: DownloadQualityPreset;
  label: string;
  labelVi: string;
  captionWithFfmpeg: string;
  captionWithFfmpegVi: string;
  captionNoFfmpeg: string;
  captionNoFfmpegVi: string;
  icon: typeof Sparkle;
}[] = [
  {
    id: "best",
    label: "Best Quality",
    labelVi: "Chất lượng cao nhất",
    captionWithFfmpeg: "Up to 4K / 1080p",
    captionWithFfmpegVi: "Tối đa 4K / 1080p",
    captionNoFfmpeg: "Best single MP4",
    captionNoFfmpegVi: "Bản MP4 tốt nhất",
    icon: Sparkle,
  },
  {
    id: "1080p",
    label: "1080p MP4",
    labelVi: "1080p MP4",
    captionWithFfmpeg: "Full HD merged",
    captionWithFfmpegVi: "Full HD đã ghép âm thanh",
    captionNoFfmpeg: "Up to 1080p MP4",
    captionNoFfmpegVi: "Tối đa 1080p MP4",
    icon: VideoCamera,
  },
  {
    id: "720p",
    label: "720p MP4",
    labelVi: "720p MP4",
    captionWithFfmpeg: "HD fast download",
    captionWithFfmpegVi: "Tải nhanh chuẩn HD",
    captionNoFfmpeg: "HD MP4 stream",
    captionNoFfmpegVi: "Luồng HD MP4",
    icon: VideoCamera,
  },
  {
    id: "audio",
    label: "Audio Only",
    labelVi: "Chỉ tải âm thanh",
    captionWithFfmpeg: "High-bitrate MP3",
    captionWithFfmpegVi: "MP3 chất lượng cao",
    captionNoFfmpeg: "Original M4A audio",
    captionNoFfmpegVi: "Âm thanh M4A gốc",
    icon: MusicNotes,
  },
];

export function DownloadOptionsModal({
  prefill,
  bridge,
  ffmpeg,
  maxConnections = 16,
  autoCategorize = true,
  onClose,
  onPickFolder,
  onConfirm,
}: DownloadOptionsModalProps) {
  const { tx } = useI18n();
  const isDirectFile = prefill.engine === "aria2";
  const [url, setUrl] = useState(prefill.url ?? "");
  const [filename, setFilename] = useState(
    isDirectFile ? (prefill.title ?? "") : "",
  );
  const [qualityPreset, setQualityPreset] =
    useState<DownloadQualityPreset>("best");
  const [resolving, setResolving] = useState(
    Boolean(!isDirectFile && !prefill.url && prefill.title?.trim()),
  );
  const [resolveNote, setResolveNote] = useState<string | null>(
    prefill.url && prefill.urlSource === "extension"
      ? isDirectFile
        ? tx(
            "Captured exact download URL & session cookies from Chrome Extension.",
            "Đã bắt đúng đường dẫn tải & cookie phiên từ tiện ích Chrome.",
          )
        : tx(
            "Captured exact tab URL & cookies from Chrome Extension.",
            "Đã bắt đúng đường dẫn tab & cookie từ tiện ích Chrome.",
          )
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
    if (isDirectFile || prefill.url || !prefill.title?.trim()) {
      return;
    }
    let active = true;

    void resolveMediaUrl(prefill.title, prefill.artist)
      .then((foundUrl) => {
        if (!active) return;
        setUrl((current) => (current.trim() ? current : foundUrl));
        setResolveNote(
          tx(
            "Resolved video link automatically via yt-dlp.",
            "Đã tự động dò thấy link video qua yt-dlp.",
          ),
        );
      })
      .catch((err) => {
        if (!active) return;
        setResolveError(
          err instanceof Error
            ? err.message
            : tx(
                "Could not resolve link automatically — paste the URL below or connect the Chrome Extension.",
                "Không tự dò được đường dẫn — hãy dán URL bên dưới hoặc kết nối tiện ích Chrome.",
              ),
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
  }, [isDirectFile, prefill.artist, prefill.title, prefill.url, tx]);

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
        forceEngine: isDirectFile ? "aria2" : undefined,
        qualityPreset: isDirectFile ? undefined : qualityPreset,
      });
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  const hasFfmpeg = Boolean(ffmpeg?.installed);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: "var(--backdrop-scrim)" }}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="download-options-modal-title"
        onClick={(event) => event.stopPropagation()}
        className="w-full max-w-lg overflow-hidden rounded-xl border border-border-subtle bg-panel text-ink"
      >
        {/* Header with detected media artwork & title */}
        <div className="flex items-start justify-between gap-3 border-b border-border-subtle px-4 py-3.5">
          <div className="flex min-w-0 items-center gap-3">
            {isDirectFile ? (
              <FileTypeBadge
                filename={filename.trim() || prefill.title || "download"}
                engine="aria2"
              />
            ) : (
              <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border-subtle bg-recessed">
                {prefill.thumbnailDataUrl ? (
                  <img
                    src={prefill.thumbnailDataUrl}
                    alt=""
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <VinylRecord className="h-5 w-5 text-sky-text" />
                )}
              </div>
            )}
            <div className="min-w-0">
              <h3
                id="download-options-modal-title"
                className="truncate text-sm font-semibold text-ink"
              >
                {prefill.title ||
                  (isDirectFile
                    ? tx("Download File", "Tải tệp tin")
                    : tx("Download Media", "Tải video / nhạc"))}
              </h3>
              <p className="mt-0.5 truncate text-xs text-ink-secondary">
                {[
                  prefill.artist,
                  prefill.sourceApp,
                  prefill.fileSizeBytes && prefill.fileSizeBytes > 0
                    ? formatBytes(prefill.fileSizeBytes)
                    : null,
                ]
                  .filter(Boolean)
                  .join(" · ") ||
                  (isDirectFile
                    ? tx("Confirm file name and save location", "Xác nhận tên tệp và thư mục lưu")
                    : tx("Confirm link and quality options", "Xác nhận đường dẫn và chất lượng tải"))}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close download options"
            className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg text-ink-secondary transition-colors hover:bg-subtle-hover hover:text-ink"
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
                  className="text-[11px] font-medium text-ink-secondary"
                >
                  {isDirectFile
                    ? tx("Download URL", "Đường dẫn tải")
                    : tx("Media URL", "Đường dẫn video/nhạc")}
                </label>
                {resolving && (
                  <span className="inline-flex items-center gap-1.5 text-[11px] text-sky-text">
                    <CircleNotch className="h-3 w-3 animate-spin" />
                    <span>{tx("Finding video link...", "Đang dò tìm link video...")}</span>
                  </span>
                )}
              </div>

              <div className="flex h-9 items-center gap-2 rounded-lg border border-border-subtle bg-recessed px-2.5 transition-colors focus-within:border-sky-accent">
                <Link className="h-3.5 w-3.5 shrink-0 text-ink-muted" />
                <input
                  id="prefill-url-input"
                  type="url"
                  value={url}
                  onChange={(event) => setUrl(event.target.value)}
                  placeholder={
                    resolving
                      ? tx(
                          "Resolving link from playing media...",
                          "Đang dò đường dẫn từ nội dung đang phát...",
                        )
                      : isDirectFile
                        ? "https://example.com/archive.zip"
                        : "https://www.youtube.com/watch?v=..."
                  }
                  required
                  className="min-w-0 flex-1 bg-transparent font-mono text-[11.5px] text-ink placeholder:text-ink-muted focus:outline-none"
                />
              </div>

              {resolveNote && !resolving && (
                <p className="mt-1.5 text-[11px] text-status-ready">
                  {resolveNote}
                </p>
              )}
              {resolveError && !url.trim() && (
                <p className="mt-1.5 flex items-center gap-1.5 text-[11px] text-sunset-text">
                  <WarningCircle className="h-3 w-3 shrink-0" />
                  <span>{resolveError}</span>
                </p>
              )}
            </div>

            {/* Engine summary for direct files vs Quality preset selector for video/audio */}
            {isDirectFile ? (
              <div
                data-testid="direct-file-engine-summary"
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-recessed px-3 py-2.5"
              >
                <div className="flex items-center gap-2 text-ink">
                  <Lightning className="h-3.5 w-3.5 shrink-0 text-sky-text" />
                  <span className="font-medium tabular-nums">
                    {tx(
                      `Kestrel Native · Up to ${maxConnections} parallel streams`,
                      `Kestrel Native · Tối đa ${maxConnections} luồng song song`,
                    )}
                  </span>
                </div>
                <span className="inline-flex items-center gap-1.5 text-[11px] text-ink-muted">
                  <Stack className="h-3 w-3 shrink-0 text-sunset-text" />
                  <span>
                    {tx(
                      "Direct-offset write · Auto-resume",
                      "Ghi thẳng offset · Tự tải tiếp",
                    )}
                  </span>
                </span>
              </div>
            ) : (
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                    <span className="text-[11px] font-medium text-ink-secondary">
                      {tx("Quality & Format", "Chất lượng & Định dạng")}
                    </span>
                  {!hasFfmpeg && (
                    <span className="text-[11px] text-ink-muted">
                      {tx(
                        "Install FFmpeg in Downloads for 1080p/4K & MP3 merging",
                        "Cài FFmpeg ở mục Tải xuống để ghép 1080p/4K & MP3",
                      )}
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
                        className={`flex cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 text-left transition-colors ${
                          selected
                            ? "border-sky-accent bg-sky-soft text-ink"
                            : "border-border-subtle bg-recessed text-ink-secondary hover:border-border-strong hover:bg-subtle-hover hover:text-ink"
                        }`}
                      >
                        <Icon
                          className={`h-3.5 w-3.5 shrink-0 ${
                            selected ? "text-sky-text" : "text-ink-muted"
                          }`}
                        />
                        <span className="min-w-0">
                          <span className="block text-xs font-medium leading-tight text-ink">
                            {tx(opt.label, opt.labelVi)}
                          </span>
                          <span className="mt-0.5 block text-[11px] text-ink-muted">
                            {hasFfmpeg
                              ? tx(opt.captionWithFfmpeg, opt.captionWithFfmpegVi)
                              : tx(opt.captionNoFfmpeg, opt.captionNoFfmpegVi)}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Optional filename + save folder */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="prefill-filename-input"
                  className="mb-1.5 block text-[11px] font-medium text-ink-secondary"
                >
                  {isDirectFile
                    ? tx("Save as filename", "Lưu với tên tệp")
                    : tx("Filename (optional)", "Tên tệp (tùy chọn)")}
                </label>
                <input
                  id="prefill-filename-input"
                  type="text"
                  value={filename}
                  onChange={(event) => setFilename(event.target.value)}
                  placeholder={
                    isDirectFile
                      ? tx("Auto from server", "Tự lấy từ máy chủ")
                      : tx("Auto from video title", "Tự lấy từ tiêu đề video")
                  }
                  className="h-9 w-full rounded-lg border border-border-subtle bg-recessed px-2.5 text-xs text-ink placeholder:text-ink-muted focus:border-sky-accent focus:outline-none"
                />
              </div>

              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <span className="text-[11px] font-medium text-ink-secondary">
                    {tx("Save folder", "Thư mục lưu")}
                  </span>
                  <button
                    type="button"
                    onClick={() => void onPickFolder()}
                    className="cursor-pointer text-[11px] font-medium text-sky-text hover:underline"
                  >
                    {tx("Change", "Thay đổi")}
                  </button>
                </div>
                {(() => {
                  const baseDir = bridge?.defaultDownloadDir ?? "~/Downloads";
                  const sub = autoCategorize
                    ? previewCategorySubfolder(
                        filename.trim() || prefill.title || url,
                        isDirectFile,
                        qualityPreset,
                      )
                    : null;
                  const sep = baseDir.includes("\\") ? "\\" : "/";
                  const displayDir = sub
                    ? `${baseDir.replace(/[\\/]+$/, "")}${sep}${sub}`
                    : baseDir;
                  return (
                    <div
                      title={displayDir}
                      className="flex h-9 items-center gap-1.5 rounded-lg border border-border-subtle bg-recessed px-2.5 font-mono text-[11px] text-ink-secondary"
                    >
                      <FolderOpen className="h-3.5 w-3.5 shrink-0 text-ink-muted" />
                      <span className="truncate">{displayDir}</span>
                    </div>
                  );
                })()}
              </div>
            </div>
          </div>

          {/* Footer */}
          <div className="flex items-center justify-end gap-2 border-t border-border-subtle bg-panel-alt px-4 py-3">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-8 cursor-pointer items-center rounded-lg border border-border-subtle bg-subtle px-3 text-xs font-medium text-ink transition-colors hover:border-border-strong hover:bg-subtle-hover"
            >
              {tx("Cancel", "Hủy")}
            </button>
            <button
              type="submit"
              disabled={submitting || !url.trim()}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-cta px-4 text-xs font-semibold text-cta-ink transition-colors hover:bg-cta-hover disabled:cursor-not-allowed disabled:opacity-45"
            >
              {submitting ? (
                <CircleNotch className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <DownloadSimple className="h-3.5 w-3.5" />
              )}
              <span>
                {submitting
                  ? tx("Starting...", "Đang bắt đầu...")
                  : tx("Start Download", "Bắt đầu tải")}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
