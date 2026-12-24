import {
  ArrowLeft,
  ArrowRight,
  Camera,
  CheckCircle,
  CircleNotch,
  DownloadSimple,
  Globe,
  Lightning,
  Moon,
  PuzzlePiece,
  Scan,
  Sparkle,
  Sun,
  VideoCamera,
  X,
} from "@phosphor-icons/react";
import { useEffect, useState } from "react";

import { useI18n } from "../lib/i18n";
import {
  getOcrPackStatus,
  installVietnameseOcrPack,
  onOcrPackStatus,
  type FfmpegStatus,
  type IslandDock,
  type KestrelTheme,
  type OcrPackStatus,
} from "../lib/tauri";
import { KestrelMark } from "./KestrelMark";

interface OnboardingModalProps {
  open: boolean;
  theme: KestrelTheme;
  islandDock: IslandDock;
  islandShortcut: string;
  captureShortcut: string;
  ffmpeg: FfmpegStatus | null;
  onSelectTheme: (theme: KestrelTheme) => void;
  onSelectIslandDock: (dock: IslandDock) => Promise<void>;
  onInstallFfmpeg: () => Promise<void>;
  onDownloadExtension: () => Promise<void>;
  onComplete: () => Promise<void>;
}

export function OnboardingModal({
  open,
  theme,
  islandDock,
  islandShortcut,
  captureShortcut,
  ffmpeg,
  onSelectTheme,
  onSelectIslandDock,
  onInstallFfmpeg,
  onDownloadExtension,
  onComplete,
}: OnboardingModalProps) {
  const { lang, setLanguage, t, tx } = useI18n();
  const [step, setStep] = useState<0 | 1 | 2>(0);
  const [ocrStatus, setOcrStatus] = useState<OcrPackStatus | null>(null);
  const [completing, setCompleting] = useState(false);

  useEffect(() => {
    if (!open) return;
    let active = true;
    void getOcrPackStatus()
      .then((st) => {
        if (active) setOcrStatus(st);
      })
      .catch(() => {});

    let unlisten: (() => void) | null = null;
    void onOcrPackStatus((st) => {
      if (active) setOcrStatus(st);
    }).then((fn) => {
      unlisten = fn;
    });

    return () => {
      active = false;
      unlisten?.();
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !completing) {
        event.preventDefault();
        setCompleting(true);
        void onComplete()
          .then(() => setStep(0))
          .finally(() => setCompleting(false));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, completing, onComplete]);

  if (!open) return null;

  const handleFinish = async () => {
    setCompleting(true);
    try {
      await onComplete();
      setStep(0);
    } finally {
      setCompleting(false);
    }
  };

  const handleInstallOcr = () => {
    setOcrStatus((prev) => ({
      state: "installing",
      vietnameseReady: false,
      activeEngine: prev?.activeEngine ?? "windows-ocr",
      progress: 5,
      message: "Starting...",
      tesseractPath: prev?.tesseractPath ?? null,
    }));
    void installVietnameseOcrPack()
      .then((next) => setOcrStatus(next))
      .catch(() => {
        setOcrStatus((prev) =>
          prev ? { ...prev, state: "error", progress: null } : null,
        );
      });
  };

  const ffmpegInstalling =
    ffmpeg?.state === "downloading" || ffmpeg?.state === "extracting";

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="onboarding-title"
      data-testid="onboarding-modal"
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: "var(--backdrop-scrim)" }}
    >
      <div className="flex max-h-[calc(100vh-2rem)] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-border-subtle bg-panel text-ink shadow-2xl">
        {/* Top bar: brand badge + step indicator + skip */}
        <div className="flex items-center justify-between border-b border-border-subtle bg-chrome px-5 py-3.5">
          <div className="flex items-center gap-2">
            <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-sky-soft text-sky-text">
              <KestrelMark className="h-3.5 w-3.5" />
            </span>
            <span className="text-xs font-semibold text-ink">
              {t("onboarding.badge")}
            </span>
          </div>

          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1.5" aria-label="Setup progress">
              {[0, 1, 2].map((idx) => (
                <span
                  key={idx}
                  className={`h-1.5 rounded-full transition-all ${
                    step === idx
                      ? "w-5 bg-sky-accent"
                      : idx < step
                        ? "w-2 bg-status-ready-dot"
                        : "w-2 bg-border-strong"
                  }`}
                />
              ))}
            </div>
            <button
              type="button"
              data-testid="onboarding-skip-btn"
              onClick={() => void handleFinish()}
              className="inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-ink-muted transition-colors hover:bg-subtle-hover hover:text-ink"
            >
              <span>{t("onboarding.skip")}</span>
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Step Content */}
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-5">
          {step === 0 && (
            <div data-testid="onboarding-step-1" className="space-y-4">
              <div>
                <h2
                  id="onboarding-title"
                  className="text-base font-semibold tracking-tight text-ink"
                >
                  {t("onboarding.step1.title")}
                </h2>
                <p className="mt-1 text-xs text-ink-muted">
                  {t("onboarding.step1.sub")}
                </p>
              </div>

              {/* Language */}
              <div className="space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-medium text-ink-secondary">
                  <Globe className="h-3.5 w-3.5 text-sky-text" weight="duotone" />
                  <span>{t("onboarding.step1.lang")}</span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { id: "vi", label: "Tiếng Việt", sub: "Giao diện tiếng Việt" },
                      { id: "en", label: "English", sub: "Default international UI" },
                    ] as const
                  ).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      data-testid={`onboarding-lang-${item.id}`}
                      aria-pressed={lang === item.id}
                      onClick={() => void setLanguage(item.id)}
                      className={`cursor-pointer rounded-xl border px-3.5 py-2.5 text-left transition-colors ${
                        lang === item.id
                          ? "border-sky-accent bg-sky-soft"
                          : "border-border-subtle bg-recessed hover:border-border-strong"
                      }`}
                    >
                      <div className="text-xs font-semibold text-ink">
                        {item.label}
                      </div>
                      <div className="mt-0.5 text-[11px] text-ink-muted">
                        {item.sub}
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Theme */}
              <div className="space-y-2">
                <div className="text-xs font-medium text-ink-secondary">
                  {t("onboarding.step1.theme")}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    aria-pressed={theme === "light"}
                    onClick={() => onSelectTheme("light")}
                    className={`flex cursor-pointer items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition-colors ${
                      theme === "light"
                        ? "border-sky-accent bg-sky-soft"
                        : "border-border-subtle bg-recessed hover:border-border-strong"
                    }`}
                  >
                    <Sun className="h-4 w-4 text-sky-text" weight="duotone" />
                    <span className="text-xs font-semibold text-ink">
                      {t("settings.appearance.light")}
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={theme === "dark"}
                    onClick={() => onSelectTheme("dark")}
                    className={`flex cursor-pointer items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition-colors ${
                      theme === "dark"
                        ? "border-sky-accent bg-sky-soft"
                        : "border-border-subtle bg-recessed hover:border-border-strong"
                    }`}
                  >
                    <Moon className="h-4 w-4 text-sky-text" weight="duotone" />
                    <span className="text-xs font-semibold text-ink">
                      {t("settings.appearance.dark")}
                    </span>
                  </button>
                </div>
              </div>

              {/* Island Dock */}
              <div className="space-y-2">
                <div className="text-xs font-medium text-ink-secondary">
                  {t("onboarding.step1.dock")}
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: "top", label: t("onboarding.step1.dockTop") },
                      { id: "left", label: t("onboarding.step1.dockLeft") },
                      { id: "right", label: t("onboarding.step1.dockRight") },
                    ] as const
                  ).map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      aria-pressed={islandDock === d.id}
                      onClick={() => void onSelectIslandDock(d.id)}
                      className={`h-8 cursor-pointer rounded-lg border px-2 text-xs font-medium transition-colors ${
                        islandDock === d.id
                          ? "border-sky-accent bg-sky-soft text-sky-text"
                          : "border-border-subtle bg-recessed text-ink-secondary hover:border-border-strong hover:text-ink"
                      }`}
                    >
                      {d.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {step === 1 && (
            <div data-testid="onboarding-step-2" className="space-y-3.5">
              <div>
                <h2
                  id="onboarding-title"
                  className="text-base font-semibold tracking-tight text-ink"
                >
                  {t("onboarding.step2.title")}
                </h2>
                <p className="mt-1 text-xs text-ink-muted">
                  {t("onboarding.step2.sub")}
                </p>
              </div>

              <div className="divide-y divide-border-subtle overflow-hidden rounded-xl bg-recessed">
                <div className="flex items-start gap-3 p-3.5">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-sky-soft text-sky-text">
                    <Sparkle className="h-4 w-4" weight="duotone" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-ink">
                        {t("onboarding.step2.islandTitle")}
                      </span>
                      <kbd className="rounded border border-border-strong bg-panel px-1.5 py-0.5 font-mono text-[11px] font-semibold text-sky-text">
                        {islandShortcut}
                      </kbd>
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                      {t("onboarding.step2.islandDesc")}
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-3 p-3.5">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-sunset-soft text-sunset-text">
                    <Camera className="h-4 w-4" weight="duotone" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-ink">
                        {t("onboarding.step2.captureTitle")}
                      </span>
                      <kbd className="rounded border border-border-strong bg-panel px-1.5 py-0.5 font-mono text-[11px] font-semibold text-sunset-text">
                        {captureShortcut}
                      </kbd>
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                      {t("onboarding.step2.captureDesc")}
                    </p>
                  </div>
                </div>

                <div className="flex items-start gap-3 p-3.5">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-status-ready-soft text-status-ready">
                    <Lightning className="h-4 w-4" weight="duotone" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-semibold text-ink">
                      {t("onboarding.step2.cleanTitle")}
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                      {t("onboarding.step2.cleanDesc")}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          )}

          {step === 2 && (
            <div data-testid="onboarding-step-3" className="space-y-3.5">
              <div>
                <h2
                  id="onboarding-title"
                  className="text-base font-semibold tracking-tight text-ink"
                >
                  {t("onboarding.step3.title")}
                </h2>
                <p className="mt-1 text-xs text-ink-muted">
                  {t("onboarding.step3.sub")}
                </p>
              </div>

              <div className="divide-y divide-border-subtle overflow-hidden rounded-xl bg-recessed">
                {/* Vietnamese OCR */}
                <div className="px-3.5 py-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-2.5">
                      <Scan
                        className="mt-0.5 h-4 w-4 shrink-0 text-sky-text"
                        weight="bold"
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-ink">
                          {t("onboarding.step3.ocrTitle")}
                        </div>
                        <div className="mt-0.5 text-[11px] text-ink-muted">
                          {t("onboarding.step3.ocrDesc")}
                        </div>
                      </div>
                    </div>
                    {ocrStatus?.vietnameseReady ? (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-status-ready-soft px-2.5 py-1 text-[11px] font-medium text-status-ready">
                        <CheckCircle className="h-3.5 w-3.5" weight="fill" />
                        <span>{t("onboarding.step3.installed")}</span>
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={ocrStatus?.state === "installing"}
                        onClick={handleInstallOcr}
                        className="inline-flex h-7.5 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-border-subtle bg-panel px-2.5 text-xs font-medium text-ink transition-colors hover:border-sky-accent disabled:opacity-50"
                      >
                        {ocrStatus?.state === "installing" ? (
                          <CircleNotch className="h-3.5 w-3.5 animate-spin text-sky-text" />
                        ) : (
                          <DownloadSimple className="h-3.5 w-3.5 text-sky-text" />
                        )}
                        <span className="tabular-nums">
                          {ocrStatus?.state === "installing"
                            ? `${Math.round(ocrStatus.progress ?? 0)}%`
                            : tx("Install", "Cài đặt")}
                        </span>
                      </button>
                    )}
                  </div>
                  {ocrStatus?.state === "installing" && (
                    <div
                      role="progressbar"
                      aria-label={t("onboarding.step3.ocrTitle")}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={Math.round(ocrStatus.progress ?? 0)}
                      className="mt-2 h-1 w-full overflow-hidden rounded-full bg-track"
                    >
                      <div
                        className="h-full rounded-full bg-sky-accent transition-[width] duration-200"
                        style={{
                          width: `${Math.max(4, Math.min(100, ocrStatus.progress ?? 4))}%`,
                        }}
                      />
                    </div>
                  )}
                  {ocrStatus?.state === "error" && ocrStatus.message && (
                    <div className="mt-1.5 text-[11px] text-status-error">
                      {ocrStatus.message}
                    </div>
                  )}
                </div>

                {/* FFmpeg */}
                <div className="px-3.5 py-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-2.5">
                      <VideoCamera
                        className="mt-0.5 h-4 w-4 shrink-0 text-sky-text"
                        weight="duotone"
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-ink">
                          {t("onboarding.step3.ffmpegTitle")}
                        </div>
                        <div className="mt-0.5 text-[11px] text-ink-muted">
                          {t("onboarding.step3.ffmpegDesc")}
                        </div>
                      </div>
                    </div>
                    {ffmpeg?.installed ? (
                      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-status-ready-soft px-2.5 py-1 text-[11px] font-medium text-status-ready">
                        <CheckCircle className="h-3.5 w-3.5" weight="fill" />
                        <span>{t("onboarding.step3.installed")}</span>
                      </span>
                    ) : (
                      <button
                        type="button"
                        data-testid="onboarding-ffmpeg-install-btn"
                        disabled={ffmpegInstalling}
                        onClick={() => void onInstallFfmpeg()}
                        className="inline-flex h-7.5 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-border-subtle bg-panel px-2.5 text-xs font-medium text-ink transition-colors hover:border-sky-accent disabled:opacity-50"
                      >
                        {ffmpegInstalling ? (
                          <CircleNotch className="h-3.5 w-3.5 animate-spin text-sky-text" />
                        ) : (
                          <DownloadSimple className="h-3.5 w-3.5 text-sky-text" />
                        )}
                        <span className="tabular-nums">
                          {ffmpegInstalling
                            ? ffmpeg?.state === "extracting"
                              ? tx("Extracting...", "Đang giải nén...")
                              : `${Math.round(ffmpeg?.progress ?? 0)}%`
                            : tx("Install", "Cài đặt")}
                        </span>
                      </button>
                    )}
                  </div>
                  {ffmpegInstalling && (
                    <div
                      role="progressbar"
                      aria-label={t("onboarding.step3.ffmpegTitle")}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={Math.round(ffmpeg?.progress ?? 0)}
                      className="mt-2 h-1 w-full overflow-hidden rounded-full bg-track"
                    >
                      <div
                        className="h-full rounded-full bg-sky-accent transition-[width] duration-200"
                        style={{
                          width: `${Math.max(4, Math.min(100, ffmpeg?.progress ?? 4))}%`,
                        }}
                      />
                    </div>
                  )}
                  {ffmpeg?.state === "error" && ffmpeg.message && (
                    <div
                      data-testid="onboarding-ffmpeg-error"
                      className="mt-1.5 text-[11px] text-status-error"
                    >
                      {ffmpeg.message}
                    </div>
                  )}
                </div>

                {/* Browser Extension */}
                <div className="flex items-center justify-between gap-3 px-3.5 py-3">
                  <div className="flex min-w-0 items-start gap-2.5">
                    <PuzzlePiece
                      className="mt-0.5 h-4 w-4 shrink-0 text-sky-text"
                      weight="duotone"
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-ink">
                        {t("onboarding.step3.extTitle")}
                      </div>
                      <div className="mt-0.5 text-[11px] text-ink-muted">
                        {t("onboarding.step3.extDesc")}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void onDownloadExtension()}
                    className="inline-flex h-7.5 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-border-subtle bg-panel px-2.5 text-xs font-medium text-ink transition-colors hover:border-sky-accent"
                  >
                    <DownloadSimple className="h-3.5 w-3.5 text-sky-text" />
                    <span>{t("onboarding.step3.extBtn")}</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer nav */}
        <div className="flex items-center justify-between border-t border-border-subtle bg-chrome px-5 py-3">
          {step > 0 ? (
            <button
              type="button"
              data-testid="onboarding-back-btn"
              onClick={() => setStep((s) => (s === 2 ? 1 : 0))}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border-subtle bg-subtle px-3 text-xs font-medium text-ink transition-colors hover:border-border-strong hover:bg-subtle-hover"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>{t("onboarding.back")}</span>
            </button>
          ) : (
            <span className="text-[11px] text-ink-muted tabular-nums">
              1 / 3
            </span>
          )}

          {step < 2 ? (
            <button
              type="button"
              data-testid="onboarding-next-btn"
              onClick={() => setStep((s) => (s === 0 ? 1 : 2))}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-cta px-4 text-xs font-semibold text-cta-ink transition-opacity hover:opacity-90"
            >
              <span>{t("onboarding.next")}</span>
              <ArrowRight className="h-3.5 w-3.5" weight="bold" />
            </button>
          ) : (
            <button
              type="button"
              data-testid="onboarding-finish-btn"
              disabled={completing}
              onClick={() => void handleFinish()}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-cta px-4 text-xs font-semibold text-cta-ink transition-opacity hover:opacity-90 disabled:opacity-60"
            >
              <span>{t("onboarding.finish")}</span>
              <CheckCircle className="h-3.5 w-3.5" weight="fill" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
