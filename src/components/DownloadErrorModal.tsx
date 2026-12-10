import { AlertCircle, Check, Copy, RotateCcw, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="download-error-modal-title"
        onClick={(event) => event.stopPropagation()}
        className="w-full max-w-lg overflow-hidden rounded-lg border border-[#2f2f37] bg-[#1a1a1e] text-zinc-100"
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[#27272d] px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
            <h3
              id="download-error-modal-title"
              className="truncate text-[13.5px] font-semibold text-zinc-100"
            >
              Download Failed
            </h3>
            <span className="shrink-0 rounded border border-[#2d2d34] bg-[#202026] px-1.5 py-0.5 font-mono text-[11px] text-zinc-400">
              {item.engine === "aria2" ? "aria2c" : "yt-dlp"}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close error details"
            className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-zinc-400 transition-colors hover:bg-[#27272e] hover:text-zinc-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Body */}
        <div className="space-y-3.5 p-4 text-xs">
          <div>
            <div className="mb-1 text-[11px] font-medium text-zinc-400">
              File
            </div>
            <div className="truncate font-medium text-zinc-100">
              {item.filename}
            </div>
          </div>

          <div>
            <div className="mb-1 text-[11px] font-medium text-zinc-400">
              Source URL
            </div>
            <div className="max-h-16 overflow-y-auto break-all rounded-md border border-[#2a2a30] bg-[#121215] px-2.5 py-2 font-mono text-[11px] text-zinc-300 select-all">
              {item.url}
            </div>
          </div>

          <div>
            <div className="mb-1 text-[11px] font-medium text-zinc-400">
              Error Message
            </div>
            <pre className="max-h-36 overflow-y-auto whitespace-pre-wrap break-words rounded-md border border-rose-500/25 bg-[#121215] px-2.5 py-2 font-mono text-[11.5px] leading-relaxed text-rose-200 select-all">
              {errorText}
            </pre>
          </div>

          <p className="text-[11.5px] leading-relaxed text-zinc-400">{hint}</p>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-2 border-t border-[#27272d] bg-[#16161a] px-4 py-3">
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md border border-[#2e2e35] bg-[#222227] px-3 text-xs font-medium text-zinc-200 transition-colors hover:border-[#3d3d46] hover:bg-[#2a2a31] hover:text-white"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-400" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5 text-zinc-400" />
                <span>Copy Error</span>
              </>
            )}
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="inline-flex h-8 cursor-pointer items-center rounded-md border border-[#2e2e35] bg-[#222227] px-3 text-xs font-medium text-zinc-300 transition-colors hover:border-[#3d3d46] hover:bg-[#2a2a31] hover:text-white"
            >
              Close
            </button>
            <button
              type="button"
              disabled={retrying}
              onClick={() => void handleRetry()}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-md bg-[#2563eb] px-3.5 text-xs font-semibold text-white transition-colors hover:bg-[#3b82f6] disabled:opacity-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>{retrying ? "Retrying..." : "Retry Download"}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
