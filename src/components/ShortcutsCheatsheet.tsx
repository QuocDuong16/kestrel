import { Keyboard, X } from "@phosphor-icons/react";
import { useEffect } from "react";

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
): ShortcutGroup[] {
  return [
    {
      title: "Global Desktop Hotkeys",
      subtitle: "Work from any app on Windows",
      items: [
        {
          keys: splitCombo(islandShortcut),
          description: "Toggle or expand Dynamic Island",
        },
        {
          keys: splitCombo(captureShortcut),
          description: "Capture screenshot (freeze screen & annotate)",
        },
      ],
    },
    {
      title: "Dynamic Island & File Shelf",
      subtitle: "Quick actions while hovering the Island",
      items: [
        {
          keys: ["Ctrl", "V"],
          description: "Paste image or text directly onto File Shelf",
        },
        {
          keys: ["Esc"],
          description: "Unpin and collapse Dynamic Island",
        },
      ],
    },
    {
      title: "Kestrel Capture (Screenshot Editor)",
      subtitle: "Available after pressing the capture hotkey",
      items: [
        {
          keys: ["Ctrl", "A"],
          description: "Select full screen",
        },
        {
          keys: ["Ctrl", "C"],
          description: "Copy annotated selection (or press Enter / Double-click)",
        },
        {
          keys: ["Ctrl", "S"],
          description: "Quick-save PNG to Screenshots folder",
        },
        {
          keys: ["Ctrl", "Shift", "S"],
          description: "Save As… (choose custom filename & folder)",
        },
        {
          keys: ["O"],
          description: "Extract & copy text offline via Windows OCR",
        },
        {
          keys: ["Ctrl", "P"],
          description: "Pin screenshot floating on screen (Scroll zoom · Esc close)",
        },
        {
          keys: ["Ctrl", "Z"],
          description: "Undo annotation (Ctrl + Y to Redo)",
        },
        {
          keys: ["V", "P", "A", "R", "H", "B", "T"],
          description: "Tools: Select · Pen · Arrow · Box · Highlight · Blur · Text",
        },
        {
          keys: ["Esc"],
          description: "Cancel capture and restore screen",
        },
      ],
    },
    {
      title: "Dashboard",
      subtitle: "Navigation shortcuts inside Kestrel",
      items: [
        {
          keys: ["?"],
          description: "Open or close this Keyboard Shortcuts reference",
        },
        {
          keys: ["Ctrl", ","],
          description: "Jump to Settings",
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
  const groups = buildShortcutGroups(islandShortcut, captureShortcut);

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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs"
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
                Keyboard Shortcuts
              </h2>
              <p className="text-[11px] text-ink-muted">
                Every hotkey across Dynamic Island, Kestrel Capture, and Dashboard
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
