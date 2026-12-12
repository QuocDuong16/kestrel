import { CircleNotch, DotsThreeVertical, MagnifyingGlass } from "@phosphor-icons/react";
import type { MouseEvent } from "react";

import { formatBytes } from "../../lib/format";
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
  return (
    <div className="flex flex-1 flex-col overflow-hidden rounded-xl border border-border-subtle bg-panel">
      <div className="grid grid-cols-1 gap-3 border-b border-border-subtle p-4 md:grid-cols-12">
        <div className="md:col-span-5">
          <label className="mb-1.5 block text-[11px] font-medium text-ink-secondary">
            Application
          </label>
          <div className="flex h-9 items-center gap-2 rounded-lg border border-border-subtle bg-recessed px-2.5 transition-colors focus-within:border-sky-accent">
            <MagnifyingGlass className="h-3.5 w-3.5 shrink-0 text-ink-muted" />
            <input
              type="search"
              value={searchQuery}
              onChange={(event) => onSearchChange(event.target.value)}
              placeholder="Search installed apps or publisher..."
              aria-label="Filter installed applications"
              className="min-w-0 flex-1 bg-transparent text-xs text-ink placeholder:text-ink-muted focus:outline-none"
            />
          </div>
        </div>

        <div className="md:col-span-3">
          <label className="mb-1.5 block text-[11px] font-medium text-ink-secondary">
            Publisher
          </label>
          <select
            aria-label="Filter by publisher"
            value={publisherFilter}
            onChange={(event) => onPublisherChange(event.target.value)}
            className={SELECT_CLASS}
          >
            <option value="all">All publishers</option>
            {publishers.map((pub) => (
              <option key={pub} value={pub}>
                {pub}
              </option>
            ))}
          </select>
        </div>

        <div className="md:col-span-2">
          <label className="mb-1.5 block text-[11px] font-medium text-ink-secondary">
            Minimum size
          </label>
          <select
            aria-label="Filter by size"
            value={sizeFilter}
            onChange={(event) =>
              onSizeChange(event.target.value as SizeFilter)
            }
            className={SELECT_CLASS}
          >
            <option value="all">All sizes</option>
            <option value="50mb">&gt; 50 MB</option>
            <option value="200mb">&gt; 200 MB</option>
            <option value="500mb">&gt; 500 MB</option>
          </select>
        </div>

        <div className="md:col-span-2">
          <label className="mb-1.5 block text-[11px] font-medium text-ink-secondary">
            Sort
          </label>
          <select
            aria-label="Sort applications"
            value={sortOrder}
            onChange={(event) => onSortChange(event.target.value as SortOrder)}
            className={SELECT_CLASS}
          >
            <option value="name">Name A–Z</option>
            <option value="size-desc">Largest first</option>
            <option value="date-desc">Newest installed</option>
          </select>
        </div>
      </div>

      <div className="flex items-center justify-between border-b border-border-subtle bg-panel-alt px-4 py-2 text-[11px] text-ink-muted">
        <span className="tabular-nums">
          {filteredApps.length}{" "}
          {subTab === "store" ? "Microsoft Store" : "installed"}{" "}
          {filteredApps.length === 1 ? "application" : "applications"}
        </span>
        <span>
          {subTab === "store"
            ? "Core Windows & runtime packages safely hidden · Remove-AppxPackage + leftover sweep"
            : "4-step uninstall wizard · Right-click row for advanced actions"}
        </span>
      </div>

      {loading ? (
        <div className="flex flex-1 flex-col items-center justify-center py-16 text-xs text-ink-muted">
          <CircleNotch className="mb-2 h-4 w-4 animate-spin text-sky-text" />
          <span>
            {subTab === "store"
              ? "Reading Microsoft Store (Appx) packages & logos..."
              : "Reading installed applications & icons..."}
          </span>
        </div>
      ) : filteredApps.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center py-16 text-center">
          <p className="text-[13px] font-medium text-ink">
            No matching applications
          </p>
          <p className="mt-1 max-w-sm text-xs text-ink-muted">
            Try clearing the search term or adjusting the publisher and size
            filters.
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
                      <span>{app.publisher ?? "Unknown publisher"}</span>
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
                    Uninstall
                  </button>
                  <button
                    type="button"
                    onClick={(event) => onOpenAppMenu(event, app)}
                    aria-label={`More actions for ${app.displayName}`}
                    title="More actions (or right-click)"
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
