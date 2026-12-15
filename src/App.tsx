import { useEffect } from "react";

import { Dashboard } from "./components/Dashboard";
import { Island } from "./components/Island";
import { ScreenshotOverlay } from "./components/capture/ScreenshotOverlay";
import type {
  CaptureFrameMeta,
  DashboardTab,
  KestrelTheme,
} from "./lib/tauri";
import { applyTheme, getInitialTheme } from "./lib/theme";
import { installWebviewHardening } from "./lib/webviewHardening";

declare global {
  interface Window {
    __KESTREL_WINDOW__?: "island" | "dashboard" | "screenshot";
    __KESTREL_INITIAL_TAB__?: DashboardTab;
    __KESTREL_THEME__?: KestrelTheme;
    __KESTREL_CAPTURE_META__?: CaptureFrameMeta | null;
  }
}

function resolveWindowRoute(): {
  mode: "island" | "dashboard" | "screenshot";
  tab: DashboardTab;
} {
  const params = new URLSearchParams(window.location.search);
  const injectedWindow = window.__KESTREL_WINDOW__;
  const injectedTab = window.__KESTREL_INITIAL_TAB__;
  const mode =
    injectedWindow === "screenshot" || params.get("window") === "screenshot"
      ? "screenshot"
      : injectedWindow === "dashboard" || params.get("window") === "dashboard"
        ? "dashboard"
        : "island";
  const rawTab = injectedTab ?? params.get("tab");
  const tab: DashboardTab =
    rawTab === "uninstaller" ||
    rawTab === "cleaner" ||
    rawTab === "settings"
      ? rawTab
      : "downloads";
  return { mode, tab };
}

export function App() {
  const { mode, tab } = resolveWindowRoute();

  useEffect(() => {
    return installWebviewHardening();
  }, []);

  useEffect(() => {
    applyTheme(getInitialTheme());
    document.body.classList.remove(
      "kestrel-island-window",
      "kestrel-dashboard-window",
    );
    document.body.classList.add(
      mode === "dashboard"
        ? "kestrel-dashboard-window"
        : "kestrel-island-window",
    );
  }, [mode]);

  if (mode === "screenshot") {
    return <ScreenshotOverlay />;
  }

  if (mode === "dashboard") {
    return <Dashboard initialTab={tab} />;
  }

  return <Island />;
}

export default App;
