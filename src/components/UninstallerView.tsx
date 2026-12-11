import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  Database,
  File,
  Folder,
  FolderOpen,
  History,
  Link2Off,
  Loader2,
  MoreVertical,
  Monitor,
  RefreshCw,
  Search,
  Shield,
  ShieldCheck,
  ShoppingBag,
  Trash2,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type MouseEvent,
} from "react";

import { formatBytes } from "../lib/format";
import {
  checkRunningProcesses,
  clearPendingUninstallSession,
  closeRunningProcesses,
  createPreUninstallRestorePoint,
  executeLeftoverCleanup,
  listInstalledApps,
  listPendingUninstallSessions,
  listStoreApps,
  openAppInstallFolder,
  runNativeUninstaller,
  savePendingUninstallSession,
  scanAppLeftovers,
  type CleanupReport,
  type InstalledApp,
  type LeftoverItem,
  type LeftoverScanResult,
  type PendingUninstallSession,
  type RunningProcessInfo,
  type ScanMode,
  type UninstallRunResult,
} from "../lib/tauri";
import { BrokenShortcutsPanel } from "./BrokenShortcutsPanel";
import { RegistryTreeView } from "./RegistryTreeView";

type UninstallerSubTab = "desktop" | "store" | "shortcuts";
type SizeFilter = "all" | "50mb" | "200mb" | "500mb";
type SortOrder = "name" | "size-desc" | "date-desc";

interface AppMenuState {
  app: InstalledApp;
  x: number;
  y: number;
}

type WorkflowStage =
  | { kind: "list" }
  | {
      kind: "confirm-uninstall";
      app: InstalledApp;
      processes: RunningProcessInfo[];
      checkingProcesses: boolean;
      createRestorePoint: boolean;
      closeProcessesFirst: boolean;
      busy: boolean;
      busyLabel: string;
    }
  | {
      kind: "uninstall-and-scan";
      sessionId: string;
      app: InstalledApp;
      resumedAfterReboot: boolean;
      restorePointCreated: boolean;
      restorePointNote: string;
      nativeResult: UninstallRunResult | null;
      scanMode: ScanMode;
      scanning: boolean;
    }
  | {
      kind: "review-registry";
      sessionId: string;
      app: InstalledApp;
      restorePointCreated: boolean;
      restorePointNote: string;
      scan: LeftoverScanResult;
      registryItems: LeftoverItem[];
      fileItems: LeftoverItem[];
      cleaning: boolean;
    }
  | {
      kind: "review-files";
      sessionId: string;
      app: InstalledApp;
      restorePointCreated: boolean;
      restorePointNote: string;
      scan: LeftoverScanResult;
      fileItems: LeftoverItem[];
      registryReport: CleanupReport | null;
      cleaning: boolean;
    }
  | {
      kind: "done";
      app: InstalledApp;
      report: CleanupReport;
    };

const SCAN_MODE_OPTIONS: {
  id: ScanMode;
  title: string;
  description: string;
}[] = [
  {
    id: "safe",
    title: "Safe",
    description: "Exact install folder, AppData, ~/.config, and core Software keys.",
  },
  {
    id: "moderate",
    title: "Moderate",
    description:
      "Recommended. Adds URL protocols, MuiCache, Run entries, Program Files & shortcuts.",
  },
  {
    id: "advanced",
    title: "Advanced",
    description:
      "Deepest sweep across LocalLow, Temp, Compatibility Store & publisher remnants.",
  },
];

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

function formatInstallDate(raw: string | null): string {
  if (!raw) return "";
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 8) {
    return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;
  }
  return raw;
}

function formatShortDate(ms: number | null | undefined): string {
  if (!ms || !Number.isFinite(ms)) return "";
  try {
    return new Date(ms).toLocaleDateString(undefined, {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
  } catch {
    return "";
  }
}

function leftoverNeedsElevation(item: LeftoverItem): boolean {
  if (item.kind === "registryKey" || item.kind === "registryValue") {
    return item.path.toUpperCase().startsWith("HKLM\\");
  }
  const normalized = item.path.replace(/\//g, "\\").toLowerCase();
  return (
    normalized.includes("\\program files\\") ||
    normalized.includes("\\program files (x86)\\") ||
    normalized.includes("\\programdata\\")
  );
}

function mergeCleanupReports(
  restorePointCreated: boolean,
  restorePointNote: string,
  first: CleanupReport | null,
  second: CleanupReport | null,
): CleanupReport {
  return {
    backupRegFiles: [
      ...(first?.backupRegFiles ?? []),
      ...(second?.backupRegFiles ?? []),
    ],
    restorePointCreated:
      restorePointCreated ||
      Boolean(first?.restorePointCreated) ||
      Boolean(second?.restorePointCreated),
    restorePointNote:
      restorePointNote ||
      first?.restorePointNote ||
      second?.restorePointNote ||
      "Cleanup complete.",
    trashedFiles: [
      ...(first?.trashedFiles ?? []),
      ...(second?.trashedFiles ?? []),
    ],
    deletedRegistryKeys: [
      ...(first?.deletedRegistryKeys ?? []),
      ...(second?.deletedRegistryKeys ?? []),
    ],
    blockedItems: [
      ...(first?.blockedItems ?? []),
      ...(second?.blockedItems ?? []),
    ],
    failedItems: [
      ...(first?.failedItems ?? []),
      ...(second?.failedItems ?? []),
    ],
  };
}

function computeClampedMenuPosition(clientX: number, clientY: number) {
  const menuWidth = 228;
  const menuHeight = 200;
  return {
    x: Math.max(12, Math.min(clientX, Math.max(12, window.innerWidth - menuWidth - 12))),
    y: Math.max(12, Math.min(clientY, Math.max(12, window.innerHeight - menuHeight - 12))),
  };
}

function AppIconBadge({ app, size = "sm" }: { app: InstalledApp; size?: "sm" | "lg" }) {
  const box = size === "lg" ? "h-11 w-11 rounded-xl" : "h-8 w-8 rounded-lg";
  const initials = app.displayName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? "")
    .join("");

  if (app.iconDataUrl) {
    return (
      <span
        className={`flex shrink-0 items-center justify-center overflow-hidden border border-border-subtle bg-recessed p-1 ${box}`}
      >
        <img
          src={app.iconDataUrl}
          alt=""
          className="h-full w-full object-contain"
        />
      </span>
    );
  }

  return (
    <span
      aria-hidden="true"
      className={`flex shrink-0 items-center justify-center border border-border-subtle bg-sky-soft font-semibold text-sky-text ${box} ${
        size === "lg" ? "text-sm" : "text-[11px]"
      }`}
    >
      {initials || "AP"}
    </span>
  );
}

function WizardStepper({ step }: { step: 1 | 2 | 3 | 4 }) {
  const steps = [
    { num: 1, label: "Confirm" },
    { num: 2, label: "Uninstall & Scan" },
    { num: 3, label: "Registry" },
    { num: 4, label: "Files & Folders" },
  ] as const;

  return (
    <ol
      aria-label="Uninstall progress"
      className="flex flex-wrap items-center gap-2 border-b border-border-subtle bg-panel-alt px-4 py-2.5 text-[11.5px]"
    >
      {steps.map((s, idx) => {
        const done = s.num < step;
        const current = s.num === step;
        return (
          <li key={s.num} className="flex items-center gap-2">
            <span
              className={`inline-flex h-5 w-5 items-center justify-center rounded-full font-mono text-[11px] font-semibold ${
                done
                  ? "bg-status-ready-soft text-status-ready"
                  : current
                    ? "bg-cta text-cta-ink"
                    : "bg-recessed text-ink-muted"
              }`}
            >
              {done ? <Check className="h-3 w-3" /> : s.num}
            </span>
            <span
              className={
                current
                  ? "font-semibold text-ink"
                  : done
                    ? "text-ink-secondary"
                    : "text-ink-muted"
              }
            >
              {s.label}
            </span>
            {idx < steps.length - 1 && (
              <span aria-hidden="true" className="text-border-strong">
                /
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

const SELECT_CLASS =
  "h-9 w-full rounded-lg border border-border-subtle bg-recessed px-2.5 text-xs text-ink transition-colors focus:border-sky-accent focus:outline-none";

const SUBTLE_BTN_CLASS =
  "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border-subtle bg-panel px-2.5 text-xs font-medium text-ink transition-colors hover:border-border-strong hover:bg-subtle-hover disabled:opacity-50";

const MENU_ITEM_CLASS =
  "flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-ink transition-colors hover:bg-subtle-hover disabled:cursor-not-allowed disabled:opacity-45";

export function UninstallerView() {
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
      setError(null);
      if (nextTab === "store" && !storeLoaded && !loadingStore) {
        void loadStoreAppsList();
      }
    },
    [loadStoreAppsList, loadingStore, storeLoaded],
  );

  useEffect(() => {
    let active = true;
    void Promise.all([listInstalledApps(), listPendingUninstallSessions()])
      .then(([list, sessions]) => {
        if (active) {
          setApps(list);
          setPendingSessions(sessions);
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

  const filteredApps = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    const minKb = minKbForSizeFilter(sizeFilter);

    const matched = activeApps.filter((app) => {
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
  }, [activeApps, publisherFilter, searchQuery, sizeFilter, sortOrder]);

  const handleOpenAppMenu = useCallback(
    (event: MouseEvent, app: InstalledApp) => {
      event.preventDefault();
      event.stopPropagation();
      const pos = computeClampedMenuPosition(event.clientX, event.clientY);
      setContextMenu({ app, x: pos.x, y: pos.y });
    },
    [],
  );

  // Step 1: Open Revo-style confirmation screen + check running processes
  const handleStartWizard = useCallback(async (app: InstalledApp) => {
    setError(null);
    setStage({
      kind: "confirm-uninstall",
      app,
      processes: [],
      checkingProcesses: true,
      createRestorePoint: true,
      closeProcessesFirst: true,
      busy: false,
      busyLabel: "",
    });
    try {
      const running = await checkRunningProcesses(app);
      setStage((prev) =>
        prev.kind === "confirm-uninstall" && prev.app.id === app.id
          ? { ...prev, processes: running, checkingProcesses: false }
          : prev,
      );
    } catch {
      setStage((prev) =>
        prev.kind === "confirm-uninstall" && prev.app.id === app.id
          ? { ...prev, checkingProcesses: false }
          : prev,
      );
    }
  }, []);

  // Step 1 -> Step 2: Persist reboot-safe session -> Optional Restore Point -> Run vendor uninstaller
  const handleConfirmBeginUninstall = useCallback(async () => {
    if (stage.kind !== "confirm-uninstall") return;
    const { app, processes, createRestorePoint, closeProcessesFirst } = stage;
    const sessionId = `uninst-${Date.now()}`;
    setError(null);

    try {
      // 1. Persist session BEFORE anything destructive runs so a forced Windows reboot never loses leftover scan!
      const initialSession: PendingUninstallSession = {
        id: sessionId,
        app,
        scanMode: "moderate",
        restorePointCreated: false,
        restorePointNote: createRestorePoint
          ? "Creating System Restore Point..."
          : "System Restore Point skipped by user.",
        startedAtMs: Date.now(),
      };
      const updatedSessions = await savePendingUninstallSession(initialSession);
      setPendingSessions(updatedSessions);

      // 2. Close running processes if user opted in
      if (closeProcessesFirst && processes.length > 0) {
        setStage((prev) =>
          prev.kind === "confirm-uninstall"
            ? {
                ...prev,
                busy: true,
                busyLabel: `Closing ${processes.length} running process(es)...`,
              }
            : prev,
        );
        await closeRunningProcesses(processes.map((p) => p.pid));
      }

      // 3. Create System Restore Point BEFORE launching vendor uninstaller
      let rpCreated = false;
      let rpNote = "System Restore Point disabled by user.";
      if (createRestorePoint) {
        setStage((prev) =>
          prev.kind === "confirm-uninstall"
            ? {
                ...prev,
                busy: true,
                busyLabel:
                  "Creating Windows System Restore Point (approve UAC if prompted)...",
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
              : "Could not create System Restore Point.";
        }
        const savedAfterRp = await savePendingUninstallSession({
          ...initialSession,
          restorePointCreated: rpCreated,
          restorePointNote: rpNote,
        });
        setPendingSessions(savedAfterRp);
      }

      // 4. Launch vendor's built-in uninstaller
      setStage((prev) =>
        prev.kind === "confirm-uninstall"
          ? {
              ...prev,
              busy: true,
              busyLabel: `Running ${app.displayName}'s built-in uninstaller...`,
            }
          : prev,
      );
      const nativeResult = await runNativeUninstaller(app);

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
  }, [stage]);

  // Resume an interrupted session after reboot (or jump straight to scan from right-click menu)
  const handleResumeSession = useCallback((session: PendingUninstallSession) => {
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
  }, []);

  const handleDismissPendingSession = useCallback(async (sessionId: string) => {
    try {
      const remaining = await clearPendingUninstallSession(sessionId);
      setPendingSessions(remaining);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  // Advanced right-click fallback: Scan Leftovers Only (without running vendor uninstaller)
  const handleForceScanOnly = useCallback((app: InstalledApp) => {
    setError(null);
    setStage({
      kind: "uninstall-and-scan",
      sessionId: `manual-scan-${Date.now()}`,
      app,
      resumedAfterReboot: false,
      restorePointCreated: false,
      restorePointNote: "Manual leftover scan (vendor uninstaller skipped).",
      nativeResult: null,
      scanMode: "moderate",
      scanning: false,
    });
  }, []);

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
            restorePointNote || "No leftover files or registry entries found.",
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
  }, [loadAppsAndSessions, stage]);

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
              createRestorePoint: false, // Already created in Step 1!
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

  const handleCancelWizard = useCallback(
    async (sessionId?: string) => {
      if (sessionId) {
        const remaining = await clearPendingUninstallSession(sessionId);
        setPendingSessions(remaining);
      }
      setError(null);
      setStage({ kind: "list" });
    },
    [],
  );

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
              System32 &amp; core Windows paths blocked · Reboot-safe · .reg
              backup + Recycle Bin
            </span>
          </span>
        </div>

        {stage.kind === "list" && subTab !== "shortcuts" && (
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
            <RefreshCw
              className={`h-3.5 w-3.5 text-ink-secondary ${activeLoading ? "animate-spin" : ""}`}
            />
            <span>Refresh</span>
          </button>
        )}
      </header>

      {/* 3-Tab Sub-Navigation: Desktop Apps · Store Apps · Broken Shortcuts */}
      {stage.kind === "list" && (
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
            <span>Desktop Apps</span>
            <span
              className={`rounded-full px-1.5 py-0.5 text-[10.5px] tabular-nums ${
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
            <span>Store Apps</span>
            {storeLoaded && (
              <span
                className={`rounded-full px-1.5 py-0.5 text-[10.5px] tabular-nums ${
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
            <Link2Off className="h-3.5 w-3.5" />
            <span>Broken Shortcuts</span>
          </button>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-lg border border-status-error-border bg-status-error-soft px-3 py-2 text-xs text-status-error"
        >
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Reboot-resilient Resume Banner (when a vendor uninstaller rebooted Windows mid-wizard) */}
      {stage.kind === "list" && pendingSessions.length > 0 && (
        <div
          data-testid="resume-uninstall-banner"
          className="flex flex-col gap-2.5 rounded-xl border border-sky-accent bg-panel p-3.5"
        >
          {pendingSessions.map((session) => (
            <div
              key={session.id}
              className="flex flex-wrap items-center justify-between gap-3"
            >
              <div className="flex min-w-0 items-center gap-3">
                <AppIconBadge app={session.app} />
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-[13px] font-semibold text-ink">
                    <History className="h-3.5 w-3.5 shrink-0 text-sky-text" />
                    <span className="truncate">
                      Resume Leftover Scan — {session.app.displayName}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-ink-secondary">
                    Previous uninstall was interrupted (such as a system
                    reboot). Resume scanning remaining files and Registry keys.
                  </p>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => handleResumeSession(session)}
                  className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-cta px-3.5 text-xs font-semibold text-cta-ink transition-colors hover:bg-cta-hover"
                >
                  <span>Resume Scan</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleDismissPendingSession(session.id)}
                  aria-label={`Dismiss pending scan for ${session.app.displayName}`}
                  title="Dismiss"
                  className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-border-subtle bg-subtle text-ink-secondary transition-colors hover:bg-subtle-hover hover:text-ink"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Broken Shortcuts Cleaner Sub-tab */}
      {stage.kind === "list" && subTab === "shortcuts" && (
        <BrokenShortcutsPanel />
      )}

      {/* Main Installed Applications List (Desktop or Microsoft Store) */}
      {stage.kind === "list" && subTab !== "shortcuts" && (
        <div className="flex flex-1 flex-col overflow-hidden rounded-xl border border-border-subtle bg-panel">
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
                <option value="date-desc">Newest installed</option>
              </select>
            </div>
          </div>

          <div className="flex items-center justify-between border-b border-border-subtle bg-panel-alt px-4 py-2 text-[11px] text-ink-muted">
            <span className="tabular-nums">
              {filteredApps.length}{" "}
              {subTab === "store" ? "Microsoft Store" : "installed"}{" "}
              {filteredApps.length === 1 ? "application" : "applications"}
            </span>
            <span>
              {subTab === "store"
                ? "Core Windows & runtime packages safely hidden · Remove-AppxPackage + leftover sweep"
                : "4-step uninstall wizard · Right-click row for advanced actions"}
            </span>
          </div>

          {activeLoading ? (
            <div className="flex flex-1 flex-col items-center justify-center py-16 text-xs text-ink-muted">
              <Loader2 className="mb-2 h-4 w-4 animate-spin text-sky-text" />
              <span>
                {subTab === "store"
                  ? "Reading Microsoft Store (Appx) packages & logos..."
                  : "Reading installed applications & icons..."}
              </span>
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
              {filteredApps.map((app) => {
                const dateLabel = formatInstallDate(app.installDate);
                return (
                  <li
                    key={app.id}
                    onContextMenu={(event) => handleOpenAppMenu(event, app)}
                    className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 transition-colors hover:bg-row-hover"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <AppIconBadge app={app} />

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
                          {app.architecture && (
                            <span className="shrink-0 rounded border border-border-subtle bg-recessed px-1.5 py-0.5 font-mono text-[11px] text-ink-muted">
                              {app.architecture}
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
                          {dateLabel && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="tabular-nums">{dateLabel}</span>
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
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleStartWizard(app)}
                        aria-label={`Uninstall ${app.displayName}`}
                        className="h-7 cursor-pointer rounded-lg bg-cta px-3.5 text-[11.5px] font-semibold text-cta-ink transition-colors hover:bg-cta-hover"
                      >
                        Uninstall
                      </button>
                      <button
                        type="button"
                        onClick={(event) => handleOpenAppMenu(event, app)}
                        aria-label={`More actions for ${app.displayName}`}
                        title="More actions (or right-click)"
                        className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-subtle-hover hover:text-ink"
                      >
                        <MoreVertical className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}

      {/* Wizard Step 1: Confirm & Pre-Uninstall */}
      {stage.kind === "confirm-uninstall" && (
        <div className="flex flex-1 flex-col overflow-hidden rounded-xl border border-border-subtle bg-panel">
          <WizardStepper step={1} />

          <div className="flex-1 space-y-4 p-5">
            <div className="flex items-start gap-3.5">
              <AppIconBadge app={stage.app} size="lg" />
              <div className="min-w-0 flex-1">
                <h3 className="text-sm font-semibold text-ink">
                  Uninstall {stage.app.displayName}?
                </h3>
                <p className="mt-0.5 text-xs text-ink-secondary">
                  {[
                    stage.app.publisher,
                    stage.app.displayVersion
                      ? `v${stage.app.displayVersion}`
                      : null,
                    stage.app.architecture || null,
                    stage.app.estimatedSizeKb > 0
                      ? formatBytes(stage.app.estimatedSizeKb * 1024)
                      : null,
                    formatInstallDate(stage.app.installDate) || null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>

                {(stage.app.installLocation || stage.app.uninstallString) && (
                  <dl className="mt-3 space-y-1.5 rounded-lg border border-border-subtle bg-recessed p-3 text-[11.5px]">
                    {stage.app.installLocation && (
                      <div className="flex gap-2">
                        <dt className="w-24 shrink-0 text-ink-muted">
                          Install path
                        </dt>
                        <dd className="min-w-0 break-all font-mono text-ink">
                          {stage.app.installLocation}
                        </dd>
                      </div>
                    )}
                    {stage.app.uninstallString && (
                      <div className="flex gap-2">
                        <dt className="w-24 shrink-0 text-ink-muted">
                          Uninstaller
                        </dt>
                        <dd className="min-w-0 break-all font-mono text-ink-secondary">
                          {stage.app.uninstallString}
                        </dd>
                      </div>
                    )}
                  </dl>
                )}
              </div>
            </div>

            {/* Inline running-process warning */}
            {stage.checkingProcesses ? (
              <div className="flex items-center gap-2 rounded-lg border border-border-subtle bg-recessed px-3 py-2 text-xs text-ink-muted">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-text" />
                <span>Checking for running application processes...</span>
              </div>
            ) : (
              stage.processes.length > 0 && (
                <div className="rounded-lg border border-sunset-accent/50 bg-sunset-soft p-3.5 text-xs">
                  <div className="flex items-start gap-2.5">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-sunset-text" />
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-ink">
                        {stage.app.displayName} is currently running (
                        {stage.processes.length}{" "}
                        {stage.processes.length === 1 ? "process" : "processes"})
                      </div>
                      <ul className="mt-1.5 space-y-0.5 font-mono text-[11px] text-ink-secondary">
                        {stage.processes.map((proc) => (
                          <li key={proc.pid}>
                            {proc.name} (PID {proc.pid})
                          </li>
                        ))}
                      </ul>
                      <label className="mt-2.5 flex cursor-pointer items-center gap-2 text-xs text-ink">
                        <input
                          type="checkbox"
                          checked={stage.closeProcessesFirst}
                          onChange={(event) =>
                            setStage({
                              ...stage,
                              closeProcessesFirst: event.target.checked,
                            })
                          }
                          className="h-3.5 w-3.5 accent-cta"
                        />
                        <span>
                          Close running processes automatically before
                          uninstalling
                        </span>
                      </label>
                    </div>
                  </div>
                </div>
              )
            )}

            {/* Pre-uninstall safety options */}
            <div className="space-y-2 rounded-lg border border-border-subtle bg-panel-alt p-3.5">
              <label className="flex cursor-pointer items-start gap-2.5 text-xs text-ink">
                <input
                  type="checkbox"
                  disabled={stage.busy}
                  checked={stage.createRestorePoint}
                  onChange={(event) =>
                    setStage({
                      ...stage,
                      createRestorePoint: event.target.checked,
                    })
                  }
                  className="mt-0.5 h-3.5 w-3.5 accent-cta"
                />
                <span>
                  <span className="block font-medium text-ink">
                    Create a Windows System Restore Point before uninstalling
                  </span>
                  <span className="mt-0.5 block text-[11px] text-ink-muted">
                    Prompts Windows Administrator (UAC) automatically. Kestrel
                    also saves this session to disk so you can resume leftover
                    scanning even if the uninstaller triggers a reboot.
                  </span>
                </span>
              </label>
            </div>

            {stage.busy && (
              <div className="flex items-center gap-2.5 rounded-lg border border-sky-accent/50 bg-sky-soft px-3.5 py-2.5 text-xs text-ink">
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-sky-text" />
                <span>{stage.busyLabel}</span>
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-border-subtle bg-panel-alt px-4 py-3">
            <button
              type="button"
              disabled={stage.busy}
              onClick={() => void handleCancelWizard()}
              className={SUBTLE_BTN_CLASS}
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={stage.busy || stage.checkingProcesses}
              onClick={() => void handleConfirmBeginUninstall()}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-cta px-4 text-xs font-semibold text-cta-ink transition-colors hover:bg-cta-hover disabled:opacity-55"
            >
              {stage.busy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : stage.createRestorePoint ? (
                <Shield className="h-3.5 w-3.5" aria-hidden="true" />
              ) : null}
              <span>{stage.busy ? "Working..." : "Continue"}</span>
            </button>
          </div>
        </div>
      )}

      {/* Wizard Step 2: Built-in Uninstaller Status & Scan Mode Selection */}
      {stage.kind === "uninstall-and-scan" && (
        <div className="flex flex-1 flex-col overflow-hidden rounded-xl border border-border-subtle bg-panel">
          <WizardStepper step={2} />

          <div className="flex-1 space-y-5 p-5">
            <div className="flex items-center gap-3">
              <AppIconBadge app={stage.app} />
              <div>
                <h3 className="text-sm font-semibold text-ink">
                  {stage.resumedAfterReboot
                    ? `Resumed Uninstall — ${stage.app.displayName}`
                    : `Ready to Scan Leftovers — ${stage.app.displayName}`}
                </h3>
                <p className="mt-0.5 text-xs text-ink-secondary">
                  Make sure the program&apos;s built-in uninstaller window has
                  finished closing, then choose a scanning mode and click Scan.
                </p>
              </div>
            </div>

            {/* Live checklist mirroring Revo Step 2 */}
            <ul className="space-y-2 rounded-lg border border-border-subtle bg-recessed p-3.5 text-xs">
              <li className="flex items-center gap-2 text-ink">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-status-ready" />
                <span>
                  Reboot-safe session recorded — leftover scan stays recoverable
                  after restart.
                </span>
              </li>
              <li className="flex items-center gap-2 text-ink">
                <CheckCircle2
                  className={`h-4 w-4 shrink-0 ${
                    stage.restorePointCreated
                      ? "text-status-ready"
                      : "text-ink-muted"
                  }`}
                />
                <span>{stage.restorePointNote}</span>
              </li>
              <li className="flex items-center gap-2 text-ink">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-status-ready" />
                <span>
                  {stage.nativeResult
                    ? stage.nativeResult.message
                    : stage.resumedAfterReboot
                      ? "Resumed after reboot/restart using saved application install metadata."
                      : "Skipped built-in uninstaller (manual leftover scan)."}
                </span>
              </li>
            </ul>

            {/* 3 Scanning Modes: Safe / Moderate / Advanced */}
            <div>
              <div className="mb-2 text-xs font-semibold text-ink">
                Scanning mode
              </div>
              <div
                role="radiogroup"
                aria-label="Scanning mode"
                className="grid grid-cols-1 gap-2.5 md:grid-cols-3"
              >
                {SCAN_MODE_OPTIONS.map((opt) => {
                  const selected = stage.scanMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      disabled={stage.scanning}
                      onClick={() => setStage({ ...stage, scanMode: opt.id })}
                      className={`flex cursor-pointer flex-col items-start rounded-lg border p-3 text-left transition-colors ${
                        selected
                          ? "border-sky-accent bg-sky-soft text-ink"
                          : "border-border-subtle bg-recessed text-ink-secondary hover:border-border-strong hover:text-ink"
                      }`}
                    >
                      <span className="text-xs font-semibold text-ink">
                        {opt.title}
                      </span>
                      <span className="mt-1 text-[11px] leading-relaxed text-ink-muted">
                        {opt.description}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 border-t border-border-subtle bg-panel-alt px-4 py-3">
            <button
              type="button"
              disabled={stage.scanning}
              onClick={() => void handleCancelWizard(stage.sessionId)}
              className={SUBTLE_BTN_CLASS}
            >
              <ArrowLeft className="h-3.5 w-3.5 text-ink-secondary" />
              <span>Cancel</span>
            </button>

            <button
              type="button"
              disabled={stage.scanning}
              onClick={() => void handleRunScan()}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-cta px-4 text-xs font-semibold text-cta-ink transition-colors hover:bg-cta-hover disabled:opacity-55"
            >
              {stage.scanning ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Search className="h-3.5 w-3.5" />
              )}
              <span>{stage.scanning ? "Scanning..." : "Scan"}</span>
            </button>
          </div>
        </div>
      )}

      {/* Wizard Step 3: Leftover Registry Tree View */}
      {stage.kind === "review-registry" && (
        <div className="flex flex-1 flex-col overflow-hidden rounded-xl border border-border-subtle bg-panel">
          <WizardStepper step={3} />

          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle px-4 py-3">
            <div>
              <h3 className="text-sm font-semibold text-ink">
                Found Leftover Registry Items — {stage.app.displayName}
              </h3>
              <p className="mt-0.5 text-xs text-ink-secondary">
                System parent keys are protected. Only bold leftover keys and
                app-specific values can be selected and backed up to{" "}
                <code>.reg</code> before deletion.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-panel-alt px-4 py-2 text-xs">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  setSelectedIds(
                    new Set(
                      stage.registryItems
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
                  setSelectedIds(new Set(stage.registryItems.map((i) => i.id)))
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
                Keys:{" "}
                {
                  stage.registryItems.filter((i) => i.kind === "registryKey")
                    .length
                }
              </span>
              <span>
                Values:{" "}
                {
                  stage.registryItems.filter((i) => i.kind === "registryValue")
                    .length
                }
              </span>
              {stage.scan.skippedBlockedCount > 0 && (
                <span className="font-medium text-status-ready">
                  {stage.scan.skippedBlockedCount} protected shielded
                </span>
              )}
            </div>
          </div>

          <RegistryTreeView
            items={stage.registryItems}
            selectedIds={selectedIds}
            onToggleId={toggleItemSelection}
          />

          <div className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle bg-panel-alt px-4 py-3">
            <button
              type="button"
              disabled={stage.cleaning}
              onClick={() => void handleCancelWizard(stage.sessionId)}
              className={SUBTLE_BTN_CLASS}
            >
              Cancel
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={stage.cleaning}
                onClick={() => void handleFinishRegistryStep(true)}
                className={SUBTLE_BTN_CLASS}
              >
                <span>
                  {stage.fileItems.length > 0 ? "Skip to Files" : "Skip"}
                </span>
              </button>

              {(() => {
                const needsUac = stage.registryItems.some(
                  (i) => selectedIds.has(i.id) && leftoverNeedsElevation(i),
                );
                return (
                  <button
                    type="button"
                    disabled={stage.cleaning || selectedIds.size === 0}
                    onClick={() => void handleFinishRegistryStep(false)}
                    className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-cta px-3.5 text-xs font-semibold text-cta-ink transition-colors hover:bg-cta-hover disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    {stage.cleaning ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : needsUac ? (
                      <Shield className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <Database className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>
                      {stage.cleaning
                        ? "Cleaning Registry..."
                        : `Delete Selected (${selectedIds.size}) & Next`}
                    </span>
                  </button>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* Wizard Step 4: Leftover Files & Folders */}
      {stage.kind === "review-files" && (
        <div className="flex flex-1 flex-col overflow-hidden rounded-xl border border-border-subtle bg-panel">
          <WizardStepper step={4} />

          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle px-4 py-3">
            <div>
              <h3 className="text-sm font-semibold text-ink">
                Found Leftover Files &amp; Folders — {stage.app.displayName}
              </h3>
              <p className="mt-0.5 text-xs text-ink-secondary">
                Selected items are soft-deleted safely into the Windows Recycle
                Bin.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-panel-alt px-4 py-2 text-xs">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  setSelectedIds(
                    new Set(
                      stage.fileItems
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
                  setSelectedIds(new Set(stage.fileItems.map((i) => i.id)))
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
                Folders:{" "}
                {stage.fileItems.filter((i) => i.kind === "directory").length}
              </span>
              <span>
                Files: {stage.fileItems.filter((i) => i.kind === "file").length}
              </span>
              <span className="font-medium text-ink-secondary">
                Total:{" "}
                {formatBytes(
                  stage.fileItems.reduce((acc, i) => acc + i.sizeBytes, 0),
                )}
              </span>
            </div>
          </div>

          <ul
            className="max-h-[380px] divide-y divide-border-subtle overflow-y-auto bg-row"
            aria-label="Detected leftover files and folders"
          >
            {stage.fileItems.map((item) => {
              const checked = selectedIds.has(item.id);
              const isHigh = item.confidence === "high";
              const modifiedLabel = formatShortDate(item.modifiedAtMs);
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
                        {item.kind === "directory" ? (
                          <Folder className="h-3.5 w-3.5 shrink-0 text-sky-text" />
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
                        <span className="flex items-center gap-2.5 tabular-nums">
                          {modifiedLabel && <span>{modifiedLabel}</span>}
                          {item.sizeBytes > 0 && (
                            <span className="font-medium text-ink-secondary">
                              {formatBytes(item.sizeBytes)}
                            </span>
                          )}
                        </span>
                      </div>
                    </div>
                  </label>
                </li>
              );
            })}
          </ul>

          <div className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle bg-panel-alt px-4 py-3">
            <button
              type="button"
              disabled={stage.cleaning}
              onClick={() => void handleCancelWizard(stage.sessionId)}
              className={SUBTLE_BTN_CLASS}
            >
              Cancel
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={stage.cleaning}
                onClick={() => void handleFinishFilesStep(true)}
                className={SUBTLE_BTN_CLASS}
              >
                Skip &amp; Finish
              </button>

              {(() => {
                const needsUac = stage.fileItems.some(
                  (i) => selectedIds.has(i.id) && leftoverNeedsElevation(i),
                );
                return (
                  <button
                    type="button"
                    disabled={stage.cleaning || selectedIds.size === 0}
                    title={
                      needsUac
                        ? "Automatically requests Windows Administrator (UAC) permission for Program Files or ProgramData"
                        : "Move selected leftovers to Recycle Bin"
                    }
                    onClick={() => void handleFinishFilesStep(false)}
                    className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-cta px-3.5 text-xs font-semibold text-cta-ink transition-colors hover:bg-cta-hover disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    {stage.cleaning ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : needsUac ? (
                      <Shield className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>
                      {stage.cleaning
                        ? "Moving to Recycle Bin..."
                        : `Move to Recycle Bin (${selectedIds.size})`}
                    </span>
                  </button>
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* Done Summary */}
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
              <dt className="text-ink-muted">Registry Entries Removed</dt>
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
                /uac|administrator|access denied|locked/i.test(fail.error),
              ) && (
                <p className="mt-2 border-t border-status-error-border pt-2 text-[11.5px] text-sunset-text">
                  If a file or shell extension DLL is still held open by Windows
                  Explorer, restart Windows once and run{" "}
                  <strong>Force Scan Leftovers</strong> from the app menu to
                  finish removing it.
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {/* Right-click / overflow context menu for app list rows */}
      {contextMenu && (
        <div
          role="menu"
          aria-label={`Actions for ${contextMenu.app.displayName}`}
          onClick={(event) => event.stopPropagation()}
          style={{ left: contextMenu.x, top: contextMenu.y }}
          className="fixed z-50 w-56 overflow-hidden rounded-xl border border-border-strong bg-panel p-1.5 text-ink"
        >
          <div className="truncate border-b border-border-subtle px-2.5 py-1.5 text-[11px] font-medium text-ink-muted">
            {contextMenu.app.displayName}
          </div>

          <div className="py-1">
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const target = contextMenu.app;
                setContextMenu(null);
                void handleStartWizard(target);
              }}
              className={MENU_ITEM_CLASS}
            >
              <Trash2 className="h-3.5 w-3.5 text-sky-text" />
              <span>Uninstall (4-Step Wizard)</span>
            </button>

            {contextMenu.app.installLocation && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const loc = contextMenu.app.installLocation;
                  setContextMenu(null);
                  if (loc) void openAppInstallFolder(loc);
                }}
                className={MENU_ITEM_CLASS}
              >
                <FolderOpen className="h-3.5 w-3.5 text-ink-secondary" />
                <span>Open Install Folder</span>
              </button>
            )}

            {contextMenu.app.uninstallString && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const cmd = contextMenu.app.uninstallString;
                  setContextMenu(null);
                  if (cmd) void navigator.clipboard.writeText(cmd).catch(() => {});
                }}
                className={MENU_ITEM_CLASS}
              >
                <Copy className="h-3.5 w-3.5 text-ink-secondary" />
                <span>Copy Uninstall Command</span>
              </button>
            )}
          </div>

          <div className="border-t border-border-subtle pt-1">
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                const target = contextMenu.app;
                setContextMenu(null);
                handleForceScanOnly(target);
              }}
              className={MENU_ITEM_CLASS}
            >
              <Search className="h-3.5 w-3.5 text-sunset-text" />
              <span>Force Scan Leftovers</span>
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
