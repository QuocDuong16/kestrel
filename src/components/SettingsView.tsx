import {
  CheckCircle,
  CircleNotch,
  CrosshairSimple,
  DownloadSimple,
  FolderOpen,
  Globe,
  Keyboard,
  Monitor,
  Moon,
  Scan,
  Sparkle,
  Sun,
  Trash,
  WarningCircle,
} from "@phosphor-icons/react";
import { useEffect, useState, type ReactNode } from "react";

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
  onToggleContextMenuTrace?: () => Promise<void>;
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

/* ------------------------------------------------------------------ */
/* Shared primitives                                                   */
/* ------------------------------------------------------------------ */

interface SwitchRowProps {
  title: string;
  description: string;
  checked: boolean;
  disabled?: boolean;
  onChange: () => void;
}

function SwitchRow({
  title,
  description,
  checked,
  disabled = false,
  onChange,
}: SwitchRowProps) {
  return (
    <label
      className={`flex items-center justify-between gap-4 px-4 py-3.5 transition-colors ${
        disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer hover:bg-row-hover"
      }`}
    >
      <div className="min-w-0">
        <div className="text-[13px] font-medium text-ink">{title}</div>
        <div className="mt-0.5 text-xs text-ink-muted">{description}</div>
      </div>
      <span className="relative inline-flex h-5 w-9 shrink-0 items-center">
        <input
          type="checkbox"
          role="switch"
          aria-checked={checked}
          aria-label={title}
          checked={checked}
          disabled={disabled}
          onChange={onChange}
          className="peer sr-only"
        />
        <span
          aria-hidden="true"
          className="h-5 w-9 rounded-full bg-track transition-colors peer-checked:bg-sky-accent peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-sky-accent peer-disabled:opacity-50"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute left-0.5 h-4 w-4 rounded-full bg-panel shadow-xs transition-transform peer-checked:translate-x-4"
        />
      </span>
    </label>
  );
}

interface SegmentOption<T extends string> {
  id: T;
  label: string;
  icon?: ReactNode;
  mono?: boolean;
  title?: string;
}

interface SegmentedControlProps<T extends string> {
  ariaLabel: string;
  value: T;
  options: readonly SegmentOption<T>[];
  onChange: (id: T) => void;
  size?: "sm" | "md";
}

/** One segmented-control primitive shared by every choice row in Settings. */
function SegmentedControl<T extends string>({
  ariaLabel,
  value,
  options,
  onChange,
  size = "sm",
}: SegmentedControlProps<T>) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className="inline-flex flex-wrap items-center gap-1.5"
    >
      {options.map((opt) => {
        const active = value === opt.id;
        return (
          <button
            key={opt.id}
            type="button"
            aria-pressed={active}
            title={opt.title}
            onClick={() => onChange(opt.id)}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-accent ${
              size === "md" ? "h-8 px-3 text-xs" : "h-7 px-2.5 text-xs"
            } ${opt.mono ? "font-mono" : ""} ${
              active
                ? "border-sky-accent bg-sky-soft text-sky-text"
                : "border-border-subtle bg-recessed text-ink-secondary hover:border-border-strong hover:text-ink"
            }`}
          >
            {opt.icon}
            <span>{opt.label}</span>
          </button>
        );
      })}
    </div>
  );
}

interface SectionProps {
  id: string;
  title: string;
  description: string;
  icon: ReactNode;
  children: ReactNode;
}

function Section({ id, title, description, icon, children }: SectionProps) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-heading`}
      className="scroll-mt-4 divide-y divide-border-subtle overflow-hidden rounded-xl border border-border-subtle bg-panel"
    >
      <header className="flex items-start gap-2.5 bg-panel-alt px-4 py-2.5">
        <span className="mt-px shrink-0 text-sky-text">{icon}</span>
        <div className="min-w-0">
          <h3
            id={`${id}-heading`}
            className="text-[12.5px] font-semibold tracking-tight text-ink"
          >
            {title}
          </h3>
          <p className="mt-0.5 text-[11.5px] text-ink-muted">{description}</p>
        </div>
      </header>
      {children}
    </section>
  );
}

function Row({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5">
      {children}
    </div>
  );
}

function RowText({ title, description }: { title: string; description: ReactNode }) {
  return (
    <div className="min-w-0 flex-1">
      <div className="text-[13px] font-medium text-ink">{title}</div>
      <div className="mt-0.5 text-xs text-ink-muted">{description}</div>
    </div>
  );
}

const ACTION_BTN_CLASS =
  "inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-border-subtle bg-subtle px-3 text-xs font-medium text-ink transition-colors hover:border-border-strong hover:bg-subtle-hover focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-accent disabled:cursor-not-allowed disabled:opacity-50";

const DANGER_BTN_CLASS =
  "inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-border-subtle bg-subtle px-2.5 text-xs font-medium text-ink-secondary transition-colors hover:border-status-error-border hover:bg-status-error-soft hover:text-status-error focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-accent disabled:cursor-not-allowed disabled:opacity-50";

const SECTIONS = [
  { id: "settings-appearance", key: "settings.nav.appearance", icon: <Sun className="h-3.5 w-3.5" weight="duotone" /> },
  { id: "settings-island", key: "settings.nav.island", icon: <Monitor className="h-3.5 w-3.5" weight="duotone" /> },
  { id: "settings-capture", key: "settings.nav.capture", icon: <Scan className="h-3.5 w-3.5" weight="duotone" /> },
  { id: "settings-performance", key: "settings.nav.performance", icon: <Sparkle className="h-3.5 w-3.5" weight="duotone" /> },
  { id: "settings-downloads", key: "settings.nav.downloads", icon: <DownloadSimple className="h-3.5 w-3.5" weight="duotone" /> },
  { id: "settings-components", key: "settings.nav.components", icon: <FolderOpen className="h-3.5 w-3.5" weight="duotone" /> },
  { id: "settings-shortcuts", key: "settings.nav.shortcuts", icon: <Keyboard className="h-3.5 w-3.5" weight="duotone" /> },
  { id: "settings-help", key: "settings.nav.help", icon: <Globe className="h-3.5 w-3.5" weight="duotone" /> },
] as const;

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
  onToggleContextMenuTrace,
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
  const contextMenuTraceEnabled = appSettings?.contextMenuTraceEnabled ?? true;
  const smartBoostThreshold = appSettings?.smartBoostThresholdPercent ?? 85;
  const downloadConnections = appSettings?.downloadConnections ?? 16;
  const autoCategorize = appSettings?.autoCategorizeDownloads ?? true;
  const islandTheme: IslandThemeMode = appSettings?.islandTheme ?? "follow";
  const islandDock: IslandDock = appSettings?.islandPosition?.dock ?? "top";
  const captureShortcut = appSettings?.captureShortcut ?? "Alt+S";
  const islandShortcut = status?.globalShortcut ?? "Alt+K";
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

  const ffmpegInstalling =
    ffmpeg?.state === "downloading" || ffmpeg?.state === "extracting";
  const ocrInstalling = ocrStatus?.state === "installing";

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
        {/* Quick navigation: jump straight to a section instead of scrolling */}
        <nav
          aria-label={tx("Settings sections", "Các mục cài đặt")}
          className="mt-2.5 flex flex-wrap gap-1.5"
        >
          {SECTIONS.map((sec) => (
            <a
              key={sec.id}
              href={`#${sec.id}`}
              className="inline-flex h-6.5 items-center gap-1.5 rounded-full border border-border-subtle bg-panel px-2.5 text-[11px] font-medium text-ink-secondary transition-colors hover:border-sky-accent hover:text-sky-text focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-accent"
            >
              {sec.icon}
              {t(sec.key)}
            </a>
          ))}
        </nav>
      </header>

      {/* ---------------------------------------------------------------- */}
      <Section
        id="settings-appearance"
        title={t("settings.nav.appearance")}
        description={t("settings.section.appearance.desc")}
        icon={<Sun className="h-4 w-4" weight="duotone" />}
      >
        <Row>
          <RowText
            title={t("settings.language.title")}
            description={t("settings.language.desc")}
          />
          <SegmentedControl
            ariaLabel="Interface language"
            value={lang}
            size="md"
            options={[
              { id: "en", label: "English" },
              { id: "vi", label: "Tiếng Việt" },
            ]}
            onChange={(id) => void setLanguage(id)}
          />
        </Row>

        <div className="px-4 py-3.5">
          <div className="text-[13px] font-medium text-ink">
            {t("settings.appearance.title")}
          </div>
          <div className="mt-0.5 text-xs text-ink-muted">
            {t("settings.appearance.desc")}
          </div>

          <div
            role="group"
            aria-label="Theme mode"
            className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2"
          >
            {(
              [
                {
                  id: "light",
                  icon: <Sun className="h-4 w-4" weight="duotone" />,
                  iconClass: "border-border-subtle bg-panel-alt text-ink",
                  title: t("settings.appearance.light"),
                  sub: tx("Lavender canvas · Indigo ink", "Nền oải hương · Chữ chàm sâu"),
                  swatches: [
                    "bg-panel-alt ring-1 ring-border-subtle",
                    "bg-sky-accent",
                    "bg-sunset-accent",
                  ],
                },
                {
                  id: "dark",
                  icon: <Moon className="h-4 w-4" weight="duotone" />,
                  iconClass: "border-border-strong bg-recessed text-sky-text",
                  title: t("settings.appearance.dark"),
                  sub: tx("Deep slate · Sky & sunset", "Nền tối sâu · Xanh trời & hoàng hôn"),
                  swatches: [
                    "bg-recessed ring-1 ring-border-strong",
                    "bg-sky-accent",
                    "bg-sunset-accent",
                  ],
                },
              ] as const
            ).map((opt) => {
              const active = theme === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onSelectTheme(opt.id)}
                  className={`relative flex cursor-pointer items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-accent ${
                    active
                      ? "border-sky-accent bg-sky-soft text-ink"
                      : "border-border-subtle bg-recessed text-ink-secondary hover:border-border-strong hover:text-ink"
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <span
                      className={`flex h-8 w-8 items-center justify-center rounded-lg border ${opt.iconClass}`}
                    >
                      {opt.icon}
                    </span>
                    <span>
                      <span className="block text-xs font-semibold text-ink">
                        {opt.title}
                      </span>
                      <span className="block text-[11px] text-ink-muted">
                        {opt.sub}
                      </span>
                    </span>
                  </span>
                  <span className="flex items-center gap-1" aria-hidden="true">
                    {active && (
                      <CheckCircle className="mr-0.5 h-3.5 w-3.5 text-sky-text" weight="fill" />
                    )}
                    {opt.swatches.map((cls, i) => (
                      <span key={i} className={`h-2.5 w-2.5 rounded-full ${cls}`} />
                    ))}
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        <Row>
          <RowText
            title={t("settings.islandTheme.title")}
            description={t("settings.islandTheme.desc")}
          />
          <SegmentedControl
            ariaLabel="Dynamic Island theme"
            value={islandTheme}
            options={[
              { id: "follow", label: tx("Follow App", "Theo ứng dụng") },
              { id: "light", label: tx("Always Light", "Luôn sáng") },
              { id: "dark", label: tx("Always Dark", "Luôn tối") },
            ]}
            onChange={(id) => void onSelectIslandTheme(id)}
          />
        </Row>
      </Section>

      {/* ---------------------------------------------------------------- */}
      <Section
        id="settings-island"
        title={t("settings.nav.island")}
        description={t("settings.section.island.desc")}
        icon={<Monitor className="h-4 w-4" weight="duotone" />}
      >
        <Row>
          <RowText
            title={t("settings.islandDock.title")}
            description={
              islandDock === "floating"
                ? t("settings.islandDock.floatingHint")
                : t("settings.islandDock.desc")
            }
          />
          <div className="flex flex-wrap items-center gap-1.5">
            {islandDock === "floating" && (
              <span
                data-testid="settings-island-dock-floating"
                className="inline-flex h-7 items-center gap-1 rounded-lg border border-sky-accent bg-sky-soft px-2.5 text-xs font-medium text-sky-text"
              >
                <CrosshairSimple className="h-3.5 w-3.5" />
                <span>{t("settings.islandDock.floating")}</span>
              </span>
            )}
            <SegmentedControl
              ariaLabel="Dynamic Island dock"
              value={islandDock}
              options={[
                { id: "top", label: t("onboarding.step1.dockTop") },
                { id: "left", label: t("onboarding.step1.dockLeft") },
                { id: "right", label: t("onboarding.step1.dockRight") },
              ]}
              onChange={(id) => void onSelectIslandDock(id)}
            />
            {islandDock !== "top" && (
              <button
                type="button"
                onClick={() => void onResetIslandPosition()}
                className={ACTION_BTN_CLASS}
              >
                <CrosshairSimple className="h-3.5 w-3.5" />
                <span>{t("settings.islandDock.reset")}</span>
              </button>
            )}
          </div>
        </Row>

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
        {onToggleContextMenuTrace && (
          <SwitchRow
            title={tx(
              "Windows right-click menu (Install & Trace)",
              "Menu chuột phải Windows (Cài & Theo dõi)",
            )}
            description={tx(
              "Adds 'Install & Trace with Kestrel' to .exe and .msi files in File Explorer (under App extensions / Show more options on Windows 11, zero UAC).",
              "Thêm mục 'Cài & Theo dõi bằng Kestrel' khi chuột phải vào tệp .exe và .msi trong File Explorer (nằm trong App extensions / Show more options trên Windows 11, không cần UAC).",
            )}
            checked={contextMenuTraceEnabled}
            onChange={() => void onToggleContextMenuTrace()}
          />
        )}

        <Row>
          <RowText
            title={t("settings.hotkeyRow")}
            description={t("settings.hotkeyRowDesc")}
          />
          <div className="flex flex-wrap items-center gap-1.5">
            <kbd className="rounded-lg border border-border-subtle bg-recessed px-2.5 py-1 font-mono text-xs text-ink">
              {islandShortcut}
            </kbd>
            <kbd className="rounded-lg border border-border-subtle bg-recessed px-2.5 py-1 font-mono text-xs text-ink">
              {captureShortcut}
            </kbd>
            <a
              href="#settings-shortcuts"
              className="inline-flex h-7 items-center gap-1 rounded-lg px-1.5 text-[11.5px] font-medium text-sky-text transition-colors hover:bg-sky-soft focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-accent"
            >
              {t("settings.shortcuts.open")}
            </a>
          </div>
        </Row>
      </Section>

      {/* ---------------------------------------------------------------- */}
      <Section
        id="settings-capture"
        title={t("settings.nav.capture")}
        description={t("settings.section.capture.desc")}
        icon={<Scan className="h-4 w-4" weight="duotone" />}
      >
        <Row>
          <RowText
            title={t("settings.capture.title")}
            description={t("settings.capture.desc")}
          />
          <SegmentedControl
            ariaLabel="Capture hotkey"
            value={captureShortcut}
            options={(
              ["Alt+S", "Ctrl+Shift+S", "PrintScreen"] as const
            ).map((combo) => ({ id: combo, label: combo, mono: true }))}
            onChange={(combo) => void onSelectCaptureShortcut(combo)}
          />
        </Row>
        <Row>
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
        </Row>
      </Section>

      {/* ---------------------------------------------------------------- */}
      <Section
        id="settings-performance"
        title={t("settings.nav.performance")}
        description={t("settings.section.performance.desc")}
        icon={<Sparkle className="h-4 w-4" weight="duotone" />}
      >
        <SwitchRow
          title={t("settings.smartBoost.title")}
          description={t("settings.smartBoost.desc")}
          checked={smartBoostEnabled}
          onChange={() =>
            void onUpdateSmartBoost(!smartBoostEnabled, smartBoostThreshold)
          }
        />
        <Row>
          <RowText
            title={t("settings.smartBoost.threshold")}
            description={t("settings.smartBoost.thresholdDesc")}
          />
          <SegmentedControl
            ariaLabel="Smart Boost RAM threshold"
            value={String(smartBoostThreshold)}
            options={[80, 85, 90].map((pct) => ({
              id: String(pct),
              label: `${pct}%`,
            }))}
            onChange={(pct) =>
              void onUpdateSmartBoost(smartBoostEnabled, Number(pct))
            }
          />
        </Row>
      </Section>

      {/* ---------------------------------------------------------------- */}
      <Section
        id="settings-downloads"
        title={t("settings.nav.downloads")}
        description={t("settings.section.downloads.desc")}
        icon={<DownloadSimple className="h-4 w-4" weight="duotone" />}
      >
        <Row>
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
        </Row>

        <SwitchRow
          title={t("settings.downloads.autoCategorize")}
          description={t("settings.downloads.autoCategorizeDesc")}
          checked={autoCategorize}
          onChange={() => void onToggleAutoCategorize()}
        />

        <Row>
          <RowText
            title={t("settings.downloads.connections")}
            description={tx(
              "16 maximizes throttled servers · 8 runs steadier on Gigabit fiber.",
              "16 luồng tối đa tốc độ máy chủ giới hạn băng thông · 8 luồng ổn định trên cáp quang Gigabit.",
            )}
          />
          <SegmentedControl
            ariaLabel="Max parallel connections"
            value={String(downloadConnections)}
            options={[4, 8, 16].map((count) => ({
              id: String(count),
              label: String(count),
            }))}
            onChange={(count) =>
              void onUpdateDownloadConnections(Number(count))
            }
          />
        </Row>
      </Section>

      {/* ---------------------------------------------------------------- */}
      <Section
        id="settings-components"
        title={t("settings.nav.components")}
        description={t("settings.section.components.desc")}
        icon={<FolderOpen className="h-4 w-4" weight="duotone" />}
      >
        {/* FFmpeg */}
        <div className="px-4 py-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <RowText
              title={t("settings.downloads.ffmpeg")}
              description={
                ffmpeg?.installed
                  ? (ffmpeg.path ?? t("settings.components.ffmpegDesc"))
                  : t("settings.components.ffmpegDesc")
              }
            />
            {ffmpeg?.installed ? (
              <span className="flex shrink-0 items-center gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-status-ready">
                  <span className="h-1.5 w-1.5 rounded-full bg-status-ready-dot" />
                  <span>
                    {ffmpeg.source === "system"
                      ? t("settings.downloads.ffmpegSystem")
                      : t("settings.components.ready")}
                  </span>
                </span>
                {ffmpeg.source === "managed" && (
                  <button
                    type="button"
                    data-testid="settings-remove-ffmpeg-btn"
                    disabled={removingFfmpeg}
                    onClick={() => void handleRemoveFfmpeg()}
                    className={DANGER_BTN_CLASS}
                  >
                    {removingFfmpeg ? (
                      <>
                        <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                        <span>{t("settings.ocr.removing")}</span>
                      </>
                    ) : (
                      <>
                        <Trash className="h-3.5 w-3.5" />
                        <span>{t("settings.components.remove")}</span>
                      </>
                    )}
                  </button>
                )}
              </span>
            ) : (
              <button
                type="button"
                onClick={() => void onInstallFfmpeg()}
                disabled={ffmpegInstalling}
                className={ACTION_BTN_CLASS}
              >
                {ffmpegInstalling ? (
                  <>
                    <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                    <span className="tabular-nums">
                      {ffmpeg?.state === "extracting"
                        ? tx("Extracting...", "Đang giải nén...")
                        : `${Math.round(ffmpeg?.progress ?? 0)}%`}
                    </span>
                  </>
                ) : (
                  <>
                    <DownloadSimple className="h-3.5 w-3.5 text-sky-text" />
                    <span>{t("settings.components.install")}</span>
                  </>
                )}
              </button>
            )}
          </div>
          {ffmpegInstalling && (
            <div
              role="progressbar"
              aria-label="FFmpeg installation progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={
                ffmpeg?.progress !== null && ffmpeg?.progress !== undefined
                  ? Math.round(ffmpeg.progress)
                  : undefined
              }
              className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-track"
            >
              <div
                className="h-full rounded-full bg-sky-accent transition-[width] duration-300"
                style={{ width: `${Math.max(6, ffmpeg?.progress ?? 6)}%` }}
              />
            </div>
          )}
        </div>

        {/* OCR pack */}
        <div data-testid="settings-ocr-pack-row" className="px-4 py-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 text-[13px] font-medium text-ink">
                <Scan className="h-3.5 w-3.5 text-sky-text" weight="bold" />
                <span>{t("settings.ocr.title")}</span>
              </div>
              <div className="mt-0.5 text-xs text-ink-muted">
                {ocrError ? (
                  <span className="inline-flex items-center gap-1 text-status-error">
                    <WarningCircle className="h-3 w-3" />
                    {ocrError}
                  </span>
                ) : ocrInstalling ? (
                  <span className="tabular-nums text-sky-text">
                    {ocrStatus?.message ?? t("settings.components.installing")}
                  </span>
                ) : ocrStatus?.vietnameseReady ? (
                  tx(
                    "Ready for Capture OCR (O) with full Vietnamese and English text recognition.",
                    "Sẵn sàng cho Capture OCR (O), nhận diện chuẩn xác cả tiếng Việt có dấu và tiếng Anh.",
                  )
                ) : (
                  <span>
                    {t("settings.components.ocrDesc")}{" "}
                    {tx("(~32 MB)", "(~32 MB)")}
                  </span>
                )}
              </div>
            </div>

            {ocrStatus?.vietnameseReady ? (
              <span className="flex shrink-0 items-center gap-2">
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
                  className={DANGER_BTN_CLASS}
                >
                  {removingOcr ? (
                    <>
                      <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                      <span>{t("settings.ocr.removing")}</span>
                    </>
                  ) : (
                    <>
                      <Trash className="h-3.5 w-3.5" />
                      <span>{t("settings.components.remove")}</span>
                    </>
                  )}
                </button>
              </span>
            ) : (
              <button
                type="button"
                data-testid="settings-install-ocr-btn"
                disabled={ocrInstalling}
                onClick={() => void handleInstallOcrPack()}
                className={ACTION_BTN_CLASS}
              >
                {ocrInstalling ? (
                  <>
                    <CircleNotch className="h-3.5 w-3.5 animate-spin text-sky-text" />
                    <span className="tabular-nums">
                      {ocrStatus?.progress !== null &&
                      ocrStatus?.progress !== undefined
                        ? tx(
                            `Installing (${Math.round(ocrStatus.progress)}%)`,
                            `Đang cài (${Math.round(ocrStatus.progress)}%)`,
                          )
                        : t("settings.components.installing")}
                    </span>
                  </>
                ) : (
                  <>
                    <DownloadSimple className="h-3.5 w-3.5 text-sky-text" />
                    <span>{t("settings.components.install")}</span>
                  </>
                )}
              </button>
            )}
          </div>
          {ocrInstalling && (
            <div
              role="progressbar"
              aria-label="OCR pack installation progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={
                ocrStatus?.progress !== null && ocrStatus?.progress !== undefined
                  ? Math.round(ocrStatus.progress)
                  : undefined
              }
              className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-track"
            >
              <div
                className="h-full rounded-full bg-sky-accent transition-[width] duration-300"
                style={{ width: `${Math.max(6, ocrStatus?.progress ?? 6)}%` }}
              />
            </div>
          )}
        </div>
      </Section>

      {/* ---------------------------------------------------------------- */}
      <Section
        id="settings-shortcuts"
        title={t("settings.nav.shortcuts")}
        description={t("settings.shortcuts.hint")}
        icon={<Keyboard className="h-4 w-4" weight="duotone" />}
      >
        <div className="px-4 py-3.5">
          <ShortcutsCheatsheet
            islandShortcut={islandShortcut}
            captureShortcut={captureShortcut}
          />
        </div>
      </Section>

      {/* ---------------------------------------------------------------- */}
      <Section
        id="settings-help"
        title={t("settings.nav.help")}
        description={t("settings.section.help.desc")}
        icon={<Globe className="h-4 w-4" weight="duotone" />}
      >
        <Row>
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-medium text-ink">
              Kestrel v{status?.appVersion ?? __APP_VERSION__}
            </div>
            <div className="mt-0.5 text-xs text-ink-muted">
              {updateInfo?.message ??
                t("settings.version.platform").replace(
                  "{platform}",
                  status?.platform ?? tx("initializing", "khởi tạo"),
                )}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={onReplayOnboarding} className={ACTION_BTN_CLASS}>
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
        </Row>
      </Section>
    </section>
  );
}
