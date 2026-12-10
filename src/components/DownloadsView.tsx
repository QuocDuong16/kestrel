import {
  AlertCircle,
  Check,
  Copy,
  Download,
  Film,
  FolderOpen,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { useMemo, useState, type FormEvent } from "react";

import { extractHost, formatBytes, formatEta, formatSpeed } from "../lib/format";
import type {
  BridgeInfo,
  DownloadItem,
  DownloadsSnapshot,
  FfmpegStatus,
} from "../lib/tauri";
import { DownloadErrorModal } from "./DownloadErrorModal";

type DownloadFilter = "all" | "active" | "completed";

interface DownloadsViewProps {
  bridge: BridgeInfo | null;
  ffmpeg: FfmpegStatus | null;
  downloads: DownloadsSnapshot;
  actionError: string | null;
  copiedMode: "token" | "pairing" | null;
  regeneratingToken: boolean;
  onAddDownload: (url: string, filename?: string) => Promise<void>;
  onCopyToken: (mode: "token" | "pairing") => Promise<void>;
  onRegenerateToken: () => Promise<void>;
  onDownloadExtension: () => Promise<void>;
  onInstallFfmpeg: () => Promise<void>;
  onPickDownloadFolder: () => Promise<void>;
  onOpenDownloadFolder: (id?: string) => Promise<void>;
  onClearCompleted: () => Promise<void>;
  onItemAction: (
    action: "pause" | "resume" | "cancel" | "folder",
    item: DownloadItem,
  ) => Promise<void>;
}

const SUBTLE_BTN_CLASS =
  "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-[#2e2e35] bg-[#222227] px-2.5 text-xs font-medium text-zinc-200 transition-colors hover:border-[#3d3d46] hover:bg-[#2a2a31] hover:text-white focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#3b82f6] disabled:cursor-not-allowed disabled:opacity-50";

const COMPACT_BTN_CLASS =
  "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border border-[#2d2d34] bg-[#202026] px-2.5 text-[11.5px] font-medium text-zinc-300 transition-colors hover:border-[#3c3c45] hover:bg-[#292931] hover:text-white focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#3b82f6] disabled:cursor-not-allowed disabled:opacity-50";

export function DownloadsView({
  bridge,
  ffmpeg,
  downloads,
  actionError,
  copiedMode,
  regeneratingToken,
  onAddDownload,
  onCopyToken,
  onRegenerateToken,
  onDownloadExtension,
  onInstallFfmpeg,
  onPickDownloadFolder,
  onOpenDownloadFolder,
  onClearCompleted,
  onItemAction,
}: DownloadsViewProps) {
  const [filter, setFilter] = useState<DownloadFilter>("all");
  const [urlDraft, setUrlDraft] = useState("");
  const [filenameDraft, setFilenameDraft] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [inspectedErrorItem, setInspectedErrorItem] =
    useState<DownloadItem | null>(null);

  const filteredItems = useMemo(() => {
    if (filter === "active") {
      return downloads.items.filter(
        (item) =>
          item.status === "active" ||
          item.status === "queued" ||
          item.status === "paused",
      );
    }
    if (filter === "completed") {
      return downloads.items.filter((item) => item.status === "complete");
    }
    return downloads.items;
  }, [downloads.items, filter]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedUrl = urlDraft.trim();
    if (!trimmedUrl) {
      return;
    }
    setSubmitting(true);
    try {
      await onAddDownload(trimmedUrl, filenameDraft.trim() || undefined);
      setUrlDraft("");
      setFilenameDraft("");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <section
      aria-labelledby="downloads-heading"
      className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-5"
    >
      {/* Top workbench action strip — underline URL input + secondary controls + cobalt primary CTA */}
      <form
        onSubmit={(event) => void handleSubmit(event)}
        className="flex flex-wrap items-end justify-between gap-4 border-b border-[#25252a] pb-4"
      >
        <div className="min-w-[260px] flex-1">
          <h2
            id="downloads-heading"
            className="mb-1 text-[11px] font-medium tracking-wide text-zinc-500 uppercase"
          >
            Downloads
          </h2>
          <div className="flex flex-wrap items-center gap-3">
            <input
              type="url"
              value={urlDraft}
              onChange={(event) => setUrlDraft(event.target.value)}
              placeholder="Paste direct file URL or YouTube / TikTok link..."
              aria-label="Download URL"
              required
              className="min-w-[240px] flex-1 border-b border-[#34343c] bg-transparent pb-1.5 text-[14px] text-zinc-100 placeholder:text-zinc-500 transition-colors focus:border-[#3b82f6] focus:outline-none"
            />
            <input
              type="text"
              value={filenameDraft}
              onChange={(event) => setFilenameDraft(event.target.value)}
              placeholder="Filename (optional)"
              aria-label="Optional filename"
              className="w-44 border-b border-[#2b2b32] bg-transparent pb-1.5 text-[13px] text-zinc-200 placeholder:text-zinc-500 transition-colors focus:border-[#3b82f6] focus:outline-none"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {ffmpeg?.installed ? (
            <span
              title={ffmpeg.path ?? "FFmpeg ready"}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[#2b2b32] bg-[#1a1a1e] px-2.5 text-xs text-zinc-300"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              <span>FFmpeg ready (1080p/4K)</span>
            </span>
          ) : (
            <button
              type="button"
              onClick={() => void onInstallFfmpeg()}
              disabled={
                ffmpeg?.state === "downloading" ||
                ffmpeg?.state === "extracting"
              }
              title="Download FFmpeg into %LocalAppData%\kestrel\bin for 1080p/4K yt-dlp merging"
              className={SUBTLE_BTN_CLASS}
            >
              {ffmpeg?.state === "downloading" ||
              ffmpeg?.state === "extracting" ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span className="tabular-nums">
                    {ffmpeg.state === "extracting"
                      ? "Extracting FFmpeg..."
                      : ffmpeg.progress !== null
                        ? `Downloading FFmpeg (${Math.round(ffmpeg.progress)}%)`
                        : "Downloading FFmpeg..."}
                  </span>
                </>
              ) : (
                <>
                  <Film className="h-3.5 w-3.5 text-zinc-400" />
                  <span>Download FFmpeg (for 1080p/4K)</span>
                </>
              )}
            </button>
          )}

          <button
            type="button"
            onClick={() => void onPickDownloadFolder()}
            title={
              bridge?.defaultDownloadDir
                ? `Save folder: ${bridge.defaultDownloadDir}`
                : "Change default download folder"
            }
            className={SUBTLE_BTN_CLASS}
          >
            <FolderOpen className="h-3.5 w-3.5 text-zinc-400" />
            <span>Change Folder</span>
          </button>

          <button
            type="button"
            onClick={() => void onOpenDownloadFolder()}
            className={SUBTLE_BTN_CLASS}
          >
            <span>Open Folder</span>
          </button>

          <button
            type="submit"
            disabled={submitting || !urlDraft.trim()}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md bg-[#2563eb] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#3b82f6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3b82f6] disabled:cursor-not-allowed disabled:opacity-45"
          >
            <span>{submitting ? "Adding..." : "Download"}</span>
          </button>
        </div>
      </form>

      {(actionError || downloads.aria2Error) && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-md border border-rose-500/30 bg-rose-500/[0.08] px-3 py-2 text-xs text-rose-200"
        >
          <AlertCircle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
          <span>{actionError ?? downloads.aria2Error}</span>
        </div>
      )}

      {/* Main structured workbench container */}
      <div className="flex flex-1 flex-col overflow-hidden rounded-lg border border-[#2a2a2f] bg-[#1a1a1e]">
        {/* Cobalt underline tab header */}
        <div className="flex items-center justify-between border-b border-[#27272d] px-4">
          <div className="flex items-center gap-5 text-xs">
            {(["all", "active", "completed"] as const).map((tabKey) => (
              <button
                key={tabKey}
                type="button"
                onClick={() => setFilter(tabKey)}
                className={`-mb-px cursor-pointer border-b-2 py-2.5 font-medium capitalize transition-colors ${
                  filter === tabKey
                    ? "border-[#3b82f6] text-zinc-50"
                    : "border-transparent text-zinc-400 hover:text-zinc-200"
                }`}
              >
                {tabKey}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-3 text-xs">
            {downloads.items.some(
              (item) => item.status === "complete" || item.status === "error",
            ) && (
              <button
                type="button"
                onClick={() => void onClearCompleted()}
                className="cursor-pointer text-zinc-400 transition-colors hover:text-zinc-100"
              >
                Clear Completed
              </button>
            )}
            <span className="text-zinc-500 tabular-nums">
              {filteredItems.length}{" "}
              {filteredItems.length === 1 ? "transfer" : "transfers"}
            </span>
          </div>
        </div>

        {/* Transfer rows */}
        {filteredItems.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center px-6 py-16 text-center">
            <p className="text-[13.5px] font-medium text-zinc-300">
              No transfers in queue
            </p>
            <p className="mt-1 max-w-md text-xs text-zinc-500">
              Paste a URL in the command bar above, drop a link onto the Dynamic
              Island, or connect the Chrome Extension below.
            </p>
          </div>
        ) : (
          <ul
            className="divide-y divide-[#25252b] bg-[#151518]"
            aria-label="Download queue"
          >
            {filteredItems.map((item) => {
              const isPaused = item.status === "paused";
              const isActive =
                item.status === "active" || item.status === "queued";
              const isComplete = item.status === "complete";
              const isError = item.status === "error";

              return (
                <li
                  key={item.id}
                  className="px-4 py-3 transition-colors hover:bg-[#1c1c21]"
                >
                  <div className="flex items-center justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2.5">
                        <span className="truncate text-[13px] font-medium text-zinc-100">
                          {item.filename}
                        </span>
                        <span className="shrink-0 rounded border border-[#2d2d34] bg-[#1f1f24] px-1.5 py-0.5 font-mono text-[11px] text-zinc-400">
                          {item.engine === "aria2"
                            ? `aria2c ×${item.connections || 16}`
                            : "yt-dlp"}
                        </span>
                        {isError ? (
                          <button
                            type="button"
                            onClick={() => setInspectedErrorItem(item)}
                            className="shrink-0 cursor-pointer text-[11px] font-medium text-rose-400 underline-offset-2 transition-colors hover:text-rose-300 hover:underline"
                          >
                            Error
                          </button>
                        ) : (
                          <span
                            className={`shrink-0 text-[11px] font-medium capitalize ${
                              isComplete
                                ? "text-emerald-400"
                                : isPaused
                                  ? "text-amber-300"
                                  : "text-[#60a5fa]"
                            }`}
                          >
                            {item.status}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      {(isActive || isPaused) && item.engine === "aria2" && (
                        <button
                          type="button"
                          onClick={() =>
                            void onItemAction(
                              isPaused ? "resume" : "pause",
                              item,
                            )
                          }
                          aria-label={
                            isPaused
                              ? `Resume ${item.filename}`
                              : `Pause ${item.filename}`
                          }
                          title={isPaused ? "Resume" : "Pause"}
                          className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-zinc-400 transition-colors hover:bg-[#292931] hover:text-zinc-100"
                        >
                          {isPaused ? (
                            <Play className="h-3.5 w-3.5" />
                          ) : (
                            <Pause className="h-3.5 w-3.5" />
                          )}
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => void onItemAction("folder", item)}
                        aria-label={`Open folder for ${item.filename}`}
                        title="Open folder"
                        className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-zinc-400 transition-colors hover:bg-[#292931] hover:text-zinc-100"
                      >
                        <FolderOpen className="h-3.5 w-3.5" />
                      </button>

                      <button
                        type="button"
                        onClick={() => void onItemAction("cancel", item)}
                        aria-label={`Cancel or remove ${item.filename}`}
                        title={isComplete ? "Remove from list" : "Cancel"}
                        className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-zinc-400 transition-colors hover:bg-rose-500/15 hover:text-rose-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="mt-2 h-[3px] w-full overflow-hidden rounded-full bg-[#26262c]">
                    <div
                      className={`h-full rounded-full transition-[width] duration-200 ${
                        isComplete
                          ? "bg-emerald-400"
                          : isError
                            ? "bg-rose-400/75"
                            : isPaused
                              ? "bg-amber-400/75"
                              : "bg-[#3b82f6]"
                      }`}
                      style={{
                        width: `${Math.max(0, Math.min(100, item.progress))}%`,
                      }}
                    />
                  </div>

                  <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-zinc-500 tabular-nums">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="truncate">{extractHost(item.url)}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {formatBytes(item.completedBytes)}
                        {item.totalBytes > 0
                          ? ` / ${formatBytes(item.totalBytes)}`
                          : ""}{" "}
                        ({item.progress.toFixed(1)}%)
                      </span>
                    </div>

                    <div className="flex items-center gap-2.5">
                      {isActive && (
                        <>
                          <span className="font-medium text-zinc-200">
                            {formatSpeed(item.speedBytesPerSec)}
                          </span>
                          <span>ETA {formatEta(item.etaSeconds)}</span>
                        </>
                      )}
                      {isError && (
                        <button
                          type="button"
                          onClick={() => setInspectedErrorItem(item)}
                          aria-label={`View error details for ${item.filename}`}
                          className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-[11.5px] font-medium text-rose-300 transition-colors hover:bg-rose-500/15 hover:text-rose-200"
                        >
                          <AlertCircle className="h-3 w-3 shrink-0 text-rose-400" />
                          <span>View error details</span>
                        </button>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Compound endpoint bar for Chrome Extension pairing */}
      <footer className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#2a2a2f] bg-[#1a1a1e] p-2.5">
        <div className="flex min-w-0 items-center overflow-hidden rounded-md border border-[#2d2d34] bg-[#131316] text-xs">
          <span className="border-r border-[#2d2d34] bg-[#202026] px-2.5 py-1.5 font-mono text-[11px] text-zinc-400">
            {bridge?.bridgeUrl ?? "http://127.0.0.1:47921"}
          </span>
          <span className="truncate px-2.5 py-1.5 text-[11.5px] text-zinc-300">
            Chrome Extension Bridge
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => void onDownloadExtension()}
            title="Download Kestrel Chrome Extension (.zip) and load unpacked in chrome://extensions"
            className={COMPACT_BTN_CLASS}
          >
            <Download className="h-3 w-3 text-zinc-400" />
            <span>Get Extension (.zip)</span>
          </button>

          <button
            type="button"
            onClick={() => void onCopyToken("token")}
            disabled={!bridge}
            className={COMPACT_BTN_CLASS}
          >
            {copiedMode === "token" ? (
              <>
                <Check className="h-3 w-3 text-emerald-400" />
                <span>Token Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3 w-3 text-zinc-400" />
                <span>Copy Token</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={() => void onCopyToken("pairing")}
            disabled={!bridge}
            className={COMPACT_BTN_CLASS}
          >
            {copiedMode === "pairing" ? (
              <>
                <Check className="h-3 w-3 text-emerald-400" />
                <span>Copied</span>
              </>
            ) : (
              <span>Copy Connect JSON</span>
            )}
          </button>

          <button
            type="button"
            onClick={() => void onRegenerateToken()}
            disabled={!bridge || regeneratingToken}
            title="Generate a new secret token and revoke the previous one"
            className={COMPACT_BTN_CLASS}
          >
            <RefreshCw
              className={`h-3 w-3 text-zinc-400 ${regeneratingToken ? "animate-spin" : ""}`}
            />
            <span>Regenerate</span>
          </button>
        </div>
      </footer>

      {inspectedErrorItem && (
        <DownloadErrorModal
          item={inspectedErrorItem}
          onClose={() => setInspectedErrorItem(null)}
          onRetry={async (failedItem) => {
            await onAddDownload(failedItem.url, failedItem.filename);
          }}
        />
      )}
    </section>
  );
}
