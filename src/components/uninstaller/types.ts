import type {
  CleanupReport,
  InstalledApp,
  LeftoverItem,
  LeftoverScanResult,
  MsiHealthStatus,
  RunningProcessInfo,
  ScanMode,
  TracedProgram,
  UninstallRunResult,
} from "../../lib/tauri";

export type UninstallerSubTab = "desktop" | "store" | "traced" | "shortcuts";
export type SizeFilter = "all" | "50mb" | "200mb" | "500mb";
export type SortOrder = "name" | "size-desc" | "date-desc";

export interface AppMenuState {
  app: InstalledApp;
  x: number;
  y: number;
}

export type WorkflowStage =
  | { kind: "list" }
  | {
      kind: "confirm-uninstall";
      app: InstalledApp;
      tracedProgram?: TracedProgram | null;
      processes: RunningProcessInfo[];
      msiHealth: MsiHealthStatus | null;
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
      tracedProgram?: TracedProgram | null;
      includeHeuristic?: boolean;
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
      tracedProgramId?: string | null;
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
      tracedProgramId?: string | null;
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
    }
  | {
      kind: "batch-uninstall";
      apps: InstalledApp[];
      createRestorePoint: boolean;
      running: boolean;
      finished: boolean;
      stopRequested: boolean;
      currentIndex: number;
      restorePointNote: string | null;
      results: {
        appId: string;
        displayName: string;
        status: "pending" | "running" | "done" | "failed" | "skipped";
        message?: string;
      }[];
    };

/** Well-known pre-installed Windows 10/11 Store bloatware package prefixes / display names. */
const STORE_BLOATWARE_PATTERNS = [
  "clipchamp",
  "bingnews",
  "bingweather",
  "bingfinance",
  "bingsports",
  "microsoftsolitairecollection",
  "zunevideo",
  "zunemusic",
  "gethelp",
  "getstarted",
  "windowsfeedbackhub",
  "microsoft.people",
  "windowsmaps",
  "mixedreality.portal",
  "skypeapp",
  "microsoft.todos",
  "powerautomatedesktop",
  "549981c3f5f10", // Cortana
  "copilot",
  "candycrush",
  "bubblewitch",
  "disney",
  "tiktok",
  "linkedinforwindows",
  "xboxgamingoverlay",
  "xboxspeechtotextoverlay",
  "gamingapp",
  "microsoft.yourphone",
  "microsoft.gamingservices",
];

const PRESERVED_CAMEL_BRANDS = new Set([
  "whatsapp",
  "onedrive",
  "onenote",
  "powershell",
  "github",
  "youtube",
  "tiktok",
  "linkedin",
  "icloud",
  "itunes",
  "openai",
  "chatgpt",
  "clipchamp",
]);

/** Humanizes single-token PascalCase Microsoft Store package names for readability. */
export function formatDisplayAppName(app: InstalledApp): string {
  const raw = app.displayName.trim();
  if (
    (app.hive !== "appx" && !app.packageFullName) ||
    raw.includes(" ") ||
    raw.length < 5 ||
    PRESERVED_CAMEL_BRANDS.has(raw.toLowerCase())
  ) {
    return raw;
  }
  return raw
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2");
}

/** Returns `true` if a Microsoft Store / Appx package matches known pre-installed bloatware. */
export function isKnownStoreBloatware(app: InstalledApp): boolean {
  if (app.hive !== "appx" && !app.packageFullName) {
    return false;
  }
  const haystack = `${app.packageFullName ?? ""} ${app.packageFamilyName ?? ""} ${app.displayName}`.toLowerCase();
  return STORE_BLOATWARE_PATTERNS.some((pat) => haystack.includes(pat));
}

export const SCAN_MODE_OPTIONS: {
  id: ScanMode;
  title: string;
  titleVi: string;
  description: string;
  descriptionVi: string;
}[] = [
  {
    id: "safe",
    title: "Safe",
    titleVi: "An toàn",
    description:
      "Exact install folder, AppData, ~/.config, and core Software keys.",
    descriptionVi:
      "Thư mục cài đặt chính xác, AppData, ~/.config và khóa Software cốt lõi.",
  },
  {
    id: "moderate",
    title: "Moderate",
    titleVi: "Tiêu chuẩn",
    description:
      "Recommended. Adds URL protocols, MuiCache, Run entries, Program Files & shortcuts.",
    descriptionVi:
      "Khuyên dùng. Quét thêm giao thức URL, MuiCache, mục Run, Program Files & lối tắt.",
  },
  {
    id: "advanced",
    title: "Advanced",
    titleVi: "Nâng cao",
    description:
      "Deepest sweep across LocalLow, Temp, Compatibility Store & publisher remnants.",
    descriptionVi:
      "Quét sâu nhất trên LocalLow, Temp, Compatibility Store & tệp thừa của nhà phát hành.",
  },
];

export const SELECT_CLASS =
  "h-9 w-full rounded-lg border border-border-subtle bg-recessed px-2.5 text-xs text-ink transition-colors focus:border-sky-accent focus:outline-none";

export const SUBTLE_BTN_CLASS =
  "inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border-subtle bg-panel px-2.5 text-xs font-medium text-ink transition-colors hover:border-border-strong hover:bg-subtle-hover disabled:opacity-50";

export const MENU_ITEM_CLASS =
  "flex w-full cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-ink transition-colors hover:bg-subtle-hover disabled:cursor-not-allowed disabled:opacity-45";

export function minKbForSizeFilter(filter: SizeFilter): number {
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

export function formatInstallDate(raw: string | null): string {
  if (!raw) return "";
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 8) {
    return `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`;
  }
  return raw;
}

export function formatShortDate(ms: number | null | undefined): string {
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

export function leftoverNeedsElevation(item: LeftoverItem): boolean {
  if (item.kind === "registryKey" || item.kind === "registryValue") {
    return item.path.toUpperCase().startsWith("HKLM\\");
  }
  const normalized = item.path.replace(/\//g, "\\").toLowerCase();
  return (
    normalized.includes("\\program files\\") ||
    normalized.includes("\\program files (x86)\\") ||
    normalized.includes("\\programdata\\") ||
    normalized.includes("\\users\\public\\")
  );
}

export function mergeCleanupReports(
  restorePointCreated: boolean,
  restorePointNote: string,
  first: CleanupReport | null,
  second: CleanupReport | null,
): CleanupReport {
  const uniqueBackups = Array.from(
    new Set([
      ...(first?.backupRegFiles ?? []),
      ...(second?.backupRegFiles ?? []),
    ]),
  );
  return {
    backupRegFiles: uniqueBackups,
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

export function computeClampedMenuPosition(clientX: number, clientY: number) {
  const menuWidth = 228;
  const menuHeight = 200;
  return {
    x: Math.max(
      12,
      Math.min(clientX, Math.max(12, window.innerWidth - menuWidth - 12)),
    ),
    y: Math.max(
      12,
      Math.min(clientY, Math.max(12, window.innerHeight - menuHeight - 12)),
    ),
  };
}

function normalizePathKey(raw: string | null | undefined): string {
  if (!raw) return "";
  return raw.trim().replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase();
}

const GENERIC_CONTAINER_PATH_TAILS = new Set([
  "program files",
  "program files (x86)",
  "programdata",
  "desktop",
  "downloads",
  "documents",
  "appdata",
  "appdata\\local",
  "appdata\\local\\programs",
  "appdata\\roaming",
]);

function isGenericInstallContainer(normPath: string): boolean {
  if (normPath.length < 4) return true;
  const tail = normPath.slice(3); // drop `c:\`
  if (GENERIC_CONTAINER_PATH_TAILS.has(tail)) return true;
  if (tail.startsWith("users\\")) {
    const rest = tail.slice(6);
    const slash = rest.indexOf("\\");
    if (slash < 0) return true;
    return GENERIC_CONTAINER_PATH_TAILS.has(rest.slice(slash + 1));
  }
  return false;
}

function countTracePathsInsideLocation(
  trace: TracedProgram,
  normInstallLoc: string,
): number {
  if (!normInstallLoc || isGenericInstallContainer(normInstallLoc)) {
    return 0;
  }
  const prefix = `${normInstallLoc}\\`;
  let hits = 0;
  for (const file of trace.files) {
    const p = normalizePathKey(file.path);
    if (p === normInstallLoc || p.startsWith(prefix)) {
      hits += 1;
    }
  }
  return hits;
}

/** Finds a saved Installation Monitor trace matching an installed desktop app. */
export function matchTracedProgramForApp(
  app: InstalledApp,
  tracedPrograms: TracedProgram[],
): TracedProgram | null {
  if (tracedPrograms.length === 0) return null;
  const appLoc = normalizePathKey(app.installLocation);
  const appNameLower = app.displayName.trim().toLowerCase();

  for (const trace of tracedPrograms) {
    if (trace.matchedAppId && trace.matchedAppId === app.id) {
      return trace;
    }
  }
  if (appLoc) {
    for (const trace of tracedPrograms) {
      if (normalizePathKey(trace.installLocation) === appLoc) {
        return trace;
      }
    }
    // Also match traces whose recorded file paths fall inside this app's InstallLocation
    // (covers reinstalls/upgrades and legacy traces where installLocation wasn't set).
    let bestTrace: TracedProgram | null = null;
    let bestHits = 0;
    for (const trace of tracedPrograms) {
      const hits = countTracePathsInsideLocation(trace, appLoc);
      if (hits > bestHits) {
        bestHits = hits;
        bestTrace = trace;
      }
    }
    if (bestTrace) {
      return bestTrace;
    }
  }
  for (const trace of tracedPrograms) {
    if (trace.displayName.trim().toLowerCase() === appNameLower) {
      return trace;
    }
  }
  return null;
}

/** Finds the installed Windows application corresponding to a saved TracedProgram. */
export function matchInstalledAppForTrace(
  program: TracedProgram,
  installedApps: InstalledApp[],
): InstalledApp | null {
  if (installedApps.length === 0) return null;

  if (program.matchedAppId) {
    const byId = installedApps.find((a) => a.id === program.matchedAppId);
    if (byId) return byId;
  }

  const traceLoc = normalizePathKey(program.installLocation);
  if (traceLoc && !isGenericInstallContainer(traceLoc)) {
    const byLoc = installedApps.find(
      (a) => normalizePathKey(a.installLocation) === traceLoc,
    );
    if (byLoc) return byLoc;
  }

  // Match by traced files falling inside an installed app's InstallLocation
  // (e.g. `revosetup` with 64 files in `C:\Program Files\VS Revo Group\Revo Uninstaller\`).
  let bestApp: InstalledApp | null = null;
  let bestHits = 0;
  let bestLocLen = 0;
  for (const app of installedApps) {
    const appLoc = normalizePathKey(app.installLocation);
    const hits = countTracePathsInsideLocation(program, appLoc);
    if (
      hits > bestHits ||
      (hits > 0 && hits === bestHits && appLoc.length > bestLocLen)
    ) {
      bestHits = hits;
      bestLocLen = appLoc.length;
      bestApp = app;
    }
  }
  if (bestApp) {
    return bestApp;
  }

  const traceNameLower = program.displayName.trim().toLowerCase();
  return (
    installedApps.find(
      (a) => a.displayName.trim().toLowerCase() === traceNameLower,
    ) ?? null
  );
}

export function formatTraceElapsed(secs: number): string {
  const safe = Math.max(0, Math.floor(secs));
  const mins = Math.floor(safe / 60);
  const rem = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

export function syntheticAppFromTrace(program: TracedProgram): InstalledApp {
  return {
    id: program.matchedAppId ?? `trace:${program.id}`,
    displayName: program.displayName,
    publisher: program.publisher,
    displayVersion: program.displayVersion,
    installLocation: program.installLocation,
    uninstallString: program.uninstallString,
    quietUninstallString: null,
    estimatedSizeKb: Math.round(program.totalSizeBytes / 1024),
    installDate: null,
    registryKeyPath: program.matchedAppId ?? "",
    hive: "hklm",
    architecture: "64-bit",
    urlInfoAbout: null,
    displayIcon: null,
    iconDataUrl: program.iconDataUrl,
    packageFullName: null,
    packageFamilyName: null,
  };
}
