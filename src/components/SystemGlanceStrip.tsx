import {
  ArrowDown,
  ArrowUp,
  Cpu,
  CircleNotch,
  Memory,
  Lightning,
} from "@phosphor-icons/react";

import { formatSpeed } from "../lib/format";
import { useI18n } from "../lib/i18n";
import type { SystemGlance } from "../lib/tauri";

interface SystemGlanceStripProps {
  glance: SystemGlance | null;
  boosting?: boolean;
  onBoost?: () => void;
  onOpenProcesses?: () => void;
}

export function SystemGlanceStrip({
  glance,
  boosting = false,
  onBoost,
  onOpenProcesses,
}: SystemGlanceStripProps) {
  const { tx } = useI18n();
  if (!glance) {
    return null;
  }

  const cpu = Math.round(glance.cpuPercent);
  const ram = Math.round(glance.memoryPercent);
  const cpuHigh = cpu >= 80;
  const ramHigh = ram >= 85;
  const downActive = glance.netDownBytesPerSec >= 1024;
  const upActive = glance.netUpBytesPerSec >= 1024;

  return (
    <div
      data-testid="system-glance-strip"
      className="flex flex-nowrap items-center justify-between gap-2 whitespace-nowrap border-t border-island-chip-border pt-1.5 text-[11px] font-medium tabular-nums text-island-ink-muted"
    >
      <div className="flex shrink-0 flex-nowrap items-center gap-2">
        <span
          className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap ${
            cpuHigh ? "text-island-sunset" : "text-island-ink-secondary"
          }`}
          title={`CPU usage: ${glance.cpuPercent.toFixed(1)}%`}
        >
          <Cpu className="h-3 w-3 shrink-0 opacity-75" />
          <span>CPU {cpu}%</span>
        </span>
        {onOpenProcesses ? (
          <button
            type="button"
            data-testid="island-ram-processes-btn"
            onClick={(event) => {
              event.stopPropagation();
              onOpenProcesses();
            }}
            className={`inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-md px-0.5 transition-colors hover:text-island-sky ${
              ramHigh ? "text-island-sunset" : "text-island-ink-secondary"
            }`}
            title={tx(
              `Memory usage: ${glance.memoryPercent.toFixed(1)}% — click to manage running processes`,
              `Bộ nhớ RAM: ${glance.memoryPercent.toFixed(1)}% — bấm để quản lý tiến trình đang chạy`,
            )}
          >
            <Memory className="h-3 w-3 shrink-0 opacity-75" />
            <span>RAM {ram}%</span>
          </button>
        ) : (
          <span
            className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap ${
              ramHigh ? "text-island-sunset" : "text-island-ink-secondary"
            }`}
            title={`Memory usage: ${glance.memoryPercent.toFixed(1)}%`}
          >
            <Memory className="h-3 w-3 shrink-0 opacity-75" />
            <span>RAM {ram}%</span>
          </span>
        )}

        {onBoost && (
          <button
            type="button"
            data-testid="island-boost-button"
            disabled={boosting}
            onClick={(event) => {
              event.stopPropagation();
              onBoost();
            }}
            title={tx(
              "PC Boost: trim background RAM & clean safe temp files",
              "Tăng tốc PC: giải phóng RAM nền & dọn tệp tạm an toàn",
            )}
            className={`inline-flex h-5 shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-full border px-2 text-[11px] font-semibold leading-none transition-colors disabled:opacity-60 ${
              ramHigh
                ? "border-island-sunset/55 bg-island-sunset-soft text-island-sunset hover:border-island-sunset"
                : "border-island-sky/35 bg-island-sky-soft text-island-sky hover:border-island-sky/65"
            }`}
          >
            {boosting ? (
              <CircleNotch className="h-2.5 w-2.5 shrink-0 animate-spin" />
            ) : (
              <Lightning className="h-2.5 w-2.5 shrink-0" weight="fill" />
            )}
            <span>
              {boosting
                ? tx("Boosting", "Đang dọn")
                : tx("Boost", "Tối ưu")}
            </span>
          </button>
        )}
      </div>

      <div className="flex shrink-0 flex-nowrap items-center gap-1.5">
        <span
          className={`inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap ${
            downActive ? "text-island-sky" : "text-island-ink-faint"
          }`}
          title={tx("Network download throughput", "Tốc độ tải xuống")}
        >
          <ArrowDown className="h-2.5 w-2.5 shrink-0" />
          <span>{formatSpeed(glance.netDownBytesPerSec)}</span>
        </span>
        <span
          className={`inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap ${
            upActive ? "text-island-ink" : "text-island-ink-faint"
          }`}
          title={tx("Network upload throughput", "Tốc độ tải lên")}
        >
          <ArrowUp className="h-2.5 w-2.5 shrink-0" />
          <span>{formatSpeed(glance.netUpBytesPerSec)}</span>
        </span>
      </div>
    </div>
  );
}
