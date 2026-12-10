import {
  Copy,
  Loader2,
  Minus,
  Settings,
  Square,
  X,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { formatSpeed } from "../lib/format";
import {
  closeCurrentWindow,
  isCurrentWindowMaximized,
  minimizeCurrentWindow,
  toggleMaximizeCurrentWindow,
  type BridgeInfo,
  type DashboardTab,
  type DownloadsSnapshot,
  type SystemStatus,
  type UpdateCheckResult,
} from "../lib/tauri";
import { KestrelMark } from "./KestrelMark";

interface TitleBarProps {
  activeTab: DashboardTab;
  onSelectTab: (tab: DashboardTab) => void;
  status: SystemStatus | null;
  bridge: BridgeInfo | null;
  downloads: DownloadsSnapshot;
  updateInfo: UpdateCheckResult | null;
  checkingUpdate: boolean;
  installingUpdate: boolean;
  onCheckForUpdates: () => void;
}

export function TitleBar({
  activeTab,
  onSelectTab,
  status,
  bridge,
  downloads,
  updateInfo,
  checkingUpdate,
  installingUpdate,
  onCheckForUpdates,
}: TitleBarProps) {
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    let active = true;
    void isCurrentWindowMaximized().then((value) => {
      if (active) {
        setMaximized(value);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const handleToggleMaximize = useCallback(async () => {
    const next = await toggleMaximizeCurrentWindow();
    setMaximized(next);
  }, []);

  const bridgeAddress = bridge
    ? bridge.bridgeUrl.replace(/^https?:\/\//, "")
    : "127.0.0.1:47921";

  return (
    <header
      data-tauri-drag-region
      className="flex h-11 shrink-0 select-none items-center justify-between border-b border-[#2a2a2f] bg-[#1a1a1d] pl-3.5"
    >
      {/* Left: Brand + version + host platform */}
      <div
        data-tauri-drag-region
        className="flex min-w-0 items-center gap-2.5"
      >
        <div
          data-tauri-drag-region
          className="flex items-center gap-2 text-zinc-100"
        >
          <KestrelMark className="h-4 w-4 text-[#3b82f6]" />
          <h1 className="text-[13px] font-semibold tracking-tight text-zinc-100">
            Kestrel
          </h1>
        </div>

        <span aria-hidden="true" className="h-3.5 w-px bg-[#2e2e34]" />

        <span className="inline-flex items-center gap-1.5 text-[11.5px] text-zinc-400 tabular-nums">
          {updateInfo?.available && (
            <span
              data-testid="update-available-dot"
              title={`Update v${updateInfo.latestVersion} available`}
              className="h-1.5 w-1.5 rounded-full bg-[#3b82f6]"
            />
          )}
          <span>v{status?.appVersion ?? "0.1.1"}</span>
        </span>

        <span className="hidden text-[11px] text-zinc-500 sm:inline">
          {status?.platform ?? "initializing"}
        </span>
      </div>

      {/* Center/Right: Live engine status capsule + Update + Settings + Native window controls */}
      <div className="flex h-full items-center gap-2">
        {/* Requestly-style live listening status capsule */}
        <div
          title={
            downloads.aria2Ready
              ? `Local extension bridge active on ${bridgeAddress}`
              : "aria2c engine standing by"
          }
          className="hidden h-7 shrink-0 items-center gap-2.5 whitespace-nowrap rounded-md border border-[#2c2c32] bg-[#121215] px-2.5 text-[11.5px] md:flex"
        >
          <span className="inline-flex shrink-0 items-center gap-1.5 text-zinc-300">
            <span
              className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                downloads.aria2Ready ? "bg-emerald-400" : "bg-amber-400"
              }`}
            />
            <span className="hidden text-zinc-400 lg:inline">
              Bridge listening at
            </span>
            <span className="text-zinc-400 lg:hidden">Bridge</span>
            <span className="font-mono text-[11px] text-zinc-200 tabular-nums">
              {bridgeAddress}
            </span>
          </span>

          <span
            aria-hidden="true"
            className="h-3.5 w-px shrink-0 bg-[#2b2b31]"
          />

          <span className="inline-flex shrink-0 items-center gap-1.5 text-zinc-300 tabular-nums">
            <span>
              {downloads.activeCount > 0
                ? formatSpeed(downloads.totalSpeedBytesPerSec)
                : downloads.aria2Ready
                  ? "aria2c ready"
                  : "standby"}
            </span>
            <span className="inline-flex h-4 min-w-4 items-center justify-center rounded bg-emerald-500/15 px-1 font-mono text-[11px] font-semibold text-emerald-400">
              {downloads.activeCount}
            </span>
          </span>
        </div>

        <button
          type="button"
          onClick={onCheckForUpdates}
          disabled={checkingUpdate || installingUpdate}
          title={
            updateInfo && !updateInfo.available
              ? updateInfo.message
              : "Check GitHub Releases for a newer Kestrel version"
          }
          className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border border-[#2e2e35] bg-[#222227] px-2.5 text-[11.5px] font-medium text-zinc-200 transition-colors hover:border-[#3d3d46] hover:bg-[#2a2a31] hover:text-white focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#3b82f6] disabled:opacity-50"
        >
          {checkingUpdate ? (
            <>
              <Loader2 className="h-3 w-3 animate-spin" />
              <span>Checking...</span>
            </>
          ) : (
            <span>Check for Updates</span>
          )}
        </button>

        <button
          type="button"
          onClick={() =>
            onSelectTab(activeTab === "settings" ? "downloads" : "settings")
          }
          aria-label="Open Settings"
          aria-pressed={activeTab === "settings"}
          title="Settings"
          className={`flex h-7 w-7 cursor-pointer items-center justify-center rounded-md transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#3b82f6] ${
            activeTab === "settings"
              ? "bg-[#2563eb]/20 text-[#60a5fa]"
              : "text-zinc-400 hover:bg-[#26262c] hover:text-zinc-100"
          }`}
        >
          <Settings className="h-3.5 w-3.5" />
        </button>

        {/* Frameless window controls (Windows 11 proportions) */}
        <div
          className="ml-1 flex h-full items-center border-l border-[#2a2a2f]"
          aria-label="Window controls"
        >
          <button
            type="button"
            onClick={() => void minimizeCurrentWindow()}
            aria-label="Minimize window"
            title="Minimize"
            className="flex h-full w-11 cursor-pointer items-center justify-center text-zinc-400 transition-colors hover:bg-[#28282f] hover:text-zinc-100"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => void handleToggleMaximize()}
            aria-label={maximized ? "Restore window" : "Maximize window"}
            title={maximized ? "Restore" : "Maximize"}
            className="flex h-full w-11 cursor-pointer items-center justify-center text-zinc-400 transition-colors hover:bg-[#28282f] hover:text-zinc-100"
          >
            {maximized ? (
              <Copy className="h-3 w-3 rotate-90" />
            ) : (
              <Square className="h-3 w-3" />
            )}
          </button>
          <button
            type="button"
            onClick={() => void closeCurrentWindow()}
            aria-label="Close window"
            title="Close (releases Dashboard RAM)"
            className="flex h-full w-11 cursor-pointer items-center justify-center text-zinc-400 transition-colors hover:bg-[#e81123] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    </header>
  );
}
