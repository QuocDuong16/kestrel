import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export type DashboardTab = "downloads" | "uninstaller";
export type IslandMode = "idle" | "active" | "expanded";
export type DownloadEngine = "aria2" | "ytdlp";
export type DownloadStatus =
  | "queued"
  | "active"
  | "paused"
  | "complete"
  | "error"
  | "removed";

export interface SystemStatus {
  appVersion: string;
  platform: string;
  islandVisible: boolean;
  fullscreenSuppressed: boolean;
  dashboardOpen: boolean;
}

export interface DownloadItem {
  id: string;
  gid: string | null;
  engine: DownloadEngine;
  url: string;
  filename: string;
  saveDir: string;
  filePath: string;
  totalBytes: number;
  completedBytes: number;
  speedBytesPerSec: number;
  progress: number;
  etaSeconds: number | null;
  connections: number;
  status: DownloadStatus;
  errorMessage: string | null;
  createdAtMs: number;
}

export interface DownloadsSnapshot {
  items: DownloadItem[];
  activeCount: number;
  totalSpeedBytesPerSec: number;
  overallProgress: number;
  primaryItem: DownloadItem | null;
  aria2Ready: boolean;
  aria2Error: string | null;
}

export interface BridgeInfo {
  bridgeUrl: string;
  wsUrl: string;
  token: string;
  port: number;
  aria2Ready: boolean;
  defaultDownloadDir: string;
}

export type FfmpegInstallState =
  | "missing"
  | "downloading"
  | "extracting"
  | "ready"
  | "error";

export interface FfmpegStatus {
  installed: boolean;
  path: string | null;
  dir: string | null;
  source: string | null;
  state: FfmpegInstallState;
  progress: number | null;
  message: string | null;
}

export interface AddDownloadInput {
  url: string;
  filename?: string;
  saveDir?: string;
  cookies?: string;
  userAgent?: string;
  referer?: string;
  forceEngine?: DownloadEngine;
}

export type RegistryHive = "hklm" | "hklmWow6432" | "hkcu";
export type LeftoverKind = "file" | "directory" | "registryKey";
export type LeftoverConfidence = "high" | "medium";

export interface InstalledApp {
  id: string;
  displayName: string;
  publisher: string | null;
  displayVersion: string | null;
  installLocation: string | null;
  uninstallString: string | null;
  quietUninstallString: string | null;
  estimatedSizeKb: number;
  installDate: string | null;
  registryKeyPath: string;
  hive: RegistryHive;
}

export interface LeftoverItem {
  id: string;
  kind: LeftoverKind;
  path: string;
  confidence: LeftoverConfidence;
  reason: string;
  sizeBytes: number;
}

export interface LeftoverScanResult {
  appId: string;
  appName: string;
  items: LeftoverItem[];
  skippedBlockedCount: number;
  totalReclaimableBytes: number;
}

export interface UninstallRunResult {
  appId: string;
  launchedCommand: string;
  exitCode: number | null;
  succeeded: boolean;
  message: string;
}

export interface CleanupRequest {
  appId: string;
  appName: string;
  selectedItems: LeftoverItem[];
  createRestorePoint: boolean;
}

export interface CleanupFailure {
  path: string;
  error: string;
}

export interface CleanupReport {
  backupRegFiles: string[];
  restorePointCreated: boolean;
  restorePointNote: string;
  trashedFiles: string[];
  deletedRegistryKeys: string[];
  blockedItems: string[];
  failedItems: CleanupFailure[];
}

const FALLBACK_STATUS: SystemStatus = {
  appVersion: "0.1.0",
  platform: "browser-preview",
  islandVisible: true,
  fullscreenSuppressed: false,
  dashboardOpen: false,
};

export const EMPTY_DOWNLOADS_SNAPSHOT: DownloadsSnapshot = {
  items: [],
  activeCount: 0,
  totalSpeedBytesPerSec: 0,
  overallProgress: 0,
  primaryItem: null,
  aria2Ready: false,
  aria2Error: null,
};

const FALLBACK_BRIDGE_INFO: BridgeInfo = {
  bridgeUrl: "http://127.0.0.1:47921",
  wsUrl: "ws://127.0.0.1:47921/ws",
  token: "kst_preview_token",
  port: 47921,
  aria2Ready: false,
  defaultDownloadDir: "~/Downloads",
};

const FALLBACK_FFMPEG_STATUS: FfmpegStatus = {
  installed: false,
  path: null,
  dir: null,
  source: null,
  state: "missing",
  progress: null,
  message: "Install FFmpeg on-demand to unlock 1080p/4K video+audio merging.",
};

export function isTauriRuntime(): boolean {
  return (
    typeof window !== "undefined" &&
    "__TAURI_INTERNALS__" in window &&
    Boolean((window as unknown as Record<string, unknown>).__TAURI_INTERNALS__)
  );
}

export async function openDashboard(tab?: DashboardTab): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await invoke("open_dashboard", { tab: tab ?? null });
}

export async function setIslandExpanded(expanded: boolean): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await invoke("set_island_expanded", { expanded });
}

export async function setIslandMode(mode: IslandMode): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await invoke("set_island_mode", { mode });
}

export async function toggleIslandVisibility(): Promise<boolean> {
  if (!isTauriRuntime()) {
    return true;
  }
  return invoke<boolean>("toggle_island_visibility");
}

export async function getSystemStatus(): Promise<SystemStatus> {
  if (!isTauriRuntime()) {
    return FALLBACK_STATUS;
  }
  try {
    return await invoke<SystemStatus>("get_system_status");
  } catch {
    return FALLBACK_STATUS;
  }
}

export async function getDownloadsSnapshot(): Promise<DownloadsSnapshot> {
  if (!isTauriRuntime()) {
    return EMPTY_DOWNLOADS_SNAPSHOT;
  }
  try {
    return await invoke<DownloadsSnapshot>("get_downloads_snapshot");
  } catch {
    return EMPTY_DOWNLOADS_SNAPSHOT;
  }
}

export async function getBridgeInfo(): Promise<BridgeInfo> {
  if (!isTauriRuntime()) {
    return FALLBACK_BRIDGE_INFO;
  }
  try {
    return await invoke<BridgeInfo>("get_bridge_info");
  } catch {
    return FALLBACK_BRIDGE_INFO;
  }
}

export async function regenerateBridgeToken(): Promise<BridgeInfo> {
  if (!isTauriRuntime()) {
    return {
      ...FALLBACK_BRIDGE_INFO,
      token: `kst_preview_${Date.now()}`,
    };
  }
  return invoke<BridgeInfo>("regenerate_bridge_token");
}

export async function addDownload(input: AddDownloadInput): Promise<DownloadItem | null> {
  if (!isTauriRuntime()) {
    return null;
  }
  return invoke<DownloadItem>("add_download", { request: input });
}

export async function pauseDownload(id: string): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await invoke("pause_download", { id });
}

export async function resumeDownload(id: string): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await invoke("resume_download", { id });
}

export async function cancelDownload(id: string): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await invoke("cancel_download", { id });
}

export async function openDownloadFolder(id?: string): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await invoke("open_download_folder", { id: id ?? null });
}

export async function onDashboardNavigate(
  handler: (tab: DashboardTab) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<string>("dashboard:navigate", (event) => {
    handler(event.payload === "uninstaller" ? "uninstaller" : "downloads");
  });
}

export async function onDownloadsProgress(
  handler: (snapshot: DownloadsSnapshot) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<DownloadsSnapshot>("downloads:progress", (event) => {
    handler(event.payload);
  });
}

export async function getFfmpegStatus(): Promise<FfmpegStatus> {
  if (!isTauriRuntime()) {
    return FALLBACK_FFMPEG_STATUS;
  }
  try {
    return await invoke<FfmpegStatus>("get_ffmpeg_status");
  } catch {
    return FALLBACK_FFMPEG_STATUS;
  }
}

export async function installFfmpeg(): Promise<FfmpegStatus> {
  if (!isTauriRuntime()) {
    return {
      installed: true,
      path: "%LocalAppData%\\kestrel\\bin\\ffmpeg.exe",
      dir: "%LocalAppData%\\kestrel\\bin",
      source: "managed",
      state: "ready",
      progress: 100,
      message: "FFmpeg installed (preview).",
    };
  }
  return invoke<FfmpegStatus>("install_ffmpeg");
}

export async function onFfmpegStatus(
  handler: (status: FfmpegStatus) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<FfmpegStatus>("ffmpeg:status", (event) => {
    handler(event.payload);
  });
}

export async function listInstalledApps(): Promise<InstalledApp[]> {
  if (!isTauriRuntime()) {
    return [];
  }
  return invoke<InstalledApp[]>("list_installed_apps");
}

export async function runNativeUninstaller(
  app: InstalledApp,
): Promise<UninstallRunResult> {
  if (!isTauriRuntime()) {
    return {
      appId: app.id,
      launchedCommand: app.uninstallString ?? "preview-uninstall",
      exitCode: 0,
      succeeded: true,
      message: "Preview uninstaller completed.",
    };
  }
  return invoke<UninstallRunResult>("run_native_uninstaller", { app });
}

export async function scanAppLeftovers(
  app: InstalledApp,
): Promise<LeftoverScanResult> {
  if (!isTauriRuntime()) {
    return {
      appId: app.id,
      appName: app.displayName,
      items: [],
      skippedBlockedCount: 0,
      totalReclaimableBytes: 0,
    };
  }
  return invoke<LeftoverScanResult>("scan_app_leftovers", { app });
}

export async function executeLeftoverCleanup(
  request: CleanupRequest,
): Promise<CleanupReport> {
  if (!isTauriRuntime()) {
    return {
      backupRegFiles: [],
      restorePointCreated: false,
      restorePointNote: "Browser preview mode.",
      trashedFiles: [],
      deletedRegistryKeys: [],
      blockedItems: [],
      failedItems: [],
    };
  }
  return invoke<CleanupReport>("execute_leftover_cleanup", { request });
}
