import {
  ArrowLeft,
  ChartPieSlice,
  CheckCircle,
  CircleNotch,
  File,
  Folder,
  FolderOpen,
  HardDrive,
  Lightning,
  ListBullets,
  LockSimple,
  MagnifyingGlass,
  SquaresFour,
  Trash,
  WarningCircle,
  X,
} from "@phosphor-icons/react";
import { useMemo, useState } from "react";

import { formatBytes } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import type {
  DiskChildrenPage,
  DiskNodeItem,
  DiskScanProgressEvent,
  DiskScanSummary,
  DiskTrashResult,
  DriveVolumeInfo,
  FileCategory,
  RecycleBinInfo,
  TreemapRect,
} from "../../lib/tauri";
import { CATEGORY_PALETTE, DiskTreemapCanvas } from "./DiskTreemapCanvas";

export type DiskViewMode = "tree" | "files" | "types";
export type DiskSortKey = "size" | "files" | "name" | "modified";

interface DiskAnalyzerTabProps {
  volumes: DriveVolumeInfo[];
  selectedTarget: string;
  summary: DiskScanSummary | null;
  childrenPage: DiskChildrenPage | null;
  treemapRects: TreemapRect[];
  searchResults: DiskNodeItem[];
  searchQuery: string;
  searchMinMb: number;
  searchCategory: FileCategory | null;
  searchExtension: string | null;
  viewMode: DiskViewMode;
  sortBy: DiskSortKey;
  scanning: boolean;
  trashing: boolean;
  progress: DiskScanProgressEvent | null;
  trashResult: DiskTrashResult | null;
  recycleBin: RecycleBinInfo;
  onSelectTarget: (path: string) => void;
  onPickFolder: () => void;
  onScan: (target?: string) => void;
  onCancelScan: () => void;
  onChangeViewMode: (mode: DiskViewMode) => void;
  onChangeSortBy: (sort: DiskSortKey) => void;
  onNavigateFolder: (nodeId: number) => void;
  onSearchQueryChange: (q: string) => void;
  onSearchMinMbChange: (mb: number) => void;
  onFilterByCategory: (cat: FileCategory | null) => void;
  onFilterByExtension: (ext: string | null) => void;
  onRevealPath: (path: string) => void;
  onTrashPaths: (paths: string[]) => void;
  onDismissTrashResult: () => void;
  onOpenEmptyRecycleBin: () => void;
  onClearCache: () => void;
}

const SIZE_THRESHOLDS = [
  { mb: 0, labelEn: "All sizes", labelVi: "Mọi cỡ" },
  { mb: 100, labelEn: "100 MB+", labelVi: "100 MB+" },
  { mb: 500, labelEn: "500 MB+", labelVi: "500 MB+" },
  { mb: 1024, labelEn: "1 GB+", labelVi: "1 GB+" },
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
  treemapRects,
  searchResults,
  searchQuery,
  searchMinMb,
  searchCategory,
  searchExtension,
  viewMode,
  sortBy,
  scanning,
  trashing,
  progress,
  trashResult,
  recycleBin,
  onSelectTarget,
  onPickFolder,
  onScan,
  onCancelScan,
  onChangeViewMode,
  onChangeSortBy,
  onNavigateFolder,
  onSearchQueryChange,
  onSearchMinMbChange,
  onFilterByCategory,
  onFilterByExtension,
  onRevealPath,
  onTrashPaths,
  onDismissTrashResult,
  onOpenEmptyRecycleBin,
  onClearCache,
}: DiskAnalyzerTabProps) {
  const { tx } = useI18n();
  const [selectedNodeId, setSelectedNodeId] = useState<number | null>(null);
  const [showTreemap, setShowTreemap] = useState(true);
  const [selectedFilePaths, setSelectedFilePaths] = useState<Set<string>>(
    () => new Set(),
  );

  const selectedSearchBytes = useMemo(
    () =>
      searchResults
        .filter((f) => selectedFilePaths.has(f.fullPath))
        .reduce((sum, f) => sum + f.allocatedBytes, 0),
    [searchResults, selectedFilePaths],
  );

  const toggleFilePath = (path: string) => {
    setSelectedFilePaths((prev) => {
      const next = new Set(prev);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const handleBatchTrashSelected = () => {
    const paths = Array.from(selectedFilePaths);
    if (paths.length === 0) return;
    onTrashPaths(paths);
    setSelectedFilePaths(new Set());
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

  return (
    <div className="flex flex-col gap-3.5" data-testid="disk-analyzer-tab">
      {/* Volume selector & scan controls */}
      <div className="flex flex-col gap-3 rounded-xl border border-border-subtle bg-panel p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {volumes.map((vol) => {
              const active =
                selectedTarget.toLowerCase() === vol.rootPath.toLowerCase();
              return (
                <button
                  key={vol.rootPath}
                  type="button"
                  data-testid={`disk-volume-${vol.driveLetter.replace(":", "")}`}
                  disabled={scanning}
                  onClick={() => onSelectTarget(vol.rootPath)}
                  className={`inline-flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5 text-left text-xs transition-colors disabled:opacity-50 ${
                    active
                      ? "border-sky-accent bg-sky-soft text-sky-text"
                      : "border-border-subtle bg-recessed text-ink-secondary hover:border-border-strong hover:text-ink"
                  }`}
                >
                  <HardDrive className="h-3.5 w-3.5 shrink-0" weight="duotone" />
                  <span className="font-semibold text-ink">
                    {vol.driveLetter}
                  </span>
                  {vol.label && (
                    <span className="max-w-28 truncate text-[11px] opacity-80">
                      {vol.label}
                    </span>
                  )}
                  <span className="rounded bg-panel/80 px-1 py-0.5 font-mono text-[10px] text-ink-muted">
                    {vol.filesystem || "DISK"}
                  </span>
                  <span className="font-mono text-[10.5px] tabular-nums opacity-85">
                    {Math.round(vol.usedPercent)}%
                  </span>
                </button>
              );
            })}

            <button
              type="button"
              disabled={scanning}
              onClick={onPickFolder}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-dashed border-border-strong bg-recessed px-2.5 text-xs font-medium text-ink-secondary transition-colors hover:border-sky-accent hover:text-ink disabled:opacity-50"
            >
              <FolderOpen className="h-3.5 w-3.5" />
              <span>{tx("Choose Folder...", "Chọn thư mục...")}</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="disk-empty-recycle-bin-btn"
              onClick={onOpenEmptyRecycleBin}
              disabled={scanning || trashing}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border-subtle bg-subtle px-2.5 text-xs font-medium text-ink transition-colors hover:border-border-strong hover:bg-subtle-hover disabled:opacity-50"
            >
              <Trash className="h-3.5 w-3.5 text-ink-secondary" />
              <span>
                {recycleBin.sizeBytes > 0
                  ? tx(
                      `Recycle Bin (${formatBytes(recycleBin.sizeBytes)})`,
                      `Thùng rác (${formatBytes(recycleBin.sizeBytes)})`,
                    )
                  : tx("Recycle Bin (Empty)", "Thùng rác (Trống)")}
              </span>
            </button>

            {scanning ? (
              <button
                type="button"
                onClick={onCancelScan}
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-status-error/40 bg-status-error-soft px-3 text-xs font-semibold text-status-error transition-opacity hover:opacity-90"
              >
                <X className="h-3.5 w-3.5" />
                <span>{tx("Cancel", "Hủy quét")}</span>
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
                    : tx("Analyze Space", "Phân tích ổ đĩa")}
                </span>
              </button>
            )}
          </div>
        </div>

        {/* Active custom folder path note if scanning a non-volume directory */}
        {selectedTarget &&
          !volumes.some(
            (v) => v.rootPath.toLowerCase() === selectedTarget.toLowerCase(),
          ) && (
            <div className="flex items-center gap-2 rounded-lg bg-recessed px-2.5 py-1.5 font-mono text-[11px] text-ink-secondary">
              <Folder className="h-3.5 w-3.5 shrink-0 text-sky-accent" />
              <span className="truncate">{selectedTarget}</span>
            </div>
          )}

        {/* Live scan progress */}
        {scanning && (
          <div className="flex flex-col gap-1.5 rounded-lg border border-sky-accent/30 bg-sky-soft/40 px-3 py-2.5">
            <div className="flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 font-medium text-ink">
                <CircleNotch className="h-3.5 w-3.5 animate-spin text-sky-accent" />
                <span>
                  {progress?.detail ||
                    tx(
                      "Scanning NTFS $MFT volume metadata...",
                      "Đang đọc bảng NTFS $MFT siêu tốc...",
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
      </div>

      {/* Trash confirmation banner */}
      {trashResult && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-status-ready-dot/40 bg-status-ready-soft px-4 py-2.5 text-xs text-ink">
          <div className="flex items-center gap-2 font-medium text-status-ready">
            <CheckCircle className="h-4 w-4 shrink-0" weight="fill" />
            <span>
              {tx(
                `Moved ${trashResult.trashedPaths.length} item(s) (${formatBytes(trashResult.freedBytes)}) to the Recycle Bin.`,
                `Đã chuyển ${trashResult.trashedPaths.length} mục (${formatBytes(trashResult.freedBytes)}) vào Thùng rác.`,
              )}
              {trashResult.failedPaths.length > 0 &&
                ` · ${tx(
                  `${trashResult.failedPaths.length} skipped`,
                  `bỏ qua ${trashResult.failedPaths.length} mục`,
                )}`}
            </span>
          </div>
          <div className="flex items-center gap-2">
            {recycleBin.sizeBytes > 0 && (
              <button
                type="button"
                onClick={onOpenEmptyRecycleBin}
                className="cursor-pointer rounded-md border border-status-ready-dot/40 bg-panel/80 px-2 py-1 text-[11px] font-semibold text-ink transition-colors hover:bg-panel"
              >
                {tx("Empty Recycle Bin", "Dọn Thùng rác")}
              </button>
            )}
            <button
              type="button"
              onClick={onDismissTrashResult}
              aria-label={tx("Dismiss", "Đóng")}
              className="cursor-pointer text-ink-muted hover:text-ink"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Fallback notice if user declined UAC */}
      {summary?.fallbackReason && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs text-ink-secondary">
          <WarningCircle className="h-4 w-4 shrink-0 text-amber-400" />
          <span>{summary.fallbackReason}</span>
        </div>
      )}

      {/* Empty pre-scan hero */}
      {!summary && !scanning ? (
        <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-border-subtle bg-panel px-6 py-12 text-center">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-sky-accent/30 bg-sky-soft text-sky-accent">
            <ChartPieSlice className="h-5 w-5" weight="duotone" />
          </div>
          <div className="max-w-md">
            <h3 className="text-sm font-semibold text-ink">
              {tx(
                "WizTree-Speed NTFS Disk Space Analyzer",
                "Phân tích dung lượng ổ đĩa siêu tốc chuẩn WizTree",
              )}
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-ink-muted">
              {tx(
                "Reads NTFS $MFT directly to map an entire drive in seconds, visualize space with a Cushion Treemap, and pinpoint massive files or folders safely.",
                "Đọc trực tiếp bảng NTFS $MFT để quét trọn ổ đĩa trong vài giây, trực quan hóa bằng bản đồ Treemap và tìm nhanh thư mục hoặc tệp ngốn dung lượng an toàn.",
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
          {/* Summary telemetry strip + View Mode switcher */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-border-subtle bg-panel px-3.5 py-2.5">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="inline-flex items-center gap-1 rounded-md border border-sky-accent/30 bg-sky-soft px-2 py-0.5 font-mono text-[11px] font-semibold text-sky-text">
                <Lightning className="h-3 w-3" weight="fill" />
                {summary.engine === "ntfs_mft"
                  ? "NTFS $MFT"
                  : tx("Parallel Scan", "Quét song song")}
              </span>
              <span className="font-mono font-semibold tabular-nums text-ink">
                {formatBytes(summary.totalAllocatedBytes)}
              </span>
              <span className="text-ink-muted">·</span>
              <span className="text-ink-secondary tabular-nums">
                {summary.totalFiles.toLocaleString()}{" "}
                {tx("files", "tệp")} · {summary.totalFolders.toLocaleString()}{" "}
                {tx("folders", "thư mục")}
              </span>
              <span className="text-ink-muted">·</span>
              <span className="font-mono text-[11px] text-ink-muted">
                {(summary.elapsedMs / 1000).toFixed(2)}s
              </span>
              <button
                type="button"
                onClick={onClearCache}
                title={tx(
                  "Release scan tree from RAM",
                  "Giải phóng cây quét khỏi RAM",
                )}
                className="ml-1 cursor-pointer rounded px-1.5 py-0.5 text-[11px] text-ink-muted transition-colors hover:bg-subtle hover:text-ink"
              >
                {tx("Release RAM", "Giải phóng RAM")}
              </button>
            </div>

            <div
              role="tablist"
              aria-label={tx("Disk analyzer view", "Chế độ xem phân tích đĩa")}
              className="inline-flex rounded-lg border border-border-subtle bg-recessed p-0.5"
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
            </div>
          </div>

          {/* VIEW 1: TREE + INTERACTIVE TREEMAP */}
          {viewMode === "tree" && childrenPage && (
            <div className="flex flex-col gap-3">
              {/* Breadcrumb & Sort Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-subtle bg-panel px-3.5 py-2">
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
                      <div key={crumb.nodeId} className="flex shrink-0 items-center gap-1">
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

                <div className="flex shrink-0 items-center gap-2 text-xs">
                  <select
                    aria-label={tx("Sort items by", "Sắp xếp theo")}
                    value={sortBy}
                    onChange={(e) =>
                      onChangeSortBy(e.target.value as DiskSortKey)
                    }
                    className="h-7 cursor-pointer rounded-lg border border-border-subtle bg-recessed px-2 text-[11.5px] text-ink outline-none focus:border-sky-accent"
                  >
                    <option value="size">
                      {tx("Sort: Largest", "Sắp xếp: Dung lượng")}
                    </option>
                    <option value="files">
                      {tx("Sort: File Count", "Sắp xếp: Số tệp")}
                    </option>
                    <option value="name">
                      {tx("Sort: Name", "Sắp xếp: Tên")}
                    </option>
                    <option value="modified">
                      {tx("Sort: Modified", "Sắp xếp: Ngày sửa")}
                    </option>
                  </select>
                  <button
                    type="button"
                    onClick={() => setShowTreemap((prev) => !prev)}
                    className="h-7 cursor-pointer rounded-lg border border-border-subtle bg-subtle px-2.5 text-[11.5px] font-medium text-ink-secondary transition-colors hover:text-ink"
                  >
                    {showTreemap
                      ? tx("Hide Map", "Ẩn bản đồ")
                      : tx("Show Map", "Hiện bản đồ")}
                  </button>
                </div>
              </div>

              {/* Folder/File Tree Table */}
              <div className="overflow-hidden rounded-xl border border-border-subtle bg-panel">
                <div className="grid grid-cols-[minmax(0,1fr)_120px_96px_68px_72px] items-center gap-2 border-b border-border-subtle bg-recessed/70 px-3.5 py-2 text-[11px] font-semibold text-ink-muted">
                  <span>{tx("Name", "Tên")}</span>
                  <span>{tx("% of Folder", "% thư mục")}</span>
                  <span className="text-right">
                    {tx("Allocated", "Trên đĩa")}
                  </span>
                  <span className="text-right">{tx("Files", "Số tệp")}</span>
                  <span className="text-right">{tx("Actions", "Thao tác")}</span>
                </div>

                <ul className="max-h-64 divide-y divide-border-subtle overflow-y-auto">
                  {childrenPage.items.length === 0 ? (
                    <li className="px-4 py-8 text-center text-xs text-ink-muted">
                      {tx("This folder is empty.", "Thư mục này trống.")}
                    </li>
                  ) : (
                    childrenPage.items.map((item) => {
                      const isSelected = item.id === selectedNodeId;
                      const swatch =
                        (
                          CATEGORY_PALETTE[item.category] ??
                          CATEGORY_PALETTE.other
                        ).swatch;
                      return (
                        <li
                          key={item.id}
                          onClick={() => setSelectedNodeId(item.id)}
                          onDoubleClick={() => {
                            if (item.isDir) {
                              setSelectedNodeId(null);
                              onNavigateFolder(item.id);
                            }
                          }}
                          className={`grid cursor-pointer grid-cols-[minmax(0,1fr)_120px_96px_68px_72px] items-center gap-2 px-3.5 py-2 text-xs transition-colors ${
                            isSelected
                              ? "bg-sky-soft/60"
                              : "hover:bg-row-hover"
                          }`}
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            {item.isDir ? (
                              <Folder
                                className="h-4 w-4 shrink-0 text-sky-accent"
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
                            <span className="truncate font-medium text-ink">
                              {item.name}
                            </span>
                            {item.protected && (
                              <span
                                title={tx(
                                  "Protected Windows system path",
                                  "Đường dẫn hệ thống Windows được bảo vệ",
                                )}
                                className="inline-flex shrink-0 items-center gap-0.5 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-400"
                              >
                                <LockSimple className="h-2.5 w-2.5" />
                                {tx("System", "Hệ thống")}
                              </span>
                            )}
                            {item.isHardlinkDup && (
                              <span className="shrink-0 rounded bg-recessed px-1 py-0.5 text-[10px] text-ink-muted">
                                Hardlink
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-2">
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

                          <span className="text-right font-mono font-semibold tabular-nums text-ink">
                            {formatBytes(item.allocatedBytes)}
                          </span>

                          <span className="text-right font-mono text-[11px] tabular-nums text-ink-muted">
                            {item.isDir ? item.fileCount.toLocaleString() : "—"}
                          </span>

                          <div className="flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onRevealPath(item.fullPath);
                              }}
                              title={tx(
                                "Open in File Explorer",
                                "Mở trong File Explorer",
                              )}
                              className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md border border-border-subtle bg-subtle text-ink-secondary hover:text-ink"
                            >
                              <FolderOpen className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={item.protected || trashing}
                              onClick={(e) => {
                                e.stopPropagation();
                                onTrashPaths([item.fullPath]);
                              }}
                              title={
                                item.protected
                                  ? tx(
                                      "Protected system path cannot be deleted",
                                      "Đường dẫn hệ thống được bảo vệ, không thể xóa",
                                    )
                                  : tx(
                                      "Move to Recycle Bin",
                                      "Chuyển vào Thùng rác",
                                    )
                              }
                              className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-md border border-border-subtle bg-subtle text-status-error hover:bg-status-error-soft disabled:cursor-not-allowed disabled:opacity-35"
                            >
                              <Trash className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </li>
                      );
                    })
                  )}
                </ul>
              </div>

              {/* Interactive Cushion Treemap */}
              {showTreemap && (
                <div className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 px-0.5 text-[11px] text-ink-muted">
                    <span>
                      {tx(
                        "Click to highlight · Double-click folder to zoom · Right-click for actions",
                        "Nhấp để chọn · Nhấp đúp thư mục để mở sâu · Chuột phải để thao tác",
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
                              backgroundColor:
                                (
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
                  <DiskTreemapCanvas
                    rects={treemapRects}
                    selectedNodeId={selectedNodeId}
                    height={235}
                    onSelectRect={handleSelectTreemapRect}
                    onZoomFolder={handleZoomTreemapRect}
                    onRevealPath={onRevealPath}
                    onTrashRect={(rect) => {
                      if (!rect.protected) {
                        onTrashPaths([rect.fullPath]);
                      }
                    }}
                  />
                </div>
              )}
            </div>
          )}

          {/* VIEW 2: TOP FILES & INSTANT SEARCH */}
          {viewMode === "files" && (
            <div className="flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-border-subtle bg-panel p-3">
                <div className="flex min-w-52 flex-1 items-center gap-2 rounded-lg border border-border-subtle bg-recessed px-2.5 py-1.5">
                  <MagnifyingGlass className="h-3.5 w-3.5 shrink-0 text-ink-muted" />
                  <input
                    type="text"
                    data-testid="disk-file-search-input"
                    value={searchQuery}
                    onChange={(e) => onSearchQueryChange(e.target.value)}
                    placeholder={tx(
                      "Instant search (*.mp4, *.iso, cache...)",
                      "Tìm tức thì (*.mp4, *.iso, cache...)",
                    )}
                    className="w-full bg-transparent text-xs text-ink placeholder:text-ink-muted outline-none"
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

                <div className="flex flex-wrap items-center gap-1.5">
                  {SIZE_THRESHOLDS.map((opt) => (
                    <button
                      key={opt.mb}
                      type="button"
                      onClick={() => onSearchMinMbChange(opt.mb)}
                      className={`h-7 cursor-pointer rounded-lg border px-2 text-[11px] font-medium transition-colors ${
                        searchMinMb === opt.mb
                          ? "border-sky-accent bg-sky-soft text-sky-text"
                          : "border-border-subtle bg-recessed text-ink-secondary hover:text-ink"
                      }`}
                    >
                      {tx(opt.labelEn, opt.labelVi)}
                    </button>
                  ))}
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
                      "No files match your current search or size filter.",
                      "Không tìm thấy tệp nào khớp với từ khóa hoặc bộ lọc kích thước.",
                    )}
                  </div>
                ) : (
                  <ul className="max-h-96 divide-y divide-border-subtle overflow-y-auto">
                    {searchResults.map((file) => {
                      const checked = selectedFilePaths.has(file.fullPath);
                      const swatch =
                        (
                          CATEGORY_PALETTE[file.category] ??
                          CATEGORY_PALETTE.other
                        ).swatch;
                      return (
                        <li
                          key={file.id}
                          className="flex items-center justify-between gap-3 px-4 py-2.5 transition-colors hover:bg-row-hover"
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
                                  <span className="rounded bg-recessed px-1.5 py-0.5 font-mono text-[10.5px] uppercase text-ink-secondary">
                                    .{file.extension}
                                  </span>
                                )}
                                {file.protected && (
                                  <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-400">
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
              {/* Category breakdown */}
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
                    const swatch =
                      (
                        CATEGORY_PALETTE[cat.category] ??
                        CATEGORY_PALETTE.other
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
                            <span className="text-[11px] text-ink-muted">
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

              {/* Top extensions table */}
              <div className="overflow-hidden rounded-xl border border-border-subtle bg-panel">
                <div className="flex items-center justify-between border-b border-border-subtle bg-recessed/70 px-3.5 py-2 text-[11px] font-semibold text-ink-muted">
                  <span>{tx("Top Extensions", "Đuôi tệp chiếm nhiều nhất")}</span>
                  <span>{tx("Size · Files", "Dung lượng · Số tệp")}</span>
                </div>
                <ul className="max-h-80 divide-y divide-border-subtle overflow-y-auto">
                  {summary.topExtensions.map((ext) => {
                    const swatch =
                      (
                        CATEGORY_PALETTE[ext.category] ??
                        CATEGORY_PALETTE.other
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
        </>
      )}
    </div>
  );
}
