import { CircleNotch, X } from "@phosphor-icons/react";
import { useCallback, useEffect, useState } from "react";

import {
  EMPTY_DOWNLOADS_SNAPSHOT,
  addDownload,
  cancelDownload,
  checkForUpdates,
  clearCompletedDownloads,
  deleteDownloadedFile,
  dismissWhatsNewNotice,
  getAppSettings,
  getBridgeInfo,
  getCachedUpdateInfo,
  getDownloadsSnapshot,
  getFfmpegStatus,
  getSystemStatus,
  getWhatsNewNotice,
  installFfmpeg,
  installUpdate,
  removeManagedFfmpeg,
  onDashboardNavigate,
  onDashboardPrefillDownload,
  onDownloadsProgress,
  onFfmpegStatus,
  onIslandPositionChanged,
  onUpdaterAvailable,
  onUpdaterProgress,
  openChromeExtensionDownload,
  openDownloadFolder,
  openDownloadedFile,
  pauseDownload,
  pickCaptureSaveFolder,
  pickDownloadFolder,
  regenerateBridgeToken,
  resetIslandPosition,
  resumeDownload,
  setAutoCategorizeDownloads,
  setAutoHideWhenIdle,
  setAutostartEnabled,
  setCaptureShortcut,
  setContextMenuTraceEnabled,
  setDownloadConnections,
  setIslandPosition,
  setIslandTheme,
  setOnboardingCompleted,
  setSmartBoostSettings,
  takePendingDownloadPrefill,
  type AddDownloadInput,
  type AppSettings,
  type BridgeInfo,
  type DashboardTab,
  type DownloadItem,
  type DownloadPrefill,
  type DownloadsSnapshot,
  type FfmpegStatus,
  type IslandDock,
  type IslandThemeMode,
  type SystemStatus,
  type UpdateCheckResult,
  type UpdateProgressEvent,
  type WhatsNewNotice,
} from "../lib/tauri";
import { useI18n } from "../lib/i18n";
import { useTheme } from "../lib/theme";
import { CleanerView, type CleanerSubTab } from "./CleanerView";
import { DownloadOptionsModal } from "./DownloadOptionsModal";
import { DownloadsView } from "./DownloadsView";
import { NavRail } from "./NavRail";
import { OnboardingModal } from "./OnboardingModal";
import { ReleaseNotesBlock } from "./ReleaseNotesBlock";
import { SettingsView } from "./SettingsView";
import { ShortcutsModal } from "./ShortcutsCheatsheet";
import { TitleBar } from "./TitleBar";
import { UninstallerView } from "./UninstallerView";

interface DashboardProps {
  initialTab: DashboardTab;
  initialCleanerSubTab?: CleanerSubTab;
}

export function Dashboard({
  initialTab,
  initialCleanerSubTab,
}: DashboardProps) {
  const { tx } = useI18n();
  const { theme, setTheme, toggleTheme, syncFromSettings } = useTheme();
  const [activeTab, setActiveTab] = useState<DashboardTab>(initialTab);
  const [pendingCleanerSubTab, setPendingCleanerSubTab] = useState<
    CleanerSubTab | undefined
  >(initialCleanerSubTab);
  const [status, setStatus] = useState<SystemStatus | null>(null);
  const [appSettings, setAppSettings] = useState<AppSettings | null>(null);
  const [bridge, setBridge] = useState<BridgeInfo | null>(null);
  const [ffmpeg, setFfmpeg] = useState<FfmpegStatus | null>(null);
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [whatsNew, setWhatsNew] = useState<WhatsNewNotice | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [installingUpdate, setInstallingUpdate] = useState(false);
  const [updateProgress, setUpdateProgress] =
    useState<UpdateProgressEvent | null>(null);
  const [downloads, setDownloads] = useState<DownloadsSnapshot>(
    EMPTY_DOWNLOADS_SNAPSHOT,
  );
  const [actionError, setActionError] = useState<string | null>(null);
  const [copiedMode, setCopiedMode] = useState<"token" | "pairing" | null>(
    null,
  );
  const [regeneratingToken, setRegeneratingToken] = useState(false);
  const [downloadPrefill, setDownloadPrefill] =
    useState<DownloadPrefill | null>(null);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [pendingUninstallTarget, setPendingUninstallTarget] = useState<{
    appId: string;
    displayName: string;
  } | null>(null);

  // Dashboard keyboard shortcuts: `Ctrl+1..4` switches tabs, `Ctrl+,` opens Settings,
  // `Ctrl+F` focuses the active view's search/URL bar, `?` toggles Shortcuts modal.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const inEditable =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target?.isContentEditable;
      const mod = event.ctrlKey || event.metaKey;
      if (mod && event.key === ",") {
        event.preventDefault();
        setShortcutsOpen(false);
        setActiveTab("settings");
        return;
      }
      if (mod && !event.shiftKey && !event.altKey) {
        if (event.key === "1") {
          event.preventDefault();
          setActiveTab("downloads");
          return;
        }
        if (event.key === "2") {
          event.preventDefault();
          setActiveTab("uninstaller");
          return;
        }
        if (event.key === "3") {
          event.preventDefault();
          setActiveTab("cleaner");
          return;
        }
        if (event.key === "4") {
          event.preventDefault();
          setActiveTab("settings");
          return;
        }
        if (event.key.toLowerCase() === "f") {
          const searchInput = document.querySelector<HTMLInputElement>(
            'main input[type="search"], main input[type="url"]',
          );
          if (searchInput) {
            event.preventDefault();
            searchInput.focus();
            searchInput.select();
          }
          return;
        }
      }
      if (!inEditable && event.key === "?") {
        event.preventDefault();
        setShortcutsOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    let mounted = true;
    void getSystemStatus().then((next) => {
      if (mounted) {
        setStatus(next);
        if (next.platform !== "browser-preview") {
          syncFromSettings(next.theme);
        }
      }
    });
    void getAppSettings().then((next) => {
      if (mounted) {
        setAppSettings(next);
        if (next.onboardingCompleted === false) {
          setOnboardingOpen(true);
        }
      }
    });
    void getBridgeInfo().then((next) => {
      if (mounted) {
        setBridge(next);
      }
    });
    void getFfmpegStatus().then((next) => {
      if (mounted) {
        setFfmpeg(next);
      }
    });
    void getCachedUpdateInfo().then((cached) => {
      if (mounted && cached) {
        setUpdateInfo(cached);
      }
    });
    void getWhatsNewNotice().then((notice) => {
      if (mounted && notice) {
        setWhatsNew(notice);
      }
    });
    let receivedLiveDownloads = false;
    void getDownloadsSnapshot().then((next) => {
      if (mounted && !receivedLiveDownloads) {
        setDownloads(next);
      }
    });
    void takePendingDownloadPrefill().then((prefill) => {
      if (mounted && prefill) {
        setActiveTab("downloads");
        setDownloadPrefill(prefill);
      }
    });

    let unlistenNav: (() => void) | null = null;
    let unlistenPrefill: (() => void) | null = null;
    let unlistenProg: (() => void) | null = null;
    let unlistenFfmpeg: (() => void) | null = null;
    let unlistenUpdateAvail: (() => void) | null = null;
    let unlistenUpdateProg: (() => void) | null = null;
    let unlistenIslandPos: (() => void) | null = null;

    void onDashboardNavigate((nextTab, subTab) => {
      if (mounted) {
        setActiveTab(nextTab);
        if (nextTab === "cleaner" && subTab === "processes") {
          setPendingCleanerSubTab("processes");
        }
      }
    }).then((fn) => {
      if (!mounted) {
        fn();
        return;
      }
      unlistenNav = fn;
    });

    void onDashboardPrefillDownload((prefill) => {
      if (mounted) {
        setActiveTab("downloads");
        setDownloadPrefill(prefill);
      }
    }).then((fn) => {
      if (!mounted) {
        fn();
        return;
      }
      unlistenPrefill = fn;
    });

    void onDownloadsProgress((snap) => {
      if (mounted) {
        receivedLiveDownloads = true;
        setDownloads(snap);
      }
    }).then((fn) => {
      if (!mounted) {
        fn();
        return;
      }
      unlistenProg = fn;
    });

    void onFfmpegStatus((next) => {
      if (mounted) {
        setFfmpeg(next);
      }
    }).then((fn) => {
      if (!mounted) {
        fn();
        return;
      }
      unlistenFfmpeg = fn;
    });

    void onUpdaterAvailable((next) => {
      if (mounted) {
        setUpdateInfo(next);
      }
    }).then((fn) => {
      if (!mounted) {
        fn();
        return;
      }
      unlistenUpdateAvail = fn;
    });

    void onUpdaterProgress((prog) => {
      if (mounted) {
        setUpdateProgress(prog);
      }
    }).then((fn) => {
      if (!mounted) {
        fn();
        return;
      }
      unlistenUpdateProg = fn;
    });

    void onIslandPositionChanged((pos) => {
      if (mounted) {
        setAppSettings((prev) =>
          prev ? { ...prev, islandPosition: pos } : prev,
        );
      }
    }).then((fn) => {
      if (!mounted) {
        fn();
        return;
      }
      unlistenIslandPos = fn;
    });

    return () => {
      mounted = false;
      if (unlistenNav) unlistenNav();
      if (unlistenPrefill) unlistenPrefill();
      if (unlistenProg) unlistenProg();
      if (unlistenFfmpeg) unlistenFfmpeg();
      if (unlistenUpdateAvail) unlistenUpdateAvail();
      if (unlistenUpdateProg) unlistenUpdateProg();
      if (unlistenIslandPos) unlistenIslandPos();
    };
  }, [syncFromSettings]);

  useEffect(() => {
    if (!onboardingOpen) return;
    let active = true;
    void getFfmpegStatus().then((next) => {
      if (active) {
        setFfmpeg(next);
      }
    });
    return () => {
      active = false;
    };
  }, [onboardingOpen]);

  const handleAddDownload = useCallback(
    async (
      url: string,
      filename?: string,
      qualityPreset?: AddDownloadInput["qualityPreset"],
    ) => {
      setActionError(null);
      try {
        await addDownload({ url, filename, qualityPreset });
      } catch (err) {
        setActionError(err instanceof Error ? err.message : String(err));
      }
    },
    [],
  );

  const handleConfirmPrefillDownload = useCallback(
    async (input: AddDownloadInput) => {
      setActionError(null);
      try {
        await addDownload(input);
      } catch (err) {
        setActionError(err instanceof Error ? err.message : String(err));
      }
    },
    [],
  );

  const handleCopyToken = useCallback(
    async (mode: "token" | "pairing") => {
      if (!bridge) {
        return;
      }
      const payload =
        mode === "token"
          ? bridge.token
          : JSON.stringify({ url: bridge.bridgeUrl, token: bridge.token });
      try {
        await navigator.clipboard.writeText(payload);
        setCopiedMode(mode);
        window.setTimeout(() => {
          setCopiedMode((current) => (current === mode ? null : current));
        }, 2000);
      } catch {
        setActionError("Could not write to system clipboard.");
      }
    },
    [bridge],
  );

  const handleRegenerateToken = useCallback(async () => {
    setRegeneratingToken(true);
    setActionError(null);
    try {
      const updated = await regenerateBridgeToken();
      setBridge(updated);
      setCopiedMode(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setRegeneratingToken(false);
    }
  }, []);

  const handleDownloadExtension = useCallback(async () => {
    setActionError(null);
    try {
      await openChromeExtensionDownload();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const handleInstallFfmpeg = useCallback(async () => {
    setActionError(null);
    setFfmpeg((prev) => ({
      installed: false,
      path: prev?.path ?? null,
      dir: prev?.dir ?? null,
      source: prev?.source ?? null,
      state: "downloading",
      progress: 0,
      message: "Downloading FFmpeg...",
    }));
    try {
      const result = await installFfmpeg();
      setFfmpeg(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setActionError(msg);
      setFfmpeg({
        installed: false,
        path: null,
        dir: null,
        source: null,
        state: "error",
        progress: null,
        message: msg,
      });
    }
  }, []);

  const handleRemoveFfmpeg = useCallback(async () => {
    setActionError(null);
    try {
      const result = await removeManagedFfmpeg();
      setFfmpeg(result);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const handleCompleteOnboarding = useCallback(async () => {
    setOnboardingOpen(false);
    try {
      const updated = await setOnboardingCompleted(true);
      setAppSettings(updated);
    } catch {
      setAppSettings((prev) =>
        prev ? { ...prev, onboardingCompleted: true } : prev,
      );
    }
  }, []);

  const handleToggleAutostart = useCallback(async () => {
    if (!status) return;
    setActionError(null);
    try {
      const enabled = await setAutostartEnabled(!status.autostartEnabled);
      setStatus((prev) =>
        prev ? { ...prev, autostartEnabled: enabled } : prev,
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  }, [status]);

  const handleToggleContextMenuTrace = useCallback(async () => {
    setActionError(null);
    const nextEnabled = !(appSettings?.contextMenuTraceEnabled ?? true);
    try {
      const updated = await setContextMenuTraceEnabled(nextEnabled);
      setAppSettings(updated);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  }, [appSettings]);

  const handleToggleAutoHide = useCallback(async () => {
    if (!status) return;
    setActionError(null);
    try {
      const updated = await setAutoHideWhenIdle(!status.autoHideWhenIdle);
      setStatus((prev) =>
        prev
          ? { ...prev, autoHideWhenIdle: updated.autoHideWhenIdle }
          : prev,
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  }, [status]);

  const handleUpdateSmartBoost = useCallback(
    async (enabled: boolean, thresholdPercent: number) => {
      setActionError(null);
      try {
        const updated = await setSmartBoostSettings(enabled, thresholdPercent);
        setAppSettings(updated);
      } catch (err) {
        setActionError(err instanceof Error ? err.message : String(err));
      }
    },
    [],
  );

  const handleUpdateDownloadConnections = useCallback(
    async (connections: number) => {
      setActionError(null);
      try {
        const updated = await setDownloadConnections(connections);
        setAppSettings(updated);
      } catch (err) {
        setActionError(err instanceof Error ? err.message : String(err));
      }
    },
    [],
  );

  const handleSelectIslandTheme = useCallback(
    async (islandTheme: IslandThemeMode) => {
      setActionError(null);
      try {
        const updated = await setIslandTheme(islandTheme);
        setAppSettings(updated);
      } catch (err) {
        setActionError(err instanceof Error ? err.message : String(err));
      }
    },
    [],
  );

  const handleSelectIslandDock = useCallback(
    async (dock: IslandDock) => {
      setActionError(null);
      try {
        const nextPos = await setIslandPosition({
          dock,
          xPermille: dock === "left" ? 0 : dock === "right" ? 1000 : 500,
          yPermille: appSettings?.islandPosition?.yPermille ?? 360,
        });
        setAppSettings((prev) =>
          prev ? { ...prev, islandPosition: nextPos } : prev,
        );
      } catch (err) {
        setActionError(err instanceof Error ? err.message : String(err));
      }
    },
    [appSettings],
  );

  const handleResetIslandPosition = useCallback(async () => {
    setActionError(null);
    try {
      const nextPos = await resetIslandPosition();
      setAppSettings((prev) =>
        prev ? { ...prev, islandPosition: nextPos } : prev,
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const handleSelectCaptureShortcut = useCallback(async (shortcut: string) => {
    setActionError(null);
    try {
      const updated = await setCaptureShortcut(shortcut);
      setAppSettings(updated);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const handlePickCaptureSaveFolder = useCallback(async () => {
    setActionError(null);
    try {
      const updated = await pickCaptureSaveFolder();
      if (updated) {
        setAppSettings(updated);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const handleToggleAutoCategorize = useCallback(async () => {
    setActionError(null);
    const current = appSettings?.autoCategorizeDownloads ?? true;
    try {
      const updated = await setAutoCategorizeDownloads(!current);
      setAppSettings(updated);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  }, [appSettings]);

  const handlePickDownloadFolder = useCallback(async () => {
    setActionError(null);
    try {
      const updated = await pickDownloadFolder();
      if (updated) {
        setBridge(updated);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const handleCheckForUpdates = useCallback(async () => {
    setCheckingUpdate(true);
    setActionError(null);
    try {
      const result = await checkForUpdates();
      setUpdateInfo(result);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setCheckingUpdate(false);
    }
  }, []);

  const handleInstallUpdate = useCallback(async () => {
    setInstallingUpdate(true);
    setActionError(null);
    setUpdateProgress({
      stage: "downloading",
      downloadedBytes: 0,
      totalBytes: null,
      percent: 0,
      message: "Preparing update...",
    });
    try {
      await installUpdate();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
      setInstallingUpdate(false);
    }
  }, []);

  const handleDismissWhatsNew = useCallback(async () => {
    setWhatsNew(null);
    try {
      await dismissWhatsNewNotice();
    } catch {
      // Ignore dismiss persistence errors.
    }
  }, []);

  const handleClearCompleted = useCallback(async () => {
    setActionError(null);
    try {
      await clearCompletedDownloads();
      const refreshed = await getDownloadsSnapshot();
      setDownloads(refreshed);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const handleItemAction = useCallback(
    async (
      action:
        | "pause"
        | "resume"
        | "cancel"
        | "folder"
        | "open-file"
        | "delete-file",
      item: DownloadItem,
    ) => {
      setActionError(null);
      try {
        if (action === "pause") {
          await pauseDownload(item.id);
        } else if (action === "resume") {
          await resumeDownload(item.id);
        } else if (action === "cancel") {
          await cancelDownload(item.id);
        } else if (action === "open-file") {
          await openDownloadedFile(item.id);
        } else if (action === "delete-file") {
          await deleteDownloadedFile(item.id);
        } else {
          await openDownloadFolder(item.id);
        }
      } catch (err) {
        setActionError(err instanceof Error ? err.message : String(err));
      }
    },
    [],
  );

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-canvas text-ink transition-colors">
      <TitleBar
        theme={theme}
        onToggleTheme={toggleTheme}
        status={status}
        bridge={bridge}
        downloads={downloads}
        updateInfo={updateInfo}
        checkingUpdate={checkingUpdate}
        installingUpdate={installingUpdate}
        onCheckForUpdates={() => void handleCheckForUpdates()}
        onOpenShortcuts={() => setShortcutsOpen(true)}
      />

      <div className="flex min-h-0 flex-1">
        <NavRail
          activeTab={activeTab}
          activeDownloadsCount={downloads.activeCount}
          onSelectTab={setActiveTab}
        />

        <main className="flex min-w-0 flex-1 flex-col overflow-y-auto px-5 py-4 lg:px-7 lg:py-6">
          {whatsNew && !updateInfo?.available && (
            <div
              data-testid="whats-new-banner"
              className="mx-auto mb-5 w-full max-w-[1440px] rounded-xl border border-border-subtle bg-panel px-4 py-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-[13px] font-medium text-ink">
                    <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-status-ready-dot" />
                    <span>
                      {tx(
                        `Updated to Kestrel v${whatsNew.version}`,
                        `Đã cập nhật lên Kestrel v${whatsNew.version}`,
                      )}
                    </span>
                    {whatsNew.date && (
                      <span className="text-xs font-normal text-ink-muted tabular-nums">
                        {whatsNew.date}
                      </span>
                    )}
                  </div>
                  {whatsNew.body ? (
                    <ReleaseNotesBlock
                      markdown={whatsNew.body}
                      defaultExpanded
                    />
                  ) : (
                    <p className="mt-1 text-xs text-ink-secondary">
                      {tx(
                        `Kestrel has been updated to v${whatsNew.version}.`,
                        `Kestrel đã được cập nhật lên phiên bản v${whatsNew.version}.`,
                      )}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => void handleDismissWhatsNew()}
                  aria-label="Dismiss What's New notice"
                  className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-md text-ink-muted transition-colors hover:bg-subtle-hover hover:text-ink"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}

          {updateInfo?.available && (
            <div
              data-testid="update-banner"
              className="mx-auto mb-5 w-full max-w-5xl rounded-xl border border-sky-accent bg-panel px-4 py-3"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-[13px] font-medium text-ink">
                    <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-sunset-accent" />
                    <span>
                      {tx(
                        `Update Available: Kestrel v${updateInfo.latestVersion}`,
                        `Có bản cập nhật mới: Kestrel v${updateInfo.latestVersion}`,
                      )}
                    </span>
                    {updateInfo.date && (
                      <span className="text-xs font-normal text-ink-muted tabular-nums">
                        {updateInfo.date}
                      </span>
                    )}
                  </div>
                  {updateInfo.body && (
                    <ReleaseNotesBlock markdown={updateInfo.body} />
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => void handleInstallUpdate()}
                  disabled={installingUpdate}
                  className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-cta px-3.5 text-xs font-semibold text-cta-ink transition-colors hover:bg-cta-hover disabled:opacity-60"
                >
                  {installingUpdate && (
                    <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                  )}
                  <span>
                    {installingUpdate
                      ? tx("Updating...", "Đang cập nhật...")
                      : tx("Update & Restart", "Cập nhật & Khởi động lại")}
                  </span>
                </button>
              </div>

              {installingUpdate && updateProgress && (
                <div className="mt-3">
                  <div className="mb-1 flex items-center justify-between text-[11px] text-ink-secondary tabular-nums">
                    <span>{updateProgress.message}</span>
                    {updateProgress.percent !== null && (
                      <span>{Math.round(updateProgress.percent)}%</span>
                    )}
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-track">
                    <div
                      className="h-full rounded-full bg-sky-accent transition-[width] duration-200"
                      style={{
                        width: `${Math.max(4, Math.min(100, updateProgress.percent ?? 15))}%`,
                      }}
                    />
                  </div>
                </div>
              )}
            </div>
          )}

          {activeTab === "downloads" ? (
            <DownloadsView
              bridge={bridge}
              ffmpeg={ffmpeg}
              downloads={downloads}
              actionError={actionError}
              copiedMode={copiedMode}
              regeneratingToken={regeneratingToken}
              onAddDownload={handleAddDownload}
              onCopyToken={handleCopyToken}
              onRegenerateToken={handleRegenerateToken}
              onDownloadExtension={handleDownloadExtension}
              onInstallFfmpeg={handleInstallFfmpeg}
              onPickDownloadFolder={handlePickDownloadFolder}
              onOpenDownloadFolder={openDownloadFolder}
              onClearCompleted={handleClearCompleted}
              onItemAction={handleItemAction}
            />
          ) : activeTab === "uninstaller" ? (
            <UninstallerView
              initialUninstallTarget={pendingUninstallTarget}
              onConsumedInitialTarget={() => setPendingUninstallTarget(null)}
            />
          ) : activeTab === "cleaner" ? (
            <CleanerView
              initialSubTab={pendingCleanerSubTab}
              onConsumedInitialSubTab={() => setPendingCleanerSubTab(undefined)}
              onOpenUninstallerApp={(appId, displayName) => {
                setPendingUninstallTarget({ appId, displayName });
                setActiveTab("uninstaller");
              }}
            />
          ) : (
            <SettingsView
              theme={theme}
              onSelectTheme={setTheme}
              onSelectIslandTheme={handleSelectIslandTheme}
              onSelectIslandDock={handleSelectIslandDock}
              onResetIslandPosition={handleResetIslandPosition}
              onSelectCaptureShortcut={handleSelectCaptureShortcut}
              onPickCaptureSaveFolder={handlePickCaptureSaveFolder}
              status={status}
              appSettings={appSettings}
              bridge={bridge}
              ffmpeg={ffmpeg}
              updateInfo={updateInfo}
              checkingUpdate={checkingUpdate}
              installingUpdate={installingUpdate}
              onToggleAutostart={handleToggleAutostart}
              onToggleAutoHide={handleToggleAutoHide}
              onToggleContextMenuTrace={handleToggleContextMenuTrace}
              onUpdateSmartBoost={handleUpdateSmartBoost}
              onUpdateDownloadConnections={handleUpdateDownloadConnections}
              onToggleAutoCategorize={handleToggleAutoCategorize}
              onPickDownloadFolder={handlePickDownloadFolder}
              onInstallFfmpeg={handleInstallFfmpeg}
              onRemoveFfmpeg={handleRemoveFfmpeg}
              onCheckForUpdates={handleCheckForUpdates}
              onReplayOnboarding={() => setOnboardingOpen(true)}
            />
          )}
        </main>
      </div>

      {downloadPrefill && (
        <DownloadOptionsModal
          prefill={downloadPrefill}
          bridge={bridge}
          ffmpeg={ffmpeg}
          maxConnections={appSettings?.downloadConnections ?? 16}
          autoCategorize={appSettings?.autoCategorizeDownloads ?? true}
          onClose={() => setDownloadPrefill(null)}
          onPickFolder={handlePickDownloadFolder}
          onConfirm={handleConfirmPrefillDownload}
        />
      )}

      <ShortcutsModal
        open={shortcutsOpen}
        onClose={() => setShortcutsOpen(false)}
        islandShortcut={status?.globalShortcut ?? "Alt+K"}
        captureShortcut={appSettings?.captureShortcut ?? "Alt+S"}
      />

      <OnboardingModal
        open={onboardingOpen}
        theme={theme}
        islandDock={appSettings?.islandPosition?.dock ?? "top"}
        islandShortcut={status?.globalShortcut ?? "Alt+K"}
        captureShortcut={appSettings?.captureShortcut ?? "Alt+S"}
        ffmpeg={ffmpeg}
        onSelectTheme={setTheme}
        onSelectIslandDock={handleSelectIslandDock}
        onInstallFfmpeg={handleInstallFfmpeg}
        onDownloadExtension={handleDownloadExtension}
        onComplete={handleCompleteOnboarding}
      />
    </div>
  );
}
