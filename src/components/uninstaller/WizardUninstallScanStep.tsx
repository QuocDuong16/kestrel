import {
  Warning,
  ArrowLeft,
  CheckCircle,
  CircleNotch,
  MagnifyingGlass,
} from "@phosphor-icons/react";

import { useI18n } from "../../lib/i18n";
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
  const { tx } = useI18n();
  return (
    <div className="flex flex-1 flex-col overflow-hidden rounded-xl border border-border-subtle bg-panel">
      <WizardStepper step={2} />

      <div className="flex-1 space-y-5 p-5">
        <div className="flex items-center gap-3">
          <AppIconBadge app={stage.app} />
          <div>
            <h3 className="text-sm font-semibold text-ink">
              {stage.resumedAfterReboot
                ? tx(
                    `Resumed Uninstall — ${stage.app.displayName}`,
                    `Tiếp tục gỡ cài đặt — ${stage.app.displayName}`,
                  )
                : tx(
                    `Ready to Scan Leftovers — ${stage.app.displayName}`,
                    `Sẵn sàng quét tệp thừa — ${stage.app.displayName}`,
                  )}
            </h3>
            <p className="mt-0.5 text-xs text-ink-secondary">
              {tx(
                "Make sure the program's built-in uninstaller window has finished closing, then choose a scanning mode and click Scan.",
                "Hãy đảm bảo cửa sổ trình gỡ gốc của ứng dụng đã đóng hoàn toàn, sau đó chọn chế độ quét và bấm Quét.",
              )}
            </p>
          </div>
        </div>

        <ul className="space-y-2 rounded-lg border border-border-subtle bg-recessed p-3.5 text-xs">
          <li className="flex items-center gap-2 text-ink">
            <CheckCircle className="h-4 w-4 shrink-0 text-status-ready" />
            <span>
              {tx(
                "Reboot-safe session recorded — leftover scan stays recoverable after restart.",
                "Đã lưu phiên an toàn — có thể tiếp tục quét tệp thừa ngay cả sau khi khởi động lại.",
              )}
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
                  ? tx(
                      "Resumed after reboot/restart using saved application install metadata.",
                      "Đã khôi phục phiên sau khi khởi động lại bằng thông tin cài đặt đã lưu.",
                    )
                  : tx(
                      "Skipped built-in uninstaller (manual leftover scan).",
                      "Bỏ qua trình gỡ gốc (quét tệp thừa thủ công).",
                    )}
            </span>
          </li>
        </ul>

        <div>
          <div className="mb-2 text-xs font-semibold text-ink">
            {tx("Scanning mode", "Chế độ quét")}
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
                    {tx(opt.title, opt.titleVi)}
                  </span>
                  <span className="mt-1 text-[11px] leading-relaxed text-ink-muted">
                    {tx(opt.description, opt.descriptionVi)}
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
          <span>{tx("Cancel", "Hủy")}</span>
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
          <span>
            {stage.scanning
              ? tx("Scanning...", "Đang quét...")
              : tx("Scan", "Quét")}
          </span>
        </button>
      </div>
    </div>
  );
}
