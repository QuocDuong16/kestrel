import {
  WarningCircle,
  Check,
  Copy,
  ArrowCounterClockwise,
  X,
} from "@phosphor-icons/react";
import { useCallback, useEffect, useState } from "react";

import { useI18n } from "../lib/i18n";
import type { DownloadItem } from "../lib/tauri";

interface DownloadErrorModalProps {
  item: DownloadItem;
  onClose: () => void;
  onRetry: (item: DownloadItem) => Promise<void>;
}

function resolveRecoveryHint(message: string): string {
  const lower = message.toLowerCase();
  if (
    lower.includes("unreachable") ||
    lower.includes("socket") ||
    lower.includes("timed out") ||
    lower.includes("name resolution") ||
    lower.includes("network")
  ) {
    return "Check your network connection, VPN/proxy settings, or whether the remote host blocks direct multi-connection requests.";
  }
  if (lower.includes("403") || lower.includes("401") || lower.includes("forbidden")) {
    return "The server rejected this link. Download links from social or cloud sites often expire or require fresh cookies from Chrome.";
  }
  if (lower.includes("404") || lower.includes("not found")) {
    return "The file could not be found at this URL. Verify the link is still valid in your browser.";
  }
  return "Copy the diagnostic details below or retry the transfer once the source link is reachable.";
}

export function DownloadErrorModal({
  item,
  onClose,
  onRetry,
}: DownloadErrorModalProps) {
  const { tx } = useI18n();
  const [copied, setCopied] = useState(false);
  const [retrying, setRetrying] = useState(false);

  const errorText =
    item.errorMessage?.trim() || "Transfer failed with an unspecified error.";
  const hint = resolveRecoveryHint(errorText);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onClose]);

  const handleCopy = useCallback(async () => {
    const report = [
      `File: ${item.filename}`,
      `Engine: ${item.engine}`,
      `URL: ${item.url}`,
      `Error: ${errorText}`,
    ].join("\n");
    try {
      await navigator.clipboard.writeText(report);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard unavailable in restricted contexts.
    }
  }, [errorText, item.engine, item.filename, item.url]);

  const handleRetry = useCallback(async () => {
    setRetrying(true);
    try {
      await onRetry(item);
      onClose();
    } finally {
      setRetrying(false);
    }
  }, [item, onClose, onRetry]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: "var(--backdrop-scrim)" }}
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="download-error-modal-title"
        onClick={(event) => event.stopPropagation()}
        className="w-full max-w-lg overflow-hidden rounded-xl border border-border-subtle bg-panel text-ink"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-border-subtle px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <WarningCircle className="h-4 w-4 shrink-0 text-status-error" />
            <h3
              id="download-error-modal-title"
              className="truncate text-[13.5px] font-semibold text-ink"
            >
              {tx("Download Failed", "Tải xuống thất bại")}
            </h3>
            <span className="shrink-0 rounded-md border border-border-subtle bg-recessed px-1.5 py-0.5 font-mono text-[11px] text-ink-secondary">
              {item.engine === "aria2" ? "Kestrel Native" : "yt-dlp"}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close error details"
            className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg text-ink-secondary transition-colors hover:bg-subtle-hover hover:text-ink"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Body */}
        <div className="space-y-3.5 p-4 text-xs">
          <div>
            <div className="mb-1 text-[11px] font-medium text-ink-secondary">
              {tx("File", "Tệp tin")}
            </div>
            <div className="truncate font-medium text-ink">{item.filename}</div>
          </div>

          <div>
            <div className="mb-1 text-[11px] font-medium text-ink-secondary">
              {tx("Source URL", "Đường dẫn gốc")}
            </div>
            <div className="max-h-16 overflow-y-auto break-all rounded-lg border border-border-subtle bg-recessed px-2.5 py-2 font-mono text-[11px] text-ink-secondary select-all">
              {item.url}
            </div>
          </div>

          <div>
            <div className="mb-1 text-[11px] font-medium text-ink-secondary">
              {tx("Error Message", "Chi tiết lỗi")}
            </div>
            <pre className="max-h-36 overflow-y-auto whitespace-pre-wrap break-words rounded-lg border border-status-error-border bg-status-error-soft px-2.5 py-2 font-mono text-[11.5px] leading-relaxed text-status-error select-all">
              {errorText}
            </pre>
          </div>

          <p className="text-[11.5px] leading-relaxed text-ink-secondary">
            {hint}
          </p>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-2 border-t border-border-subtle bg-panel-alt px-4 py-3">
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border-subtle bg-subtle px-3 text-xs font-medium text-ink transition-colors hover:border-border-strong hover:bg-subtle-hover"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-status-ready" />
                <span>{tx("Copied", "Đã chép")}</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5 text-ink-secondary" />
                <span>{tx("Copy Error", "Chép lỗi")}</span>
              </>
            )}
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-8 cursor-pointer items-center rounded-lg border border-border-subtle bg-subtle px-3 text-xs font-medium text-ink transition-colors hover:border-border-strong hover:bg-subtle-hover"
            >
              {tx("Close", "Đóng")}
            </button>
            <button
              type="button"
              disabled={retrying}
              onClick={() => void handleRetry()}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-cta px-3.5 text-xs font-semibold text-cta-ink transition-colors hover:bg-cta-hover disabled:opacity-50"
            >
              <ArrowCounterClockwise className="h-3.5 w-3.5" />
              <span>
                {retrying
                  ? tx("Retrying...", "Đang thử lại...")
                  : tx("Retry Download", "Thử tải lại")}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
