import {
  Copy,
  FolderOpen,
  LockSimple,
  MagnifyingGlassPlus,
  Trash,
} from "@phosphor-icons/react";
import { useCallback, useEffect, useRef, useState } from "react";

import { formatBytes } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import type { FileCategory, TreemapRect } from "../../lib/tauri";

/** Distinct, high-contrast WizTree-inspired cushion palette per file category. */
export const CATEGORY_PALETTE: Record<
  FileCategory,
  { fill: string; highlight: string; shadow: string; swatch: string }
> = {
  folder: {
    fill: "#3b5f8a",
    highlight: "#5a86bd",
    shadow: "#243c5c",
    swatch: "#4f7db3",
  },
  video: {
    fill: "#b84562",
    highlight: "#de6886",
    shadow: "#7c263d",
    swatch: "#d45374",
  },
  disk_image: {
    fill: "#b36428",
    highlight: "#dc8a45",
    shadow: "#773f14",
    swatch: "#d47933",
  },
  archive: {
    fill: "#a88324",
    highlight: "#d4ad42",
    shadow: "#6e5410",
    swatch: "#c79d2e",
  },
  app_binary: {
    fill: "#664ea3",
    highlight: "#8b6fd1",
    shadow: "#423070",
    swatch: "#7b5fc2",
  },
  code: {
    fill: "#2c7c73",
    highlight: "#45a69b",
    shadow: "#1a514b",
    swatch: "#38968b",
  },
  image: {
    fill: "#357f54",
    highlight: "#52aa77",
    shadow: "#1e5234",
    swatch: "#429966",
  },
  audio: {
    fill: "#2b7499",
    highlight: "#489cc7",
    shadow: "#194a63",
    swatch: "#3a8cb8",
  },
  document: {
    fill: "#4b6b96",
    highlight: "#6f93c4",
    shadow: "#2e4666",
    swatch: "#5e83b5",
  },
  system: {
    fill: "#596070",
    highlight: "#767f94",
    shadow: "#3a3f4a",
    swatch: "#6b7387",
  },
  other: {
    fill: "#4e5669",
    highlight: "#6b758c",
    shadow: "#323845",
    swatch: "#616b82",
  },
};

interface DiskTreemapCanvasProps {
  rects: TreemapRect[];
  selectedNodeId: number | null;
  height?: number;
  onSelectRect: (rect: TreemapRect) => void;
  onZoomFolder: (rect: TreemapRect) => void;
  onRevealPath: (path: string) => void;
  onTrashRect: (rect: TreemapRect) => void;
}

interface ContextMenuState {
  x: number;
  y: number;
  rect: TreemapRect;
}

export function DiskTreemapCanvas({
  rects,
  selectedNodeId,
  height = 240,
  onSelectRect,
  onZoomFolder,
  onRevealPath,
  onTrashRect,
}: DiskTreemapCanvasProps) {
  const { tx } = useI18n();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [size, setSize] = useState({ width: 720, height });
  const [hoveredRect, setHoveredRect] = useState<TreemapRect | null>(null);
  const [hoverPos, setHoverPos] = useState({ x: 0, y: 0 });
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);

  // Measure container width cleanly with ResizeObserver.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      const nextW = Math.max(240, Math.floor(el.clientWidth));
      setSize((prev) =>
        prev.width === nextW && prev.height === height
          ? prev
          : { width: nextW, height },
      );
    };
    measure();
    if (typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [height]);

  // Dismiss custom context menu on outside click or Esc.
  useEffect(() => {
    if (!contextMenu) return;
    const dismiss = () => setContextMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setContextMenu(null);
    };
    window.addEventListener("click", dismiss);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("click", dismiss);
      window.removeEventListener("keydown", onKey);
    };
  }, [contextMenu]);

  // Render HiDPI Cushion Treemap on <canvas>.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = size.width;
    const h = size.height;
    canvas.width = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Background recess
    ctx.fillStyle = "#11131d";
    ctx.fillRect(0, 0, w, h);

    for (const r of rects) {
      const rx = r.x * w;
      const ry = r.y * h;
      const rw = r.w * w;
      const rh = r.h * h;
      if (rw < 1.5 || rh < 1.5) continue;

      const palette = CATEGORY_PALETTE[r.category] ?? CATEGORY_PALETTE.other;
      const isSelected = r.nodeId === selectedNodeId;
      const isHovered = hoveredRect?.nodeId === r.nodeId;

      // Subtle 3D cushion gradient (WizTree signature depth shading)
      const grad = ctx.createLinearGradient(rx, ry, rx + rw * 0.45, ry + rh);
      grad.addColorStop(0, palette.highlight);
      grad.addColorStop(0.55, palette.fill);
      grad.addColorStop(1, palette.shadow);

      const inset = rw > 4 && rh > 4 ? 0.75 : 0;
      const bx = rx + inset;
      const by = ry + inset;
      const bw = Math.max(1, rw - inset * 2);
      const bh = Math.max(1, rh - inset * 2);

      ctx.fillStyle = grad;
      ctx.fillRect(bx, by, bw, bh);

      // Hairline border or crisp selection highlight
      if (isSelected || isHovered) {
        ctx.strokeStyle = isSelected ? "#f8fafc" : "rgba(255,255,255,0.78)";
        ctx.lineWidth = isSelected ? 2 : 1.25;
        ctx.strokeRect(bx + 0.5, by + 0.5, Math.max(0, bw - 1), Math.max(0, bh - 1));
      } else {
        ctx.strokeStyle = "rgba(10, 12, 20, 0.55)";
        ctx.lineWidth = 0.75;
        ctx.strokeRect(bx, by, bw, bh);
      }

      // Draw crisp label inside boxes large enough to read comfortably.
      if (bw >= 54 && bh >= 24) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(bx + 4, by + 2, bw - 8, bh - 4);
        ctx.clip();

        ctx.font = "600 11px system-ui, -apple-system, sans-serif";
        ctx.fillStyle = "rgba(255, 255, 255, 0.96)";
        ctx.textBaseline = "top";
        ctx.fillText(r.name, bx + 5, by + 4);

        if (bh >= 38) {
          ctx.font = "500 10px ui-monospace, SFMono-Regular, monospace";
          ctx.fillStyle = "rgba(255, 255, 255, 0.78)";
          ctx.fillText(formatBytes(r.allocatedBytes), bx + 5, by + 18);
        }
        ctx.restore();
      }
    }
  }, [hoveredRect, rects, selectedNodeId, size]);

  const hitTest = useCallback(
    (clientX: number, clientY: number): TreemapRect | null => {
      const canvas = canvasRef.current;
      if (!canvas) return null;
      const bounds = canvas.getBoundingClientRect();
      const nx = (clientX - bounds.left) / Math.max(1, bounds.width);
      const ny = (clientY - bounds.top) / Math.max(1, bounds.height);
      for (let i = rects.length - 1; i >= 0; i -= 1) {
        const r = rects[i];
        if (nx >= r.x && nx <= r.x + r.w && ny >= r.y && ny <= r.y + r.h) {
          return r;
        }
      }
      return null;
    },
    [rects],
  );

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const hit = hitTest(e.clientX, e.clientY);
    setHoveredRect(hit);
    const bounds = containerRef.current?.getBoundingClientRect();
    if (bounds) {
      setHoverPos({
        x: e.clientX - bounds.left,
        y: e.clientY - bounds.top,
      });
    }
  };

  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    setContextMenu(null);
    const hit = hitTest(e.clientX, e.clientY);
    if (hit) {
      onSelectRect(hit);
    }
  };

  const handleDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const hit = hitTest(e.clientX, e.clientY);
    if (hit?.isDir) {
      onZoomFolder(hit);
    }
  };

  const handleContextMenu = (e: React.MouseEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const hit = hitTest(e.clientX, e.clientY);
    if (!hit) {
      setContextMenu(null);
      return;
    }
    onSelectRect(hit);
    const bounds = containerRef.current?.getBoundingClientRect();
    if (!bounds) return;
    setContextMenu({
      x: Math.min(e.clientX - bounds.left, Math.max(8, size.width - 205)),
      y: Math.min(e.clientY - bounds.top, Math.max(8, size.height - 148)),
      rect: hit,
    });
  };

  return (
    <div
      ref={containerRef}
      data-testid="disk-treemap-container"
      className="relative w-full overflow-hidden rounded-xl border border-border-subtle bg-recessed select-none"
      style={{ height }}
    >
      {rects.length === 0 ? (
        <div className="flex h-full items-center justify-center text-xs text-ink-muted">
          {tx("No Treemap data for this folder.", "Không có dữ liệu bản đồ cho thư mục này.")}
        </div>
      ) : (
        <canvas
          ref={canvasRef}
          style={{ width: size.width, height: size.height }}
          className="block cursor-pointer"
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setHoveredRect(null)}
          onClick={handleClick}
          onDoubleClick={handleDoubleClick}
          onContextMenu={handleContextMenu}
        />
      )}

      {/* Floating hover tooltip */}
      {hoveredRect && !contextMenu && (
        <div
          className="pointer-events-none absolute z-20 max-w-xs rounded-lg border border-border-strong bg-panel/95 px-2.5 py-1.5 text-[11px] shadow-xl backdrop-blur-sm"
          style={{
            left: Math.min(hoverPos.x + 12, Math.max(8, size.width - 250)),
            top: Math.max(8, hoverPos.y > size.height - 76 ? hoverPos.y - 68 : hoverPos.y + 12),
          }}
        >
          <div className="flex items-center gap-1.5 font-semibold text-ink">
            <span
              className="h-2 w-2 shrink-0 rounded-full"
              style={{
                backgroundColor:
                  (CATEGORY_PALETTE[hoveredRect.category] ?? CATEGORY_PALETTE.other)
                    .swatch,
              }}
            />
            <span className="truncate">{hoveredRect.name}</span>
            {hoveredRect.protected && (
              <LockSimple className="h-3 w-3 shrink-0 text-sunset-text" />
            )}
          </div>
          <p className="mt-0.5 truncate font-mono text-[11px] text-ink-muted">
            {hoveredRect.fullPath}
          </p>
          <div className="mt-1 flex items-center justify-between gap-3 font-mono text-[11px] tabular-nums text-ink-secondary">
            <span>{formatBytes(hoveredRect.allocatedBytes)}</span>
            <span>{hoveredRect.percentOfView.toFixed(1)}%</span>
          </div>
        </div>
      )}

      {/* Custom Kestrel right-click context menu */}
      {contextMenu && (
        <div
          role="menu"
          className="absolute z-30 w-52 rounded-xl border border-border-strong bg-panel p-1 shadow-2xl"
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="truncate border-b border-border-subtle px-2.5 py-1.5 text-[11px] font-semibold text-ink">
            {contextMenu.rect.name}
          </div>
          {contextMenu.rect.isDir && (
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onZoomFolder(contextMenu.rect);
                setContextMenu(null);
              }}
              className="mt-0.5 flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-ink transition-colors hover:bg-subtle"
            >
              <MagnifyingGlassPlus className="h-3.5 w-3.5 text-sky-text" />
              <span>{tx("Zoom Into Folder", "Mở sâu thư mục")}</span>
            </button>
          )}
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              onRevealPath(contextMenu.rect.fullPath);
              setContextMenu(null);
            }}
            className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-ink transition-colors hover:bg-subtle"
          >
            <FolderOpen className="h-3.5 w-3.5 text-ink-secondary" />
            <span>{tx("Open in File Explorer", "Mở trong File Explorer")}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              void navigator.clipboard?.writeText(contextMenu.rect.fullPath);
              setContextMenu(null);
            }}
            className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-ink transition-colors hover:bg-subtle"
          >
            <Copy className="h-3.5 w-3.5 text-ink-secondary" />
            <span>{tx("Copy Full Path", "Sao chép đường dẫn")}</span>
          </button>
          <div className="my-1 border-t border-border-subtle" />
          <button
            type="button"
            role="menuitem"
            disabled={contextMenu.rect.protected}
            onClick={() => {
              onTrashRect(contextMenu.rect);
              setContextMenu(null);
            }}
            className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-status-error transition-colors hover:bg-status-error-soft disabled:cursor-not-allowed disabled:opacity-45"
          >
            {contextMenu.rect.protected ? (
              <LockSimple className="h-3.5 w-3.5" />
            ) : (
              <Trash className="h-3.5 w-3.5" />
            )}
            <span>
              {contextMenu.rect.protected
                ? tx("Protected System Path", "Đường dẫn hệ thống được bảo vệ")
                : tx("Move to Recycle Bin", "Chuyển vào Thùng rác")}
            </span>
          </button>
        </div>
      )}
    </div>
  );
}
