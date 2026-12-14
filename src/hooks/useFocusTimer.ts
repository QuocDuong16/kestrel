import { useCallback, useEffect, useRef, useState } from "react";

export type FocusPhase = "focus" | "break";
export type FocusTimerStatus = "idle" | "running" | "paused" | "completed";

export interface FocusPreset {
  id: string;
  label: string;
  phase: FocusPhase;
  minutes: number;
}

export const FOCUS_PRESETS: FocusPreset[] = [
  { id: "focus-15", label: "15m", phase: "focus", minutes: 15 },
  { id: "focus-25", label: "25m", phase: "focus", minutes: 25 },
  { id: "focus-45", label: "45m", phase: "focus", minutes: 45 },
  { id: "break-5", label: "5m Break", phase: "break", minutes: 5 },
];

const DAILY_SESSIONS_STORAGE_KEY = "kestrel:focus-sessions";

function todayKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function loadTodaySessions(): number {
  try {
    const raw = window.localStorage.getItem(DAILY_SESSIONS_STORAGE_KEY);
    if (!raw) return 0;
    const parsed: unknown = JSON.parse(raw);
    if (
      parsed &&
      typeof parsed === "object" &&
      "date" in parsed &&
      "count" in parsed &&
      parsed.date === todayKey() &&
      typeof parsed.count === "number" &&
      Number.isFinite(parsed.count)
    ) {
      return Math.max(0, Math.floor(parsed.count));
    }
  } catch {
    // Ignore storage errors in restricted environments.
  }
  return 0;
}

function saveTodaySessions(count: number) {
  try {
    window.localStorage.setItem(
      DAILY_SESSIONS_STORAGE_KEY,
      JSON.stringify({ date: todayKey(), count }),
    );
  } catch {
    // Ignore storage errors.
  }
}

/**
 * Plays a gentle two-note harmonic chime using Web Audio API when a Focus or Break session ends.
 * Safe no-op in headless/test environments without AudioContext.
 */
function playGentleChime(phase: FocusPhase) {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const notes = phase === "focus" ? [587.33, 880.0] : [523.25, 659.25];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + idx * 0.14);
      gain.gain.setValueAtTime(0.0001, now + idx * 0.14);
      gain.gain.exponentialRampToValueAtTime(0.09, now + idx * 0.14 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.14 + 0.42);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.14);
      osc.stop(now + idx * 0.14 + 0.45);
    });
    window.setTimeout(() => {
      void ctx.close().catch(() => {});
    }, 900);
  } catch {
    // Ignore audio errors when muted or blocked.
  }
}

export function formatFocusCountdown(totalSeconds: number): string {
  const safe = Math.max(0, Math.ceil(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export interface FocusTimerState {
  phase: FocusPhase;
  status: FocusTimerStatus;
  durationSeconds: number;
  remainingSeconds: number;
  progress: number;
  formattedTime: string;
  completedToday: number;
  start: () => void;
  pause: () => void;
  resume: () => void;
  reset: () => void;
  selectPreset: (phase: FocusPhase, minutes: number, autoStart?: boolean) => void;
  startNextPhase: () => void;
}

export function useFocusTimer(
  onComplete?: (finishedPhase: FocusPhase) => void,
): FocusTimerState {
  const [phase, setPhase] = useState<FocusPhase>("focus");
  const [status, setStatus] = useState<FocusTimerStatus>("idle");
  const [durationSeconds, setDurationSeconds] = useState<number>(25 * 60);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(25 * 60);
  const [completedToday, setCompletedToday] = useState<number>(() =>
    loadTodaySessions(),
  );

  const endTimeRef = useRef<number | null>(null);
  const onCompleteRef = useRef(onComplete);
  useEffect(() => {
    onCompleteRef.current = onComplete;
  }, [onComplete]);

  useEffect(() => {
    if (status !== "running") return;

    const tick = () => {
      const target = endTimeRef.current;
      if (target === null) return;
      const leftSec = Math.max(0, Math.ceil((target - Date.now()) / 1000));
      setRemainingSeconds(leftSec);
      if (leftSec <= 0) {
        endTimeRef.current = null;
        setStatus("completed");
        if (phase === "focus") {
          setCompletedToday((prev) => {
            const next = prev + 1;
            saveTodaySessions(next);
            return next;
          });
        }
        playGentleChime(phase);
        onCompleteRef.current?.(phase);
      }
    };

    tick();
    const timer = window.setInterval(tick, 250);
    return () => {
      window.clearInterval(timer);
    };
  }, [phase, status]);

  const start = useCallback(() => {
    const secs = remainingSeconds > 0 ? remainingSeconds : durationSeconds;
    setRemainingSeconds(secs);
    endTimeRef.current = Date.now() + secs * 1000;
    setStatus("running");
  }, [durationSeconds, remainingSeconds]);

  const pause = useCallback(() => {
    if (endTimeRef.current !== null) {
      const left = Math.max(
        1,
        Math.ceil((endTimeRef.current - Date.now()) / 1000),
      );
      setRemainingSeconds(left);
      endTimeRef.current = null;
    }
    setStatus("paused");
  }, []);

  const resume = useCallback(() => {
    const secs = remainingSeconds > 0 ? remainingSeconds : durationSeconds;
    endTimeRef.current = Date.now() + secs * 1000;
    setStatus("running");
  }, [durationSeconds, remainingSeconds]);

  const reset = useCallback(() => {
    endTimeRef.current = null;
    setRemainingSeconds(durationSeconds);
    setStatus("idle");
  }, [durationSeconds]);

  const selectPreset = useCallback(
    (nextPhase: FocusPhase, minutes: number, autoStart = false) => {
      const nextSecs = Math.max(60, Math.round(minutes * 60));
      setPhase(nextPhase);
      setDurationSeconds(nextSecs);
      setRemainingSeconds(nextSecs);
      if (autoStart) {
        endTimeRef.current = Date.now() + nextSecs * 1000;
        setStatus("running");
      } else {
        endTimeRef.current = null;
        setStatus("idle");
      }
    },
    [],
  );

  const startNextPhase = useCallback(() => {
    if (phase === "focus") {
      selectPreset("break", 5, true);
    } else {
      selectPreset("focus", 25, true);
    }
  }, [phase, selectPreset]);

  const progress =
    durationSeconds > 0
      ? Math.min(
          100,
          Math.max(
            0,
            ((durationSeconds - remainingSeconds) / durationSeconds) * 100,
          ),
        )
      : 0;

  return {
    phase,
    status,
    durationSeconds,
    remainingSeconds,
    progress,
    formattedTime: formatFocusCountdown(remainingSeconds),
    completedToday,
    start,
    pause,
    resume,
    reset,
    selectPreset,
    startNextPhase,
  };
}
