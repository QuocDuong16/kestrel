import {
  ArrowsClockwise,
  CheckCircle,
  CircleNotch,
  MagnifyingGlass,
  Power,
  ShieldCheck,
  Sparkle,
  Trash,
  X,
} from "@phosphor-icons/react";
import { useMemo } from "react";

import { formatBytes } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import type {
  CleanupCategory,
  CleanupTargetEntry,
  DeepCleanProgressEvent,
  DeepCleanReport,
  DeepCleanScanResult,
} from "../../lib/tauri";

interface DeepCleanupTabProps {
  scanResult: DeepCleanScanResult | null;
  scanning: boolean;
  cleaning: boolean;
  closingTargetId: string | null;
  progress: DeepCleanProgressEvent | null;
  selectedIds: Set<string>;
  report: DeepCleanReport | null;
  onRescan: () => void;
  onRescanAdmin?: () => void;
  onToggleId: (id: string) => void;
  onSelectRecommended: () => void;
  onClearSelection: () => void;
  onExecuteClean: () => void;
  onCloseAndClean: (targetId: string) => void;
  onDismissReport?: () => void;
}

const CATEGORY_META: {
  key: CleanupCategory;
  label: string;
  labelVi: string;
  hint: string;
  hintVi: string;
}[] = [
  {
    key: "safeTemp",
    label: "Safe Temp",
    labelVi: "Tệp tạm an toàn",
    hint: "Skips files modified within the last 15 minutes and locked files.",
    hintVi: "Bỏ qua tệp mới sửa trong 15 phút gần nhất và các tệp đang được dùng.",
  },
  {
    key: "appCache",
    label: "App & Browser Caches",
    labelVi: "Bộ nhớ đệm Ứng dụng & Trình duyệt",
    hint: "Web & GPU cache folders only — never touches Cookies, Logins, or History.",
    hintVi: "Chỉ dọn cache Web & GPU — tuyệt đối không đụng vào Cookie, Đăng nhập hay Lịch sử.",
  },
  {
    key: "windowsSystem",
    label: "Windows System Junk (Admin)",
    labelVi: "Rác hệ thống Windows (Admin)",
    hint: "Static allowlist — prompts native Windows UAC once when selected.",
    hintVi: "Danh sách an toàn cố định — chỉ hỏi quyền UAC Windows một lần khi chọn.",
  },
  {
    key: "devCache",
    label: "Global Dev Caches",
    labelVi: "Bộ nhớ đệm Lập trình",
    hint: "Optional package manager caches (pnpm, npm, pip, Cargo, NuGet, Gradle).",
    hintVi: "Tùy chọn dọn cache trình quản lý gói (pnpm, npm, pip, Cargo, NuGet, Gradle).",
  },
  {
    key: "recycleBin",
    label: "Recycle Bin",
    labelVi: "Thùng rác",
    hint: "Permanently empties items currently inside the Windows Recycle Bin.",
    hintVi: "Dọn sạch vĩnh viễn các tệp đang nằm trong Thùng rác Windows.",
  },
];

export function DeepCleanupTab({
  scanResult,
  scanning,
  cleaning,
  closingTargetId,
  progress,
  selectedIds,
  report,
  onRescan,
  onRescanAdmin,
  onToggleId,
  onSelectRecommended,
  onClearSelection,
  onExecuteClean,
  onCloseAndClean,
  onDismissReport,
}: DeepCleanupTabProps) {
  const { tx } = useI18n();
  const grouped = useMemo(() => {
    const targets = scanResult?.targets ?? [];
    return CATEGORY_META.map((meta) => {
      const items = targets.filter((t) => t.category === meta.key);
      const totalBytes = items.reduce((sum, item) => sum + item.sizeBytes, 0);
      return { ...meta, items, totalBytes };
    }).filter((group) => group.items.length > 0);
  }, [scanResult]);

  const selectedTargets = useMemo(() => {
    const targets = scanResult?.targets ?? [];
    return targets.filter((t) => selectedIds.has(t.id));
  }, [scanResult, selectedIds]);

  const selectedBytes = useMemo(
    () => selectedTargets.reduce((sum, t) => sum + t.sizeBytes, 0),
    [selectedTargets],
  );

  // Only count genuine Windows System Junk targets that lacked Admin read permission.
  const protectedTargetsCount = useMemo(
    () =>
      (scanResult?.targets ?? []).filter(
        (t) => t.requiresElevation && t.accessDenied,
      ).length,
    [scanResult],
  );

  const busy = cleaning || closingTargetId !== null;

  return (
    <div className="flex flex-col gap-3">
      {/* Action toolbar: summary on the left, grouped secondary actions + primary CTA on the right */}
      <div className="flex flex-col gap-2 rounded-xl border border-border-subtle bg-panel px-3 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2 text-[13px] font-semibold text-ink">
            <span>{tx("Cleanup Targets", "Hạng mục dọn dẹp")}</span>
            {scanResult && (
              <span className="rounded-md bg-recessed px-2 py-0.5 text-[11px] font-medium tabular-nums text-ink-secondary">
                {tx(
                  `${formatBytes(scanResult.totalReclaimableBytes)} found`,
                  `Tìm thấy ${formatBytes(scanResult.totalReclaimableBytes)}`,
                )}
              </span>
            )}
            {scanResult?.elevatedScan && (
              <span
                data-testid="deep-clean-admin-verified-badge"
                className="inline-flex items-center gap-1 rounded-md bg-status-ready-soft px-2 py-0.5 text-[11px] font-medium text-status-ready"
              >
                <ShieldCheck className="h-3 w-3" weight="fill" />
                <span>{tx("Admin Verified", "Đã quét quyền Admin")}</span>
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Segmented secondary actions */}
            <div className="inline-flex h-8 items-stretch overflow-hidden rounded-lg border border-border-subtle bg-panel">
              <button
                type="button"
                onClick={onSelectRecommended}
                disabled={scanning || cleaning || !scanResult}
                title={tx(
                  "Select the targets Kestrel recommends cleaning",
                  "Chọn các mục Kestrel đề xuất dọn",
                )}
                className="inline-flex cursor-pointer items-center gap-1.5 px-2.5 text-xs font-medium text-ink transition-colors hover:bg-subtle-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-sky-accent disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Sparkle className="h-3.5 w-3.5 text-sky-text" />
                <span>{tx("Select Safe", "Chọn an toàn")}</span>
              </button>
              <span aria-hidden className="w-px bg-border-subtle" />
              <button
                type="button"
                onClick={onClearSelection}
                disabled={scanning || cleaning || selectedIds.size === 0}
                title={tx("Clear the current selection", "Bỏ chọn toàn bộ mục hiện tại")}
                className="inline-flex cursor-pointer items-center px-2.5 text-xs font-medium text-ink-secondary transition-colors hover:bg-subtle-hover hover:text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-sky-accent disabled:cursor-not-allowed disabled:opacity-40"
              >
                {tx("Clear", "Bỏ chọn")}
              </button>
              <span aria-hidden className="w-px bg-border-subtle" />
              <button
                type="button"
                data-testid="deep-clean-rescan-btn"
                onClick={onRescan}
                disabled={scanning || cleaning}
                title={tx(
                  "Rescan safe caches & Windows System Junk (Admin)",
                  "Quét lại cache an toàn & rác hệ thống Windows (Admin)",
                )}
                className="inline-flex cursor-pointer items-center gap-1.5 px-2.5 text-xs font-medium text-ink transition-colors hover:bg-subtle-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-sky-accent disabled:cursor-not-allowed disabled:opacity-40"
              >
                <ArrowsClockwise
                  className={`h-3.5 w-3.5 ${scanning ? "animate-spin" : ""}`}
                />
                <span>
                  {scanning ? tx("Scanning...", "Đang quét...") : tx("Rescan", "Quét lại")}
                </span>
              </button>
            </div>

            <button
              type="button"
              data-testid="deep-clean-execute-btn"
              onClick={onExecuteClean}
              disabled={scanning || cleaning || selectedIds.size === 0}
              className="inline-flex h-8 cursor-pointer items-center gap-2 rounded-lg bg-cta px-3 text-xs font-semibold text-cta-ink transition-colors hover:bg-cta-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-accent disabled:cursor-not-allowed disabled:opacity-50"
            >
              {cleaning ? (
                <CircleNotch className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Trash className="h-3.5 w-3.5" />
              )}
              <span>
                {cleaning
                  ? tx("Cleaning...", "Đang dọn...")
                  : tx("Clean Selected", "Dọn mục đã chọn")}
              </span>
              {!cleaning && (
                <span className="rounded-md bg-cta-ink/10 px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums">
                  {formatBytes(selectedBytes)}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Admin callout gets its own row instead of crowding the action buttons */}
        {!scanResult?.elevatedScan &&
          protectedTargetsCount > 0 &&
          !cleaning && (
            <button
              type="button"
              data-testid="admin-scan-callout"
              onClick={onRescanAdmin ?? onRescan}
              disabled={scanning || cleaning}
              title={tx(
                "Scan protected Windows System Junk folders with Administrator permission (UAC)",
                "Quét thư mục rác hệ thống Windows được bảo vệ với quyền Quản trị (UAC)",
              )}
              className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border border-sky-accent/40 bg-sky-soft px-2.5 py-1.5 text-[11.5px] font-medium text-sky-text transition-colors hover:border-sky-accent disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span className="inline-flex items-center gap-1.5">
                <ShieldCheck className="h-3.5 w-3.5" weight="duotone" />
                <span>
                  {tx(
                    `${protectedTargetsCount} protected · Scan as Admin`,
                    `${protectedTargetsCount} mục được bảo vệ · Quét quyền Admin`,
                  )}
                </span>
              </span>
              <span className="shrink-0 text-[11px] opacity-80">
                {tx("Requires UAC →", "Cần quyền UAC →")}
              </span>
            </button>
          )}
      </div>

      {/* Live Cleanup Progress Bar */}
      {cleaning && (
        <div
          data-testid="deep-clean-progress"
          className="rounded-lg border border-sky-accent/55 bg-sky-soft px-3.5 py-2.5 text-xs text-ink"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 font-semibold text-ink">
              <CircleNotch className="h-3.5 w-3.5 animate-spin text-sky-text" />
              <span>
                {progress
                  ? progress.phase === "elevating"
                    ? tx(
                        `Elevating: ${progress.targetTitle}`,
                        `Đang xin quyền Admin: ${progress.targetTitle}`,
                      )
                    : tx(
                        `Cleaning ${progress.targetTitle} (${progress.currentIndex}/${progress.totalTargets})...`,
                        `Đang dọn ${progress.targetTitle} (${progress.currentIndex}/${progress.totalTargets})...`,
                      )
                  : tx(
                      `Preparing cleanup (${selectedIds.size} targets)...`,
                      `Đang chuẩn bị dọn (${selectedIds.size} mục)...`,
                    )}
              </span>
            </span>
            <span className="font-mono text-[11px] font-medium tabular-nums text-sky-text">
              {progress
                ? tx(
                    `${formatBytes(progress.freedBytesSoFar)} freed · ${progress.deletedFilesSoFar.toLocaleString()} files`,
                    `Đã giải phóng ${formatBytes(progress.freedBytesSoFar)} · ${progress.deletedFilesSoFar.toLocaleString()} tệp`,
                  )
                : tx("Starting...", "Đang bắt đầu...")}
            </span>
          </div>
          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-track">
            <div
              className="h-full rounded-full bg-sky-accent transition-[width] duration-300"
              style={{
                width: `${
                  progress && progress.totalTargets > 0
                    ? Math.max(
                        8,
                        Math.min(
                          100,
                          Math.round(
                            (progress.completedTargetIds.length /
                              progress.totalTargets) *
                              100,
                          ),
                        ),
                      )
                    : 10
                }%`,
              }}
            />
          </div>
        </div>
      )}

      {/* Compact dismissible Post-clean report */}
      {report && !cleaning && (
        <div
          data-testid="deep-clean-report"
          className="rounded-lg border border-status-ready-dot/35 bg-status-ready-soft px-3.5 py-2 text-xs text-ink"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
              <CheckCircle
                className="h-3.5 w-3.5 shrink-0 text-status-ready"
                weight="fill"
              />
              <span className="font-semibold text-status-ready">
                {tx(
                  `Reclaimed ${formatBytes(report.freedBytes)} (${report.deletedFiles} files deleted across ${report.clearedTargets.length} targets)`,
                  `Đã giải phóng ${formatBytes(report.freedBytes)} (xóa ${report.deletedFiles} tệp từ ${report.clearedTargets.length} mục)`,
                )}
              </span>
              {report.skippedFiles > 0 && (
                <span className="text-[11px] text-ink-secondary">
                  {tx(
                    `· ${report.skippedFiles} active/recent skipped`,
                    `· bỏ qua ${report.skippedFiles} tệp đang dùng/mới tạo`,
                  )}
                </span>
              )}
            </span>
            {onDismissReport && (
              <button
                type="button"
                aria-label="Dismiss cleanup summary"
                onClick={onDismissReport}
                className="shrink-0 cursor-pointer rounded p-0.5 text-ink-muted transition-colors hover:bg-subtle hover:text-ink"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          {report.failedTargets.length > 0 && (
            <ul className="mt-1.5 space-y-0.5 text-[11.5px] text-status-error">
              {report.failedTargets.map((f) => (
                <li key={f.targetId}>
                  <span className="font-medium">{f.targetId}:</span> {f.error}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Unified grouped workbench container — immediately visible above the fold */}
      {scanning && !scanResult ? (
        <div className="flex flex-col items-center justify-center gap-2.5 rounded-xl border border-border-subtle bg-panel py-12 text-xs text-ink-secondary">
          <CircleNotch className="h-5 w-5 animate-spin text-sky-text" />
          <span>
            {tx(
              "Measuring temporary files, app caches, and dev stores...",
              "Đang đo dung lượng tệp tạm, bộ nhớ đệm ứng dụng và kho lưu lập trình...",
            )}
          </span>
        </div>
      ) : grouped.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-border-subtle bg-panel py-12 text-xs text-ink-muted">
          <MagnifyingGlass className="h-5 w-5 opacity-70" />
          <span>
            {tx(
              "No reclaimable cache targets detected.",
              "Không phát hiện bộ nhớ đệm rác nào cần dọn.",
            )}
          </span>
        </div>
      ) : (
        <div className="divide-y divide-border-subtle overflow-hidden rounded-xl border border-border-subtle bg-panel">
          {grouped.map((group) => (
            <div key={group.key}>
              <div className="flex items-center justify-between gap-2 border-b border-border-subtle bg-panel-alt px-4 py-2">
                <div>
                  <h3 className="text-xs font-semibold text-ink">
                    {tx(group.label, group.labelVi)}
                  </h3>
                  <p className="text-[11px] text-ink-muted">
                    {tx(group.hint, group.hintVi)}
                  </p>
                </div>
                <span className="shrink-0 font-mono text-xs font-semibold tabular-nums text-ink-secondary">
                  {formatBytes(group.totalBytes)}
                </span>
              </div>

              <ul className="divide-y divide-border-subtle bg-row">
                {group.items.map((item: CleanupTargetEntry) => {
                  const checked = selectedIds.has(item.id);
                  const isClosingThis = closingTargetId === item.id;
                  const isCleaningNow =
                    cleaning &&
                    progress?.targetId === item.id &&
                    progress.phase !== "done";
                  const isCleanedNow =
                    cleaning &&
                    Boolean(progress?.completedTargetIds.includes(item.id));
                  const isQueuedNow =
                    cleaning && checked && !isCleaningNow && !isCleanedNow;
                  return (
                    <li
                      key={item.id}
                      className="flex items-center justify-between gap-3 px-4 py-2.5 transition-colors hover:bg-row-hover"
                    >
                      <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-3">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={cleaning}
                          onChange={() => onToggleId(item.id)}
                          className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer rounded border-border-strong accent-sky-accent"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-[13px] font-medium text-ink">
                              {item.title}
                            </span>
                            {item.isRunning && (
                              <span className="rounded bg-sunset-soft px-1.5 py-0.5 text-[11px] font-medium text-sunset-text">
                                {tx("In Use", "Đang chạy")}
                                {item.runningProcessName
                                  ? ` · ${item.runningProcessName}`
                                  : ""}
                              </span>
                            )}
                            {item.requiresElevation && (
                              <span className="rounded bg-sunset-soft px-1.5 py-0.5 text-[11px] font-medium text-sunset-text">
                                Admin UAC
                              </span>
                            )}
                            {isCleaningNow && (
                              <span className="inline-flex items-center gap-1 rounded bg-sky-soft px-1.5 py-0.5 text-[11px] font-semibold text-sky-text">
                                <CircleNotch className="h-3 w-3 animate-spin" />
                                <span>{tx("Cleaning...", "Đang dọn...")}</span>
                              </span>
                            )}
                            {isCleanedNow && (
                              <span className="inline-flex items-center gap-1 rounded bg-status-ready-soft px-1.5 py-0.5 text-[11px] font-semibold text-status-ready">
                                <CheckCircle className="h-3 w-3" />
                                <span>{tx("Cleaned", "Đã dọn")}</span>
                              </span>
                            )}
                            {isQueuedNow && (
                              <span className="rounded bg-recessed px-1.5 py-0.5 text-[11px] font-medium text-ink-muted">
                                {tx("Queued", "Đang chờ")}
                              </span>
                            )}
                          </div>
                          <p className="text-[11.5px] text-ink-muted">
                            {item.description}
                          </p>
                          <p className="mt-0.5 truncate font-mono text-[11px] text-ink-muted">
                            {item.path}
                          </p>
                        </div>
                      </label>

                      <div className="flex shrink-0 items-center gap-3">
                        {item.isRunning && item.sizeBytes > 0 && !cleaning && (
                          <button
                            type="button"
                            data-testid={`close-and-clean-${item.id}`}
                            disabled={busy || scanning}
                            title={tx(
                              `Close ${item.runningProcessName ?? item.title} and clear its cache`,
                              `Đóng ${item.runningProcessName ?? item.title} và xóa bộ nhớ đệm`,
                            )}
                            onClick={() => onCloseAndClean(item.id)}
                            className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg border border-sunset-accent/60 bg-sunset-soft px-2.5 text-[11px] font-semibold text-sunset-text transition-colors hover:border-sunset-accent hover:bg-sunset-accent/20 disabled:opacity-50"
                          >
                            {isClosingThis ? (
                              <CircleNotch className="h-3 w-3 animate-spin" />
                            ) : (
                              <Power className="h-3 w-3" />
                            )}
                            <span>
                              {isClosingThis
                                ? tx("Closing...", "Đang đóng...")
                                : tx("Close & Clean", "Đóng & Dọn")}
                            </span>
                          </button>
                        )}

                        <div className="min-w-[68px] text-right tabular-nums">
                          {item.requiresElevation &&
                          item.accessDenied &&
                          item.sizeBytes === 0 ? (
                            <span className="text-[11px] font-medium text-ink-muted">
                              {tx("Admin required", "Cần quyền Admin")}
                            </span>
                          ) : (
                            <>
                              <div className="text-xs font-semibold text-ink">
                                {formatBytes(item.sizeBytes)}
                              </div>
                              <div className="text-[11px] text-ink-muted">
                                {tx(
                                  `${item.fileCount.toLocaleString()} items`,
                                  `${item.fileCount.toLocaleString()} mục`,
                                )}
                              </div>
                            </>
                          )}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
