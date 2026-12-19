import {
  AppWindow,
  ChartPieSlice,
  WarningCircle,
  CheckCircle,
  Code,
  HardDrive,
  Heartbeat,
  CircleNotch,
  Memory,
  Sparkle,
  Lightning,
  Trash,
  X,
} from "@phosphor-icons/react";
import { useCallback, useEffect, useRef, useState } from "react";

import { formatBytes } from "../lib/format";
import { useI18n } from "../lib/i18n";
import {
  cancelDiskScan,
  cancelHealthCheck,
  cleanUsageTraces,
  clearDiskScanCache,
  closeAndCleanTarget,
  closeBrowsersAndCleanTraces,
  emptyRecycleBinNow,
  endRunningApp,
  executeDeepCleanup,
  executeHealthOptimize,
  exportDiskCsv,
  findDiskDuplicates,
  getDiskChildren,
  getDiskTreemap,
  getLastHealthReport,
  getRecycleBinInfo,
  getSystemDriveInfo,
  getSystemGlance,
  listDiskVolumes,
  listRunningApps,
  onDeepCleanProgress,
  onDevScanProgress,
  onDiskDupProgress,
  onDiskProgress,
  onHealthProgress,
  openWindowsSecurity,
  pickWorkspaceFolder,
  revealCleanerPath,
  runHealthCheck,
  runPcBoost,
  scanDeepCleanup,
  scanDeepCleanupElevated,
  scanDevProjects,
  scanDiskSpace,
  searchDiskFiles,
  toggleStartupApp,
  trashCleanerPaths,
  trashDiskPaths,
  type BoostResult,
  type DeepCleanProgressEvent,
  type DeepCleanReport,
  type DeepCleanScanResult,
  type DevProjectArtifact,
  type DevScanProgressEvent,
  type DiskChildrenPage,
  type DiskNodeItem,
  type DiskScanProgressEvent,
  type DiskScanSummary,
  type DiskTrashResult,
  type DriveSpaceInfo,
  type DriveVolumeInfo,
  type DuplicateProgressEvent,
  type DuplicateScanResult,
  type EmptyRecycleBinResult,
  type EndProcessResult,
  type FileCategory,
  type HealthCheckReport,
  type HealthOptimizeReport,
  type HealthOptimizeRequest,
  type HealthProgressEvent,
  type RecycleBinInfo,
  type RunningAppGroup,
  type SystemGlance,
  type TreemapRect,
  type UsageTraceCleanReport,
} from "../lib/tauri";
import { DeepCleanupTab } from "./cleaner/DeepCleanupTab";
import { DevProjectsTab } from "./cleaner/DevProjectsTab";
import {
  DiskAnalyzerTab,
  type DiskSortKey,
  type DiskViewMode,
} from "./cleaner/DiskAnalyzerTab";
import { EmptyRecycleBinModal } from "./cleaner/EmptyRecycleBinModal";
import { HealthCheckTab } from "./cleaner/HealthCheckTab";
import { ProcessesTab } from "./cleaner/ProcessesTab";

export type CleanerSubTab = "health" | "deep" | "processes" | "dev" | "large";

const DEV_ROOTS_STORAGE_KEY = "kestrel:cleaner-dev-roots";

function loadSavedDevRoots(): string[] {
  try {
    const raw = window.localStorage.getItem(DEV_ROOTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter((v): v is string => typeof v === "string" && v.trim().length > 0);
    }
  } catch {
    // Ignore storage errors.
  }
  return [];
}

function saveDevRoots(roots: string[]) {
  try {
    window.localStorage.setItem(DEV_ROOTS_STORAGE_KEY, JSON.stringify(roots));
  } catch {
    // Ignore storage errors.
  }
}

interface CleanerViewProps {
  initialSubTab?: CleanerSubTab;
  onConsumedInitialSubTab?: () => void;
  onOpenUninstallerApp?: (appId: string, displayName: string) => void;
}

function mergePostCleanScan(
  prev: DeepCleanScanResult | null,
  fresh: DeepCleanScanResult,
  clearedTargetIds: string[],
): DeepCleanScanResult {
  if (!prev?.elevatedScan || fresh.elevatedScan) {
    return fresh;
  }
  const clearedSet = new Set(clearedTargetIds);
  const prevById = new Map(prev.targets.map((t) => [t.id, t]));
  const targets = fresh.targets.map((item) => {
    if (!item.requiresElevation) {
      return item;
    }
    if (clearedSet.has(item.id)) {
      return {
        ...item,
        sizeBytes: 0,
        fileCount: 0,
        accessDenied: false,
        recommendedChecked: false,
      };
    }
    const prevItem = prevById.get(item.id);
    if (prevItem && !prevItem.accessDenied) {
      return {
        ...item,
        sizeBytes: prevItem.sizeBytes,
        fileCount: prevItem.fileCount,
        accessDenied: false,
        recommendedChecked: prevItem.recommendedChecked,
      };
    }
    return { ...item, accessDenied: false };
  });
  const totalReclaimableBytes = targets.reduce(
    (sum, t) => sum + t.sizeBytes,
    0,
  );
  return {
    ...fresh,
    elevatedScan: true,
    targets,
    totalReclaimableBytes,
  };
}

export function CleanerView({
  initialSubTab,
  onConsumedInitialSubTab,
  onOpenUninstallerApp,
}: CleanerViewProps = {}) {
  const { tx } = useI18n();
  const [subTab, setSubTab] = useState<CleanerSubTab>(initialSubTab ?? "health");
  const activeSubTab: CleanerSubTab = initialSubTab ?? subTab;
  const [glance, setGlance] = useState<SystemGlance | null>(null);
  const [driveInfo, setDriveInfo] = useState<DriveSpaceInfo | null>(null);
  const [boosting, setBoosting] = useState(false);
  const [boostResult, setBoostResult] = useState<BoostResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Health Check state
  const [healthReport, setHealthReport] = useState<HealthCheckReport | null>(
    null,
  );
  const [healthScanning, setHealthScanning] = useState(false);
  const [healthOptimizing, setHealthOptimizing] = useState(false);
  const [healthProgress, setHealthProgress] =
    useState<HealthProgressEvent | null>(null);
  const [healthOptimizeReport, setHealthOptimizeReport] =
    useState<HealthOptimizeReport | null>(null);
  const [cleaningTraces, setCleaningTraces] = useState(false);
  const [traceReport, setTraceReport] = useState<UsageTraceCleanReport | null>(
    null,
  );
  const [togglingStartupId, setTogglingStartupId] = useState<string | null>(
    null,
  );

  // Deep Cleanup state
  const [deepScan, setDeepScan] = useState<DeepCleanScanResult | null>(null);
  const [deepScanning, setDeepScanning] = useState(false);
  const [deepCleaning, setDeepCleaning] = useState(false);
  const deepAdminAttemptedRef = useRef(false);
  const [closingTargetId, setClosingTargetId] = useState<string | null>(null);
  const [deepProgress, setDeepProgress] =
    useState<DeepCleanProgressEvent | null>(null);
  const [deepSelectedIds, setDeepSelectedIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [deepReport, setDeepReport] = useState<DeepCleanReport | null>(null);

  // Dev Projects state
  const [devRoots, setDevRoots] = useState<string[]>(() => loadSavedDevRoots());
  const [devMinAge, setDevMinAge] = useState<number>(14);
  const [devArtifacts, setDevArtifacts] = useState<DevProjectArtifact[]>([]);
  const [devScanning, setDevScanning] = useState(false);
  const [devProgress, setDevProgress] = useState<DevScanProgressEvent | null>(
    null,
  );
  const [devTrashing, setDevTrashing] = useState(false);
  const [devSelectedPaths, setDevSelectedPaths] = useState<Set<string>>(
    () => new Set(),
  );
  const [devReport, setDevReport] = useState<DeepCleanReport | null>(null);

  // Disk Space Analyzer state (WizTree-grade NTFS $MFT + Treemap + Top Files)
  const [diskVolumes, setDiskVolumes] = useState<DriveVolumeInfo[]>([]);
  const [diskTarget, setDiskTarget] = useState<string>("");
  const [diskSummary, setDiskSummary] = useState<DiskScanSummary | null>(null);
  const [diskCurrentNodeId, setDiskCurrentNodeId] = useState<number>(0);
  const [diskChildrenPage, setDiskChildrenPage] =
    useState<DiskChildrenPage | null>(null);
  const [diskInlineChildren, setDiskInlineChildren] = useState<
    Record<number, DiskNodeItem[]>
  >({});
  const [diskExpandingNodeId, setDiskExpandingNodeId] = useState<number | null>(
    null,
  );
  const [diskTreemapRects, setDiskTreemapRects] = useState<TreemapRect[]>([]);
  const [diskSearchResults, setDiskSearchResults] = useState<DiskNodeItem[]>(
    [],
  );
  const [diskSearchQuery, setDiskSearchQuery] = useState<string>("");
  const [diskSearchMinMb, setDiskSearchMinMb] = useState<number>(0);
  const [diskSearchOlderDays, setDiskSearchOlderDays] = useState<number>(0);
  const [diskSearchCategory, setDiskSearchCategory] =
    useState<FileCategory | null>(null);
  const [diskSearchExtension, setDiskSearchExtension] = useState<string | null>(
    null,
  );
  const [diskDupResult, setDiskDupResult] =
    useState<DuplicateScanResult | null>(null);
  const [diskDupScanning, setDiskDupScanning] = useState(false);
  const [diskDupProgress, setDiskDupProgress] =
    useState<DuplicateProgressEvent | null>(null);
  const [diskDupMinMb, setDiskDupMinMb] = useState<number>(10);
  const [diskViewMode, setDiskViewMode] = useState<DiskViewMode>("tree");
  const [diskSortBy, setDiskSortBy] = useState<DiskSortKey>("size");
  const [diskScanning, setDiskScanning] = useState(false);
  const [diskTrashing, setDiskTrashing] = useState(false);
  const [diskExportingCsv, setDiskExportingCsv] = useState(false);
  const [diskCsvNote, setDiskCsvNote] = useState<string | null>(null);
  const [diskProgress, setDiskProgress] =
    useState<DiskScanProgressEvent | null>(null);
  const [diskTrashResult, setDiskTrashResult] =
    useState<DiskTrashResult | null>(null);

  // Recycle Bin live status & confirmation modal
  const [recycleBin, setRecycleBin] = useState<RecycleBinInfo>({
    sizeBytes: 0,
    itemCount: 0,
  });
  const [recycleModalOpen, setRecycleModalOpen] = useState(false);
  const [pendingDeepRecycleIds, setPendingDeepRecycleIds] = useState<
    string[] | null
  >(null);
  const [emptyingRecycleBin, setEmptyingRecycleBin] = useState(false);
  const [recycleResult, setRecycleResult] =
    useState<EmptyRecycleBinResult | null>(null);

  // Processes state (PC Manager-style Process Management)
  const [runningApps, setRunningApps] = useState<RunningAppGroup[]>([]);
  const [processesLoadedOnce, setProcessesLoadedOnce] = useState(false);
  const [processesLoading, setProcessesLoading] = useState(false);
  const [endingProcessId, setEndingProcessId] = useState<string | null>(null);
  const endingProcessIdRef = useRef<string | null>(null);
  const [endProcessResult, setEndProcessResult] =
    useState<EndProcessResult | null>(null);

  const refreshHealth = useCallback(async () => {
    const [nextGlance, nextDrive, nextBin] = await Promise.all([
      getSystemGlance().catch(() => null),
      getSystemDriveInfo().catch(() => null),
      getRecycleBinInfo().catch(() => null),
    ]);
    if (nextGlance) setGlance(nextGlance);
    if (nextDrive) setDriveInfo(nextDrive);
    if (nextBin) setRecycleBin(nextBin);
  }, []);

  const runDeepScan = useCallback(
    async (withAdmin: boolean, clearedTargetIds?: string[]) => {
      setDeepScanning(true);
      setErrorMsg(null);
      try {
        const raw = withAdmin
          ? await scanDeepCleanupElevated().catch(() => scanDeepCleanup())
          : await scanDeepCleanup();
        let finalResult = raw;
        setDeepScan((prev) => {
          finalResult = clearedTargetIds
            ? mergePostCleanScan(prev, raw, clearedTargetIds)
            : raw;
          return finalResult;
        });
        if (finalResult.driveInfo) {
          setDriveInfo(finalResult.driveInfo);
        }
        setDeepSelectedIds(
          new Set(
            finalResult.targets
              .filter((t) => t.recommendedChecked)
              .map((t) => t.id),
          ),
        );
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      } finally {
        setDeepScanning(false);
      }
    },
    [],
  );

  // Initial load: health bars, Recycle Bin occupancy, mounted volumes, and cached Health Check report.
  useEffect(() => {
    let active = true;
    void Promise.all([
      getSystemGlance().catch(() => null),
      getSystemDriveInfo().catch(() => null),
      getLastHealthReport().catch(() => null),
      getRecycleBinInfo().catch(() => null),
      listDiskVolumes().catch(() => []),
    ]).then(([g, d, lastHealth, bin, vols]) => {
      if (!active) return;
      if (g) setGlance(g);
      if (d) setDriveInfo(d);
      if (lastHealth && !lastHealth.cancelled) {
        setHealthReport(lastHealth);
      }
      if (bin) setRecycleBin(bin);
      if (vols.length > 0) {
        setDiskVolumes(vols);
        setDiskTarget((prev) => prev || vols[0].rootPath);
      }
    });

    let unlistenProgress: (() => void) | null = null;
    void onDeepCleanProgress((evt) => {
      if (active) {
        setDeepProgress(evt);
      }
    }).then((fn) => {
      unlistenProgress = fn;
    });

    let unlistenHealth: (() => void) | null = null;
    void onHealthProgress((evt) => {
      if (active) {
        setHealthProgress(evt);
      }
    }).then((fn) => {
      unlistenHealth = fn;
    });

    let unlistenDisk: (() => void) | null = null;
    void onDiskProgress((evt) => {
      if (active) {
        setDiskProgress(evt);
      }
    }).then((fn) => {
      unlistenDisk = fn;
    });

    let unlistenDup: (() => void) | null = null;
    void onDiskDupProgress((evt) => {
      if (active) {
        setDiskDupProgress(evt);
      }
    }).then((fn) => {
      unlistenDup = fn;
    });

    let unlistenDev: (() => void) | null = null;
    void onDevScanProgress((evt) => {
      if (active) {
        setDevProgress(evt);
      }
    }).then((fn) => {
      unlistenDev = fn;
    });

    return () => {
      active = false;
      if (unlistenProgress) unlistenProgress();
      if (unlistenHealth) unlistenHealth();
      if (unlistenDisk) unlistenDisk();
      if (unlistenDup) unlistenDup();
      if (unlistenDev) unlistenDev();
    };
  }, []);

  const handleStartHealthCheck = useCallback(async () => {
    setHealthScanning(true);
    setHealthProgress(null);
    setHealthOptimizeReport(null);
    setTraceReport(null);
    setErrorMsg(null);
    try {
      const next = await runHealthCheck(true);
      if (!next.cancelled) {
        setHealthReport(next);
        setDeepScan(next.spaceCleanup);
        setDeepSelectedIds(
          new Set(
            next.spaceCleanup.targets
              .filter((t) => t.recommendedChecked)
              .map((t) => t.id),
          ),
        );
        if (next.spaceCleanup.elevatedScan) {
          deepAdminAttemptedRef.current = true;
        }
        if (next.spaceCleanup.driveInfo) {
          setDriveInfo(next.spaceCleanup.driveInfo);
        }
      }
      await refreshHealth();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setHealthScanning(false);
    }
  }, [refreshHealth]);

  const handleCancelHealthCheck = useCallback(async () => {
    try {
      await cancelHealthCheck();
    } catch {
      // Ignore cancel errors if scan already ended.
    }
  }, []);

  const handleOptimizeHealth = useCallback(
    async (request: HealthOptimizeRequest) => {
      setHealthOptimizing(true);
      setErrorMsg(null);
      try {
        const result = await executeHealthOptimize(request);
        setHealthOptimizeReport(result);
        const refreshed = await runHealthCheck(false);
        if (!refreshed.cancelled) {
          setHealthReport(refreshed);
          setDeepScan(refreshed.spaceCleanup);
          setDeepSelectedIds(
            new Set(
              refreshed.spaceCleanup.targets
                .filter((t) => t.recommendedChecked)
                .map((t) => t.id),
            ),
          );
        }
        await refreshHealth();
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      } finally {
        setHealthOptimizing(false);
      }
    },
    [refreshHealth],
  );

  const handleToggleStartupApp = useCallback(
    async (id: string, enabled: boolean) => {
      setTogglingStartupId(id);
      setErrorMsg(null);
      try {
        const updated = await toggleStartupApp(id, enabled);
        setHealthReport((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            startupApps: prev.startupApps.map((item) =>
              item.id === updated.id ? { ...item, enabled: updated.enabled } : item,
            ),
          };
        });
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      } finally {
        setTogglingStartupId(null);
      }
    },
    [],
  );

  const handleOpenWindowsSecurity = useCallback(async () => {
    setErrorMsg(null);
    try {
      await openWindowsSecurity();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const handleCleanUsageTraces = useCallback(async (traceIds: string[]) => {
    if (traceIds.length === 0) return;
    setCleaningTraces(true);
    setErrorMsg(null);
    try {
      const report = await cleanUsageTraces(traceIds);
      setTraceReport(report);
      const cleared = new Set(report.clearedIds);
      setHealthReport((prev) => {
        if (!prev || !prev.usageTraces) return prev;
        return {
          ...prev,
          usageTraces: prev.usageTraces.map((item) =>
            cleared.has(item.id)
              ? { ...item, itemCount: 0, sizeBytes: 0 }
              : item,
          ),
        };
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setCleaningTraces(false);
    }
  }, []);

  const handleCloseBrowsersAndCleanTraces = useCallback(
    async (traceIds: string[]) => {
      if (traceIds.length === 0) return;
      setCleaningTraces(true);
      setErrorMsg(null);
      try {
        const report = await closeBrowsersAndCleanTraces(traceIds);
        setTraceReport(report);
        const cleared = new Set(report.clearedIds);
        setHealthReport((prev) => {
          if (!prev || !prev.usageTraces) return prev;
          return {
            ...prev,
            usageTraces: prev.usageTraces.map((item) => ({
              ...item,
              isBrowserRunning:
                item.category === "browser" ? false : item.isBrowserRunning,
              ...(cleared.has(item.id) ? { itemCount: 0, sizeBytes: 0 } : {}),
            })),
          };
        });
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      } finally {
        setCleaningTraces(false);
      }
    },
    [],
  );

  const handleBoostNow = useCallback(async () => {
    setBoosting(true);
    setDeepReport(null);
    setErrorMsg(null);
    try {
      const result = await runPcBoost();
      setBoostResult(result);
      await refreshHealth();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setBoosting(false);
    }
  }, [refreshHealth]);

  const runExecuteDeepCleanup = useCallback(
    async (ids: string[]) => {
      if (ids.length === 0) return;
      setDeepCleaning(true);
      setDeepProgress(null);
      setDeepReport(null);
      setBoostResult(null);
      setErrorMsg(null);
      try {
        const report = await executeDeepCleanup(ids);
        setDeepReport(report);
        await runDeepScan(Boolean(deepScan?.elevatedScan), report.clearedTargets);
        await refreshHealth();
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      } finally {
        setDeepCleaning(false);
        setDeepProgress(null);
      }
    },
    [deepScan, refreshHealth, runDeepScan],
  );

  const handleExecuteDeepClean = useCallback(async () => {
    const ids = Array.from(deepSelectedIds);
    if (ids.length === 0) return;
    const includesRecycleBin = (deepScan?.targets ?? []).some(
      (t) => ids.includes(t.id) && t.category === "recycleBin",
    );
    if (includesRecycleBin) {
      setPendingDeepRecycleIds(ids);
      try {
        const fresh = await getRecycleBinInfo();
        setRecycleBin(fresh);
      } catch {
        // Keep cached counts if refresh fails.
      }
      setRecycleModalOpen(true);
      return;
    }
    await runExecuteDeepCleanup(ids);
  }, [deepScan, deepSelectedIds, runExecuteDeepCleanup]);

  const handleCloseAndClean = useCallback(
    async (targetId: string) => {
      setClosingTargetId(targetId);
      setBoostResult(null);
      setErrorMsg(null);
      try {
        const report = await closeAndCleanTarget(targetId);
        setDeepReport(report);
        await runDeepScan(false, report.clearedTargets);
        await refreshHealth();
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      } finally {
        setClosingTargetId(null);
      }
    },
    [refreshHealth, runDeepScan],
  );

  const runDevScan = useCallback(
    async (rootsOverride?: string[], ageOverride?: number) => {
      const targetRoots = rootsOverride ?? devRoots;
      const targetAge = ageOverride ?? devMinAge;
      if (targetRoots.length === 0) {
        setDevArtifacts([]);
        return;
      }
      setDevScanning(true);
      setDevProgress(null);
      setErrorMsg(null);
      try {
        const items = await scanDevProjects(targetRoots, targetAge);
        setDevArtifacts(items);
        setDevSelectedPaths(new Set());
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      } finally {
        setDevScanning(false);
        setDevProgress(null);
      }
    },
    [devMinAge, devRoots],
  );

  const handleAddDevRoot = useCallback(async () => {
    setErrorMsg(null);
    try {
      const folder = await pickWorkspaceFolder();
      if (!folder) return;
      const next = devRoots.includes(folder) ? devRoots : [...devRoots, folder];
      setDevRoots(next);
      saveDevRoots(next);
      await runDevScan(next, devMinAge);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  }, [devMinAge, devRoots, runDevScan]);

  const handleRemoveDevRoot = useCallback(
    (root: string) => {
      const next = devRoots.filter((r) => r !== root);
      setDevRoots(next);
      saveDevRoots(next);
      void runDevScan(next, devMinAge);
    },
    [devMinAge, devRoots, runDevScan],
  );

  const handleTrashDevProjects = useCallback(async () => {
    const paths = Array.from(devSelectedPaths);
    if (paths.length === 0) return;
    setDevTrashing(true);
    setErrorMsg(null);
    try {
      const report = await trashCleanerPaths(paths);
      setDevReport(report);
      setDevSelectedPaths(new Set());
      await runDevScan();
      await refreshHealth();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setDevTrashing(false);
    }
  }, [devSelectedPaths, refreshHealth, runDevScan]);

  const loadDiskFolder = useCallback(
    async (nodeId: number, sortOverride?: DiskSortKey) => {
      const sort = sortOverride ?? diskSortBy;
      const desc = sort !== "name";
      try {
        const [page, rects] = await Promise.all([
          getDiskChildren(nodeId, sort, desc, 0, 200),
          getDiskTreemap(nodeId, 240),
        ]);
        setDiskCurrentNodeId(nodeId);
        setDiskChildrenPage(page);
        setDiskInlineChildren({});
        setDiskTreemapRects(rects);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      }
    },
    [diskSortBy],
  );

  const handleToggleExpandInline = useCallback(
    async (nodeId: number) => {
      if (diskInlineChildren[nodeId]) {
        setDiskInlineChildren((prev) => {
          const next = { ...prev };
          delete next[nodeId];
          return next;
        });
        return;
      }
      setDiskExpandingNodeId(nodeId);
      try {
        const page = await getDiskChildren(
          nodeId,
          diskSortBy,
          diskSortBy !== "name",
          0,
          100,
        );
        setDiskInlineChildren((prev) => ({ ...prev, [nodeId]: page.items }));
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      } finally {
        setDiskExpandingNodeId((cur) => (cur === nodeId ? null : cur));
      }
    },
    [diskInlineChildren, diskSortBy],
  );

  const runDiskFileSearch = useCallback(
    async (opts?: {
      query?: string;
      minMb?: number;
      olderDays?: number;
      category?: FileCategory | null;
      extension?: string | null;
    }) => {
      const q = opts?.query !== undefined ? opts.query : diskSearchQuery;
      const mb = opts?.minMb !== undefined ? opts.minMb : diskSearchMinMb;
      const days =
        opts?.olderDays !== undefined ? opts.olderDays : diskSearchOlderDays;
      const cat =
        opts?.category !== undefined ? opts.category : diskSearchCategory;
      const ext =
        opts?.extension !== undefined ? opts.extension : diskSearchExtension;
      try {
        const rows = await searchDiskFiles({
          query: q,
          minBytes: mb * 1024 * 1024,
          category: cat,
          extension: ext,
          olderThanDays: days > 0 ? days : undefined,
          limit: 200,
        });
        setDiskSearchResults(rows);
      } catch {
        // Ignore transient search errors when no scan is active.
      }
    },
    [
      diskSearchCategory,
      diskSearchExtension,
      diskSearchMinMb,
      diskSearchOlderDays,
      diskSearchQuery,
    ],
  );

  const handleScanDiskDuplicates = useCallback(
    async (minMbOverride?: number) => {
      const mb = minMbOverride ?? diskDupMinMb;
      setDiskDupScanning(true);
      setDiskDupProgress(null);
      setErrorMsg(null);
      try {
        const res = await findDiskDuplicates(mb * 1024 * 1024, 150);
        setDiskDupResult(res);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!msg.toLowerCase().includes("cancel")) {
          setErrorMsg(msg);
        }
      } finally {
        setDiskDupScanning(false);
        setDiskDupProgress(null);
      }
    },
    [diskDupMinMb],
  );

  const handleExportDiskCsv = useCallback(async () => {
    setDiskExportingCsv(true);
    setErrorMsg(null);
    try {
      const folderId = diskViewMode === "tree" ? diskCurrentNodeId : null;
      const savedPath = await exportDiskCsv(folderId);
      if (savedPath) {
        setDiskCsvNote(savedPath);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setDiskExportingCsv(false);
    }
  }, [diskCurrentNodeId, diskViewMode]);

  const handleRunDiskScan = useCallback(
    async (targetOverride?: string) => {
      const target = (targetOverride ?? diskTarget).trim();
      if (!target) return;
      setDiskScanning(true);
      setDiskProgress(null);
      setDiskTrashResult(null);
      setDiskDupResult(null);
      setDiskInlineChildren({});
      setErrorMsg(null);
      try {
        const summary = await scanDiskSpace(target, true);
        setDiskSummary(summary);
        setDiskCurrentNodeId(summary.rootNodeId);
        const [page, rects, topFiles] = await Promise.all([
          getDiskChildren(
            summary.rootNodeId,
            diskSortBy,
            diskSortBy !== "name",
            0,
            200,
          ),
          getDiskTreemap(summary.rootNodeId, 240),
          searchDiskFiles({
            query: diskSearchQuery,
            minBytes: diskSearchMinMb * 1024 * 1024,
            category: diskSearchCategory,
            extension: diskSearchExtension,
            olderThanDays:
              diskSearchOlderDays > 0 ? diskSearchOlderDays : undefined,
            limit: 200,
          }),
        ]);
        setDiskChildrenPage(page);
        setDiskTreemapRects(rects);
        setDiskSearchResults(topFiles);
        await refreshHealth();
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!msg.toLowerCase().includes("cancel")) {
          setErrorMsg(msg);
        }
      } finally {
        setDiskScanning(false);
        setDiskProgress(null);
      }
    },
    [
      diskSearchCategory,
      diskSearchExtension,
      diskSearchMinMb,
      diskSearchOlderDays,
      diskSearchQuery,
      diskSortBy,
      diskTarget,
      refreshHealth,
    ],
  );

  const handleCancelDiskScan = useCallback(async () => {
    try {
      await cancelDiskScan();
    } catch {
      // Best-effort cancellation.
    }
  }, []);

  const handlePickDiskFolder = useCallback(async () => {
    try {
      const picked = await pickWorkspaceFolder();
      if (picked) {
        setDiskTarget(picked);
        void handleRunDiskScan(picked);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  }, [handleRunDiskScan]);

  const handleTrashDiskPaths = useCallback(
    async (paths: string[]) => {
      if (paths.length === 0) return;
      setDiskTrashing(true);
      setErrorMsg(null);
      try {
        const res = await trashDiskPaths(paths);
        setDiskTrashResult(res);
        if (res.updatedSummary) {
          setDiskSummary(res.updatedSummary);
        }
        await Promise.all([
          loadDiskFolder(diskCurrentNodeId),
          runDiskFileSearch(),
          diskViewMode === "duplicates" ? handleScanDiskDuplicates() : Promise.resolve(),
          refreshHealth(),
        ]);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      } finally {
        setDiskTrashing(false);
      }
    },
    [
      diskCurrentNodeId,
      diskViewMode,
      handleScanDiskDuplicates,
      loadDiskFolder,
      refreshHealth,
      runDiskFileSearch,
    ],
  );

  const handleClearDiskCache = useCallback(async () => {
    try {
      await clearDiskScanCache();
    } catch {
      // Ignore cache clear failure.
    }
    setDiskSummary(null);
    setDiskChildrenPage(null);
    setDiskInlineChildren({});
    setDiskTreemapRects([]);
    setDiskSearchResults([]);
    setDiskDupResult(null);
    setDiskTrashResult(null);
  }, []);

  const handleOpenRecycleModal = useCallback(async () => {
    try {
      const fresh = await getRecycleBinInfo();
      setRecycleBin(fresh);
    } catch {
      // Keep cached recycle bin counts if refresh fails.
    }
    setRecycleModalOpen(true);
  }, []);

  const handleConfirmEmptyRecycleBin = useCallback(async () => {
    if (pendingDeepRecycleIds && pendingDeepRecycleIds.length > 0) {
      const ids = pendingDeepRecycleIds;
      setPendingDeepRecycleIds(null);
      setRecycleModalOpen(false);
      await runExecuteDeepCleanup(ids);
      return;
    }
    setEmptyingRecycleBin(true);
    setErrorMsg(null);
    try {
      const res = await emptyRecycleBinNow();
      setRecycleResult(res);
      setRecycleBin({ sizeBytes: 0, itemCount: 0 });
      setRecycleModalOpen(false);
      const vols = await listDiskVolumes().catch(() => []);
      if (vols.length > 0) {
        setDiskVolumes(vols);
      }
      await refreshHealth();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setEmptyingRecycleBin(false);
    }
  }, [pendingDeepRecycleIds, refreshHealth, runExecuteDeepCleanup]);

  const refreshProcesses = useCallback(async (silent = false) => {
    if (!silent) {
      setProcessesLoading(true);
    }
    try {
      const list = await listRunningApps();
      setRunningApps(list);
      setProcessesLoadedOnce(true);
    } catch (err) {
      if (!silent) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (!silent) {
        setProcessesLoading(false);
      }
    }
  }, []);

  const handleEndRunningApp = useCallback(
    async (app: RunningAppGroup) => {
      endingProcessIdRef.current = app.id;
      setEndingProcessId(app.id);
      setErrorMsg(null);
      try {
        const res = await endRunningApp(
          app.exeName,
          app.exePath,
          app.displayName,
        );
        setEndProcessResult(res);
        await Promise.all([refreshProcesses(true), refreshHealth()]);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : String(err));
      } finally {
        endingProcessIdRef.current = null;
        setEndingProcessId(null);
      }
    },
    [refreshHealth, refreshProcesses],
  );

  // Poll running apps ONLY while the Processes sub-tab is active (0% background CPU otherwise).
  useEffect(() => {
    if (activeSubTab !== "processes") {
      return;
    }
    let cancelled = false;
    const pollOnce = () => {
      listRunningApps()
        .then((list) => {
          if (!cancelled) {
            setRunningApps(list);
            setProcessesLoadedOnce(true);
          }
        })
        .catch(() => {
          if (!cancelled) {
            setProcessesLoadedOnce(true);
          }
        });
    };
    pollOnce();
    const timer = window.setInterval(() => {
      if (endingProcessIdRef.current === null) {
        pollOnce();
      }
    }, 3000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activeSubTab]);

  const handleRevealPath = useCallback(async (path: string) => {
    try {
      await revealCleanerPath(path);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const handleSelectSubTab = useCallback(
    (next: CleanerSubTab) => {
      setSubTab(next);
      onConsumedInitialSubTab?.();
      if (next === "deep" && !deepScan && !deepScanning) {
        void runDeepScan(false);
      } else if (next === "large" && diskVolumes.length === 0) {
        void listDiskVolumes()
          .then((vols) => {
            if (vols.length > 0) {
              setDiskVolumes(vols);
              setDiskTarget((prev) => prev || vols[0].rootPath);
            }
          })
          .catch(() => {});
      }
    },
    [deepScan, deepScanning, diskVolumes.length, onConsumedInitialSubTab, runDeepScan],
  );

  const ramPercent = glance ? Math.round(glance.memoryPercent) : 0;
  const ramHigh = ramPercent >= 85;
  const drivePercent = driveInfo ? Math.round(driveInfo.usedPercent) : 0;
  const driveHigh = drivePercent >= 85;

  return (
    <section
      aria-labelledby="cleaner-heading"
      className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-3"
    >
      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle pb-2.5">
        <div>
          <h2
            id="cleaner-heading"
            className="text-base font-semibold tracking-tight text-ink"
          >
            {tx("PC Boost & Deep Cleaner", "Tăng tốc PC & Dọn dẹp sâu")}
          </h2>
          <p className="mt-0.5 text-xs text-ink-muted">
            {tx(
              "Trim idle background RAM, clear safe caches, and reclaim disk space.",
              "Giải phóng RAM nền nhàn rỗi, dọn bộ nhớ đệm an toàn và lấy lại dung lượng ổ đĩa.",
            )}
          </p>
        </div>

        <button
          type="button"
          data-testid="cleaner-boost-now-btn"
          onClick={() => void handleBoostNow()}
          disabled={boosting}
          className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-cta px-3.5 text-xs font-semibold text-cta-ink transition-colors hover:bg-cta-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-accent disabled:opacity-60"
        >
          {boosting ? (
            <CircleNotch className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Lightning className="h-3.5 w-3.5" weight="fill" />
          )}
          <span>
            {boosting
              ? tx("Boosting...", "Đang tăng tốc...")
              : tx("Boost Now", "Tăng tốc ngay")}
          </span>
        </button>
      </header>

      {/* Live Health Strip: compact single bar inside Disk Analyzer to reduce vertical stacking */}
      {activeSubTab === "large" ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-subtle bg-panel px-4 py-2 text-xs">
          <div className="flex flex-wrap items-center gap-4 tabular-nums">
            <span className="inline-flex items-center gap-1.5 text-ink-secondary">
              <Memory className="h-3.5 w-3.5 text-sky-text" weight="duotone" />
              <span>RAM</span>
              <span
                className={`font-mono font-semibold ${ramHigh ? "text-sunset-text" : "text-ink"}`}
              >
                {glance ? `${ramPercent}%` : "—"}
              </span>
            </span>
            <span className="inline-flex items-center gap-1.5 text-ink-secondary">
              <HardDrive className="h-3.5 w-3.5 text-sky-text" weight="duotone" />
              <span>{driveInfo?.driveLabel ?? "C:"}</span>
              <span
                className={`font-mono font-semibold ${driveHigh ? "text-sunset-text" : "text-ink"}`}
              >
                {driveInfo ? `${drivePercent}%` : "—"}
              </span>
              {driveInfo && (
                <span className="text-[11px] text-ink-muted">
                  ({tx(`${formatBytes(driveInfo.freeBytes)} free`, `trống ${formatBytes(driveInfo.freeBytes)}`)})
                </span>
              )}
            </span>
          </div>
          <button
            type="button"
            data-testid="cleaner-empty-recycle-bin-btn"
            onClick={() => void handleOpenRecycleModal()}
            className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border-subtle bg-subtle px-2 py-0.5 text-[11px] font-medium text-ink-secondary transition-colors hover:border-border-strong hover:text-ink"
          >
            <Trash className="h-3 w-3" />
            <span>
              {recycleBin.sizeBytes > 0
                ? tx(
                    `Recycle Bin ${formatBytes(recycleBin.sizeBytes)}`,
                    `Thùng rác ${formatBytes(recycleBin.sizeBytes)}`,
                  )
                : tx("Recycle Bin", "Thùng rác")}
            </span>
          </button>
        </div>
      ) : (
      <div className="grid grid-cols-1 divide-y divide-border-subtle overflow-hidden rounded-xl border border-border-subtle bg-panel md:grid-cols-2 md:divide-x md:divide-y-0">
        <div className="px-4 py-2.5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
              <Memory className="h-4 w-4 text-sky-text" weight="duotone" />
              <span>{tx("Memory (RAM)", "Bộ nhớ (RAM)")}</span>
            </span>
            <span
              className={`font-mono font-semibold tabular-nums ${
                ramHigh ? "text-sunset-text" : "text-ink"
              }`}
            >
              {glance ? `${ramPercent}%` : "—"}
            </span>
          </div>
          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-track">
            <div
              className={`h-full rounded-full transition-[width] duration-300 ${
                ramHigh ? "bg-sunset-accent" : "bg-sky-accent"
              }`}
              style={{ width: `${Math.min(100, Math.max(2, ramPercent))}%` }}
            />
          </div>
          <div className="mt-1 flex items-center justify-between text-[11px] tabular-nums text-ink-muted">
            <span>
              {glance
                ? `${formatBytes(glance.memoryUsedBytes)} / ${formatBytes(glance.memoryTotalBytes)}`
                : tx("Measuring memory...", "Đang đo bộ nhớ...")}
            </span>
            <span className={ramHigh ? "font-medium text-sunset-text" : ""}>
              {ramHigh
                ? tx("High usage", "Đang dùng nhiều")
                : tx("Comfortable", "Còn thoải mái")}
            </span>
          </div>
          <button
            type="button"
            onClick={() => handleSelectSubTab("processes")}
            className="mt-1 inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-sky-text transition-colors hover:text-ink"
          >
            <AppWindow className="h-3 w-3" />
            <span>{tx("See what's using RAM", "Xem ứng dụng dùng RAM")}</span>
          </button>
        </div>

        <div className="px-4 py-2.5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 font-semibold text-ink">
              <HardDrive className="h-4 w-4 text-sky-text" weight="duotone" />
              <span>
                {tx(
                  `System Drive (${driveInfo?.driveLabel ?? "C:"})`,
                  `Ổ đĩa hệ thống (${driveInfo?.driveLabel ?? "C:"})`,
                )}
              </span>
            </span>
            <span
              className={`font-mono font-semibold tabular-nums ${
                driveHigh ? "text-sunset-text" : "text-ink"
              }`}
            >
              {driveInfo ? `${drivePercent}%` : "—"}
            </span>
          </div>
          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-track">
            <div
              className={`h-full rounded-full transition-[width] duration-300 ${
                driveHigh ? "bg-sunset-accent" : "bg-sky-accent"
              }`}
              style={{ width: `${Math.min(100, Math.max(2, drivePercent))}%` }}
            />
          </div>
          <div className="mt-1 flex items-center justify-between gap-2 text-[11px] tabular-nums text-ink-muted">
            <span>
              {driveInfo
                ? `${formatBytes(driveInfo.usedBytes)} / ${formatBytes(driveInfo.totalBytes)}`
                : tx("Measuring disk...", "Đang đo ổ đĩa...")}
            </span>
            <div className="flex items-center gap-2">
              <span className={driveHigh ? "font-medium text-sunset-text" : ""}>
                {driveInfo
                  ? tx(
                      `${formatBytes(driveInfo.freeBytes)} free`,
                      `Còn trống ${formatBytes(driveInfo.freeBytes)}`,
                    )
                  : ""}
              </span>
              <span aria-hidden="true" className="text-border-strong">
                ·
              </span>
              <button
                type="button"
                onClick={() => handleSelectSubTab("large")}
                className="inline-flex cursor-pointer items-center gap-1 font-medium text-sky-text transition-colors hover:text-ink"
              >
                <ChartPieSlice className="h-3 w-3" />
                <span>{tx("Analyze", "Phân tích")}</span>
              </button>
              <button
                type="button"
                data-testid="cleaner-empty-recycle-bin-btn"
                onClick={() => void handleOpenRecycleModal()}
                aria-label={tx(
                  `Empty Recycle Bin (${recycleBin.itemCount} items, ${formatBytes(recycleBin.sizeBytes)})`,
                  `Dọn Thùng rác (${recycleBin.itemCount} mục, ${formatBytes(recycleBin.sizeBytes)})`,
                )}
                className={`inline-flex cursor-pointer items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-medium transition-colors ${
                  recycleBin.sizeBytes > 0
                    ? "border-sunset-accent/45 bg-sunset-soft text-sunset-text hover:border-sunset-accent"
                    : "border-border-subtle bg-subtle text-ink-secondary hover:border-border-strong hover:text-ink"
                }`}
              >
                <Trash className="h-3 w-3" />
                <span>
                  {recycleBin.sizeBytes > 0
                    ? tx(
                        `Recycle Bin ${formatBytes(recycleBin.sizeBytes)}`,
                        `Thùng rác ${formatBytes(recycleBin.sizeBytes)}`,
                      )
                    : tx("Recycle Bin", "Thùng rác")}
                </span>
              </button>
            </div>
          </div>
        </div>
      </div>
      )}

      {/* Compact dismissible Recycle Bin emptied banner */}
      {recycleResult && (
        <div
          data-testid="cleaner-recycle-bin-banner"
          className="flex items-center justify-between gap-3 rounded-lg border border-status-ready-dot/35 bg-status-ready-soft px-3.5 py-2 text-xs text-ink"
        >
          <span className="inline-flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
            <CheckCircle
              className="h-3.5 w-3.5 shrink-0 text-status-ready"
              weight="fill"
            />
            <span className="font-semibold text-status-ready">
              {tx(
                `Emptied Recycle Bin — reclaimed ${formatBytes(recycleResult.freedBytes)}`,
                `Đã dọn sạch Thùng rác — giải phóng ${formatBytes(recycleResult.freedBytes)}`,
              )}
            </span>
            <span className="text-[11px] text-ink-secondary">
              {tx(
                `${recycleResult.removedItems.toLocaleString()} item(s) permanently deleted.`,
                `Đã xóa vĩnh viễn ${recycleResult.removedItems.toLocaleString()} mục.`,
              )}
            </span>
          </span>
          <button
            type="button"
            onClick={() => setRecycleResult(null)}
            aria-label={tx("Dismiss", "Đóng")}
            className="cursor-pointer text-ink-muted hover:text-ink"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Compact dismissible Boost result */}
      {boostResult && (
        <div
          data-testid="cleaner-boost-banner"
          className="flex items-center justify-between gap-3 rounded-lg border border-status-ready-dot/35 bg-status-ready-soft px-3.5 py-2 text-xs text-ink"
        >
          <span className="inline-flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
            <CheckCircle
              className="h-3.5 w-3.5 shrink-0 text-status-ready"
              weight="fill"
            />
            <span className="font-semibold text-status-ready">
              {tx(
                `Freed ${formatBytes(boostResult.freedRamBytes)} RAM`,
                `Đã giải phóng ${formatBytes(boostResult.freedRamBytes)} RAM`,
              )}
              {boostResult.freedTempBytes > 0
                ? tx(
                    ` · ${formatBytes(boostResult.freedTempBytes)} temp`,
                    ` · ${formatBytes(boostResult.freedTempBytes)} tệp tạm`,
                  )
                : ""}
            </span>
            <span className="text-[11px] text-ink-secondary">
              {boostResult.note}
            </span>
          </span>
          <button
            type="button"
            aria-label="Dismiss boost summary"
            onClick={() => setBoostResult(null)}
            className="shrink-0 cursor-pointer rounded p-0.5 text-ink-muted transition-colors hover:bg-subtle hover:text-ink"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {errorMsg && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-xl border border-status-error-border bg-status-error-soft px-4 py-2.5 text-xs text-status-error"
        >
          <WarningCircle className="h-4 w-4 shrink-0" weight="fill" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Sub-tab bar — mirrors DownloadsView underline tab rhythm */}
      <div
        role="tablist"
        aria-label={tx("Cleaner sections", "Các mục dọn dẹp")}
        className="flex flex-wrap items-center gap-x-5 gap-y-1 border-b border-border-subtle"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeSubTab === "health"}
          onClick={() => handleSelectSubTab("health")}
          className={`-mb-px inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap border-b-2 py-2.5 text-xs font-medium transition-colors ${
            activeSubTab === "health"
              ? "border-sky-accent text-ink"
              : "border-transparent text-ink-muted hover:text-ink"
          }`}
        >
          <Heartbeat className="h-3.5 w-3.5 shrink-0" weight="duotone" />
          <span>{tx("Health Check", "Kiểm tra sức khỏe")}</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeSubTab === "deep"}
          onClick={() => handleSelectSubTab("deep")}
          className={`-mb-px inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap border-b-2 py-2.5 text-xs font-medium transition-colors ${
            activeSubTab === "deep"
              ? "border-sky-accent text-ink"
              : "border-transparent text-ink-muted hover:text-ink"
          }`}
        >
          <Sparkle className="h-3.5 w-3.5 shrink-0" />
          <span>{tx("Deep Cleanup", "Dọn dẹp sâu")}</span>
        </button>

        <button
          type="button"
          role="tab"
          data-testid="cleaner-tab-processes"
          aria-selected={activeSubTab === "processes"}
          onClick={() => handleSelectSubTab("processes")}
          className={`-mb-px inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap border-b-2 py-2.5 text-xs font-medium transition-colors ${
            activeSubTab === "processes"
              ? "border-sky-accent text-ink"
              : "border-transparent text-ink-muted hover:text-ink"
          }`}
        >
          <AppWindow className="h-3.5 w-3.5 shrink-0" weight="duotone" />
          <span>{tx("Processes", "Tiến trình")}</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeSubTab === "dev"}
          onClick={() => handleSelectSubTab("dev")}
          className={`-mb-px inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap border-b-2 py-2.5 text-xs font-medium transition-colors ${
            activeSubTab === "dev"
              ? "border-sky-accent text-ink"
              : "border-transparent text-ink-muted hover:text-ink"
          }`}
        >
          <Code className="h-3.5 w-3.5 shrink-0" />
          <span>{tx("Dev Projects", "Dự án lập trình")}</span>
        </button>

        <button
          type="button"
          role="tab"
          data-testid="cleaner-tab-disk"
          aria-selected={activeSubTab === "large"}
          onClick={() => handleSelectSubTab("large")}
          className={`-mb-px inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap border-b-2 py-2.5 text-xs font-medium transition-colors ${
            activeSubTab === "large"
              ? "border-sky-accent text-ink"
              : "border-transparent text-ink-muted hover:text-ink"
          }`}
        >
          <ChartPieSlice className="h-3.5 w-3.5 shrink-0" weight="duotone" />
          <span>{tx("Disk Analyzer", "Phân tích ổ đĩa")}</span>
        </button>
      </div>

      {/* Active sub-tab content */}
      {activeSubTab === "health" ? (
        <HealthCheckTab
          report={healthReport}
          scanning={healthScanning}
          optimizing={healthOptimizing}
          cleaningTraces={cleaningTraces}
          traceReport={traceReport}
          progress={healthProgress}
          optimizeReport={healthOptimizeReport}
          togglingStartupId={togglingStartupId}
          onStartScan={handleStartHealthCheck}
          onCancelScan={handleCancelHealthCheck}
          onOptimize={handleOptimizeHealth}
          onToggleStartupApp={handleToggleStartupApp}
          onOpenWindowsSecurity={handleOpenWindowsSecurity}
          onCleanUsageTraces={handleCleanUsageTraces}
          onCloseBrowsersAndCleanTraces={handleCloseBrowsersAndCleanTraces}
          onUninstallUnusedApp={onOpenUninstallerApp}
        />
      ) : activeSubTab === "deep" ? (
        <DeepCleanupTab
          scanResult={deepScan}
          scanning={deepScanning}
          cleaning={deepCleaning}
          closingTargetId={closingTargetId}
          progress={deepProgress}
          selectedIds={deepSelectedIds}
          report={deepReport}
          onRescan={() => void runDeepScan(Boolean(deepScan?.elevatedScan))}
          onRescanAdmin={() => void runDeepScan(true)}
          onToggleId={(id) => {
            setDeepSelectedIds((prev) => {
              const next = new Set(prev);
              if (next.has(id)) next.delete(id);
              else next.add(id);
              return next;
            });
          }}
          onSelectRecommended={() => {
            if (!deepScan) return;
            setDeepSelectedIds(
              new Set(
                deepScan.targets
                  .filter((t) => t.recommendedChecked)
                  .map((t) => t.id),
              ),
            );
          }}
          onClearSelection={() => setDeepSelectedIds(new Set())}
          onExecuteClean={() => void handleExecuteDeepClean()}
          onCloseAndClean={(id) => void handleCloseAndClean(id)}
          onDismissReport={() => setDeepReport(null)}
        />
      ) : activeSubTab === "processes" ? (
        <ProcessesTab
          apps={runningApps}
          loading={processesLoading || !processesLoadedOnce}
          endingId={endingProcessId}
          lastResult={endProcessResult}
          onRefresh={() => void refreshProcesses(false)}
          onEndApp={(app) => void handleEndRunningApp(app)}
          onRevealPath={(path) => void handleRevealPath(path)}
          onDismissResult={() => setEndProcessResult(null)}
        />
      ) : activeSubTab === "dev" ? (
        <DevProjectsTab
          roots={devRoots}
          minAgeDays={devMinAge}
          artifacts={devArtifacts}
          scanning={devScanning}
          progress={devProgress}
          trashing={devTrashing}
          selectedPaths={devSelectedPaths}
          report={devReport}
          onAddRoot={() => void handleAddDevRoot()}
          onRemoveRoot={handleRemoveDevRoot}
          onChangeMinAge={(days) => {
            setDevMinAge(days);
            if (devRoots.length > 0) {
              void runDevScan(devRoots, days);
            }
          }}
          onScan={() => void runDevScan()}
          onTogglePath={(path) => {
            setDevSelectedPaths((prev) => {
              const next = new Set(prev);
              if (next.has(path)) next.delete(path);
              else next.add(path);
              return next;
            });
          }}
          onSelectAll={() =>
            setDevSelectedPaths(new Set(devArtifacts.map((a) => a.path)))
          }
          onClearSelection={() => setDevSelectedPaths(new Set())}
          onRevealPath={(path) => void handleRevealPath(path)}
          onTrashSelected={() => void handleTrashDevProjects()}
        />
      ) : (
        <DiskAnalyzerTab
          volumes={diskVolumes}
          selectedTarget={diskTarget}
          summary={diskSummary}
          childrenPage={diskChildrenPage}
          inlineChildrenMap={diskInlineChildren}
          expandingNodeId={diskExpandingNodeId}
          treemapRects={diskTreemapRects}
          searchResults={diskSearchResults}
          searchQuery={diskSearchQuery}
          searchMinMb={diskSearchMinMb}
          searchOlderDays={diskSearchOlderDays}
          searchCategory={diskSearchCategory}
          searchExtension={diskSearchExtension}
          dupResult={diskDupResult}
          dupScanning={diskDupScanning}
          dupProgress={diskDupProgress}
          dupMinMb={diskDupMinMb}
          viewMode={diskViewMode}
          sortBy={diskSortBy}
          scanning={diskScanning}
          trashing={diskTrashing}
          exportingCsv={diskExportingCsv}
          csvExportNote={diskCsvNote}
          progress={diskProgress}
          trashResult={diskTrashResult}
          onSelectTarget={(path) => setDiskTarget(path)}
          onPickFolder={() => void handlePickDiskFolder()}
          onScan={(target) => void handleRunDiskScan(target)}
          onCancelScan={() => void handleCancelDiskScan()}
          onChangeViewMode={(mode) => {
            setDiskViewMode(mode);
            if (mode === "files" && diskSummary) {
              void runDiskFileSearch();
            } else if (
              mode === "duplicates" &&
              diskSummary &&
              !diskDupResult &&
              !diskDupScanning
            ) {
              void handleScanDiskDuplicates();
            }
          }}
          onChangeSortBy={(sort) => {
            setDiskSortBy(sort);
            if (diskSummary) {
              void loadDiskFolder(diskCurrentNodeId, sort);
            }
          }}
          onNavigateFolder={(nodeId) => void loadDiskFolder(nodeId)}
          onToggleExpandInline={(nodeId) => void handleToggleExpandInline(nodeId)}
          onSearchQueryChange={(q) => {
            setDiskSearchQuery(q);
            if (diskSummary) {
              void runDiskFileSearch({ query: q });
            }
          }}
          onSearchMinMbChange={(mb) => {
            setDiskSearchMinMb(mb);
            if (diskSummary) {
              void runDiskFileSearch({ minMb: mb });
            }
          }}
          onSearchOlderDaysChange={(days) => {
            setDiskSearchOlderDays(days);
            if (diskSummary) {
              void runDiskFileSearch({ olderDays: days });
            }
          }}
          onFilterByCategory={(cat) => {
            setDiskSearchCategory(cat);
            if (diskSummary) {
              void runDiskFileSearch({ category: cat });
            }
          }}
          onFilterByExtension={(ext) => {
            setDiskSearchExtension(ext);
            if (diskSummary) {
              void runDiskFileSearch({ extension: ext });
            }
          }}
          onChangeDupMinMb={(mb) => setDiskDupMinMb(mb)}
          onScanDuplicates={(mb) => void handleScanDiskDuplicates(mb)}
          onExportCsv={() => void handleExportDiskCsv()}
          onDismissCsvNote={() => setDiskCsvNote(null)}
          onRevealPath={(path) => void handleRevealPath(path)}
          onTrashPaths={(paths) => void handleTrashDiskPaths(paths)}
          onDismissTrashResult={() => setDiskTrashResult(null)}
          onClearCache={() => void handleClearDiskCache()}
        />
      )}

      <EmptyRecycleBinModal
        open={recycleModalOpen}
        info={recycleBin}
        emptying={emptyingRecycleBin}
        onCancel={() => {
          setPendingDeepRecycleIds(null);
          setRecycleModalOpen(false);
        }}
        onConfirm={() => void handleConfirmEmptyRecycleBin()}
      />
    </section>
  );
}
