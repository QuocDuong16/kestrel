import { ArrowDown, ArrowUp, Cpu, MemoryStick } from "lucide-react";

import { formatSpeed } from "../lib/format";
import type { SystemGlance } from "../lib/tauri";

interface SystemGlanceStripProps {
  glance: SystemGlance | null;
}

export function SystemGlanceStrip({ glance }: SystemGlanceStripProps) {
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
      className="flex items-center justify-between gap-2 border-t border-[#E9E8F8]/10 pt-1.5 text-[10.5px] font-medium tabular-nums text-[#A8AACB]"
    >
      <div className="flex items-center gap-2.5">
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
          <MemoryStick className="h-3 w-3 shrink-0 opacity-75" />
          <span>RAM {ram}%</span>
        </span>
      </div>

      <div className="flex items-center gap-2">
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
