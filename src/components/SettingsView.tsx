import {
  CheckCircle,
  CircleNotch,
  CrosshairSimple,
  DownloadSimple,
  FolderOpen,
  Globe,
  Keyboard,
  Moon,
  Scan,
  Sparkle,
  Sun,
  Trash,
} from "@phosphor-icons/react";
import { useEffect, useState } from "react";

import { useI18n } from "../lib/i18n";

import {
  getOcrPackStatus,
  installVietnameseOcrPack,
  onOcrPackStatus,
  removeVietnameseOcrPack,
  type AppSettings,
  type BridgeInfo,
  type FfmpegStatus,
  type IslandDock,
  type IslandThemeMode,
  type KestrelTheme,
  type OcrPackStatus,
  type SystemStatus,
  type UpdateCheckResult,
} from "../lib/tauri";
import { ShortcutsCheatsheet } from "./ShortcutsCheatsheet";

interface SettingsViewProps {
  theme: KestrelTheme;
  onSelectTheme: (theme: KestrelTheme) => void;
  onSelectIslandTheme: (islandTheme: IslandThemeMode) => Promise<void>;
  onSelectIslandDock: (dock: IslandDock) => Promise<void>;
  onResetIslandPosition: () => Promise<void>;
  onSelectCaptureShortcut: (shortcut: string) => Promise<void>;
  onPickCaptureSaveFolder: () => Promise<void>;
  status: SystemStatus | null;
  appSettings: AppSettings | null;
  bridge: BridgeInfo | null;
  ffmpeg: FfmpegStatus | null;
  updateInfo: UpdateCheckResult | null;
  checkingUpdate: boolean;
  installingUpdate: boolean;
  onToggleAutostart: () => Promise<void>;
  onToggleAutoHide: () => Promise<void>;
  onUpdateSmartBoost: (
    enabled: boolean,
    thresholdPercent: number,
  ) => Promise<void>;
  onUpdateDownloadConnections: (connections: number) => Promise<void>;
  onToggleAutoCategorize: () => Promise<void>;
  onPickDownloadFolder: () => Promise<void>;
  onInstallFfmpeg: () => Promise<void>;
  onRemoveFfmpeg: () => Promise<void>;
  onCheckForUpdates: () => Promise<void>;
  onReplayOnboarding: () => void;
}

interface SwitchRowProps {
  title: string;
  description: string;
  checked: boolean;
  onChange: () => void;
}

function SwitchRow({ title, description, checked, onChange }: SwitchRowProps) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-4 px-4 py-3.5 transition-colors hover:bg-row-hover">
      <div className="min-w-0">
        <div className="text-[13px] font-medium text-ink">{title}</div>
        <div className="mt-0.5 text-xs text-ink-muted">{description}</div>
      </div>
      <span className="relative inline-flex h-5 w-9 shrink-0 items-center">
        <input
          type="checkbox"
          checked={checked}
          onChange={onChange}
          className="peer sr-only"
        />
        <span className="h-5 w-9 rounded-full bg-track transition-colors peer-checked:bg-sky-accent peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-sky-accent" />
        <span className="pointer-events-none absolute left-0.5 h-4 w-4 rounded-full bg-panel shadow-xs transition-transform peer-checked:translate-x-4" />
      </span>
    </label>
  );
}

const ACTION_BTN_CLASS =
  "inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-border-subtle bg-subtle px-3 text-xs font-medium text-ink transition-colors hover:border-border-strong hover:bg-subtle-hover disabled:opacity-50";

export function SettingsView({
  theme,
  onSelectTheme,
  onSelectIslandTheme,
  onSelectIslandDock,
  onResetIslandPosition,
  onSelectCaptureShortcut,
  onPickCaptureSaveFolder,
  status,
  appSettings,
  bridge,
  ffmpeg,
  updateInfo,
  checkingUpdate,
  installingUpdate,
  onToggleAutostart,
  onToggleAutoHide,
  onUpdateSmartBoost,
  onUpdateDownloadConnections,
  onToggleAutoCategorize,
  onPickDownloadFolder,
  onInstallFfmpeg,
  onRemoveFfmpeg,
  onCheckForUpdates,
  onReplayOnboarding,
}: SettingsViewProps) {
  const { lang, setLanguage, t } = useI18n();
  const smartBoostEnabled = Boolean(appSettings?.smartBoostEnabled);
  const smartBoostThreshold = appSettings?.smartBoostThresholdPercent ?? 85;
  const downloadConnections = appSettings?.downloadConnections ?? 16;
  const autoCategorize = appSettings?.autoCategorizeDownloads ?? true;
  const islandTheme: IslandThemeMode = appSettings?.islandTheme ?? "follow";
  const islandDock: IslandDock = appSettings?.islandPosition?.dock ?? "top";
  const captureShortcut = appSettings?.captureShortcut ?? "Alt+S";
  const captureSaveDir =
    appSettings?.captureSaveDir ?? "Pictures/Kestrel Screenshots";
  const [ocrStatus, setOcrStatus] = useState<OcrPackStatus | null>(null);
  const [ocrError, setOcrError] = useState<string | null>(null);
  const [removingOcr, setRemovingOcr] = useState(false);
  const [removingFfmpeg, setRemovingFfmpeg] = useState(false);

  useEffect(() => {
    let active = true;
    void getOcrPackStatus()
      .then((st) => {
        if (active) setOcrStatus(st);
      })
      .catch(() => {});

    let unlisten: (() => void) | null = null;
    void onOcrPackStatus((st) => {
      if (!active) return;
      setOcrStatus(st);
      if (st.state === "error" && st.message) {
        setOcrError(st.message);
      } else if (st.state === "ready" || st.state === "installing") {
        setOcrError(null);
      }
    }).then((fn) => {
      unlisten = fn;
    });

    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  const handleInstallOcrPack = async () => {
    setOcrError(null);
    setOcrStatus((prev) => ({
      state: "installing",
      vietnameseReady: false,
      activeEngine: prev?.activeEngine ?? "windows-ocr",
      progress: 5,
      message: "Starting Vietnamese OCR installation...",
      tesseractPath: prev?.tesseractPath ?? null,
    }));
    try {
      const next = await installVietnameseOcrPack();
      setOcrStatus(next);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setOcrError(msg);
      setOcrStatus((prev) => ({
        state: "error",
        vietnameseReady: false,
        activeEngine: prev?.activeEngine ?? "windows-ocr",
        progress: null,
        message: msg,
        tesseractPath: prev?.tesseractPath ?? null,
      }));
    }
  };

  const handleRemoveOcrPack = async () => {
    setOcrError(null);
    setRemovingOcr(true);
    try {
      const next = await removeVietnameseOcrPack();
      setOcrStatus(next);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setOcrError(msg);
    } finally {
      setRemovingOcr(false);
    }
  };

  const handleRemoveFfmpeg = async () => {
    setRemovingFfmpeg(true);
    try {
      await onRemoveFfmpeg();
    } finally {
      setRemovingFfmpeg(false);
    }
  };
  return (
    <section
      aria-labelledby="settings-heading"
      className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-5"
    >
      <header className="border-b border-border-subtle pb-4">
        <h2
          id="settings-heading"
          className="text-base font-semibold tracking-tight text-ink"
        >
          {t("settings.title")}
        </h2>
        <p className="mt-1 text-xs text-ink-muted">{t("settings.subtitle")}</p>
      </header>

      {/* Language (English / Tiếng Việt) */}
      <div className="overflow-hidden rounded-xl border border-border-subtle bg-panel p-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 text-[13px] font-medium text-ink">
              <Globe className="h-4 w-4 text-sky-text" weight="duotone" />
              <span>{t("settings.language.title")}</span>
            </div>
            <div className="mt-0.5 text-xs text-ink-muted">
              {t("settings.language.desc")}
            </div>
          </div>
          <div
            role="group"
            aria-label="Interface language"
            className="flex items-center gap-1.5"
          >
            {(
              [
                { id: "en", label: "English" },
                { id: "vi", label: "Tiếng Việt" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                data-testid={`settings-lang-${opt.id}`}
                aria-pressed={lang === opt.id}
                onClick={() => void setLanguage(opt.id)}
                className={`h-8 cursor-pointer rounded-lg border px-3 text-xs font-medium transition-colors ${
                  lang === opt.id
                    ? "border-sky-accent bg-sky-soft text-sky-text"
                    : "border-border-subtle bg-recessed text-ink-secondary hover:border-border-strong hover:text-ink"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Appearance / Dual Theme */}
      <div className="overflow-hidden rounded-xl border border-border-subtle bg-panel p-4">
        <div className="mb-3">
          <div className="text-[13px] font-medium text-ink">
            {t("settings.appearance.title")}
          </div>
          <div className="mt-0.5 text-xs text-ink-muted">
            {t("settings.appearance.desc")}
          </div>
        </div>

        <div
          role="group"
          aria-label="Theme mode"
          className="grid grid-cols-1 gap-2.5 sm:grid-cols-2"
        >
          <button
            type="button"
            aria-pressed={theme === "light"}
            onClick={() => onSelectTheme("light")}
            className={`flex cursor-pointer items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-left transition-colors ${
              theme === "light"
                ? "border-sky-accent bg-sky-soft text-ink"
                : "border-border-subtle bg-recessed text-ink-secondary hover:border-border-strong hover:text-ink"
            }`}
          >
            <span className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#D8D6EE] bg-[#E9E8F8] text-[#2B2956]">
                <Sun className="h-4 w-4" weight="duotone" />
              </span>
              <span>
                <span className="block text-xs font-semibold text-ink">
                  Twilight Light
                </span>
                <span className="block text-[11px] text-ink-muted">
                  Lavender canvas · Indigo ink
                </span>
              </span>
            </span>
            <span className="flex items-center gap-1" aria-hidden="true">
              <span className="h-2.5 w-2.5 rounded-full bg-[#E9E8F8] ring-1 ring-black/15" />
              <span className="h-2.5 w-2.5 rounded-full bg-[#8DB9F0]" />
              <span className="h-2.5 w-2.5 rounded-full bg-[#F5B69E]" />
            </span>
          </button>

          <button
            type="button"
            aria-pressed={theme === "dark"}
            onClick={() => onSelectTheme("dark")}
            className={`flex cursor-pointer items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-left transition-colors ${
              theme === "dark"
                ? "border-sky-accent bg-sky-soft text-ink"
                : "border-border-subtle bg-recessed text-ink-secondary hover:border-border-strong hover:text-ink"
            }`}
          >
            <span className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg border border-[#2A2C40] bg-[#12131E] text-[#8DB9F0]">
                <Moon className="h-4 w-4" weight="duotone" />
              </span>
              <span>
                <span className="block text-xs font-semibold text-ink">
                  Midnight Dark
                </span>
                <span className="block text-[11px] text-ink-muted">
                  Deep slate · Sky &amp; sunset
                </span>
              </span>
            </span>
            <span className="flex items-center gap-1" aria-hidden="true">
              <span className="h-2.5 w-2.5 rounded-full bg-[#12131E] ring-1 ring-white/20" />
              <span className="h-2.5 w-2.5 rounded-full bg-[#8DB9F0]" />
              <span className="h-2.5 w-2.5 rounded-full bg-[#F5B69E]" />
            </span>
          </button>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle pt-3.5">
          <div>
            <div className="text-[13px] font-medium text-ink">
              Dynamic Island theme
            </div>
            <div className="mt-0.5 text-xs text-ink-muted">
              Sync automatically with the app theme or keep the Island light or dark.
            </div>
          </div>
          <div
            role="group"
            aria-label="Dynamic Island theme"
            className="flex items-center gap-1.5"
          >
            {(
              [
                { id: "follow", label: "Follow App" },
                { id: "light", label: "Always Light" },
                { id: "dark", label: "Always Dark" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={islandTheme === opt.id}
                onClick={() => void onSelectIslandTheme(opt.id)}
                className={`h-7 cursor-pointer rounded-lg border px-2.5 text-xs font-medium transition-colors ${
                  islandTheme === opt.id
                    ? "border-sky-accent bg-sky-soft text-sky-text"
                    : "border-border-subtle bg-recessed text-ink-secondary hover:border-border-strong hover:text-ink"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Desktop & Dynamic Island */}
      <div className="divide-y divide-border-subtle overflow-hidden rounded-xl border border-border-subtle bg-panel">
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
          <div>
            <div className="text-[13px] font-medium text-ink">
              Dynamic Island dock position
            </div>
            <div className="mt-0.5 text-xs text-ink-muted">
              Drag the grip handle on the Island to snap to Top Center, Left/Right Side Notch, or float anywhere.
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: "top", label: "Top Center" },
                { id: "left", label: "Left Notch" },
                { id: "right", label: "Right Notch" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={islandDock === opt.id}
                onClick={() => void onSelectIslandDock(opt.id)}
                className={`h-7 cursor-pointer rounded-lg border px-2.5 text-xs font-medium transition-colors ${
                  islandDock === opt.id
                    ? "border-sky-accent bg-sky-soft text-sky-text"
                    : "border-border-subtle bg-recessed text-ink-secondary hover:border-border-strong hover:text-ink"
                }`}
              >
                {opt.label}
              </button>
            ))}
            {islandDock !== "top" && (
              <button
                type="button"
                onClick={() => void onResetIslandPosition()}
                className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-lg border border-border-subtle bg-subtle px-2.5 text-xs font-medium text-ink transition-colors hover:border-border-strong hover:bg-subtle-hover"
              >
                <CrosshairSimple className="h-3.5 w-3.5" />
                <span>Reset</span>
              </button>
            )}
          </div>
        </div>
        <SwitchRow
          title="Launch at startup"
          description="Start Kestrel automatically in the System Tray when you sign in to Windows."
          checked={Boolean(status?.autostartEnabled)}
          onChange={() => void onToggleAutostart()}
        />
        <SwitchRow
          title="Auto-hide when idle"
          description="Hide the Dynamic Island pill until a download, media playback, or top-edge hover occurs."
          checked={Boolean(status?.autoHideWhenIdle)}
          onChange={() => void onToggleAutoHide()}
        />
        <div className="flex items-center justify-between gap-4 px-4 py-3.5">
          <div>
            <div className="text-[13px] font-medium text-ink">
              Island global hotkey
            </div>
            <div className="mt-0.5 text-xs text-ink-muted">
              Toggle the Dynamic Island from any desktop application.
            </div>
          </div>
          <kbd className="rounded-lg border border-border-subtle bg-recessed px-2.5 py-1 font-mono text-xs text-ink">
            {status?.globalShortcut ?? "Alt+K"}
          </kbd>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5">
          <div>
            <div className="text-[13px] font-medium text-ink">
              Screenshot capture hotkey
            </div>
            <div className="mt-0.5 text-xs text-ink-muted">
              Freeze the screen for Lightshot-style selection, annotations, Blur/Mosaic, and File Shelf drop.
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {(["Alt+S", "Ctrl+Shift+S", "PrintScreen"] as const).map(
              (combo) => (
                <button
                  key={combo}
                  type="button"
                  aria-pressed={captureShortcut === combo}
                  onClick={() => void onSelectCaptureShortcut(combo)}
                  className={`h-7 cursor-pointer rounded-lg border px-2.5 font-mono text-xs font-medium transition-colors ${
                    captureShortcut === combo
                      ? "border-sky-accent bg-sky-soft text-sky-text"
                      : "border-border-subtle bg-recessed text-ink-secondary hover:border-border-strong hover:text-ink"
                  }`}
                >
                  {combo}
                </button>
              ),
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5">
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-medium text-ink">
              Screenshots quick-save folder
            </div>
            <div
              title={captureSaveDir}
              className="mt-0.5 truncate font-mono text-xs text-ink-muted"
            >
              {captureSaveDir}
            </div>
          </div>
          <button
            type="button"
            onClick={() => void onPickCaptureSaveFolder()}
            className={ACTION_BTN_CLASS}
          >
            <FolderOpen className="h-3.5 w-3.5" />
            <span>Change Folder</span>
          </button>
        </div>
        <div
          data-testid="settings-ocr-pack-row"
          className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5"
        >
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 text-[13px] font-medium text-ink">
              <Scan className="h-3.5 w-3.5 text-sky-text" weight="bold" />
              <span>Offline Vietnamese + English OCR (Tesseract 5 LSTM)</span>
            </div>
            <div className="mt-0.5 text-xs text-ink-muted">
              {ocrError ? (
                <span className="text-status-error">{ocrError}</span>
              ) : ocrStatus?.state === "installing" ? (
                <span className="tabular-nums text-sky-text">
                  {ocrStatus.message ?? "Installing Vietnamese OCR pack..."}
                </span>
              ) : ocrStatus?.vietnameseReady ? (
                "Active for Capture OCR (O) — RGB color-distance normalization, 3× upscale, unsharp diacritics & Tesseract 5 LSTM."
              ) : (
                "Windows built-in OCR only supports English. Install Tesseract 5 + Vietnamese model (~32 MB) for accurate Tiếng Việt."
              )}
            </div>
          </div>

          {ocrStatus?.vietnameseReady ? (
            <div className="flex shrink-0 items-center gap-2">
              <span
                data-testid="settings-ocr-ready-badge"
                className="inline-flex h-7 items-center gap-1.5 rounded-full bg-status-ready-soft px-3 text-xs font-medium text-status-ready"
              >
                <CheckCircle className="h-3.5 w-3.5" weight="fill" />
                <span>VI + EN Ready</span>
              </span>
              <button
                type="button"
                data-testid="settings-remove-ocr-btn"
                disabled={removingOcr}
                onClick={() => void handleRemoveOcrPack()}
                title="Remove downloaded Vietnamese OCR models & managed Tesseract"
                className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-border-subtle bg-subtle px-2.5 text-xs font-medium text-ink-secondary transition-colors hover:border-danger/40 hover:bg-danger/10 hover:text-danger disabled:opacity-50"
              >
                {removingOcr ? (
                  <>
                    <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                    <span>Removing...</span>
                  </>
                ) : (
                  <>
                    <Trash className="h-3.5 w-3.5" />
                    <span>Remove</span>
                  </>
                )}
              </button>
            </div>
          ) : (
            <button
              type="button"
              data-testid="settings-install-ocr-btn"
              disabled={ocrStatus?.state === "installing"}
              onClick={() => void handleInstallOcrPack()}
              className={ACTION_BTN_CLASS}
            >
              {ocrStatus?.state === "installing" ? (
                <>
                  <CircleNotch className="h-3.5 w-3.5 animate-spin text-sky-text" />
                  <span className="tabular-nums">
                    {ocrStatus.progress !== null
                      ? `Installing (${Math.round(ocrStatus.progress)}%)`
                      : "Installing..."}
                  </span>
                </>
              ) : (
                <>
                  <DownloadSimple className="h-3.5 w-3.5 text-sky-text" />
                  <span>Install Vietnamese OCR</span>
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Keyboard Shortcuts Reference */}
      <div className="overflow-hidden rounded-xl border border-border-subtle bg-panel p-4">
        <div className="mb-3 flex items-center gap-2.5">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-sky-soft text-sky-text">
            <Keyboard className="h-4 w-4" weight="duotone" />
          </span>
          <div>
            <div className="text-[13px] font-medium text-ink">
              Keyboard Shortcuts Reference
            </div>
            <div className="text-xs text-ink-muted">
              Press <kbd className="rounded border border-border-subtle bg-recessed px-1 font-mono text-[11px] text-ink">?</kbd> anywhere in Dashboard to open this cheatsheet quickly.
            </div>
          </div>
        </div>
        <ShortcutsCheatsheet
          islandShortcut={status?.globalShortcut ?? "Alt+K"}
          captureShortcut={captureShortcut}
        />
      </div>

      {/* Smart Boost (Opt-in Background Optimizer) */}
      <div className="divide-y divide-border-subtle overflow-hidden rounded-xl border border-border-subtle bg-panel">
        <SwitchRow
          title="Smart Boost (automatic background RAM trim)"
          description="Automatically runs Zero-UAC PC Boost when RAM exceeds your threshold (30-minute cooldown, paused during fullscreen games & videos)."
          checked={smartBoostEnabled}
          onChange={() =>
            void onUpdateSmartBoost(!smartBoostEnabled, smartBoostThreshold)
          }
        />
        <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5">
          <div>
            <div className="text-[13px] font-medium text-ink">
              Smart Boost RAM threshold
            </div>
            <div className="mt-0.5 text-xs text-ink-muted">
              Trigger automatic boost once physical RAM reaches this percentage.
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            {[80, 85, 90].map((pct) => (
              <button
                key={pct}
                type="button"
                onClick={() => void onUpdateSmartBoost(smartBoostEnabled, pct)}
                className={`h-7 cursor-pointer rounded-lg border px-2.5 text-xs font-medium tabular-nums transition-colors ${
                  smartBoostThreshold === pct
                    ? "border-sky-accent bg-sky-soft text-sky-text"
                    : "border-border-subtle bg-recessed text-ink-secondary hover:border-border-strong hover:text-ink"
                }`}
              >
                {pct}%
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Downloads & Media */}
      <div className="divide-y divide-border-subtle overflow-hidden rounded-xl border border-border-subtle bg-panel">
        <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5">
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-medium text-ink">
              Default download folder
            </div>
            <div className="mt-0.5 truncate font-mono text-xs text-ink-muted">
              {bridge?.defaultDownloadDir ?? "~/Downloads"}
            </div>
          </div>
          <button
            type="button"
            onClick={() => void onPickDownloadFolder()}
            className={ACTION_BTN_CLASS}
          >
            <FolderOpen className="h-3.5 w-3.5 text-ink-secondary" />
            <span>Change Folder</span>
          </button>
        </div>

        <SwitchRow
          title="Auto-sort downloads into category folders (IDM style)"
          description="Automatically save files into Compressed, Programs, Documents, Music, Video, Images, or Other subfolders inside your download folder."
          checked={autoCategorize}
          onChange={() => void onToggleAutoCategorize()}
        />

        <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5">
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-medium text-ink">
              Max parallel connections
            </div>
            <div className="mt-0.5 text-xs text-ink-muted">
              16 maximizes throttled servers · 8 can run steadier on Gigabit
              fiber · 64 MB disk cache &amp; 4 MB split active.
            </div>
          </div>
          <div
            role="group"
            aria-label="Max parallel connections"
            className="flex items-center gap-1.5"
          >
            {[4, 8, 16].map((count) => (
              <button
                key={count}
                type="button"
                aria-pressed={downloadConnections === count}
                onClick={() => void onUpdateDownloadConnections(count)}
                className={`h-7 cursor-pointer rounded-lg border px-2.5 text-xs font-medium tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-accent ${
                  downloadConnections === count
                    ? "border-sky-accent bg-sky-soft text-sky-text"
                    : "border-border-subtle bg-recessed text-ink-secondary hover:border-border-strong hover:text-ink"
                }`}
              >
                {count}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5">
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-medium text-ink">
              FFmpeg binary (1080p/4K merging)
            </div>
            <div className="mt-0.5 text-xs text-ink-muted">
              {ffmpeg?.installed
                ? (ffmpeg.path ?? "FFmpeg ready for high-resolution video muxing.")
                : "Optional static FFmpeg binary downloaded on demand into %LocalAppData%\\kestrel\\bin."}
            </div>
          </div>
          {ffmpeg?.installed ? (
            <div className="flex shrink-0 items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-status-ready">
                <span className="h-1.5 w-1.5 rounded-full bg-status-ready-dot" />
                <span>
                  {ffmpeg.source === "system" ? "System PATH" : "Installed"}
                </span>
              </span>
              {ffmpeg.source === "managed" && (
                <button
                  type="button"
                  data-testid="settings-remove-ffmpeg-btn"
                  disabled={removingFfmpeg}
                  onClick={() => void handleRemoveFfmpeg()}
                  title="Remove Kestrel's managed FFmpeg binary"
                  className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-border-subtle bg-subtle px-2.5 text-xs font-medium text-ink-secondary transition-colors hover:border-danger/40 hover:bg-danger/10 hover:text-danger disabled:opacity-50"
                >
                  {removingFfmpeg ? (
                    <>
                      <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                      <span>Removing...</span>
                    </>
                  ) : (
                    <>
                      <Trash className="h-3.5 w-3.5" />
                      <span>Remove</span>
                    </>
                  )}
                </button>
              )}
            </div>
          ) : (
            <button
              type="button"
              onClick={() => void onInstallFfmpeg()}
              disabled={
                ffmpeg?.state === "downloading" ||
                ffmpeg?.state === "extracting"
              }
              className={ACTION_BTN_CLASS}
            >
              {ffmpeg?.state === "downloading" ||
              ffmpeg?.state === "extracting" ? (
                <>
                  <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                  <span>Installing...</span>
                </>
              ) : (
                <span>Install FFmpeg</span>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Updates & Runtime */}
      <div className="overflow-hidden rounded-xl border border-border-subtle bg-panel">
        <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5">
          <div>
            <div className="text-[13px] font-medium text-ink">
              Kestrel v{status?.appVersion ?? "0.1.5"}
            </div>
            <div className="mt-0.5 text-xs text-ink-muted">
              {updateInfo?.message ??
                `Running on ${status?.platform ?? "initializing"} · Closing Dashboard releases WebView2 RAM.`}
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              data-testid="settings-replay-onboarding-btn"
              onClick={onReplayOnboarding}
              className={ACTION_BTN_CLASS}
            >
              <Sparkle className="h-3.5 w-3.5 text-sky-text" weight="duotone" />
              <span>{t("settings.onboarding.replay")}</span>
            </button>
            <button
              type="button"
              onClick={() => void onCheckForUpdates()}
              disabled={checkingUpdate || installingUpdate}
              className={ACTION_BTN_CLASS}
            >
              {checkingUpdate ? (
                <>
                  <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                  <span>{t("titlebar.checking")}</span>
                </>
              ) : (
                <span>{t("settings.updates.checkAgain")}</span>
              )}
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
