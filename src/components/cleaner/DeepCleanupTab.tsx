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
  hint: string;
}[] = [
  {
    key: "safeTemp",
    label: "Safe Temp",
    hint: "Skips files modified within the last 15 minutes and locked files.",
  },
  {
    key: "appCache",
    label: "App & Browser Caches",
    hint: "Web & GPU cache folders only — never touches Cookies, Logins, or History.",
  },
  {
    key: "windowsSystem",
    label: "Windows System Junk (Admin)",
    hint: "Static allowlist — prompts native Windows UAC once when selected.",
  },
  {
    key: "devCache",
    label: "Global Dev Caches",
    hint: "Optional package manager caches (pnpm, npm, pip, Cargo, NuGet, Gradle).",
  },
  {
    key: "recycleBin",
    label: "Recycle Bin",
    hint: "Permanently empties items currently inside the Windows Recycle Bin.",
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
  onToggleId,
  onSelectRecommended,
  onClearSelection,
  onExecuteClean,
  onCloseAndClean,
  onDismissReport,
}: DeepCleanupTabProps) {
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
      {/* Compact single-row action toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-[13px] font-semibold text-ink">
          <span>Cleanup Targets</span>
          {scanResult && (
            <span className="rounded-md bg-panel px-2 py-0.5 text-[11px] font-medium tabular-nums text-ink-secondary">
              {formatBytes(scanResult.totalReclaimableBytes)} found
            </span>
          )}
          {scanResult?.elevatedScan ? (
            <span
              data-testid="deep-clean-admin-verified-badge"
              className="inline-flex items-center gap-1 rounded-md bg-status-ready-soft px-2 py-0.5 text-[11px] font-medium text-status-ready"
            >
              <ShieldCheck className="h-3 w-3" weight="fill" />
              <span>Admin Verified</span>
            </span>
          ) : (
            protectedTargetsCount > 0 &&
            !cleaning && (
              <button
                type="button"
                data-testid="admin-scan-callout"
                onClick={onRescan}
                disabled={scanning || cleaning}
                title="Scan protected Windows System Junk folders with Administrator permission (UAC)"
                className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-sky-accent/45 bg-sky-soft px-2 py-0.5 text-[11px] font-medium text-sky-text transition-colors hover:border-sky-accent disabled:opacity-50"
              >
                <ShieldCheck className="h-3 w-3" weight="duotone" />
                <span>
                  {protectedTargetsCount} protected · Scan as Admin
                </span>
              </button>
            )
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onSelectRecommended}
            disabled={scanning || cleaning || !scanResult}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border-subtle bg-panel px-2.5 text-xs font-medium text-ink transition-colors hover:border-border-strong hover:bg-subtle-hover focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-accent disabled:opacity-50"
          >
            <Sparkle className="h-3.5 w-3.5 text-sky-text" />
            <span>Select Safe</span>
          </button>
          <button
            type="button"
            onClick={onClearSelection}
            disabled={scanning || cleaning || selectedIds.size === 0}
            className="inline-flex h-8 cursor-pointer items-center rounded-lg border border-border-subtle bg-panel px-2.5 text-xs font-medium text-ink-secondary transition-colors hover:border-border-strong hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-accent disabled:opacity-50"
          >
            Clear
          </button>
          <button
            type="button"
            data-testid="deep-clean-rescan-btn"
            onClick={onRescan}
            disabled={scanning || cleaning}
            title="Rescan safe caches & Windows System Junk (Admin)"
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border-subtle bg-panel px-2.5 text-xs font-medium text-ink transition-colors hover:border-border-strong hover:bg-subtle-hover focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-accent disabled:opacity-50"
          >
            <ArrowsClockwise
              className={`h-3.5 w-3.5 ${scanning ? "animate-spin" : ""}`}
            />
            <span>{scanning ? "Scanning..." : "Rescan"}</span>
          </button>
          <button
            type="button"
            data-testid="deep-clean-execute-btn"
            onClick={onExecuteClean}
            disabled={scanning || cleaning || selectedIds.size === 0}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-cta px-3.5 text-xs font-semibold text-cta-ink transition-colors hover:bg-cta-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-accent disabled:opacity-50"
          >
            {cleaning ? (
              <CircleNotch className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Trash className="h-3.5 w-3.5" />
            )}
            <span>
              {cleaning
                ? "Cleaning..."
                : `Clean Selected (${formatBytes(selectedBytes)})`}
            </span>
          </button>
        </div>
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
                    ? `Elevating: ${progress.targetTitle}`
                    : `Cleaning ${progress.targetTitle} (${progress.currentIndex}/${progress.totalTargets})...`
                  : `Preparing cleanup (${selectedIds.size} targets)...`}
              </span>
            </span>
            <span className="font-mono text-[11px] font-medium tabular-nums text-sky-text">
              {progress
                ? `${formatBytes(progress.freedBytesSoFar)} freed · ${progress.deletedFilesSoFar.toLocaleString()} files`
                : "Starting..."}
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
                Reclaimed {formatBytes(report.freedBytes)} ({report.deletedFiles}{" "}
                files deleted across {report.clearedTargets.length} targets)
              </span>
              {report.skippedFiles > 0 && (
                <span className="text-[11px] text-ink-secondary">
                  · {report.skippedFiles} active/recent skipped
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
          <CircleNotch className="h-5 w-5 animate-spin text-sky-accent" />
          <span>Measuring temporary files, app caches, and dev stores...</span>
        </div>
      ) : grouped.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-border-subtle bg-panel py-12 text-xs text-ink-muted">
          <MagnifyingGlass className="h-5 w-5 opacity-70" />
          <span>No reclaimable cache targets detected.</span>
        </div>
      ) : (
        <div className="divide-y divide-border-subtle overflow-hidden rounded-xl border border-border-subtle bg-panel">
          {grouped.map((group) => (
            <div key={group.key}>
              <div className="flex items-center justify-between gap-2 border-b border-border-subtle bg-panel-alt px-4 py-2">
                <div>
                  <h3 className="text-xs font-semibold text-ink">
                    {group.label}
                  </h3>
                  <p className="text-[11px] text-ink-muted">{group.hint}</p>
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
                                In Use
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
                                <span>Cleaning...</span>
                              </span>
                            )}
                            {isCleanedNow && (
                              <span className="inline-flex items-center gap-1 rounded bg-status-ready-soft px-1.5 py-0.5 text-[11px] font-semibold text-status-ready">
                                <CheckCircle className="h-3 w-3" />
                                <span>Cleaned</span>
                              </span>
                            )}
                            {isQueuedNow && (
                              <span className="rounded bg-recessed px-1.5 py-0.5 text-[11px] font-medium text-ink-muted">
                                Queued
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
                            title={`Close ${item.runningProcessName ?? item.title} and clear its cache`}
                            onClick={() => onCloseAndClean(item.id)}
                            className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg border border-sunset-accent/60 bg-sunset-soft px-2.5 text-[11px] font-semibold text-sunset-text transition-colors hover:border-sunset-accent hover:bg-sunset-accent/20 disabled:opacity-50"
                          >
                            {isClosingThis ? (
                              <CircleNotch className="h-3 w-3 animate-spin" />
                            ) : (
                              <Power className="h-3 w-3" />
                            )}
                            <span>
                              {isClosingThis ? "Closing..." : "Close & Clean"}
                            </span>
                          </button>
                        )}

                        <div className="min-w-[68px] text-right tabular-nums">
                          {item.requiresElevation &&
                          item.accessDenied &&
                          item.sizeBytes === 0 ? (
                            <span className="text-[11px] font-medium text-ink-muted">
                              Admin required
                            </span>
                          ) : (
                            <>
                              <div className="text-xs font-semibold text-ink">
                                {formatBytes(item.sizeBytes)}
                              </div>
                              <div className="text-[11px] text-ink-muted">
                                {item.fileCount.toLocaleString()} items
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
