import { DownloadSimple, Package, GearSix, Lightning } from "@phosphor-icons/react";

import { useI18n } from "../lib/i18n";
import type { DashboardTab } from "../lib/tauri";

interface NavRailProps {
  activeTab: DashboardTab;
  activeDownloadsCount: number;
  onSelectTab: (tab: DashboardTab) => void;
}

export function NavRail({
  activeTab,
  activeDownloadsCount,
  onSelectTab,
}: NavRailProps) {
  const { t } = useI18n();
  const topItems: {
    id: DashboardTab;
    label: string;
    icon: typeof DownloadSimple;
    badge?: number;
  }[] = [
    {
      id: "downloads",
      label: t("nav.downloads"),
      icon: DownloadSimple,
      badge: activeDownloadsCount > 0 ? activeDownloadsCount : undefined,
    },
    {
      id: "uninstaller",
      label: t("nav.uninstaller"),
      icon: Package,
    },
    {
      id: "cleaner",
      label: t("nav.cleaner"),
      icon: Lightning,
    },
  ];

  const renderTile = (
    id: DashboardTab,
    label: string,
    Icon: typeof DownloadSimple,
    badge?: number,
  ) => {
    const isActive = activeTab === id;
    return (
      <button
        key={id}
        type="button"
        onClick={() => onSelectTab(id)}
        aria-current={isActive ? "page" : undefined}
        className={`relative flex w-full cursor-pointer flex-col items-center justify-center gap-1.5 px-1.5 py-3 text-[11px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-sky-accent ${
          isActive
            ? "bg-rail-active text-ink"
            : "text-ink-secondary hover:bg-subtle-hover hover:text-ink"
        }`}
      >
        {isActive && (
          <span
            aria-hidden="true"
            className="absolute inset-y-1.5 left-0 w-[3px] rounded-r-full bg-sky-accent"
          />
        )}
        <span className="relative">
          <Icon
            className="h-[19px] w-[19px]"
            weight={isActive ? "duotone" : "regular"}
          />
          {badge !== undefined && (
            <span className="absolute -right-2.5 -top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-cta px-1 text-[11px] font-semibold text-cta-ink tabular-nums">
              {badge}
            </span>
          )}
        </span>
        <span className="whitespace-nowrap leading-none">{label}</span>
      </button>
    );
  };

  return (
    <aside className="flex w-[88px] shrink-0 select-none flex-col justify-between border-r border-border-subtle bg-chrome py-2 transition-colors">
      <nav aria-label="Dashboard sections" className="flex flex-col">
        {topItems.map((item) =>
          renderTile(item.id, item.label, item.icon, item.badge),
        )}
      </nav>

      <div className="border-t border-border-subtle pt-2">
        {renderTile("settings", t("nav.settings"), GearSix)}
      </div>
    </aside>
  );
}
