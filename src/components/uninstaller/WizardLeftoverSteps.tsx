import {
  CheckCircle,
  Database,
  File,
  Folder,
  CircleNotch,
  Shield,
  Trash,
} from "@phosphor-icons/react";

import { formatBytes } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import { RegistryTreeView } from "../RegistryTreeView";
import { WizardStepper } from "./UninstallerShared";
import {
  SUBTLE_BTN_CLASS,
  formatShortDate,
  leftoverNeedsElevation,
  type WorkflowStage,
} from "./types";

type RegistryStage = Extract<WorkflowStage, { kind: "review-registry" }>;
type FilesStage = Extract<WorkflowStage, { kind: "review-files" }>;
type DoneStage = Extract<WorkflowStage, { kind: "done" }>;

export function WizardRegistryStep({
  stage,
  selectedIds,
  onSelectIds,
  onToggleId,
  onCancel,
  onFinish,
}: {
  stage: RegistryStage;
  selectedIds: Set<string>;
  onSelectIds: (ids: Set<string>) => void;
  onToggleId: (id: string) => void;
  onCancel: () => void;
  onFinish: (skipDeletion: boolean) => void;
}) {
  const { tx } = useI18n();
  const needsUac = stage.registryItems.some(
    (i) => selectedIds.has(i.id) && leftoverNeedsElevation(i),
  );

  return (
    <div className="flex flex-1 flex-col overflow-hidden rounded-xl border border-border-subtle bg-panel">
      <WizardStepper step={3} />

      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle px-4 py-3">
        <div>
          <h3 className="text-sm font-semibold text-ink">
            {tx(
              `Found Leftover Registry Items — ${stage.app.displayName}`,
              `Tìm thấy khóa Registry sót lại — ${stage.app.displayName}`,
            )}
          </h3>
          <p className="mt-0.5 text-xs text-ink-secondary">
            {tx(
              "System parent keys are protected. Only bold leftover keys and app-specific values can be selected and backed up to",
              "Các khóa cha hệ thống luôn được bảo vệ. Chỉ các khóa in đậm và giá trị riêng của app mới được chọn và tự sao lưu ra",
            )}{" "}
            <code>.reg</code>{" "}
            {tx("before deletion.", "trước khi xóa.")}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-panel-alt px-4 py-2 text-xs">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() =>
              onSelectIds(
                new Set(
                  stage.registryItems
                    .filter((i) => i.confidence === "high")
                    .map((i) => i.id),
                ),
              )
            }
            className="h-7 cursor-pointer rounded-lg border border-border-subtle bg-subtle px-2.5 text-[11.5px] font-medium text-ink hover:bg-subtle-hover"
          >
            {tx("Select High Only", "Chỉ chọn mức Cao")}
          </button>
          <button
            type="button"
            onClick={() =>
              onSelectIds(new Set(stage.registryItems.map((i) => i.id)))
            }
            className="h-7 cursor-pointer rounded-lg border border-border-subtle bg-subtle px-2.5 text-[11.5px] font-medium text-ink hover:bg-subtle-hover"
          >
            {tx("Select All", "Chọn tất cả")}
          </button>
          <button
            type="button"
            onClick={() => onSelectIds(new Set())}
            className="h-7 cursor-pointer rounded-lg border border-border-subtle bg-subtle px-2.5 text-[11.5px] font-medium text-ink-secondary hover:bg-subtle-hover hover:text-ink"
          >
            {tx("Clear", "Bỏ chọn")}
          </button>
        </div>

        <div className="flex items-center gap-3 text-[11.5px] text-ink-muted tabular-nums">
          <span>
            {tx("Keys:", "Khóa:")}{" "}
            {
              stage.registryItems.filter((i) => i.kind === "registryKey")
                .length
            }
          </span>
          <span>
            {tx("Values:", "Giá trị:")}{" "}
            {
              stage.registryItems.filter((i) => i.kind === "registryValue")
                .length
            }
          </span>
          {stage.scan.skippedBlockedCount > 0 && (
            <span className="font-medium text-status-ready">
              {tx(
                `${stage.scan.skippedBlockedCount} protected shielded`,
                `Đã bảo vệ ${stage.scan.skippedBlockedCount} mục hệ thống`,
              )}
            </span>
          )}
        </div>
      </div>

      <RegistryTreeView
        items={stage.registryItems}
        selectedIds={selectedIds}
        onToggleId={onToggleId}
      />

      <div className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle bg-panel-alt px-4 py-3">
        <button
          type="button"
          disabled={stage.cleaning}
          onClick={onCancel}
          className={SUBTLE_BTN_CLASS}
        >
          {tx("Cancel", "Hủy")}
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={stage.cleaning}
            onClick={() => onFinish(true)}
            className={SUBTLE_BTN_CLASS}
          >
            <span>
              {stage.fileItems.length > 0
                ? tx("Skip to Files", "Bỏ qua sang Tệp")
                : tx("Skip", "Bỏ qua")}
            </span>
          </button>

          <button
            type="button"
            disabled={stage.cleaning || selectedIds.size === 0}
            onClick={() => onFinish(false)}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-cta px-3.5 text-xs font-semibold text-cta-ink transition-colors hover:bg-cta-hover disabled:cursor-not-allowed disabled:opacity-45"
          >
            {stage.cleaning ? (
              <CircleNotch className="h-3.5 w-3.5 animate-spin" />
            ) : needsUac ? (
              <Shield className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Database className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>
              {stage.cleaning
                ? tx("Cleaning Registry...", "Đang dọn Registry...")
                : tx(
                    `Delete Selected (${selectedIds.size}) & Next`,
                    `Xóa mục đã chọn (${selectedIds.size}) & Tiếp tục`,
                  )}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}

export function WizardFilesStep({
  stage,
  selectedIds,
  onSelectIds,
  onToggleId,
  onCancel,
  onFinish,
}: {
  stage: FilesStage;
  selectedIds: Set<string>;
  onSelectIds: (ids: Set<string>) => void;
  onToggleId: (id: string) => void;
  onCancel: () => void;
  onFinish: (skipDeletion: boolean) => void;
}) {
  const { tx } = useI18n();
  const needsUac = stage.fileItems.some(
    (i) => selectedIds.has(i.id) && leftoverNeedsElevation(i),
  );

  return (
    <div className="flex flex-1 flex-col overflow-hidden rounded-xl border border-border-subtle bg-panel">
      <WizardStepper step={4} />

      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle px-4 py-3">
        <div>
          <h3 className="text-sm font-semibold text-ink">
            {tx(
              `Found Leftover Files & Folders — ${stage.app.displayName}`,
              `Tìm thấy Tệp & Thư mục sót lại — ${stage.app.displayName}`,
            )}
          </h3>
          <p className="mt-0.5 text-xs text-ink-secondary">
            {tx(
              "Selected items are soft-deleted safely into the Windows Recycle Bin.",
              "Các mục được chọn sẽ chuyển an toàn vào Thùng rác Windows.",
            )}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-panel-alt px-4 py-2 text-xs">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() =>
              onSelectIds(
                new Set(
                  stage.fileItems
                    .filter((i) => i.confidence === "high")
                    .map((i) => i.id),
                ),
              )
            }
            className="h-7 cursor-pointer rounded-lg border border-border-subtle bg-subtle px-2.5 text-[11.5px] font-medium text-ink hover:bg-subtle-hover"
          >
            {tx("Select High Only", "Chỉ chọn mức Cao")}
          </button>
          <button
            type="button"
            onClick={() =>
              onSelectIds(new Set(stage.fileItems.map((i) => i.id)))
            }
            className="h-7 cursor-pointer rounded-lg border border-border-subtle bg-subtle px-2.5 text-[11.5px] font-medium text-ink hover:bg-subtle-hover"
          >
            {tx("Select All", "Chọn tất cả")}
          </button>
          <button
            type="button"
            onClick={() => onSelectIds(new Set())}
            className="h-7 cursor-pointer rounded-lg border border-border-subtle bg-subtle px-2.5 text-[11.5px] font-medium text-ink-secondary hover:bg-subtle-hover hover:text-ink"
          >
            {tx("Clear", "Bỏ chọn")}
          </button>
        </div>

        <div className="flex items-center gap-3 text-[11.5px] text-ink-muted tabular-nums">
          <span>
            {tx("Folders:", "Thư mục:")}{" "}
            {stage.fileItems.filter((i) => i.kind === "directory").length}
          </span>
          <span>
            {tx("Files:", "Tệp:")}{" "}
            {stage.fileItems.filter((i) => i.kind === "file").length}
          </span>
          <span className="font-medium text-ink-secondary">
            {tx("Total:", "Tổng:")}{" "}
            {formatBytes(
              stage.fileItems.reduce((acc, i) => acc + i.sizeBytes, 0),
            )}
          </span>
        </div>
      </div>

      <ul
        className="max-h-[380px] divide-y divide-border-subtle overflow-y-auto bg-row"
        aria-label="Detected leftover files and folders"
      >
        {stage.fileItems.map((item) => {
          const checked = selectedIds.has(item.id);
          const isHigh = item.confidence === "high";
          const modifiedLabel = formatShortDate(item.modifiedAtMs);
          return (
            <li
              key={item.id}
              className={`px-4 py-2.5 transition-colors ${
                checked ? "bg-sky-soft" : "hover:bg-row-hover"
              }`}
            >
              <label className="flex cursor-pointer items-start gap-3">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => onToggleId(item.id)}
                  aria-label={`Select ${item.path}`}
                  className="mt-0.5 h-3.5 w-3.5 accent-cta"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    {item.kind === "directory" ? (
                      <Folder className="h-3.5 w-3.5 shrink-0 text-sky-text" />
                    ) : (
                      <File className="h-3.5 w-3.5 shrink-0 text-ink-secondary" />
                    )}
                    <span className="break-all font-mono text-xs text-ink">
                      {item.path}
                    </span>
                    <span
                      className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] font-semibold uppercase ${
                        isHigh
                          ? "bg-status-ready-soft text-status-ready"
                          : "bg-sunset-soft text-sunset-text"
                      }`}
                    >
                      {item.confidence}
                    </span>
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-ink-muted">
                    <span>{item.reason}</span>
                    <span className="flex items-center gap-2.5 tabular-nums">
                      {modifiedLabel && <span>{modifiedLabel}</span>}
                      {item.sizeBytes > 0 && (
                        <span className="font-medium text-ink-secondary">
                          {formatBytes(item.sizeBytes)}
                        </span>
                      )}
                    </span>
                  </div>
                </div>
              </label>
            </li>
          );
        })}
      </ul>

      <div className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t border-border-subtle bg-panel-alt px-4 py-3">
        <button
          type="button"
          disabled={stage.cleaning}
          onClick={onCancel}
          className={SUBTLE_BTN_CLASS}
        >
          {tx("Cancel", "Hủy")}
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={stage.cleaning}
            onClick={() => onFinish(true)}
            className={SUBTLE_BTN_CLASS}
          >
            {tx("Skip & Finish", "Bỏ qua & Hoàn tất")}
          </button>

          <button
            type="button"
            disabled={stage.cleaning || selectedIds.size === 0}
            title={
              needsUac
                ? tx(
                    "Automatically requests Windows Administrator (UAC) permission for Program Files or ProgramData",
                    "Tự động xin quyền Quản trị Windows (UAC) cho Program Files hoặc ProgramData",
                  )
                : tx(
                    "Move selected leftovers to Recycle Bin",
                    "Chuyển tệp thừa đã chọn vào Thùng rác",
                  )
            }
            onClick={() => onFinish(false)}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-cta px-3.5 text-xs font-semibold text-cta-ink transition-colors hover:bg-cta-hover disabled:cursor-not-allowed disabled:opacity-45"
          >
            {stage.cleaning ? (
              <CircleNotch className="h-3.5 w-3.5 animate-spin" />
            ) : needsUac ? (
              <Shield className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Trash className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>
              {stage.cleaning
                ? tx("Moving to Recycle Bin...", "Đang chuyển vào Thùng rác...")
                : tx(
                    `Move to Recycle Bin (${selectedIds.size})`,
                    `Chuyển vào Thùng rác (${selectedIds.size})`,
                  )}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}

export function WizardDoneSummary({
  stage,
  onDone,
}: {
  stage: DoneStage;
  onDone: () => void;
}) {
  const { tx } = useI18n();
  return (
    <div className="rounded-xl border border-border-subtle bg-panel p-5">
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-start gap-2.5">
          <CheckCircle className="mt-0.5 h-4 w-4 shrink-0 text-status-ready" />
          <div>
            <h3 className="text-sm font-semibold text-ink">
              {tx(
                `Deep cleanup complete — ${stage.app.displayName}`,
                `Dọn dẹp sâu hoàn tất — ${stage.app.displayName}`,
              )}
            </h3>
            <p className="mt-0.5 text-xs text-ink-secondary">
              {stage.report.restorePointNote}
            </p>
          </div>
        </div>
        <button type="button" onClick={onDone} className={SUBTLE_BTN_CLASS}>
          {tx("Done", "Xong")}
        </button>
      </div>

      <dl className="mt-4 grid grid-cols-3 divide-x divide-border-subtle rounded-lg border border-border-subtle bg-recessed text-xs">
        <div className="px-3.5 py-2.5">
          <dt className="text-ink-muted">
            {tx("Moved to Recycle Bin", "Đã chuyển vào Thùng rác")}
          </dt>
          <dd className="mt-1 text-base font-semibold text-ink tabular-nums">
            {stage.report.trashedFiles.length}
          </dd>
        </div>
        <div className="px-3.5 py-2.5">
          <dt className="text-ink-muted">
            {tx("Registry Entries Removed", "Khóa Registry đã xóa")}
          </dt>
          <dd className="mt-1 text-base font-semibold text-ink tabular-nums">
            {stage.report.deletedRegistryKeys.length}
          </dd>
        </div>
        <div className="px-3.5 py-2.5">
          <dt className="text-ink-muted">
            {tx("Blocked by Safety Layer", "Đã chặn bởi lớp bảo vệ")}
          </dt>
          <dd className="mt-1 text-base font-semibold text-status-ready tabular-nums">
            {stage.report.blockedItems.length}
          </dd>
        </div>
      </dl>

      {stage.report.backupRegFiles.length > 0 && (
        <div className="mt-4 border-t border-border-subtle pt-3 text-xs">
          <div className="mb-1.5 font-medium text-ink">
            {tx("Registry Backups (.reg)", "Bản sao lưu Registry (.reg)")}
          </div>
          <ul className="space-y-1 font-mono text-[11px] text-ink-muted">
            {stage.report.backupRegFiles.map((file) => (
              <li key={file} className="break-all">
                {file}
              </li>
            ))}
          </ul>
        </div>
      )}

      {stage.report.failedItems.length > 0 && (
        <div className="mt-3 rounded-lg border border-status-error-border bg-status-error-soft p-3 text-xs text-status-error">
          <div className="mb-1 font-medium">
            {tx("Skipped due to errors", "Bỏ qua do lỗi")}
          </div>
          <ul className="space-y-1">
            {stage.report.failedItems.map((fail) => (
              <li key={fail.path}>
                <span className="font-mono">{fail.path}</span>: {fail.error}
              </li>
            ))}
          </ul>
          {stage.report.failedItems.some((fail) =>
            /uac|administrator|access denied|locked/i.test(fail.error),
          ) && (
            <p className="mt-2 border-t border-status-error-border pt-2 text-[11.5px] text-sunset-text">
              {tx(
                "If a file or shell extension DLL is still held open by Windows Explorer, restart Windows once and run Force Scan Leftovers from the app menu to finish removing it.",
                "Nếu tệp hoặc DLL tiện ích mở rộng vẫn đang bị Windows Explorer giữ khóa, hãy khởi động lại Windows rồi chọn Cưỡng chế quét tệp thừa trong menu ứng dụng để dọn nốt.",
              )}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
