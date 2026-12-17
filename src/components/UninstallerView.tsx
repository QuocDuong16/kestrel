import {
  WarningCircle,
  LinkBreak,
  Monitor,
  ArrowsClockwise,
  ShieldCheck,
  ShoppingBag,
} from "@phosphor-icons/react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
} from "react";

import { useI18n } from "../lib/i18n";
import {
  checkMsiHealth,
  checkRunningProcesses,
  clearPendingUninstallSession,
  closeRunningProcesses,
  createPreUninstallRestorePoint,
  executeLeftoverCleanup,
  listInstalledApps,
  listPendingUninstallSessions,
  listStoreApps,
  runNativeUninstaller,
  savePendingUninstallSession,
  scanAppLeftovers,
  type CleanupReport,
  type InstalledApp,
  type PendingUninstallSession,
  type ScanMode,
} from "../lib/tauri";
import { BrokenShortcutsPanel } from "./BrokenShortcutsPanel";
import { AppListPanel } from "./uninstaller/AppListPanel";
import { BatchUninstallPanel } from "./uninstaller/BatchUninstallPanel";
import {
  AppContextMenu,
  ResumePendingBanner,
} from "./uninstaller/UninstallerShared";
import { WizardConfirmStep } from "./uninstaller/WizardConfirmStep";
import {
  WizardDoneSummary,
  WizardFilesStep,
  WizardRegistryStep,
} from "./uninstaller/WizardLeftoverSteps";
import { WizardUninstallScanStep } from "./uninstaller/WizardUninstallScanStep";
import {
  SUBTLE_BTN_CLASS,
  computeClampedMenuPosition,
  formatDisplayAppName,
  isKnownStoreBloatware,
  mergeCleanupReports,
  minKbForSizeFilter,
  type AppMenuState,
  type SizeFilter,
  type SortOrder,
  type UninstallerSubTab,
  type WorkflowStage,
} from "./uninstaller/types";

interface UninstallerViewProps {
  initialUninstallTarget?: { appId: string; displayName: string } | null;
  onConsumedInitialTarget?: () => void;
}

export function UninstallerView({
  initialUninstallTarget = null,
  onConsumedInitialTarget,
}: UninstallerViewProps = {}) {
  const { tx } = useI18n();
  const [subTab, setSubTab] = useState<UninstallerSubTab>("desktop");
  const [apps, setApps] = useState<InstalledApp[]>([]);
  const [storeApps, setStoreApps] = useState<InstalledApp[]>([]);
  const [storeLoaded, setStoreLoaded] = useState(false);
  const [loadingStore, setLoadingStore] = useState(false);
  const [pendingSessions, setPendingSessions] = useState<
    PendingUninstallSession[]
  >([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [publisherFilter, setPublisherFilter] = useState<string>("all");
  const [sizeFilter, setSizeFilter] = useState<SizeFilter>("all");
  const [sortOrder, setSortOrder] = useState<SortOrder>("name");
  const [contextMenu, setContextMenu] = useState<AppMenuState | null>(null);

  const [stage, setStage] = useState<WorkflowStage>({ kind: "list" });
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [bloatwareOnly, setBloatwareOnly] = useState(false);
  const [batchMode, setBatchMode] = useState(false);
  const [batchSelectedIds, setBatchSelectedIds] = useState<Set<string>>(
    () => new Set(),
  );
  const batchStopRef = useRef(false);
  const initialTargetRef = useRef(initialUninstallTarget);
  const onConsumedInitialTargetRef = useRef(onConsumedInitialTarget);

  const loadStoreAppsList = useCallback(async () => {
    setLoadingStore(true);
    setError(null);
    try {
      const list = await listStoreApps();
      setStoreApps(list);
      setStoreLoaded(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingStore(false);
    }
  }, []);

  const loadAppsAndSessions = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [list, sessions] = await Promise.all([
        listInstalledApps(),
        listPendingUninstallSessions(),
      ]);
      setApps(list);
      setPendingSessions(sessions);
      if (storeLoaded) {
        const storeList = await listStoreApps();
        setStoreApps(storeList);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [storeLoaded]);

  const handleSelectSubTab = useCallback(
    (nextTab: UninstallerSubTab) => {
      setSubTab(nextTab);
      setSearchQuery("");
      setPublisherFilter("all");
      setSizeFilter("all");
      setBloatwareOnly(false);
      setBatchSelectedIds(new Set());
      setError(null);
      if (nextTab === "store" && !storeLoaded && !loadingStore) {
        void loadStoreAppsList();
      }
    },
    [loadStoreAppsList, loadingStore, storeLoaded],
  );

  useEffect(() => {
    let active = true;
    const pendingTarget = initialTargetRef.current;
    void Promise.all([listInstalledApps(), listPendingUninstallSessions()])
      .then(([list, sessions]) => {
        if (!active) return;
        setApps(list);
        setPendingSessions(sessions);
        setError(null);
        if (pendingTarget) {
          initialTargetRef.current = null;
          const targetId = pendingTarget.appId;
          const targetLower = pendingTarget.displayName.toLowerCase();
          const matched =
            list.find((item) => item.id === targetId) ??
            list.find(
              (item) => item.displayName.toLowerCase() === targetLower,
            );
          if (matched) {
            setStage({
              kind: "confirm-uninstall",
              app: matched,
              processes: [],
              msiHealth: null,
              checkingProcesses: true,
              createRestorePoint: true,
              closeProcessesFirst: true,
              busy: false,
              busyLabel: "",
            });
            void Promise.all([
              checkRunningProcesses(matched).catch(() => []),
              checkMsiHealth(matched).catch(() => null),
            ]).then(([running, msiHealth]) => {
              if (!active) return;
              setStage((prev) =>
                prev.kind === "confirm-uninstall" && prev.app.id === matched.id
                  ? {
                      ...prev,
                      processes: running,
                      msiHealth,
                      checkingProcesses: false,
                    }
                  : prev,
              );
            });
          } else {
            setSearchQuery(pendingTarget.displayName);
          }
          onConsumedInitialTargetRef.current?.();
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

  useEffect(() => {
    if (!contextMenu) return;
    const dismiss = () => setContextMenu(null);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setContextMenu(null);
    };
    window.addEventListener("click", dismiss);
    window.addEventListener("scroll", dismiss, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("click", dismiss);
      window.removeEventListener("scroll", dismiss, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [contextMenu]);

  const activeApps = subTab === "store" ? storeApps : apps;
  const activeLoading = subTab === "store" ? loadingStore : loading;

  const publishers = useMemo(() => {
    const unique = new Set<string>();
    for (const app of activeApps) {
      if (app.publisher && app.publisher.trim()) {
        unique.add(app.publisher.trim());
      }
    }
    return [...unique].sort((a, b) => a.localeCompare(b));
  }, [activeApps]);

  const bloatwareCount = useMemo(
    () =>
      subTab === "store"
        ? storeApps.filter((a) => isKnownStoreBloatware(a)).length
        : 0,
    [storeApps, subTab],
  );

  const filteredApps = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    const minKb = minKbForSizeFilter(sizeFilter);

    const matched = activeApps.filter((app) => {
      if (bloatwareOnly && subTab === "store" && !isKnownStoreBloatware(app)) {
        return false;
      }
      if (app.estimatedSizeKb < minKb) return false;
      if (
        publisherFilter !== "all" &&
        (app.publisher ?? "").trim() !== publisherFilter
      ) {
        return false;
      }
      if (!query) return true;
      return (
        app.displayName.toLowerCase().includes(query) ||
        formatDisplayAppName(app).toLowerCase().includes(query) ||
        (app.publisher ?? "").toLowerCase().includes(query)
      );
    });

    if (sortOrder === "size-desc") {
      return [...matched].sort((a, b) => b.estimatedSizeKb - a.estimatedSizeKb);
    }
    if (sortOrder === "date-desc") {
      return [...matched].sort((a, b) =>
        (b.installDate ?? "").localeCompare(a.installDate ?? ""),
      );
    }
    return [...matched].sort((a, b) =>
      a.displayName.localeCompare(b.displayName),
    );
  }, [
    activeApps,
    bloatwareOnly,
    publisherFilter,
    searchQuery,
    sizeFilter,
    sortOrder,
    subTab,
  ]);

  const handleToggleBatchSelect = useCallback((appId: string) => {
    setBatchSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(appId)) next.delete(appId);
      else next.add(appId);
      return next;
    });
  }, []);

  const handleSelectAllBloatware = useCallback(() => {
    const bloatIds = storeApps
      .filter((a) => isKnownStoreBloatware(a))
      .map((a) => a.id);
    if (bloatIds.length === 0) return;
    setBatchMode(true);
    setBatchSelectedIds(new Set(bloatIds));
  }, [storeApps]);

  const handleOpenBatchUninstall = useCallback(() => {
    const chosen = activeApps.filter((a) => batchSelectedIds.has(a.id));
    if (chosen.length === 0) return;
    batchStopRef.current = false;
    setError(null);
    setStage({
      kind: "batch-uninstall",
      apps: chosen,
      createRestorePoint: true,
      running: false,
      finished: false,
      stopRequested: false,
      currentIndex: 0,
      restorePointNote: null,
      results: chosen.map((a) => ({
        appId: a.id,
        displayName: a.displayName,
        status: "pending",
      })),
    });
  }, [activeApps, batchSelectedIds]);

  const handleStartBatchExecution = useCallback(async () => {
    if (stage.kind !== "batch-uninstall" || stage.running) return;
    const queue = stage.apps;
    const wantRestore = stage.createRestorePoint;
    batchStopRef.current = false;

    setStage((prev) =>
      prev.kind === "batch-uninstall"
        ? { ...prev, running: true, finished: false, stopRequested: false }
        : prev,
    );

    if (wantRestore) {
      try {
        const rp = await createPreUninstallRestorePoint(
          `Batch Uninstall (${queue.length} apps)`,
        );
        setStage((prev) =>
          prev.kind === "batch-uninstall"
            ? { ...prev, restorePointNote: rp.note }
            : prev,
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setStage((prev) =>
          prev.kind === "batch-uninstall"
            ? { ...prev, restorePointNote: msg }
            : prev,
        );
      }
    }

    for (let i = 0; i < queue.length; i += 1) {
      const app = queue[i];
      if (batchStopRef.current) {
        setStage((prev) => {
          if (prev.kind !== "batch-uninstall") return prev;
          const results = prev.results.map((r, idx) =>
            idx >= i && r.status === "pending"
              ? { ...r, status: "skipped" as const }
              : r,
          );
          return { ...prev, results };
        });
        break;
      }

      setStage((prev) => {
        if (prev.kind !== "batch-uninstall") return prev;
        const results = prev.results.map((r, idx) =>
          idx === i ? { ...r, status: "running" as const } : r,
        );
        return { ...prev, currentIndex: i, results };
      });

      try {
        const res = await runNativeUninstaller(app);
        setStage((prev) => {
          if (prev.kind !== "batch-uninstall") return prev;
          const results = prev.results.map((r, idx) =>
            idx === i
              ? {
                  ...r,
                  status: res.succeeded ? ("done" as const) : ("failed" as const),
                  message: res.message,
                }
              : r,
          );
          return { ...prev, results };
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setStage((prev) => {
          if (prev.kind !== "batch-uninstall") return prev;
          const results = prev.results.map((r, idx) =>
            idx === i
              ? { ...r, status: "failed" as const, message: msg }
              : r,
          );
          return { ...prev, results };
        });
      }
    }

    setStage((prev) =>
      prev.kind === "batch-uninstall"
        ? { ...prev, running: false, finished: true }
        : prev,
    );
    setBatchSelectedIds(new Set());
    void loadAppsAndSessions();
  }, [loadAppsAndSessions, stage]);

  const handleOpenAppMenu = useCallback(
    (event: MouseEvent, app: InstalledApp) => {
      event.preventDefault();
      event.stopPropagation();
      const pos = computeClampedMenuPosition(event.clientX, event.clientY);
      setContextMenu({ app, x: pos.x, y: pos.y });
    },
    [],
  );

  // Step 1: Open confirmation screen + check running processes & MSI health in parallel
  const handleStartWizard = useCallback(async (app: InstalledApp) => {
    setError(null);
    setStage({
      kind: "confirm-uninstall",
      app,
      processes: [],
      msiHealth: null,
      checkingProcesses: true,
      createRestorePoint: true,
      closeProcessesFirst: true,
      busy: false,
      busyLabel: "",
    });
    const [running, msiHealth] = await Promise.all([
      checkRunningProcesses(app).catch(() => []),
      checkMsiHealth(app).catch(() => null),
    ]);
    setStage((prev) =>
      prev.kind === "confirm-uninstall" && prev.app.id === app.id
        ? { ...prev, processes: running, msiHealth, checkingProcesses: false }
        : prev,
    );
  }, []);

  // Helper that executes a read-only dry-run leftover scan and routes to Step 3 / Step 4 / Done
  const runScanIntoReview = useCallback(
    async (
      sessionId: string,
      app: InstalledApp,
      restorePointCreated: boolean,
      restorePointNote: string,
      scanMode: ScanMode,
    ) => {
      const scan = await scanAppLeftovers(app, scanMode);
      const registryItems = scan.items.filter(
        (i) => i.kind === "registryKey" || i.kind === "registryValue",
      );
      const fileItems = scan.items.filter(
        (i) => i.kind === "directory" || i.kind === "file",
      );

      if (registryItems.length > 0) {
        setSelectedIds(
          new Set(
            registryItems
              .filter((i) => i.confidence === "high")
              .map((i) => i.id),
          ),
        );
        setStage({
          kind: "review-registry",
          sessionId,
          app,
          restorePointCreated,
          restorePointNote,
          scan,
          registryItems,
          fileItems,
          cleaning: false,
        });
      } else if (fileItems.length > 0) {
        setSelectedIds(
          new Set(
            fileItems.filter((i) => i.confidence === "high").map((i) => i.id),
          ),
        );
        setStage({
          kind: "review-files",
          sessionId,
          app,
          restorePointCreated,
          restorePointNote,
          scan,
          fileItems,
          registryReport: null,
          cleaning: false,
        });
      } else {
        const remaining = await clearPendingUninstallSession(sessionId).catch(
          () => pendingSessions.filter((s) => s.id !== sessionId),
        );
        setPendingSessions(remaining);
        setStage({
          kind: "done",
          app,
          report: {
            backupRegFiles: [],
            restorePointCreated,
            restorePointNote,
            trashedFiles: [],
            deletedRegistryKeys: [],
            blockedItems: [],
            failedItems: [],
          },
        });
        await loadAppsAndSessions();
      }
    },
    [loadAppsAndSessions, pendingSessions],
  );

  // Step 1 -> Step 2 (or direct Force Scan when Broken MSI is auto-detected)
  const handleConfirmBeginUninstall = useCallback(
    async (forceSkipNative = false) => {
      if (stage.kind !== "confirm-uninstall") return;
      const { app, processes, createRestorePoint, closeProcessesFirst } = stage;
      const sessionId = `uninst-${Date.now()}`;
      setError(null);

      try {
        const initialSession: PendingUninstallSession = {
          id: sessionId,
          app,
          scanMode: "moderate",
          restorePointCreated: false,
          restorePointNote: createRestorePoint
            ? tx("Creating System Restore Point...", "Đang tạo điểm khôi phục hệ thống...")
            : tx("System Restore Point skipped by user.", "Người dùng đã bỏ qua điểm khôi phục hệ thống."),
          startedAtMs: Date.now(),
        };
        const updatedSessions =
          await savePendingUninstallSession(initialSession);
        setPendingSessions(updatedSessions);

        if (closeProcessesFirst && processes.length > 0) {
          setStage((prev) =>
            prev.kind === "confirm-uninstall"
              ? {
                  ...prev,
                  busy: true,
                  busyLabel: tx(
                    `Closing ${processes.length} running process(es)...`,
                    `Đang đóng ${processes.length} tiến trình đang chạy...`,
                  ),
                }
              : prev,
          );
          await closeRunningProcesses(processes.map((p) => p.pid));
        }

        let rpCreated = false;
        let rpNote = tx(
          "System Restore Point disabled by user.",
          "Người dùng đã tắt điểm khôi phục hệ thống.",
        );
        if (createRestorePoint) {
          setStage((prev) =>
            prev.kind === "confirm-uninstall"
              ? {
                  ...prev,
                  busy: true,
                  busyLabel: tx(
                    "Creating Windows System Restore Point (approve UAC if prompted)...",
                    "Đang tạo Điểm khôi phục Windows (chấp nhận UAC nếu được hỏi)...",
                  ),
                }
              : prev,
          );
          try {
            const rp = await createPreUninstallRestorePoint(app.displayName);
            rpCreated = rp.created;
            rpNote = rp.note;
          } catch (err) {
            rpNote =
              err instanceof Error
                ? err.message
                : tx(
                    "Could not create System Restore Point.",
                    "Không thể tạo Điểm khôi phục hệ thống.",
                  );
          }
          const savedAfterRp = await savePendingUninstallSession({
            ...initialSession,
            restorePointCreated: rpCreated,
            restorePointNote: rpNote,
          });
          setPendingSessions(savedAfterRp);
        }

        if (forceSkipNative) {
          setStage((prev) =>
            prev.kind === "confirm-uninstall"
              ? {
                  ...prev,
                  busy: true,
                  busyLabel: tx(
                    `Force scanning ${app.displayName}'s files, Uninstall entry, and MSI registration...`,
                    `Đang cưỡng chế quét tệp, mục Uninstall và đăng ký MSI của ${app.displayName}...`,
                  ),
                }
              : prev,
          );
          await runScanIntoReview(
            sessionId,
            app,
            rpCreated,
            rpNote,
            "moderate",
          );
          return;
        }

        setStage((prev) =>
          prev.kind === "confirm-uninstall"
            ? {
                ...prev,
                busy: true,
                busyLabel: tx(
                  `Running ${app.displayName}'s built-in uninstaller...`,
                  `Đang chạy trình gỡ cài đặt gốc của ${app.displayName}...`,
                ),
              }
            : prev,
        );
        const nativeResult = await runNativeUninstaller(app);

        // Reactive Auto-Detect: if MsiExec failed due to missing .msi source (1612/1602/1603),
        // seamlessly auto-scan leftovers so the user can review & confirm Force Cleanup immediately.
        if (nativeResult.brokenMsiDetected) {
          setStage({
            kind: "uninstall-and-scan",
            sessionId,
            app,
            resumedAfterReboot: false,
            restorePointCreated: rpCreated,
            restorePointNote: rpNote,
            nativeResult,
            scanMode: "moderate",
            scanning: true,
          });
          await runScanIntoReview(
            sessionId,
            app,
            rpCreated,
            rpNote,
            "moderate",
          );
          return;
        }

        setStage({
          kind: "uninstall-and-scan",
          sessionId,
          app,
          resumedAfterReboot: false,
          restorePointCreated: rpCreated,
          restorePointNote: rpNote,
          nativeResult,
          scanMode: "moderate",
          scanning: false,
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        setStage({ kind: "list" });
      }
    },
    [runScanIntoReview, stage, tx],
  );

  const handleResumeSession = useCallback(
    (session: PendingUninstallSession) => {
      setError(null);
      setStage({
        kind: "uninstall-and-scan",
        sessionId: session.id,
        app: session.app,
        resumedAfterReboot: true,
        restorePointCreated: session.restorePointCreated,
        restorePointNote: session.restorePointNote,
        nativeResult: null,
        scanMode: session.scanMode ?? "moderate",
        scanning: false,
      });
    },
    [],
  );

  const handleDismissPendingSession = useCallback(async (sessionId: string) => {
    try {
      const remaining = await clearPendingUninstallSession(sessionId);
      setPendingSessions(remaining);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const handleForceScanOnly = useCallback((app: InstalledApp) => {
    setError(null);
    setStage({
      kind: "uninstall-and-scan",
      sessionId: `manual-scan-${Date.now()}`,
      app,
      resumedAfterReboot: false,
      restorePointCreated: false,
      restorePointNote: tx(
        "Manual leftover scan (vendor uninstaller skipped).",
        "Quét tệp thừa thủ công (bỏ qua trình gỡ gốc).",
      ),
      nativeResult: null,
      scanMode: "moderate",
      scanning: false,
    });
  }, [tx]);

  // Step 2 -> Step 3 (Registry) or Step 4 (Files)
  const handleRunScan = useCallback(async () => {
    if (stage.kind !== "uninstall-and-scan") return;
    const {
      sessionId,
      app,
      restorePointCreated,
      restorePointNote,
      scanMode,
    } = stage;
    setError(null);
    setStage({ ...stage, scanning: true });

    try {
      const scan = await scanAppLeftovers(app, scanMode);
      const registryItems = scan.items.filter(
        (i) => i.kind === "registryKey" || i.kind === "registryValue",
      );
      const fileItems = scan.items.filter(
        (i) => i.kind === "directory" || i.kind === "file",
      );

      if (registryItems.length > 0) {
        setSelectedIds(
          new Set(
            registryItems
              .filter((i) => i.confidence === "high")
              .map((i) => i.id),
          ),
        );
        setStage({
          kind: "review-registry",
          sessionId,
          app,
          restorePointCreated,
          restorePointNote,
          scan,
          registryItems,
          fileItems,
          cleaning: false,
        });
      } else if (fileItems.length > 0) {
        setSelectedIds(
          new Set(
            fileItems.filter((i) => i.confidence === "high").map((i) => i.id),
          ),
        );
        setStage({
          kind: "review-files",
          sessionId,
          app,
          restorePointCreated,
          restorePointNote,
          scan,
          fileItems,
          registryReport: null,
          cleaning: false,
        });
      } else {
        const remaining = await clearPendingUninstallSession(sessionId);
        setPendingSessions(remaining);
        setStage({
          kind: "done",
          app,
          report: mergeCleanupReports(
            restorePointCreated,
            restorePointNote ||
              tx(
                "No leftover files or registry entries found.",
                "Không tìm thấy tệp thừa hay khóa Registry nào sót lại.",
              ),
            null,
            null,
          ),
        });
        void loadAppsAndSessions();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setStage((prev) =>
        prev.kind === "uninstall-and-scan" ? { ...prev, scanning: false } : prev,
      );
    }
  }, [loadAppsAndSessions, stage, tx]);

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

  // Step 3 (Registry) -> Step 4 (Files) or Done
  const handleFinishRegistryStep = useCallback(
    async (skipDeletion: boolean) => {
      if (stage.kind !== "review-registry") return;
      const {
        sessionId,
        app,
        restorePointCreated,
        restorePointNote,
        scan,
        registryItems,
        fileItems,
      } = stage;

      setError(null);
      let regReport: CleanupReport | null = null;

      if (!skipDeletion) {
        const chosen = registryItems.filter((i) => selectedIds.has(i.id));
        if (chosen.length > 0) {
          setStage({ ...stage, cleaning: true });
          try {
            regReport = await executeLeftoverCleanup({
              appId: app.id,
              appName: app.displayName,
              selectedItems: chosen,
              createRestorePoint: false,
            });
          } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
            setStage({ ...stage, cleaning: false });
            return;
          }
        }
      }

      if (fileItems.length > 0) {
        setSelectedIds(
          new Set(
            fileItems.filter((i) => i.confidence === "high").map((i) => i.id),
          ),
        );
        setStage({
          kind: "review-files",
          sessionId,
          app,
          restorePointCreated,
          restorePointNote,
          scan,
          fileItems,
          registryReport: regReport,
          cleaning: false,
        });
      } else {
        const remaining = await clearPendingUninstallSession(sessionId);
        setPendingSessions(remaining);
        setStage({
          kind: "done",
          app,
          report: mergeCleanupReports(
            restorePointCreated,
            restorePointNote,
            regReport,
            null,
          ),
        });
        void loadAppsAndSessions();
      }
    },
    [loadAppsAndSessions, selectedIds, stage],
  );

  // Step 4 (Files) -> Done
  const handleFinishFilesStep = useCallback(
    async (skipDeletion: boolean) => {
      if (stage.kind !== "review-files") return;
      const {
        sessionId,
        app,
        restorePointCreated,
        restorePointNote,
        fileItems,
        registryReport,
      } = stage;

      setError(null);
      let fileReport: CleanupReport | null = null;

      if (!skipDeletion) {
        const chosen = fileItems.filter((i) => selectedIds.has(i.id));
        if (chosen.length > 0) {
          setStage({ ...stage, cleaning: true });
          try {
            fileReport = await executeLeftoverCleanup({
              appId: app.id,
              appName: app.displayName,
              selectedItems: chosen,
              createRestorePoint: false,
            });
          } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
            setStage({ ...stage, cleaning: false });
            return;
          }
        }
      }

      const remaining = await clearPendingUninstallSession(sessionId);
      setPendingSessions(remaining);
      setStage({
        kind: "done",
        app,
        report: mergeCleanupReports(
          restorePointCreated,
          restorePointNote,
          registryReport,
          fileReport,
        ),
      });
      void loadAppsAndSessions();
    },
    [loadAppsAndSessions, selectedIds, stage],
  );

  const handleCancelWizard = useCallback(async (sessionId?: string) => {
    if (sessionId) {
      const remaining = await clearPendingUninstallSession(sessionId);
      setPendingSessions(remaining);
    }
    setError(null);
    setStage({ kind: "list" });
  }, []);

  return (
    <section
      aria-labelledby="uninstaller-heading"
      className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-3"
    >
      {/* Top workbench strip */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle pb-3">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h2
            id="uninstaller-heading"
            className="text-base font-semibold tracking-tight text-ink"
          >
            {tx("Deep Uninstaller", "Gỡ cài đặt sâu")}
          </h2>
          <span className="inline-flex items-center gap-1.5 text-xs text-ink-muted">
            <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-status-ready" />
            <span>
              {tx(
                "System32 & core Windows paths blocked · Reboot-safe · .reg backup + Recycle Bin",
                "Chặn cứng System32 & thư mục lõi Windows · An toàn khi khởi động lại · Sao lưu .reg + Thùng rác",
              )}
            </span>
          </span>
        </div>
      </header>

      {/* 3-Tab Sub-Navigation + Refresh aligned on one compact row */}
      {stage.kind === "list" && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            role="tablist"
            aria-label="Uninstaller sections"
            className="inline-flex w-fit flex-wrap items-center gap-1 rounded-xl border border-border-subtle bg-panel p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={subTab === "desktop"}
              onClick={() => handleSelectSubTab("desktop")}
              className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-xs font-medium transition-colors ${
                subTab === "desktop"
                  ? "bg-cta text-cta-ink"
                  : "text-ink-secondary hover:bg-subtle-hover hover:text-ink"
              }`}
            >
              <Monitor className="h-3.5 w-3.5" />
              <span>{tx("Desktop Apps", "Ứng dụng máy tính")}</span>
              <span
                className={`rounded-full px-1.5 py-0.5 text-[11px] tabular-nums ${
                  subTab === "desktop"
                    ? "bg-cta-ink/15 text-cta-ink"
                    : "bg-recessed text-ink-muted"
                }`}
              >
                {apps.length}
              </span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={subTab === "store"}
              onClick={() => handleSelectSubTab("store")}
              className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-xs font-medium transition-colors ${
                subTab === "store"
                  ? "bg-cta text-cta-ink"
                  : "text-ink-secondary hover:bg-subtle-hover hover:text-ink"
              }`}
            >
              <ShoppingBag className="h-3.5 w-3.5" />
              <span>{tx("Store Apps", "Ứng dụng Store")}</span>
              {storeLoaded && (
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[11px] tabular-nums ${
                    subTab === "store"
                      ? "bg-cta-ink/15 text-cta-ink"
                      : "bg-recessed text-ink-muted"
                  }`}
                >
                  {storeApps.length}
                </span>
              )}
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={subTab === "shortcuts"}
              onClick={() => handleSelectSubTab("shortcuts")}
              className={`inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-xs font-medium transition-colors ${
                subTab === "shortcuts"
                  ? "bg-cta text-cta-ink"
                  : "text-ink-secondary hover:bg-subtle-hover hover:text-ink"
              }`}
            >
              <LinkBreak className="h-3.5 w-3.5" />
              <span>{tx("Broken Shortcuts", "Lối tắt hỏng")}</span>
            </button>
          </div>

          {subTab !== "shortcuts" && (
            <button
              type="button"
              onClick={() =>
                void (subTab === "store"
                  ? loadStoreAppsList()
                  : loadAppsAndSessions())
              }
              disabled={activeLoading}
              className={SUBTLE_BTN_CLASS}
            >
              <ArrowsClockwise
                className={`h-3.5 w-3.5 text-ink-secondary ${activeLoading ? "animate-spin" : ""}`}
              />
              <span>{tx("Refresh", "Làm mới")}</span>
            </button>
          )}
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-lg border border-status-error-border bg-status-error-soft px-3 py-2 text-xs text-status-error"
        >
          <WarningCircle className="h-3.5 w-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {stage.kind === "list" && (
        <ResumePendingBanner
          sessions={pendingSessions}
          onResume={handleResumeSession}
          onDismiss={(id) => {
            void handleDismissPendingSession(id);
          }}
        />
      )}

      {stage.kind === "list" && subTab === "shortcuts" && (
        <BrokenShortcutsPanel />
      )}

      {stage.kind === "list" && subTab !== "shortcuts" && (
        <AppListPanel
          subTab={subTab}
          loading={activeLoading}
          filteredApps={filteredApps}
          publishers={publishers}
          searchQuery={searchQuery}
          publisherFilter={publisherFilter}
          sizeFilter={sizeFilter}
          sortOrder={sortOrder}
          bloatwareOnly={bloatwareOnly}
          bloatwareCount={bloatwareCount}
          batchMode={batchMode}
          batchSelectedIds={batchSelectedIds}
          onSearchChange={setSearchQuery}
          onPublisherChange={setPublisherFilter}
          onSizeChange={setSizeFilter}
          onSortChange={setSortOrder}
          onToggleBloatwareOnly={() => setBloatwareOnly((prev) => !prev)}
          onToggleBatchMode={() => {
            setBatchMode((prev) => {
              if (prev) setBatchSelectedIds(new Set());
              return !prev;
            });
          }}
          onToggleBatchSelect={handleToggleBatchSelect}
          onSelectAllBloatware={handleSelectAllBloatware}
          onClearBatchSelect={() => setBatchSelectedIds(new Set())}
          onStartBatchUninstall={handleOpenBatchUninstall}
          onStartWizard={(app) => {
            void handleStartWizard(app);
          }}
          onOpenAppMenu={handleOpenAppMenu}
        />
      )}

      {stage.kind === "batch-uninstall" && (
        <BatchUninstallPanel
          apps={stage.apps}
          createRestorePoint={stage.createRestorePoint}
          running={stage.running}
          finished={stage.finished}
          stopRequested={stage.stopRequested}
          currentIndex={stage.currentIndex}
          restorePointNote={stage.restorePointNote}
          results={stage.results}
          onToggleRestorePoint={(checked) =>
            setStage({ ...stage, createRestorePoint: checked })
          }
          onStart={() => {
            void handleStartBatchExecution();
          }}
          onRequestStop={() => {
            batchStopRef.current = true;
            setStage({ ...stage, stopRequested: true });
          }}
          onBack={() => {
            setBatchMode(false);
            setBatchSelectedIds(new Set());
            setStage({ kind: "list" });
          }}
        />
      )}

      {stage.kind === "confirm-uninstall" && (
        <WizardConfirmStep
          stage={stage}
          onToggleCloseProcesses={(checked) =>
            setStage({ ...stage, closeProcessesFirst: checked })
          }
          onToggleRestorePoint={(checked) =>
            setStage({ ...stage, createRestorePoint: checked })
          }
          onCancel={() => {
            void handleCancelWizard();
          }}
          onContinue={() => {
            void handleConfirmBeginUninstall(false);
          }}
          onForceUninstall={() => {
            void handleConfirmBeginUninstall(true);
          }}
        />
      )}

      {stage.kind === "uninstall-and-scan" && (
        <WizardUninstallScanStep
          stage={stage}
          onSelectMode={(mode) => setStage({ ...stage, scanMode: mode })}
          onCancel={() => {
            void handleCancelWizard(stage.sessionId);
          }}
          onRunScan={() => {
            void handleRunScan();
          }}
        />
      )}

      {stage.kind === "review-registry" && (
        <WizardRegistryStep
          stage={stage}
          selectedIds={selectedIds}
          onSelectIds={setSelectedIds}
          onToggleId={toggleItemSelection}
          onCancel={() => {
            void handleCancelWizard(stage.sessionId);
          }}
          onFinish={(skip) => {
            void handleFinishRegistryStep(skip);
          }}
        />
      )}

      {stage.kind === "review-files" && (
        <WizardFilesStep
          stage={stage}
          selectedIds={selectedIds}
          onSelectIds={setSelectedIds}
          onToggleId={toggleItemSelection}
          onCancel={() => {
            void handleCancelWizard(stage.sessionId);
          }}
          onFinish={(skip) => {
            void handleFinishFilesStep(skip);
          }}
        />
      )}

      {stage.kind === "done" && (
        <WizardDoneSummary
          stage={stage}
          onDone={() => setStage({ kind: "list" })}
        />
      )}

      {contextMenu && (
        <AppContextMenu
          menu={contextMenu}
          onClose={() => setContextMenu(null)}
          onStartWizard={(app) => {
            void handleStartWizard(app);
          }}
          onForceScanOnly={handleForceScanOnly}
        />
      )}
    </section>
  );
}
