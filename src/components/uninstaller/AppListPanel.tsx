import { CircleNotch, DotsThreeVertical, MagnifyingGlass } from "@phosphor-icons/react";
import type { MouseEvent } from "react";

import { formatBytes } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import type { InstalledApp } from "../../lib/tauri";
import { AppIconBadge } from "./UninstallerShared";
import {
  SELECT_CLASS,
  formatInstallDate,
  type SizeFilter,
  type SortOrder,
  type UninstallerSubTab,
} from "./types";

interface AppListPanelProps {
  subTab: Exclude<UninstallerSubTab, "shortcuts">;
  loading: boolean;
  filteredApps: InstalledApp[];
  publishers: string[];
  searchQuery: string;
  publisherFilter: string;
  sizeFilter: SizeFilter;
  sortOrder: SortOrder;
  onSearchChange: (value: string) => void;
  onPublisherChange: (value: string) => void;
  onSizeChange: (value: SizeFilter) => void;
  onSortChange: (value: SortOrder) => void;
  onStartWizard: (app: InstalledApp) => void;
  onOpenAppMenu: (event: MouseEvent, app: InstalledApp) => void;
}

export function AppListPanel({
  subTab,
  loading,
  filteredApps,
  publishers,
  searchQuery,
  publisherFilter,
  sizeFilter,
  sortOrder,
  onSearchChange,
  onPublisherChange,
  onSizeChange,
  onSortChange,
  onStartWizard,
  onOpenAppMenu,
}: AppListPanelProps) {
  const { tx } = useI18n();
  return (
    <div className="flex flex-1 flex-col overflow-hidden rounded-xl border border-border-subtle bg-panel">
      <div className="grid grid-cols-1 gap-3 border-b border-border-subtle p-4 md:grid-cols-12">
        <div className="md:col-span-5">
          <label className="mb-1.5 block text-[11px] font-medium text-ink-secondary">
            {tx("Application", "Ứng dụng")}
          </label>
          <div className="flex h-9 items-center gap-2 rounded-lg border border-border-subtle bg-recessed px-2.5 transition-colors focus-within:border-sky-accent">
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
        </div>

        <div className="md:col-span-3">
          <label className="mb-1.5 block text-[11px] font-medium text-ink-secondary">
            {tx("Publisher", "Nhà phát hành")}
          </label>
          <select
            aria-label="Filter by publisher"
            value={publisherFilter}
            onChange={(event) => onPublisherChange(event.target.value)}
            className={SELECT_CLASS}
          >
            <option value="all">{tx("All publishers", "Tất cả nhà phát hành")}</option>
            {publishers.map((pub) => (
              <option key={pub} value={pub}>
                {pub}
              </option>
            ))}
          </select>
        </div>

        <div className="md:col-span-2">
          <label className="mb-1.5 block text-[11px] font-medium text-ink-secondary">
            {tx("Minimum size", "Dung lượng tối thiểu")}
          </label>
          <select
            aria-label="Filter by size"
            value={sizeFilter}
            onChange={(event) =>
              onSizeChange(event.target.value as SizeFilter)
            }
            className={SELECT_CLASS}
          >
            <option value="all">{tx("All sizes", "Mọi dung lượng")}</option>
            <option value="50mb">&gt; 50 MB</option>
            <option value="200mb">&gt; 200 MB</option>
            <option value="500mb">&gt; 500 MB</option>
          </select>
        </div>

        <div className="md:col-span-2">
          <label className="mb-1.5 block text-[11px] font-medium text-ink-secondary">
            {tx("Sort", "Sắp xếp")}
          </label>
          <select
            aria-label="Sort applications"
            value={sortOrder}
            onChange={(event) => onSortChange(event.target.value as SortOrder)}
            className={SELECT_CLASS}
          >
            <option value="name">{tx("Name A–Z", "Tên A–Z")}</option>
            <option value="size-desc">{tx("Largest first", "Nặng nhất trước")}</option>
            <option value="date-desc">{tx("Newest installed", "Mới cài gần nhất")}</option>
          </select>
        </div>
      </div>

      <div className="flex items-center justify-between border-b border-border-subtle bg-panel-alt px-4 py-2 text-[11px] text-ink-muted">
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
        <span>
          {subTab === "store"
            ? tx(
                "Core Windows & runtime packages safely hidden · Remove-AppxPackage + leftover sweep",
                "Tự ẩn các gói lõi Windows · Gỡ AppxPackage + quét tệp thừa",
              )
            : tx(
                "4-step uninstall wizard · Right-click row for advanced actions",
                "Quy trình gỡ 4 bước · Chuột phải vào dòng để xem thao tác nâng cao",
              )}
        </span>
      </div>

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
            return (
              <li
                key={app.id}
                onContextMenu={(event) => onOpenAppMenu(event, app)}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 transition-colors hover:bg-row-hover"
              >
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <AppIconBadge app={app} />

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-[13px] font-medium text-ink">
                        {app.displayName}
                      </span>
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
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11.5px] text-ink-muted">
                      <span>
                        {app.publisher ?? tx("Unknown publisher", "Không rõ nhà phát hành")}
                      </span>
                      {app.estimatedSizeKb > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-medium text-ink-secondary tabular-nums">
                            {formatBytes(app.estimatedSizeKb * 1024)}
                          </span>
                        </>
                      )}
                      {dateLabel && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{dateLabel}</span>
                        </>
                      )}
                      {app.installLocation && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="truncate font-mono text-[11px]">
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
                    className="h-7 cursor-pointer rounded-lg bg-cta px-3.5 text-[11.5px] font-semibold text-cta-ink transition-colors hover:bg-cta-hover"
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
