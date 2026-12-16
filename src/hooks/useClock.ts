import { useEffect, useState } from "react";

import type { AppLanguage } from "../lib/tauri";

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

const dateFormatterEn = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
});

const dateFormatterVi = new Intl.DateTimeFormat("vi-VN", {
  weekday: "short",
  month: "short",
  day: "numeric",
});

function formatSnapshot(now: Date, lang?: AppLanguage): ClockSnapshot {
  return {
    timeShort: shortFormatter.format(now),
    timeFull: fullFormatter.format(now),
    dateLabel: (lang === "vi" ? dateFormatterVi : dateFormatterEn).format(now),
  };
}

export function useClock(lang?: AppLanguage): ClockSnapshot {
  const [now, setNow] = useState<Date>(() => new Date());

  useEffect(() => {
    const id = window.setInterval(() => {
      setNow(new Date());
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  return formatSnapshot(now, lang);
}
