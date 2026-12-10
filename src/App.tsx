import { useEffect } from "react";

import { Dashboard } from "./components/Dashboard";
import { Island } from "./components/Island";
import type { DashboardTab } from "./lib/tauri";

function resolveWindowRoute(): {
  mode: "island" | "dashboard";
  tab: DashboardTab;
} {
  const params = new URLSearchParams(window.location.search);
  const mode = params.get("window") === "dashboard" ? "dashboard" : "island";
  const tab: DashboardTab =
    params.get("tab") === "uninstaller" ? "uninstaller" : "downloads";
  return { mode, tab };
}

export function App() {
  const { mode, tab } = resolveWindowRoute();

  useEffect(() => {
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

  if (mode === "dashboard") {
    return <Dashboard initialTab={tab} />;
  }

  return <Island />;
}

export default App;
