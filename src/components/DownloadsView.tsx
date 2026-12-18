import {
  Pulse,
  WarningCircle,
  Check,
  Clock,
  Copy,
  DownloadSimple,
  ArrowSquareOut,
  FilmStrip,
  FolderOpen,
  Gauge,
  Link,
  ListPlus,
  CircleNotch,
  DotsThreeVertical,
  Pause,
  Play,
  Power,
  ArrowsClockwise,
  ArrowCounterClockwise,
  StackSimple,
  Trash,
  X,
} from "@phosphor-icons/react";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
  type MouseEvent,
} from "react";

import {
  extractHost,
  formatBytes,
  formatDuration,
  formatEta,
  formatSpeed,
} from "../lib/format";
import { useI18n } from "../lib/i18n";
import {
  addBatchDownloads,
  cancelPostDownloadAction,
  getAppSettings,
  getPostDownloadAction,
  onPostActionCountdown,
  setDownloadSpeedLimit,
  setMaxConcurrentDownloads,
  setPostDownloadAction,
  type BridgeInfo,
  type DownloadItem,
  type DownloadsSnapshot,
  type FfmpegStatus,
  type PostActionCountdownEvent,
  type PostDownloadAction,
} from "../lib/tauri";
import { ChunkProgressBar } from "./ChunkProgressBar";
import { DownloadErrorModal } from "./DownloadErrorModal";
import { DownloadTransferInspector } from "./DownloadTransferInspector";
import { FileTypeBadge } from "./FileTypeBadge";
import { RefreshUrlModal } from "./RefreshUrlModal";

type DownloadFilter = "all" | "active" | "completed";

export type DownloadRowAction =
  | "pause"
  | "resume"
  | "cancel"
  | "folder"
  | "open-file"
  | "delete-file";

interface ContextMenuState {
  item: DownloadItem;
  x: number;
  y: number;
}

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
  onItemAction: (action: DownloadRowAction, item: DownloadItem) => Promise<void>;
}

const SUBTLE_BTN_CLASS =
  "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border-subtle bg-panel px-2.5 text-xs font-medium text-ink transition-colors hover:border-border-strong hover:bg-subtle-hover focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-accent disabled:cursor-not-allowed disabled:opacity-50";

const COMPACT_BTN_CLASS =
  "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg border border-border-subtle bg-subtle px-2.5 text-[11.5px] font-medium text-ink transition-colors hover:border-border-strong hover:bg-subtle-hover focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-accent disabled:cursor-not-allowed disabled:opacity-50";

const MENU_ITEM_CLASS =
  "flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-ink transition-colors hover:bg-subtle-hover disabled:cursor-not-allowed disabled:opacity-45";

function computeClampedMenuPosition(clientX: number, clientY: number) {
  const menuWidth = 228;
  const menuHeight = 290;
  const maxX = Math.max(12, window.innerWidth - menuWidth - 12);
  const maxY = Math.max(12, window.innerHeight - menuHeight - 12);
  return {
    x: Math.max(12, Math.min(clientX, maxX)),
    y: Math.max(12, Math.min(clientY, maxY)),
  };
}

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
  const { tx } = useI18n();
  const [filter, setFilter] = useState<DownloadFilter>("all");
  const [urlDraft, setUrlDraft] = useState("");
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchDraft, setBatchDraft] = useState("");
  const [batchSubmitting, setBatchSubmitting] = useState(false);
  const [batchStatus, setBatchStatus] = useState<string | null>(null);
  const [speedLimitBps, setSpeedLimitBps] = useState<number>(0);
  const [maxConcurrent, setMaxConcurrent] = useState<number>(3);
  const [postAction, setPostAction] = useState<PostDownloadAction>("none");
  const [countdown, setCountdown] = useState<PostActionCountdownEvent | null>(
    null,
  );
  const [filenameDraft, setFilenameDraft] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [inspectedErrorItem, setInspectedErrorItem] =
    useState<DownloadItem | null>(null);
  const [refreshUrlItem, setRefreshUrlItem] = useState<DownloadItem | null>(
    null,
  );
  const [expandedDetailsId, setExpandedDetailsId] = useState<string | null>(
    null,
  );
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [clipboardNotice, setClipboardNotice] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void getAppSettings()
      .then((s) => {
        if (!active) return;
        setSpeedLimitBps(s.downloadSpeedLimitBps ?? 0);
        setMaxConcurrent(s.maxConcurrentDownloads ?? 3);
      })
      .catch(() => {});
    void getPostDownloadAction()
      .then((act) => {
        if (active) setPostAction(act);
      })
      .catch(() => {});

    let unlisten: (() => void) | null = null;
    void onPostActionCountdown((ev) => {
      if (!active) return;
      setCountdown(ev.active ? ev : null);
      if (ev.active) {
        setPostAction("none");
      }
    }).then((fn) => {
      unlisten = fn;
    });

    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  const parsedBatchUrls = useMemo(
    () =>
      batchDraft
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => /^https?:\/\//i.test(line)),
    [batchDraft],
  );

  const handleBatchSubmit = async () => {
    if (parsedBatchUrls.length === 0) return;
    setBatchSubmitting(true);
    setBatchStatus(null);
    try {
      const res = await addBatchDownloads(parsedBatchUrls);
      setBatchDraft("");
      setBatchOpen(false);
      setBatchStatus(
        tx(
          `Queued ${res.added} download${res.added === 1 ? "" : "s"}${
            res.skipped > 0 ? ` (${res.skipped} skipped)` : ""
          }.`,
          `Đã thêm ${res.added} tệp vào hàng đợi${
            res.skipped > 0 ? ` (bỏ qua ${res.skipped})` : ""
          }.`,
        ),
      );
      window.setTimeout(() => setBatchStatus(null), 4000);
    } finally {
      setBatchSubmitting(false);
    }
  };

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

  const closeContextMenu = useCallback(() => {
    setContextMenu(null);
  }, []);

  useEffect(() => {
    if (!contextMenu) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setContextMenu(null);
      }
    };
    const onPointerDown = () => setContextMenu(null);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("click", onPointerDown);
    window.addEventListener("scroll", onPointerDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("click", onPointerDown);
      window.removeEventListener("scroll", onPointerDown, true);
    };
  }, [contextMenu]);

  const handleOpenContextMenu = useCallback(
    (event: MouseEvent, item: DownloadItem) => {
      event.preventDefault();
      event.stopPropagation();
      const pos = computeClampedMenuPosition(event.clientX, event.clientY);
      setContextMenu({ item, x: pos.x, y: pos.y });
    },
    [],
  );

  const handleCopyText = useCallback(async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setClipboardNotice(label);
      window.setTimeout(() => {
        setClipboardNotice((current) => (current === label ? null : current));
      }, 2200);
    } catch {
      // Ignore clipboard permission errors in restricted contexts.
    }
  }, []);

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
      className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-4"
    >
      {/* Top workbench action strip — unified header + underline URL input + actions */}
      <form
        onSubmit={(event) => void handleSubmit(event)}
        className="flex flex-col gap-3 border-b border-border-subtle pb-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2
            id="downloads-heading"
            className="text-base font-semibold tracking-tight text-ink"
          >
            {tx("Downloads", "Tải xuống")}
          </h2>

          <div className="flex flex-wrap items-center gap-2">
            {ffmpeg?.installed ? (
              <span
                title={ffmpeg.path ?? "FFmpeg ready"}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border-subtle bg-panel px-2.5 text-xs text-ink-secondary"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-status-ready-dot" />
                <span>{tx("FFmpeg ready (1080p/4K)", "FFmpeg sẵn sàng (1080p/4K)")}</span>
              </span>
            ) : (
              <button
                type="button"
                onClick={() => void onInstallFfmpeg()}
                disabled={
                  ffmpeg?.state === "downloading" ||
                  ffmpeg?.state === "extracting"
                }
                title={tx(
                  "Download FFmpeg into %LocalAppData%\\kestrel\\bin for 1080p/4K yt-dlp merging",
                  "Tải FFmpeg vào %LocalAppData%\\kestrel\\bin để ghép video 1080p/4K & quay màn hình",
                )}
                className={SUBTLE_BTN_CLASS}
              >
                {ffmpeg?.state === "downloading" ||
                ffmpeg?.state === "extracting" ? (
                  <>
                    <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                    <span className="tabular-nums">
                      {ffmpeg.state === "extracting"
                        ? tx("Extracting FFmpeg...", "Đang giải nén FFmpeg...")
                        : ffmpeg.progress !== null
                          ? tx(
                              `Downloading FFmpeg (${Math.round(ffmpeg.progress)}%)`,
                              `Đang tải FFmpeg (${Math.round(ffmpeg.progress)}%)`,
                            )
                          : tx("Downloading FFmpeg...", "Đang tải FFmpeg...")}
                    </span>
                  </>
                ) : (
                  <>
                    <FilmStrip className="h-3.5 w-3.5 text-sunset-text" />
                    <span>
                      {tx(
                        "Download FFmpeg (for 1080p/4K)",
                        "Cài FFmpeg (cho 1080p/4K)",
                      )}
                    </span>
                  </>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={() => void onPickDownloadFolder()}
              title={
                bridge?.defaultDownloadDir
                  ? tx(
                      `Save folder: ${bridge.defaultDownloadDir}`,
                      `Thư mục lưu: ${bridge.defaultDownloadDir}`,
                    )
                  : tx("Change default download folder", "Đổi thư mục tải xuống mặc định")
              }
              className={SUBTLE_BTN_CLASS}
            >
              <FolderOpen className="h-3.5 w-3.5 text-ink-secondary" />
              <span>{tx("Change Folder", "Đổi thư mục")}</span>
            </button>

            <button
              type="button"
              onClick={() => void onOpenDownloadFolder()}
              className={SUBTLE_BTN_CLASS}
            >
              <span>{tx("Open Folder", "Mở thư mục")}</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <input
            type="url"
            value={urlDraft}
            onChange={(event) => setUrlDraft(event.target.value)}
            placeholder={tx(
              "Paste direct file URL or YouTube / TikTok link...",
              "Dán đường dẫn tệp trực tiếp hoặc link YouTube / TikTok...",
            )}
            aria-label="Download URL"
            required
            className="min-w-[240px] flex-1 border-b border-border-strong bg-transparent pb-1.5 text-[13.5px] text-ink placeholder:text-ink-muted transition-colors focus:border-sky-accent focus:outline-none"
          />
          <input
            type="text"
            value={filenameDraft}
            onChange={(event) => setFilenameDraft(event.target.value)}
            placeholder={tx("Filename (optional)", "Tên tệp (tùy chọn)")}
            aria-label="Optional filename"
            className="w-48 border-b border-border-subtle bg-transparent pb-1.5 text-[13px] text-ink placeholder:text-ink-muted transition-colors focus:border-sky-accent focus:outline-none"
          />
          <button
            type="button"
            data-testid="downloads-batch-toggle"
            onClick={() => setBatchOpen((prev) => !prev)}
            title={tx(
              "Import multiple URLs at once (one link per line)",
              "Nhập nhiều đường dẫn cùng lúc (mỗi dòng 1 link)",
            )}
            className={SUBTLE_BTN_CLASS}
          >
            <ListPlus className="h-3.5 w-3.5 text-ink-secondary" />
            <span>{tx("Batch", "Tải hàng loạt")}</span>
          </button>
          <button
            type="submit"
            disabled={submitting || !urlDraft.trim()}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-cta px-4 text-xs font-semibold text-cta-ink transition-colors hover:bg-cta-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-accent disabled:cursor-not-allowed disabled:opacity-45"
          >
            <span>
              {submitting
                ? tx("Adding...", "Đang thêm...")
                : tx("Download", "Tải xuống")}
            </span>
          </button>
        </div>

        {/* Batch URL Importer Drawer */}
        {batchOpen && (
          <div
            data-testid="downloads-batch-drawer"
            className="mt-1 space-y-2 rounded-xl border border-border-subtle bg-panel p-3"
          >
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-ink">
                {tx(
                  "Batch Import URLs (1 link per line · max 50)",
                  "Nhập danh sách link tải (mỗi dòng 1 link · tối đa 50)",
                )}
              </span>
              <button
                type="button"
                onClick={() => setBatchOpen(false)}
                aria-label="Close batch importer"
                className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-ink-muted hover:bg-subtle-hover hover:text-ink"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <textarea
              data-testid="downloads-batch-textarea"
              rows={4}
              value={batchDraft}
              onChange={(e) => setBatchDraft(e.target.value)}
              placeholder={"https://example.com/file-1.zip\nhttps://example.com/file-2.iso"}
              className="w-full resize-y rounded-lg border border-border-subtle bg-recessed px-3 py-2 font-mono text-xs text-ink placeholder:text-ink-muted focus:border-sky-accent focus:outline-none"
            />
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="text-ink-muted tabular-nums">
                {tx(
                  `${parsedBatchUrls.length} valid HTTP/HTTPS link${parsedBatchUrls.length === 1 ? "" : "s"} detected`,
                  `Phát hiện ${parsedBatchUrls.length} link HTTP/HTTPS hợp lệ`,
                )}
              </span>
              <button
                type="button"
                data-testid="downloads-batch-submit"
                disabled={batchSubmitting || parsedBatchUrls.length === 0}
                onClick={() => void handleBatchSubmit()}
                className="inline-flex h-7.5 cursor-pointer items-center gap-1.5 rounded-lg bg-cta px-3.5 text-xs font-semibold text-cta-ink transition-colors hover:bg-cta-hover disabled:cursor-not-allowed disabled:opacity-45"
              >
                {batchSubmitting ? (
                  <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <ListPlus className="h-3.5 w-3.5" />
                )}
                <span>
                  {tx(
                    `Queue ${parsedBatchUrls.length || ""} Link${parsedBatchUrls.length === 1 ? "" : "s"}`,
                    `Thêm ${parsedBatchUrls.length || ""} link vào hàng đợi`,
                  )}
                </span>
              </button>
            </div>
          </div>
        )}

        {/* Compact IDM Pro Queue Controls: Speed Limiter · Parallel Queue · Post-Download Action */}
        <div
          data-testid="downloads-queue-controls"
          className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-0.5 text-[11.5px] text-ink-secondary"
        >
          <label className="inline-flex items-center gap-1.5">
            <Gauge className="h-3.5 w-3.5 text-sky-text" />
            <span>{tx("Speed Limit", "Giới hạn tốc độ")}</span>
            <select
              aria-label="Global download speed limit"
              data-testid="downloads-speed-limit-select"
              value={speedLimitBps}
              onChange={(e) => {
                const next = Number(e.target.value);
                setSpeedLimitBps(next);
                void setDownloadSpeedLimit(next).catch(() => {});
              }}
              className="cursor-pointer rounded-md border border-border-subtle bg-panel px-2 py-0.5 text-[11.5px] font-medium text-ink focus:border-sky-accent focus:outline-none"
            >
              <option value={0}>{tx("Unlimited", "Không giới hạn")}</option>
              <option value={2 * 1024 * 1024}>2 MB/s</option>
              <option value={5 * 1024 * 1024}>5 MB/s</option>
              <option value={10 * 1024 * 1024}>10 MB/s</option>
              <option value={25 * 1024 * 1024}>25 MB/s</option>
              <option value={50 * 1024 * 1024}>50 MB/s</option>
            </select>
          </label>

          <label className="inline-flex items-center gap-1.5">
            <StackSimple className="h-3.5 w-3.5 text-sky-text" />
            <span>{tx("Queue", "Hàng đợi")}</span>
            <select
              aria-label="Max concurrent downloads"
              data-testid="downloads-max-concurrent-select"
              value={maxConcurrent}
              onChange={(e) => {
                const next = Number(e.target.value);
                setMaxConcurrent(next);
                void setMaxConcurrentDownloads(next).catch(() => {});
              }}
              className="cursor-pointer rounded-md border border-border-subtle bg-panel px-2 py-0.5 text-[11.5px] font-medium text-ink focus:border-sky-accent focus:outline-none"
            >
              <option value={1}>{tx("1 at a time", "1 tệp mỗi lần")}</option>
              <option value={2}>{tx("2 parallel", "2 tệp song song")}</option>
              <option value={3}>{tx("3 parallel", "3 tệp song song")}</option>
              <option value={5}>{tx("5 parallel", "5 tệp song song")}</option>
            </select>
          </label>

          <label className="inline-flex items-center gap-1.5">
            <Power className="h-3.5 w-3.5 text-sunset-text" />
            <span>{tx("When done", "Khi tải xong")}</span>
            <select
              aria-label="Action when download queue finishes"
              data-testid="downloads-post-action-select"
              value={postAction}
              onChange={(e) => {
                const next = e.target.value as PostDownloadAction;
                setPostAction(next);
                void setPostDownloadAction(next).catch(() => {});
              }}
              className="cursor-pointer rounded-md border border-border-subtle bg-panel px-2 py-0.5 text-[11.5px] font-medium text-ink focus:border-sky-accent focus:outline-none"
            >
              <option value="none">{tx("Do nothing", "Không làm gì")}</option>
              <option value="sleep">{tx("Sleep PC", "Ngủ máy (Sleep)")}</option>
              <option value="shutdown">{tx("Shut down PC", "Tắt máy (Shutdown)")}</option>
            </select>
          </label>

          {batchStatus && (
            <span className="inline-flex items-center gap-1 font-medium text-status-ready">
              <Check className="h-3 w-3" />
              <span>{batchStatus}</span>
            </span>
          )}
        </div>
      </form>

      {countdown?.active && (
        <div
          role="alert"
          data-testid="downloads-post-action-countdown"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sunset-accent/60 bg-sunset-soft px-4 py-2.5 text-xs text-ink"
        >
          <div className="flex items-center gap-2 font-medium">
            <Power className="h-4 w-4 text-sunset-text" weight="bold" />
            <span className="tabular-nums">
              {tx("Queue finished —", "Hàng đợi đã xong —")}{" "}
              {countdown.action === "shutdown"
                ? tx("Shutting down PC", "Tắt máy tính")
                : tx("Putting PC to sleep", "Đưa máy vào chế độ ngủ")}{" "}
              {tx("in", "sau")} <strong>{countdown.remainingSecs}s</strong>
            </span>
          </div>
          <button
            type="button"
            data-testid="downloads-cancel-post-action"
            onClick={() => {
              setCountdown(null);
              void cancelPostDownloadAction();
            }}
            className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg bg-cta px-3 text-xs font-semibold text-cta-ink transition-colors hover:bg-cta-hover"
          >
            <X className="h-3.5 w-3.5" />
            <span>{tx("Cancel", "Hủy")}</span>
          </button>
        </div>
      )}

      {(actionError || downloads.aria2Error) && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-lg border border-status-error-border bg-status-error-soft px-3 py-2 text-xs text-status-error"
        >
          <WarningCircle className="h-3.5 w-3.5 shrink-0" />
          <span>{actionError ?? downloads.aria2Error}</span>
        </div>
      )}

      {/* Main structured workbench container */}
      <div className="flex flex-1 flex-col overflow-hidden rounded-xl border border-border-subtle bg-panel">
        {/* Sky-accent underline tab header */}
        <div className="flex items-center justify-between border-b border-border-subtle bg-panel-alt px-4">
          <div
            role="tablist"
            aria-label={tx("Download filter", "Bộ lọc tải xuống")}
            className="flex items-center gap-5 text-xs"
          >
            {(["all", "active", "completed"] as const).map((tabKey) => (
              <button
                key={tabKey}
                type="button"
                role="tab"
                aria-selected={filter === tabKey}
                onClick={() => setFilter(tabKey)}
                className={`-mb-px cursor-pointer border-b-2 py-2.5 font-medium transition-colors ${
                  filter === tabKey
                    ? "border-sky-accent text-ink"
                    : "border-transparent text-ink-muted hover:text-ink"
                }`}
              >
                {tabKey === "all"
                  ? tx("All", "Tất cả")
                  : tabKey === "active"
                    ? tx("Active", "Đang tải")
                    : tx("Completed", "Hoàn tất")}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-3 text-xs">
            {downloads.activeCount > 0 && (
              <span
                data-testid="downloads-live-streams"
                className="inline-flex items-center gap-1.5 rounded-full border border-sky-accent/35 bg-sky-accent/10 px-2.5 py-0.5 font-mono text-[11px] font-medium text-sky-text tabular-nums"
              >
                <Pulse className="h-3 w-3" />
                <span>
                  {downloads.items
                    .filter((i) => i.status === "active")
                    .reduce((acc, i) => acc + Math.max(1, i.connections), 0)}{" "}
                  {tx("streams", "luồng")} · {formatSpeed(downloads.totalSpeedBytesPerSec)}
                </span>
              </span>
            )}
            {clipboardNotice && (
              <span
                role="status"
                aria-live="polite"
                className="inline-flex items-center gap-1 text-[11.5px] font-medium text-status-ready"
              >
                <Check className="h-3 w-3" />
                <span>{clipboardNotice}</span>
              </span>
            )}
            {downloads.items.some(
              (item) => item.status === "complete" || item.status === "error",
            ) && (
              <button
                type="button"
                onClick={() => void onClearCompleted()}
                className="cursor-pointer text-ink-secondary transition-colors hover:text-ink"
              >
                {tx("Clear Completed", "Xóa mục đã xong")}
              </button>
            )}
            <span className="text-ink-muted tabular-nums">
              {filteredItems.length}{" "}
              {tx(
                filteredItems.length === 1 ? "transfer" : "transfers",
                "tệp",
              )}
            </span>
          </div>
        </div>

        {/* Transfer rows */}
        {filteredItems.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-1.5 px-6 py-14 text-center">
            <div className="mb-1 flex h-9 w-9 items-center justify-center rounded-full bg-recessed text-ink-muted">
              <DownloadSimple className="h-4 w-4" />
            </div>
            <p className="text-[13.5px] font-semibold text-ink">
              {tx("No transfers in queue", "Chưa có tệp nào trong hàng đợi")}
            </p>
            <p className="max-w-md text-xs text-ink-muted">
              {tx(
                "Paste a URL in the command bar above, drop a link onto the Dynamic Island, or connect the Chrome Extension below.",
                "Dán link vào thanh trên, thả link trực tiếp vào Dynamic Island hoặc kết nối Tiện ích mở rộng Chrome bên dưới.",
              )}
            </p>
          </div>
        ) : (
          <ul
            className="divide-y divide-border-subtle bg-row"
            aria-label="Download queue"
          >
            {filteredItems.map((item) => {
              const isPaused = item.status === "paused";
              const isActive =
                item.status === "active" || item.status === "queued";
              const isComplete = item.status === "complete";
              const isError = item.status === "error";
              const isMerging = item.phase === "merging" && !isComplete && !isError;
              const isDetailsOpen = expandedDetailsId === item.id;
              const maxConns =
                item.maxConnections ?? (item.engine === "aria2" ? 16 : 1);
              const engineBadgeText =
                item.engine === "aria2"
                  ? isActive
                    ? tx(
                        `Native · ${item.connections}/${maxConns} streams`,
                        `Native · ${item.connections}/${maxConns} luồng`,
                      )
                    : item.numPieces && item.numPieces > 1
                      ? tx(
                          `Native · ${item.numPieces} pcs`,
                          `Native · ${item.numPieces} mảnh`,
                        )
                      : "Native"
                  : isMerging
                    ? tx("FFmpeg Merging", "FFmpeg đang ghép")
                    : item.phase === "downloading_audio" && isActive
                      ? tx("yt-dlp · Audio 2/2", "yt-dlp · Âm thanh 2/2")
                      : item.phase === "downloading_video" && isActive
                        ? tx("yt-dlp · Video 1/2", "yt-dlp · Video 1/2")
                        : "yt-dlp";
              const durationLabel = formatDuration(item.durationSecs);
              const avgSpeedBytes =
                isComplete &&
                item.durationSecs &&
                item.durationSecs > 0 &&
                item.totalBytes > 0
                  ? Math.round(item.totalBytes / item.durationSecs)
                  : 0;

              return (
                <li
                  key={item.id}
                  onContextMenu={(event) => handleOpenContextMenu(event, item)}
                  onDoubleClick={() => {
                    if (isComplete) {
                      void onItemAction("open-file", item);
                    }
                  }}
                  title={
                    isComplete
                      ? tx(
                          "Double-click to open file · Right-click for more actions",
                          "Nhấp đúp để mở tệp · Chuột phải để xem thêm thao tác",
                        )
                      : tx(
                          "Right-click for more actions",
                          "Chuột phải để xem thêm thao tác",
                        )
                  }
                  className="px-4 py-3 transition-colors hover:bg-row-hover"
                >
                  <div className="flex items-start gap-3.5">
                    <FileTypeBadge
                      filename={item.filename}
                      engine={item.engine}
                    />

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-4">
                        <div className="flex min-w-0 items-center gap-2.5">
                          <span className="truncate text-[13px] font-medium text-ink">
                            {item.filename}
                          </span>
                          <span
                            className={`shrink-0 rounded-md border px-1.5 py-0.5 font-mono text-[11px] tabular-nums ${
                              isMerging
                                ? "border-sunset-accent/50 bg-sunset-soft text-sunset-text"
                                : isActive && item.engine === "aria2"
                                  ? "border-sky-accent/35 bg-sky-accent/10 text-sky-text"
                                  : "border-border-subtle bg-recessed text-ink-secondary"
                            }`}
                          >
                            {engineBadgeText}
                          </span>
                          {isError ? (
                            <button
                              type="button"
                              onClick={() => setInspectedErrorItem(item)}
                              className="shrink-0 cursor-pointer text-[11px] font-medium text-status-error underline-offset-2 transition-colors hover:underline"
                            >
                              {tx("Error", "Lỗi")}
                            </button>
                          ) : (
                            <span
                              className={`shrink-0 text-[11px] font-medium capitalize ${
                                isComplete
                                  ? "text-status-ready"
                                  : isPaused
                                    ? "text-sunset-text"
                                    : "text-sky-text"
                              }`}
                            >
                              {item.status === "complete"
                                ? tx("Complete", "Hoàn tất")
                                : item.status === "paused"
                                  ? tx("Paused", "Tạm dừng")
                                  : item.status === "queued"
                                    ? tx("Queued", "Đang chờ")
                                    : tx("Active", "Đang tải")}
                            </span>
                          )}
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
                              title={
                                isPaused
                                  ? tx("Resume", "Tiếp tục")
                                  : tx("Pause", "Tạm dừng")
                              }
                              className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-ink-secondary transition-colors hover:bg-subtle-hover hover:text-ink"
                            >
                              {isPaused ? (
                                <Play className="h-3.5 w-3.5" />
                              ) : (
                                <Pause className="h-3.5 w-3.5" />
                              )}
                            </button>
                          )}

                          {isComplete && (
                            <button
                              type="button"
                              onClick={() => void onItemAction("open-file", item)}
                              aria-label={`Open ${item.filename}`}
                              title={tx("Open file", "Mở tệp")}
                              className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-ink-secondary transition-colors hover:bg-subtle-hover hover:text-ink"
                            >
                              <ArrowSquareOut className="h-3.5 w-3.5" />
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() =>
                              setExpandedDetailsId((prev) =>
                                prev === item.id ? null : item.id,
                              )
                            }
                            aria-label={`Transfer details for ${item.filename}`}
                            aria-expanded={isDetailsOpen}
                            title={tx(
                              "Show segment map & active connections",
                              "Xem sơ đồ phân mảnh & luồng kết nối",
                            )}
                            className={`flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg transition-colors ${
                              isDetailsOpen
                                ? "bg-sky-accent/15 text-sky-text"
                                : "text-ink-secondary hover:bg-subtle-hover hover:text-ink"
                            }`}
                          >
                            <Pulse className="h-3.5 w-3.5" />
                          </button>

                          <button
                            type="button"
                            onClick={() => void onItemAction("folder", item)}
                            aria-label={`Open folder for ${item.filename}`}
                            title={tx("Open containing folder", "Mở thư mục chứa tệp")}
                            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-ink-secondary transition-colors hover:bg-subtle-hover hover:text-ink"
                          >
                            <FolderOpen className="h-3.5 w-3.5" />
                          </button>

                          <button
                            type="button"
                            onClick={() => void onItemAction("cancel", item)}
                            aria-label={`Cancel or remove ${item.filename}`}
                            title={
                              isComplete
                                ? tx("Remove from list", "Xóa khỏi danh sách")
                                : tx("Cancel", "Hủy")
                            }
                            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-ink-secondary transition-colors hover:bg-status-error-soft hover:text-status-error"
                          >
                            <Trash className="h-3.5 w-3.5" />
                          </button>

                          <button
                            type="button"
                            onClick={(event) => handleOpenContextMenu(event, item)}
                            aria-label={`More actions for ${item.filename}`}
                            title={tx(
                              "More actions (or right-click row)",
                              "Thao tác khác (hoặc chuột phải)",
                            )}
                            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-subtle-hover hover:text-ink"
                          >
                            <DotsThreeVertical className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="mt-2">
                        <ChunkProgressBar
                          progress={item.progress}
                          status={item.status}
                          phase={item.phase}
                          chunkMap={item.chunkMap}
                          size="row"
                          tone="dashboard"
                        />
                      </div>

                      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-ink-muted tabular-nums">
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="truncate">
                            {extractHost(item.url)}
                          </span>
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
                              {isMerging ? (
                                <span className="inline-flex items-center gap-1 font-medium text-sunset-text">
                                  <CircleNotch className="h-3 w-3 animate-spin" />
                                  <span>{tx("Merging with FFmpeg...", "Đang ghép bằng FFmpeg...")}</span>
                                </span>
                              ) : (
                                <>
                                  <span className="font-medium text-ink">
                                    {formatSpeed(item.speedBytesPerSec)}
                                  </span>
                                  <span>ETA {formatEta(item.etaSeconds)}</span>
                                </>
                              )}
                            </>
                          )}
                          {isComplete && durationLabel && (
                            <span
                              data-testid="download-duration"
                              className="inline-flex items-center gap-1 text-ink-secondary"
                            >
                              <Clock className="h-3 w-3 text-ink-muted" />
                              <span>{durationLabel}</span>
                              {avgSpeedBytes > 0 && (
                                <span className="text-ink-muted">
                                  · {formatSpeed(avgSpeedBytes)} avg
                                </span>
                              )}
                            </span>
                          )}
                          {isError && (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setRefreshUrlItem(item)}
                                aria-label={`Refresh expired URL for ${item.filename}`}
                                className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] font-medium text-sky-text transition-colors hover:bg-sky-soft"
                              >
                                <ArrowsClockwise className="h-3 w-3 shrink-0" />
                                <span>{tx("Refresh URL", "Làm mới link")}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setInspectedErrorItem(item)}
                                aria-label={`View error details for ${item.filename}`}
                                className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] font-medium text-status-error transition-colors hover:bg-status-error-soft"
                              >
                                <WarningCircle className="h-3 w-3 shrink-0" />
                                <span>{tx("View error details", "Xem chi tiết lỗi")}</span>
                              </button>
                            </div>
                          )}
                        </div>
                      </div>

                      {isDetailsOpen && (
                        <DownloadTransferInspector item={item} />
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
      <footer className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-subtle bg-panel p-2.5">
        <div className="flex min-w-0 items-center overflow-hidden rounded-lg border border-border-subtle bg-recessed text-xs">
          <span className="border-r border-border-subtle bg-panel-alt px-2.5 py-1.5 font-mono text-[11px] text-ink-secondary">
            {bridge?.bridgeUrl ?? "http://127.0.0.1:47921"}
          </span>
          <span className="truncate px-2.5 py-1.5 text-[11.5px] text-ink">
            {tx("Chrome Extension Bridge", "Cầu nối Tiện ích Chrome")}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => void onDownloadExtension()}
            title={tx(
              "Download Kestrel Chrome Extension (.zip) and load unpacked in chrome://extensions",
              "Tải tiện ích Kestrel cho Chrome (.zip) và nạp vào chrome://extensions",
            )}
            className={COMPACT_BTN_CLASS}
          >
            <DownloadSimple className="h-3 w-3 text-sky-text" />
            <span>{tx("Get Extension (.zip)", "Tải Extension (.zip)")}</span>
          </button>

          <button
            type="button"
            onClick={() => void onCopyToken("token")}
            disabled={!bridge}
            className={COMPACT_BTN_CLASS}
          >
            {copiedMode === "token" ? (
              <>
                <Check className="h-3 w-3 text-status-ready" />
                <span>{tx("Token Copied", "Đã chép Token")}</span>
              </>
            ) : (
              <>
                <Copy className="h-3 w-3 text-ink-secondary" />
                <span>{tx("Copy Token", "Chép Token")}</span>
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
                <Check className="h-3 w-3 text-status-ready" />
                <span>{tx("Copied", "Đã chép")}</span>
              </>
            ) : (
              <span>{tx("Copy Connect JSON", "Chép JSON kết nối")}</span>
            )}
          </button>

          <button
            type="button"
            onClick={() => void onRegenerateToken()}
            disabled={!bridge || regeneratingToken}
            title={tx(
              "Generate a new secret token and revoke the previous one",
              "Tạo mã bảo mật mới và hủy mã cũ",
            )}
            className={COMPACT_BTN_CLASS}
          >
            <ArrowsClockwise
              className={`h-3 w-3 text-ink-secondary ${regeneratingToken ? "animate-spin" : ""}`}
            />
            <span>{tx("Regenerate", "Tạo mã mới")}</span>
          </button>
        </div>
      </footer>

      {/* IDM-style floating right-click context menu */}
      {contextMenu && (
        <div
          role="menu"
          aria-label={`Actions for ${contextMenu.item.filename}`}
          onClick={(event) => event.stopPropagation()}
          style={{ left: contextMenu.x, top: contextMenu.y }}
          className="fixed z-50 w-56 overflow-hidden rounded-xl border border-border-strong bg-panel p-1.5 text-ink"
        >
          <div className="truncate border-b border-border-subtle px-2.5 py-1.5 text-[11px] font-medium text-ink-muted">
            {contextMenu.item.filename}
          </div>

          <div className="py-1">
            {contextMenu.item.status === "complete" && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const target = contextMenu.item;
                  closeContextMenu();
                  void onItemAction("open-file", target);
                }}
                className={MENU_ITEM_CLASS}
              >
                <ArrowSquareOut className="h-3.5 w-3.5 text-sky-text" />
                <span>{tx("Open File", "Mở tệp")}</span>
              </button>
            )}

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const targetId = contextMenu.item.id;
                closeContextMenu();
                setExpandedDetailsId((prev) =>
                  prev === targetId ? null : targetId,
                );
              }}
              className={MENU_ITEM_CLASS}
            >
              <Pulse className="h-3.5 w-3.5 text-sky-text" />
              <span>
                {expandedDetailsId === contextMenu.item.id
                  ? tx("Hide Transfer Details", "Ẩn chi tiết tải")
                  : tx("Transfer Details (Segments)", "Chi tiết luồng & mã kiểm tra")}
              </span>
            </button>

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const target = contextMenu.item;
                closeContextMenu();
                void onItemAction("folder", target);
              }}
              className={MENU_ITEM_CLASS}
            >
              <FolderOpen className="h-3.5 w-3.5 text-ink-secondary" />
              <span>{tx("Open Containing Folder", "Mở thư mục chứa tệp")}</span>
            </button>

            {(contextMenu.item.status === "active" ||
              contextMenu.item.status === "queued" ||
              contextMenu.item.status === "paused") &&
              contextMenu.item.engine === "aria2" && (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const target = contextMenu.item;
                    closeContextMenu();
                    void onItemAction(
                      target.status === "paused" ? "resume" : "pause",
                      target,
                    );
                  }}
                  className={MENU_ITEM_CLASS}
                >
                  {contextMenu.item.status === "paused" ? (
                    <>
                      <Play className="h-3.5 w-3.5 text-sky-text" />
                      <span>{tx("Resume Download", "Tiếp tục tải")}</span>
                    </>
                  ) : (
                    <>
                      <Pause className="h-3.5 w-3.5 text-sunset-text" />
                      <span>{tx("Pause Download", "Tạm dừng tải")}</span>
                    </>
                  )}
                </button>
              )}

            {contextMenu.item.status !== "complete" && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const target = contextMenu.item;
                  closeContextMenu();
                  setRefreshUrlItem(target);
                }}
                className={MENU_ITEM_CLASS}
              >
                <ArrowsClockwise className="h-3.5 w-3.5 text-sky-text" />
                <span>{tx("Refresh Expired URL...", "Cập nhật link mới...")}</span>
              </button>
            )}

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const target = contextMenu.item;
                closeContextMenu();
                void onAddDownload(target.url, target.filename);
              }}
              className={MENU_ITEM_CLASS}
            >
              <ArrowCounterClockwise className="h-3.5 w-3.5 text-ink-secondary" />
              <span>
                {contextMenu.item.status === "error"
                  ? tx("Retry Download", "Thử tải lại")
                  : tx("Redownload", "Tải lại tệp")}
              </span>
            </button>

            {contextMenu.item.status === "error" && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const target = contextMenu.item;
                  closeContextMenu();
                  setInspectedErrorItem(target);
                }}
                className={MENU_ITEM_CLASS}
              >
                <WarningCircle className="h-3.5 w-3.5 text-status-error" />
                <span>{tx("View Error Details", "Xem chi tiết lỗi")}</span>
              </button>
            )}
          </div>

          <div className="border-t border-border-subtle py-1">
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const target = contextMenu.item;
                closeContextMenu();
                void handleCopyText(target.url, tx("Copied URL", "Đã chép link"));
              }}
              className={MENU_ITEM_CLASS}
            >
              <Link className="h-3.5 w-3.5 text-ink-secondary" />
              <span>{tx("Copy Download URL", "Sao chép link tải")}</span>
            </button>

            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const target = contextMenu.item;
                closeContextMenu();
                void handleCopyText(target.filePath, tx("Copied file path", "Đã chép đường dẫn"));
              }}
              className={MENU_ITEM_CLASS}
            >
              <Copy className="h-3.5 w-3.5 text-ink-secondary" />
              <span>{tx("Copy File Path", "Sao chép đường dẫn tệp")}</span>
            </button>
          </div>

          <div className="border-t border-border-subtle pt-1">
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const target = contextMenu.item;
                closeContextMenu();
                void onItemAction("cancel", target);
              }}
              className={MENU_ITEM_CLASS}
            >
              <Trash className="h-3.5 w-3.5 text-ink-secondary" />
              <span>
                {contextMenu.item.status === "complete" ||
                contextMenu.item.status === "error"
                  ? tx("Remove from List", "Xóa khỏi danh sách")
                  : tx("Cancel Download", "Hủy tải xuống")}
              </span>
            </button>

            {contextMenu.item.status === "complete" && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const target = contextMenu.item;
                  closeContextMenu();
                  void onItemAction("delete-file", target);
                }}
                className="flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-status-error transition-colors hover:bg-status-error-soft"
              >
                <Trash className="h-3.5 w-3.5" />
                <span>{tx("Delete File (Recycle Bin)", "Xóa tệp (vào Thùng rác)")}</span>
              </button>
            )}
          </div>
        </div>
      )}

      {inspectedErrorItem && (
        <DownloadErrorModal
          item={inspectedErrorItem}
          onClose={() => setInspectedErrorItem(null)}
          onRetry={async (failedItem) => {
            await onAddDownload(failedItem.url, failedItem.filename);
          }}
        />
      )}

      {refreshUrlItem && (
        <RefreshUrlModal
          item={refreshUrlItem}
          onClose={() => setRefreshUrlItem(null)}
          onRefreshed={(name) => {
            setClipboardNotice(
              tx(
                `Refreshed URL & resumed ${name}`,
                `Đã cập nhật link mới và tiếp tục tải ${name}`,
              ),
            );
            window.setTimeout(() => setClipboardNotice(null), 3200);
          }}
        />
      )}
    </section>
  );
}
