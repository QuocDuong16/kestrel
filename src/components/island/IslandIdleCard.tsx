import {
  Camera,
  DownloadSimple,
  Microphone,
  MicrophoneSlash,
  Package,
  Paperclip,
  PushPin,
  PushPinSlash,
  Broadcast,
  Sparkle,
  Stop,
  Timer,
  VideoCamera,
} from "@phosphor-icons/react";

import { useI18n } from "../../lib/i18n";
import type {
  DashboardTab,
  PrivacySnapshot,
  RecordingStatus,
  SystemGlance,
  SystemStatus,
  TraceStatusSnapshot,
} from "../../lib/tauri";
import { KestrelMark } from "../KestrelMark";
import { SystemGlanceStrip } from "../SystemGlanceStrip";

interface IslandIdleCardProps {
  timeFull: string;
  dateLabel: string;
  status: SystemStatus | null;
  glance: SystemGlance | null;
  privacy?: PrivacySnapshot | null;
  recording?: RecordingStatus | null;
  activeTrace?: TraceStatusSnapshot | null;
  pinned: boolean;
  shelfCount: number;
  boosting: boolean;
  onBoost: () => void;
  onOpenProcesses?: () => void;
  onCaptureScreen: () => void;
  onToggleMicMute?: () => void;
  onStopRecording?: () => void;
  onFinishTrace?: () => void;
  onOpenShelf: () => void;
  onOpenFocus: () => void;
  focusActiveLabel?: string | null;
  onTogglePin: () => void;
  onOpenDashboard: (tab: DashboardTab) => void;
}

export function IslandIdleCard({
  timeFull,
  dateLabel,
  status,
  glance,
  privacy = null,
  recording = null,
  activeTrace = null,
  pinned,
  shelfCount,
  boosting,
  onBoost,
  onOpenProcesses,
  onCaptureScreen,
  onToggleMicMute,
  onStopRecording,
  onFinishTrace,
  onOpenShelf,
  onOpenFocus,
  focusActiveLabel,
  onTogglePin,
  onOpenDashboard,
}: IslandIdleCardProps) {
  const { t, tx } = useI18n();
  const camActive = (privacy?.camActiveApps.length ?? 0) > 0;
  const micActive = (privacy?.micActiveApps.length ?? 0) > 0;
  const micMuted = Boolean(privacy?.micMuted);
  const privacyApp =
    privacy?.camActiveApps[0] ?? privacy?.micActiveApps[0] ?? null;
  const isRecording =
    recording?.state === "recording" || recording?.state === "finalizing";
  return (
    <>
      {/* Clean, breathable single-line header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-island-sky/30 bg-island-sky-soft">
            <KestrelMark className="h-3.5 w-3.5 text-island-sky" />
          </div>
          <div className="flex min-w-0 items-baseline gap-2">
            <span
              data-testid="island-clock-full"
              className="shrink-0 tabular-nums text-[14px] font-semibold tracking-tight text-island-ink"
            >
              {timeFull}
            </span>
            <span className="inline-flex min-w-0 items-center gap-1.5 truncate text-[11.5px] text-island-ink-muted">
              <span
                aria-hidden="true"
                className="h-1.5 w-1.5 shrink-0 rounded-full bg-island-ready"
              />
              <span className="truncate">{dateLabel}</span>
            </span>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {activeTrace?.active && onFinishTrace && (
            <button
              type="button"
              data-testid="island-card-finish-trace-btn"
              onClick={(event) => {
                event.stopPropagation();
                onFinishTrace();
              }}
              title={tx(
                `Finish tracing ${activeTrace.appName} (+${activeTrace.filesDetected + activeTrace.dirsDetected} items)`,
                `Hoàn tất theo dõi ${activeTrace.appName} (+${activeTrace.filesDetected + activeTrace.dirsDetected} mục)`,
              )}
              className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full bg-island-sky-soft px-2.5 text-[11px] font-semibold text-island-sky transition-colors hover:bg-island-sky hover:text-island-cta-ink"
            >
              <Broadcast className="h-3.5 w-3.5 shrink-0" weight="bold" />
              <span className="tabular-nums">
                +{activeTrace.filesDetected + activeTrace.dirsDetected} ·{" "}
                {tx("Finish", "Xong")}
              </span>
            </button>
          )}
          {isRecording && onStopRecording && (
            <button
              type="button"
              data-testid="island-card-stop-rec-btn"
              onClick={(event) => {
                event.stopPropagation();
                onStopRecording();
              }}
              className="inline-flex h-7 cursor-pointer items-center gap-1 rounded-full bg-island-error-cta px-2.5 text-[11px] font-semibold text-island-error-cta-ink transition-opacity hover:opacity-90"
            >
              <Stop className="h-3 w-3" weight="fill" />
              <span className="tabular-nums">
                {recording?.state === "finalizing"
                  ? tx("Saving...", "Đang lưu...")
                  : `${Math.floor((recording?.elapsedSec ?? 0) / 60)
                      .toString()
                      .padStart(2, "0")}:${((recording?.elapsedSec ?? 0) % 60)
                      .toString()
                      .padStart(2, "0")}`}
              </span>
            </button>
          )}
          {onToggleMicMute && (
            <button
              type="button"
              data-testid="island-mic-mute-btn"
              onClick={(event) => {
                event.stopPropagation();
                onToggleMicMute();
              }}
              aria-label={micMuted ? "Unmute microphone" : "Mute microphone"}
              title={
                privacyApp
                  ? tx(
                      `${privacyApp} using ${camActive && micActive ? "Cam & Mic" : camActive ? "Camera" : "Mic"} — click to ${micMuted ? "unmute" : "mute"} mic`,
                      `${privacyApp} đang dùng ${camActive && micActive ? "Cam & Mic" : camActive ? "Camera" : "Mic"} — bấm để ${micMuted ? "bật lại" : "tắt"} mic`,
                    )
                  : micMuted
                    ? tx("Microphone muted — click to unmute", "Mic đang tắt — bấm để bật lại")
                    : tx("Click to mute microphone globally", "Bấm để tắt micro toàn hệ thống")
              }
              className={`inline-flex h-7 cursor-pointer items-center gap-1 rounded-full border px-2 text-[11px] font-medium transition-colors ${
                micMuted
                  ? "border-island-error-border bg-island-error-soft text-island-error"
                  : camActive
                    ? "border-island-ready/45 bg-island-ready-soft text-island-ready"
                    : micActive
                      ? "border-island-sunset/45 bg-island-sunset-soft text-island-sunset"
                      : "border-island-chip-border bg-island-chip text-island-ink-muted hover:border-island-border hover:text-island-ink"
              }`}
            >
              {camActive && <VideoCamera className="h-3 w-3" weight="fill" />}
              {micMuted ? (
                <MicrophoneSlash className="h-3.5 w-3.5" weight="fill" />
              ) : (
                <Microphone className="h-3.5 w-3.5" weight="duotone" />
              )}
              {privacyApp && (
                <span className="max-w-16 truncate text-[11px] font-semibold">
                  {privacyApp}
                </span>
              )}
            </button>
          )}
          {status?.platform === "linux-mock" && !privacyApp && !isRecording && (
            <span className="rounded-full border border-island-sunset/35 bg-island-sunset-soft px-2 py-0.5 text-[11px] font-medium text-island-sunset">
              {tx("Mock", "Giả lập")}
            </span>
          )}
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onTogglePin();
            }}
            aria-label={
              pinned ? "Unpin and collapse Island" : "Pin Island open"
            }
            title={
              pinned
                ? tx("Unpin and collapse", "Bỏ ghim và thu gọn")
                : tx("Pin open", "Ghim mở")
            }
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-full border border-island-chip-border bg-island-chip text-island-ink-muted transition-colors hover:border-island-border hover:bg-island-chip-hover hover:text-island-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-island-sky"
          >
            {pinned ? (
              <PushPinSlash className="h-3.5 w-3.5" />
            ) : (
              <PushPin className="h-3.5 w-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* 4 balanced Quick Tools pills */}
      <div
        role="group"
        aria-label="Quick tools"
        className="grid grid-cols-4 gap-1.5"
      >
        <button
          type="button"
          data-testid="island-capture-btn"
          onClick={(event) => {
            event.stopPropagation();
            onCaptureScreen();
          }}
          aria-label="Capture screenshot"
          title={tx("Capture Screenshot (Alt+S)", "Chụp & Quay màn hình (Alt+S)")}
          className="flex h-8 cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-xl border border-island-chip-border bg-island-chip px-1.5 text-[11px] font-medium text-island-ink-secondary transition-colors hover:border-island-sky/50 hover:bg-island-sky-soft hover:text-island-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-island-sky"
        >
          <Camera className="h-3.5 w-3.5 shrink-0 text-island-sky" weight="duotone" />
          <span className="truncate">{t("island.capture")}</span>
        </button>

        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onOpenShelf();
          }}
          aria-label="Open File Shelf"
          title={tx("Open File Shelf & Quick Convert", "Mở Kệ file & Chuyển đổi nhanh")}
          className="flex h-8 cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-xl border border-island-chip-border bg-island-chip px-1.5 text-[11px] font-medium text-island-ink-secondary transition-colors hover:border-island-sky/50 hover:bg-island-sky-soft hover:text-island-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-island-sky"
        >
          <Paperclip className="h-3.5 w-3.5 shrink-0 text-island-sky" weight="duotone" />
          <span className="truncate">{t("island.shelf")}</span>
          {shelfCount > 0 && (
            <span className="rounded-full bg-island-sky-soft px-1 text-[11px] font-semibold tabular-nums text-island-sky">
              {shelfCount}
            </span>
          )}
        </button>

        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onOpenFocus();
          }}
          aria-label="Open Focus Timer"
          title={tx("Focus / Pomodoro Timer", "Hẹn giờ tập trung / Pomodoro")}
          className={`flex h-8 cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-xl border px-1.5 text-[11px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-island-sky ${
            focusActiveLabel
              ? "border-island-sky/50 bg-island-sky-soft font-semibold tabular-nums text-island-sky"
              : "border-island-chip-border bg-island-chip text-island-ink-secondary hover:border-island-sky/50 hover:bg-island-sky-soft hover:text-island-ink"
          }`}
        >
          <Timer
            className="h-3.5 w-3.5 shrink-0 text-island-sky"
            weight="duotone"
          />
          <span className="truncate tabular-nums">
            {focusActiveLabel ?? t("island.focus")}
          </span>
        </button>

        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onOpenDashboard("cleaner");
          }}
          aria-label="Open PC Cleaner & Health Check"
          title={tx("PC Health Check & Deep Cleaner", "Kiểm tra sức khỏe & Dọn dẹp PC")}
          className="flex h-8 cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-xl border border-island-chip-border bg-island-chip px-1.5 text-[11px] font-medium text-island-ink-secondary transition-colors hover:border-island-sunset/50 hover:bg-island-sunset-soft hover:text-island-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-island-sunset"
        >
          <Sparkle
            className="h-3.5 w-3.5 shrink-0 text-island-sunset"
            weight="duotone"
          />
          <span className="truncate">{t("island.cleaner")}</span>
        </button>
      </div>

      {/* 2 primary Dashboard launchers */}
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onOpenDashboard("downloads");
          }}
          className="group flex cursor-pointer items-center gap-2.5 rounded-2xl border border-island-chip-border bg-island-chip px-3 py-1.5 text-left transition-colors hover:border-island-sky/50 hover:bg-island-sky-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-island-sky"
        >
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-island-sky-soft text-island-sky transition-colors">
            <DownloadSimple className="h-4 w-4" weight="duotone" />
          </span>
          <span className="min-w-0">
            <span className="block truncate text-[12.5px] font-medium text-island-ink">
              {t("island.downloads")}
            </span>
            <span className="block truncate text-[11px] text-island-ink-muted">
              {t("island.downloadsSub")}
            </span>
          </span>
        </button>

        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onOpenDashboard("uninstaller");
          }}
          className="group flex cursor-pointer items-center gap-2.5 rounded-2xl border border-island-chip-border bg-island-chip px-3 py-1.5 text-left transition-colors hover:border-island-sunset/50 hover:bg-island-sunset-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-island-sunset"
        >
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-island-sunset-soft text-island-sunset transition-colors">
            <Package className="h-4 w-4" weight="duotone" />
          </span>
          <span className="min-w-0">
            <span className="block truncate text-[12.5px] font-medium text-island-ink">
              {t("island.uninstaller")}
            </span>
            <span className="block truncate text-[11px] text-island-ink-muted">
              {t("island.uninstallerSub")}
            </span>
          </span>
        </button>
      </div>

      <SystemGlanceStrip
        glance={glance}
        boosting={boosting}
        onBoost={onBoost}
        onOpenProcesses={onOpenProcesses}
      />
    </>
  );
}
