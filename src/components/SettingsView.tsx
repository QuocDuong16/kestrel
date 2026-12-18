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
  const { lang, setLanguage, t, tx } = useI18n();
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
      message: tx(
        "Starting Vietnamese OCR installation...",
        "Đang bắt đầu cài gói OCR Tiếng Việt...",
      ),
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
      className="mx-auto flex w-full max-w-4xl flex-1 flex-col gap-4"
    >
      <header className="border-b border-border-subtle pb-3">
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
                  {t("settings.appearance.light")}
                </span>
                <span className="block text-[11px] text-ink-muted">
                  {tx("Lavender canvas · Indigo ink", "Nền oải hương · Chữ chàm sâu")}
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
                  {t("settings.appearance.dark")}
                </span>
                <span className="block text-[11px] text-ink-muted">
                  {tx("Deep slate · Sky & sunset", "Nền tối sâu · Xanh trời & hoàng hôn")}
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
              {t("settings.islandTheme.title")}
            </div>
            <div className="mt-0.5 text-xs text-ink-muted">
              {t("settings.islandTheme.desc")}
            </div>
          </div>
          <div
            role="group"
            aria-label="Dynamic Island theme"
            className="flex items-center gap-1.5"
          >
            {(
              [
                { id: "follow", label: tx("Follow App", "Theo ứng dụng") },
                { id: "light", label: tx("Always Light", "Luôn sáng") },
                { id: "dark", label: tx("Always Dark", "Luôn tối") },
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
              {t("settings.islandDock.title")}
            </div>
            <div className="mt-0.5 text-xs text-ink-muted">
              {t("settings.islandDock.desc")}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: "top", label: t("onboarding.step1.dockTop") },
                { id: "left", label: t("onboarding.step1.dockLeft") },
                { id: "right", label: t("onboarding.step1.dockRight") },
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
                <span>{tx("Reset", "Đặt lại")}</span>
              </button>
            )}
          </div>
        </div>
        <SwitchRow
          title={t("settings.autostart.title")}
          description={t("settings.autostart.desc")}
          checked={Boolean(status?.autostartEnabled)}
          onChange={() => void onToggleAutostart()}
        />
        <SwitchRow
          title={t("settings.autohide.title")}
          description={t("settings.autohide.desc")}
          checked={Boolean(status?.autoHideWhenIdle)}
          onChange={() => void onToggleAutoHide()}
        />
        <div className="flex items-center justify-between gap-4 px-4 py-3.5">
          <div>
            <div className="text-[13px] font-medium text-ink">
              {tx("Island global hotkey", "Phím tắt toàn cục Dynamic Island")}
            </div>
            <div className="mt-0.5 text-xs text-ink-muted">
              {tx(
                "Toggle the Dynamic Island from any desktop application.",
                "Bật hoặc mở rộng Dynamic Island từ bất kỳ ứng dụng nào trên Windows.",
              )}
            </div>
          </div>
          <kbd className="rounded-lg border border-border-subtle bg-recessed px-2.5 py-1 font-mono text-xs text-ink">
            {status?.globalShortcut ?? "Alt+K"}
          </kbd>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5">
          <div>
            <div className="text-[13px] font-medium text-ink">
              {t("settings.capture.title")}
            </div>
            <div className="mt-0.5 text-xs text-ink-muted">
              {t("settings.capture.desc")}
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
              {t("settings.capture.folder")}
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
            <span>{t("settings.capture.changeFolder")}</span>
          </button>
        </div>
        <div
          data-testid="settings-ocr-pack-row"
          className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5"
        >
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 text-[13px] font-medium text-ink">
              <Scan className="h-3.5 w-3.5 text-sky-text" weight="bold" />
              <span>{t("settings.ocr.title")}</span>
            </div>
            <div className="mt-0.5 text-xs text-ink-muted">
              {ocrError ? (
                <span className="text-status-error">{ocrError}</span>
              ) : ocrStatus?.state === "installing" ? (
                <span className="tabular-nums text-sky-text">
                  {ocrStatus.message ??
                    tx("Installing Vietnamese OCR pack...", "Đang cài đặt gói OCR Tiếng Việt...")}
                </span>
              ) : ocrStatus?.vietnameseReady ? (
                tx(
                  "Ready for Capture OCR (O) with full Vietnamese and English text recognition.",
                  "Sẵn sàng cho Capture OCR (O), nhận diện chuẩn xác cả tiếng Việt có dấu và tiếng Anh.",
                )
              ) : (
                tx(
                  "Windows built-in OCR only reads English. Install the offline Vietnamese OCR pack (~32 MB) for accurate diacritics.",
                  "OCR mặc định của Windows chỉ đọc được tiếng Anh. Cài gói OCR ngoại tuyến (~32 MB) để nhận diện tiếng Việt có dấu chính xác.",
                )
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
                <span>{t("settings.ocr.ready")}</span>
              </span>
              <button
                type="button"
                data-testid="settings-remove-ocr-btn"
                disabled={removingOcr}
                onClick={() => void handleRemoveOcrPack()}
                title={tx(
                  "Remove downloaded Vietnamese OCR models & Tesseract",
                  "Xóa mô hình OCR Tiếng Việt đã tải và gỡ Tesseract",
                )}
                className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-border-subtle bg-subtle px-2.5 text-xs font-medium text-ink-secondary transition-colors hover:border-status-error-border hover:bg-status-error-soft hover:text-status-error disabled:opacity-50"
              >
                {removingOcr ? (
                  <>
                    <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                    <span>{t("settings.ocr.removing")}</span>
                  </>
                ) : (
                  <>
                    <Trash className="h-3.5 w-3.5" />
                    <span>{t("settings.ocr.remove")}</span>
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
                      ? tx(
                          `Installing (${Math.round(ocrStatus.progress)}%)`,
                          `Đang cài (${Math.round(ocrStatus.progress)}%)`,
                        )
                      : tx("Installing...", "Đang cài...")}
                  </span>
                </>
              ) : (
                <>
                  <DownloadSimple className="h-3.5 w-3.5 text-sky-text" />
                  <span>{t("settings.ocr.install")}</span>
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
              {t("settings.shortcuts.title")}
            </div>
            <div className="text-xs text-ink-muted">
              {t("settings.shortcuts.hint")}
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
          title={t("settings.smartBoost.title")}
          description={t("settings.smartBoost.desc")}
          checked={smartBoostEnabled}
          onChange={() =>
            void onUpdateSmartBoost(!smartBoostEnabled, smartBoostThreshold)
          }
        />
        <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5">
          <div>
            <div className="text-[13px] font-medium text-ink">
              {t("settings.smartBoost.threshold")}
            </div>
            <div className="mt-0.5 text-xs text-ink-muted">
              {t("settings.smartBoost.thresholdDesc")}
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
              {t("settings.downloads.folder")}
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
            <span>{t("settings.capture.changeFolder")}</span>
          </button>
        </div>

        <SwitchRow
          title={t("settings.downloads.autoCategorize")}
          description={t("settings.downloads.autoCategorizeDesc")}
          checked={autoCategorize}
          onChange={() => void onToggleAutoCategorize()}
        />

        <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5">
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-medium text-ink">
              {t("settings.downloads.connections")}
            </div>
            <div className="mt-0.5 text-xs text-ink-muted">
              {tx(
                "16 maximizes throttled servers · 8 runs steadier on Gigabit fiber.",
                "16 luồng tối đa tốc độ máy chủ giới hạn băng thông · 8 luồng ổn định trên cáp quang Gigabit.",
              )}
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
              {t("settings.downloads.ffmpeg")}
            </div>
            <div className="mt-0.5 text-xs text-ink-muted">
              {ffmpeg?.installed
                ? (ffmpeg.path ??
                  tx(
                    "FFmpeg ready for high-resolution video muxing & screen recording.",
                    "FFmpeg sẵn sàng cho ghép video 4K và quay màn hình GIF/MP4.",
                  ))
                : tx(
                    "Optional static FFmpeg binary downloaded on demand into %LocalAppData%\\kestrel\\bin.",
                    "Công cụ FFmpeg tùy chọn được tải theo yêu cầu vào %LocalAppData%\\kestrel\\bin.",
                  )}
            </div>
          </div>
          {ffmpeg?.installed ? (
            <div className="flex shrink-0 items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-status-ready">
                <span className="h-1.5 w-1.5 rounded-full bg-status-ready-dot" />
                <span>
                  {ffmpeg.source === "system"
                    ? t("settings.downloads.ffmpegSystem")
                    : t("settings.downloads.ffmpegInstalled")}
                </span>
              </span>
              {ffmpeg.source === "managed" && (
                <button
                  type="button"
                  data-testid="settings-remove-ffmpeg-btn"
                  disabled={removingFfmpeg}
                  onClick={() => void handleRemoveFfmpeg()}
                  title={tx(
                    "Remove Kestrel's managed FFmpeg binary",
                    "Xóa file FFmpeg do Kestrel tải về",
                  )}
                  className="inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-border-subtle bg-subtle px-2.5 text-xs font-medium text-ink-secondary transition-colors hover:border-status-error-border hover:bg-status-error-soft hover:text-status-error disabled:opacity-50"
                >
                  {removingFfmpeg ? (
                    <>
                      <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                      <span>{t("settings.ocr.removing")}</span>
                    </>
                  ) : (
                    <>
                      <Trash className="h-3.5 w-3.5" />
                      <span>{t("settings.ocr.remove")}</span>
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
                  <span>{tx("Installing...", "Đang cài...")}</span>
                </>
              ) : (
                <span>{t("settings.downloads.ffmpegInstall")}</span>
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
                tx(
                  `Running on ${status?.platform ?? "initializing"} · Closing Dashboard releases WebView2 RAM.`,
                  `Đang chạy trên ${status?.platform ?? "khởi tạo"} · Đóng Dashboard sẽ giải phóng toàn bộ RAM WebView2.`,
                )}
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
