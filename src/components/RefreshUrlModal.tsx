import {
  ArrowsClockwise,
  CircleNotch,
  ClipboardText,
  Globe,
  Link,
  WarningCircle,
  X,
} from "@phosphor-icons/react";
import { useEffect, useState, type FormEvent } from "react";

import { formatBytes } from "../lib/format";
import { useI18n } from "../lib/i18n";
import {
  armDownloadUrlRefresh,
  cancelDownloadUrlRefresh,
  onDownloadUrlRefreshed,
  refreshDownloadUrl,
  type DownloadItem,
} from "../lib/tauri";

interface RefreshUrlModalProps {
  item: DownloadItem;
  onClose: () => void;
  onRefreshed: (filename: string) => void;
}

export function RefreshUrlModal({
  item,
  onClose,
  onRefreshed,
}: RefreshUrlModalProps) {
  const { tx } = useI18n();
  const [newUrl, setNewUrl] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [listeningChrome, setListeningChrome] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        void cancelDownloadUrlRefresh();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      void cancelDownloadUrlRefresh();
    };
  }, [onClose]);

  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    void onDownloadUrlRefreshed((payload) => {
      if (!active) return;
      if (payload.oldId === item.id || payload.filename === item.filename) {
        setListeningChrome(false);
        onRefreshed(payload.filename);
        onClose();
      }
    }).then((fn) => {
      if (active) {
        unlisten = fn;
      } else {
        fn();
      }
    });
    return () => {
      active = false;
      unlisten?.();
    };
  }, [item.id, item.filename, onClose, onRefreshed]);

  async function handlePaste() {
    setError(null);
    try {
      const text = await navigator.clipboard.readText();
      if (text.trim()) {
        setNewUrl(text.trim());
      } else {
        setError("Clipboard is empty.");
      }
    } catch {
      setError("Could not read clipboard. Paste directly into the URL field.");
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = newUrl.trim();
    if (!trimmed) return;
    setSubmitting(true);
    setError(null);
    try {
      await refreshDownloadUrl({ id: item.id, newUrl: trimmed });
      onRefreshed(item.filename);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleToggleChromeCapture() {
    setError(null);
    if (listeningChrome) {
      await cancelDownloadUrlRefresh();
      setListeningChrome(false);
      return;
    }
    try {
      await armDownloadUrlRefresh(item.id);
      setListeningChrome(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="refresh-url-modal-title"
      onClick={() => {
        void cancelDownloadUrlRefresh();
        onClose();
      }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: "var(--backdrop-scrim)" }}
    >
      <div
        onClick={(event) => event.stopPropagation()}
        className="w-full max-w-lg overflow-hidden rounded-xl border border-border-strong bg-panel text-ink shadow-xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-border-subtle px-5 py-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-sky-accent/40 bg-sky-soft text-sky-text">
              <ArrowsClockwise className="h-4 w-4" weight="duotone" />
            </span>
            <div className="min-w-0">
              <h3
                id="refresh-url-modal-title"
                className="text-sm font-semibold text-ink"
              >
                {tx("Refresh Expired Download URL", "Cập nhật link tải mới")}
              </h3>
              <p className="truncate text-xs text-ink-muted">{item.filename}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              void cancelDownloadUrlRefresh();
              onClose();
            }}
            aria-label="Close refresh URL dialog"
            className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-subtle-hover hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 px-5 py-4">
          <div className="rounded-lg border border-border-subtle bg-recessed px-3.5 py-2.5 text-xs">
            <div className="flex items-center justify-between gap-2 text-ink-secondary tabular-nums">
              <span>
                {tx(
                  "Existing progress preserved on disk",
                  "Tiến độ đã tải được giữ nguyên trên ổ đĩa",
                )}
              </span>
              <span className="font-semibold text-ink">
                {item.progress.toFixed(1)}% · {formatBytes(item.completedBytes)}
                {item.totalBytes > 0 ? ` / ${formatBytes(item.totalBytes)}` : ""}
              </span>
            </div>
            <div className="mt-1 truncate font-mono text-[11px] text-ink-muted">
              {item.url}
            </div>
          </div>

          <div>
            <div className="mb-1.5 flex items-center justify-between">
              <label
                htmlFor="refresh-new-url-input"
                className="text-xs font-medium text-ink"
              >
                {tx("New download link", "Đường dẫn tải mới")}
              </label>
              <button
                type="button"
                onClick={() => void handlePaste()}
                className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-sky-text transition-colors hover:underline"
              >
                <ClipboardText className="h-3.5 w-3.5" />
                <span>{tx("Paste from clipboard", "Dán từ bộ nhớ tạm")}</span>
              </button>
            </div>
            <div className="flex h-9 items-center gap-2 rounded-lg border border-border-subtle bg-recessed px-2.5 transition-colors focus-within:border-sky-accent">
              <Link className="h-3.5 w-3.5 shrink-0 text-ink-muted" />
              <input
                id="refresh-new-url-input"
                type="url"
                value={newUrl}
                onChange={(event) => setNewUrl(event.target.value)}
                placeholder="https://... (fresh signed link)"
                required
                className="min-w-0 flex-1 bg-transparent font-mono text-xs text-ink placeholder:text-ink-muted focus:outline-none"
              />
            </div>
          </div>

          <div className="rounded-lg border border-border-subtle bg-panel-alt p-3">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-xs font-medium text-ink">
                  <Globe className="h-3.5 w-3.5 shrink-0 text-sky-text" />
                  <span>
                    {tx(
                      "Or capture automatically from Chrome",
                      "Hoặc tự bắt link mới từ Chrome",
                    )}
                  </span>
                </div>
                <p className="mt-0.5 text-[11px] text-ink-muted">
                  {listeningChrome
                    ? tx(
                        "Listening… Re-click the download button on the source page to capture fresh URL & cookies.",
                        "Đang chờ… Bấm lại nút Tải trên trang web gốc để lấy link & cookie mới.",
                      )
                    : tx(
                        "Arm Kestrel, then click Download again on the original webpage.",
                        "Bật lắng nghe, sau đó bấm Tải lại trên trang web gốc.",
                      )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleToggleChromeCapture()}
                className={`inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-accent ${
                  listeningChrome
                    ? "border-sky-accent bg-sky-soft text-sky-text"
                    : "border-border-subtle bg-panel text-ink hover:border-border-strong hover:bg-subtle-hover"
                }`}
              >
                {listeningChrome && (
                  <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                )}
                <span>
                  {listeningChrome
                    ? tx("Stop Listening", "Ngừng lắng nghe")
                    : tx("Listen from Chrome", "Chờ từ Chrome")}
                </span>
              </button>
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="flex items-center gap-2 rounded-lg border border-status-error-border bg-status-error-soft px-3 py-2 text-xs text-status-error"
            >
              <WarningCircle className="h-3.5 w-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 border-t border-border-subtle pt-3">
            <button
              type="button"
              onClick={() => {
                void cancelDownloadUrlRefresh();
                onClose();
              }}
              className="inline-flex h-8 cursor-pointer items-center rounded-lg border border-border-subtle bg-subtle px-3 text-xs font-medium text-ink transition-colors hover:border-border-strong hover:bg-subtle-hover"
            >
              {tx("Cancel", "Hủy")}
            </button>
            <button
              type="submit"
              disabled={submitting || !newUrl.trim()}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-cta px-3.5 text-xs font-semibold text-cta-ink transition-colors hover:bg-cta-hover focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-accent disabled:cursor-not-allowed disabled:opacity-45"
            >
              {submitting ? (
                <CircleNotch className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <ArrowsClockwise className="h-3.5 w-3.5" />
              )}
              <span>
                {submitting
                  ? tx("Resuming...", "Đang tiếp tục...")
                  : tx("Refresh & Resume", "Cập nhật & Tải tiếp")}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
