import {
  Broom,
  CheckCircle,
  CircleNotch,
  Cpu,
  LinkBreak,
  RocketLaunch,
  ShieldCheck,
  WifiHigh,
} from "@phosphor-icons/react";

import { useI18n } from "../../lib/i18n";
import type { HealthProgressEvent, HealthStageId } from "../../lib/tauri";

interface HealthCheckHeroProps {
  mode: "idle" | "scanning";
  progress: HealthProgressEvent | null;
}

const DIAGNOSTIC_STAGES: {
  id: HealthStageId;
  labelEn: string;
  labelVi: string;
  Icon: typeof Cpu;
}[] = [
  { id: "pcInfo", labelEn: "PC & RAM", labelVi: "PC & RAM", Icon: Cpu },
  { id: "network", labelEn: "Network", labelVi: "Mạng & DNS", Icon: WifiHigh },
  { id: "spaceCleanup", labelEn: "Space", labelVi: "Ổ đĩa", Icon: Broom },
  { id: "startupApps", labelEn: "Startup", labelVi: "Khởi động", Icon: RocketLaunch },
  { id: "brokenShortcuts", labelEn: "Shortcuts", labelVi: "Lối tắt", Icon: LinkBreak },
  { id: "security", labelEn: "Security", labelVi: "Bảo mật", Icon: ShieldCheck },
];

export function HealthCheckHero({ mode, progress }: HealthCheckHeroProps) {
  const { tx } = useI18n();
  const isScanning = mode === "scanning";
  const currentStage = progress?.currentStage ?? null;
  const completedSet = new Set(progress?.completedStages ?? []);

  return (
    <div
      data-testid="health-check-hero"
      className="border-b border-border-subtle bg-panel-alt px-5 py-4 select-none"
    >
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {DIAGNOSTIC_STAGES.map(({ id, labelEn, labelVi, Icon }) => {
          const done = completedSet.has(id);
          const active = isScanning && currentStage === id && !done;
          return (
            <div
              key={id}
              className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs transition-colors ${
                done
                  ? "border-status-ready-border bg-status-ready-soft text-status-ready"
                  : active
                    ? "border-sky-accent bg-sky-soft text-sky-text"
                    : "border-border-subtle bg-panel text-ink-secondary"
              }`}
            >
              {done ? (
                <CheckCircle className="h-4 w-4 shrink-0" weight="fill" />
              ) : active ? (
                <CircleNotch className="h-4 w-4 shrink-0 animate-spin" />
              ) : (
                <Icon className="h-4 w-4 shrink-0 text-ink-muted" weight="duotone" />
              )}
              <span className="truncate font-medium">
                {tx(labelEn, labelVi)}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
