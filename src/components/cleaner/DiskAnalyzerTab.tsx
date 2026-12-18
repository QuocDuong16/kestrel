import {
  ArrowLeft,
  ArrowRight,
  CaretDown,
  CaretRight,
  ChartPieSlice,
  CheckCircle,
  CircleNotch,
  Columns,
  CopySimple,
  DownloadSimple,
  File,
  Folder,
  FolderOpen,
  HardDrive,
  Lightning,
  ListBullets,
  LockSimple,
  MagnifyingGlass,
  Rows,
  SquaresFour,
  Trash,
  WarningCircle,
  X,
} from "@phosphor-icons/react";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";

import { formatBytes } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import type {
  DiskChildrenPage,
  DiskNodeItem,
  DiskScanProgressEvent,
  DiskScanSummary,
  DiskTrashResult,
  DriveVolumeInfo,
  DuplicateProgressEvent,
  DuplicateScanResult,
  FileCategory,
  TreemapRect,
} from "../../lib/tauri";
import { CATEGORY_PALETTE, DiskTreemapCanvas } from "./DiskTreemapCanvas";

export type DiskViewMode = "tree" | "files" | "types" | "duplicates";
export type DiskSortKey = "size" | "files" | "name" | "modified";

interface DiskAnalyzerTabProps {
  volumes: DriveVolumeInfo[];
  selectedTarget: string;
  summary: DiskScanSummary | null;
  childrenPage: DiskChildrenPage | null;
  inlineChildrenMap: Record<number, DiskNodeItem[]>;
  expandingNodeId: number | null;
  treemapRects: TreemapRect[];
  searchResults: DiskNodeItem[];
  searchQuery: string;
  searchMinMb: number;
  searchOlderDays: number;
  searchCategory: FileCategory | null;
  searchExtension: string | null;
  dupResult: DuplicateScanResult | null;
  dupScanning: boolean;
  dupProgress: DuplicateProgressEvent | null;
  dupMinMb: number;
  viewMode: DiskViewMode;
  sortBy: DiskSortKey;
  scanning: boolean;
  trashing: boolean;
  exportingCsv: boolean;
  csvExportNote: string | null;
  progress: DiskScanProgressEvent | null;
  trashResult: DiskTrashResult | null;
  onSelectTarget: (path: string) => void;
  onPickFolder: () => void;
  onScan: (target?: string) => void;
  onCancelScan: () => void;
  onChangeViewMode: (mode: DiskViewMode) => void;
  onChangeSortBy: (sort: DiskSortKey) => void;
  onNavigateFolder: (nodeId: number) => void;
  onToggleExpandInline: (nodeId: number) => void;
  onSearchQueryChange: (q: string) => void;
  onSearchMinMbChange: (mb: number) => void;
  onSearchOlderDaysChange: (days: number) => void;
  onFilterByCategory: (cat: FileCategory | null) => void;
  onFilterByExtension: (ext: string | null) => void;
  onChangeDupMinMb: (mb: number) => void;
  onScanDuplicates: (minMbOverride?: number) => void;
  onExportCsv: () => void;
  onDismissCsvNote: () => void;
  onRevealPath: (path: string) => void;
  onTrashPaths: (paths: string[]) => void;
  onDismissTrashResult: () => void;
  onClearCache: () => void;
}

const SIZE_THRESHOLDS = [
  { mb: 0, labelEn: "All sizes", labelVi: "Mọi cỡ" },
  { mb: 100, labelEn: "100 MB+", labelVi: "100 MB+" },
  { mb: 500, labelEn: "500 MB+", labelVi: "500 MB+" },
  { mb: 1024, labelEn: "1 GB+", labelVi: "1 GB+" },
];

const AGE_FILTERS = [
  { days: 0, labelEn: "Any age", labelVi: "Mọi thời gian" },
  { days: 30, labelEn: "> 30d", labelVi: "> 30 ngày" },
  { days: 180, labelEn: "> 6m", labelVi: "> 6 tháng" },
  { days: 365, labelEn: "> 1y", labelVi: "> 1 năm" },
];

const DUP_THRESHOLDS = [
  { mb: 1, label: "1 MB+" },
  { mb: 10, label: "10 MB+" },
  { mb: 100, label: "100 MB+" },
];

function categoryLabel(
  cat: FileCategory,
  tx: (en: string, vi: string) => string,
): string {
  switch (cat) {
    case "folder":
      return tx("Folders", "Thư mục");
    case "video":
      return tx("Video", "Video");
    case "disk_image":
      return tx("Disk Images / ISO", "Ảnh đĩa / ISO");
    case "archive":
      return tx("Archives", "Tệp nén");
    case "app_binary":
      return tx("Apps & Games", "Ứng dụng & Game");
    case "code":
      return tx("Code & Build", "Mã nguồn & Build");
    case "image":
      return tx("Images", "Hình ảnh");
    case "audio":
      return tx("Audio", "Âm thanh");
    case "document":
      return tx("Documents", "Tài liệu");
    case "system":
      return tx("System", "Hệ thống");
    default:
      return tx("Other", "Khác");
  }
}

export function DiskAnalyzerTab({
  volumes,
  selectedTarget,
  summary,
  childrenPage,
  inlineChildrenMap,
  expandingNodeId,
  treemapRects,
  searchResults,
  searchQuery,
  searchMinMb,
  searchOlderDays,
  searchCategory,
  searchExtension,
  dupResult,
  dupScanning,
  dupProgress,
  dupMinMb,
  viewMode,
  sortBy,
  scanning,
  trashing,
  exportingCsv,
  csvExportNote,
  progress,
  trashResult,
  onSelectTarget,
  onPickFolder,
  onScan,
  onCancelScan,
  onChangeViewMode,
  onChangeSortBy,
  onNavigateFolder,
  onToggleExpandInline,
  onSearchQueryChange,
  onSearchMinMbChange,
  onSearchOlderDaysChange,
  onFilterByCategory,
  onFilterByExtension,
  onChangeDupMinMb,
  onScanDuplicates,
  onExportCsv,
  onDismissCsvNote,
  onRevealPath,
  onTrashPaths,
  onDismissTrashResult,
  onClearCache,
}: DiskAnalyzerTabProps) {
  const { tx } = useI18n();
  const [selectedNodeId, setSelectedNodeId] = useState<number | null>(null);
  const [confirmTrashPath, setConfirmTrashPath] = useState<string | null>(null);
  const [showTreemap, setShowTreemap] = useState(true);
  const [splitLayout, setSplitLayout] = useState<"stack" | "side">("stack");
  const [selectedFilePaths, setSelectedFilePaths] = useState<Set<string>>(
    () => new Set(),
  );
  const [selectedDupPaths, setSelectedDupPaths] = useState<Set<string>>(
    () => new Set(),
  );
  const treeListRef = useRef<HTMLUListElement | null>(null);

  useEffect(() => {
    if (!confirmTrashPath) return;
    const timer = window.setTimeout(() => setConfirmTrashPath(null), 4000);
    return () => window.clearTimeout(timer);
  }, [confirmTrashPath]);

  // Always reset tree scroll to top when switching folders or sort order so the heaviest items are immediately visible.
  const currentParentId = childrenPage?.parent.id ?? null;
  useEffect(() => {
    if (treeListRef.current) {
      treeListRef.current.scrollTop = 0;
    }
  }, [currentParentId, sortBy]);

  const selectedSearchBytes = useMemo(
    () =>
      searchResults
        .filter((f) => selectedFilePaths.has(f.fullPath))
        .reduce((sum, f) => sum + f.allocatedBytes, 0),
    [searchResults, selectedFilePaths],
  );

  const selectedDupBytes = useMemo(() => {
    if (!dupResult) return 0;
    let total = 0;
    for (const group of dupResult.groups) {
      for (const f of group.files) {
        if (selectedDupPaths.has(f.fullPath)) {
          total += group.sizeBytes;
        }
      }
    }
    return total;
  }, [dupResult, selectedDupPaths]);

  const allCopiesSelectedGroupCount = useMemo(() => {
    if (!dupResult) return 0;
    return dupResult.groups.filter(
      (group) =>
        group.files.length > 0 &&
        group.files.every((f) => selectedDupPaths.has(f.fullPath)),
    ).length;
  }, [dupResult, selectedDupPaths]);

  const toggleFilePath = (path: string) => {
    setSelectedFilePaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const toggleDupPath = (path: string) => {
    setSelectedDupPaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const handleSelectExtraDuplicates = () => {
    if (!dupResult) return;
    const extras = new Set<string>();
    for (const group of dupResult.groups) {
      for (const f of group.files) {
        if (!f.recommendedKeep) {
          extras.add(f.fullPath);
        }
      }
    }
    setSelectedDupPaths(extras);
  };

  const handleBatchTrashSelected = () => {
    const paths = Array.from(selectedFilePaths);
    if (paths.length === 0) return;
    onTrashPaths(paths);
    setSelectedFilePaths(new Set());
  };

  const handleTrashSelectedDuplicates = () => {
    const paths = Array.from(selectedDupPaths);
    if (paths.length === 0) return;
    onTrashPaths(paths);
    setSelectedDupPaths(new Set());
  };

  const handleSelectTreemapRect = (rect: TreemapRect) => {
    setSelectedNodeId(rect.nodeId);
  };

  const handleZoomTreemapRect = (rect: TreemapRect) => {
    if (rect.isDir) {
      setSelectedNodeId(null);
      onNavigateFolder(rect.nodeId);
    }
  };

  const breadcrumbs = childrenPage?.breadcrumbs ?? [];
  const parentCrumb =
    breadcrumbs.length >= 2 ? breadcrumbs[breadcrumbs.length - 2] : null;
  const isCustomFolder =
    Boolean(selectedTarget) &&
    !volumes.some(
      (v) => v.rootPath.toLowerCase() === selectedTarget.toLowerCase(),
    );

  const renderTreeRows = (items: DiskNodeItem[], depth: number) =>
    items.map((item) => {
      const isSelected = item.id === selectedNodeId;
      const swatch = (
        CATEGORY_PALETTE[item.category] ?? CATEGORY_PALETTE.other
      ).swatch;
      const expandedKids = inlineChildrenMap[item.id];
      const isExpanded = Array.isArray(expandedKids);
      const isExpanding = expandingNodeId === item.id;
      const indentPx = Math.min(depth, 4) * 16;

      return (
        <Fragment key={`${depth}-${item.id}`}>
          <li
            tabIndex={0}
            onClick={() => setSelectedNodeId(item.id)}
            onDoubleClick={() => {
              if (item.isDir) {
                setSelectedNodeId(null);
                onNavigateFolder(item.id);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && item.isDir) {
                e.preventDefault();
                setSelectedNodeId(null);
                onNavigateFolder(item.id);
              } else if (e.key === "ArrowRight" && item.isDir && depth < 4 && !isExpanded) {
                e.preventDefault();
                onToggleExpandInline(item.id);
              } else if (e.key === "ArrowLeft" && item.isDir && isExpanded) {
                e.preventDefault();
                onToggleExpandInline(item.id);
              } else if (e.key === " ") {
                e.preventDefault();
                setSelectedNodeId(item.id);
              }
            }}
            className={`group grid cursor-pointer grid-cols-[minmax(0,1fr)_104px_86px_58px_104px] items-center gap-2 px-3 py-1.5 text-xs transition-colors ${
              isSelected ? "bg-sky-soft/65" : "hover:bg-row-hover"
            }`}
          >
            <div
              className="flex min-w-0 items-center gap-1.5"
              style={{ paddingLeft: indentPx }}
            >
              {item.isDir && depth < 4 ? (
                <button
                  type="button"
                  data-testid={`disk-expand-${item.id}`}
                  aria-label={
                    isExpanded
                      ? tx("Collapse folder", "Thu gọn thư mục")
                      : tx("Expand folder", "Mở rộng thư mục")
                  }
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleExpandInline(item.id);
                  }}
                  className="flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded text-ink-muted hover:bg-subtle hover:text-ink"
                >
                  {isExpanding ? (
                    <CircleNotch className="h-3 w-3 animate-spin" />
                  ) : isExpanded ? (
                    <CaretDown className="h-3 w-3" weight="bold" />
                  ) : (
                    <CaretRight className="h-3 w-3" weight="bold" />
                  )}
                </button>
              ) : (
                <span className="inline-block w-5 shrink-0" />
              )}

              {item.isDir ? (
                <Folder
                  className="h-4 w-4 shrink-0 text-sky-text"
                  weight="duotone"
                />
              ) : (
                <File
                  className="h-4 w-4 shrink-0 text-ink-muted"
                  weight="duotone"
                />
              )}
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ backgroundColor: swatch }}
              />
              <span className="truncate font-medium text-ink">{item.name}</span>
              {item.protected && (
                <span
                  title={tx(
                    "Protected Windows system path",
                    "Đường dẫn hệ thống Windows được bảo vệ",
                  )}
                  className="inline-flex shrink-0 items-center gap-0.5 rounded bg-sunset-soft px-1.5 py-0.5 text-[11px] font-medium text-sunset-text"
                >
                  <LockSimple className="h-2.5 w-2.5" />
                  {tx("System", "Hệ thống")}
                </span>
              )}
              {item.isHardlinkDup && (
                <span
                  title={tx(
                    "Shared NTFS link — already counted once elsewhere on disk",
                    "Liên kết tệp dùng chung — chỉ chiếm dung lượng thật một lần trên ổ đĩa",
                  )}
                  className="shrink-0 rounded bg-recessed px-1.5 py-0.5 text-[11px] text-ink-muted"
                >
                  {tx("Linked", "Liên kết")}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-recessed">
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${Math.max(2, Math.min(100, item.percentOfParent))}%`,
                    backgroundColor: swatch,
                  }}
                />
              </div>
              <span className="w-10 text-right font-mono text-[11px] tabular-nums text-ink-secondary">
                {item.percentOfParent.toFixed(1)}%
              </span>
            </div>

            <span className="text-right font-mono text-[11.5px] font-semibold tabular-nums text-ink">
              {formatBytes(item.allocatedBytes)}
            </span>

            <span className="text-right font-mono text-[11px] tabular-nums text-ink-muted">
              {item.isDir ? item.fileCount.toLocaleString() : "—"}
            </span>

            <div className="flex items-center justify-end gap-1">
              {item.isDir && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelectedNodeId(null);
                    onNavigateFolder(item.id);
                  }}
                  title={tx("Open folder in view & map", "Mở sâu thư mục này")}
                  aria-label={tx(`Open ${item.name}`, `Mở ${item.name}`)}
                  className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md border border-border-subtle bg-subtle text-sky-text hover:border-sky-accent/50"
                >
                  <ArrowRight className="h-3 w-3" weight="bold" />
                </button>
              )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onRevealPath(item.fullPath);
                }}
                title={tx("Open in File Explorer", "Mở trong File Explorer")}
                aria-label={tx(`Reveal ${item.name} in Explorer`, `Mở ${item.name} trong Explorer`)}
                className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md border border-border-subtle bg-subtle text-ink-secondary hover:text-ink"
              >
                <FolderOpen className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                disabled={item.protected || trashing}
                onClick={(e) => {
                  e.stopPropagation();
                  if (confirmTrashPath !== item.fullPath) {
                    setConfirmTrashPath(item.fullPath);
                    return;
                  }
                  setConfirmTrashPath(null);
                  onTrashPaths([item.fullPath]);
                }}
                title={
                  item.protected
                    ? tx(
                        "Protected system path cannot be deleted",
                        "Đường dẫn hệ thống được bảo vệ, không thể xóa",
                      )
                    : confirmTrashPath === item.fullPath
                      ? tx(
                          "Click again to move to Recycle Bin",
                          "Bấm lại để chuyển vào Thùng rác",
                        )
                      : tx("Move to Recycle Bin", "Chuyển vào Thùng rác")
                }
                aria-label={
                  confirmTrashPath === item.fullPath
                    ? tx(`Confirm move ${item.name} to Recycle Bin`, `Xác nhận xóa ${item.name}`)
                    : tx(`Move ${item.name} to Recycle Bin`, `Chuyển ${item.name} vào Thùng rác`)
                }
                className={`inline-flex h-6 cursor-pointer items-center justify-center rounded-md border transition-colors disabled:cursor-not-allowed disabled:opacity-30 ${
                  confirmTrashPath === item.fullPath
                    ? "border-status-error-cta bg-status-error-cta px-1.5 text-[11px] font-semibold text-status-error-cta-ink hover:bg-status-error-cta-hover"
                    : "w-6 border-border-subtle bg-subtle text-status-error hover:bg-status-error-soft"
                }`}
              >
                {confirmTrashPath === item.fullPath ? (
                  <span>{tx("Trash?", "Xóa?")}</span>
                ) : (
                  <Trash className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
          </li>
          {isExpanded &&
            expandedKids.length > 0 &&
            renderTreeRows(expandedKids, depth + 1)}
        </Fragment>
      );
    });

  return (
    <div className="flex flex-col gap-2.5" data-testid="disk-analyzer-tab">
      {/* Unified compact 1-row control bar (scales cleanly for 1..12 drives!) */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-subtle bg-panel px-3 py-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <div className="relative flex items-center">
            <HardDrive
              className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-sky-text"
              weight="duotone"
            />
            <select
              data-testid="disk-volume-select"
              aria-label={tx("Select drive to analyze", "Chọn ổ đĩa để phân tích")}
              disabled={scanning}
              value={isCustomFolder ? "__custom__" : selectedTarget}
              onChange={(e) => {
                if (e.target.value !== "__custom__") {
                  onSelectTarget(e.target.value);
                }
              }}
              className="h-8 max-w-xs cursor-pointer rounded-lg border border-border-subtle bg-recessed pr-7 pl-8 text-xs font-medium text-ink transition-colors hover:border-border-strong focus:border-sky-accent disabled:opacity-50"
            >
              {volumes.map((vol) => (
                <option key={vol.rootPath} value={vol.rootPath}>
                  {vol.driveLetter}
                  {vol.label ? ` ${vol.label}` : ""} ·{" "}
                  {vol.filesystem || "DISK"} · {Math.round(vol.usedPercent)}% (
                  {formatBytes(vol.usedBytes)} / {formatBytes(vol.totalBytes)})
                </option>
              ))}
              {isCustomFolder && (
                <option value="__custom__">
                  {tx("Folder:", "Thư mục:")} {selectedTarget}
                </option>
              )}
            </select>
          </div>

          <button
            type="button"
            disabled={scanning}
            onClick={onPickFolder}
            title={tx("Analyze a specific folder", "Chọn 1 thư mục cụ thể để phân tích")}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border-subtle bg-subtle px-2.5 text-xs font-medium text-ink-secondary transition-colors hover:border-border-strong hover:text-ink disabled:opacity-50"
          >
            <FolderOpen className="h-3.5 w-3.5" />
            <span>{tx("Folder...", "Thư mục...")}</span>
          </button>

          {scanning ? (
            <button
              type="button"
              onClick={onCancelScan}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-status-error/40 bg-status-error-soft px-3 text-xs font-semibold text-status-error transition-opacity hover:opacity-90"
            >
              <X className="h-3.5 w-3.5" />
              <span>{tx("Cancel", "Hủy")}</span>
            </button>
          ) : (
            <button
              type="button"
              data-testid="disk-scan-now-btn"
              onClick={() => onScan()}
              disabled={!selectedTarget || trashing}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-cta px-3.5 text-xs font-semibold text-cta-ink transition-colors hover:bg-cta-hover disabled:opacity-50"
            >
              <Lightning className="h-3.5 w-3.5" weight="fill" />
              <span>
                {summary &&
                summary.rootPath.toLowerCase() === selectedTarget.toLowerCase()
                  ? tx("Rescan", "Quét lại")
                  : tx("Analyze", "Phân tích")}
              </span>
            </button>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {summary && (
            <button
              type="button"
              data-testid="disk-export-csv-btn"
              disabled={exportingCsv}
              onClick={onExportCsv}
              title={tx(
                "Export report as Excel-ready CSV",
                "Xuất báo cáo CSV mở bằng Excel",
              )}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border-subtle bg-subtle px-2.5 text-xs font-medium text-ink-secondary transition-colors hover:border-border-strong hover:text-ink disabled:opacity-50"
            >
              <DownloadSimple className="h-3.5 w-3.5" />
              <span>{tx("CSV", "Xuất CSV")}</span>
            </button>
          )}
        </div>
      </div>

      {/* Live scan progress */}
      {scanning && (
        <div className="flex flex-col gap-1.5 rounded-xl border border-sky-accent/30 bg-sky-soft/40 px-3.5 py-2.5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 font-medium text-ink">
              <CircleNotch className="h-3.5 w-3.5 animate-spin text-sky-text" />
              <span>
                {progress?.detail ||
                  tx(
                    "Scanning drive directory index...",
                    "Đang quét nhanh cấu trúc ổ đĩa...",
                  )}
              </span>
            </div>
            <span className="font-mono text-[11px] font-semibold tabular-nums text-sky-text">
              {progress ? `${progress.percent}%` : "..."}
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-recessed">
            <div
              className="h-full rounded-full bg-sky-accent transition-all duration-200"
              style={{ width: `${Math.max(8, progress?.percent ?? 15)}%` }}
            />
          </div>
        </div>
      )}

      {/* Trash confirmation banner */}
      {trashResult && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center justify-between gap-3 rounded-xl border border-status-ready-border bg-status-ready-soft px-3.5 py-2 text-xs text-ink"
        >
          <div className="flex items-center gap-2 font-medium text-status-ready">
            <CheckCircle className="h-4 w-4 shrink-0" weight="fill" />
            <span>
              {tx(
                `Moved ${trashResult.trashedPaths.length} item(s) (${formatBytes(trashResult.freedBytes)}) to the Recycle Bin. You can restore them from Recycle Bin anytime.`,
                `Đã chuyển ${trashResult.trashedPaths.length} mục (${formatBytes(trashResult.freedBytes)}) vào Thùng rác. Bạn có thể khôi phục lại từ Thùng rác bất cứ lúc nào.`,
              )}
              {trashResult.failedPaths.length > 0 &&
                ` · ${tx(
                  `${trashResult.failedPaths.length} skipped`,
                  `bỏ qua ${trashResult.failedPaths.length} mục`,
                )}`}
            </span>
          </div>
          <button
            type="button"
            onClick={onDismissTrashResult}
            aria-label={tx("Dismiss", "Đóng")}
            className="shrink-0 cursor-pointer text-ink-muted hover:text-ink"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* CSV export confirmation banner */}
      {csvExportNote && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center justify-between gap-3 rounded-xl border border-sky-accent/35 bg-sky-soft/45 px-3.5 py-2 text-xs text-ink"
        >
          <span className="truncate font-medium">
            {tx(`Exported CSV: ${csvExportNote}`, `Đã xuất CSV: ${csvExportNote}`)}
          </span>
          <button
            type="button"
            onClick={onDismissCsvNote}
            aria-label={tx("Dismiss", "Đóng")}
            className="cursor-pointer text-ink-muted hover:text-ink"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Fallback notice if user declined UAC */}
      {summary?.fallbackReason && (
        <div className="flex items-center gap-2 rounded-xl border border-sunset-accent/40 bg-sunset-soft px-3.5 py-2 text-xs text-ink-secondary">
          <WarningCircle className="h-4 w-4 shrink-0 text-sunset-text" />
          <span>{summary.fallbackReason}</span>
        </div>
      )}

      {/* Empty pre-scan hero */}
      {!summary && !scanning ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-border-subtle bg-panel px-6 py-12 text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-sky-accent/30 bg-sky-soft text-sky-text">
            <ChartPieSlice className="h-5 w-5" weight="duotone" />
          </div>
          <div className="max-w-md">
            <h3 className="text-sm font-semibold text-ink">
              {tx("Disk Space Analyzer", "Phân tích dung lượng ổ đĩa")}
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-ink-muted">
              {tx(
                "Maps an entire drive in seconds, visualizes your largest folders, and finds exact duplicate files you can safely recycle.",
                "Quét trọn ổ đĩa chỉ trong vài giây, trực quan hóa các thư mục chiếm dung lượng lớn nhất và tìm chính xác tệp trùng lặp để dọn an toàn.",
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onScan()}
            disabled={!selectedTarget}
            className="mt-1 inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-cta px-4 text-xs font-semibold text-cta-ink transition-colors hover:bg-cta-hover disabled:opacity-50"
          >
            <Lightning className="h-3.5 w-3.5" weight="fill" />
            <span>
              {tx(
                `Analyze ${selectedTarget || "Drive"}`,
                `Phân tích ${selectedTarget || "ổ đĩa"}`,
              )}
            </span>
          </button>
        </div>
      ) : null}

      {/* Main analysis workspace */}
      {summary && (
        <>
          {/* Single sleek row: 4 Mode Tabs on left + compact telemetry on right */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
            <div
              role="tablist"
              aria-label={tx("Disk analyzer view", "Chế độ xem phân tích đĩa")}
              className="inline-flex flex-wrap rounded-lg border border-border-subtle bg-recessed p-0.5"
            >
              <button
                type="button"
                role="tab"
                data-testid="disk-mode-tree"
                aria-selected={viewMode === "tree"}
                onClick={() => onChangeViewMode("tree")}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  viewMode === "tree"
                    ? "bg-panel text-ink shadow-xs"
                    : "text-ink-muted hover:text-ink"
                }`}
              >
                <SquaresFour className="h-3.5 w-3.5" />
                <span>{tx("Tree & Map", "Cây & Bản đồ")}</span>
              </button>
              <button
                type="button"
                role="tab"
                data-testid="disk-mode-files"
                aria-selected={viewMode === "files"}
                onClick={() => onChangeViewMode("files")}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  viewMode === "files"
                    ? "bg-panel text-ink shadow-xs"
                    : "text-ink-muted hover:text-ink"
                }`}
              >
                <ListBullets className="h-3.5 w-3.5" />
                <span>{tx("Top Files", "Tệp lớn nhất")}</span>
              </button>
              <button
                type="button"
                role="tab"
                data-testid="disk-mode-types"
                aria-selected={viewMode === "types"}
                onClick={() => onChangeViewMode("types")}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  viewMode === "types"
                    ? "bg-panel text-ink shadow-xs"
                    : "text-ink-muted hover:text-ink"
                }`}
              >
                <ChartPieSlice className="h-3.5 w-3.5" />
                <span>{tx("File Types", "Loại tệp")}</span>
              </button>
              <button
                type="button"
                role="tab"
                data-testid="disk-mode-duplicates"
                aria-selected={viewMode === "duplicates"}
                onClick={() => onChangeViewMode("duplicates")}
                className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  viewMode === "duplicates"
                    ? "bg-panel text-ink shadow-xs"
                    : "text-ink-muted hover:text-ink"
                }`}
              >
                <CopySimple className="h-3.5 w-3.5" />
                <span>{tx("Duplicates", "Trùng lặp")}</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-[11.5px]">
              <span className="inline-flex items-center gap-1 rounded-md border border-sky-accent/30 bg-sky-soft px-1.5 py-0.5 font-mono text-[11px] font-semibold text-sky-text">
                <Lightning className="h-3 w-3" weight="fill" />
                {summary.engine === "ntfs_mft"
                  ? "NTFS $MFT"
                  : tx("Parallel", "Song song")}
              </span>
              <span className="font-mono font-semibold tabular-nums text-ink">
                {formatBytes(summary.totalAllocatedBytes)}
              </span>
              <span className="text-ink-muted">·</span>
              <span className="text-ink-secondary tabular-nums">
                {summary.totalFiles.toLocaleString()} {tx("files", "tệp")}
              </span>
              <span className="text-ink-muted">·</span>
              <span className="font-mono text-[11px] tabular-nums text-ink-muted">
                {(summary.elapsedMs / 1000).toFixed(2)}s
              </span>
              <button
                type="button"
                onClick={onClearCache}
                title={tx(
                  "Clear scan & release RAM",
                  "Đóng kết quả & giải phóng RAM",
                )}
                aria-label={tx("Release RAM", "Giải phóng RAM")}
                className="ml-0.5 flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-ink-muted transition-colors hover:bg-subtle hover:text-ink"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* VIEW 1: INTEGRATED TREE + INTERACTIVE TREEMAP WORKBENCH */}
          {viewMode === "tree" && childrenPage && (
            <div
              className={
                showTreemap && splitLayout === "side"
                  ? "grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]"
                  : "flex flex-col gap-3"
              }
            >
              {/* Folder/File Tree Card with integrated Breadcrumb + Sort header */}
              <div className="flex flex-col overflow-hidden rounded-xl border border-border-subtle bg-panel">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-recessed/50 px-3 py-2">
                  <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto text-xs">
                    {parentCrumb && (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedNodeId(null);
                          onNavigateFolder(parentCrumb.nodeId);
                        }}
                        title={tx("Up one folder", "Lên thư mục cha")}
                        className="mr-1 flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-md border border-border-subtle bg-subtle text-ink-secondary hover:text-ink"
                      >
                        <ArrowLeft className="h-3.5 w-3.5" />
                      </button>
                    )}
                    {breadcrumbs.map((crumb, idx) => {
                      const isLast = idx === breadcrumbs.length - 1;
                      return (
                        <div
                          key={crumb.nodeId}
                          className="flex shrink-0 items-center gap-1"
                        >
                          {idx > 0 && <span className="text-ink-muted">/</span>}
                          <button
                            type="button"
                            disabled={isLast}
                            onClick={() => {
                              setSelectedNodeId(null);
                              onNavigateFolder(crumb.nodeId);
                            }}
                            className={`cursor-pointer rounded px-1.5 py-0.5 font-mono text-[11.5px] transition-colors ${
                              isLast
                                ? "font-semibold text-ink"
                                : "text-ink-secondary hover:bg-subtle hover:text-ink"
                            }`}
                          >
                            {crumb.name}
                          </button>
                        </div>
                      );
                    })}
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5 text-xs">
                    <select
                      aria-label={tx("Sort items by", "Sắp xếp theo")}
                      value={sortBy}
                      onChange={(e) =>
                        onChangeSortBy(e.target.value as DiskSortKey)
                      }
                      className="h-7 cursor-pointer rounded-lg border border-border-subtle bg-panel px-2 text-[11px] text-ink outline-none focus:border-sky-accent"
                    >
                      <option value="size">
                        {tx("Sort: Largest", "Sắp xếp: Dung lượng")}
                      </option>
                      <option value="files">
                        {tx("Sort: Files", "Sắp xếp: Số tệp")}
                      </option>
                      <option value="name">
                        {tx("Sort: Name", "Sắp xếp: Tên")}
                      </option>
                      <option value="modified">
                        {tx("Sort: Modified", "Sắp xếp: Ngày sửa")}
                      </option>
                    </select>
                    {showTreemap && (
                      <button
                        type="button"
                        onClick={() =>
                          setSplitLayout((prev) =>
                            prev === "stack" ? "side" : "stack",
                          )
                        }
                        title={
                          splitLayout === "stack"
                            ? tx("Side-by-side split view", "Chia 2 cột trái-phải")
                            : tx("Stacked top-bottom view", "Xếp dọc trên-dưới")
                        }
                        className="hidden h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-border-subtle bg-panel text-ink-secondary transition-colors hover:text-ink lg:inline-flex"
                      >
                        {splitLayout === "stack" ? (
                          <Columns className="h-3.5 w-3.5" />
                        ) : (
                          <Rows className="h-3.5 w-3.5" />
                        )}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowTreemap((prev) => !prev)}
                      className={`h-7 cursor-pointer rounded-lg border px-2 text-[11px] font-medium transition-colors ${
                        showTreemap
                          ? "border-sky-accent/40 bg-sky-soft text-sky-text"
                          : "border-border-subtle bg-panel text-ink-secondary hover:text-ink"
                      }`}
                    >
                      {showTreemap
                        ? tx("Map On", "Bản đồ")
                        : tx("Show Map", "Hiện bản đồ")}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-[minmax(0,1fr)_104px_86px_58px_104px] items-center gap-2 border-b border-border-subtle bg-recessed/30 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
                  <span>{tx("Name", "Tên")}</span>
                  <span>{tx("% Share", "% thư mục")}</span>
                  <span className="text-right">{tx("Size", "Trên đĩa")}</span>
                  <span className="text-right">{tx("Files", "Số tệp")}</span>
                  <span className="text-right">{tx("Actions", "Thao tác")}</span>
                </div>

                <ul
                  ref={treeListRef}
                  className={`divide-y divide-border-subtle overflow-y-auto ${
                    !showTreemap || splitLayout === "side"
                      ? "h-[410px]"
                      : "h-[310px]"
                  }`}
                >
                  {childrenPage.items.length === 0 ? (
                    <li className="px-4 py-10 text-center text-xs text-ink-muted">
                      {tx("This folder is empty.", "Thư mục này trống.")}
                    </li>
                  ) : (
                    renderTreeRows(childrenPage.items, 0)
                  )}
                </ul>
              </div>

              {/* Interactive Cushion Treemap */}
              {showTreemap && (
                <div className="flex flex-col gap-1.5">
                  <DiskTreemapCanvas
                    rects={treemapRects}
                    selectedNodeId={selectedNodeId}
                    height={splitLayout === "side" ? 450 : 250}
                    onSelectRect={handleSelectTreemapRect}
                    onZoomFolder={handleZoomTreemapRect}
                    onRevealPath={onRevealPath}
                    onTrashRect={(rect) => {
                      if (!rect.protected) {
                        onTrashPaths([rect.fullPath]);
                      }
                    }}
                  />
                  <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-ink-muted">
                    <span>
                      {tx(
                        "Double-click block to zoom · Right-click for Explorer / Trash",
                        "Nhấp đúp ô để mở sâu · Chuột phải để mở Explorer / Thùng rác",
                      )}
                    </span>
                    <div className="flex flex-wrap items-center gap-2.5">
                      {summary.categoryBreakdown.slice(0, 6).map((c) => (
                        <span
                          key={c.category}
                          className="inline-flex items-center gap-1"
                        >
                          <span
                            className="h-2 w-2 rounded-full"
                            style={{
                              backgroundColor: (
                                CATEGORY_PALETTE[c.category] ??
                                CATEGORY_PALETTE.other
                              ).swatch,
                            }}
                          />
                          <span>{categoryLabel(c.category, tx)}</span>
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* VIEW 2: TOP FILES & INSTANT SEARCH + MODIFIED AGE FILTER */}
          {viewMode === "files" && (
            <div className="flex flex-col gap-3">
              <div className="flex flex-col gap-2.5 rounded-xl border border-border-subtle bg-panel p-3">
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex min-w-52 flex-1 items-center gap-2 rounded-lg border border-border-subtle bg-recessed px-2.5 py-1.5 transition-colors focus-within:border-sky-accent">
                    <MagnifyingGlass className="h-3.5 w-3.5 shrink-0 text-ink-muted" />
                    <input
                      type="search"
                      data-testid="disk-file-search-input"
                      value={searchQuery}
                      onChange={(e) => onSearchQueryChange(e.target.value)}
                      placeholder={tx(
                        "Instant search (*.mp4, *.iso, cache...)",
                        "Tìm tức thì (*.mp4, *.iso, cache...)",
                      )}
                      className="w-full bg-transparent text-xs text-ink placeholder:text-ink-muted focus:outline-none"
                    />
                    {searchQuery && (
                      <button
                        type="button"
                        onClick={() => onSearchQueryChange("")}
                        className="cursor-pointer text-ink-muted hover:text-ink"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>

                  <button
                    type="button"
                    data-testid="disk-trash-selected-btn"
                    disabled={trashing || selectedFilePaths.size === 0}
                    onClick={handleBatchTrashSelected}
                    className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-cta px-3 text-xs font-semibold text-cta-ink transition-colors hover:bg-cta-hover disabled:opacity-50"
                  >
                    {trashing ? (
                      <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Trash className="h-3.5 w-3.5" />
                    )}
                    <span>
                      {tx(
                        `Move to Recycle Bin (${formatBytes(selectedSearchBytes)})`,
                        `Chuyển vào Thùng rác (${formatBytes(selectedSearchBytes)})`,
                      )}
                    </span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] text-ink-muted">
                      {tx("Size:", "Cỡ:")}
                    </span>
                    {SIZE_THRESHOLDS.map((opt) => (
                      <button
                        key={opt.mb}
                        type="button"
                        onClick={() => onSearchMinMbChange(opt.mb)}
                        className={`h-6 cursor-pointer rounded-md border px-2 text-[11px] font-medium transition-colors ${
                          searchMinMb === opt.mb
                            ? "border-sky-accent bg-sky-soft text-sky-text"
                            : "border-border-subtle bg-recessed text-ink-secondary hover:text-ink"
                        }`}
                      >
                        {tx(opt.labelEn, opt.labelVi)}
                      </button>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] text-ink-muted">
                      {tx("Modified:", "Tuổi tệp:")}
                    </span>
                    {AGE_FILTERS.map((opt) => (
                      <button
                        key={opt.days}
                        type="button"
                        data-testid={`disk-age-filter-${opt.days}`}
                        onClick={() => onSearchOlderDaysChange(opt.days)}
                        className={`h-6 cursor-pointer rounded-md border px-2 text-[11px] font-medium transition-colors ${
                          searchOlderDays === opt.days
                            ? "border-sky-accent bg-sky-soft text-sky-text"
                            : "border-border-subtle bg-recessed text-ink-secondary hover:text-ink"
                        }`}
                      >
                        {tx(opt.labelEn, opt.labelVi)}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {(searchCategory || searchExtension) && (
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="text-ink-muted">
                    {tx("Active filters:", "Đang lọc:")}
                  </span>
                  {searchCategory && (
                    <button
                      type="button"
                      onClick={() => onFilterByCategory(null)}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-sky-accent/40 bg-sky-soft px-2.5 py-0.5 text-[11px] font-medium text-sky-text"
                    >
                      <span>{categoryLabel(searchCategory, tx)}</span>
                      <X className="h-3 w-3" />
                    </button>
                  )}
                  {searchExtension && (
                    <button
                      type="button"
                      onClick={() => onFilterByExtension(null)}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-sky-accent/40 bg-sky-soft px-2.5 py-0.5 font-mono text-[11px] font-medium text-sky-text"
                    >
                      <span>{searchExtension}</span>
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </div>
              )}

              <div className="overflow-hidden rounded-xl border border-border-subtle bg-panel">
                {searchResults.length === 0 ? (
                  <div className="py-10 text-center text-xs text-ink-muted">
                    {tx(
                      "No files match your current search, size, or age filter.",
                      "Không tìm thấy tệp nào khớp với từ khóa, kích thước hoặc bộ lọc tuổi tệp.",
                    )}
                  </div>
                ) : (
                  <ul className="max-h-[430px] divide-y divide-border-subtle overflow-y-auto">
                    {searchResults.map((file) => {
                      const checked = selectedFilePaths.has(file.fullPath);
                      const swatch = (
                        CATEGORY_PALETTE[file.category] ??
                        CATEGORY_PALETTE.other
                      ).swatch;
                      return (
                        <li
                          key={file.id}
                          className="flex items-center justify-between gap-3 px-4 py-2 transition-colors hover:bg-row-hover"
                        >
                          <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-3">
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={file.protected || trashing}
                              onChange={() => toggleFilePath(file.fullPath)}
                              className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer rounded border-border-strong accent-sky-accent disabled:cursor-not-allowed disabled:opacity-40"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className="h-2 w-2 shrink-0 rounded-full"
                                  style={{ backgroundColor: swatch }}
                                />
                                <span className="truncate text-[13px] font-medium text-ink">
                                  {file.name}
                                </span>
                                {file.extension && (
                                  <span className="rounded bg-recessed px-1.5 py-0.5 font-mono text-[11px] uppercase text-ink-secondary">
                                    .{file.extension}
                                  </span>
                                )}
                                {file.protected && (
                                  <span className="inline-flex items-center gap-0.5 rounded bg-sunset-soft px-1.5 py-0.5 text-[11px] font-medium text-sunset-text">
                                    <LockSimple className="h-2.5 w-2.5" />
                                    {tx("System", "Hệ thống")}
                                  </span>
                                )}
                              </div>
                              <p className="mt-0.5 truncate font-mono text-[11px] text-ink-muted">
                                {file.fullPath}
                              </p>
                            </div>
                          </label>

                          <div className="flex shrink-0 items-center gap-2">
                            <span className="font-mono text-xs font-semibold tabular-nums text-ink">
                              {formatBytes(file.allocatedBytes)}
                            </span>
                            <button
                              type="button"
                              onClick={() => onRevealPath(file.fullPath)}
                              title={tx(
                                "Open in File Explorer",
                                "Mở trong File Explorer",
                              )}
                              className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-border-subtle bg-subtle text-ink-secondary hover:text-ink"
                            >
                              <FolderOpen className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </div>
          )}

          {/* VIEW 3: FILE TYPES / EXTENSIONS BREAKDOWN */}
          {viewMode === "types" && (
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
              <div className="rounded-xl border border-border-subtle bg-panel p-3.5">
                <div className="mb-2.5 flex items-center justify-between">
                  <h4 className="text-xs font-semibold text-ink">
                    {tx("By Category", "Theo nhóm tệp")}
                  </h4>
                  <span className="text-[11px] text-ink-muted">
                    {tx("Click to filter files", "Nhấp để lọc tệp")}
                  </span>
                </div>
                <div className="flex flex-col gap-2">
                  {summary.categoryBreakdown.map((cat) => {
                    const swatch = (
                      CATEGORY_PALETTE[cat.category] ?? CATEGORY_PALETTE.other
                    ).swatch;
                    return (
                      <button
                        key={cat.category}
                        type="button"
                        onClick={() => {
                          onFilterByExtension(null);
                          onFilterByCategory(cat.category);
                          onChangeViewMode("files");
                        }}
                        className="flex cursor-pointer flex-col gap-1 rounded-lg border border-transparent p-2 text-left transition-colors hover:border-border-subtle hover:bg-row-hover"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <div className="flex items-center gap-2">
                            <span
                              className="h-2.5 w-2.5 rounded-full"
                              style={{ backgroundColor: swatch }}
                            />
                            <span className="font-medium text-ink">
                              {categoryLabel(cat.category, tx)}
                            </span>
                            <span className="text-[11px] tabular-nums text-ink-muted">
                              ({cat.fileCount.toLocaleString()})
                            </span>
                          </div>
                          <span className="font-mono font-semibold tabular-nums text-ink">
                            {formatBytes(cat.allocatedBytes)}{" "}
                            <span className="font-normal text-ink-muted">
                              ({cat.percent.toFixed(1)}%)
                            </span>
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-recessed">
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${Math.max(2, Math.min(100, cat.percent))}%`,
                              backgroundColor: swatch,
                            }}
                          />
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="overflow-hidden rounded-xl border border-border-subtle bg-panel">
                <div className="flex items-center justify-between border-b border-border-subtle bg-recessed/70 px-3.5 py-2 text-[11px] font-semibold text-ink-muted">
                  <span>
                    {tx("Top Extensions", "Đuôi tệp chiếm nhiều nhất")}
                  </span>
                  <span>{tx("Size · Files", "Dung lượng · Số tệp")}</span>
                </div>
                <ul className="max-h-96 divide-y divide-border-subtle overflow-y-auto">
                  {summary.topExtensions.map((ext) => {
                    const swatch = (
                      CATEGORY_PALETTE[ext.category] ?? CATEGORY_PALETTE.other
                    ).swatch;
                    return (
                      <li key={ext.extension}>
                        <button
                          type="button"
                          onClick={() => {
                            onFilterByCategory(null);
                            onFilterByExtension(ext.extension);
                            onChangeViewMode("files");
                          }}
                          className="flex w-full cursor-pointer items-center justify-between gap-3 px-3.5 py-2 text-xs transition-colors hover:bg-row-hover"
                        >
                          <div className="flex items-center gap-2">
                            <span
                              className="h-2 w-2 rounded-full"
                              style={{ backgroundColor: swatch }}
                            />
                            <span className="font-mono font-semibold text-ink">
                              {ext.extension}
                            </span>
                            <span className="text-[11px] text-ink-muted">
                              {ext.percent.toFixed(1)}%
                            </span>
                          </div>
                          <div className="flex items-center gap-3 font-mono tabular-nums">
                            <span className="font-semibold text-ink">
                              {formatBytes(ext.allocatedBytes)}
                            </span>
                            <span className="w-16 text-right text-[11px] text-ink-muted">
                              {ext.fileCount.toLocaleString()}
                            </span>
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </div>
          )}

          {/* VIEW 4: $MFT + SHA-256 DUPLICATE FILE FINDER */}
          {viewMode === "duplicates" && (
            <div className="flex flex-col gap-3" data-testid="disk-duplicates-view">
              <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-border-subtle bg-panel p-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-medium text-ink-muted">
                    {tx("Minimum file size:", "Kích thước tối thiểu:")}
                  </span>
                  {DUP_THRESHOLDS.map((opt) => (
                    <button
                      key={opt.mb}
                      type="button"
                      disabled={dupScanning}
                      onClick={() => {
                        onChangeDupMinMb(opt.mb);
                        onScanDuplicates(opt.mb);
                      }}
                      className={`h-7 cursor-pointer rounded-lg border px-2.5 text-[11px] font-medium transition-colors disabled:opacity-50 ${
                        dupMinMb === opt.mb
                          ? "border-sky-accent bg-sky-soft text-sky-text"
                          : "border-border-subtle bg-recessed text-ink-secondary hover:text-ink"
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {dupResult && dupResult.groups.length > 0 && (
                    <button
                      type="button"
                      data-testid="dup-select-extras-btn"
                      onClick={handleSelectExtraDuplicates}
                      className="h-8 cursor-pointer rounded-lg border border-border-subtle bg-subtle px-2.5 text-xs font-medium text-ink hover:border-border-strong"
                    >
                      {tx("Select Extra Copies", "Chọn bản trùng thừa")}
                    </button>
                  )}
                  <button
                    type="button"
                    data-testid="dup-scan-btn"
                    disabled={dupScanning || trashing}
                    onClick={() => onScanDuplicates()}
                    className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border-subtle bg-subtle px-3 text-xs font-medium text-ink hover:border-border-strong disabled:opacity-50"
                  >
                    {dupScanning ? (
                      <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <CopySimple className="h-3.5 w-3.5" />
                    )}
                    <span>
                      {dupScanning
                        ? tx("Verifying SHA-256...", "Đang xác minh SHA-256...")
                        : tx("Find Duplicates", "Tìm tệp trùng")}
                    </span>
                  </button>
                  <button
                    type="button"
                    data-testid="dup-trash-selected-btn"
                    disabled={trashing || selectedDupPaths.size === 0}
                    onClick={handleTrashSelectedDuplicates}
                    className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-cta px-3 text-xs font-semibold text-cta-ink transition-colors hover:bg-cta-hover disabled:opacity-50"
                  >
                    <Trash className="h-3.5 w-3.5" />
                    <span>
                      {tx(
                        `Move to Recycle Bin (${formatBytes(selectedDupBytes)})`,
                        `Chuyển vào Thùng rác (${formatBytes(selectedDupBytes)})`,
                      )}
                    </span>
                  </button>
                </div>
              </div>

              {dupScanning && (
                <div className="flex flex-col gap-1.5 rounded-xl border border-sky-accent/30 bg-sky-soft/40 px-3.5 py-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-2 font-medium text-ink">
                      <CircleNotch className="h-3.5 w-3.5 animate-spin text-sky-text" />
                      {dupProgress?.phase === "partial"
                        ? tx(
                            `Fast 3-point sampling (${dupProgress.hashedFiles.toLocaleString()} / ${dupProgress.totalCandidates.toLocaleString()} files)...`,
                            `Đang lấy mẫu nhanh 3 điểm (${dupProgress.hashedFiles.toLocaleString()} / ${dupProgress.totalCandidates.toLocaleString()} tệp)...`,
                          )
                        : dupProgress?.phase === "verifying"
                          ? tx(
                              `Verifying full SHA-256 (${dupProgress.hashedFiles.toLocaleString()} / ${dupProgress.totalCandidates.toLocaleString()} files)...`,
                              `Đang xác minh SHA-256 toàn tệp (${dupProgress.hashedFiles.toLocaleString()} / ${dupProgress.totalCandidates.toLocaleString()} tệp)...`,
                            )
                          : tx(
                              "Grouping same-size files from $MFT...",
                              "Đang gom nhóm tệp cùng kích thước từ $MFT...",
                            )}
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-semibold text-sky-text tabular-nums">
                        {dupProgress ? `${dupProgress.percent}%` : "..."}
                      </span>
                      <button
                        type="button"
                        data-testid="dup-cancel-btn"
                        onClick={onCancelScan}
                        className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-md border border-border-subtle bg-panel px-2 text-[11px] font-medium text-ink-secondary transition-colors hover:border-border-strong hover:text-ink"
                      >
                        <X className="h-3 w-3" weight="bold" />
                        <span>{tx("Cancel", "Hủy")}</span>
                      </button>
                    </div>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-recessed">
                    <div
                      className="h-full rounded-full bg-sky-accent transition-all duration-200"
                      style={{
                        width: `${Math.max(10, dupProgress?.percent ?? 15)}%`,
                      }}
                    />
                  </div>
                </div>
              )}

              {!dupScanning && !dupResult && (
                <div className="flex flex-col items-center justify-center gap-2.5 rounded-xl border border-border-subtle bg-panel py-10 text-center text-xs text-ink-muted">
                  <CopySimple className="h-6 w-6 opacity-70" />
                  <p className="max-w-md">
                    {tx(
                      "Reuses the loaded $MFT scan to group same-size files in milliseconds, then verifies 100% byte-for-byte identity with SHA-256.",
                      "Tận dụng ngay dữ liệu $MFT vừa quét để gom nhóm tệp cùng kích thước trong vài mili-giây, rồi xác minh giống nhau 100% từng byte bằng SHA-256.",
                    )}
                  </p>
                  <button
                    type="button"
                    onClick={() => onScanDuplicates()}
                    className="mt-1 inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-cta px-4 text-xs font-semibold text-cta-ink hover:bg-cta-hover"
                  >
                    <CopySimple className="h-3.5 w-3.5" />
                    <span>{tx("Scan for Duplicates", "Quét tệp trùng lặp")}</span>
                  </button>
                </div>
              )}

              {!dupScanning && dupResult && dupResult.groups.length === 0 && (
                <div className="rounded-xl border border-border-subtle bg-panel py-10 text-center text-xs text-ink-muted">
                  {tx(
                    `No exact duplicate files larger than ${dupMinMb} MB were found.`,
                    `Không tìm thấy tệp trùng lặp nào lớn hơn ${dupMinMb} MB.`,
                  )}
                </div>
              )}

              {!dupScanning && dupResult && dupResult.groups.length > 0 && (
                <div className="flex flex-col gap-2.5">
                  {allCopiesSelectedGroupCount > 0 && (
                    <div
                      role="alert"
                      className="flex items-center gap-2 rounded-xl border border-status-error-border bg-status-error-soft px-3.5 py-2 text-xs text-status-error"
                    >
                      <WarningCircle className="h-4 w-4 shrink-0" weight="fill" />
                      <span>
                        {tx(
                          `Warning: all copies (including the recommended "Keep" copy) are selected in ${allCopiesSelectedGroupCount} group(s). Uncheck at least one copy to avoid losing the file.`,
                          `Cảnh báo: bạn đang chọn xóa toàn bộ các bản (gồm cả bản "Giữ lại") trong ${allCopiesSelectedGroupCount} nhóm. Hãy bỏ chọn ít nhất 1 bản để không mất dữ liệu.`,
                        )}
                      </span>
                    </div>
                  )}
                  <div className="flex items-center justify-between px-1 text-xs text-ink-secondary">
                    <span className="tabular-nums">
                      {tx(
                        `Found ${dupResult.totalGroups} duplicate group(s) (${dupResult.totalDuplicateFiles} extra copies)`,
                        `Tìm thấy ${dupResult.totalGroups} nhóm trùng lặp (${dupResult.totalDuplicateFiles} bản dư thừa)`,
                      )}
                    </span>
                    <span className="font-mono font-semibold tabular-nums text-sunset-text">
                      {tx(
                        `${formatBytes(dupResult.totalWastedBytes)} reclaimable`,
                        `Có thể giải phóng ${formatBytes(dupResult.totalWastedBytes)}`,
                      )}
                    </span>
                  </div>

                  {dupResult.groups.map((group) => (
                    <div
                      key={group.hash}
                      className="overflow-hidden rounded-xl border border-border-subtle bg-panel"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-recessed/70 px-3.5 py-2 text-[11px]">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-semibold tabular-nums text-ink">
                            {formatBytes(group.sizeBytes)}
                          </span>
                          <span className="text-ink-muted">×</span>
                          <span className="font-medium tabular-nums text-ink-secondary">
                            {group.files.length} {tx("copies", "bản")}
                          </span>
                          <span className="rounded bg-panel px-1.5 py-0.5 font-mono text-[11px] text-ink-muted">
                            SHA-256: {group.hash.slice(0, 12)}
                          </span>
                        </div>
                        <span className="font-mono font-semibold tabular-nums text-sunset-text">
                          {tx(
                            `Wasted: ${formatBytes(group.wastedBytes)}`,
                            `Dư thừa: ${formatBytes(group.wastedBytes)}`,
                          )}
                        </span>
                      </div>

                      <ul className="divide-y divide-border-subtle">
                        {group.files.map((f) => {
                          const checked = selectedDupPaths.has(f.fullPath);
                          return (
                            <li
                              key={f.fullPath}
                              className="flex items-center justify-between gap-3 px-3.5 py-2 text-xs hover:bg-row-hover"
                            >
                              <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  disabled={trashing}
                                  onChange={() => toggleDupPath(f.fullPath)}
                                  className="h-4 w-4 shrink-0 cursor-pointer rounded border-border-strong accent-sky-accent"
                                />
                                <div className="min-w-0 flex-1">
                                  <div className="flex items-center gap-1.5">
                                    <span className="truncate font-medium text-ink">
                                      {f.name}
                                    </span>
                                    {f.recommendedKeep && (
                                      <span className="shrink-0 rounded bg-status-ready-soft px-1.5 py-0.5 text-[11px] font-semibold text-status-ready">
                                        {tx("Keep", "Giữ lại")}
                                      </span>
                                    )}
                                  </div>
                                  <p className="mt-0.5 truncate font-mono text-[11px] text-ink-muted">
                                    {f.fullPath}
                                  </p>
                                </div>
                              </label>

                              <button
                                type="button"
                                onClick={() => onRevealPath(f.fullPath)}
                                title={tx(
                                  "Open in File Explorer",
                                  "Mở trong File Explorer",
                                )}
                                className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-border-subtle bg-subtle text-ink-secondary hover:text-ink"
                              >
                                <FolderOpen className="h-3.5 w-3.5" />
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
