import { Keyboard, X } from "@phosphor-icons/react";
import { useEffect } from "react";

import { useI18n } from "../lib/i18n";
import type { TranslationKey } from "../lib/locales/en";

interface ShortcutEntry {
  keys: string[];
  description: string;
}

interface ShortcutGroup {
  title: string;
  subtitle: string;
  items: ShortcutEntry[];
}

interface ShortcutsCheatsheetProps {
  islandShortcut?: string;
  captureShortcut?: string;
  compact?: boolean;
}

function splitCombo(combo: string): string[] {
  return combo
    .split("+")
    .map((part) => part.trim())
    .filter(Boolean);
}

function buildShortcutGroups(
  islandShortcut: string,
  captureShortcut: string,
  t: (key: TranslationKey) => string,
): ShortcutGroup[] {
  return [
    {
      title: t("shortcuts.global.title"),
      subtitle: t("shortcuts.global.sub"),
      items: [
        {
          keys: splitCombo(islandShortcut),
          description: t("shortcuts.global.island"),
        },
        {
          keys: splitCombo(captureShortcut),
          description: t("shortcuts.global.capture"),
        },
      ],
    },
    {
      title: t("shortcuts.island.title"),
      subtitle: t("shortcuts.island.sub"),
      items: [
        {
          keys: ["Ctrl", "V"],
          description: t("shortcuts.island.paste"),
        },
        {
          keys: ["Esc"],
          description: t("shortcuts.island.esc"),
        },
      ],
    },
    {
      title: t("shortcuts.capture.title"),
      subtitle: t("shortcuts.capture.sub"),
      items: [
        {
          keys: ["Ctrl", "A"],
          description: t("shortcuts.capture.selectAll"),
        },
        {
          keys: ["Ctrl", "C"],
          description: t("shortcuts.capture.copy"),
        },
        {
          keys: ["Ctrl", "S"],
          description: t("shortcuts.capture.save"),
        },
        {
          keys: ["Ctrl", "Shift", "S"],
          description: t("shortcuts.capture.saveAs"),
        },
        {
          keys: ["O"],
          description: t("shortcuts.capture.ocr"),
        },
        {
          keys: ["Q"],
          description: t("shortcuts.capture.qr"),
        },
        {
          keys: ["I"],
          description: t("shortcuts.capture.eyedropper"),
        },
        {
          keys: ["G"],
          description: t("shortcuts.capture.record"),
        },
        {
          keys: ["Ctrl", "P"],
          description: t("shortcuts.capture.pin"),
        },
        {
          keys: ["Ctrl", "Z"],
          description: t("shortcuts.capture.undo"),
        },
        {
          keys: ["V", "P", "A", "R", "H", "B", "T", "I"],
          description: t("shortcuts.capture.tools"),
        },
        {
          keys: ["Esc"],
          description: t("shortcuts.capture.esc"),
        },
      ],
    },
    {
      title: t("shortcuts.dashboard.title"),
      subtitle: t("shortcuts.dashboard.sub"),
      items: [
        {
          keys: ["?"],
          description: t("shortcuts.dashboard.help"),
        },
        {
          keys: ["Ctrl", ","],
          description: t("shortcuts.dashboard.settings"),
        },
      ],
    },
  ];
}

export function ShortcutsCheatsheet({
  islandShortcut = "Alt+K",
  captureShortcut = "Alt+S",
  compact = false,
}: ShortcutsCheatsheetProps) {
  const { t } = useI18n();
  const groups = buildShortcutGroups(islandShortcut, captureShortcut, t);

  return (
    <div
      data-testid="shortcuts-cheatsheet"
      className={compact ? "space-y-4" : "grid grid-cols-1 gap-4 md:grid-cols-2"}
    >
      {groups.map((group) => (
        <div
          key={group.title}
          className="overflow-hidden rounded-xl border border-border-subtle bg-recessed"
        >
          <div className="border-b border-border-subtle bg-panel-alt px-3.5 py-2.5">
            <div className="text-xs font-semibold text-ink">{group.title}</div>
            <div className="text-[11px] text-ink-muted">{group.subtitle}</div>
          </div>
          <ul className="divide-y divide-border-subtle">
            {group.items.map((item) => (
              <li
                key={item.description}
                className="flex items-center justify-between gap-3 px-3.5 py-2 text-xs"
              >
                <span className="min-w-0 text-ink-secondary">
                  {item.description}
                </span>
                <span className="flex shrink-0 flex-wrap items-center justify-end gap-1">
                  {item.keys.map((key, idx) => (
                    <kbd
                      key={`${key}-${idx}`}
                      className="rounded-md border border-border-strong bg-panel px-1.5 py-0.5 font-mono text-[11px] font-medium text-ink shadow-2xs"
                    >
                      {key}
                    </kbd>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

interface ShortcutsModalProps {
  open: boolean;
  onClose: () => void;
  islandShortcut?: string;
  captureShortcut?: string;
}

export function ShortcutsModal({
  open,
  onClose,
  islandShortcut = "Alt+K",
  captureShortcut = "Alt+S",
}: ShortcutsModalProps) {
  const { t, tx } = useI18n();
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, open]);

  if (!open) {
    return null;
  }

  return (
    <div
      data-testid="shortcuts-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="shortcuts-modal-title"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: "var(--backdrop-scrim)" }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[82vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-border-strong bg-panel shadow-2xl"
      >
        <div className="flex items-center justify-between gap-3 border-b border-border-subtle bg-chrome px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-soft text-sky-text">
              <Keyboard className="h-4 w-4" weight="duotone" />
            </span>
            <div>
              <h2
                id="shortcuts-modal-title"
                className="text-sm font-semibold text-ink"
              >
                {t("shortcuts.modalTitle")}
              </h2>
              <p className="text-[11px] text-ink-muted">
                {tx(
                  "Every hotkey across Dynamic Island, Kestrel Capture, and Dashboard",
                  "Toàn bộ phím tắt của Dynamic Island, Kestrel Capture và Bảng điều khiển",
                )}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close keyboard shortcuts"
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-subtle-hover hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="overflow-y-auto p-5">
          <ShortcutsCheatsheet
            islandShortcut={islandShortcut}
            captureShortcut={captureShortcut}
          />
        </div>
      </div>
    </div>
  );
}
