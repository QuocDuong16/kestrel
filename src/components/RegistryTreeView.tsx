import {
  CaretDown,
  CaretRight,
  Database,
  Folder,
  Key,
} from "@phosphor-icons/react";
import { useMemo, useState } from "react";

import { useI18n } from "../lib/i18n";
import type { LeftoverItem } from "../lib/tauri";

interface RegistryTreeNode {
  fullPath: string;
  label: string;
  keyItem: LeftoverItem | null;
  values: LeftoverItem[];
  children: Map<string, RegistryTreeNode>;
}

interface RegistryTreeViewProps {
  items: LeftoverItem[];
  selectedIds: Set<string>;
  onToggleId: (id: string) => void;
}

function buildRegistryTree(items: LeftoverItem[]): RegistryTreeNode[] {
  const roots = new Map<string, RegistryTreeNode>();

  for (const item of items) {
    const segments = item.path
      .split("\\")
      .map((s) => s.trim())
      .filter(Boolean);
    if (segments.length === 0) continue;

    let currentMap = roots;
    let currentNode: RegistryTreeNode | null = null;
    let builtPath = "";

    for (const seg of segments) {
      builtPath = builtPath ? `${builtPath}\\${seg}` : seg;
      let node = currentMap.get(seg);
      if (!node) {
        node = {
          fullPath: builtPath,
          label: seg,
          keyItem: null,
          values: [],
          children: new Map(),
        };
        currentMap.set(seg, node);
      }
      currentNode = node;
      currentMap = node.children;
    }

    if (currentNode) {
      if (item.kind === "registryKey") {
        currentNode.keyItem = item;
      } else if (item.kind === "registryValue") {
        currentNode.values.push(item);
      }
    }
  }

  return [...roots.values()].sort((a, b) => a.label.localeCompare(b.label));
}

function TreeNodeRow({
  node,
  depth,
  collapsed,
  onToggleCollapse,
  selectedIds,
  onToggleId,
}: {
  node: RegistryTreeNode;
  depth: number;
  collapsed: Set<string>;
  onToggleCollapse: (fullPath: string) => void;
  selectedIds: Set<string>;
  onToggleId: (id: string) => void;
}) {
  const { tx } = useI18n();
  const childList = [...node.children.values()].sort((a, b) =>
    a.label.localeCompare(b.label),
  );
  const hasChildren = childList.length > 0 || node.values.length > 0;
  const isCollapsed = collapsed.has(node.fullPath);
  const isDeletableKey = node.keyItem !== null;
  const keyChecked = node.keyItem ? selectedIds.has(node.keyItem.id) : false;

  return (
    <li>
      <div
        style={{ paddingLeft: `${depth * 18 + 12}px` }}
        className={`flex items-center gap-2 pr-4 py-1.5 text-xs transition-colors ${
          keyChecked ? "bg-sky-soft" : "hover:bg-row-hover"
        }`}
      >
        {hasChildren ? (
          <button
            type="button"
            onClick={() => onToggleCollapse(node.fullPath)}
            aria-label={isCollapsed ? `Expand ${node.label}` : `Collapse ${node.label}`}
            className="flex h-4 w-4 shrink-0 cursor-pointer items-center justify-center rounded text-ink-muted hover:text-ink"
          >
            {isCollapsed ? (
              <CaretRight className="h-3.5 w-3.5" />
            ) : (
              <CaretDown className="h-3.5 w-3.5" />
            )}
          </button>
        ) : (
          <span className="h-4 w-4 shrink-0" aria-hidden="true" />
        )}

        {isDeletableKey && node.keyItem ? (
          <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={keyChecked}
              onChange={() => onToggleId(node.keyItem!.id)}
              aria-label={`Select ${node.keyItem.path}`}
              className="h-3.5 w-3.5 shrink-0 accent-cta"
            />
            <Database className="h-3.5 w-3.5 shrink-0 text-sky-text" />
            <span className="truncate font-mono font-semibold text-ink">
              {node.label}
            </span>
            <span
              className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] font-semibold uppercase ${
                node.keyItem.confidence === "high"
                  ? "bg-status-ready-soft text-status-ready"
                  : "bg-sunset-soft text-sunset-text"
              }`}
            >
              {node.keyItem.confidence === "high"
                ? tx("high", "cao")
                : tx(node.keyItem.confidence, "trung bình")}
            </span>
            <span className="hidden truncate text-[11px] text-ink-muted md:inline">
              {node.keyItem.reason}
            </span>
          </label>
        ) : (
          <div className="flex min-w-0 flex-1 items-center gap-2 text-ink-muted">
            <Folder className="h-3.5 w-3.5 shrink-0 text-ink-muted" />
            <span className="truncate font-mono text-[11.5px]">
              {node.label}
            </span>
          </div>
        )}
      </div>

      {hasChildren && !isCollapsed && (
        <ul>
          {node.values.map((valItem) => {
            const valChecked = selectedIds.has(valItem.id);
            const displayName = valItem.valueName || valItem.path;
            return (
              <li key={valItem.id}>
                <label
                  style={{ paddingLeft: `${(depth + 1) * 18 + 30}px` }}
                  className={`flex cursor-pointer items-center gap-2 pr-4 py-1.5 text-xs transition-colors ${
                    valChecked ? "bg-sky-soft" : "hover:bg-row-hover"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={valChecked}
                    onChange={() => onToggleId(valItem.id)}
                    aria-label={`Select ${valItem.path} -> ${displayName}`}
                    className="h-3.5 w-3.5 shrink-0 accent-cta"
                  />
                  <Key className="h-3.5 w-3.5 shrink-0 text-sunset-text" />
                  <span className="min-w-0 flex-1 break-all font-mono text-[11.5px] font-medium text-ink">
                    {displayName}
                  </span>
                  <span
                    className={`shrink-0 rounded px-1.5 py-0.5 text-[11px] font-semibold uppercase ${
                      valItem.confidence === "high"
                        ? "bg-status-ready-soft text-status-ready"
                        : "bg-sunset-soft text-sunset-text"
                    }`}
                  >
                    {valItem.confidence === "high"
                      ? tx("high", "cao")
                      : tx(valItem.confidence, "trung bình")}
                  </span>
                </label>
              </li>
            );
          })}

          {childList.map((child) => (
            <TreeNodeRow
              key={child.fullPath}
              node={child}
              depth={depth + 1}
              collapsed={collapsed}
              onToggleCollapse={onToggleCollapse}
              selectedIds={selectedIds}
              onToggleId={onToggleId}
            />
          ))}
        </ul>
      )}
    </li>
  );
}

export function RegistryTreeView({
  items,
  selectedIds,
  onToggleId,
}: RegistryTreeViewProps) {
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set());
  const roots = useMemo(() => buildRegistryTree(items), [items]);

  const toggleCollapse = (fullPath: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(fullPath)) {
        next.delete(fullPath);
      } else {
        next.add(fullPath);
      }
      return next;
    });
  };

  return (
    <ul
      data-testid="registry-tree-view"
      aria-label="Detected leftover registry items"
      className="max-h-[380px] divide-y divide-border-subtle/50 overflow-y-auto bg-row py-1.5"
    >
      {roots.map((root) => (
        <TreeNodeRow
          key={root.fullPath}
          node={root}
          depth={0}
          collapsed={collapsed}
          onToggleCollapse={toggleCollapse}
          selectedIds={selectedIds}
          onToggleId={onToggleId}
        />
      ))}
    </ul>
  );
}
