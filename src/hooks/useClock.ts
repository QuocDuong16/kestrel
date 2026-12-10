import { useEffect, useState } from "react";

export interface ClockSnapshot {
  timeShort: string;
  timeFull: string;
  dateLabel: string;
}

const shortFormatter = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

const fullFormatter = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: false,
});

const dateFormatter = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  month: "short",
  day: "numeric",
});

function formatSnapshot(now: Date): ClockSnapshot {
  return {
    timeShort: shortFormatter.format(now),
    timeFull: fullFormatter.format(now),
    dateLabel: dateFormatter.format(now),
  };
}

export function useClock(): ClockSnapshot {
  const [snapshot, setSnapshot] = useState<ClockSnapshot>(() =>
    formatSnapshot(new Date()),
  );

  useEffect(() => {
    const id = window.setInterval(() => {
      setSnapshot(formatSnapshot(new Date()));
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  return snapshot;
}
