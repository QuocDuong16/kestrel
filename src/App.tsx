import { Suspense, lazy, useEffect } from "react";

import type {
  CaptureFrameMeta,
  DashboardTab,
  KestrelTheme,
} from "./lib/tauri";
import { applyTheme, getInitialTheme } from "./lib/theme";
import { installWebviewHardening } from "./lib/webviewHardening";

// Lazy-split the three top-level window shells so the always-resident Dynamic Island
// WebView never parses or retains Dashboard, Uninstaller, Cleaner, or Capture code in V8.
const Island = lazy(() =>
  import("./components/Island").then((mod) => ({ default: mod.Island })),
);
const Dashboard = lazy(() =>
  import("./components/Dashboard").then((mod) => ({ default: mod.Dashboard })),
);
const ScreenshotOverlay = lazy(() =>
  import("./components/capture/ScreenshotOverlay").then((mod) => ({
    default: mod.ScreenshotOverlay,
  })),
);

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
    return (
      <Suspense fallback={null}>
        <ScreenshotOverlay />
      </Suspense>
    );
  }

  if (mode === "dashboard") {
    return (
      <Suspense fallback={null}>
        <Dashboard initialTab={tab} />
      </Suspense>
    );
  }

  return (
    <Suspense fallback={null}>
      <Island />
    </Suspense>
  );
}

export default App;
