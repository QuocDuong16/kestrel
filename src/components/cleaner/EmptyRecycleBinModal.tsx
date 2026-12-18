import { CircleNotch, Trash, Warning, X } from "@phosphor-icons/react";
import { useEffect } from "react";

import { formatBytes } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import type { RecycleBinInfo } from "../../lib/tauri";

interface EmptyRecycleBinModalProps {
  open: boolean;
  info: RecycleBinInfo;
  emptying: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export function EmptyRecycleBinModal({
  open,
  info,
  emptying,
  onCancel,
  onConfirm,
}: EmptyRecycleBinModalProps) {
  const { tx } = useI18n();

  useEffect(() => {
    if (!open) {
      return;
    }
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !emptying) {
        onCancel();
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [emptying, onCancel, open]);

  if (!open) {
    return null;
  }

  const isEmpty = info.itemCount === 0 && info.sizeBytes === 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="empty-recycle-bin-title"
      data-testid="empty-recycle-bin-modal"
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: "var(--backdrop-scrim)" }}
      onClick={() => {
        if (!emptying) onCancel();
      }}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-border-strong bg-panel p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-status-error/30 bg-status-error-soft text-status-error">
              <Warning className="h-5 w-5" weight="duotone" />
            </div>
            <div>
              <h3
                id="empty-recycle-bin-title"
                className="text-sm font-semibold text-ink"
              >
                {tx("Empty Recycle Bin?", "Dọn sạch Thùng rác?")}
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-ink-muted">
                {isEmpty
                  ? tx(
                      "Your Recycle Bin is currently empty.",
                      "Thùng rác của bạn hiện đang trống.",
                    )
                  : tx(
                      "This will permanently delete all items currently in the Recycle Bin. This action cannot be undone.",
                      "Thao tác này sẽ xóa vĩnh viễn toàn bộ tệp đang nằm trong Thùng rác và không thể hoàn tác.",
                    )}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={emptying}
            onClick={onCancel}
            aria-label={tx("Close modal", "Đóng hộp thoại")}
            className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-subtle hover:text-ink disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 flex items-center justify-between rounded-lg bg-recessed px-3.5 py-2.5 text-xs">
          <span className="text-ink-secondary">
            {tx("Items to permanently delete", "Mục sẽ xóa vĩnh viễn")}
          </span>
          <span className="font-mono font-semibold tabular-nums text-ink">
            {info.itemCount.toLocaleString()}{" "}
            {tx(
              info.itemCount === 1 ? "item" : "items",
              "mục",
            )}{" "}
            · {formatBytes(info.sizeBytes)}
          </span>
        </div>

        <div className="mt-5 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={emptying}
            onClick={onCancel}
            className="inline-flex h-8 cursor-pointer items-center rounded-lg border border-border-subtle bg-subtle px-3.5 text-xs font-medium text-ink transition-colors hover:border-border-strong hover:bg-subtle-hover disabled:opacity-50"
          >
            {tx("Cancel", "Hủy")}
          </button>
          <button
            type="button"
            data-testid="confirm-empty-recycle-bin-btn"
            disabled={emptying || isEmpty}
            onClick={onConfirm}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-status-error-cta px-3.5 text-xs font-semibold text-status-error-cta-ink transition-colors hover:bg-status-error-cta-hover disabled:cursor-not-allowed disabled:opacity-50"
          >
            {emptying ? (
              <CircleNotch className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Trash className="h-3.5 w-3.5" weight="bold" />
            )}
            <span>
              {emptying
                ? tx("Emptying...", "Đang dọn...")
                : tx("Empty Permanently", "Xóa vĩnh viễn")}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
