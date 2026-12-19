import {
  DownloadSimple,
  MusicNotes,
  Paperclip,
  SquaresFour,
  Timer,
} from "@phosphor-icons/react";
import { motion } from "framer-motion";
import { useRef } from "react";
import type { KeyboardEvent, ReactNode } from "react";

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
  const listRef = useRef<HTMLDivElement | null>(null);

  const primaryLabel =
    primaryKind === "download"
      ? typeof downloadProgress === "number"
        ? `DL ${Math.round(downloadProgress)}%`
        : tx("Download", "Đang tải")
      : mediaPlaying
        ? tx("Playing", "Đang phát")
        : tx("Media", "Nhạc");

  const tabs: {
    id: IslandTab;
    testId: string;
    label: string;
    icon: ReactNode;
    badge?: number;
    iconActive: boolean;
  }[] = [
    {
      id: "main",
      testId: "island-tab-main",
      label: primaryLabel,
      icon:
        primaryKind === "download" ? (
          <DownloadSimple className="h-3 w-3" weight="duotone" />
        ) : mediaPlaying ? (
          <span
            aria-hidden="true"
            className="kestrel-live-pulse h-1.5 w-1.5 rounded-full bg-island-sky"
          />
        ) : (
          <MusicNotes className="h-3 w-3" weight="duotone" />
        ),
      iconActive: activeTab === "main",
    },
    {
      id: "tools",
      testId: "island-tab-tools",
      label: tx("Tools", "Công cụ"),
      icon: <SquaresFour className="h-3 w-3" weight="duotone" />,
      iconActive: activeTab === "tools",
    },
    {
      id: "shelf",
      testId: "island-tab-shelf",
      label: tx("Shelf", "Kệ file"),
      icon: <Paperclip className="h-3 w-3" weight="duotone" />,
      badge: shelfCount,
      iconActive: activeTab === "shelf",
    },
    {
      id: "focus",
      testId: "island-tab-focus",
      label: focusActiveLabel ?? tx("Focus", "Tập trung"),
      icon: <Timer className="h-3 w-3" weight="duotone" />,
      iconActive: activeTab === "focus" || Boolean(focusActiveLabel),
    },
  ];

  // Arrow-key navigation with roving tabindex (standard tablist pattern).
  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const keys = ["ArrowLeft", "ArrowRight", "Home", "End"];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    const index = ISLAND_ACTIVITY_TAB_ORDER.indexOf(activeTab);
    const last = ISLAND_ACTIVITY_TAB_ORDER.length - 1;
    const nextIndex =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? last
          : event.key === "ArrowLeft"
            ? (index - 1 + last + 1) % (last + 1)
            : (index + 1) % (last + 1);
    const next = ISLAND_ACTIVITY_TAB_ORDER[nextIndex];
    onSelectTab(next);
    listRef.current
      ?.querySelector<HTMLButtonElement>(`[data-tab-id="${next}"]`)
      ?.focus();
  };

  return (
    <div
      ref={listRef}
      role="tablist"
      aria-label="Dynamic Island views"
      data-testid="island-activity-tabs"
      onKeyDown={handleKeyDown}
      className="mb-2 grid h-7 shrink-0 grid-cols-4 gap-0.5 rounded-xl border border-island-chip-border bg-island-recessed p-0.5"
    >
      {tabs.map((tab) => {
        const active = activeTab === tab.id;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            data-tab-id={tab.id}
            data-testid={tab.testId}
            aria-selected={active}
            tabIndex={active ? 0 : -1}
            onClick={(event) => {
              event.stopPropagation();
              onSelectTab(tab.id);
            }}
            className={`relative flex h-6 min-w-0 items-center justify-center gap-1 overflow-hidden whitespace-nowrap rounded-[9px] px-1.5 text-[11px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-island-sky ${
              active
                ? "text-island-ink"
                : "text-island-ink-muted hover:text-island-ink"
            }`}
          >
            {active && (
              <motion.span
                layoutId="island-tab-indicator"
                aria-hidden="true"
                transition={{ type: "spring", stiffness: 480, damping: 34 }}
                className="absolute inset-0 rounded-[9px] bg-island-chip-hover shadow-xs"
              />
            )}
            {/* Fixed-width icon slot keeps every label on the same baseline */}
            <span
              className={`relative z-10 flex w-3 shrink-0 items-center justify-center ${
                tab.iconActive ? "text-island-sky" : "text-island-ink-muted"
              }`}
            >
              {tab.icon}
            </span>
            <span className="relative z-10 truncate tabular-nums">
              {tab.label}
            </span>
            {/* Count badge floats in the corner so it never shifts the label */}
            {tab.badge !== undefined && tab.badge > 0 && (
              <span
                aria-hidden="true"
                className="absolute top-0.5 right-1 z-10 flex h-3 min-w-3 items-center justify-center rounded-full bg-island-sky px-0.5 font-mono text-[9px] font-bold leading-none text-island-cta-ink tabular-nums"
              >
                {tab.badge > 9 ? "9+" : tab.badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
