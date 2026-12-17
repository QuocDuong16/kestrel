import {
  ArrowCounterClockwise,
  CheckCircle,
  Coffee,
  FastForward,
  Pause,
  Play,
  PushPin,
  PushPinSlash,
  Timer,
} from "@phosphor-icons/react";

import {
  FOCUS_PRESETS,
  type FocusTimerState,
} from "../../hooks/useFocusTimer";
import { useI18n } from "../../lib/i18n";
import type { SystemGlance } from "../../lib/tauri";
import { SystemGlanceStrip } from "../SystemGlanceStrip";

interface IslandFocusCardProps {
  timer: FocusTimerState;
  pinned: boolean;
  glance: SystemGlance | null;
  boosting: boolean;
  onBoost: () => void;
  onOpenProcesses?: () => void;
  onBack: () => void;
  showBackButton?: boolean;
  onTogglePin: () => void;
}

export function IslandFocusCard({
  timer,
  pinned,
  glance,
  boosting,
  onBoost,
  onOpenProcesses,
  onBack,
  showBackButton = true,
  onTogglePin,
}: IslandFocusCardProps) {
  const { tx } = useI18n();
  const isBreak = timer.phase === "break";
  const isRunning = timer.status === "running";
  const isPaused = timer.status === "paused";
  const isCompleted = timer.status === "completed";

  const activeMinutes = Math.round(timer.durationSeconds / 60);

  return (
    <div
      data-testid="island-focus-card"
      className="flex h-full w-full flex-col justify-between"
    >
      {/* Top header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border ${
              isCompleted
                ? "border-island-ready/40 bg-island-ready-soft text-island-ready"
                : isBreak
                  ? "border-island-sunset/35 bg-island-sunset-soft text-island-sunset"
                  : "border-island-sky/35 bg-island-sky-soft text-island-sky"
            }`}
          >
            {isCompleted ? (
              <CheckCircle className="h-3.5 w-3.5" weight="fill" />
            ) : isBreak ? (
              <Coffee className="h-3.5 w-3.5" weight="duotone" />
            ) : (
              <Timer className="h-3.5 w-3.5" weight="duotone" />
            )}
          </span>
          <div className="min-w-0 leading-tight">
            <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-island-ink">
              <span>
                {isCompleted
                  ? isBreak
                    ? tx("Break Complete", "Hết giờ nghỉ")
                    : tx("Focus Complete", "Hoàn thành phiên")
                  : isBreak
                    ? tx("Short Break", "Nghỉ giải lao")
                    : tx("Focus Timer", "Hẹn giờ tập trung")}
              </span>
              {timer.completedToday > 0 && (
                <span className="rounded-full bg-island-sky-soft px-1.5 py-0.5 text-[11px] font-medium text-island-sky tabular-nums">
                  {tx(`${timer.completedToday} today`, `${timer.completedToday} hôm nay`)}
                </span>
              )}
            </div>
            <div className="text-[11px] text-island-ink-muted">
              {isRunning
                ? isBreak
                  ? tx("Recharge · breathe & stretch", "Thư giãn · hít thở & vươn vai")
                  : tx("Deep work in progress", "Đang tập trung cao độ")
                : isPaused
                  ? tx("Paused — resume when ready", "Đang tạm dừng — bấm tiếp khi sẵn sàng")
                  : isCompleted
                    ? isBreak
                      ? tx("Ready for your next 25m sprint", "Sẵn sàng cho phiên 25 phút tiếp theo")
                      : tx("Great sprint — take a 5m break", "Xuất sắc — nghỉ ngơi 5 phút nhé")
                    : tx("Pick a preset & start focusing", "Chọn mốc thời gian & bắt đầu tập trung")}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {showBackButton && (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onBack();
              }}
              className="h-6.5 cursor-pointer rounded-full border border-island-chip-border bg-island-chip px-2.5 text-[11px] font-medium text-island-ink-secondary transition-colors hover:border-island-sky/45 hover:text-island-ink"
            >
              {tx("Back", "Quay lại")}
            </button>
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
            className="flex h-6.5 w-6.5 cursor-pointer items-center justify-center rounded-full border border-island-chip-border bg-island-chip text-island-ink-muted transition-colors hover:border-island-border hover:text-island-ink"
          >
            {pinned ? (
              <PushPinSlash className="h-3 w-3" />
            ) : (
              <PushPin className="h-3 w-3" />
            )}
          </button>
        </div>
      </div>

      {/* Countdown + Quick Presets + Progress Bar */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span
            data-testid="island-focus-countdown"
            className={`font-mono text-2xl font-bold tracking-tight tabular-nums ${
              isCompleted
                ? "text-island-ready"
                : isBreak || isPaused
                  ? "text-island-sunset"
                  : "text-island-ink"
            }`}
          >
            {timer.formattedTime}
          </span>

          <div
            role="group"
            aria-label="Focus timer presets"
            className="flex items-center gap-1"
          >
            {FOCUS_PRESETS.map((preset) => {
              const selected =
                timer.phase === preset.phase && activeMinutes === preset.minutes;
              return (
                <button
                  key={preset.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={(event) => {
                    event.stopPropagation();
                    timer.selectPreset(preset.phase, preset.minutes, false);
                  }}
                  className={`h-6.5 cursor-pointer rounded-lg border px-2 text-[11px] font-medium tabular-nums transition-colors ${
                    selected
                      ? preset.phase === "break"
                        ? "border-island-sunset/60 bg-island-sunset-soft text-island-sunset"
                        : "border-island-sky/60 bg-island-sky-soft text-island-sky"
                      : "border-island-chip-border bg-island-recessed text-island-ink-muted hover:border-island-border hover:text-island-ink"
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="h-1.5 w-full overflow-hidden rounded-full bg-island-track">
          <div
            className={`h-full rounded-full transition-[width] duration-300 ${
              isCompleted
                ? "bg-island-ready"
                : isBreak || isPaused
                  ? "bg-island-sunset"
                  : "bg-island-sky"
            }`}
            style={{ width: `${Math.max(isRunning || isPaused ? 3 : 0, timer.progress)}%` }}
          />
        </div>
      </div>

      {/* Playback Controls */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          {isCompleted ? (
            <button
              type="button"
              data-testid="island-focus-primary-btn"
              onClick={(event) => {
                event.stopPropagation();
                timer.startNextPhase();
              }}
              className="inline-flex h-7.5 cursor-pointer items-center gap-1.5 rounded-xl bg-island-cta px-3.5 text-xs font-semibold text-island-cta-ink transition-colors hover:bg-island-cta-hover"
            >
              <Play className="h-3.5 w-3.5" weight="fill" />
              <span>
                {isBreak
                  ? tx("Start 25m Focus", "Tập trung 25p")
                  : tx("Start 5m Break", "Nghỉ 5 phút")}
              </span>
            </button>
          ) : isRunning ? (
            <button
              type="button"
              data-testid="island-focus-primary-btn"
              onClick={(event) => {
                event.stopPropagation();
                timer.pause();
              }}
              className="inline-flex h-7.5 cursor-pointer items-center gap-1.5 rounded-xl border border-island-sunset/50 bg-island-sunset-soft px-3.5 text-xs font-semibold text-island-sunset transition-colors hover:border-island-sunset"
            >
              <Pause className="h-3.5 w-3.5" weight="fill" />
              <span>{tx("Pause", "Tạm dừng")}</span>
            </button>
          ) : (
            <button
              type="button"
              data-testid="island-focus-primary-btn"
              onClick={(event) => {
                event.stopPropagation();
                if (isPaused) {
                  timer.resume();
                } else {
                  timer.start();
                }
              }}
              className="inline-flex h-7.5 cursor-pointer items-center gap-1.5 rounded-xl bg-island-cta px-3.5 text-xs font-semibold text-island-cta-ink transition-colors hover:bg-island-cta-hover"
            >
              <Play className="h-3.5 w-3.5" weight="fill" />
              <span>
                {isPaused
                  ? tx("Resume", "Tiếp tục")
                  : tx("Start Focus", "Bắt đầu")}
              </span>
            </button>
          )}

          <button
            type="button"
            data-testid="island-focus-reset-btn"
            onClick={(event) => {
              event.stopPropagation();
              timer.reset();
            }}
            aria-label="Reset timer"
            title="Reset timer"
            className="flex h-7.5 w-7.5 cursor-pointer items-center justify-center rounded-xl border border-island-chip-border bg-island-recessed text-island-ink-secondary transition-colors hover:border-island-sky/50 hover:text-island-ink"
          >
            <ArrowCounterClockwise className="h-3.5 w-3.5" />
          </button>

          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              timer.startNextPhase();
            }}
            aria-label={isBreak ? "Switch to Focus" : "Switch to Break"}
            title={isBreak ? "Switch to 25m Focus" : "Switch to 5m Break"}
            className="flex h-7.5 w-7.5 cursor-pointer items-center justify-center rounded-xl border border-island-chip-border bg-island-recessed text-island-ink-secondary transition-colors hover:border-island-sunset/50 hover:text-island-sunset"
          >
            <FastForward className="h-3.5 w-3.5" />
          </button>
        </div>

        <span className="text-[11px] text-island-ink-faint">
          {isBreak
            ? tx("Next: 25m focus", "Tiếp: tập trung 25p")
            : tx("Next: 5m break", "Tiếp: nghỉ 5p")}
        </span>
      </div>

      <SystemGlanceStrip
        glance={glance}
        boosting={boosting}
        onBoost={onBoost}
        onOpenProcesses={onOpenProcesses}
      />
    </div>
  );
}
