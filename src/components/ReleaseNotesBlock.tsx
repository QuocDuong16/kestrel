import { ChevronDown, ChevronUp } from "lucide-react";
import { Fragment, useMemo, useState, type ReactNode } from "react";

interface ReleaseNotesBlockProps {
  markdown: string;
  defaultExpanded?: boolean;
}

type ParsedBlock =
  | { type: "heading"; text: string }
  | { type: "list"; items: string[] }
  | { type: "paragraph"; text: string };

/**
 * Renders inline `**bold**` and `` `code` `` spans safely as React nodes (zero HTML injection).
 */
function renderInline(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const regex = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null = regex.exec(text);

  while (match !== null) {
    if (match.index > lastIndex) {
      parts.push(
        <Fragment key={`t-${lastIndex}`}>
          {text.slice(lastIndex, match.index)}
        </Fragment>,
      );
    }
    const token = match[0];
    if (token.startsWith("**") && token.endsWith("**")) {
      parts.push(
        <strong key={`b-${match.index}`} className="font-semibold text-zinc-100">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith("`") && token.endsWith("`")) {
      parts.push(
        <code
          key={`c-${match.index}`}
          className="rounded bg-[#25252c] px-1 py-0.5 font-mono text-[11px] text-[#93c5fd]"
        >
          {token.slice(1, -1)}
        </code>,
      );
    }
    lastIndex = match.index + token.length;
    match = regex.exec(text);
  }

  if (lastIndex < text.length) {
    parts.push(<Fragment key={`t-${lastIndex}`}>{text.slice(lastIndex)}</Fragment>);
  }
  return parts;
}

function parseReleaseNotes(markdown: string): ParsedBlock[] {
  const blocks: ParsedBlock[] = [];
  const lines = markdown.split(/\r?\n/);
  let listBuffer: string[] = [];

  const flushList = () => {
    if (listBuffer.length > 0) {
      blocks.push({ type: "list", items: listBuffer });
      listBuffer = [];
    }
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      flushList();
      continue;
    }

    if (/^#{1,4}\s+/.test(trimmed)) {
      flushList();
      blocks.push({
        type: "heading",
        text: trimmed.replace(/^#{1,4}\s+/, ""),
      });
      continue;
    }

    if (/^[-*]\s+/.test(trimmed)) {
      listBuffer.push(trimmed.replace(/^[-*]\s+/, ""));
      continue;
    }

    flushList();
    blocks.push({ type: "paragraph", text: trimmed });
  }

  flushList();
  return blocks;
}

export function ReleaseNotesBlock({
  markdown,
  defaultExpanded = false,
}: ReleaseNotesBlockProps) {
  const [expanded, setExpanded] = useState(defaultExpanded);
  const blocks = useMemo(() => parseReleaseNotes(markdown), [markdown]);
  const lineCount = useMemo(
    () => markdown.split(/\r?\n/).filter((l) => l.trim().length > 0).length,
    [markdown],
  );
  const canCollapse = lineCount > 4;

  return (
    <div className="mt-2">
      <div
        className={`space-y-1.5 text-xs leading-relaxed text-zinc-300 ${
          expanded
            ? "max-h-60 overflow-y-auto pr-1"
            : canCollapse
              ? "max-h-24 overflow-hidden"
              : ""
        }`}
      >
        {blocks.map((block, index) => {
          if (block.type === "heading") {
            return (
              <div
                key={`h-${index}`}
                className="pt-1 text-[11.5px] font-semibold tracking-wide text-zinc-100"
              >
                {renderInline(block.text)}
              </div>
            );
          }
          if (block.type === "list") {
            return (
              <ul
                key={`ul-${index}`}
                className="list-disc space-y-1 pl-4 text-zinc-300"
              >
                {block.items.map((item, itemIdx) => (
                  <li key={`li-${index}-${itemIdx}`}>{renderInline(item)}</li>
                ))}
              </ul>
            );
          }
          return <p key={`p-${index}`}>{renderInline(block.text)}</p>;
        })}
      </div>

      {canCollapse && (
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className="mt-1.5 inline-flex cursor-pointer items-center gap-1 text-[11px] font-medium text-zinc-400 transition-colors hover:text-zinc-200"
        >
          {expanded ? (
            <>
              <ChevronUp className="h-3 w-3" />
              <span>Collapse release notes</span>
            </>
          ) : (
            <>
              <ChevronDown className="h-3 w-3" />
              <span>Read full release notes</span>
            </>
          )}
        </button>
      )}
    </div>
  );
}
