import {
  CheckCircle,
  FolderOpen,
  FolderPlus,
  CircleNotch,
  ArrowsClockwise,
  MagnifyingGlass,
  Trash,
  X,
} from "@phosphor-icons/react";
import { useMemo } from "react";

import { formatBytes } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import type {
  DeepCleanReport,
  DevProjectArtifact,
  DevScanProgressEvent,
} from "../../lib/tauri";

interface DevProjectsTabProps {
  roots: string[];
  minAgeDays: number;
  artifacts: DevProjectArtifact[];
  scanning: boolean;
  progress: DevScanProgressEvent | null;
  trashing: boolean;
  selectedPaths: Set<string>;
  report: DeepCleanReport | null;
  onAddRoot: () => void;
  onRemoveRoot: (root: string) => void;
  onChangeMinAge: (days: number) => void;
  onScan: () => void;
  onTogglePath: (path: string) => void;
  onSelectAll: () => void;
  onClearSelection: () => void;
  onRevealPath: (path: string) => void;
  onTrashSelected: () => void;
}

const AGE_OPTIONS = [
  { days: 0, label: "Any age", labelVi: "Mọi thời điểm" },
  { days: 7, label: "7+ days", labelVi: "Trên 7 ngày" },
  { days: 14, label: "14+ days", labelVi: "Trên 14 ngày" },
  { days: 30, label: "30+ days", labelVi: "Trên 30 ngày" },
];

function kindLabel(kind: string): string {
  switch (kind) {
    case "rust-target":
      return "Rust target/";
    case "node-modules":
      return "node_modules/";
    case "next-cache":
      return ".next/";
    case "dist-build":
      return "dist/";
    default:
      return kind;
  }
}

function StatChip({
  label,
  value,
  mono = false,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-border-subtle bg-recessed px-2 py-1 text-[11px]">
      <span className="text-ink-muted">{label}</span>
      <span
        className={`truncate font-semibold text-ink ${mono ? "font-mono" : "tabular-nums"}`}
        title={value}
      >
        {value}
      </span>
    </span>
  );
}

export function DevProjectsTab({
  roots,
  minAgeDays,
  artifacts,
  scanning,
  progress,
  trashing,
  selectedPaths,
  report,
  onAddRoot,
  onRemoveRoot,
  onChangeMinAge,
  onScan,
  onTogglePath,
  onSelectAll,
  onClearSelection,
  onRevealPath,
  onTrashSelected,
}: DevProjectsTabProps) {
  const { tx } = useI18n();
  const selectedBytes = useMemo(
    () =>
      artifacts
        .filter((a) => selectedPaths.has(a.path))
        .reduce((sum, a) => sum + a.sizeBytes, 0),
    [artifacts, selectedPaths],
  );

  return (
    <div className="flex flex-col gap-4">
      {/* Workspace roots + filters */}
      <div className="flex flex-col gap-3 rounded-xl border border-border-subtle bg-panel p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-[13px] font-semibold text-ink">
              {tx("Stale Project Build Artifacts", "Thư mục build dự án cũ")}
            </h3>
            <p className="mt-0.5 text-xs text-ink-muted">
              {tx(
                "Only scans verified",
                "Chỉ quét thư mục hợp lệ",
              )}{" "}
              <code className="font-mono">target/</code> (
              {tx("beside", "cạnh")}{" "}
              <code className="font-mono">Cargo.toml</code>){" "}
              {tx("and", "và")}{" "}
              <code className="font-mono">node_modules/</code>,{" "}
              <code className="font-mono">.next/</code>,{" "}
              <code className="font-mono">dist/</code> (
              {tx("beside", "cạnh")}{" "}
              <code className="font-mono">package.json</code>).{" "}
              {tx(
                "Always moves to Recycle Bin.",
                "Luôn chuyển vào Thùng rác an toàn.",
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={onAddRoot}
            disabled={scanning || trashing}
            className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-border-subtle bg-subtle px-3 text-xs font-medium text-ink transition-colors hover:border-border-strong hover:bg-subtle-hover disabled:opacity-50"
          >
            <FolderPlus className="h-3.5 w-3.5 text-sky-text" />
            <span>{tx("Add Workspace Folder", "Thêm thư mục dự án")}</span>
          </button>
        </div>

        {/* Selected root chips */}
        {roots.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {roots.map((root) => (
              <span
                key={root}
                className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-border-subtle bg-recessed px-2.5 py-1 font-mono text-[11px] text-ink"
              >
                <span className="truncate">{root}</span>
                <button
                  type="button"
                  onClick={() => onRemoveRoot(root)}
                  disabled={scanning || trashing}
                  aria-label={`Remove ${root}`}
                  className="cursor-pointer text-ink-muted hover:text-ink disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>
        )}

        {/* Controls row */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle pt-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-[11px] font-medium text-ink-muted">
              {tx("Untouched for:", "Không sửa trong:")}
            </span>
            <div
              role="group"
              aria-label={tx("Minimum age filter", "Bộ lọc thời gian tối thiểu")}
              className="flex flex-wrap items-center gap-1.5"
            >
              {AGE_OPTIONS.map((opt) => (
                <button
                  key={opt.days}
                  type="button"
                  aria-pressed={minAgeDays === opt.days}
                  disabled={scanning || trashing}
                  onClick={() => onChangeMinAge(opt.days)}
                  className={`h-7 cursor-pointer rounded-lg border px-2.5 text-[11.5px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-accent disabled:cursor-not-allowed disabled:opacity-50 ${
                    minAgeDays === opt.days
                      ? "border-sky-accent bg-sky-soft text-sky-text"
                      : "border-border-subtle bg-recessed text-ink-secondary hover:border-border-strong hover:text-ink"
                  }`}
                >
                  {tx(opt.label, opt.labelVi)}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onScan}
              disabled={scanning || trashing || roots.length === 0}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border-subtle bg-subtle px-3 text-xs font-medium text-ink transition-colors hover:border-border-strong hover:bg-subtle-hover disabled:cursor-not-allowed disabled:opacity-50"
            >
              <ArrowsClockwise
                className={`h-3.5 w-3.5 ${scanning ? "animate-spin" : ""}`}
              />
              <span>
                {scanning
                  ? tx("Scanning...", "Đang quét...")
                  : tx("Scan Workspaces", "Quét thư mục")}
              </span>
            </button>
            <button
              type="button"
              data-testid="dev-projects-trash-btn"
              onClick={onTrashSelected}
              disabled={scanning || trashing || selectedPaths.size === 0}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-cta px-3.5 text-xs font-semibold text-cta-ink transition-colors hover:bg-cta-hover disabled:cursor-not-allowed disabled:bg-subtle disabled:text-ink-muted disabled:opacity-100"
            >
              {trashing ? (
                <CircleNotch className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Trash className="h-3.5 w-3.5" />
              )}
              <span>
                {tx(
                  `Move to Recycle Bin (${formatBytes(selectedBytes)})`,
                  `Chuyển vào Thùng rác (${formatBytes(selectedBytes)})`,
                )}
              </span>
            </button>
          </div>
        </div>
      </div>

      {report && (
        <div className="rounded-xl border border-status-ready-dot/40 bg-status-ready-soft px-4 py-3 text-xs text-ink">
          <div className="flex items-center gap-2 font-semibold text-status-ready">
            <CheckCircle className="h-4 w-4 shrink-0" />
            <span>
              {tx(
                `Moved ${report.clearedTargets.length} project folder(s) (${formatBytes(report.freedBytes)}) to the Recycle Bin.`,
                `Đã chuyển ${report.clearedTargets.length} thư mục dự án (${formatBytes(report.freedBytes)}) vào Thùng rác.`,
              )}
            </span>
          </div>
        </div>
      )}

      {/* Results list */}
      {roots.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border-strong bg-panel py-12 text-center text-xs text-ink-muted">
          <FolderPlus className="h-5 w-5 opacity-70" />
          <p className="max-w-sm">
            {tx(
              "Pick one or more developer workspace folders (e.g.",
              "Chọn một hoặc nhiều thư mục chứa dự án lập trình (ví dụ:",
            )}{" "}
            <code className="font-mono">C:\Projects</code>{" "}
            {tx("or", "hoặc")}{" "}
            <code className="font-mono">D:\Workspace</code>){" "}
            {tx("to discover heavy unused", "để tìm các thư mục nặng ít dùng như")}{" "}
            <code className="font-mono">target/</code> {tx("and", "và")}{" "}
            <code className="font-mono">node_modules/</code>{" "}
            {tx("directories.", ".")}
          </p>
        </div>
      ) : scanning ? (
        <div
          data-testid="dev-projects-scanning"
          aria-live="polite"
          className="flex flex-col gap-3 rounded-xl border border-border-subtle bg-panel p-4"
        >
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2 text-xs font-medium text-ink">
              <CircleNotch className="h-4 w-4 shrink-0 animate-spin text-sky-text" />
              <span className="truncate">
                {progress?.phase === "measuring"
                  ? tx("Measuring build folder size...", "Đang đo dung lượng thư mục build...")
                  : tx("Walking workspace folders...", "Đang duyệt thư mục dự án...")}
              </span>
            </div>
            {progress && (
              <span className="shrink-0 font-mono text-[11px] tabular-nums text-ink-muted">
                {progress.scannedDirs.toLocaleString()}{" "}
                {tx("folders scanned", "thư mục đã quét")}
              </span>
            )}
          </div>

          {/* Indeterminate shimmer bar: total work is unknown until the walk finishes */}
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-recessed">
            <div className="kestrel-scan-shimmer h-full w-1/3 rounded-full bg-sky-accent" />
          </div>

          {progress?.currentPath && (
            <p
              className="truncate font-mono text-[11px] text-ink-muted"
              title={progress.currentPath}
            >
              {progress.currentPath}
            </p>
          )}

          <div className="flex flex-wrap items-center gap-1.5">
            <StatChip
              label={tx("Artifacts found", "Thư mục tìm thấy")}
              value={String(progress?.foundArtifacts ?? 0)}
            />
            <StatChip
              label={tx("Measured", "Đã đo")}
              value={formatBytes(progress?.measuredBytes ?? 0)}
            />
            {progress?.root && (
              <StatChip
                label={tx("Scanning", "Đang quét")}
                value={progress.root}
                mono
              />
            )}
          </div>
        </div>
      ) : artifacts.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-border-subtle bg-panel py-12 text-center text-xs text-ink-muted">
          <MagnifyingGlass className="h-5 w-5 opacity-70" />
          <p className="font-medium text-ink-secondary">
            {tx(
              "No matching project artifact folders found.",
              "Không tìm thấy thư mục build nào phù hợp.",
            )}
          </p>
          <p className="max-w-sm">
            {tx(
              "Try widening the age filter to Any age, or add another workspace folder.",
              "Thử nới bộ lọc thời gian về Mọi thời điểm, hoặc thêm thư mục dự án khác.",
            )}
          </p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-border-subtle bg-panel">
          {/* Results summary + bulk selection */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-panel-alt px-4 py-2 text-[11.5px]">
            <span className="inline-flex items-center gap-2 text-ink-secondary">
              <span className="font-semibold text-ink">
                {artifacts.length}{" "}
                {tx("folders", "thư mục")}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {formatBytes(
                  artifacts.reduce((sum, a) => sum + a.sizeBytes, 0),
                )}
              </span>
              {selectedPaths.size > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-medium text-sky-text">
                    {tx(
                      `${selectedPaths.size} selected (${formatBytes(selectedBytes)})`,
                      `đã chọn ${selectedPaths.size} (${formatBytes(selectedBytes)})`,
                    )}
                  </span>
                </>
              )}
            </span>
            <span className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onSelectAll}
                disabled={trashing}
                className="inline-flex h-6 cursor-pointer items-center rounded-md border border-border-subtle bg-panel px-2 font-medium text-ink transition-colors hover:border-border-strong hover:bg-subtle-hover disabled:cursor-not-allowed disabled:opacity-50"
              >
                {tx("Select all", "Chọn tất cả")}
              </button>
              <button
                type="button"
                onClick={onClearSelection}
                disabled={trashing || selectedPaths.size === 0}
                className="inline-flex h-6 cursor-pointer items-center rounded-md border border-border-subtle bg-panel px-2 font-medium text-ink-secondary transition-colors hover:border-border-strong hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
              >
                {tx("Clear", "Bỏ chọn")}
              </button>
            </span>
          </div>
          <ul className="divide-y divide-border-subtle">
            {artifacts.map((art) => {
              const checked = selectedPaths.has(art.path);
              return (
                <li
                  key={art.id}
                  className="flex items-center justify-between gap-3 px-4 py-2.5 transition-colors hover:bg-row-hover"
                >
                  <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-3">
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={trashing}
                      onChange={() => onTogglePath(art.path)}
                      className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer rounded border-border-strong accent-sky-accent"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[13px] font-semibold text-ink">
                          {art.projectName}
                        </span>
                        <span className="rounded bg-sky-soft px-1.5 py-0.5 font-mono text-[11px] font-medium text-sky-text">
                          {kindLabel(art.kind)}
                        </span>
                        <span className="text-[11px] tabular-nums text-ink-muted">
                          {art.ageDays === 0
                            ? tx("Modified today", "Sửa hôm nay")
                            : tx(`${art.ageDays}d old`, `${art.ageDays} ngày trước`)}
                        </span>
                      </div>
                      <p className="mt-0.5 truncate font-mono text-[11px] text-ink-muted">
                        {art.path}
                      </p>
                    </div>
                  </label>

                  <div className="flex shrink-0 items-center gap-2">
                    <span className="font-mono text-xs font-semibold tabular-nums text-ink">
                      {formatBytes(art.sizeBytes)}
                    </span>
                    <button
                      type="button"
                      onClick={() => onRevealPath(art.path)}
                      title={tx("Reveal in File Explorer", "Mở trong File Explorer")}
                      className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-border-subtle bg-subtle text-ink-secondary transition-colors hover:border-border-strong hover:text-ink"
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
