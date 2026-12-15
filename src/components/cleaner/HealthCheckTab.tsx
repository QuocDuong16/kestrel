import {
  ArrowSquareOut,
  ArrowsClockwise,
  Broom,
  CaretDown,
  CaretUp,
  Check,
  CheckCircle,
  CircleNotch,
  Cpu,
  Fingerprint,
  Heartbeat,
  LinkBreak,
  LockSimple,
  Package,
  Power,
  RocketLaunch,
  ShieldCheck,
  Trash,
  WarningCircle,
  WifiHigh,
} from "@phosphor-icons/react";
import { useMemo, useState } from "react";

import { formatBytes } from "../../lib/format";
import type {
  HealthCheckReport,
  HealthOptimizeReport,
  HealthOptimizeRequest,
  HealthProgressEvent,
  HealthStageId,
  HealthStatus,
  StartupAppItem,
  UsageTraceCleanReport,
} from "../../lib/tauri";
import { HealthCheckHero } from "./HealthCheckHero";
import { NetworkHealthCard } from "./NetworkHealthCard";

interface HealthCheckTabProps {
  report: HealthCheckReport | null;
  scanning: boolean;
  optimizing: boolean;
  cleaningTraces?: boolean;
  traceReport?: UsageTraceCleanReport | null;
  progress: HealthProgressEvent | null;
  optimizeReport: HealthOptimizeReport | null;
  togglingStartupId: string | null;
  onStartScan: () => Promise<void>;
  onCancelScan: () => Promise<void>;
  onOptimize: (request: HealthOptimizeRequest) => Promise<void>;
  onToggleStartupApp: (id: string, enabled: boolean) => Promise<void>;
  onOpenWindowsSecurity: () => Promise<void>;
  onCleanUsageTraces?: (traceIds: string[]) => Promise<void>;
  onCloseBrowsersAndCleanTraces?: (traceIds: string[]) => Promise<void>;
  onUninstallUnusedApp?: (appId: string, displayName: string) => void;
}

const SCAN_STEPS: {
  id: HealthStageId;
  title: string;
  description: string;
}[] = [
  {
    id: "pcInfo",
    title: "PC Information",
    description: "Check memory pressure, system drive free space & uptime",
  },
  {
    id: "network",
    title: "Network Check",
    description: "Diagnose internet connectivity, DNS health & latency",
  },
  {
    id: "spaceCleanup",
    title: "Space Cleanup",
    description: "Identify safe temporary files and app caches to reclaim",
  },
  {
    id: "startupApps",
    title: "Startup Apps",
    description: "Inspect auto-launch programs impacting Windows boot time",
  },
  {
    id: "brokenShortcuts",
    title: "Broken Shortcuts",
    description: "Find dead shortcuts left behind on Desktop & Start Menu",
  },
  {
    id: "security",
    title: "Windows Security",
    description: "Read-only check of Windows Defender & Firewall status",
  },
];

function formatUptime(totalSeconds: number): string {
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  return `${Math.max(1, mins)}m`;
}

function statusPillClass(status: HealthStatus): string {
  if (status === "normal") {
    return "border-status-ready-dot/35 bg-status-ready-soft text-status-ready";
  }
  if (status === "warning") {
    return "border-status-error-border bg-status-error-soft text-status-error";
  }
  return "border-sunset-accent/45 bg-sunset-soft text-sunset-text";
}

function statusLabel(status: HealthStatus): string {
  if (status === "normal") return "Normal";
  if (status === "warning") return "Needs attention";
  return "Can optimize";
}

function scoreTone(score: number): {
  stroke: string;
  textClass: string;
  headline: string;
} {
  if (score >= 85) {
    return {
      stroke: "var(--status-ready-dot)",
      textClass: "text-status-ready",
      headline: "Your PC is in great shape",
    };
  }
  if (score >= 65) {
    return {
      stroke: "var(--accent-sky)",
      textClass: "text-sky-text",
      headline: "A few items can be optimized",
    };
  }
  return {
    stroke: "var(--accent-sunset)",
    textClass: "text-sunset-text",
    headline: "Optimization recommended",
  };
}

export function HealthCheckTab({
  report,
  scanning,
  optimizing,
  cleaningTraces = false,
  traceReport = null,
  progress,
  optimizeReport,
  togglingStartupId,
  onStartScan,
  onCancelScan,
  onOptimize,
  onToggleStartupApp,
  onOpenWindowsSecurity,
  onCleanUsageTraces,
  onCloseBrowsersAndCleanTraces,
  onUninstallUnusedApp,
}: HealthCheckTabProps) {
  const [ramBoostChecked, setRamBoostChecked] = useState<boolean | null>(null);
  const [flushDnsChecked, setFlushDnsChecked] = useState<boolean | null>(null);
  const [cleanupIdsOverride, setCleanupIdsOverride] = useState<Set<string> | null>(
    null,
  );
  const [startupDisableIds, setStartupDisableIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [shortcutIdsOverride, setShortcutIdsOverride] =
    useState<Set<string> | null>(null);
  // Strictly unchecked by default to protect open browser sessions & recent files.
  const [selectedTraceIds, setSelectedTraceIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [expandedSection, setExpandedSection] = useState<
    "network" | "space" | "startup" | "shortcuts" | "traces" | "unused" | null
  >("startup");

  // Derive safe default selections whenever a fresh report arrives.
  const defaultCleanupIds = useMemo(() => {
    if (!report) return new Set<string>();
    return new Set(
      report.spaceCleanup.targets
        .filter((t) => t.recommendedChecked && t.sizeBytes > 0)
        .map((t) => t.id),
    );
  }, [report]);

  const defaultShortcutIds = useMemo(() => {
    if (!report) return new Set<string>();
    return new Set(report.brokenShortcuts.items.map((item) => item.id));
  }, [report]);

  const effectiveRamBoost =
    ramBoostChecked ?? Boolean(report?.pc.recommendRamBoost);
  const effectiveFlushDns =
    flushDnsChecked ?? Boolean(report?.network.recommendDnsFlush);
  const effectiveCleanupIds = cleanupIdsOverride ?? defaultCleanupIds;
  const effectiveShortcutIds = shortcutIdsOverride ?? defaultShortcutIds;

  const selectedCleanupBytes = useMemo(() => {
    if (!report) return 0;
    return report.spaceCleanup.targets
      .filter((t) => effectiveCleanupIds.has(t.id))
      .reduce((acc, t) => acc + t.sizeBytes, 0);
  }, [report, effectiveCleanupIds]);

  const selectedActionCount =
    (effectiveRamBoost ? 1 : 0) +
    (effectiveFlushDns ? 1 : 0) +
    effectiveCleanupIds.size +
    startupDisableIds.size +
    effectiveShortcutIds.size +
    selectedTraceIds.size;

  const resetLocalSelection = () => {
    setRamBoostChecked(null);
    setFlushDnsChecked(null);
    setCleanupIdsOverride(null);
    setStartupDisableIds(new Set());
    setShortcutIdsOverride(null);
    setSelectedTraceIds(new Set());
  };

  const handleRunScan = async () => {
    resetLocalSelection();
    await onStartScan();
  };

  const handleRunOptimize = async () => {
    if (!report || selectedActionCount === 0) return;
    const selectedShortcuts = report.brokenShortcuts.items.filter((item) =>
      effectiveShortcutIds.has(item.id),
    );
    await onOptimize({
      runRamBoost: effectiveRamBoost,
      flushDns: effectiveFlushDns,
      cleanupTargetIds: Array.from(effectiveCleanupIds),
      disableStartupIds: Array.from(startupDisableIds),
      brokenShortcuts: selectedShortcuts,
      cleanUsageTraceIds: Array.from(selectedTraceIds),
    });
    resetLocalSelection();
  };

  const handleCleanSelectedTraces = async () => {
    if (!onCleanUsageTraces || selectedTraceIds.size === 0) return;
    const ids = Array.from(selectedTraceIds);
    await onCleanUsageTraces(ids);
    setSelectedTraceIds(new Set());
  };

  const handleCloseBrowsersAndClean = async (overrideIds?: string[]) => {
    if (!onCloseBrowsersAndCleanTraces) return;
    const ids =
      overrideIds && overrideIds.length > 0
        ? overrideIds
        : Array.from(selectedTraceIds);
    if (ids.length === 0) return;
    await onCloseBrowsersAndCleanTraces(ids);
    setSelectedTraceIds(new Set());
  };

  // State B: Live Scanning View (Microsoft PC Manager style)
  if (scanning) {
    const completedSet = new Set(progress?.completedStages ?? []);
    const pct = Math.max(6, Math.min(100, progress?.percent ?? 8));

    return (
      <div
        data-testid="health-scanning-view"
        className="flex flex-col overflow-hidden rounded-xl border border-border-subtle bg-panel"
      >
        {/* Top live progress bar + header */}
        <div className="border-b border-border-subtle px-5 py-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-sky-accent/40 bg-sky-soft text-sky-text">
                <Heartbeat className="h-5 w-5 animate-pulse" weight="duotone" />
              </span>
              <div>
                <h3 className="text-sm font-semibold text-ink">
                  Health check in progress...
                </h3>
                <p className="mt-0.5 text-xs text-ink-muted">
                  {progress?.detail ?? "Initializing system diagnostics..."}
                </p>
              </div>
            </div>

            <button
              type="button"
              data-testid="health-cancel-btn"
              onClick={() => void onCancelScan()}
              className="inline-flex h-8 cursor-pointer items-center rounded-lg border border-border-subtle bg-subtle px-3.5 text-xs font-medium text-ink transition-colors hover:border-border-strong hover:bg-subtle-hover focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-accent"
            >
              Cancel
            </button>
          </div>

          <div className="mt-3 h-1 w-full overflow-hidden rounded-full bg-track">
            <div
              className="h-full rounded-full bg-sky-accent transition-[width] duration-300"
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>

        {/* Animated Isometric Diagnostic Hero */}
        <HealthCheckHero mode="scanning" progress={progress} />

        {/* Live 6-step checkmark list */}
        <ul
          aria-label="Health check progress steps"
          className="divide-y divide-border-subtle border-t border-border-subtle bg-panel"
        >
          {SCAN_STEPS.map((step) => {
            const done = completedSet.has(step.id);
            const active = !done && progress?.currentStage === step.id;
            const badge = progress?.stageBadges[step.id];

            return (
              <li
                key={step.id}
                className="flex items-center justify-between gap-4 px-5 py-2.5 text-xs"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                      done
                        ? "bg-status-ready-dot"
                        : active
                          ? "animate-pulse bg-sky-accent"
                          : "bg-border-strong"
                    }`}
                  />
                  <span
                    className={`w-36 shrink-0 font-medium ${
                      done || active ? "text-ink" : "text-ink-muted"
                    }`}
                  >
                    {step.title}
                  </span>
                  <span className="truncate text-ink-muted">
                    {step.description}
                  </span>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  {done && badge && (
                    <span className="font-mono text-[11px] text-ink-secondary tabular-nums">
                      {badge}
                    </span>
                  )}
                  {done ? (
                    <Check
                      className="h-4 w-4 text-status-ready"
                      weight="bold"
                    />
                  ) : active ? (
                    <CircleNotch className="h-4 w-4 animate-spin text-sky-text" />
                  ) : (
                    <span className="h-4 w-4" aria-hidden="true" />
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    );
  }

  // State A: Clean Idle Entry Screen (no scan yet or cancelled)
  if (!report || report.cancelled) {
    return (
      <div
        data-testid="health-idle-view"
        className="flex flex-col overflow-hidden rounded-xl border border-border-subtle bg-panel"
      >
        <HealthCheckHero mode="idle" progress={null} />

        <div className="flex flex-col items-center border-t border-border-subtle px-6 py-6 text-center">
          <h3 className="text-sm font-semibold tracking-tight text-ink">
            One-Click PC Health Check
          </h3>
          <p className="mt-1 max-w-lg text-xs text-ink-muted">
            Inspect memory pressure, network latency, reclaimable caches,
            startup impact, broken shortcuts, and Windows Security in a single
            guided scan. Nothing is changed until you confirm.
          </p>

          <button
            type="button"
            data-testid="health-start-btn"
            onClick={() => void handleRunScan()}
            className="mt-4 inline-flex h-9 cursor-pointer items-center gap-2 rounded-lg bg-cta px-5 text-xs font-semibold text-cta-ink transition-colors hover:bg-cta-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-accent"
          >
            <Heartbeat className="h-4 w-4" weight="duotone" />
            <span>Start Health Check</span>
          </button>

          <div className="mt-5 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-[11px] text-ink-muted">
            <span>PC &amp; RAM/Disk</span>
            <span aria-hidden="true">·</span>
            <span>Network &amp; DNS</span>
            <span aria-hidden="true">·</span>
            <span>Space Cleanup</span>
            <span aria-hidden="true">·</span>
            <span>Startup Apps</span>
            <span aria-hidden="true">·</span>
            <span>Broken Shortcuts</span>
            <span aria-hidden="true">·</span>
            <span>Security (read-only)</span>
          </div>
        </div>
      </div>
    );
  }

  // State C: Actionable Report & 1-Click Optimize Workbench
  const tone = scoreTone(report.score);
  const ringRadius = 22;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset =
    ringCircumference - (Math.min(100, Math.max(0, report.score)) / 100) * ringCircumference;

  const activeUserStartups = report.startupApps.filter(
    (item) => item.enabled && !item.protected,
  );
  const safeCleanupTargets = report.spaceCleanup.targets.filter(
    (t) => t.sizeBytes > 0,
  );

  return (
    <div data-testid="health-report-view" className="flex flex-col gap-4">
      {/* Post-optimize confirmation banner */}
      {optimizeReport && (
        <div
          data-testid="health-optimize-banner"
          className="rounded-xl border border-status-ready-dot/40 bg-status-ready-soft px-4 py-3 text-xs text-ink"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 font-semibold text-status-ready">
              <CheckCircle className="h-4 w-4 shrink-0" weight="fill" />
              <span>
                Optimization complete:
                {optimizeReport.freedRamBytes > 0 &&
                  ` Freed ${formatBytes(optimizeReport.freedRamBytes)} RAM`}
                {optimizeReport.cleanupFreedBytes > 0 &&
                  ` · Cleaned ${formatBytes(optimizeReport.cleanupFreedBytes)}`}
                {optimizeReport.disabledStartupCount > 0 &&
                  ` · Disabled ${optimizeReport.disabledStartupCount} startup app${optimizeReport.disabledStartupCount > 1 ? "s" : ""}`}
                {optimizeReport.removedShortcutsCount > 0 &&
                  ` · Trashed ${optimizeReport.removedShortcutsCount} broken shortcut${optimizeReport.removedShortcutsCount > 1 ? "s" : ""}`}
                {(optimizeReport.cleanedTracesCount ?? 0) > 0 &&
                  ` · Cleared ${optimizeReport.cleanedTracesCount} usage trace${(optimizeReport.cleanedTracesCount ?? 0) > 1 ? "s" : ""}`}
                {optimizeReport.dnsFlushed && " · Flushed DNS cache"}
              </span>
            </span>
          </div>
          {optimizeReport.errors.length > 0 && (
            <p className="mt-1.5 text-[11px] text-sunset-text">
              Notes: {optimizeReport.errors.join(" · ")}
            </p>
          )}
        </div>
      )}

      {/* Health Score Summary Bar + Primary Optimize CTA */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border-subtle bg-panel px-5 py-4">
        <div className="flex items-center gap-4">
          <div className="relative flex h-14 w-14 shrink-0 items-center justify-center">
            <svg className="h-14 w-14 -rotate-90" viewBox="0 0 56 56">
              <circle
                cx="28"
                cy="28"
                r={ringRadius}
                fill="none"
                stroke="var(--track-off)"
                strokeWidth="4.5"
              />
              <circle
                cx="28"
                cy="28"
                r={ringRadius}
                fill="none"
                stroke={tone.stroke}
                strokeWidth="4.5"
                strokeLinecap="round"
                strokeDasharray={ringCircumference}
                strokeDashoffset={ringOffset}
              />
            </svg>
            <span
              data-testid="health-score-value"
              className={`absolute font-mono text-sm font-bold tabular-nums ${tone.textClass}`}
            >
              {report.score}
            </span>
          </div>

          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold text-ink">
                {tone.headline}
              </h3>
              {report.spaceCleanup.elevatedScan && (
                <span
                  data-testid="health-admin-verified-badge"
                  className="inline-flex items-center gap-1 rounded-md bg-status-ready-soft px-2 py-0.5 text-[11px] font-medium text-status-ready"
                >
                  <ShieldCheck className="h-3 w-3" weight="fill" />
                  <span>Admin Verified</span>
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-ink-muted tabular-nums">
              {report.pc.osName} · Uptime {formatUptime(report.pc.uptimeSeconds)}{" "}
              ·{" "}
              {selectedCleanupBytes > 0
                ? `${formatBytes(selectedCleanupBytes)} ready to reclaim`
                : "No major junk queued"}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleRunScan()}
            disabled={optimizing}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border-subtle bg-subtle px-3 text-xs font-medium text-ink transition-colors hover:border-border-strong hover:bg-subtle-hover focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-accent disabled:opacity-50"
          >
            <ArrowsClockwise className="h-3.5 w-3.5 text-ink-secondary" />
            <span>Scan Again</span>
          </button>

          <button
            type="button"
            data-testid="health-optimize-btn"
            onClick={() => void handleRunOptimize()}
            disabled={optimizing || selectedActionCount === 0}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-cta px-3.5 text-xs font-semibold text-cta-ink transition-colors hover:bg-cta-hover focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-accent disabled:cursor-not-allowed disabled:opacity-45"
          >
            {optimizing ? (
              <CircleNotch className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <CheckCircle className="h-3.5 w-3.5" weight="fill" />
            )}
            <span className="tabular-nums">
              {optimizing
                ? "Optimizing..."
                : selectedActionCount > 0
                  ? `Optimize Selected (${selectedActionCount})`
                  : "Nothing Selected"}
            </span>
          </button>
        </div>
      </div>

      {/* Structured 6-Pillar Diagnostic Workbench */}
      <div className="divide-y divide-border-subtle overflow-hidden rounded-xl border border-border-subtle bg-panel">
        {/* 1. PC & Resource Health */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
          <div className="flex min-w-0 items-start gap-3">
            <input
              type="checkbox"
              aria-label="Trim background RAM (PC Boost)"
              checked={effectiveRamBoost}
              onChange={(e) => setRamBoostChecked(e.target.checked)}
              className="mt-1 h-4 w-4 cursor-pointer rounded accent-sky-accent"
            />
            <Cpu
              className="mt-0.5 h-4 w-4 shrink-0 text-sky-text"
              weight="duotone"
            />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-[13px] font-medium text-ink">
                <span>PC &amp; Memory Health</span>
                <span
                  className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${statusPillClass(report.pc.status)}`}
                >
                  {statusLabel(report.pc.status)}
                </span>
                {report.pc.pendingReboot && (
                  <span className="rounded-full border border-sunset-accent/45 bg-sunset-soft px-2 py-0.5 text-[11px] font-medium text-sunset-text">
                    Reboot pending
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-xs text-ink-muted tabular-nums">
                RAM {Math.round(report.pc.memoryPercent)}% (
                {formatBytes(report.pc.memoryUsedBytes)} /{" "}
                {formatBytes(report.pc.memoryTotalBytes)}) · Drive{" "}
                {report.pc.driveLetter} {formatBytes(report.pc.driveFreeBytes)}{" "}
                free
              </p>
            </div>
          </div>
          <span className="text-[11px] font-medium text-ink-secondary">
            {effectiveRamBoost ? "Will trim idle RAM" : "RAM Boost unchecked"}
          </span>
        </div>

        {/* 2. Network Check (Expandable with live speed sparkline & adapter info) */}
        <div>
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
            <div className="flex min-w-0 items-start gap-3">
              <input
                type="checkbox"
                aria-label="Flush Windows DNS cache"
                checked={effectiveFlushDns}
                onChange={(e) => setFlushDnsChecked(e.target.checked)}
                className="mt-1 h-4 w-4 cursor-pointer rounded accent-sky-accent"
              />
              <WifiHigh
                className="mt-0.5 h-4 w-4 shrink-0 text-sky-text"
                weight="duotone"
              />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-[13px] font-medium text-ink">
                  <span>Network Check</span>
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${statusPillClass(report.network.status)}`}
                  >
                    {statusLabel(report.network.status)}
                  </span>
                  {report.network.ipv4Address && (
                    <span className="font-mono text-[11px] text-ink-secondary tabular-nums">
                      {report.network.ipv4Address}
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-ink-muted tabular-nums">
                  {report.network.summary}
                  {report.network.adapterName
                    ? ` · ${report.network.adapterName}`
                    : ""}
                  {report.network.proxyEnabled && report.network.proxyServer
                    ? ` · Proxy: ${report.network.proxyServer}`
                    : ""}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <span className="text-[11px] font-medium text-ink-secondary">
                {effectiveFlushDns ? "Will flush DNS cache" : "Optional DNS flush"}
              </span>
              <button
                type="button"
                data-testid="health-network-toggle"
                onClick={() =>
                  setExpandedSection((prev) =>
                    prev === "network" ? null : "network",
                  )
                }
                className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-ink-secondary transition-colors hover:text-ink"
              >
                <span>
                  {expandedSection === "network" ? "Hide" : "Details"}
                </span>
                {expandedSection === "network" ? (
                  <CaretUp className="h-3.5 w-3.5" />
                ) : (
                  <CaretDown className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
          </div>

          {expandedSection === "network" && (
            <NetworkHealthCard network={report.network} />
          )}
        </div>

        {/* 3. Space Cleanup (Expandable) */}
        <div>
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
            <div className="flex min-w-0 items-start gap-3">
              <input
                type="checkbox"
                aria-label="Select all safe space cleanup items"
                checked={
                  safeCleanupTargets.length > 0 &&
                  safeCleanupTargets.every((t) => effectiveCleanupIds.has(t.id))
                }
                disabled={safeCleanupTargets.length === 0}
                onChange={(e) => {
                  if (e.target.checked) {
                    setCleanupIdsOverride(
                      new Set(safeCleanupTargets.map((t) => t.id)),
                    );
                  } else {
                    setCleanupIdsOverride(new Set());
                  }
                }}
                className="mt-1 h-4 w-4 cursor-pointer rounded accent-sky-accent disabled:opacity-40"
              />
              <Broom
                className="mt-0.5 h-4 w-4 shrink-0 text-sky-text"
                weight="duotone"
              />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-[13px] font-medium text-ink">
                  <span>Space Cleanup</span>
                  <span className="font-mono text-xs text-sky-text tabular-nums">
                    {formatBytes(report.spaceCleanup.totalReclaimableBytes)}
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-ink-muted">
                  {safeCleanupTargets.length === 0
                    ? "Temporary files and caches are already clean."
                    : `${effectiveCleanupIds.size} of ${safeCleanupTargets.length} cache categories selected (${formatBytes(selectedCleanupBytes)}).`}
                </p>
              </div>
            </div>

            {safeCleanupTargets.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  setExpandedSection((prev) =>
                    prev === "space" ? null : "space",
                  )
                }
                className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-ink-secondary transition-colors hover:text-ink"
              >
                <span>{expandedSection === "space" ? "Hide" : "Details"}</span>
                {expandedSection === "space" ? (
                  <CaretUp className="h-3.5 w-3.5" />
                ) : (
                  <CaretDown className="h-3.5 w-3.5" />
                )}
              </button>
            )}
          </div>

          {expandedSection === "space" && safeCleanupTargets.length > 0 && (
            <div className="divide-y divide-border-subtle border-t border-border-subtle bg-recessed/70 px-11 py-1">
              {safeCleanupTargets.map((target) => {
                const checked = effectiveCleanupIds.has(target.id);
                return (
                  <label
                    key={target.id}
                    className="flex cursor-pointer items-center justify-between gap-3 py-2 text-xs"
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => {
                          const next = new Set(effectiveCleanupIds);
                          if (next.has(target.id)) {
                            next.delete(target.id);
                          } else {
                            next.add(target.id);
                          }
                          setCleanupIdsOverride(next);
                        }}
                        className="h-3.5 w-3.5 cursor-pointer rounded accent-sky-accent"
                      />
                      <span className="truncate font-medium text-ink">
                        {target.title}
                      </span>
                      {target.requiresElevation && (
                        <span className="rounded border border-sunset-accent/40 bg-sunset-soft px-1.5 py-0.5 text-[11px] text-sunset-text">
                          Admin UAC
                        </span>
                      )}
                    </span>
                    <span className="shrink-0 font-mono text-[11px] text-ink-secondary tabular-nums">
                      {formatBytes(target.sizeBytes)}
                    </span>
                  </label>
                );
              })}
            </div>
          )}
        </div>

        {/* 4. Startup Apps (Reversible Task Manager Toggle + Optional Batch Disable) */}
        <div>
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
            <div className="flex min-w-0 items-start gap-3">
              <RocketLaunch
                className="mt-0.5 h-4 w-4 shrink-0 text-sunset-text"
                weight="duotone"
              />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-[13px] font-medium text-ink">
                  <span>Startup Apps</span>
                  <span className="rounded-full border border-border-subtle bg-recessed px-2 py-0.5 text-[11px] font-medium text-ink-secondary tabular-nums">
                    {activeUserStartups.length} active
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-ink-muted">
                  Toggle apps off/on safely via Windows StartupApproved (never
                  deletes registry keys). Unchecked by default.
                </p>
              </div>
            </div>

            {report.startupApps.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  setExpandedSection((prev) =>
                    prev === "startup" ? null : "startup",
                  )
                }
                className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-ink-secondary transition-colors hover:text-ink"
              >
                <span>
                  {expandedSection === "startup" ? "Hide" : "Manage"}
                </span>
                {expandedSection === "startup" ? (
                  <CaretUp className="h-3.5 w-3.5" />
                ) : (
                  <CaretDown className="h-3.5 w-3.5" />
                )}
              </button>
            )}
          </div>

          {expandedSection === "startup" && report.startupApps.length > 0 && (
            <div className="divide-y divide-border-subtle border-t border-border-subtle bg-recessed/70 px-6 py-1">
              {report.startupApps.map((app: StartupAppItem) => {
                const queuedForDisable = startupDisableIds.has(app.id);
                const isToggling = togglingStartupId === app.id;
                return (
                  <div
                    key={app.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-2.5 text-xs"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      <input
                        type="checkbox"
                        aria-label={`Disable ${app.name} on optimize`}
                        disabled={app.protected || !app.enabled}
                        checked={queuedForDisable}
                        onChange={() => {
                          setStartupDisableIds((prev) => {
                            const next = new Set(prev);
                            if (next.has(app.id)) {
                              next.delete(app.id);
                            } else {
                              next.add(app.id);
                            }
                            return next;
                          });
                        }}
                        className="h-3.5 w-3.5 cursor-pointer rounded accent-sky-accent disabled:cursor-not-allowed disabled:opacity-35"
                      />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="truncate font-medium text-ink">
                            {app.name}
                          </span>
                          <span
                            className={`rounded border px-1.5 py-0.5 text-[11px] font-medium capitalize ${
                              app.impact === "high"
                                ? "border-sunset-accent/45 bg-sunset-soft text-sunset-text"
                                : app.impact === "medium"
                                  ? "border-sky-accent/35 bg-sky-soft text-sky-text"
                                  : "border-border-subtle bg-panel text-ink-muted"
                            }`}
                          >
                            {app.impact} impact
                          </span>
                          <span className="font-mono text-[11px] text-ink-muted">
                            {app.scope}
                          </span>
                          {!app.protected &&
                            (app.scope === "HKLM" ||
                              app.scope === "HKLM32") && (
                              <span className="rounded border border-sunset-accent/40 bg-sunset-soft px-1.5 py-0.5 text-[11px] font-medium text-sunset-text">
                                Admin UAC
                              </span>
                            )}
                        </div>
                        <div className="mt-0.5 truncate font-mono text-[11px] text-ink-muted">
                          {app.command}
                        </div>
                      </div>
                    </div>

                    {app.protected ? (
                      <span className="inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-ink-muted">
                        <LockSimple className="h-3 w-3" />
                        <span>Protected</span>
                      </span>
                    ) : (
                      <button
                        type="button"
                        role="switch"
                        aria-checked={app.enabled}
                        aria-label={`Toggle ${app.name} startup`}
                        disabled={isToggling}
                        onClick={() =>
                          void onToggleStartupApp(app.id, !app.enabled)
                        }
                        className={`inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 text-[11px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-accent disabled:opacity-50 ${
                          app.enabled
                            ? "border-sky-accent/45 bg-sky-soft text-sky-text hover:border-sky-accent"
                            : "border-border-subtle bg-panel text-ink-muted hover:border-border-strong hover:text-ink"
                        }`}
                      >
                        {isToggling && (
                          <CircleNotch className="h-3 w-3 animate-spin" />
                        )}
                        <span>{app.enabled ? "Enabled" : "Disabled"}</span>
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* 5. Broken Shortcuts */}
        <div>
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
            <div className="flex min-w-0 items-start gap-3">
              <input
                type="checkbox"
                aria-label="Move broken shortcuts to Recycle Bin"
                disabled={report.brokenShortcuts.items.length === 0}
                checked={
                  report.brokenShortcuts.items.length > 0 &&
                  effectiveShortcutIds.size ===
                    report.brokenShortcuts.items.length
                }
                onChange={(e) => {
                  if (e.target.checked) {
                    setShortcutIdsOverride(
                      new Set(report.brokenShortcuts.items.map((i) => i.id)),
                    );
                  } else {
                    setShortcutIdsOverride(new Set());
                  }
                }}
                className="mt-1 h-4 w-4 cursor-pointer rounded accent-sky-accent disabled:opacity-40"
              />
              <LinkBreak
                className="mt-0.5 h-4 w-4 shrink-0 text-sky-text"
                weight="duotone"
              />
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-[13px] font-medium text-ink">
                  <span>Broken Shortcuts</span>
                  <span className="font-mono text-xs text-ink-secondary tabular-nums">
                    {report.brokenShortcuts.items.length === 0
                      ? "Clean"
                      : `${report.brokenShortcuts.items.length} found`}
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-ink-muted">
                  {report.brokenShortcuts.items.length === 0
                    ? `Checked ${report.brokenShortcuts.scannedCount} shortcuts across Desktop & Start Menu.`
                    : "Dead .lnk files pointing to removed apps — safely moved to Recycle Bin."}
                </p>
              </div>
            </div>

            {report.brokenShortcuts.items.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  setExpandedSection((prev) =>
                    prev === "shortcuts" ? null : "shortcuts",
                  )
                }
                className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-ink-secondary transition-colors hover:text-ink"
              >
                <span>
                  {expandedSection === "shortcuts" ? "Hide" : "Details"}
                </span>
                {expandedSection === "shortcuts" ? (
                  <CaretUp className="h-3.5 w-3.5" />
                ) : (
                  <CaretDown className="h-3.5 w-3.5" />
                )}
              </button>
            )}
          </div>

          {expandedSection === "shortcuts" &&
            report.brokenShortcuts.items.length > 0 && (
              <div className="divide-y divide-border-subtle border-t border-border-subtle bg-recessed/70 px-11 py-1">
                {report.brokenShortcuts.items.map((shortcut) => (
                  <label
                    key={shortcut.id}
                    className="flex cursor-pointer items-center justify-between gap-3 py-2 text-xs"
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <input
                        type="checkbox"
                        checked={effectiveShortcutIds.has(shortcut.id)}
                        onChange={() => {
                          const next = new Set(effectiveShortcutIds);
                          if (next.has(shortcut.id)) {
                            next.delete(shortcut.id);
                          } else {
                            next.add(shortcut.id);
                          }
                          setShortcutIdsOverride(next);
                        }}
                        className="h-3.5 w-3.5 cursor-pointer rounded accent-sky-accent"
                      />
                      <span className="truncate font-medium text-ink">
                        {shortcut.name}
                      </span>
                      <span className="truncate font-mono text-[11px] text-ink-muted">
                        → {shortcut.targetPath}
                      </span>
                    </span>
                    <span className="shrink-0 text-[11px] text-ink-muted">
                      {shortcut.locationLabel}
                    </span>
                  </label>
                ))}
              </div>
            )}
        </div>

        {/* 6. Opt-In Usage Traces Cleanup (Unchecked by Default) */}
        {(() => {
          const traces = report.usageTraces ?? [];
          const totalTraceItems = traces.reduce(
            (acc, item) => acc + item.itemCount,
            0,
          );
          const systemTraces = traces.filter((t) => t.category === "system");
          const browserTraces = traces.filter((t) => t.category === "browser");
          if (traces.length === 0) return null;
          return (
            <div>
              <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
                <div className="flex min-w-0 items-start gap-3">
                  <input
                    type="checkbox"
                    aria-label="Select all usage traces"
                    checked={
                      traces.length > 0 &&
                      traces.every((t) => selectedTraceIds.has(t.id))
                    }
                    onChange={(e) => {
                      if (e.target.checked) {
                        setSelectedTraceIds(new Set(traces.map((t) => t.id)));
                      } else {
                        setSelectedTraceIds(new Set());
                      }
                    }}
                    className="mt-1 h-4 w-4 cursor-pointer rounded accent-sky-accent"
                  />
                  <Fingerprint
                    className="mt-0.5 h-4 w-4 shrink-0 text-sky-text"
                    weight="duotone"
                  />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-[13px] font-medium text-ink">
                      <span>Usage Traces</span>
                      <span className="font-mono text-xs text-ink-secondary tabular-nums">
                        {totalTraceItems} item{totalTraceItems === 1 ? "" : "s"}
                      </span>
                      <span className="rounded-full border border-border-subtle bg-subtle px-2 py-0.5 text-[11px] font-medium text-ink-muted">
                        Opt-in
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-ink-muted">
                      Recent files, clipboard, trace logs &amp; optional browser
                      history — unchecked by default for safety.
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  data-testid="health-traces-toggle"
                  onClick={() =>
                    setExpandedSection((prev) =>
                      prev === "traces" ? null : "traces",
                    )
                  }
                  className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-ink-secondary transition-colors hover:text-ink"
                >
                  <span>{expandedSection === "traces" ? "Hide" : "Review"}</span>
                  {expandedSection === "traces" ? (
                    <CaretUp className="h-3.5 w-3.5" />
                  ) : (
                    <CaretDown className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>

              {expandedSection === "traces" && (
                <div
                  data-testid="health-traces-panel"
                  className="space-y-3 border-t border-border-subtle bg-recessed/70 px-5 py-3.5"
                >
                  {traceReport &&
                    (traceReport.clearedIds.length > 0 ||
                      traceReport.errors.length > 0) && (
                      <div className="space-y-2">
                        {traceReport.clearedIds.length > 0 && (
                          <div
                            data-testid="health-traces-report"
                            className="rounded-lg border border-status-ready-dot/35 bg-status-ready-soft px-3 py-2 text-xs font-medium text-status-ready"
                          >
                            Cleared {traceReport.cleanedItems} usage trace item
                            {traceReport.cleanedItems === 1 ? "" : "s"}
                            {traceReport.freedBytes > 0
                              ? ` (${formatBytes(traceReport.freedBytes)})`
                              : ""}
                            .
                          </div>
                        )}
                        {traceReport.errors.length > 0 && (
                          <div
                            data-testid="health-traces-errors"
                            className="rounded-lg border border-sunset-accent/45 bg-sunset-soft px-3 py-2 text-xs text-sunset-text"
                          >
                            <div className="font-semibold">
                              Some traces could not be cleared:
                            </div>
                            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[11.5px]">
                              {traceReport.errors.map((err, idx) => (
                                <li key={idx}>{err}</li>
                              ))}
                            </ul>
                          </div>
                        )}
                      </div>
                    )}

                  {[
                    { label: "System Usage Traces", list: systemTraces },
                    { label: "Browser Usage Traces", list: browserTraces },
                  ]
                    .filter((g) => g.list.length > 0)
                    .map((group) => (
                      <div
                        key={group.label}
                        className="overflow-hidden rounded-lg border border-border-subtle bg-panel"
                      >
                        <div className="border-b border-border-subtle bg-panel-alt px-3.5 py-2 text-[11.5px] font-semibold text-ink">
                          {group.label}
                        </div>
                        <div className="divide-y divide-border-subtle">
                          {group.list.map((trace) => (
                            <label
                              key={trace.id}
                              className="flex cursor-pointer items-start justify-between gap-3 px-3.5 py-2.5 text-xs transition-colors hover:bg-row-hover"
                            >
                              <span className="flex min-w-0 items-start gap-2.5">
                                <input
                                  type="checkbox"
                                  data-testid={`trace-checkbox-${trace.id}`}
                                  checked={selectedTraceIds.has(trace.id)}
                                  onChange={() => {
                                    setSelectedTraceIds((prev) => {
                                      const next = new Set(prev);
                                      if (next.has(trace.id)) {
                                        next.delete(trace.id);
                                      } else {
                                        next.add(trace.id);
                                      }
                                      return next;
                                    });
                                  }}
                                  className="mt-0.5 h-3.5 w-3.5 cursor-pointer rounded accent-sky-accent"
                                />
                                <span className="min-w-0">
                                  <span className="flex flex-wrap items-center gap-1.5 font-medium text-ink">
                                    <span>{trace.title}</span>
                                    {trace.isBrowserRunning && (
                                      <span className="rounded bg-sunset-soft px-1.5 py-0.5 text-[11px] font-semibold text-sunset-text">
                                        Browser open
                                      </span>
                                    )}
                                  </span>
                                  <span className="mt-0.5 block text-[11px] text-ink-muted">
                                    {trace.warningNote ?? trace.description}
                                  </span>
                                </span>
                              </span>
                              <span className="shrink-0 text-right font-mono text-[11px] text-ink-secondary tabular-nums">
                                {trace.itemCount} item
                                {trace.itemCount === 1 ? "" : "s"}
                                {trace.sizeBytes > 0
                                  ? ` · ${formatBytes(trace.sizeBytes)}`
                                  : ""}
                              </span>
                            </label>
                          ))}
                        </div>
                      </div>
                    ))}

                  {onCleanUsageTraces && (
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      {onCloseBrowsersAndCleanTraces &&
                        browserTraces.some(
                          (t) =>
                            t.isBrowserRunning &&
                            (selectedTraceIds.has(t.id) ||
                              (traceReport?.errors.some((e) =>
                                /browser/i.test(e),
                              ) ??
                                false)),
                        ) && (
                          <button
                            type="button"
                            data-testid="health-close-browser-clean-traces-btn"
                            disabled={cleaningTraces || optimizing}
                            onClick={() => {
                              const ids =
                                selectedTraceIds.size > 0
                                  ? Array.from(selectedTraceIds)
                                  : browserTraces.map((t) => t.id);
                              void handleCloseBrowsersAndClean(ids);
                            }}
                            className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg border border-sunset-accent/55 bg-sunset-soft px-3 text-[11.5px] font-semibold text-sunset-text transition-colors hover:border-sunset-accent hover:bg-sunset-soft/80 disabled:cursor-not-allowed disabled:opacity-45"
                          >
                            {cleaningTraces ? (
                              <CircleNotch className="h-3 w-3 animate-spin" />
                            ) : (
                              <Power className="h-3 w-3" />
                            )}
                            <span>Close Browser &amp; Clean</span>
                          </button>
                        )}
                      <button
                        type="button"
                        data-testid="health-clean-traces-btn"
                        disabled={
                          cleaningTraces ||
                          optimizing ||
                          selectedTraceIds.size === 0
                        }
                        onClick={() => void handleCleanSelectedTraces()}
                        className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg bg-cta px-3 text-[11.5px] font-semibold text-cta-ink transition-colors hover:bg-cta-hover disabled:cursor-not-allowed disabled:opacity-45"
                      >
                        {cleaningTraces ? (
                          <CircleNotch className="h-3 w-3 animate-spin" />
                        ) : (
                          <Trash className="h-3 w-3" />
                        )}
                        <span>
                          {cleaningTraces
                            ? "Cleaning Traces..."
                            : `Clean Selected Traces (${selectedTraceIds.size})`}
                        </span>
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })()}

        {/* 7. Unused Apps Recommendations (> 30 days) -> Deep Uninstaller */}
        {(report.unusedApps?.length ?? 0) > 0 && (
          <div>
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
              <div className="flex min-w-0 items-start gap-3">
                <Package
                  className="mt-0.5 h-4 w-4 shrink-0 text-sunset-text"
                  weight="duotone"
                />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-[13px] font-medium text-ink">
                    <span>Apps Recommended for Uninstall</span>
                    <span className="rounded-full border border-sunset-accent/45 bg-sunset-soft px-2 py-0.5 font-mono text-[11px] font-medium text-sunset-text tabular-nums">
                      {report.unusedApps?.length} unused &gt; 30d
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-ink-muted">
                    Long-unused apps detected via Windows usage timestamps —
                    opens Kestrel Deep Uninstaller for full leftover removal.
                  </p>
                </div>
              </div>

              <button
                type="button"
                data-testid="health-unused-toggle"
                onClick={() =>
                  setExpandedSection((prev) =>
                    prev === "unused" ? null : "unused",
                  )
                }
                className="inline-flex cursor-pointer items-center gap-1 text-xs font-medium text-ink-secondary transition-colors hover:text-ink"
              >
                <span>{expandedSection === "unused" ? "Hide" : "View"}</span>
                {expandedSection === "unused" ? (
                  <CaretUp className="h-3.5 w-3.5" />
                ) : (
                  <CaretDown className="h-3.5 w-3.5" />
                )}
              </button>
            </div>

            {expandedSection === "unused" && (
              <div
                data-testid="health-unused-apps-panel"
                className="grid grid-cols-1 gap-2.5 border-t border-border-subtle bg-recessed/70 px-5 py-3.5 md:grid-cols-2"
              >
                {(report.unusedApps ?? []).map((app) => (
                  <div
                    key={app.appId}
                    data-testid={`unused-app-card-${app.displayName}`}
                    className="flex items-center justify-between gap-3 rounded-xl border border-border-subtle bg-panel px-3.5 py-2.5"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <div className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border-subtle bg-recessed">
                        {app.iconDataUrl ? (
                          <img
                            src={app.iconDataUrl}
                            alt=""
                            className="h-6 w-6 object-contain"
                          />
                        ) : (
                          <Package
                            className="h-4 w-4 text-ink-muted"
                            weight="duotone"
                          />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="truncate text-xs font-semibold text-ink">
                          {app.displayName}
                        </div>
                        <div className="mt-0.5 truncate text-[11px] text-sunset-text tabular-nums">
                          Unused for over {app.unusedDays} days ·{" "}
                          <span className="font-mono text-ink-secondary">
                            {formatBytes(app.estimatedSizeBytes)}
                          </span>
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      data-testid={`unused-app-uninstall-${app.displayName}`}
                      onClick={() =>
                        onUninstallUnusedApp?.(app.appId, app.displayName)
                      }
                      className="inline-flex h-7 shrink-0 cursor-pointer items-center rounded-lg border border-border-subtle bg-subtle px-2.5 text-[11.5px] font-medium text-ink transition-colors hover:border-sunset-accent/60 hover:bg-sunset-soft hover:text-sunset-text"
                    >
                      Uninstall
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* 8. Windows Security (Read-only) */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
          <div className="flex min-w-0 items-start gap-3">
            {report.security.status === "normal" ? (
              <ShieldCheck
                className="mt-0.5 h-4 w-4 shrink-0 text-status-ready"
                weight="duotone"
              />
            ) : (
              <WarningCircle
                className="mt-0.5 h-4 w-4 shrink-0 text-status-error"
                weight="fill"
              />
            )}
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-[13px] font-medium text-ink">
                <span>Windows Security</span>
                <span
                  className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${statusPillClass(report.security.status)}`}
                >
                  {report.security.status === "normal" ? "Protected" : "Review"}
                </span>
                <span className="text-[11px] font-normal text-ink-muted">
                  Read-only check
                </span>
              </div>
              <p className="mt-0.5 text-xs text-ink-muted">
                {report.security.summary}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void onOpenWindowsSecurity()}
            className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-border-subtle bg-subtle px-2.5 text-[11px] font-medium text-ink transition-colors hover:border-border-strong hover:bg-subtle-hover focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-accent"
          >
            <ArrowSquareOut className="h-3.5 w-3.5 text-ink-secondary" />
            <span>Open Security</span>
          </button>
        </div>
      </div>
    </div>
  );
}
