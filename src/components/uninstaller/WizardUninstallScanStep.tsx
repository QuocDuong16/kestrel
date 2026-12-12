import {
  Warning,
  ArrowLeft,
  CheckCircle,
  CircleNotch,
  MagnifyingGlass,
} from "@phosphor-icons/react";

import type { ScanMode } from "../../lib/tauri";
import { AppIconBadge, WizardStepper } from "./UninstallerShared";
import {
  SCAN_MODE_OPTIONS,
  SUBTLE_BTN_CLASS,
  type WorkflowStage,
} from "./types";

type UninstallScanStage = Extract<
  WorkflowStage,
  { kind: "uninstall-and-scan" }
>;

interface WizardUninstallScanStepProps {
  stage: UninstallScanStage;
  onSelectMode: (mode: ScanMode) => void;
  onCancel: () => void;
  onRunScan: () => void;
}

export function WizardUninstallScanStep({
  stage,
  onSelectMode,
  onCancel,
  onRunScan,
}: WizardUninstallScanStepProps) {
  return (
    <div className="flex flex-1 flex-col overflow-hidden rounded-xl border border-border-subtle bg-panel">
      <WizardStepper step={2} />

      <div className="flex-1 space-y-5 p-5">
        <div className="flex items-center gap-3">
          <AppIconBadge app={stage.app} />
          <div>
            <h3 className="text-sm font-semibold text-ink">
              {stage.resumedAfterReboot
                ? `Resumed Uninstall — ${stage.app.displayName}`
                : `Ready to Scan Leftovers — ${stage.app.displayName}`}
            </h3>
            <p className="mt-0.5 text-xs text-ink-secondary">
              Make sure the program&apos;s built-in uninstaller window has
              finished closing, then choose a scanning mode and click Scan.
            </p>
          </div>
        </div>

        <ul className="space-y-2 rounded-lg border border-border-subtle bg-recessed p-3.5 text-xs">
          <li className="flex items-center gap-2 text-ink">
            <CheckCircle className="h-4 w-4 shrink-0 text-status-ready" />
            <span>
              Reboot-safe session recorded — leftover scan stays recoverable
              after restart.
            </span>
          </li>
          <li className="flex items-center gap-2 text-ink">
            <CheckCircle
              className={`h-4 w-4 shrink-0 ${
                stage.restorePointCreated
                  ? "text-status-ready"
                  : "text-ink-muted"
              }`}
            />
            <span>{stage.restorePointNote}</span>
          </li>
          <li className="flex items-center gap-2 text-ink">
            {stage.nativeResult?.brokenMsiDetected ? (
              <Warning className="h-4 w-4 shrink-0 text-sunset-text" />
            ) : (
              <CheckCircle className="h-4 w-4 shrink-0 text-status-ready" />
            )}
            <span>
              {stage.nativeResult
                ? stage.nativeResult.message
                : stage.resumedAfterReboot
                  ? "Resumed after reboot/restart using saved application install metadata."
                  : "Skipped built-in uninstaller (manual leftover scan)."}
            </span>
          </li>
        </ul>

        <div>
          <div className="mb-2 text-xs font-semibold text-ink">
            Scanning mode
          </div>
          <div
            role="radiogroup"
            aria-label="Scanning mode"
            className="grid grid-cols-1 gap-2.5 md:grid-cols-3"
          >
            {SCAN_MODE_OPTIONS.map((opt) => {
              const selected = stage.scanMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  disabled={stage.scanning}
                  onClick={() => onSelectMode(opt.id)}
                  className={`flex cursor-pointer flex-col items-start rounded-lg border p-3 text-left transition-colors ${
                    selected
                      ? "border-sky-accent bg-sky-soft text-ink"
                      : "border-border-subtle bg-recessed text-ink-secondary hover:border-border-strong hover:text-ink"
                  }`}
                >
                  <span className="text-xs font-semibold text-ink">
                    {opt.title}
                  </span>
                  <span className="mt-1 text-[11px] leading-relaxed text-ink-muted">
                    {opt.description}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between gap-2 border-t border-border-subtle bg-panel-alt px-4 py-3">
        <button
          type="button"
          disabled={stage.scanning}
          onClick={onCancel}
          className={SUBTLE_BTN_CLASS}
        >
          <ArrowLeft className="h-3.5 w-3.5 text-ink-secondary" />
          <span>Cancel</span>
        </button>

        <button
          type="button"
          disabled={stage.scanning}
          onClick={onRunScan}
          className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-cta px-4 text-xs font-semibold text-cta-ink transition-colors hover:bg-cta-hover disabled:opacity-55"
        >
          {stage.scanning ? (
            <CircleNotch className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <MagnifyingGlass className="h-3.5 w-3.5" />
          )}
          <span>{stage.scanning ? "Scanning..." : "Scan"}</span>
        </button>
      </div>
    </div>
  );
}
