import {
  WarningCircle,
  CheckCircle,
  FolderOpen,
  LinkBreak,
  CircleNotch,
  ArrowsClockwise,
  Shield,
  Trash,
} from "@phosphor-icons/react";
import { useCallback, useEffect, useState } from "react";

import { formatBytes } from "../lib/format";
import { useI18n } from "../lib/i18n";
import {
  cleanupBrokenShortcuts,
  openAppInstallFolder,
  scanBrokenShortcuts,
  type BrokenShortcutItem,
  type BrokenShortcutScanResult,
  type CleanupReport,
} from "../lib/tauri";

export function BrokenShortcutsPanel() {
  const { tx } = useI18n();
  const [scanResult, setScanResult] = useState<BrokenShortcutScanResult | null>(
    null,
  );
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [loading, setLoading] = useState(true);
  const [cleaning, setCleaning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastReport, setLastReport] = useState<CleanupReport | null>(null);

  const runScan = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await scanBrokenShortcuts();
      setScanResult(result);
      setSelectedIds(new Set(result.items.map((item) => item.id)));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void scanBrokenShortcuts()
      .then((result) => {
        if (active) {
          setScanResult(result);
          setSelectedIds(new Set(result.items.map((item) => item.id)));
          setError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : String(err));
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const items = scanResult?.items ?? [];
  const selectedItems = items.filter((item) => selectedIds.has(item.id));
  const needsUac = selectedItems.some((item) => item.requiresElevation);

  const toggleItem = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const handleCleanup = async () => {
    if (selectedItems.length === 0) return;
    setCleaning(true);
    setError(null);
    try {
      const report = await cleanupBrokenShortcuts(selectedItems);
      setLastReport(report);
      await runScan();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setCleaning(false);
    }
  };

  return (
    <div
      data-testid="broken-shortcuts-panel"
      className={`flex flex-col overflow-hidden rounded-xl border border-border-subtle bg-panel ${
        items.length > 0 ? "flex-1" : ""
      }`}
    >
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle px-4 py-3">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-ink">
            <LinkBreak className="h-3.5 w-3.5 text-sunset-text" />
            <span>
              {tx(
                "Desktop, Start Menu & Taskbar Shortcut Audit",
                "Kiểm tra lối tắt trên Desktop, Start Menu & Taskbar",
              )}
            </span>
          </div>
          <p className="mt-0.5 text-[11.5px] text-ink-muted">
            {loading
              ? tx(
                  "Scanning .lnk targets across Desktop, Start Menu, and Taskbar…",
                  "Đang quét lối tắt .lnk trên Desktop, Start Menu và Taskbar…",
                )
              : scanResult
                ? tx(
                    `Checked ${scanResult.scannedCount} shortcuts · ${items.length} broken · ${scanResult.skippedCount} network/system/virtual skipped`,
                    `Đã kiểm tra ${scanResult.scannedCount} lối tắt · ${items.length} bị hỏng · bỏ qua ${scanResult.skippedCount} mục mạng/hệ thống/ảo`,
                  )
                : tx("Ready to scan shortcuts.", "Sẵn sàng quét lối tắt.")}
          </p>
        </div>

        <div className="flex items-center gap-2">
          {items.length > 0 && (
            <>
              <button
                type="button"
                onClick={() =>
                  setSelectedIds(
                    selectedIds.size === items.length
                      ? new Set()
                      : new Set(items.map((item) => item.id)),
                  )
                }
                className="inline-flex h-8 cursor-pointer items-center rounded-lg border border-border-subtle bg-subtle px-2.5 text-xs font-medium text-ink transition-colors hover:bg-subtle-hover"
              >
                {selectedIds.size === items.length
                  ? tx("Select none", "Bỏ chọn tất cả")
                  : tx("Select all", "Chọn tất cả")}
              </button>
              <button
                type="button"
                disabled={cleaning || selectedItems.length === 0}
                onClick={() => void handleCleanup()}
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-cta px-3 text-xs font-semibold text-cta-ink transition-colors hover:bg-cta-hover disabled:opacity-50"
              >
                {cleaning ? (
                  <CircleNotch className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Trash className="h-3.5 w-3.5" />
                )}
                <span>
                  {cleaning
                    ? tx("Moving to Recycle Bin…", "Đang chuyển vào Thùng rác…")
                    : tx(
                        `Move ${selectedItems.length} to Recycle Bin`,
                        `Chuyển ${selectedItems.length} mục vào Thùng rác`,
                      )}
                </span>
              </button>
            </>
          )}
          <button
            type="button"
            disabled={loading || cleaning}
            onClick={() => void runScan()}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border-subtle bg-panel px-2.5 text-xs font-medium text-ink transition-colors hover:border-border-strong hover:bg-subtle-hover disabled:opacity-50"
          >
            <ArrowsClockwise
              className={`h-3.5 w-3.5 text-ink-secondary ${loading ? "animate-spin" : ""}`}
            />
            <span>{tx("Rescan", "Quét lại")}</span>
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="mx-4 mt-3 flex items-center gap-2 rounded-lg border border-status-error-border bg-status-error-soft px-3 py-2 text-xs text-status-error"
        >
          <WarningCircle className="h-3.5 w-3.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {lastReport && (
        <div className="mx-4 mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-subtle bg-panel-alt px-3 py-2 text-xs">
          <span className="inline-flex items-center gap-1.5 text-ink">
            <CheckCircle className="h-3.5 w-3.5 text-status-ready" />
            <span>
              {tx(
                `Moved ${lastReport.trashedFiles.length} broken shortcut(s) to Recycle Bin${lastReport.failedItems.length > 0 ? ` · ${lastReport.failedItems.length} failed` : ""}.`,
                `Đã chuyển ${lastReport.trashedFiles.length} lối tắt hỏng vào Thùng rác${lastReport.failedItems.length > 0 ? ` · ${lastReport.failedItems.length} lỗi` : ""}.`,
              )}
            </span>
          </span>
          <button
            type="button"
            onClick={() => setLastReport(null)}
            className="cursor-pointer text-[11px] font-medium text-ink-muted hover:text-ink"
          >
            {tx("Dismiss", "Đóng")}
          </button>
        </div>
      )}

      {needsUac && (
        <div className="mx-4 mt-3 flex items-center gap-2 rounded-lg border border-border-subtle bg-panel-alt px-3 py-2 text-[11.5px] text-ink-secondary">
          <Shield className="h-3.5 w-3.5 shrink-0 text-sky-text" />
          <span>
            {tx(
              "Selected items include Public Desktop or All Users Start Menu shortcuts — Windows will prompt once for Administrator approval.",
              "Các mục đã chọn bao gồm lối tắt dùng chung trên Public Desktop hoặc All Users Start Menu — Windows sẽ hỏi quyền Quản trị một lần.",
            )}
          </span>
        </div>
      )}

      {/* Results list */}
      <div className="flex-1 overflow-y-auto divide-y divide-border-subtle">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-xs text-ink-muted">
            <CircleNotch className="h-4 w-4 animate-spin text-sky-text" />
            <span>
              {tx(
                "Inspecting Desktop, Start Menu, and Taskbar shortcuts…",
                "Đang kiểm tra lối tắt trên Desktop, Start Menu và Taskbar…",
              )}
            </span>
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-2 px-6 py-14 text-center">
            <div className="flex h-10 w-10 items-center justify-center rounded-full bg-status-ready-soft text-status-ready">
              <CheckCircle className="h-5 w-5" weight="fill" />
            </div>
            <div className="text-sm font-semibold text-ink">
              {tx("No broken shortcuts found", "Không tìm thấy lối tắt hỏng")}
            </div>
            <p className="max-w-md text-xs text-ink-muted">
              {tx(
                "Every local Desktop, Start Menu, and Taskbar shortcut points to an existing file or folder.",
                "Mọi lối tắt trên Desktop, Start Menu và Taskbar đều trỏ tới tệp hoặc thư mục hợp lệ.",
              )}
            </p>
            {scanResult && (
              <div className="mt-2 flex flex-wrap items-center justify-center gap-2 text-[11px]">
                <span className="rounded-lg border border-border-subtle bg-recessed px-2.5 py-1 text-ink-secondary tabular-nums">
                  {tx(
                    `${scanResult.scannedCount} checked`,
                    `${scanResult.scannedCount} đã kiểm tra`,
                  )}
                </span>
                <span className="rounded-lg border border-status-ready-border bg-status-ready-soft px-2.5 py-1 font-medium text-status-ready tabular-nums">
                  {tx("0 broken", "0 bị hỏng")}
                </span>
                <span className="rounded-lg border border-border-subtle bg-recessed px-2.5 py-1 text-ink-muted tabular-nums">
                  {tx(
                    `${scanResult.skippedCount} system/network skipped`,
                    `Bỏ qua ${scanResult.skippedCount} mục hệ thống/mạng`,
                  )}
                </span>
              </div>
            )}
          </div>
        ) : (
          items.map((item: BrokenShortcutItem) => {
            const checked = selectedIds.has(item.id);
            return (
              <div
                key={item.id}
                data-testid="broken-shortcut-row"
                className="flex items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-subtle-hover/60"
              >
                <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-3">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleItem(item.id)}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-sky-accent"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-[13px] font-medium text-ink">
                        {item.name}
                      </span>
                      <span className="rounded-md border border-border-subtle bg-recessed px-1.5 py-0.5 text-[11px] font-medium text-ink-secondary">
                        {item.locationLabel}
                      </span>
                      {item.requiresElevation && (
                        <span className="rounded-md bg-sky-soft px-1.5 py-0.5 text-[11px] font-medium text-sky-text">
                          Admin
                        </span>
                      )}
                      <span className="text-[11px] tabular-nums text-ink-muted">
                        {formatBytes(item.sizeBytes)}
                      </span>
                    </div>
                    <div className="mt-1 truncate font-mono text-[11px] text-status-error">
                      {tx("Missing target:", "Đích bị thiếu:")} {item.targetPath}
                    </div>
                    <div className="mt-0.5 truncate font-mono text-[11px] text-ink-muted">
                      {item.shortcutPath}
                    </div>
                  </div>
                </label>

                <button
                  type="button"
                  onClick={() => void openAppInstallFolder(item.shortcutPath)}
                  title={tx("Reveal shortcut in Explorer", "Mở lối tắt trong Explorer")}
                  aria-label={`Reveal ${item.name} in Explorer`}
                  className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-border-subtle bg-subtle text-ink-secondary transition-colors hover:bg-subtle-hover hover:text-ink"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
