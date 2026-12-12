import {
  ClipboardText,
  Image as ImageIcon,
  Paperclip,
  PushPin,
  PushPinSlash,
  MagnifyingGlass,
  Trash,
  X,
} from "@phosphor-icons/react";
import { useMemo, useState } from "react";

import type { ClipboardEntry, SystemGlance } from "../lib/tauri";
import { SystemGlanceStrip } from "./SystemGlanceStrip";

interface IslandClipboardViewProps {
  entries: ClipboardEntry[];
  pinned: boolean;
  hasOtherActivity: boolean;
  glance: SystemGlance | null;
  boosting: boolean;
  onBoost: () => void;
  onSwitchToMain: () => void;
  onTogglePinIsland: () => void;
  onSelectEntry: (entry: ClipboardEntry) => void;
  onTogglePinEntry: (id: string) => void;
  onSendToShelf: (id: string) => void;
  onRemoveEntry: (id: string) => void;
  onClearUnpinned: () => void;
}

export function IslandClipboardView({
  entries,
  pinned,
  hasOtherActivity,
  glance,
  boosting,
  onBoost,
  onSwitchToMain,
  onTogglePinIsland,
  onSelectEntry,
  onTogglePinEntry,
  onSendToShelf,
  onRemoveEntry,
  onClearUnpinned,
}: IslandClipboardViewProps) {
  const [filterMode, setFilterMode] = useState<"all" | "pinned">("all");
  const [query, setQuery] = useState("");

  const pinnedCount = useMemo(
    () => entries.filter((e) => e.pinned).length,
    [entries],
  );
  const unpinnedCount = entries.length - pinnedCount;

  const visibleEntries = useMemo(() => {
    const q = query.trim().toLowerCase();
    return entries.filter((entry) => {
      if (filterMode === "pinned" && !entry.pinned) return false;
      if (!q) return true;
      return (
        entry.preview.toLowerCase().includes(q) ||
        (entry.text ?? "").toLowerCase().includes(q)
      );
    });
  }, [entries, filterMode, query]);

  return (
    <div
      data-testid="island-clipboard-view"
      className="flex h-full w-full flex-col justify-between gap-2"
    >
      {/* Header row */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-[#F5B69E]/35 bg-[#F5B69E]/16 text-[#F5B69E]">
            <ClipboardText className="h-3.5 w-3.5" weight="duotone" />
          </span>
          <span className="text-[12.5px] font-semibold text-[#E9E8F8]">
            Clipboard
          </span>
          <div className="ml-0.5 inline-flex items-center rounded-full border border-[#E9E8F8]/12 bg-[#E9E8F8]/[0.04] p-0.5 text-[11px]">
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                setFilterMode("all");
              }}
              className={`cursor-pointer rounded-full px-2 py-0.5 font-medium transition-colors ${
                filterMode === "all"
                  ? "bg-[#8DB9F0] text-[#11182B]"
                  : "text-[#A8AACB] hover:text-[#E9E8F8]"
              }`}
            >
              All ({entries.length})
            </button>
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                setFilterMode("pinned");
              }}
              className={`cursor-pointer rounded-full px-2 py-0.5 font-medium transition-colors ${
                filterMode === "pinned"
                  ? "bg-[#F5B69E] text-[#11182B]"
                  : "text-[#A8AACB] hover:text-[#E9E8F8]"
              }`}
            >
              Pinned ({pinnedCount})
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onSwitchToMain();
            }}
            className="cursor-pointer rounded-full border border-[#E9E8F8]/12 bg-[#E9E8F8]/[0.05] px-2 py-0.5 text-[11px] font-medium text-[#A8AACB] transition-colors hover:border-[#8DB9F0]/40 hover:text-[#E9E8F8]"
          >
            {hasOtherActivity ? "Now" : "Back"}
          </button>
          {unpinnedCount > 0 && (
            <button
              type="button"
              onClick={(event) => {
                event.stopPropagation();
                onClearUnpinned();
              }}
              aria-label="Clear unpinned clipboard history"
              title="Clear unpinned items (keeps pinned)"
              className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full border border-[#E9E8F8]/12 bg-[#E9E8F8]/[0.05] text-[#A8AACB] transition-colors hover:border-rose-400/40 hover:text-rose-300"
            >
              <Trash className="h-3 w-3" />
            </button>
          )}
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onTogglePinIsland();
            }}
            aria-label={pinned ? "Unpin and collapse Island" : "Pin Island open"}
            title={pinned ? "Unpin and collapse" : "Pin open"}
            className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-full border border-[#E9E8F8]/12 bg-[#E9E8F8]/[0.05] text-[#A8AACB] transition-colors hover:border-[#E9E8F8]/25 hover:text-[#E9E8F8]"
          >
            {pinned ? <PushPinSlash className="h-3 w-3" /> : <PushPin className="h-3 w-3" />}
          </button>
        </div>
      </div>

      {/* Compact inline filter */}
      {entries.length > 0 && (
        <div
          onClick={(event) => event.stopPropagation()}
          className="flex h-7 items-center gap-1.5 rounded-lg border border-[#E9E8F8]/12 bg-[#E9E8F8]/[0.04] px-2 focus-within:border-[#8DB9F0]/60"
        >
          <MagnifyingGlass className="h-3 w-3 shrink-0 text-[#7C7FA4]" />
          <input
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Filter clips… (click item to copy · Alt+V)"
            aria-label="Filter clipboard history"
            className="min-w-0 flex-1 bg-transparent text-[11px] text-[#E9E8F8] placeholder:text-[#7C7FA4] focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Clear filter"
              className="cursor-pointer text-[#7C7FA4] hover:text-[#E9E8F8]"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>
      )}

      {/* Clips list */}
      <div className="min-h-0 flex-1 overflow-y-auto pr-0.5">
        {visibleEntries.length === 0 ? (
          <div className="flex h-full min-h-[76px] flex-col items-center justify-center rounded-xl border border-dashed border-[#E9E8F8]/14 bg-[#E9E8F8]/[0.025] px-3 text-center">
            <span className="text-[11.5px] font-medium text-[#C9CBE6]">
              {filterMode === "pinned"
                ? "No pinned clips yet"
                : query
                  ? "No matching clips"
                  : "Clipboard history is empty"}
            </span>
            <span className="mt-0.5 text-[11px] text-[#7C7FA4]">
              Copy any text or screenshot · Press Alt+V anytime · Passwords skipped
            </span>
          </div>
        ) : (
          <ul className="space-y-1">
            {visibleEntries.map((entry) => (
              <li
                key={entry.id}
                data-testid="clipboard-entry-row"
                onClick={(event) => {
                  event.stopPropagation();
                  onSelectEntry(entry);
                }}
                title="Click to copy to Clipboard and press Ctrl+V"
                className="group flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-[#E9E8F8]/10 bg-[#E9E8F8]/[0.045] px-2 py-1.5 transition-colors hover:border-[#8DB9F0]/50 hover:bg-[#8DB9F0]/[0.1]"
              >
                <div className="flex min-w-0 flex-1 items-center gap-2">
                  {entry.kind === "image" && entry.thumbnailDataUrl ? (
                    <img
                      src={entry.thumbnailDataUrl}
                      alt=""
                      className="h-7 w-10 shrink-0 rounded-md border border-[#E9E8F8]/15 object-cover"
                    />
                  ) : entry.kind === "image" ? (
                    <span className="flex h-7 w-10 shrink-0 items-center justify-center rounded-md bg-[#F5B69E]/18 text-[#F5B69E]">
                      <ImageIcon className="h-3.5 w-3.5" />
                    </span>
                  ) : (
                    <span
                      className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                        entry.pinned ? "bg-[#F5B69E]" : "bg-[#8DB9F0]/75"
                      }`}
                    />
                  )}
                  <div className="min-w-0 flex-1 leading-tight">
                    <div className="truncate text-[11.5px] font-medium text-[#E9E8F8]">
                      {entry.preview}
                    </div>
                    {entry.kind === "image" &&
                      entry.imageWidth &&
                      entry.imageHeight && (
                        <div className="text-[11px] tabular-nums text-[#8F93B5]">
                          PNG · {entry.imageWidth}×{entry.imageHeight}
                        </div>
                      )}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      onTogglePinEntry(entry.id);
                    }}
                    aria-label={entry.pinned ? "Unpin clip" : "Pin clip"}
                    title={entry.pinned ? "Unpin" : "Pin favorite"}
                    className={`flex h-6 w-6 cursor-pointer items-center justify-center rounded-lg border transition-colors ${
                      entry.pinned
                        ? "border-[#F5B69E]/45 bg-[#F5B69E]/20 text-[#F5B69E]"
                        : "border-[#E9E8F8]/10 bg-[#E9E8F8]/[0.05] text-[#A8AACB] hover:border-[#F5B69E]/45 hover:text-[#F5B69E]"
                    }`}
                  >
                    {entry.pinned ? (
                      <PushPin className="h-3 w-3" weight="fill" />
                    ) : (
                      <PushPin className="h-3 w-3" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      onSendToShelf(entry.id);
                    }}
                    aria-label="Send clip to File Shelf"
                    title="Send to File Shelf (compress / drag out)"
                    className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-lg border border-[#E9E8F8]/10 bg-[#E9E8F8]/[0.05] text-[#A8AACB] transition-colors hover:border-[#8DB9F0]/45 hover:text-[#8DB9F0]"
                  >
                    <Paperclip className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      onRemoveEntry(entry.id);
                    }}
                    aria-label="Delete clip"
                    title="Delete from history"
                    className="flex h-6 w-6 cursor-pointer items-center justify-center rounded-lg border border-[#E9E8F8]/10 bg-[#E9E8F8]/[0.05] text-[#A8AACB] transition-colors hover:border-rose-400/40 hover:text-rose-300"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <SystemGlanceStrip glance={glance} boosting={boosting} onBoost={onBoost} />
    </div>
  );
}
