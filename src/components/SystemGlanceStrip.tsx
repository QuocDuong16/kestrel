import {
  ArrowDown,
  ArrowUp,
  Cpu,
  CircleNotch,
  Memory,
  Lightning,
} from "@phosphor-icons/react";

import { formatSpeed } from "../lib/format";
import type { SystemGlance } from "../lib/tauri";

interface SystemGlanceStripProps {
  glance: SystemGlance | null;
  boosting?: boolean;
  onBoost?: () => void;
}

export function SystemGlanceStrip({
  glance,
  boosting = false,
  onBoost,
}: SystemGlanceStripProps) {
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
      className="flex items-center justify-between gap-2 border-t border-[#E9E8F8]/10 pt-1.5 text-[11px] font-medium tabular-nums text-[#A8AACB]"
    >
      <div className="flex items-center gap-2">
        <span
          className={`inline-flex items-center gap-1 ${
            cpuHigh ? "text-[#F5B69E]" : "text-[#C9CBE6]"
          }`}
          title={`CPU usage: ${glance.cpuPercent.toFixed(1)}%`}
        >
          <Cpu className="h-3 w-3 shrink-0 opacity-75" />
          <span>CPU {cpu}%</span>
        </span>
        <span
          className={`inline-flex items-center gap-1 ${
            ramHigh ? "text-[#F5B69E]" : "text-[#C9CBE6]"
          }`}
          title={`Memory usage: ${glance.memoryPercent.toFixed(1)}%`}
        >
          <Memory className="h-3 w-3 shrink-0 opacity-75" />
          <span>RAM {ram}%</span>
        </span>

        {onBoost && (
          <button
            type="button"
            data-testid="island-boost-button"
            disabled={boosting}
            onClick={(event) => {
              event.stopPropagation();
              onBoost();
            }}
            title="PC Boost: trim background RAM & clean safe temp files"
            className={`inline-flex h-5 cursor-pointer items-center gap-1 rounded-full border px-1.5 text-[11px] font-semibold transition-colors disabled:opacity-60 ${
              ramHigh
                ? "border-[#F5B69E]/55 bg-[#F5B69E]/20 text-[#F5B69E] hover:bg-[#F5B69E]/30"
                : "border-[#8DB9F0]/30 bg-[#8DB9F0]/12 text-[#8DB9F0] hover:border-[#8DB9F0]/55 hover:bg-[#8DB9F0]/22"
            }`}
          >
            {boosting ? (
              <CircleNotch className="h-2.5 w-2.5 animate-spin" />
            ) : (
              <Lightning className="h-2.5 w-2.5" weight="fill" />
            )}
            <span>{boosting ? "Boosting" : "Boost"}</span>
          </button>
        )}
      </div>

      <div className="flex items-center gap-1.5">
        <span
          className={`inline-flex items-center gap-0.5 ${
            downActive ? "text-[#8DB9F0]" : "text-[#7C7FA4]"
          }`}
          title="Network download throughput"
        >
          <ArrowDown className="h-2.5 w-2.5 shrink-0" />
          <span>{formatSpeed(glance.netDownBytesPerSec)}</span>
        </span>
        <span
          className={`inline-flex items-center gap-0.5 ${
            upActive ? "text-[#E9E8F8]" : "text-[#7C7FA4]"
          }`}
          title="Network upload throughput"
        >
          <ArrowUp className="h-2.5 w-2.5 shrink-0" />
          <span>{formatSpeed(glance.netUpBytesPerSec)}</span>
        </span>
      </div>
    </div>
  );
}
