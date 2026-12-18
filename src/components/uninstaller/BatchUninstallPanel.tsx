import {
  ArrowLeft,
  CheckCircle,
  CircleNotch,
  ShieldCheck,
  StopCircle,
  Trash,
  WarningCircle,
} from "@phosphor-icons/react";

import { formatBytes } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import type { InstalledApp } from "../../lib/tauri";
import { AppIconBadge } from "./UninstallerShared";
import { SUBTLE_BTN_CLASS, isKnownStoreBloatware } from "./types";

interface BatchResultRow {
  appId: string;
  displayName: string;
  status: "pending" | "running" | "done" | "failed" | "skipped";
  message?: string;
}

interface BatchUninstallPanelProps {
  apps: InstalledApp[];
  createRestorePoint: boolean;
  running: boolean;
  finished: boolean;
  stopRequested: boolean;
  currentIndex: number;
  restorePointNote: string | null;
  results: BatchResultRow[];
  onToggleRestorePoint: (next: boolean) => void;
  onStart: () => void;
  onRequestStop: () => void;
  onBack: () => void;
}

export function BatchUninstallPanel({
  apps,
  createRestorePoint,
  running,
  finished,
  stopRequested,
  currentIndex,
  restorePointNote,
  results,
  onToggleRestorePoint,
  onStart,
  onRequestStop,
  onBack,
}: BatchUninstallPanelProps) {
  const { tx } = useI18n();
  const doneCount = results.filter((r) => r.status === "done").length;
  const failedCount = results.filter((r) => r.status === "failed").length;
  const totalEstBytes = apps.reduce((s, a) => s + a.estimatedSizeKb * 1024, 0);

  return (
    <div
      data-testid="batch-uninstall-panel"
      className="flex flex-col gap-4 rounded-xl border border-border-subtle bg-panel p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border-subtle pb-4">
        <div>
          <h3 className="text-sm font-semibold text-ink">
            {finished
              ? tx(
                  `Batch Uninstall Complete (${doneCount}/${apps.length})`,
                  `Hoàn tất gỡ hàng loạt (${doneCount}/${apps.length})`,
                )
              : running
                ? tx(
                    `Uninstalling ${Math.min(currentIndex + 1, apps.length)} of ${apps.length}...`,
                    `Đang gỡ ứng dụng ${Math.min(currentIndex + 1, apps.length)} / ${apps.length}...`,
                  )
                : tx(
                    `Confirm Batch Uninstall (${apps.length} apps)`,
                    `Xác nhận gỡ hàng loạt (${apps.length} ứng dụng)`,
                  )}
          </h3>
          <p className="mt-1 text-xs text-ink-muted">
            {tx(
              "Applications are uninstalled sequentially one by one. You can stop the queue safely after the current app finishes.",
              "Các ứng dụng sẽ được gỡ tuần tự từng cái một. Bạn có thể dừng hàng đợi an toàn sau khi ứng dụng hiện tại chạy xong.",
            )}
            {totalEstBytes > 0 && ` · ~${formatBytes(totalEstBytes)}`}
          </p>
        </div>

        <button
          type="button"
          disabled={running}
          onClick={onBack}
          className={SUBTLE_BTN_CLASS}
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          <span>{tx("Back to Apps", "Quay lại danh sách")}</span>
        </button>
      </div>

      {/* Optional System Restore Point before batch starts */}
      {!running && !finished && (
        <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-border-subtle bg-recessed px-3.5 py-2.5 text-xs">
          <input
            type="checkbox"
            checked={createRestorePoint}
            onChange={(e) => onToggleRestorePoint(e.target.checked)}
            className="h-4 w-4 cursor-pointer rounded border-border-strong accent-sky-accent"
          />
          <ShieldCheck className="h-4 w-4 shrink-0 text-status-ready" />
          <span className="text-ink">
            {tx(
              "Create a Windows System Restore Point before starting batch uninstall (recommended)",
              "Tạo điểm khôi phục hệ thống (System Restore Point) trước khi gỡ hàng loạt (khuyên dùng)",
            )}
          </span>
        </label>
      )}

      {restorePointNote && (
        <div className="flex items-center gap-2 rounded-lg border border-border-subtle bg-recessed px-3 py-2 text-xs text-ink-secondary">
          <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-status-ready" />
          <span>{restorePointNote}</span>
        </div>
      )}

      {/* App queue list */}
      <ul className="max-h-72 divide-y divide-border-subtle overflow-y-auto rounded-xl border border-border-subtle bg-recessed/50">
        {apps.map((app, idx) => {
          const row = results[idx] ?? {
            appId: app.id,
            displayName: app.displayName,
            status: "pending" as const,
          };
          const bloat = isKnownStoreBloatware(app);
          return (
            <li
              key={app.id}
              data-testid={`batch-row-${app.id}`}
              className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <AppIconBadge app={app} />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="truncate font-medium text-ink">
                      {app.displayName}
                    </span>
                    {bloat && (
                      <span className="rounded bg-sunset-soft px-1.5 py-0.5 text-[11px] font-medium text-sunset-text">
                        Bloatware
                      </span>
                    )}
                  </div>
                  {row.message && (
                    <p className="mt-0.5 truncate text-[11px] text-ink-muted">
                      {row.message}
                    </p>
                  )}
                </div>
              </div>

              <div className="shrink-0">
                {row.status === "running" ? (
                  <span className="inline-flex items-center gap-1.5 font-medium text-sky-text">
                    <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                    {tx("Uninstalling...", "Đang gỡ...")}
                  </span>
                ) : row.status === "done" ? (
                  <span className="inline-flex items-center gap-1 font-medium text-status-ready">
                    <CheckCircle className="h-3.5 w-3.5" weight="fill" />
                    {tx("Removed", "Đã gỡ")}
                  </span>
                ) : row.status === "failed" ? (
                  <span className="inline-flex items-center gap-1 font-medium text-status-error">
                    <WarningCircle className="h-3.5 w-3.5" />
                    {tx("Failed", "Thất bại")}
                  </span>
                ) : row.status === "skipped" ? (
                  <span className="text-ink-muted">{tx("Skipped", "Đã bỏ qua")}</span>
                ) : (
                  <span className="text-ink-muted">{tx("Queued", "Chờ gỡ")}</span>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      {/* Action footer */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <span className="text-xs text-ink-muted">
          {finished
            ? failedCount > 0
              ? tx(
                  `${doneCount} removed · ${failedCount} failed`,
                  `Đã gỡ ${doneCount} · ${failedCount} thất bại`,
                )
              : tx(
                  `All ${doneCount} app(s) removed cleanly.`,
                  `Đã gỡ sạch toàn bộ ${doneCount} ứng dụng.`,
                )
            : running && stopRequested
              ? tx(
                  "Stopping after current application finishes...",
                  "Sẽ dừng sau khi ứng dụng hiện tại hoàn tất...",
                )
              : ""}
        </span>

        <div className="flex items-center gap-2">
          {running ? (
            <button
              type="button"
              disabled={stopRequested}
              onClick={onRequestStop}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-status-error/40 bg-status-error-soft px-3.5 text-xs font-semibold text-status-error disabled:opacity-50"
            >
              <StopCircle className="h-3.5 w-3.5" />
              <span>{tx("Stop Queue", "Dừng hàng đợi")}</span>
            </button>
          ) : finished ? (
            <button
              type="button"
              data-testid="batch-done-back-btn"
              onClick={onBack}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-cta px-4 text-xs font-semibold text-cta-ink transition-colors hover:bg-cta-hover"
            >
              <span>{tx("Done", "Hoàn tất")}</span>
            </button>
          ) : (
            <button
              type="button"
              data-testid="batch-start-confirm-btn"
              onClick={onStart}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-status-error-cta px-4 text-xs font-semibold text-status-error-cta-ink transition-colors hover:bg-status-error-cta-hover"
            >
              <Trash className="h-3.5 w-3.5" weight="bold" />
              <span>
                {tx(
                  `Uninstall ${apps.length} App(s)`,
                  `Gỡ ${apps.length} ứng dụng`,
                )}
              </span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
