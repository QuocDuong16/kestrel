import {
  DownloadSimple,
  MusicNotes,
  Paperclip,
  SquaresFour,
  Timer,
} from "@phosphor-icons/react";

import { useI18n } from "../../lib/i18n";

export type IslandTab = "main" | "tools" | "shelf" | "focus";

export const ISLAND_ACTIVITY_TAB_ORDER: readonly IslandTab[] = [
  "main",
  "tools",
  "shelf",
  "focus",
];

interface IslandActivityTabsProps {
  activeTab: IslandTab;
  primaryKind: "download" | "media";
  mediaPlaying: boolean;
  downloadProgress?: number;
  shelfCount: number;
  focusActiveLabel?: string | null;
  onSelectTab: (tab: IslandTab) => void;
}

export function IslandActivityTabs({
  activeTab,
  primaryKind,
  mediaPlaying,
  downloadProgress,
  shelfCount,
  focusActiveLabel,
  onSelectTab,
}: IslandActivityTabsProps) {
  const { tx } = useI18n();
  const primaryLabel =
    primaryKind === "download"
      ? typeof downloadProgress === "number"
        ? `DL ${Math.round(downloadProgress)}%`
        : tx("Download", "Đang tải")
      : mediaPlaying
        ? tx("Playing", "Đang phát")
        : tx("Media", "Nhạc");

  const tabClass = (isActive: boolean) =>
    `flex h-6 min-w-0 cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-[9px] px-1 text-[11px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-island-sky ${
      isActive
        ? "bg-island-chip-hover text-island-ink shadow-xs"
        : "text-island-ink-muted hover:text-island-ink"
    }`;

  return (
    <div
      role="tablist"
      aria-label="Dynamic Island views"
      data-testid="island-activity-tabs"
      className="mb-2 grid h-7 shrink-0 grid-cols-4 gap-0.5 rounded-xl border border-island-chip-border bg-island-recessed p-0.5"
    >
      <button
        type="button"
        role="tab"
        aria-selected={activeTab === "main"}
        data-testid="island-tab-main"
        onClick={(event) => {
          event.stopPropagation();
          onSelectTab("main");
        }}
        className={tabClass(activeTab === "main")}
      >
        {primaryKind === "download" ? (
          <DownloadSimple
            className={`h-3 w-3 shrink-0 ${
              activeTab === "main" ? "text-island-sky" : "text-island-ink-muted"
            }`}
            weight="duotone"
          />
        ) : mediaPlaying ? (
          <span
            aria-hidden="true"
            className="kestrel-live-pulse h-1.5 w-1.5 shrink-0 rounded-full bg-island-sky"
          />
        ) : (
          <MusicNotes
            className={`h-3 w-3 shrink-0 ${
              activeTab === "main" ? "text-island-sky" : "text-island-ink-muted"
            }`}
            weight="duotone"
          />
        )}
        <span className="truncate tabular-nums">{primaryLabel}</span>
      </button>

      <button
        type="button"
        role="tab"
        aria-selected={activeTab === "tools"}
        data-testid="island-tab-tools"
        onClick={(event) => {
          event.stopPropagation();
          onSelectTab("tools");
        }}
        className={tabClass(activeTab === "tools")}
      >
        <SquaresFour
          className={`h-3 w-3 shrink-0 ${
            activeTab === "tools" ? "text-island-sky" : "text-island-ink-muted"
          }`}
          weight="duotone"
        />
        <span className="truncate">{tx("Tools", "Công cụ")}</span>
      </button>

      <button
        type="button"
        role="tab"
        aria-selected={activeTab === "shelf"}
        data-testid="island-tab-shelf"
        onClick={(event) => {
          event.stopPropagation();
          onSelectTab("shelf");
        }}
        className={tabClass(activeTab === "shelf")}
      >
        <Paperclip
          className={`h-3 w-3 shrink-0 ${
            activeTab === "shelf" ? "text-island-sky" : "text-island-ink-muted"
          }`}
          weight="duotone"
        />
        <span className="truncate">{tx("Shelf", "Kệ file")}</span>
        {shelfCount > 0 && (
          <span className="shrink-0 tabular-nums text-[11px] font-semibold text-island-sky">
            {shelfCount}
          </span>
        )}
      </button>

      <button
        type="button"
        role="tab"
        aria-selected={activeTab === "focus"}
        data-testid="island-tab-focus"
        onClick={(event) => {
          event.stopPropagation();
          onSelectTab("focus");
        }}
        className={tabClass(activeTab === "focus")}
      >
        <Timer
          className={`h-3 w-3 shrink-0 ${
            activeTab === "focus" || focusActiveLabel
              ? "text-island-sky"
              : "text-island-ink-muted"
          }`}
          weight="duotone"
        />
        <span className="truncate tabular-nums">
          {focusActiveLabel ?? tx("Focus", "Tập trung")}
        </span>
      </button>
    </div>
  );
}
