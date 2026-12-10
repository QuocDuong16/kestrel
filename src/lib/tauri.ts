import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export type DashboardTab = "downloads" | "uninstaller";

export interface SystemStatus {
  appVersion: string;
  platform: string;
  islandVisible: boolean;
  fullscreenSuppressed: boolean;
  dashboardOpen: boolean;
}

const FALLBACK_STATUS: SystemStatus = {
  appVersion: "0.1.0",
  platform: "browser-preview",
  islandVisible: true,
  fullscreenSuppressed: false,
  dashboardOpen: false,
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
