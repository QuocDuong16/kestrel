import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Database,
  File,
  Folder,
  Loader2,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { formatBytes } from "../lib/format";
import {
  checkRunningProcesses,
  closeRunningProcesses,
  executeLeftoverCleanup,
  listInstalledApps,
  runNativeUninstaller,
  scanAppLeftovers,
  type CleanupReport,
  type InstalledApp,
  type LeftoverItem,
  type LeftoverScanResult,
  type RunningProcessInfo,
  type UninstallRunResult,
} from "../lib/tauri";

type SizeFilter = "all" | "50mb" | "200mb" | "500mb";
type SortOrder = "name" | "size-desc";

type WorkflowStage =
  | { kind: "list" }
  | {
      kind: "confirm-close-processes";
      app: InstalledApp;
      processes: RunningProcessInfo[];
      closing: boolean;
    }
  | { kind: "running-native"; app: InstalledApp }
  | {
      kind: "review-leftovers";
      app: InstalledApp;
      nativeResult: UninstallRunResult | null;
      scan: LeftoverScanResult;
    }
  | {
      kind: "cleaning";
      app: InstalledApp;
    }
  | {
      kind: "done";
      app: InstalledApp;
      report: CleanupReport;
    };

function minKbForSizeFilter(filter: SizeFilter): number {
  switch (filter) {
    case "50mb":
      return 50 * 1024;
    case "200mb":
      return 200 * 1024;
    case "500mb":
      return 500 * 1024;
    default:
      return 0;
  }
}

const SELECT_CLASS =
  "h-9 w-full rounded-lg border border-border-subtle bg-recessed px-2.5 text-xs text-ink transition-colors focus:border-sky-accent focus:outline-none";

const SUBTLE_BTN_CLASS =
  "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border-subtle bg-panel px-2.5 text-xs font-medium text-ink transition-colors hover:border-border-strong hover:bg-subtle-hover disabled:opacity-50";

export function UninstallerView() {
  const [apps, setApps] = useState<InstalledApp[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [publisherFilter, setPublisherFilter] = useState<string>("all");
  const [sizeFilter, setSizeFilter] = useState<SizeFilter>("all");
  const [sortOrder, setSortOrder] = useState<SortOrder>("name");

  const [stage, setStage] = useState<WorkflowStage>({ kind: "list" });
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [createRestorePoint, setCreateRestorePoint] = useState(true);

  const loadApps = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const list = await listInstalledApps();
      setApps(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void listInstalledApps()
      .then((list) => {
        if (active) {
          setApps(list);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const publishers = useMemo(() => {
    const unique = new Set<string>();
    for (const app of apps) {
      if (app.publisher && app.publisher.trim()) {
        unique.add(app.publisher.trim());
      }
    }
    return [...unique].sort((a, b) => a.localeCompare(b));
  }, [apps]);

  const filteredApps = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    const minKb = minKbForSizeFilter(sizeFilter);

    const matched = apps.filter((app) => {
      if (app.estimatedSizeKb < minKb) {
        return false;
      }
      if (
        publisherFilter !== "all" &&
        (app.publisher ?? "").trim() !== publisherFilter
      ) {
        return false;
      }
      if (!query) {
        return true;
      }
      return (
        app.displayName.toLowerCase().includes(query) ||
        (app.publisher ?? "").toLowerCase().includes(query)
      );
    });

    if (sortOrder === "size-desc") {
      return [...matched].sort((a, b) => b.estimatedSizeKb - a.estimatedSizeKb);
    }
    return [...matched].sort((a, b) =>
      a.displayName.localeCompare(b.displayName),
    );
  }, [apps, publisherFilter, searchQuery, sizeFilter, sortOrder]);

  const enterReviewStage = useCallback(
    (
      app: InstalledApp,
      nativeResult: UninstallRunResult | null,
      scan: LeftoverScanResult,
    ) => {
      const defaultSelected = new Set(
        scan.items
          .filter((item) => item.confidence === "high")
          .map((item) => item.id),
      );
      setSelectedIds(defaultSelected);
      setStage({ kind: "review-leftovers", app, nativeResult, scan });
    },
    [],
  );

  const proceedWithNativeUninstall = useCallback(
    async (app: InstalledApp) => {
      setError(null);
      setStage({ kind: "running-native", app });
      try {
        const nativeResult = await runNativeUninstaller(app);
        const scan = await scanAppLeftovers(app);
        enterReviewStage(app, nativeResult, scan);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        setStage({ kind: "list" });
      }
    },
    [enterReviewStage],
  );

  const handleStartUninstall = useCallback(
    async (app: InstalledApp) => {
      setError(null);
      try {
        const running = await checkRunningProcesses(app);
        if (running.length > 0) {
          setStage({
            kind: "confirm-close-processes",
            app,
            processes: running,
            closing: false,
          });
          return;
        }
      } catch {
        // Proceed even if process enumeration is unavailable.
      }
      await proceedWithNativeUninstall(app);
    },
    [proceedWithNativeUninstall],
  );

  const handleCloseProcessesAndUninstall = useCallback(async () => {
    if (stage.kind !== "confirm-close-processes") return;
    const { app, processes } = stage;
    setStage({ kind: "confirm-close-processes", app, processes, closing: true });
    try {
      await closeRunningProcesses(processes.map((p) => p.pid));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
    await proceedWithNativeUninstall(app);
  }, [proceedWithNativeUninstall, stage]);

  const handleScanOnly = useCallback(
    async (app: InstalledApp) => {
      setError(null);
      setStage({ kind: "running-native", app });
      try {
        const scan = await scanAppLeftovers(app);
        enterReviewStage(app, null, scan);
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        setStage({ kind: "list" });
      }
    },
    [enterReviewStage],
  );

  const toggleItemSelection = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, []);

  const handleConfirmCleanup = useCallback(async () => {
    if (stage.kind !== "review-leftovers") {
      return;
    }
    const confirmedItems: LeftoverItem[] = stage.scan.items.filter((item) =>
      selectedIds.has(item.id),
    );
    if (confirmedItems.length === 0) {
      return;
    }

    const targetApp = stage.app;
    setError(null);
    setStage({ kind: "cleaning", app: targetApp });
    try {
      const report = await executeLeftoverCleanup({
        appId: targetApp.id,
        appName: targetApp.displayName,
        selectedItems: confirmedItems,
        createRestorePoint,
      });
      setStage({ kind: "done", app: targetApp, report });
      void loadApps();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setStage({ kind: "list" });
    }
  }, [createRestorePoint, loadApps, selectedIds, stage]);

  return (
    <section
      aria-labelledby="uninstaller-heading"
      className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-4"
    >
      {/* Top workbench strip */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle pb-4">
        <div className="flex flex-wrap items-center gap-3">
          <h2
            id="uninstaller-heading"
            className="text-base font-semibold tracking-tight text-ink"
          >
            Deep Uninstaller
          </h2>
          <span className="inline-flex items-center gap-1.5 text-xs text-ink-muted">
            <ShieldCheck className="h-3.5 w-3.5 text-status-ready" />
            <span>
              System32 &amp; core Windows paths blocked · .reg backup + Recycle
              Bin
            </span>
          </span>
        </div>

        {stage.kind === "list" && (
          <button
            type="button"
            onClick={() => void loadApps()}
            disabled={loading}
            className={SUBTLE_BTN_CLASS}
          >
            <RefreshCw
              className={`h-3.5 w-3.5 text-ink-secondary ${loading ? "animate-spin" : ""}`}
            />
            <span>Refresh</span>
          </button>
        )}
      </header>

      {error && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-lg border border-status-error-border bg-status-error-soft px-3 py-2 text-xs text-status-error"
        >
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {stage.kind === "list" && (
        <div className="flex flex-1 flex-col overflow-hidden rounded-xl border border-border-subtle bg-panel">
          {/* Structured filter row */}
          <div className="grid grid-cols-1 gap-3 border-b border-border-subtle p-4 md:grid-cols-12">
            <div className="md:col-span-5">
              <label className="mb-1.5 block text-[11px] font-medium text-ink-secondary">
                Application
              </label>
              <div className="flex h-9 items-center gap-2 rounded-lg border border-border-subtle bg-recessed px-2.5 transition-colors focus-within:border-sky-accent">
                <Search className="h-3.5 w-3.5 shrink-0 text-ink-muted" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder="Search installed apps or publisher..."
                  aria-label="Filter installed applications"
                  className="min-w-0 flex-1 bg-transparent text-xs text-ink placeholder:text-ink-muted focus:outline-none"
                />
              </div>
            </div>

            <div className="md:col-span-3">
              <label className="mb-1.5 block text-[11px] font-medium text-ink-secondary">
                Publisher
              </label>
              <select
                aria-label="Filter by publisher"
                value={publisherFilter}
                onChange={(event) => setPublisherFilter(event.target.value)}
                className={SELECT_CLASS}
              >
                <option value="all">All publishers</option>
                {publishers.map((pub) => (
                  <option key={pub} value={pub}>
                    {pub}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-2">
              <label className="mb-1.5 block text-[11px] font-medium text-ink-secondary">
                Minimum size
              </label>
              <select
                aria-label="Filter by size"
                value={sizeFilter}
                onChange={(event) =>
                  setSizeFilter(event.target.value as SizeFilter)
                }
                className={SELECT_CLASS}
              >
                <option value="all">All sizes</option>
                <option value="50mb">&gt; 50 MB</option>
                <option value="200mb">&gt; 200 MB</option>
                <option value="500mb">&gt; 500 MB</option>
              </select>
            </div>

            <div className="md:col-span-2">
              <label className="mb-1.5 block text-[11px] font-medium text-ink-secondary">
                Sort
              </label>
              <select
                aria-label="Sort applications"
                value={sortOrder}
                onChange={(event) =>
                  setSortOrder(event.target.value as SortOrder)
                }
                className={SELECT_CLASS}
              >
                <option value="name">Name A–Z</option>
                <option value="size-desc">Largest first</option>
              </select>
            </div>
          </div>

          <div className="flex items-center justify-between border-b border-border-subtle bg-panel-alt px-4 py-2 text-[11px] text-ink-muted">
            <span className="tabular-nums">
              {filteredApps.length} installed{" "}
              {filteredApps.length === 1 ? "application" : "applications"}
            </span>
            <span>Native uninstall, then dry-run leftover review</span>
          </div>

          {loading ? (
            <div className="flex flex-1 flex-col items-center justify-center py-16 text-xs text-ink-muted">
              <Loader2 className="mb-2 h-4 w-4 animate-spin text-sky-text" />
              <span>Reading installed applications...</span>
            </div>
          ) : filteredApps.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center py-16 text-center">
              <p className="text-[13px] font-medium text-ink">
                No matching applications
              </p>
              <p className="mt-1 max-w-sm text-xs text-ink-muted">
                Try clearing the search term or adjusting the publisher and size
                filters.
              </p>
            </div>
          ) : (
            <ul
              className="divide-y divide-border-subtle bg-row"
              aria-label="Installed applications"
            >
              {filteredApps.map((app) => (
                <li
                  key={app.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 transition-colors hover:bg-row-hover"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-[13px] font-medium text-ink">
                        {app.displayName}
                      </span>
                      {app.displayVersion && (
                        <span className="shrink-0 font-mono text-[11px] text-ink-muted tabular-nums">
                          v{app.displayVersion}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11.5px] text-ink-muted">
                      <span>{app.publisher ?? "Unknown publisher"}</span>
                      {app.estimatedSizeKb > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-medium text-ink-secondary tabular-nums">
                            {formatBytes(app.estimatedSizeKb * 1024)}
                          </span>
                        </>
                      )}
                      {app.installLocation && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="truncate font-mono text-[11px]">
                            {app.installLocation}
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleScanOnly(app)}
                      title="Dry-run leftover scan without launching vendor uninstaller"
                      className="h-7 cursor-pointer rounded-lg border border-border-subtle bg-subtle px-2.5 text-[11.5px] font-medium text-ink transition-colors hover:border-border-strong hover:bg-subtle-hover"
                    >
                      Scan Leftovers
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleStartUninstall(app)}
                      aria-label={`Uninstall ${app.displayName}`}
                      className="h-7 cursor-pointer rounded-lg bg-cta px-3 text-[11.5px] font-semibold text-cta-ink transition-colors hover:bg-cta-hover"
                    >
                      Uninstall
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {stage.kind === "confirm-close-processes" && (
        <div className="rounded-xl border border-border-subtle bg-panel p-5">
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-sunset-text" />
            <div className="min-w-0 flex-1">
              <h3 className="text-sm font-semibold text-ink">
                {stage.app.displayName} is currently running
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-ink-secondary">
                Close these background processes before uninstalling to prevent
                file-in-use locks during removal and leftover cleanup.
              </p>

              <ul
                className="mt-3 divide-y divide-border-subtle overflow-hidden rounded-lg border border-border-subtle bg-recessed text-xs"
                aria-label="Running processes"
              >
                {stage.processes.map((proc) => (
                  <li
                    key={proc.pid}
                    className="flex items-center justify-between gap-2 px-3 py-2"
                  >
                    <span className="font-mono font-medium text-ink">
                      {proc.name}
                    </span>
                    <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                      PID {proc.pid}
                    </span>
                  </li>
                ))}
              </ul>

              <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={stage.closing}
                  onClick={() => setStage({ kind: "list" })}
                  className={SUBTLE_BTN_CLASS}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={stage.closing}
                  onClick={() => void proceedWithNativeUninstall(stage.app)}
                  className={SUBTLE_BTN_CLASS}
                >
                  Continue Anyway
                </button>
                <button
                  type="button"
                  disabled={stage.closing}
                  onClick={() => void handleCloseProcessesAndUninstall()}
                  className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-cta px-3.5 text-xs font-semibold text-cta-ink transition-colors hover:bg-cta-hover disabled:opacity-60"
                >
                  {stage.closing && (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  )}
                  <span>Close App &amp; Uninstall</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {stage.kind === "running-native" && (
        <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-border-subtle bg-panel py-16 text-center">
          <Loader2 className="mb-3 h-6 w-6 animate-spin text-sky-text" />
          <h3 className="text-sm font-semibold text-ink">
            Uninstalling {stage.app.displayName}
          </h3>
          <p className="mt-1 max-w-md text-xs text-ink-muted">
            Waiting for the vendor&apos;s uninstaller to finish before scanning
            for leftovers...
          </p>
        </div>
      )}

      {stage.kind === "review-leftovers" && (
        <div className="flex flex-1 flex-col overflow-hidden rounded-xl border border-border-subtle bg-panel">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle px-4 py-3">
            <div>
              <h3 className="text-sm font-semibold text-ink">
                Dry-Run Leftover Preview — {stage.app.displayName}
              </h3>
              <p className="mt-0.5 text-xs text-ink-secondary">
                {stage.nativeResult
                  ? stage.nativeResult.message
                  : "Dry-run scan complete. Only High-confidence items are pre-selected."}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setStage({ kind: "list" })}
              className={SUBTLE_BTN_CLASS}
            >
              <ArrowLeft className="h-3.5 w-3.5 text-ink-secondary" />
              <span>Back to Apps</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-panel-alt px-4 py-2 text-xs">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  setSelectedIds(
                    new Set(
                      stage.scan.items
                        .filter((i) => i.confidence === "high")
                        .map((i) => i.id),
                    ),
                  )
                }
                className="h-7 cursor-pointer rounded-lg border border-border-subtle bg-subtle px-2.5 text-[11.5px] font-medium text-ink hover:bg-subtle-hover"
              >
                Select High Only
              </button>
              <button
                type="button"
                onClick={() =>
                  setSelectedIds(new Set(stage.scan.items.map((i) => i.id)))
                }
                className="h-7 cursor-pointer rounded-lg border border-border-subtle bg-subtle px-2.5 text-[11.5px] font-medium text-ink hover:bg-subtle-hover"
              >
                Select All
              </button>
              <button
                type="button"
                onClick={() => setSelectedIds(new Set())}
                className="h-7 cursor-pointer rounded-lg border border-border-subtle bg-subtle px-2.5 text-[11.5px] font-medium text-ink-secondary hover:bg-subtle-hover hover:text-ink"
              >
                Clear
              </button>
            </div>

            <div className="flex items-center gap-3 text-[11.5px] text-ink-muted tabular-nums">
              <span>
                {stage.scan.items.length} found (
                {formatBytes(stage.scan.totalReclaimableBytes)})
              </span>
              {stage.scan.skippedBlockedCount > 0 && (
                <span className="font-medium text-status-ready">
                  {stage.scan.skippedBlockedCount} protected paths shielded
                </span>
              )}
            </div>
          </div>

          {stage.scan.items.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center py-16 text-center">
              <CheckCircle2 className="mb-2 h-5 w-5 text-status-ready" />
              <h3 className="text-[13px] font-medium text-ink">
                No leftover files or registry entries found
              </h3>
              <p className="mt-1 max-w-sm text-xs text-ink-muted">
                The vendor uninstaller left this system clean.
              </p>
            </div>
          ) : (
            <ul
              className="divide-y divide-border-subtle bg-row"
              aria-label="Detected leftover items"
            >
              {stage.scan.items.map((item) => {
                const checked = selectedIds.has(item.id);
                const isHigh = item.confidence === "high";
                return (
                  <li
                    key={item.id}
                    className={`px-4 py-2.5 transition-colors ${
                      checked ? "bg-sky-soft" : "hover:bg-row-hover"
                    }`}
                  >
                    <label className="flex cursor-pointer items-start gap-3">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleItemSelection(item.id)}
                        aria-label={`Select ${item.path}`}
                        className="mt-0.5 h-3.5 w-3.5 accent-cta"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          {item.kind === "registryKey" ? (
                            <Database className="h-3.5 w-3.5 shrink-0 text-ink-secondary" />
                          ) : item.kind === "directory" ? (
                            <Folder className="h-3.5 w-3.5 shrink-0 text-ink-secondary" />
                          ) : (
                            <File className="h-3.5 w-3.5 shrink-0 text-ink-secondary" />
                          )}
                          <span className="break-all font-mono text-xs text-ink">
                            {item.path}
                          </span>
                          <span
                            className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] font-semibold uppercase ${
                              isHigh
                                ? "bg-status-ready-soft text-status-ready"
                                : "bg-sunset-soft text-sunset-text"
                            }`}
                          >
                            {item.confidence}
                          </span>
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-ink-muted">
                          <span>{item.reason}</span>
                          {item.sizeBytes > 0 && (
                            <span className="text-ink-secondary tabular-nums">
                              {formatBytes(item.sizeBytes)}
                            </span>
                          )}
                        </div>
                      </div>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}

          <div className="mt-auto flex flex-wrap items-center justify-between gap-4 border-t border-border-subtle bg-panel-alt px-4 py-3">
            <label className="flex cursor-pointer items-center gap-2 text-xs text-ink-secondary">
              <input
                type="checkbox"
                checked={createRestorePoint}
                onChange={(event) =>
                  setCreateRestorePoint(event.target.checked)
                }
                className="h-3.5 w-3.5 accent-cta"
              />
              <span>
                Create Windows System Restore Point (if Admin) &amp; export{" "}
                <code>.reg</code> backup
              </span>
            </label>

            <button
              type="button"
              disabled={selectedIds.size === 0}
              onClick={() => void handleConfirmCleanup()}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-cta px-3.5 text-xs font-semibold text-cta-ink transition-colors hover:bg-cta-hover disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Move to Recycle Bin ({selectedIds.size})</span>
            </button>
          </div>
        </div>
      )}

      {stage.kind === "cleaning" && (
        <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-border-subtle bg-panel py-16 text-center">
          <Loader2 className="mb-3 h-6 w-6 animate-spin text-sky-text" />
          <h3 className="text-sm font-semibold text-ink">
            Backing up Registry &amp; moving leftovers to Recycle Bin...
          </h3>
          <p className="mt-1 max-w-md text-xs text-ink-muted">
            Exporting selected registry keys to <code>.reg</code> files before
            cleanup.
          </p>
        </div>
      )}

      {stage.kind === "done" && (
        <div className="rounded-xl border border-border-subtle bg-panel p-5">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-status-ready" />
              <div>
                <h3 className="text-sm font-semibold text-ink">
                  Deep cleanup complete — {stage.app.displayName}
                </h3>
                <p className="mt-0.5 text-xs text-ink-secondary">
                  {stage.report.restorePointNote}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setStage({ kind: "list" })}
              className={SUBTLE_BTN_CLASS}
            >
              Done
            </button>
          </div>

          <dl className="mt-4 grid grid-cols-3 divide-x divide-border-subtle rounded-lg border border-border-subtle bg-recessed text-xs">
            <div className="px-3.5 py-2.5">
              <dt className="text-ink-muted">Moved to Recycle Bin</dt>
              <dd className="mt-1 text-base font-semibold text-ink tabular-nums">
                {stage.report.trashedFiles.length}
              </dd>
            </div>
            <div className="px-3.5 py-2.5">
              <dt className="text-ink-muted">Registry Keys Removed</dt>
              <dd className="mt-1 text-base font-semibold text-ink tabular-nums">
                {stage.report.deletedRegistryKeys.length}
              </dd>
            </div>
            <div className="px-3.5 py-2.5">
              <dt className="text-ink-muted">Blocked by Safety Layer</dt>
              <dd className="mt-1 text-base font-semibold text-status-ready tabular-nums">
                {stage.report.blockedItems.length}
              </dd>
            </div>
          </dl>

          {stage.report.backupRegFiles.length > 0 && (
            <div className="mt-4 border-t border-border-subtle pt-3 text-xs">
              <div className="mb-1.5 font-medium text-ink">
                Registry Backups (.reg)
              </div>
              <ul className="space-y-1 font-mono text-[11px] text-ink-muted">
                {stage.report.backupRegFiles.map((file) => (
                  <li key={file} className="break-all">
                    {file}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {stage.report.failedItems.length > 0 && (
            <div className="mt-3 rounded-lg border border-status-error-border bg-status-error-soft p-3 text-xs text-status-error">
              <div className="mb-1 font-medium">Skipped due to errors</div>
              <ul className="space-y-1">
                {stage.report.failedItems.map((fail) => (
                  <li key={fail.path}>
                    <span className="font-mono">{fail.path}</span>: {fail.error}
                  </li>
                ))}
              </ul>
              {stage.report.failedItems.some((fail) =>
                /uac|administrator|access denied/i.test(fail.error),
              ) && (
                <p className="mt-2 border-t border-status-error-border pt-2 text-[11.5px] text-sunset-text">
                  Some HKLM registry keys or Program Files folders require
                  Administrator (UAC) rights. Close Kestrel from the system tray
                  and relaunch with <strong>Run as administrator</strong> to
                  clean the remaining items.
                </p>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
