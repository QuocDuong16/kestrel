import {
  AlertCircle,
  ArrowUpCircle,
  Check,
  Copy,
  Cpu,
  Download,
  Film,
  FolderOpen,
  Link2,
  Loader2,
  PackageX,
  Pause,
  Play,
  PlugZap,
  RefreshCw,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";

import { extractHost, formatBytes, formatEta, formatSpeed } from "../lib/format";
import {
  EMPTY_DOWNLOADS_SNAPSHOT,
  addDownload,
  cancelDownload,
  checkForUpdates,
  clearCompletedDownloads,
  dismissWhatsNewNotice,
  getBridgeInfo,
  getCachedUpdateInfo,
  getDownloadsSnapshot,
  getFfmpegStatus,
  getSystemStatus,
  getWhatsNewNotice,
  installFfmpeg,
  installUpdate,
  onDashboardNavigate,
  onDownloadsProgress,
  onFfmpegStatus,
  onUpdaterAvailable,
  onUpdaterProgress,
  openChromeExtensionDownload,
  openDownloadFolder,
  pauseDownload,
  pickDownloadFolder,
  regenerateBridgeToken,
  resumeDownload,
  setAutoHideWhenIdle,
  setAutostartEnabled,
  type BridgeInfo,
  type DashboardTab,
  type DownloadItem,
  type DownloadsSnapshot,
  type FfmpegStatus,
  type SystemStatus,
  type UpdateCheckResult,
  type UpdateProgressEvent,
  type WhatsNewNotice,
} from "../lib/tauri";
import { KestrelMark } from "./KestrelMark";
import { ReleaseNotesBlock } from "./ReleaseNotesBlock";
import { UninstallerView } from "./UninstallerView";

interface DashboardProps {
  initialTab: DashboardTab;
}

type DownloadFilter = "all" | "active" | "completed";

export function Dashboard({ initialTab }: DashboardProps) {
  const [activeTab, setActiveTab] = useState<DashboardTab>(initialTab);
  const [status, setStatus] = useState<SystemStatus | null>(null);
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
  const [filter, setFilter] = useState<DownloadFilter>("all");
  const [urlDraft, setUrlDraft] = useState("");
  const [filenameDraft, setFilenameDraft] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [copiedMode, setCopiedMode] = useState<"token" | "pairing" | null>(null);
  const [regeneratingToken, setRegeneratingToken] = useState(false);

  useEffect(() => {
    let mounted = true;
    void getSystemStatus().then((next) => {
      if (mounted) {
        setStatus(next);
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
    void getDownloadsSnapshot().then((next) => {
      if (mounted) {
        setDownloads(next);
      }
    });

    let unlistenNav: (() => void) | null = null;
    let unlistenProg: (() => void) | null = null;
    let unlistenFfmpeg: (() => void) | null = null;
    let unlistenUpdateAvail: (() => void) | null = null;
    let unlistenUpdateProg: (() => void) | null = null;

    void onDashboardNavigate((nextTab) => {
      if (mounted) {
        setActiveTab(nextTab);
      }
    }).then((fn) => {
      unlistenNav = fn;
    });

    void onDownloadsProgress((snap) => {
      if (mounted) {
        setDownloads(snap);
      }
    }).then((fn) => {
      unlistenProg = fn;
    });

    void onFfmpegStatus((next) => {
      if (mounted) {
        setFfmpeg(next);
      }
    }).then((fn) => {
      unlistenFfmpeg = fn;
    });

    void onUpdaterAvailable((next) => {
      if (mounted) {
        setUpdateInfo(next);
      }
    }).then((fn) => {
      unlistenUpdateAvail = fn;
    });

    void onUpdaterProgress((prog) => {
      if (mounted) {
        setUpdateProgress(prog);
      }
    }).then((fn) => {
      unlistenUpdateProg = fn;
    });

    return () => {
      mounted = false;
      if (unlistenNav) {
        unlistenNav();
      }
      if (unlistenProg) {
        unlistenProg();
      }
      if (unlistenFfmpeg) {
        unlistenFfmpeg();
      }
      if (unlistenUpdateAvail) {
        unlistenUpdateAvail();
      }
      if (unlistenUpdateProg) {
        unlistenUpdateProg();
      }
    };
  }, []);

  const filteredItems = useMemo(() => {
    if (filter === "active") {
      return downloads.items.filter(
        (item) =>
          item.status === "active" ||
          item.status === "queued" ||
          item.status === "paused",
      );
    }
    if (filter === "completed") {
      return downloads.items.filter((item) => item.status === "complete");
    }
    return downloads.items;
  }, [downloads.items, filter]);

  const handleAddSubmit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      const trimmedUrl = urlDraft.trim();
      if (!trimmedUrl) {
        return;
      }
      setSubmitting(true);
      setActionError(null);
      try {
        await addDownload({
          url: trimmedUrl,
          filename: filenameDraft.trim() || undefined,
        });
        setUrlDraft("");
        setFilenameDraft("");
      } catch (err) {
        setActionError(
          err instanceof Error ? err.message : String(err),
        );
      } finally {
        setSubmitting(false);
      }
    },
    [filenameDraft, urlDraft],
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
    async (action: "pause" | "resume" | "cancel" | "folder", item: DownloadItem) => {
      setActionError(null);
      try {
        if (action === "pause") {
          await pauseDownload(item.id);
        } else if (action === "resume") {
          await resumeDownload(item.id);
        } else if (action === "cancel") {
          await cancelDownload(item.id);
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
    <div className="flex h-full w-full bg-[#0b0d11] text-zinc-100">
      {/* Navigation rail */}
      <aside className="flex w-60 shrink-0 flex-col justify-between border-r border-white/[0.07] bg-[#0f1218] p-4">
        <div>
          <div className="flex items-center gap-2.5 px-2 pb-6 pt-1">
            <div className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/10 bg-[#171b24]">
              <KestrelMark className="h-4 w-4 text-zinc-100" />
            </div>
            <div>
              <h1 className="text-[15px] font-semibold tracking-tight text-zinc-50">
                Kestrel
              </h1>
              <p className="text-[11px] text-zinc-400">Desktop Utility</p>
            </div>
          </div>

          <nav aria-label="Dashboard sections" className="space-y-1">
            <button
              type="button"
              onClick={() => setActiveTab("downloads")}
              aria-current={activeTab === "downloads" ? "page" : undefined}
              className={`flex w-full cursor-pointer items-center justify-between rounded-xl px-3 py-2.5 text-left text-[13.5px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400 ${
                activeTab === "downloads"
                  ? "bg-amber-400/14 text-amber-200"
                  : "text-zinc-400 hover:bg-white/[0.05] hover:text-zinc-100"
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Download className="h-4 w-4 shrink-0" />
                <span>Downloads</span>
              </span>
              {downloads.activeCount > 0 && (
                <span className="rounded-full bg-amber-400/20 px-1.5 py-0.5 text-[11px] font-semibold text-amber-200 tabular-nums">
                  {downloads.activeCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("uninstaller")}
              aria-current={activeTab === "uninstaller" ? "page" : undefined}
              className={`flex w-full cursor-pointer items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-[13.5px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-400 ${
                activeTab === "uninstaller"
                  ? "bg-sky-400/14 text-sky-200"
                  : "text-zinc-400 hover:bg-white/[0.05] hover:text-zinc-100"
              }`}
            >
              <PackageX className="h-4 w-4 shrink-0" />
              <span>Uninstaller</span>
            </button>
          </nav>
        </div>

        <div className="space-y-2.5">
          {/* Quick desktop behavior preferences */}
          <div className="space-y-2 rounded-xl border border-white/[0.07] bg-white/[0.03] p-3 text-xs">
            <label className="flex cursor-pointer items-center justify-between gap-2 text-zinc-300">
              <span>Launch at startup</span>
              <input
                type="checkbox"
                checked={Boolean(status?.autostartEnabled)}
                onChange={() => void handleToggleAutostart()}
                className="h-3.5 w-3.5 accent-amber-400"
              />
            </label>
            <label className="flex cursor-pointer items-center justify-between gap-2 text-zinc-300">
              <span>Auto-hide when idle</span>
              <input
                type="checkbox"
                checked={Boolean(status?.autoHideWhenIdle)}
                onChange={() => void handleToggleAutoHide()}
                className="h-3.5 w-3.5 accent-amber-400"
              />
            </label>
            <div className="flex items-center justify-between pt-0.5 text-[11px] text-zinc-500">
              <span>Island hotkey</span>
              <kbd className="rounded border border-white/10 bg-white/[0.05] px-1.5 py-0.5 font-mono text-[10px] text-zinc-300">
                {status?.globalShortcut ?? "Alt+K"}
              </kbd>
            </div>
          </div>

          <div className="rounded-xl border border-white/[0.07] bg-white/[0.03] p-3 text-[11.5px] leading-relaxed text-zinc-400">
            <div className="mb-1.5 flex items-center gap-1.5 font-medium text-zinc-200">
              <Cpu className="h-3.5 w-3.5 text-emerald-400" />
              <span>Lazy WebView</span>
            </div>
            <p>
              Closing this window destroys its WebView process while aria2c and
              the tray bridge stay active in Rust.
            </p>
            <div className="mt-2.5 flex items-center justify-between border-t border-white/[0.06] pt-2 text-[11px] text-zinc-500">
              <span>{status?.platform ?? "initializing"}</span>
              <span className="inline-flex items-center gap-1.5 tabular-nums text-zinc-300">
                {updateInfo?.available && (
                  <span
                    data-testid="update-available-dot"
                    title={`Update v${updateInfo.latestVersion} available`}
                    className="h-2 w-2 rounded-full bg-amber-400"
                  />
                )}
                <span>v{status?.appVersion ?? "0.1.0"}</span>
              </span>
            </div>
            <button
              type="button"
              onClick={() => void handleCheckForUpdates()}
              disabled={checkingUpdate || installingUpdate}
              className="mt-2.5 flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-white/[0.09] bg-white/[0.04] px-2.5 py-1.5 text-[11.5px] font-medium text-zinc-200 transition-colors hover:border-amber-400/40 hover:bg-amber-400/12 disabled:opacity-50"
            >
              {checkingUpdate ? (
                <>
                  <Loader2 className="h-3 w-3 animate-spin" />
                  <span>Checking...</span>
                </>
              ) : (
                <>
                  <ArrowUpCircle className="h-3.5 w-3.5 text-amber-300" />
                  <span>Check for Updates</span>
                </>
              )}
            </button>
            {updateInfo && !updateInfo.available && (
              <p className="mt-1.5 text-[10.5px] leading-snug text-zinc-400">
                {updateInfo.message}
              </p>
            )}
          </div>
        </div>
      </aside>

      {/* Active workspace */}
      <main className="flex min-w-0 flex-1 flex-col overflow-y-auto px-8 py-7">
        {whatsNew && !updateInfo?.available && (
          <div
            data-testid="whats-new-banner"
            className="mx-auto mb-5 w-full max-w-4xl rounded-2xl border border-emerald-400/25 bg-emerald-400/[0.06] p-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-sm font-semibold text-emerald-200">
                  <Sparkles className="h-4 w-4 shrink-0 text-emerald-400" />
                  <span>Updated to Kestrel v{whatsNew.version}</span>
                  {whatsNew.date && (
                    <span className="text-xs font-normal text-emerald-200/70 tabular-nums">
                      ({whatsNew.date})
                    </span>
                  )}
                </div>
                {whatsNew.body ? (
                  <ReleaseNotesBlock
                    markdown={whatsNew.body}
                    defaultExpanded
                  />
                ) : (
                  <p className="mt-1 text-xs text-zinc-300">
                    Kestrel has been updated to v{whatsNew.version}.
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => void handleDismissWhatsNew()}
                aria-label="Dismiss What's New notice"
                className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-zinc-400 transition-colors hover:bg-white/[0.1] hover:text-zinc-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {updateInfo?.available && (
          <div
            data-testid="update-banner"
            className="mx-auto mb-5 w-full max-w-4xl rounded-2xl border border-amber-400/30 bg-amber-400/[0.07] p-4"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 text-sm font-semibold text-amber-100">
                  <ArrowUpCircle className="h-4 w-4 shrink-0 text-amber-300" />
                  <span>
                    Update Available: Kestrel v{updateInfo.latestVersion}
                  </span>
                  {updateInfo.date && (
                    <span className="text-xs font-normal text-amber-200/70 tabular-nums">
                      ({updateInfo.date})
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
                className="flex shrink-0 cursor-pointer items-center gap-1.5 rounded-xl bg-amber-400 px-3.5 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-amber-300 disabled:opacity-60"
              >
                {installingUpdate && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                )}
                <span>
                  {installingUpdate ? "Updating..." : "Update & Restart"}
                </span>
              </button>
            </div>

            {installingUpdate && updateProgress && (
              <div className="mt-3">
                <div className="mb-1 flex items-center justify-between text-[11px] text-amber-200 tabular-nums">
                  <span>{updateProgress.message}</span>
                  {updateProgress.percent !== null && (
                    <span>{Math.round(updateProgress.percent)}%</span>
                  )}
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.1]">
                  <div
                    className="h-full rounded-full bg-amber-400 transition-[width] duration-200"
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
          <section
            aria-labelledby="downloads-heading"
            className="mx-auto flex w-full max-w-4xl flex-1 flex-col"
          >
            <header className="mb-5 flex flex-wrap items-end justify-between gap-4">
              <div>
                <h2
                  id="downloads-heading"
                  className="text-xl font-semibold tracking-tight text-zinc-50"
                >
                  Downloads
                </h2>
                <p className="mt-1 text-sm text-zinc-400">
                  16-connection aria2c acceleration with automatic yt-dlp
                  fallback for YouTube, TikTok, and social video links.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                {downloads.activeCount > 0 && (
                  <div className="rounded-xl border border-amber-400/20 bg-amber-400/10 px-3 py-1.5 text-xs font-semibold text-amber-200 tabular-nums">
                    {formatSpeed(downloads.totalSpeedBytesPerSec)}
                  </div>
                )}

                {ffmpeg?.installed ? (
                  <span
                    title={ffmpeg.path ?? "FFmpeg ready"}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-400/25 bg-emerald-400/10 px-3 py-1.5 text-xs font-medium text-emerald-300"
                  >
                    <Film className="h-3.5 w-3.5" />
                    <span>FFmpeg ready (1080p/4K)</span>
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handleInstallFfmpeg()}
                    disabled={
                      ffmpeg?.state === "downloading" ||
                      ffmpeg?.state === "extracting"
                    }
                    title="Download FFmpeg into %LocalAppData%\kestrel\bin for 1080p/4K yt-dlp merging"
                    className="flex cursor-pointer items-center gap-1.5 rounded-xl border border-sky-400/30 bg-sky-400/12 px-3 py-1.5 text-xs font-medium text-sky-200 transition-colors hover:border-sky-400/50 hover:bg-sky-400/20 disabled:cursor-wait disabled:opacity-70"
                  >
                    {ffmpeg?.state === "downloading" ||
                    ffmpeg?.state === "extracting" ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        <span className="tabular-nums">
                          {ffmpeg.state === "extracting"
                            ? "Extracting FFmpeg..."
                            : ffmpeg.progress !== null
                              ? `Downloading FFmpeg (${Math.round(ffmpeg.progress)}%)`
                              : "Downloading FFmpeg..."}
                        </span>
                      </>
                    ) : (
                      <>
                        <Film className="h-3.5 w-3.5" />
                        <span>Download FFmpeg (for 1080p/4K)</span>
                      </>
                    )}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => void handlePickDownloadFolder()}
                  title={
                    bridge?.defaultDownloadDir
                      ? `Current folder: ${bridge.defaultDownloadDir}`
                      : "Change default download folder"
                  }
                  className="flex cursor-pointer items-center gap-1.5 rounded-xl border border-white/[0.09] bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-white/20 hover:bg-white/[0.08]"
                >
                  <FolderOpen className="h-3.5 w-3.5 text-amber-300" />
                  <span>Change Folder</span>
                </button>

                <button
                  type="button"
                  onClick={() => void openDownloadFolder()}
                  className="flex cursor-pointer items-center gap-1.5 rounded-xl border border-white/[0.09] bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-white/20 hover:bg-white/[0.08]"
                >
                  <FolderOpen className="h-3.5 w-3.5 text-zinc-400" />
                  <span>Open Folder</span>
                </button>
              </div>
            </header>

            {/* Chrome Extension Bridge & Token Pairing Strip */}
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/[0.08] bg-[#10141c] px-4 py-3">
              <div className="flex items-center gap-3">
                <div
                  className={`flex h-8 w-8 items-center justify-center rounded-xl ${
                    downloads.aria2Ready
                      ? "bg-emerald-400/12 text-emerald-300"
                      : "bg-amber-400/12 text-amber-300"
                  }`}
                >
                  <PlugZap className="h-4 w-4" />
                </div>
                <div className="text-xs leading-snug">
                  <div className="flex items-center gap-2 font-medium text-zinc-100">
                    <span>Chrome Extension Bridge</span>
                    <span className="rounded-md bg-white/[0.06] px-1.5 py-0.5 font-mono text-[11px] text-zinc-300">
                      {bridge?.bridgeUrl ?? "http://127.0.0.1:47921"}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 text-[11px] ${
                        downloads.aria2Ready
                          ? "text-emerald-400"
                          : "text-amber-300"
                      }`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          downloads.aria2Ready ? "bg-emerald-400" : "bg-amber-400"
                        }`}
                      />
                      {downloads.aria2Ready ? "aria2c ready" : "aria2c standby"}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11.5px] text-zinc-400">
                    Download the extension .zip, unzip, load unpacked in{" "}
                    <code className="rounded bg-white/[0.06] px-1 py-0.5 font-mono text-[10.5px] text-zinc-300">
                      chrome://extensions
                    </code>{" "}
                    (Developer mode), then paste the token below.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleDownloadExtension()}
                  title="Download the Kestrel Chrome Extension (.zip) from GitHub Releases"
                  className="flex cursor-pointer items-center gap-1.5 rounded-xl border border-sky-400/30 bg-sky-400/12 px-3 py-1.5 text-xs font-medium text-sky-200 transition-colors hover:border-sky-400/50 hover:bg-sky-400/20"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Get Extension (.zip)</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleCopyToken("token")}
                  disabled={!bridge}
                  className="flex cursor-pointer items-center gap-1.5 rounded-xl border border-white/[0.1] bg-white/[0.05] px-3 py-1.5 text-xs font-medium text-zinc-100 transition-colors hover:border-amber-400/40 hover:bg-amber-400/14"
                >
                  {copiedMode === "token" ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                      <span>Token Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5 text-amber-300" />
                      <span>Copy Token</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => void handleCopyToken("pairing")}
                  disabled={!bridge}
                  className="flex cursor-pointer items-center gap-1.5 rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:border-white/20 hover:bg-white/[0.08]"
                >
                  {copiedMode === "pairing" ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <span>Copy Connect JSON</span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => void handleRegenerateToken()}
                  disabled={!bridge || regeneratingToken}
                  title="Generate a new secret token and revoke the previous one"
                  className="flex cursor-pointer items-center gap-1.5 rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 py-1.5 text-xs font-medium text-zinc-300 transition-colors hover:border-amber-400/40 hover:bg-amber-400/12 hover:text-amber-200 disabled:opacity-50"
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${regeneratingToken ? "animate-spin" : ""}`}
                  />
                  <span>Regenerate</span>
                </button>
              </div>
            </div>

            {/* Manual link input */}
            <form
              onSubmit={(event) => void handleAddSubmit(event)}
              className="mb-4 flex flex-wrap items-center gap-2 rounded-2xl border border-white/[0.08] bg-[#12161e] p-2"
            >
              <Link2 className="ml-2 h-4 w-4 shrink-0 text-zinc-500" />
              <input
                type="url"
                value={urlDraft}
                onChange={(event) => setUrlDraft(event.target.value)}
                placeholder="Paste direct file URL or YouTube / TikTok / Facebook link..."
                aria-label="Download URL"
                required
                className="min-w-[220px] flex-1 bg-transparent px-2 py-1.5 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
              />
              <input
                type="text"
                value={filenameDraft}
                onChange={(event) => setFilenameDraft(event.target.value)}
                placeholder="Filename (optional)"
                aria-label="Optional filename"
                className="w-44 rounded-xl border border-white/[0.07] bg-white/[0.03] px-2.5 py-1.5 text-xs text-zinc-200 placeholder:text-zinc-500 focus:border-amber-400/40 focus:outline-none"
              />
              <button
                type="submit"
                disabled={submitting || !urlDraft.trim()}
                className="cursor-pointer rounded-xl bg-amber-400 px-4 py-1.5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-amber-300 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {submitting ? "Adding..." : "Download"}
              </button>
            </form>

            {(actionError || downloads.aria2Error) && (
              <div
                role="alert"
                className="mb-4 flex items-start gap-2.5 rounded-xl border border-rose-400/25 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                <span>{actionError ?? downloads.aria2Error}</span>
              </div>
            )}

            {/* Filter tabs & Clear Completed */}
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 rounded-xl border border-white/[0.07] bg-[#10141c] p-1 text-xs">
                {(["all", "active", "completed"] as const).map((tabKey) => (
                  <button
                    key={tabKey}
                    type="button"
                    onClick={() => setFilter(tabKey)}
                    className={`cursor-pointer rounded-lg px-3 py-1 font-medium capitalize transition-colors ${
                      filter === tabKey
                        ? "bg-white/[0.1] text-zinc-50"
                        : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    {tabKey}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-3">
                {downloads.items.some(
                  (item) =>
                    item.status === "complete" || item.status === "error",
                ) && (
                  <button
                    type="button"
                    onClick={() => void handleClearCompleted()}
                    className="cursor-pointer rounded-lg border border-white/[0.08] bg-white/[0.04] px-2.5 py-1 text-xs font-medium text-zinc-300 transition-colors hover:border-rose-400/35 hover:bg-rose-500/10 hover:text-rose-200"
                  >
                    Clear Completed
                  </button>
                )}
                <span className="text-xs text-zinc-500 tabular-nums">
                  {filteredItems.length}{" "}
                  {filteredItems.length === 1 ? "transfer" : "transfers"}
                </span>
              </div>
            </div>

            {filteredItems.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center rounded-2xl border border-dashed border-white/[0.09] bg-[#10131a]/60 px-6 py-12 text-center">
                <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-amber-400/12 text-amber-300">
                  <Download className="h-5 w-5" />
                </div>
                <h3 className="text-sm font-semibold text-zinc-100">
                  No transfers in this view
                </h3>
                <p className="mt-1 max-w-md text-xs leading-relaxed text-zinc-400">
                  Paste a URL above or connect the Chrome Extension. Active
                  transfers stream live speed and progress rings into the
                  Dynamic Island automatically.
                </p>
              </div>
            ) : (
              <ul className="space-y-2.5 pb-4" aria-label="Download queue">
                {filteredItems.map((item) => {
                  const isPaused = item.status === "paused";
                  const isActive =
                    item.status === "active" || item.status === "queued";
                  const isComplete = item.status === "complete";
                  const isError = item.status === "error";

                  return (
                    <li
                      key={item.id}
                      className="rounded-2xl border border-white/[0.07] bg-[#11151d] p-4 transition-colors hover:border-white/[0.12]"
                    >
                      <div className="flex items-start justify-between gap-4">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-sm font-semibold text-zinc-100">
                              {item.filename}
                            </span>
                            <span className="shrink-0 rounded-md border border-white/[0.08] bg-white/[0.04] px-1.5 py-0.5 text-[10.5px] font-medium text-zinc-300">
                              {item.engine === "aria2"
                                ? `aria2c ×${item.connections || 16}`
                                : "yt-dlp"}
                            </span>
                            <span
                              className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium capitalize ${
                                isComplete
                                  ? "bg-emerald-400/12 text-emerald-300"
                                  : isError
                                    ? "bg-rose-400/12 text-rose-300"
                                    : isPaused
                                      ? "bg-slate-400/15 text-slate-300"
                                      : "bg-amber-400/14 text-amber-200"
                              }`}
                            >
                              {item.status}
                            </span>
                          </div>
                          <div className="mt-0.5 truncate text-xs text-zinc-500">
                            {extractHost(item.url)}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          {(isActive || isPaused) && item.engine === "aria2" && (
                            <button
                              type="button"
                              onClick={() =>
                                void handleItemAction(
                                  isPaused ? "resume" : "pause",
                                  item,
                                )
                              }
                              aria-label={
                                isPaused
                                  ? `Resume ${item.filename}`
                                  : `Pause ${item.filename}`
                              }
                              title={isPaused ? "Resume" : "Pause"}
                              className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl border border-white/[0.09] bg-white/[0.04] text-zinc-200 transition-colors hover:border-amber-400/40 hover:bg-amber-400/15 hover:text-amber-200"
                            >
                              {isPaused ? (
                                <Play className="h-3.5 w-3.5" />
                              ) : (
                                <Pause className="h-3.5 w-3.5" />
                              )}
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => void handleItemAction("folder", item)}
                            aria-label={`Open folder for ${item.filename}`}
                            title="Open folder"
                            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl border border-white/[0.09] bg-white/[0.04] text-zinc-300 transition-colors hover:border-white/20 hover:bg-white/[0.1]"
                          >
                            <FolderOpen className="h-3.5 w-3.5" />
                          </button>

                          <button
                            type="button"
                            onClick={() => void handleItemAction("cancel", item)}
                            aria-label={`Cancel or remove ${item.filename}`}
                            title={isComplete ? "Remove from list" : "Cancel"}
                            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl border border-white/[0.09] bg-white/[0.04] text-zinc-400 transition-colors hover:border-rose-400/40 hover:bg-rose-500/15 hover:text-rose-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      {/* Progress track */}
                      <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.07]">
                        <div
                          className={`h-full rounded-full transition-[width] duration-300 ${
                            isComplete
                              ? "bg-emerald-400"
                              : isError
                                ? "bg-rose-400"
                                : isPaused
                                  ? "bg-slate-400"
                                  : "bg-amber-400"
                          }`}
                          style={{
                            width: `${Math.max(0, Math.min(100, item.progress))}%`,
                          }}
                        />
                      </div>

                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400 tabular-nums">
                        <span>
                          {formatBytes(item.completedBytes)}
                          {item.totalBytes > 0
                            ? ` / ${formatBytes(item.totalBytes)}`
                            : ""}{" "}
                          ({item.progress.toFixed(1)}%)
                        </span>
                        <div className="flex items-center gap-3">
                          {isActive && (
                            <>
                              <span className="font-medium text-amber-300">
                                {formatSpeed(item.speedBytesPerSec)}
                              </span>
                              <span>ETA {formatEta(item.etaSeconds)}</span>
                            </>
                          )}
                          {isError && item.errorMessage && (
                            <span className="text-rose-300">
                              {item.errorMessage}
                            </span>
                          )}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        ) : (
          <UninstallerView />
        )}
      </main>
    </div>
  );
}
