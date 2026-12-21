import {
  CheckSquare,
  CircleNotch,
  DotsThreeVertical,
  MagnifyingGlass,
  Broadcast,
  Sparkle,
  Trash,
} from "@phosphor-icons/react";
import type { MouseEvent } from "react";

import { formatBytes } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import type { InstalledApp, TracedProgram } from "../../lib/tauri";
import { AppIconBadge } from "./UninstallerShared";
import {
  SELECT_CLASS,
  formatDisplayAppName,
  formatInstallDate,
  isKnownStoreBloatware,
  type SizeFilter,
  type SortOrder,
} from "./types";

interface AppListPanelProps {
  subTab: "desktop" | "store";
  loading: boolean;
  filteredApps: InstalledApp[];
  tracedByAppId?: Map<string, TracedProgram>;
  publishers: string[];
  searchQuery: string;
  publisherFilter: string;
  sizeFilter: SizeFilter;
  sortOrder: SortOrder;
  bloatwareOnly: boolean;
  bloatwareCount: number;
  batchMode: boolean;
  batchSelectedIds: Set<string>;
  onSearchChange: (value: string) => void;
  onPublisherChange: (value: string) => void;
  onSizeChange: (value: SizeFilter) => void;
  onSortChange: (value: SortOrder) => void;
  onToggleBloatwareOnly: () => void;
  onToggleBatchMode: () => void;
  onToggleBatchSelect: (appId: string) => void;
  onSelectAllBloatware: () => void;
  onClearBatchSelect: () => void;
  onStartBatchUninstall: () => void;
  onStartWizard: (app: InstalledApp) => void;
  onOpenAppMenu: (event: MouseEvent, app: InstalledApp) => void;
}

export function AppListPanel({
  subTab,
  loading,
  filteredApps,
  tracedByAppId,
  publishers,
  searchQuery,
  publisherFilter,
  sizeFilter,
  sortOrder,
  bloatwareOnly,
  bloatwareCount,
  batchMode,
  batchSelectedIds,
  onSearchChange,
  onPublisherChange,
  onSizeChange,
  onSortChange,
  onToggleBloatwareOnly,
  onToggleBatchMode,
  onToggleBatchSelect,
  onSelectAllBloatware,
  onClearBatchSelect,
  onStartBatchUninstall,
  onStartWizard,
  onOpenAppMenu,
}: AppListPanelProps) {
  const { tx } = useI18n();
  return (
    <div className="flex flex-1 flex-col overflow-hidden rounded-xl border border-border-subtle bg-panel">
      <div className="flex flex-wrap items-center gap-2 border-b border-border-subtle px-3.5 py-2.5">
        <div className="flex h-9 min-w-[220px] flex-1 items-center gap-2 rounded-lg border border-border-subtle bg-recessed px-2.5 transition-colors focus-within:border-sky-accent">
          <MagnifyingGlass className="h-3.5 w-3.5 shrink-0 text-ink-muted" />
          <input
            type="search"
            value={searchQuery}
            onChange={(event) => onSearchChange(event.target.value)}
            placeholder={tx(
              "Search installed apps or publisher...",
              "Tìm tên ứng dụng hoặc nhà phát hành...",
            )}
            aria-label="Filter installed applications"
            className="min-w-0 flex-1 bg-transparent text-xs text-ink placeholder:text-ink-muted focus:outline-none"
          />
        </div>

        <select
          aria-label="Filter by publisher"
          value={publisherFilter}
          onChange={(event) => onPublisherChange(event.target.value)}
          className={`${SELECT_CLASS} !w-44 shrink-0`}
        >
          <option value="all">{tx("All publishers", "Tất cả nhà phát hành")}</option>
          {publishers.map((pub) => (
            <option key={pub} value={pub}>
              {pub}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter by size"
          value={sizeFilter}
          onChange={(event) =>
            onSizeChange(event.target.value as SizeFilter)
          }
          className={`${SELECT_CLASS} !w-36 shrink-0`}
        >
          <option value="all">{tx("All sizes", "Mọi dung lượng")}</option>
          <option value="50mb">&gt; 50 MB</option>
          <option value="200mb">&gt; 200 MB</option>
          <option value="500mb">&gt; 500 MB</option>
        </select>

        <select
          aria-label="Sort applications"
          value={sortOrder}
          onChange={(event) => onSortChange(event.target.value as SortOrder)}
          className={`${SELECT_CLASS} !w-40 shrink-0`}
        >
          <option value="name">{tx("Name A–Z", "Tên A–Z")}</option>
          <option value="size-desc">{tx("Largest first", "Nặng nhất trước")}</option>
          <option value="date-desc">{tx("Newest installed", "Mới cài gần nhất")}</option>
        </select>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-panel-alt px-4 py-2 text-[11px] text-ink-muted">
        <div className="flex flex-wrap items-center gap-2">
          <span className="tabular-nums">
            {subTab === "store"
              ? tx(
                  `${filteredApps.length} Microsoft Store ${filteredApps.length === 1 ? "application" : "applications"}`,
                  `${filteredApps.length} ứng dụng Microsoft Store`,
                )
              : tx(
                  `${filteredApps.length} installed ${filteredApps.length === 1 ? "application" : "applications"}`,
                  `${filteredApps.length} ứng dụng đã cài đặt`,
                )}
          </span>
          {subTab === "store" && bloatwareCount > 0 && (
            <button
              type="button"
              data-testid="store-bloatware-filter-btn"
              onClick={onToggleBloatwareOnly}
              className={`inline-flex cursor-pointer items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium transition-colors ${
                bloatwareOnly
                  ? "border-sunset-accent/60 bg-sunset-soft text-sunset-text"
                  : "border-border-subtle bg-recessed text-ink-secondary hover:border-border-strong hover:text-ink"
              }`}
            >
              <Sparkle className="h-3 w-3" />
              <span>
                {tx(
                  `Bloatware (${bloatwareCount})`,
                  `Bloatware (${bloatwareCount})`,
                )}
              </span>
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {subTab === "store" && bloatwareCount > 0 && (
            <button
              type="button"
              data-testid="store-select-bloatware-btn"
              onClick={onSelectAllBloatware}
              className="cursor-pointer rounded-md border border-border-subtle bg-subtle px-2 py-0.5 text-[11px] font-medium text-ink-secondary transition-colors hover:border-border-strong hover:text-ink"
            >
              {tx("Select Bloatware", "Chọn hết Bloatware")}
            </button>
          )}
          <button
            type="button"
            data-testid="uninstaller-batch-toggle-btn"
            onClick={onToggleBatchMode}
            className={`inline-flex cursor-pointer items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-medium transition-colors ${
              batchMode
                ? "border-sky-accent bg-sky-soft text-sky-text"
                : "border-border-subtle bg-subtle text-ink-secondary hover:border-border-strong hover:text-ink"
            }`}
          >
            <CheckSquare className="h-3 w-3" />
            <span>
              {batchMode
                ? tx("Exit Batch Mode", "Thoát chọn nhiều")
                : tx("Batch Uninstall", "Gỡ hàng loạt")}
            </span>
          </button>
        </div>
      </div>

      {batchMode && (
        <div
          data-testid="uninstaller-batch-bar"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-sky-accent/30 bg-sky-soft/40 px-4 py-2 text-xs"
        >
          <span className="font-medium text-ink">
            {tx(
              `${batchSelectedIds.size} app(s) selected for batch uninstall`,
              `Đã chọn ${batchSelectedIds.size} ứng dụng để gỡ hàng loạt`,
            )}
          </span>
          <div className="flex items-center gap-2">
            {batchSelectedIds.size > 0 && (
              <button
                type="button"
                onClick={onClearBatchSelect}
                className="cursor-pointer rounded-md px-2 py-1 text-[11px] text-ink-secondary hover:bg-panel hover:text-ink"
              >
                {tx("Clear", "Bỏ chọn")}
              </button>
            )}
            <button
              type="button"
              data-testid="uninstaller-batch-run-btn"
              disabled={batchSelectedIds.size === 0}
              onClick={onStartBatchUninstall}
              className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg bg-status-error-cta px-3 text-[11.5px] font-semibold text-status-error-cta-ink transition-colors hover:bg-status-error-cta-hover disabled:opacity-45"
            >
              <Trash className="h-3.5 w-3.5" weight="bold" />
              <span>
                {tx(
                  `Uninstall Selected (${batchSelectedIds.size})`,
                  `Gỡ đã chọn (${batchSelectedIds.size})`,
                )}
              </span>
            </button>
          </div>
        </div>
      )}

      {loading ? (
        <div className="flex flex-1 flex-col items-center justify-center py-16 text-xs text-ink-muted">
          <CircleNotch className="mb-2 h-4 w-4 animate-spin text-sky-text" />
          <span>
            {subTab === "store"
              ? tx(
                  "Reading Microsoft Store (Appx) packages & logos...",
                  "Đang tải danh sách ứng dụng Microsoft Store (Appx)...",
                )
              : tx(
                  "Reading installed applications & icons...",
                  "Đang tải danh sách ứng dụng đã cài đặt...",
                )}
          </span>
        </div>
      ) : filteredApps.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center py-16 text-center">
          <p className="text-[13px] font-medium text-ink">
            {tx("No matching applications", "Không tìm thấy ứng dụng phù hợp")}
          </p>
          <p className="mt-1 max-w-sm text-xs text-ink-muted">
            {tx(
              "Try clearing the search term or adjusting the publisher and size filters.",
              "Hãy thử xóa từ khóa tìm kiếm hoặc điều chỉnh bộ lọc nhà phát hành và dung lượng.",
            )}
          </p>
        </div>
      ) : (
        <ul
          className="divide-y divide-border-subtle bg-row"
          aria-label="Installed applications"
        >
          {filteredApps.map((app) => {
            const dateLabel = formatInstallDate(app.installDate);
            const bloat = isKnownStoreBloatware(app);
            const checked = batchSelectedIds.has(app.id);
            const prettyName = formatDisplayAppName(app);
            return (
              <li
                key={app.id}
                onContextMenu={(event) => onOpenAppMenu(event, app)}
                onClick={
                  batchMode ? () => onToggleBatchSelect(app.id) : undefined
                }
                className={`flex items-center justify-between gap-3 px-4 py-2.5 transition-colors ${
                  batchMode ? "cursor-pointer" : ""
                } ${checked ? "bg-sky-soft/45" : "hover:bg-row-hover"}`}
              >
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  {batchMode && (
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => onToggleBatchSelect(app.id)}
                      onClick={(e) => e.stopPropagation()}
                      aria-label={`Select ${app.displayName}`}
                      className="h-4 w-4 shrink-0 cursor-pointer rounded border-border-strong accent-sky-accent"
                    />
                  )}
                  <AppIconBadge app={app} />

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span
                        className="truncate text-[13px] font-medium text-ink"
                        title={
                          prettyName !== app.displayName
                            ? app.displayName
                            : undefined
                        }
                      >
                        {prettyName}
                      </span>
                      {bloat && (
                        <span className="shrink-0 rounded bg-sunset-soft px-1.5 py-0.5 text-[11px] font-medium text-sunset-text">
                          Bloatware
                        </span>
                      )}
                      {tracedByAppId?.has(app.id) && (
                        <span
                          data-testid={`app-traced-badge-${app.id}`}
                          className="inline-flex shrink-0 items-center gap-1 rounded bg-sky-soft px-1.5 py-0.5 text-[11px] font-medium text-sky-text"
                        >
                          <Broadcast className="h-3 w-3" />
                          <span>{tx("Traced", "Đã theo dõi")}</span>
                        </span>
                      )}
                      {app.displayVersion && (
                        <span className="shrink-0 font-mono text-[11px] text-ink-muted tabular-nums">
                          v{app.displayVersion}
                        </span>
                      )}
                      {app.architecture && (
                        <span className="shrink-0 rounded border border-border-subtle bg-recessed px-1.5 py-0.5 font-mono text-[11px] text-ink-muted">
                          {app.architecture}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 flex items-center gap-x-2 overflow-hidden text-[11.5px] text-ink-muted">
                      <span className="shrink-0">
                        {app.publisher ?? tx("Unknown publisher", "Không rõ nhà phát hành")}
                      </span>
                      {app.estimatedSizeKb > 0 && (
                        <>
                          <span className="shrink-0" aria-hidden="true">·</span>
                          <span className="shrink-0 font-medium text-ink-secondary tabular-nums">
                            {formatBytes(app.estimatedSizeKb * 1024)}
                          </span>
                        </>
                      )}
                      {dateLabel && (
                        <>
                          <span className="shrink-0" aria-hidden="true">·</span>
                          <span className="shrink-0 tabular-nums">{dateLabel}</span>
                        </>
                      )}
                      {app.installLocation && (
                        <>
                          <span className="shrink-0" aria-hidden="true">·</span>
                          <span
                            className="min-w-0 truncate font-mono text-[11px] text-ink-muted/80"
                            title={app.installLocation}
                          >
                            {app.installLocation}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onStartWizard(app)}
                    aria-label={`Uninstall ${app.displayName}`}
                    className="h-7 cursor-pointer rounded-lg border border-border-subtle bg-subtle px-3 text-[11.5px] font-medium text-ink transition-colors hover:border-status-error-border hover:bg-status-error-soft hover:text-status-error"
                  >
                    {tx("Uninstall", "Gỡ cài đặt")}
                  </button>
                  <button
                    type="button"
                    onClick={(event) => onOpenAppMenu(event, app)}
                    aria-label={`More actions for ${app.displayName}`}
                    title={tx("More actions (or right-click)", "Thao tác khác (hoặc chuột phải)")}
                    className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-subtle-hover hover:text-ink"
                  >
                    <DotsThreeVertical className="h-3.5 w-3.5" />
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
