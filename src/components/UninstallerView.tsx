import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Database,
  File,
  Folder,
  Loader2,
  PackageX,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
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
      // Safety default: ONLY pre-select High-confidence leftovers. Medium requires explicit user opt-in.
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
      className="mx-auto flex w-full max-w-4xl flex-1 flex-col"
    >
      <header className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2
            id="uninstaller-heading"
            className="text-xl font-semibold tracking-tight text-zinc-50"
          >
            Deep Uninstaller
          </h2>
          <p className="mt-1 text-sm text-zinc-400">
            Two-step removal: run the vendor uninstaller first, then review and
            confirm leftover files and registry keys before moving them to the
            Recycle Bin.
          </p>
        </div>

        {stage.kind === "list" && (
          <button
            type="button"
            onClick={() => void loadApps()}
            disabled={loading}
            className="flex cursor-pointer items-center gap-1.5 rounded-xl border border-white/[0.09] bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-white/20 hover:bg-white/[0.08] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>Refresh</span>
          </button>
        )}
      </header>

      {/* 3-Layer Safety Posture Banner */}
      <div className="mb-5 flex items-start gap-3 rounded-2xl border border-emerald-400/20 bg-emerald-400/[0.06] px-4 py-3 text-xs leading-relaxed text-emerald-100/90">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
        <p>
          <strong>3-Layer Safety Active:</strong> System paths (
          <code className="text-emerald-200">C:\Windows</code>,{" "}
          <code className="text-emerald-200">System32</code>,{" "}
          <code className="text-emerald-200">SysWOW64</code>,{" "}
          <code className="text-emerald-200">WinSxS</code>,{" "}
          <code className="text-emerald-200">Users\Default</code>, shared{" "}
          <code className="text-emerald-200">Common Files</code>) and Microsoft
          registry hives are hard-blocked. Selected registry keys are exported
          to <code className="text-emerald-200">.reg</code> backups first, and
          files move safely to the Recycle Bin.
        </p>
      </div>

      {error && (
        <div
          role="alert"
          className="mb-4 flex items-start gap-2.5 rounded-xl border border-rose-400/25 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          <span>{error}</span>
        </div>
      )}

      {stage.kind === "list" && (
        <>
          {/* Search + Publisher + Size Filters */}
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <div className="flex min-w-[220px] flex-1 items-center gap-2 rounded-2xl border border-white/[0.08] bg-[#12161e] px-3 py-2">
              <Search className="h-4 w-4 shrink-0 text-zinc-500" />
              <input
                type="search"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Search installed applications or publisher..."
                aria-label="Filter installed applications"
                className="min-w-0 flex-1 bg-transparent py-0.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
              />
            </div>

            <select
              aria-label="Filter by publisher"
              value={publisherFilter}
              onChange={(event) => setPublisherFilter(event.target.value)}
              className="rounded-xl border border-white/[0.08] bg-[#12161e] px-3 py-2 text-xs text-zinc-200 focus:border-sky-400/50 focus:outline-none"
            >
              <option value="all">All publishers</option>
              {publishers.map((pub) => (
                <option key={pub} value={pub}>
                  {pub}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter by size"
              value={sizeFilter}
              onChange={(event) =>
                setSizeFilter(event.target.value as SizeFilter)
              }
              className="rounded-xl border border-white/[0.08] bg-[#12161e] px-3 py-2 text-xs text-zinc-200 focus:border-sky-400/50 focus:outline-none"
            >
              <option value="all">All sizes</option>
              <option value="50mb">&gt; 50 MB</option>
              <option value="200mb">&gt; 200 MB</option>
              <option value="500mb">&gt; 500 MB</option>
            </select>

            <select
              aria-label="Sort applications"
              value={sortOrder}
              onChange={(event) => setSortOrder(event.target.value as SortOrder)}
              className="rounded-xl border border-white/[0.08] bg-[#12161e] px-3 py-2 text-xs text-zinc-200 focus:border-sky-400/50 focus:outline-none"
            >
              <option value="name">Sort: Name A–Z</option>
              <option value="size-desc">Sort: Largest first</option>
            </select>
          </div>

          <div className="mb-2.5 flex items-center justify-between text-xs text-zinc-500">
            <span className="tabular-nums">
              {filteredApps.length} installed{" "}
              {filteredApps.length === 1 ? "application" : "applications"}
            </span>
            <span>Step 1 of 2 — Select an app to uninstall</span>
          </div>

          {loading ? (
            <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-white/[0.07] bg-[#10131a]/60 py-14 text-xs text-zinc-400">
              <Loader2 className="mb-2.5 h-5 w-5 animate-spin text-sky-400" />
              <span>Reading installed applications from Windows Registry...</span>
            </div>
          ) : filteredApps.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-dashed border-white/[0.09] bg-[#10131a]/60 px-6 py-12 text-center">
              <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-sky-400/12 text-sky-300">
                <PackageX className="h-5 w-5" />
              </div>
              <h3 className="text-sm font-semibold text-zinc-100">
                No matching applications
              </h3>
              <p className="mt-1 max-w-md text-xs leading-relaxed text-zinc-400">
                Adjust your search term, publisher, or minimum size filter.
              </p>
            </div>
          ) : (
            <ul className="space-y-2 pb-4" aria-label="Installed applications">
              {filteredApps.map((app) => (
                <li
                  key={app.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/[0.07] bg-[#11151d] px-4 py-3 transition-colors hover:border-white/[0.13]"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-sm font-semibold text-zinc-100">
                        {app.displayName}
                      </span>
                      {app.displayVersion && (
                        <span className="shrink-0 rounded-md bg-white/[0.05] px-1.5 py-0.5 text-[11px] text-zinc-400 tabular-nums">
                          v{app.displayVersion}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-zinc-400">
                      <span>{app.publisher ?? "Unknown publisher"}</span>
                      {app.estimatedSizeKb > 0 && (
                        <span className="tabular-nums text-zinc-300">
                          {formatBytes(app.estimatedSizeKb * 1024)}
                        </span>
                      )}
                      {app.installLocation && (
                        <span className="truncate font-mono text-[11px] text-zinc-500">
                          {app.installLocation}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleScanOnly(app)}
                      title="Dry-run leftover scan without launching vendor uninstaller"
                      className="cursor-pointer rounded-xl border border-white/[0.09] bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:border-sky-400/40 hover:bg-sky-400/12 hover:text-sky-200"
                    >
                      Scan Leftovers
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleStartUninstall(app)}
                      aria-label={`Uninstall ${app.displayName}`}
                      className="cursor-pointer rounded-xl bg-sky-400/18 px-3.5 py-1.5 text-xs font-semibold text-sky-200 transition-colors hover:bg-sky-400/28"
                    >
                      Uninstall
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {stage.kind === "confirm-close-processes" && (
        <div className="rounded-2xl border border-amber-400/30 bg-[#11151d] p-5">
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
            <div className="min-w-0 flex-1">
              <h3 className="text-base font-semibold text-zinc-50">
                {stage.app.displayName} is currently running
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-zinc-400">
                Closing active background processes before uninstalling prevents
                &ldquo;File in use&rdquo; locks during vendor removal and
                leftover cleanup.
              </p>

              <ul
                className="mt-3 space-y-1.5 rounded-xl border border-white/[0.07] bg-[#0b0d11] p-3 text-xs"
                aria-label="Running processes"
              >
                {stage.processes.map((proc) => (
                  <li
                    key={proc.pid}
                    className="flex flex-wrap items-center justify-between gap-2"
                  >
                    <span className="font-mono font-medium text-zinc-100">
                      {proc.name}
                    </span>
                    <span className="font-mono text-[11px] text-zinc-400 tabular-nums">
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
                  className="cursor-pointer rounded-xl border border-white/[0.09] bg-white/[0.04] px-3.5 py-2 text-xs font-medium text-zinc-300 hover:bg-white/[0.09]"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={stage.closing}
                  onClick={() => void proceedWithNativeUninstall(stage.app)}
                  className="cursor-pointer rounded-xl border border-white/[0.1] bg-white/[0.06] px-3.5 py-2 text-xs font-medium text-zinc-200 hover:bg-white/[0.12]"
                >
                  Continue Anyway
                </button>
                <button
                  type="button"
                  disabled={stage.closing}
                  onClick={() => void handleCloseProcessesAndUninstall()}
                  className="flex cursor-pointer items-center gap-1.5 rounded-xl bg-amber-400 px-4 py-2 text-xs font-semibold text-zinc-950 hover:bg-amber-300 disabled:opacity-60"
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
        <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-white/[0.08] bg-[#11151d] px-6 py-14 text-center">
          <Loader2 className="mb-3 h-7 w-7 animate-spin text-sky-400" />
          <h3 className="text-base font-semibold text-zinc-50">
            Step 1: Uninstalling {stage.app.displayName}
          </h3>
          <p className="mt-1.5 max-w-md text-xs leading-relaxed text-zinc-400">
            Waiting for the vendor&apos;s native uninstaller to finish before
            running the dry-run leftover scan...
          </p>
        </div>
      )}

      {stage.kind === "review-leftovers" && (
        <div className="flex flex-1 flex-col">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/[0.08] bg-[#11151d] px-4 py-3">
            <div>
              <div className="text-sm font-semibold text-zinc-50">
                Step 2: Dry-Run Leftover Preview — {stage.app.displayName}
              </div>
              <p className="mt-0.5 text-xs text-zinc-400">
                {stage.nativeResult
                  ? stage.nativeResult.message
                  : "Dry-run scan complete. Only High-confidence items are pre-selected."}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setStage({ kind: "list" })}
              className="flex cursor-pointer items-center gap-1.5 rounded-xl border border-white/[0.09] bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-zinc-300 hover:bg-white/[0.08]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>Back to Apps</span>
            </button>
          </div>

          {/* Selection toolbar */}
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2">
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
                className="cursor-pointer rounded-lg border border-white/[0.09] bg-white/[0.04] px-2.5 py-1 font-medium text-zinc-200 hover:bg-white/[0.09]"
              >
                Select High Only
              </button>
              <button
                type="button"
                onClick={() =>
                  setSelectedIds(new Set(stage.scan.items.map((i) => i.id)))
                }
                className="cursor-pointer rounded-lg border border-white/[0.09] bg-white/[0.04] px-2.5 py-1 font-medium text-zinc-200 hover:bg-white/[0.09]"
              >
                Select All
              </button>
              <button
                type="button"
                onClick={() => setSelectedIds(new Set())}
                className="cursor-pointer rounded-lg border border-white/[0.09] bg-white/[0.04] px-2.5 py-1 font-medium text-zinc-400 hover:bg-white/[0.09]"
              >
                Clear
              </button>
            </div>

            <div className="flex items-center gap-3 text-zinc-400 tabular-nums">
              <span>
                {stage.scan.items.length} found (
                {formatBytes(stage.scan.totalReclaimableBytes)})
              </span>
              {stage.scan.skippedBlockedCount > 0 && (
                <span className="text-emerald-400">
                  {stage.scan.skippedBlockedCount} protected paths shielded
                </span>
              )}
            </div>
          </div>

          {stage.scan.items.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-dashed border-white/[0.09] bg-[#10131a]/60 px-6 py-12 text-center">
              <Sparkles className="mb-2.5 h-6 w-6 text-emerald-400" />
              <h3 className="text-sm font-semibold text-zinc-100">
                No leftover files or registry entries found
              </h3>
              <p className="mt-1 max-w-md text-xs text-zinc-400">
                The vendor uninstaller left this system clean.
              </p>
            </div>
          ) : (
            <ul
              className="mb-4 space-y-2"
              aria-label="Detected leftover items"
            >
              {stage.scan.items.map((item) => {
                const checked = selectedIds.has(item.id);
                const isHigh = item.confidence === "high";
                return (
                  <li
                    key={item.id}
                    className={`rounded-2xl border p-3.5 transition-colors ${
                      checked
                        ? "border-sky-400/35 bg-sky-400/[0.06]"
                        : "border-white/[0.07] bg-[#11151d]"
                    }`}
                  >
                    <label className="flex cursor-pointer items-start gap-3">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleItemSelection(item.id)}
                        aria-label={`Select ${item.path}`}
                        className="mt-1 h-4 w-4 accent-sky-400"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          {item.kind === "registryKey" ? (
                            <Database className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                          ) : item.kind === "directory" ? (
                            <Folder className="h-3.5 w-3.5 shrink-0 text-sky-300" />
                          ) : (
                            <File className="h-3.5 w-3.5 shrink-0 text-zinc-300" />
                          )}
                          <span className="break-all font-mono text-xs text-zinc-100">
                            {item.path}
                          </span>
                          <span
                            className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10.5px] font-semibold uppercase ${
                              isHigh
                                ? "bg-emerald-400/15 text-emerald-300"
                                : "bg-amber-400/15 text-amber-200"
                            }`}
                          >
                            {item.confidence}
                          </span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-zinc-400">
                          <span>{item.reason}</span>
                          {item.sizeBytes > 0 && (
                            <span className="tabular-nums text-zinc-300">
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

          {/* Layer 2 & Layer 3 confirmation footer */}
          <div className="mt-auto flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-white/[0.08] bg-[#10141c] px-4 py-3">
            <label className="flex cursor-pointer items-center gap-2 text-xs text-zinc-300">
              <input
                type="checkbox"
                checked={createRestorePoint}
                onChange={(event) => setCreateRestorePoint(event.target.checked)}
                className="h-4 w-4 accent-emerald-400"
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
              className="flex cursor-pointer items-center gap-2 rounded-xl bg-amber-400 px-4 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-amber-300 disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Move to Recycle Bin ({selectedIds.size})</span>
            </button>
          </div>
        </div>
      )}

      {stage.kind === "cleaning" && (
        <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-white/[0.08] bg-[#11151d] px-6 py-14 text-center">
          <Loader2 className="mb-3 h-7 w-7 animate-spin text-amber-400" />
          <h3 className="text-base font-semibold text-zinc-50">
            Backing up Registry &amp; moving leftovers to Recycle Bin...
          </h3>
          <p className="mt-1.5 max-w-md text-xs text-zinc-400">
            Exporting selected registry keys to <code>.reg</code> files before
            cleanup.
          </p>
        </div>
      )}

      {stage.kind === "done" && (
        <div className="rounded-2xl border border-emerald-400/25 bg-[#11151d] p-5">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" />
              <div>
                <h3 className="text-base font-semibold text-zinc-50">
                  Deep cleanup complete — {stage.app.displayName}
                </h3>
                <p className="mt-1 text-xs text-zinc-400">
                  {stage.report.restorePointNote}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setStage({ kind: "list" })}
              className="cursor-pointer rounded-xl bg-white/[0.08] px-3.5 py-1.5 text-xs font-medium text-zinc-100 hover:bg-white/[0.14]"
            >
              Done
            </button>
          </div>

          <div className="mt-4 grid grid-cols-3 gap-3 text-xs">
            <div className="rounded-xl border border-white/[0.07] bg-white/[0.03] p-3">
              <div className="text-zinc-400">Moved to Recycle Bin</div>
              <div className="mt-1 text-lg font-semibold text-zinc-50 tabular-nums">
                {stage.report.trashedFiles.length}
              </div>
            </div>
            <div className="rounded-xl border border-white/[0.07] bg-white/[0.03] p-3">
              <div className="text-zinc-400">Registry Keys Removed</div>
              <div className="mt-1 text-lg font-semibold text-zinc-50 tabular-nums">
                {stage.report.deletedRegistryKeys.length}
              </div>
            </div>
            <div className="rounded-xl border border-white/[0.07] bg-white/[0.03] p-3">
              <div className="text-zinc-400">Blocked by Safety Layer</div>
              <div className="mt-1 text-lg font-semibold text-emerald-300 tabular-nums">
                {stage.report.blockedItems.length}
              </div>
            </div>
          </div>

          {stage.report.backupRegFiles.length > 0 && (
            <div className="mt-4 rounded-xl border border-white/[0.07] bg-[#0b0d11] p-3 text-xs">
              <div className="mb-1.5 font-medium text-zinc-200">
                Registry Backups (.reg)
              </div>
              <ul className="space-y-1 font-mono text-[11px] text-zinc-400">
                {stage.report.backupRegFiles.map((file) => (
                  <li key={file} className="break-all">
                    {file}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {stage.report.failedItems.length > 0 && (
            <div className="mt-3 rounded-xl border border-rose-400/25 bg-rose-500/10 p-3 text-xs text-rose-200">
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
                <p className="mt-2.5 rounded-lg border border-amber-400/30 bg-amber-400/10 px-2.5 py-2 text-[11.5px] text-amber-200">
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
