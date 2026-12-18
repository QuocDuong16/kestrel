import {
  AppWindow,
  ArrowsClockwise,
  CheckCircle,
  CircleNotch,
  FolderOpen,
  MagnifyingGlass,
  Power,
  ShieldCheck,
  X,
} from "@phosphor-icons/react";
import { useEffect, useMemo, useState } from "react";

import { formatBytes } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import type { EndProcessResult, RunningAppGroup } from "../../lib/tauri";

interface ProcessesTabProps {
  apps: RunningAppGroup[];
  loading: boolean;
  endingId: string | null;
  lastResult: EndProcessResult | null;
  onRefresh: () => void;
  onEndApp: (app: RunningAppGroup) => void;
  onRevealPath: (path: string) => void;
  onDismissResult: () => void;
}

export function ProcessesTab({
  apps,
  loading,
  endingId,
  lastResult,
  onRefresh,
  onEndApp,
  onRevealPath,
  onDismissResult,
}: ProcessesTabProps) {
  const { tx } = useI18n();
  const [query, setQuery] = useState("");
  const [confirmEndId, setConfirmEndId] = useState<string | null>(null);

  useEffect(() => {
    if (!confirmEndId) return;
    const timer = window.setTimeout(() => setConfirmEndId(null), 4000);
    return () => window.clearTimeout(timer);
  }, [confirmEndId]);

  const filteredApps = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return apps;
    return apps.filter(
      (app) =>
        app.displayName.toLowerCase().includes(q) ||
        app.exeName.toLowerCase().includes(q),
    );
  }, [apps, query]);

  const totalMemoryBytes = useMemo(
    () => apps.reduce((sum, app) => sum + app.memoryBytes, 0),
    [apps],
  );

  return (
    <div data-testid="cleaner-processes-tab" className="flex flex-col gap-3">
      {/* Toolbar: summary + search + refresh */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-[13px] font-semibold text-ink">
          <span>{tx("Running Apps", "Ứng dụng đang chạy")}</span>
          <span className="rounded-md bg-panel px-2 py-0.5 text-[11px] font-medium tabular-nums text-ink-secondary">
            {tx(
              `${apps.length} apps · ${formatBytes(totalMemoryBytes)}`,
              `${apps.length} ứng dụng · ${formatBytes(totalMemoryBytes)}`,
            )}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex h-8 w-56 items-center gap-1.5 rounded-lg border border-border-subtle bg-panel px-2.5 transition-colors focus-within:border-sky-accent">
            <MagnifyingGlass className="h-3.5 w-3.5 shrink-0 text-ink-muted" />
            <input
              type="search"
              data-testid="processes-search-input"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={tx("Search app or .exe...", "Tìm ứng dụng hoặc .exe...")}
              aria-label={tx("Filter running applications", "Lọc ứng dụng đang chạy")}
              className="min-w-0 flex-1 bg-transparent text-xs text-ink placeholder:text-ink-muted focus:outline-none"
            />
          </div>

          <button
            type="button"
            data-testid="processes-refresh-btn"
            onClick={onRefresh}
            disabled={loading || endingId !== null}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border-subtle bg-panel px-2.5 text-xs font-medium text-ink transition-colors hover:border-border-strong hover:bg-subtle-hover focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-accent disabled:opacity-50"
          >
            <ArrowsClockwise
              className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
            />
            <span>{tx("Refresh", "Làm mới")}</span>
          </button>
        </div>
      </div>

      {/* Dismissible End Process result banner */}
      {lastResult && (
        <div
          role="status"
          aria-live="polite"
          data-testid="processes-end-banner"
          className={`flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2 text-xs ${
            lastResult.stillRunningCount > 0
              ? "border-sunset-accent/45 bg-sunset-soft text-sunset-text"
              : "border-status-ready-dot/35 bg-status-ready-soft text-ink"
          }`}
        >
          <span className="inline-flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
            <CheckCircle
              className={`h-3.5 w-3.5 shrink-0 ${
                lastResult.stillRunningCount > 0
                  ? "text-sunset-text"
                  : "text-status-ready"
              }`}
              weight="fill"
            />
            <span
              className={`font-semibold ${
                lastResult.stillRunningCount > 0
                  ? "text-sunset-text"
                  : "text-status-ready"
              }`}
            >
              {lastResult.stillRunningCount > 0
                ? tx(
                    `Closed ${lastResult.closedCount} process(es) of ${lastResult.displayName} (${lastResult.stillRunningCount} still running — may need Admin)`,
                    `Đã đóng ${lastResult.closedCount} tiến trình của ${lastResult.displayName} (còn ${lastResult.stillRunningCount} tiến trình cần quyền Admin)`,
                  )
                : tx(
                    `Ended ${lastResult.displayName} (${lastResult.closedCount} process${lastResult.closedCount === 1 ? "" : "es"})`,
                    `Đã kết thúc ${lastResult.displayName} (${lastResult.closedCount} tiến trình)`,
                  )}
            </span>
            {lastResult.freedBytes > 0 && (
              <span className="font-mono text-[11px] tabular-nums text-ink-secondary">
                ·{" "}
                {tx(
                  `~${formatBytes(lastResult.freedBytes)} RAM freed`,
                  `giải phóng ~${formatBytes(lastResult.freedBytes)} RAM`,
                )}
              </span>
            )}
          </span>

          <button
            type="button"
            aria-label={tx("Dismiss result", "Đóng thông báo")}
            onClick={onDismissResult}
            className="shrink-0 cursor-pointer rounded p-0.5 text-ink-muted transition-colors hover:bg-subtle hover:text-ink"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Main process list */}
      {loading && apps.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-border-subtle bg-panel py-12 text-xs text-ink-secondary">
          <CircleNotch className="h-5 w-5 animate-spin text-sky-text" />
          <span>
            {tx(
              "Inspecting running user applications...",
              "Đang quét các ứng dụng đang chạy...",
            )}
          </span>
        </div>
      ) : filteredApps.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-border-subtle bg-panel py-12 text-xs text-ink-muted">
          <AppWindow className="h-5 w-5 opacity-70" />
          <span>
            {query.trim()
              ? tx(
                  "No running apps match your search.",
                  "Không có ứng dụng đang chạy nào khớp từ khóa.",
                )
              : tx(
                  "No closable background apps detected.",
                  "Không có ứng dụng người dùng nào đang chạy.",
                )}
          </span>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-border-subtle bg-panel">
          <div className="flex items-center justify-between border-b border-border-subtle bg-panel-alt px-4 py-2 text-[11px] text-ink-muted">
            <span>
              {tx(
                "End apps you don't need to reclaim RAM immediately (closes cleanly first).",
                "Kết thúc các ứng dụng không cần thiết để giải phóng RAM ngay (đóng êm trước, ép đóng sau).",
              )}
            </span>
            <span className="hidden items-center gap-1 text-status-ready sm:inline-flex">
              <ShieldCheck className="h-3.5 w-3.5" weight="fill" />
              <span>
                {tx("Windows & Kestrel protected", "Bảo vệ lõi Windows & Kestrel")}
              </span>
            </span>
          </div>

          <ul
            aria-label={tx("Running applications", "Ứng dụng đang chạy")}
            className="divide-y divide-border-subtle bg-row"
          >
            {filteredApps.map((app) => {
              const isEnding = endingId === app.id;
              const isHeavy = app.memoryBytes >= 1_000_000_000;
              return (
                <li
                  key={app.id}
                  data-testid={`process-row-${app.exeName.toLowerCase()}`}
                  className="flex items-center justify-between gap-3 px-4 py-2.5 transition-colors hover:bg-row-hover"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border-subtle bg-recessed">
                      {app.iconDataUrl ? (
                        <img
                          src={app.iconDataUrl}
                          alt=""
                          className="h-5.5 w-5.5 object-contain"
                        />
                      ) : (
                        <AppWindow
                          className="h-4 w-4 text-sky-text"
                          weight="duotone"
                        />
                      )}
                    </span>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-[13px] font-medium text-ink">
                          {app.displayName}
                        </span>
                        {app.processCount > 1 && (
                          <span className="rounded bg-recessed px-1.5 py-0.5 font-mono text-[11px] font-medium tabular-nums text-ink-muted">
                            {tx(
                              `${app.processCount} procs`,
                              `${app.processCount} tiến trình`,
                            )}
                          </span>
                        )}
                        {!app.hasVisibleWindow && (
                          <span className="rounded bg-recessed px-1.5 py-0.5 text-[11px] font-medium text-ink-muted">
                            {tx("Background", "Chạy nền")}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] tabular-nums">
                        <span
                          className={
                            isHeavy
                              ? "font-semibold text-sunset-text"
                              : "font-medium text-ink-secondary"
                          }
                        >
                          {tx("Memory usage:", "Bộ nhớ RAM:")}{" "}
                          {formatBytes(app.memoryBytes)}
                        </span>
                        <span aria-hidden="true" className="text-border-strong">
                          ·
                        </span>
                        <span className="truncate font-mono text-[11px] text-ink-muted">
                          {app.exeName}
                        </span>
                      </div>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {app.exePath && (
                      <button
                        type="button"
                        onClick={() => onRevealPath(app.exePath!)}
                        title={tx("Open file location", "Mở thư mục chứa tệp")}
                        aria-label={tx(
                          `Open file location for ${app.displayName}`,
                          `Mở thư mục chứa ${app.displayName}`,
                        )}
                        className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-border-subtle bg-subtle text-ink-secondary transition-colors hover:border-border-strong hover:text-ink"
                      >
                        <FolderOpen className="h-3.5 w-3.5" />
                      </button>
                    )}

                    <button
                      type="button"
                      data-testid={`end-process-btn-${app.exeName.toLowerCase()}`}
                      disabled={endingId !== null}
                      onClick={() => {
                        if (app.hasVisibleWindow && confirmEndId !== app.id) {
                          setConfirmEndId(app.id);
                          return;
                        }
                        setConfirmEndId(null);
                        onEndApp(app);
                      }}
                      className={`inline-flex h-7 min-w-[68px] cursor-pointer items-center justify-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                        confirmEndId === app.id
                          ? "border-status-error-cta bg-status-error-cta font-semibold text-status-error-cta-ink hover:bg-status-error-cta-hover"
                          : "border-border-subtle bg-panel text-ink hover:border-sunset-accent/60 hover:bg-sunset-soft hover:text-sunset-text"
                      }`}
                    >
                      {isEnding ? (
                        <CircleNotch className="h-3 w-3 animate-spin" />
                      ) : (
                        <Power className="h-3 w-3" />
                      )}
                      <span>
                        {isEnding
                          ? tx("Ending...", "Đang đóng...")
                          : confirmEndId === app.id
                            ? tx("Confirm?", "Xác nhận?")
                            : tx("End", "Kết thúc")}
                      </span>
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
