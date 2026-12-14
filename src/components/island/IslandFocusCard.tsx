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
import type { SystemGlance } from "../../lib/tauri";
import { SystemGlanceStrip } from "../SystemGlanceStrip";

interface IslandFocusCardProps {
  timer: FocusTimerState;
  pinned: boolean;
  glance: SystemGlance | null;
  boosting: boolean;
  onBoost: () => void;
  onBack: () => void;
  onTogglePin: () => void;
}

export function IslandFocusCard({
  timer,
  pinned,
  glance,
  boosting,
  onBoost,
  onBack,
  onTogglePin,
}: IslandFocusCardProps) {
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
                ? "border-emerald-400/40 bg-emerald-400/15 text-emerald-300"
                : isBreak
                  ? "border-[#F5B69E]/35 bg-[#F5B69E]/15 text-[#F5B69E]"
                  : "border-[#8DB9F0]/35 bg-[#8DB9F0]/15 text-[#8DB9F0]"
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
            <div className="flex items-center gap-1.5 text-[12.5px] font-semibold text-[#E9E8F8]">
              <span>
                {isCompleted
                  ? isBreak
                    ? "Break Complete"
                    : "Focus Complete"
                  : isBreak
                    ? "Short Break"
                    : "Focus Timer"}
              </span>
              {timer.completedToday > 0 && (
                <span className="rounded-full bg-[#8DB9F0]/18 px-1.5 py-0.5 text-[11px] font-medium text-[#8DB9F0] tabular-nums">
                  {timer.completedToday} today
                </span>
              )}
            </div>
            <div className="text-[11px] text-[#A8AACB]">
              {isRunning
                ? isBreak
                  ? "Recharge · breathe & stretch"
                  : "Deep work in progress"
                : isPaused
                  ? "Paused — resume when ready"
                  : isCompleted
                    ? isBreak
                      ? "Ready for your next 25m sprint"
                      : "Great sprint — take a 5m break"
                    : "Pick a preset & start focusing"}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onBack();
            }}
            className="h-6.5 cursor-pointer rounded-full border border-[#E9E8F8]/14 bg-[#E9E8F8]/[0.06] px-2.5 text-[11px] font-medium text-[#C9CBE6] transition-colors hover:border-[#8DB9F0]/45 hover:text-[#E9E8F8]"
          >
            Back
          </button>
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onTogglePin();
            }}
            aria-label={
              pinned ? "Unpin and collapse Island" : "Pin Island open"
            }
            className="flex h-6.5 w-6.5 cursor-pointer items-center justify-center rounded-full border border-[#E9E8F8]/14 bg-[#E9E8F8]/[0.06] text-[#A8AACB] transition-colors hover:border-[#E9E8F8]/30 hover:text-[#E9E8F8]"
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
                ? "text-emerald-300"
                : isBreak || isPaused
                  ? "text-[#F5B69E]"
                  : "text-[#E9E8F8]"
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
                        ? "border-[#F5B69E]/60 bg-[#F5B69E]/18 text-[#F5B69E]"
                        : "border-[#8DB9F0]/60 bg-[#8DB9F0]/18 text-[#8DB9F0]"
                      : "border-[#2E314A] bg-[#1B1D30] text-[#A8AACB] hover:border-[#494D73] hover:text-[#E9E8F8]"
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E9E8F8]/12">
          <div
            className={`h-full rounded-full transition-[width] duration-300 ${
              isCompleted
                ? "bg-emerald-400"
                : isBreak || isPaused
                  ? "bg-[#F5B69E]"
                  : "bg-[#8DB9F0]"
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
              className="inline-flex h-7.5 cursor-pointer items-center gap-1.5 rounded-xl bg-[#8DB9F0] px-3.5 text-xs font-semibold text-[#11182B] transition-colors hover:bg-[#A4C8F5]"
            >
              <Play className="h-3.5 w-3.5" weight="fill" />
              <span>{isBreak ? "Start 25m Focus" : "Start 5m Break"}</span>
            </button>
          ) : isRunning ? (
            <button
              type="button"
              data-testid="island-focus-primary-btn"
              onClick={(event) => {
                event.stopPropagation();
                timer.pause();
              }}
              className="inline-flex h-7.5 cursor-pointer items-center gap-1.5 rounded-xl bg-[#F5B69E] px-3.5 text-xs font-semibold text-[#1C1210] transition-colors hover:bg-[#F7C6B3]"
            >
              <Pause className="h-3.5 w-3.5" weight="fill" />
              <span>Pause</span>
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
              className="inline-flex h-7.5 cursor-pointer items-center gap-1.5 rounded-xl bg-[#8DB9F0] px-3.5 text-xs font-semibold text-[#11182B] transition-colors hover:bg-[#A4C8F5]"
            >
              <Play className="h-3.5 w-3.5" weight="fill" />
              <span>{isPaused ? "Resume" : "Start Focus"}</span>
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
            className="flex h-7.5 w-7.5 cursor-pointer items-center justify-center rounded-xl border border-[#2E314A] bg-[#1B1D30] text-[#C9CBE6] transition-colors hover:border-[#8DB9F0]/50 hover:text-[#E9E8F8]"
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
            className="flex h-7.5 w-7.5 cursor-pointer items-center justify-center rounded-xl border border-[#2E314A] bg-[#1B1D30] text-[#C9CBE6] transition-colors hover:border-[#F5B69E]/50 hover:text-[#F5B69E]"
          >
            <FastForward className="h-3.5 w-3.5" />
          </button>
        </div>

        <span className="text-[11px] text-[#8284A6]">
          {isBreak ? "Next: 25m focus" : "Next: 5m break"}
        </span>
      </div>

      <SystemGlanceStrip
        glance={glance}
        boosting={boosting}
        onBoost={onBoost}
      />
    </div>
  );
}
