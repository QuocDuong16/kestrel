import {
  WarningCircle,
  Warning,
  CircleNotch,
  Shield,
  Wrench,
} from "@phosphor-icons/react";

import { formatBytes } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { AppIconBadge, WizardStepper } from "./UninstallerShared";
import {
  SUBTLE_BTN_CLASS,
  formatInstallDate,
  type WorkflowStage,
} from "./types";

type ConfirmStage = Extract<WorkflowStage, { kind: "confirm-uninstall" }>;

interface WizardConfirmStepProps {
  stage: ConfirmStage;
  onToggleCloseProcesses: (checked: boolean) => void;
  onToggleRestorePoint: (checked: boolean) => void;
  onCancel: () => void;
  onContinue: () => void;
  onForceUninstall: () => void;
}

export function WizardConfirmStep({
  stage,
  onToggleCloseProcesses,
  onToggleRestorePoint,
  onCancel,
  onContinue,
  onForceUninstall,
}: WizardConfirmStepProps) {
  const { tx } = useI18n();
  return (
    <div className="flex flex-1 flex-col overflow-hidden rounded-xl border border-border-subtle bg-panel">
      <WizardStepper step={1} />

      <div className="flex-1 space-y-4 p-5">
        <div className="flex items-start gap-3.5">
          <AppIconBadge app={stage.app} size="lg" />
          <div className="min-w-0 flex-1">
            <h3 className="text-sm font-semibold text-ink">
              {tx(
                `Uninstall ${stage.app.displayName}?`,
                `Gỡ cài đặt ${stage.app.displayName}?`,
              )}
            </h3>
            <p className="mt-0.5 text-xs text-ink-secondary">
              {[
                stage.app.publisher,
                stage.app.displayVersion
                  ? `v${stage.app.displayVersion}`
                  : null,
                stage.app.architecture || null,
                stage.app.estimatedSizeKb > 0
                  ? formatBytes(stage.app.estimatedSizeKb * 1024)
                  : null,
                formatInstallDate(stage.app.installDate) || null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>

            {(stage.app.installLocation || stage.app.uninstallString) && (
              <dl className="mt-3 space-y-1.5 rounded-lg border border-border-subtle bg-recessed p-3 text-[11.5px]">
                {stage.app.installLocation && (
                  <div className="flex gap-2">
                    <dt className="w-24 shrink-0 text-ink-muted">
                      {tx("Install path", "Đường dẫn cài")}
                    </dt>
                    <dd className="min-w-0 break-all font-mono text-ink">
                      {stage.app.installLocation}
                    </dd>
                  </div>
                )}
                {stage.app.uninstallString && (
                  <div className="flex gap-2">
                    <dt className="w-24 shrink-0 text-ink-muted">
                      {tx("Uninstaller", "Trình gỡ")}
                    </dt>
                    <dd className="min-w-0 break-all font-mono text-ink-secondary">
                      <span>{stage.app.uninstallString}</span>
                      {stage.msiHealth?.rewriteIToX && (
                        <span className="ml-2 inline-flex rounded bg-sky-soft px-1.5 py-0.5 font-sans text-[11px] font-medium text-sky-text">
                          {tx("Auto-fix: /I → /X", "Tự sửa: /I → /X")}
                        </span>
                      )}
                    </dd>
                  </div>
                )}
              </dl>
            )}
          </div>
        </div>

        {stage.checkingProcesses ? (
          <div className="flex items-center gap-2 rounded-lg border border-border-subtle bg-recessed px-3 py-2 text-xs text-ink-muted">
            <CircleNotch className="h-3.5 w-3.5 animate-spin text-sky-text" />
            <span>
              {tx(
                "Checking for running application processes...",
                "Đang kiểm tra các tiến trình ứng dụng đang chạy...",
              )}
            </span>
          </div>
        ) : (
          stage.processes.length > 0 && (
            <div className="rounded-lg border border-sunset-accent/50 bg-sunset-soft p-3.5 text-xs">
              <div className="flex items-start gap-2.5">
                <WarningCircle className="mt-0.5 h-4 w-4 shrink-0 text-sunset-text" />
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-ink">
                    {tx(
                      `${stage.app.displayName} is currently running (${stage.processes.length} ${stage.processes.length === 1 ? "process" : "processes"})`,
                      `${stage.app.displayName} hiện đang chạy (${stage.processes.length} tiến trình)`,
                    )}
                  </div>
                  <ul className="mt-1.5 space-y-0.5 font-mono text-[11px] text-ink-secondary">
                    {stage.processes.map((proc) => (
                      <li key={proc.pid}>
                        {proc.name} (PID {proc.pid})
                      </li>
                    ))}
                  </ul>
                  <label className="mt-2.5 flex cursor-pointer items-center gap-2 text-xs text-ink">
                    <input
                      type="checkbox"
                      checked={stage.closeProcessesFirst}
                      onChange={(event) =>
                        onToggleCloseProcesses(event.target.checked)
                      }
                      className="h-3.5 w-3.5 accent-cta"
                    />
                    <span>
                      {tx(
                        "Close running processes automatically before uninstalling",
                        "Tự động đóng các tiến trình đang chạy trước khi gỡ",
                      )}
                    </span>
                  </label>
                </div>
              </div>
            </div>
          )
        )}

        {stage.msiHealth?.missingSourceDetected && (
          <div
            data-testid="broken-msi-autodetect-banner"
            className="rounded-lg border border-sunset-accent/60 bg-sunset-soft p-3.5 text-xs"
          >
            <div className="flex items-start gap-2.5">
              <Warning className="mt-0.5 h-4 w-4 shrink-0 text-sunset-text" />
              <div className="min-w-0 flex-1">
                <div className="font-semibold text-ink">
                  {tx(
                    "Broken MSI installer source auto-detected",
                    "Tự động phát hiện bộ cài MSI bị hỏng nguồn",
                  )}
                </div>
                <p className="mt-1 text-ink-secondary">
                  {stage.msiHealth.reason ??
                    tx(
                      "The original .msi package source is missing. Standard MsiExec may fail with error 1612.",
                      "Tệp nguồn .msi gốc đã bị thiếu. Trình gỡ MsiExec chuẩn có thể báo lỗi 1612.",
                    )}
                </p>
                {stage.msiHealth.missingPath && (
                  <p className="mt-1 break-all font-mono text-[11px] text-ink-muted">
                    {tx("Missing source:", "Nguồn bị thiếu:")}{" "}
                    {stage.msiHealth.missingPath}
                  </p>
                )}
                <p className="mt-1.5 text-[11px] text-ink-secondary">
                  {tx(
                    "Use Force Uninstall & Scan below to skip the broken Windows MSI dialog and safely review its files, Uninstall entry, and MSI registration with .reg backup + Recycle Bin.",
                    "Dùng nút Cưỡng chế gỡ & Quét bên dưới để bỏ qua hộp thoại lỗi Windows MSI và duyệt an toàn các tệp, mục Uninstall, đăng ký MSI với sao lưu .reg + Thùng rác.",
                  )}
                </p>
              </div>
            </div>
          </div>
        )}

        <div className="space-y-2 rounded-lg border border-border-subtle bg-panel-alt p-3.5">
          <label className="flex cursor-pointer items-start gap-2.5 text-xs text-ink">
            <input
              type="checkbox"
              disabled={stage.busy}
              checked={stage.createRestorePoint}
              onChange={(event) => onToggleRestorePoint(event.target.checked)}
              className="mt-0.5 h-3.5 w-3.5 accent-cta"
            />
            <span>
              <span className="block font-medium text-ink">
                {tx(
                  "Create a Windows System Restore Point before uninstalling",
                  "Tạo Điểm khôi phục hệ thống Windows trước khi gỡ",
                )}
              </span>
              <span className="mt-0.5 block text-[11px] text-ink-muted">
                {tx(
                  "Prompts Windows Administrator (UAC) automatically. Kestrel also saves this session to disk so you can resume leftover scanning even if the uninstaller triggers a reboot.",
                  "Tự động hỏi quyền Quản trị (UAC). Kestrel cũng lưu phiên này ra đĩa để bạn tiếp tục quét tệp thừa ngay cả khi trình gỡ yêu cầu khởi động lại máy.",
                )}
              </span>
            </span>
          </label>
        </div>

        {stage.busy && (
          <div className="flex items-center gap-2.5 rounded-lg border border-sky-accent/50 bg-sky-soft px-3.5 py-2.5 text-xs text-ink">
            <CircleNotch className="h-4 w-4 shrink-0 animate-spin text-sky-text" />
            <span>{stage.busyLabel}</span>
          </div>
        )}
      </div>

      <div className="flex items-center justify-end gap-2 border-t border-border-subtle bg-panel-alt px-4 py-3">
        <button
          type="button"
          disabled={stage.busy}
          onClick={onCancel}
          className={SUBTLE_BTN_CLASS}
        >
          {tx("Cancel", "Hủy")}
        </button>
        {stage.msiHealth?.missingSourceDetected && (
          <button
            type="button"
            data-testid="force-uninstall-msi-btn"
            disabled={stage.busy || stage.checkingProcesses}
            onClick={onForceUninstall}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-sunset-accent bg-sunset-soft px-3.5 text-xs font-semibold text-sunset-text transition-colors hover:bg-sunset-accent/25 disabled:opacity-55"
          >
            {stage.busy ? (
              <CircleNotch className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Wrench className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{tx("Force Uninstall & Scan", "Cưỡng chế gỡ & Quét")}</span>
          </button>
        )}
        <button
          type="button"
          disabled={stage.busy || stage.checkingProcesses}
          onClick={onContinue}
          className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-cta px-4 text-xs font-semibold text-cta-ink transition-colors hover:bg-cta-hover disabled:opacity-55"
        >
          {stage.busy ? (
            <CircleNotch className="h-3.5 w-3.5 animate-spin" />
          ) : stage.createRestorePoint ? (
            <Shield className="h-3.5 w-3.5" aria-hidden="true" />
          ) : null}
          <span>
            {stage.busy
              ? tx("Working...", "Đang xử lý...")
              : tx("Continue", "Tiếp tục")}
          </span>
        </button>
      </div>
    </div>
  );
}
