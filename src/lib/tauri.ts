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

export interface AddDownloadInput {
  url: string;
  filename?: string;
  saveDir?: string;
  cookies?: string;
  userAgent?: string;
  referer?: string;
  forceEngine?: DownloadEngine;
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
