import {
  Warning,
  CheckCircle,
  MagnifyingGlass,
  CircleNotch,
  Power,
  ArrowsClockwise,
  ShieldCheck,
  ShieldWarning,
  Sparkle,
  Trash,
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
    hint: "Strictly web & GPU cache folders — never touches Cookies, Logins, or History.",
  },
  {
    key: "windowsSystem",
    label: "Windows System Junk (Admin)",
    hint: "Static allowlist only — prompts native Windows UAC once when selected.",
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

  const selectedRequiresUac = useMemo(
    () => selectedTargets.some((t) => t.requiresElevation),
    [selectedTargets],
  );

  const runningAppsWithCache = useMemo(
    () =>
      (scanResult?.targets ?? []).filter(
        (t) => t.isRunning && t.sizeBytes > 0,
      ),
    [scanResult],
  );

  const runningAppsTotalBytes = useMemo(
    () => runningAppsWithCache.reduce((sum, t) => sum + t.sizeBytes, 0),
    [runningAppsWithCache],
  );

  const accessDeniedTargets = useMemo(
    () => (scanResult?.targets ?? []).filter((t) => t.accessDenied),
    [scanResult],
  );

  const busy = cleaning || closingTargetId !== null;

  return (
    <div className="flex flex-col gap-4">
      {/* Action toolbar — flat strip without redundant outer card */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-[13px] font-semibold text-ink">
            <span>Cleanup Preview</span>
            {scanResult && (
              <span className="rounded-md bg-panel px-2 py-0.5 text-[11px] font-medium tabular-nums text-ink-secondary">
                {formatBytes(scanResult.totalReclaimableBytes)} found
              </span>
            )}
            {scanResult?.elevatedScan && (
              <span
                data-testid="deep-clean-admin-verified-badge"
                className="inline-flex items-center gap-1 rounded-md bg-status-ready-soft px-2 py-0.5 text-[11px] font-medium text-status-ready"
              >
                <ShieldCheck className="h-3 w-3" weight="fill" />
                <span>Admin Verified</span>
              </span>
            )}
          </div>
          <p className="mt-0.5 text-xs text-ink-muted">
            Safe Temp &amp; recreatable caches are cleared directly.
          </p>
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

      {/* Live Cleanup Progress Card */}
      {cleaning && (
        <div
          data-testid="deep-clean-progress"
          className="rounded-xl border border-sky-accent/60 bg-sky-soft px-4 py-3 text-xs text-ink"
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
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-track">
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

      {/* Post-clean report */}
      {report && (
        <div
          data-testid="deep-clean-report"
          className="rounded-xl border border-status-ready-dot/40 bg-status-ready-soft px-4 py-3 text-xs text-ink"
        >
          <div className="flex items-center gap-2 font-semibold text-status-ready">
            <CheckCircle className="h-4 w-4 shrink-0" />
            <span>
              Reclaimed {formatBytes(report.freedBytes)} ({report.deletedFiles}{" "}
              files deleted across {report.clearedTargets.length} targets)
            </span>
          </div>
          {report.skippedFiles > 0 && (
            <p className="mt-1 text-ink-secondary">
              Skipped {report.skippedFiles} active or recently created (&lt; 15
              min) files to protect running apps.
            </p>
          )}
          {report.failedTargets.length > 0 && (
            <ul className="mt-2 space-y-1 text-status-error">
              {report.failedTargets.map((f) => (
                <li key={f.targetId}>
                  <span className="font-medium">{f.targetId}:</span> {f.error}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* In-Use Apps Callout Card (PC-Manager-style Close & Clean) */}
      {runningAppsWithCache.length > 0 && !cleaning && (
        <div
          data-testid="in-use-apps-card"
          className="overflow-hidden rounded-xl border border-sunset-accent/55 bg-panel"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-sunset-soft px-4 py-2.5 text-xs">
            <span className="inline-flex items-center gap-2 font-semibold text-ink">
              <Warning className="h-4 w-4 shrink-0 text-sunset-text" />
              <span>
                {runningAppsWithCache.length}{" "}
                {runningAppsWithCache.length === 1 ? "app is" : "apps are"} in
                use — close &amp; clear to unlock{" "}
                <span className="font-mono tabular-nums text-sunset-text">
                  {formatBytes(runningAppsTotalBytes)}
                </span>
              </span>
            </span>
            <span className="text-[11px] text-ink-secondary">
              Only closes the app when you click its button
            </span>
          </div>
          <ul className="divide-y divide-border-subtle">
            {runningAppsWithCache.map((app) => {
              const isClosingThis = closingTargetId === app.id;
              return (
                <li
                  key={app.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 font-medium text-ink">
                      <span>{app.title}</span>
                      {app.runningProcessName && (
                        <span className="rounded bg-recessed px-1.5 py-0.5 font-mono text-[11px] text-ink-muted">
                          {app.runningProcessName}
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-[11px] text-ink-muted">
                      Active file locks prevent full cleanup while running.
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2.5">
                    <span className="font-mono text-xs font-semibold tabular-nums text-ink">
                      {formatBytes(app.sizeBytes)}
                    </span>
                    <button
                      type="button"
                      data-testid={`close-and-clean-${app.id}`}
                      disabled={busy || scanning}
                      onClick={() => onCloseAndClean(app.id)}
                      className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg border border-sunset-accent bg-sunset-soft px-2.5 text-[11.5px] font-semibold text-sunset-text transition-colors hover:bg-sunset-accent/25 disabled:opacity-50"
                    >
                      {isClosingThis ? (
                        <CircleNotch className="h-3 w-3 animate-spin" />
                      ) : (
                        <Power className="h-3 w-3" />
                      )}
                      <span>
                        {isClosingThis ? "Closing & Cleaning..." : "Close & Clean"}
                      </span>
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {/* Protected folders callout — explains why C:\Windows\Temp / Prefetch need Admin Scan */}
      {accessDeniedTargets.length > 0 && !scanResult?.elevatedScan && !cleaning && (
        <div
          data-testid="admin-scan-callout"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sky-accent/45 bg-sky-soft px-4 py-2.5 text-xs text-ink"
        >
          <span className="inline-flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 shrink-0 text-sky-text" weight="duotone" />
            <span>
              <strong>{accessDeniedTargets.length}</strong> protected Windows{" "}
              {accessDeniedTargets.length === 1 ? "folder requires" : "folders require"}{" "}
              Administrator permission to measure exact size (e.g.{" "}
              <span className="font-mono text-[11px]">{accessDeniedTargets[0].title}</span>).
            </span>
          </span>
          <button
            type="button"
            data-testid="admin-scan-retry-btn"
            onClick={onRescan}
            disabled={scanning || cleaning}
            className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-sky-accent/60 bg-panel px-2.5 text-[11.5px] font-semibold text-sky-text transition-colors hover:bg-sky-accent/15 disabled:opacity-50"
          >
            {scanning ? (
              <CircleNotch className="h-3 w-3 animate-spin" />
            ) : (
              <ShieldCheck className="h-3 w-3" weight="duotone" />
            )}
            <span>{scanning ? "Scanning..." : "Retry as Admin (UAC)"}</span>
          </button>
        </div>
      )}

      {/* UAC notice when Windows System Junk is selected */}
      {selectedRequiresUac && (
        <div className="flex items-center gap-2 rounded-lg border border-sunset-accent/50 bg-sunset-soft px-3.5 py-2 text-xs text-ink">
          <ShieldWarning className="h-3.5 w-3.5 shrink-0 text-sunset-text" />
          <span>
            Windows System Junk targets will request one native Administrator
            (UAC) prompt.
          </span>
        </div>
      )}

      {/* Scanning state / Unified grouped workbench container */}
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
              <div className="flex items-center justify-between gap-2 border-b border-border-subtle bg-panel-alt px-4 py-2.5">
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
                    <li key={item.id}>
                      <label className="flex cursor-pointer items-center justify-between gap-3 px-4 py-2.5 transition-colors hover:bg-row-hover">
                        <div className="flex min-w-0 flex-1 items-start gap-3">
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
                                <span className="rounded bg-sunset-soft px-1.5 py-0.5 text-[11px] font-semibold text-sunset-text">
                                  In Use
                                </span>
                              )}
                              {item.requiresElevation && (
                                <span className="rounded bg-sunset-soft px-1.5 py-0.5 text-[11px] font-semibold text-sunset-text">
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
                        </div>

                        <div className="shrink-0 text-right tabular-nums">
                          {item.accessDenied && item.sizeBytes === 0 ? (
                            <>
                              <div className="text-xs font-semibold text-sunset-text">
                                Admin scan
                              </div>
                              <div className="text-[11px] text-ink-muted">
                                Protected folder
                              </div>
                            </>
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
                      </label>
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
