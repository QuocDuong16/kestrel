import {
  Archive,
  Check,
  Copy,
  DownloadSimple,
  File,
  FileAudio,
  FileImage,
  FileText,
  FileVideo,
  Folder,
  FolderOpen,
  DotsSixVertical,
  CircleNotch,
  Paperclip,
  PushPin,
  PushPinSlash,
  Trash,
  X,
} from "@phosphor-icons/react";
import { useMemo, useState } from "react";

import { formatBytes } from "../lib/format";
import { useI18n } from "../lib/i18n";
import type {
  ConvertAction,
  ConvertProgressEvent,
  ShelfItem,
  ShelfItemKind,
  SystemGlance,
} from "../lib/tauri";
import { SystemGlanceStrip } from "./SystemGlanceStrip";

interface IslandShelfViewProps {
  items: ShelfItem[];
  pinned: boolean;
  hasOtherActivity: boolean;
  showBackButton?: boolean;
  convertProgress: ConvertProgressEvent | null;
  ffmpegMissing: boolean;
  installingFfmpeg: boolean;
  glance: SystemGlance | null;
  boosting: boolean;
  onBoost: () => void;
  onOpenProcesses?: () => void;
  onSwitchToMain: () => void;
  onTogglePin: () => void;
  onDragItems: (ids: string[]) => void;
  onCopyItems: (ids: string[]) => Promise<void>;
  onOpenFolder: (id: string) => void;
  onRemoveItem: (id: string) => void;
  onClearAll: () => void;
  onConvert: (ids: string[], action: ConvertAction) => void;
  onInstallFfmpeg: () => void;
}

function ShelfKindIcon({ kind }: { kind: ShelfItemKind }) {
  switch (kind) {
    case "video":
      return <FileVideo className="h-3.5 w-3.5 text-island-sky" />;
    case "image":
      return <FileImage className="h-3.5 w-3.5 text-island-sunset" />;
    case "audio":
      return <FileAudio className="h-3.5 w-3.5 text-island-sky" />;
    case "archive":
      return <Archive className="h-3.5 w-3.5 text-island-sunset" />;
    case "folder":
      return <Folder className="h-3.5 w-3.5 text-island-sky" />;
    case "text":
      return <FileText className="h-3.5 w-3.5 text-island-ink" />;
    default:
      return <File className="h-3.5 w-3.5 text-island-ink-muted" />;
  }
}

interface QuickActionDef {
  action: ConvertAction;
  label: string;
  targetIds: string[];
}

export function IslandShelfView({
  items,
  pinned,
  hasOtherActivity,
  showBackButton = true,
  convertProgress,
  ffmpegMissing,
  installingFfmpeg,
  glance,
  boosting,
  onBoost,
  onOpenProcesses,
  onSwitchToMain,
  onTogglePin,
  onDragItems,
  onCopyItems,
  onOpenFolder,
  onRemoveItem,
  onClearAll,
  onConvert,
  onInstallFfmpeg,
}: IslandShelfViewProps) {
  const { tx } = useI18n();
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const quickActions = useMemo<QuickActionDef[]>(() => {
    if (items.length === 0) return [];
    const actions: QuickActionDef[] = [];
    const firstVideo = items.find((it) => it.kind === "video");
    const firstImage = items.find((it) => it.kind === "image");

    if (firstVideo) {
      actions.push({
        action: "compress-video",
        label: tx("Compress Video", "Nén video"),
        targetIds: [firstVideo.id],
      });
      actions.push({
        action: "extract-mp3",
        label: tx("Extract MP3", "Tách MP3"),
        targetIds: [firstVideo.id],
      });
    } else if (firstImage) {
      if (firstImage.extension !== "webp") {
        actions.push({
          action: "convert-webp",
          label: "→ WebP",
          targetIds: [firstImage.id],
        });
      }
      if (firstImage.extension !== "jpg" && firstImage.extension !== "jpeg") {
        actions.push({
          action: "convert-jpg",
          label: "→ JPG",
          targetIds: [firstImage.id],
        });
      }
    }

    const nonArchiveCount = items.filter((it) => it.kind !== "archive").length;
    if (items.length > 1 || nonArchiveCount > 0) {
      actions.push({
        action: "compress-zip",
        label:
          items.length > 1
            ? `ZIP (${items.length})`
            : tx("Compress ZIP", "Nén ZIP"),
        targetIds: items.map((it) => it.id),
      });
    }

    return actions;
  }, [items, tx]);

  const isConverting = convertProgress !== null && !convertProgress.done;

  const handleCopyClick = async (id: string) => {
    await onCopyItems([id]);
    setCopiedId(id);
    window.setTimeout(() => {
      setCopiedId((prev) => (prev === id ? null : prev));
    }, 1200);
  };

  return (
    <div
      data-testid="island-shelf-view"
      className="flex h-full w-full flex-col justify-between gap-2"
    >
      {/* Header row */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-island-sky/30 bg-island-sky-soft text-island-sky">
            <Paperclip className="h-3.5 w-3.5" weight="duotone" />
          </span>
          <span className="text-[12.5px] font-semibold text-island-ink">
            {tx("File Shelf", "Kệ file")}
          </span>
          <span className="rounded-full bg-island-chip-hover px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-island-ink-muted">
            {items.length}
          </span>
          {showBackButton && (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onSwitchToMain();
              }}
              className="cursor-pointer rounded-full border border-island-chip-border bg-island-chip px-2 py-0.5 text-[11px] font-medium text-island-ink-muted transition-colors hover:border-island-sky/45 hover:text-island-ink"
            >
              {hasOtherActivity
                ? tx("Now Playing", "Đang phát")
                : tx("Overview", "Tổng quan")}
            </button>
          )}
        </div>

        <div className="flex items-center gap-1">
          {items.length > 1 && (
            <button
              type="button"
              onMouseDown={(event) => {
                if (event.button !== 0) return;
                event.stopPropagation();
                onDragItems(items.map((it) => it.id));
              }}
              onClick={(event) => event.stopPropagation()}
              title={tx(
                "Drag all shelf files into another app",
                "Kéo tất cả tệp trên Kệ sang ứng dụng khác",
              )}
              className="flex h-6 cursor-grab items-center gap-1 rounded-full border border-island-sky/35 bg-island-sky-soft px-2 text-[11px] font-semibold text-island-sky transition-colors hover:border-island-sky/60 active:cursor-grabbing"
            >
              <DotsSixVertical className="h-3 w-3" />
              <span>{tx("Drag All", "Kéo tất cả")}</span>
            </button>
          )}
          {items.length > 0 && (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onClearAll();
              }}
              aria-label="Clear File Shelf"
              title="Clear all items from Shelf"
              className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full border border-island-chip-border bg-island-chip text-island-ink-muted transition-colors hover:border-status-error-border hover:text-status-error"
            >
              <Trash className="h-3 w-3" />
            </button>
          )}
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onTogglePin();
            }}
            aria-label={pinned ? "Unpin and collapse Island" : "Pin Island open"}
            title={pinned ? "Unpin and collapse" : "Pin open"}
            className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full border border-island-chip-border bg-island-chip text-island-ink-muted transition-colors hover:border-island-border hover:text-island-ink"
          >
            {pinned ? <PushPinSlash className="h-3 w-3" /> : <PushPin className="h-3 w-3" />}
          </button>
        </div>
      </div>

      {/* Shelf item list / drop zone */}
      <div
        data-island-scrollable="true"
        className="min-h-0 flex-1 overflow-y-auto pr-0.5"
      >
        {items.length === 0 ? (
          <div className="flex h-full min-h-[78px] flex-col items-center justify-center rounded-xl border border-dashed border-island-chip-border bg-island-chip px-3 text-center">
            <span className="text-[11.5px] font-medium text-island-ink-secondary">
              {tx(
                "Drop files, images, or press Ctrl+V",
                "Thả tệp, ảnh vào đây hoặc nhấn Ctrl+V",
              )}
            </span>
            <span className="mt-0.5 text-[11px] text-island-ink-faint">
              {tx(
                "Hold items here, compress, or drag straight into Zalo / Discord / Gmail",
                "Giữ tạm tệp, nén nhanh hoặc kéo thả thẳng vào Zalo / Discord / Gmail",
              )}
            </span>
          </div>
        ) : (
          <ul className="space-y-1">
            {items.map((item) => (
              <li
                key={item.id}
                data-testid="shelf-item-row"
                onMouseDown={(event) => {
                  if (event.button !== 0) return;
                  const target = event.target as HTMLElement;
                  if (target.closest("button")) return;
                  event.stopPropagation();
                  onDragItems([item.id]);
                }}
                title="Drag out into Zalo, Discord, Gmail, or Explorer"
                className="group flex cursor-grab items-center justify-between gap-2 rounded-xl border border-island-chip-border bg-island-chip px-2 py-1.5 transition-colors hover:border-island-sky/45 hover:bg-island-sky-soft active:cursor-grabbing"
              >
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  <DotsSixVertical className="h-3 w-3 shrink-0 text-island-ink-faint group-hover:text-island-sky" />
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-island-chip-hover">
                    <ShelfKindIcon kind={item.kind} />
                  </span>
                  <div className="min-w-0 flex-1 leading-tight">
                    <div className="truncate text-[11.5px] font-medium text-island-ink">
                      {item.name}
                    </div>
                    <div className="truncate text-[11px] tabular-nums text-island-ink-muted">
                      {item.kind === "folder"
                        ? tx(
                            `Folder · ${formatBytes(item.sizeBytes)}`,
                            `Thư mục · ${formatBytes(item.sizeBytes)}`,
                          )
                        : item.textPreview
                          ? item.textPreview
                          : formatBytes(item.sizeBytes)}
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      void handleCopyClick(item.id);
                    }}
                    aria-label={`Copy ${item.name}`}
                    title="Copy to Clipboard (Ctrl+V in Zalo/Discord)"
                    className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-lg border border-island-chip-border bg-island-chip text-island-ink-muted transition-colors hover:border-island-sky/45 hover:text-island-sky"
                  >
                    {copiedId === item.id ? (
                      <Check className="h-3 w-3 text-island-ready" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                  </button>
                  {!item.isTemp && (
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        onOpenFolder(item.id);
                      }}
                      aria-label={`Reveal ${item.name}`}
                      title="Show in Explorer"
                      className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-lg border border-island-chip-border bg-island-chip text-island-ink-muted transition-colors hover:border-island-border hover:text-island-ink"
                    >
                      <FolderOpen className="h-3 w-3" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      onRemoveItem(item.id);
                    }}
                    aria-label={`Remove ${item.name}`}
                    title="Remove from Shelf"
                    className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-lg border border-island-chip-border bg-island-chip text-island-ink-muted transition-colors hover:border-status-error-border hover:text-status-error"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Quick Convert & Compress bar */}
      {isConverting && convertProgress ? (
        <div
          data-testid="shelf-convert-progress"
          className="space-y-1 rounded-xl border border-island-sky/35 bg-island-sky-soft px-2.5 py-1.5"
        >
          <div className="flex items-center justify-between text-[11px] font-medium text-island-ink">
            <span className="inline-flex items-center gap-1.5 truncate">
              <CircleNotch className="h-3 w-3 shrink-0 animate-spin text-island-sky" />
              <span className="truncate">{convertProgress.label}</span>
            </span>
            <span className="tabular-nums text-island-sky">
              {Math.round(convertProgress.percent)}%
            </span>
          </div>
          <div className="h-1 w-full overflow-hidden rounded-full bg-island-track">
            <div
              className="h-full rounded-full bg-island-sky transition-[width] duration-200"
              style={{ width: `${Math.min(100, Math.max(4, convertProgress.percent))}%` }}
            />
          </div>
        </div>
      ) : ffmpegMissing ? (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-island-sunset/35 bg-island-sunset-soft px-2.5 py-1.5 text-[11px]">
          <span className="truncate text-island-sunset">
            {tx(
              "FFmpeg required for video/image convert",
              "Cần FFmpeg để chuyển đổi video/ảnh",
            )}
          </span>
          <button
            type="button"
            disabled={installingFfmpeg}
            onClick={(event) => {
              event.stopPropagation();
              onInstallFfmpeg();
            }}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg bg-island-cta px-2 py-1 text-[11px] font-semibold text-island-cta-ink transition-colors hover:bg-island-cta-hover disabled:opacity-60"
          >
            {installingFfmpeg ? (
              <CircleNotch className="h-3 w-3 animate-spin" />
            ) : (
              <DownloadSimple className="h-3 w-3" />
            )}
            <span>
              {installingFfmpeg
                ? tx("Installing…", "Đang cài…")
                : tx("Install FFmpeg", "Cài FFmpeg")}
            </span>
          </button>
        </div>
      ) : quickActions.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {quickActions.map((qa) => (
            <button
              key={qa.action}
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onConvert(qa.targetIds, qa.action);
              }}
              className="cursor-pointer rounded-lg border border-island-chip-border bg-island-chip px-2 py-1 text-[11px] font-medium text-island-ink transition-colors hover:border-island-sky/55 hover:bg-island-sky-soft hover:text-island-sky"
            >
              {qa.label}
            </button>
          ))}
        </div>
      ) : null}

      {/* System Glance footer */}
      <SystemGlanceStrip
        glance={glance}
        boosting={boosting}
        onBoost={onBoost}
        onOpenProcesses={onOpenProcesses}
      />
    </div>
  );
}
