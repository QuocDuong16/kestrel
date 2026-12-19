import type { CaptureTool, ResizeHandle } from "./types";

/**
 * High-contrast capture cursors.
 *
 * The native OS cursors are a single flat color, so they vanish against the dark
 * capture scrim (or against a light screenshot region). Every cursor here is drawn
 * twice on a canvas: a black halo underneath and a white core on top, so it stays
 * legible on any background.
 *
 * Cursors are rasterized to PNG data URLs because WebView2/Chromium ignores SVG
 * images inside `cursor: url(...)`. If canvas is unavailable (SSR, jsdom without a
 * 2D context) we fall back to the matching native cursor.
 */

const SIZE = 32;
const CENTER = SIZE / 2;

type DrawFn = (ctx: CanvasRenderingContext2D) => void;

const cache = new Map<string, string>();

function buildCursor(
  key: string,
  draw: DrawFn,
  hotX: number,
  hotY: number,
  fallback: string,
): string {
  const cached = cache.get(key);
  if (cached) return cached;

  let result = fallback;
  try {
    const canvas = document.createElement("canvas");
    canvas.width = SIZE;
    canvas.height = SIZE;
    const ctx = canvas.getContext("2d");
    if (ctx) {
      // Halo pass (black) then core pass (white) keeps the shape readable anywhere.
      const passes = [
        { color: "#000000", width: 4.5, alpha: 0.9 },
        { color: "#FFFFFF", width: 1.75, alpha: 1 },
      ];
      for (const pass of passes) {
        ctx.strokeStyle = pass.color;
        ctx.fillStyle = pass.color;
        ctx.lineWidth = pass.width;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.globalAlpha = pass.alpha;
        draw(ctx);
      }
      ctx.globalAlpha = 1;
      const url = canvas.toDataURL("image/png");
      if (url.startsWith("data:image/png")) {
        result = `url("${url}") ${hotX} ${hotY}, ${fallback}`;
      }
    }
  } catch {
    // Keep the native fallback cursor.
  }

  cache.set(key, result);
  return result;
}

function polyline(ctx: CanvasRenderingContext2D, points: [number, number][]) {
  ctx.beginPath();
  points.forEach(([x, y], i) => {
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.stroke();
}

function drawCrosshair(ctx: CanvasRenderingContext2D) {
  // Gap left in the center so the pixel under the pointer stays visible.
  polyline(ctx, [
    [16, 3],
    [16, 11],
  ]);
  polyline(ctx, [
    [16, 21],
    [16, 29],
  ]);
  polyline(ctx, [
    [3, 16],
    [11, 16],
  ]);
  polyline(ctx, [
    [21, 16],
    [29, 16],
  ]);
}

function drawText(ctx: CanvasRenderingContext2D) {
  polyline(ctx, [
    [16, 6],
    [16, 26],
  ]);
  polyline(ctx, [
    [11, 6],
    [21, 6],
  ]);
  polyline(ctx, [
    [11, 26],
    [21, 26],
  ]);
}

function drawMove(ctx: CanvasRenderingContext2D) {
  polyline(ctx, [
    [16, 4],
    [16, 28],
  ]);
  polyline(ctx, [
    [4, 16],
    [28, 16],
  ]);
  polyline(ctx, [
    [12, 8],
    [16, 4],
    [20, 8],
  ]);
  polyline(ctx, [
    [12, 24],
    [16, 28],
    [20, 24],
  ]);
  polyline(ctx, [
    [8, 12],
    [4, 16],
    [8, 20],
  ]);
  polyline(ctx, [
    [24, 12],
    [28, 16],
    [24, 20],
  ]);
}

function drawResizeNwSe(ctx: CanvasRenderingContext2D) {
  polyline(ctx, [
    [6, 6],
    [26, 26],
  ]);
  polyline(ctx, [
    [6, 12],
    [6, 6],
    [12, 6],
  ]);
  polyline(ctx, [
    [20, 26],
    [26, 26],
    [26, 20],
  ]);
}

function drawResizeNeSw(ctx: CanvasRenderingContext2D) {
  polyline(ctx, [
    [26, 6],
    [6, 26],
  ]);
  polyline(ctx, [
    [20, 6],
    [26, 6],
    [26, 12],
  ]);
  polyline(ctx, [
    [6, 20],
    [6, 26],
    [12, 26],
  ]);
}

function drawResizeNs(ctx: CanvasRenderingContext2D) {
  polyline(ctx, [
    [16, 6],
    [16, 26],
  ]);
  polyline(ctx, [
    [11, 11],
    [16, 6],
    [21, 11],
  ]);
  polyline(ctx, [
    [11, 21],
    [16, 26],
    [21, 21],
  ]);
}

function drawResizeEw(ctx: CanvasRenderingContext2D) {
  polyline(ctx, [
    [6, 16],
    [26, 16],
  ]);
  polyline(ctx, [
    [11, 11],
    [6, 16],
    [11, 21],
  ]);
  polyline(ctx, [
    [21, 11],
    [26, 16],
    [21, 21],
  ]);
}

function drawEyedropper(ctx: CanvasRenderingContext2D) {
  // Pipette tip points at the sampled pixel (bottom-left hotspot).
  polyline(ctx, [
    [8, 24],
    [20, 12],
  ]);
  polyline(ctx, [
    [17, 8],
    [24, 15],
  ]);
  polyline(ctx, [
    [14, 11],
    [21, 18],
  ]);
  polyline(ctx, [
    [20, 5],
    [27, 12],
  ]);
}

/**
 * Cursor for the capture canvas: tool-aware, handle-aware, always two-tone so it
 * stays visible over the dark scrim and light screenshot content alike.
 */
export function captureCursor(
  tool: CaptureTool,
  handle: ResizeHandle | null,
): string {
  if (tool === "text") {
    return buildCursor("text", drawText, CENTER, CENTER, "text");
  }
  if (tool === "eyedropper") {
    return buildCursor("eyedropper", drawEyedropper, 7, 25, "crosshair");
  }
  if (tool !== "select") {
    return buildCursor("crosshair", drawCrosshair, CENTER, CENTER, "crosshair");
  }

  switch (handle) {
    case "nw":
    case "se":
      return buildCursor("resize-nwse", drawResizeNwSe, CENTER, CENTER, "nwse-resize");
    case "ne":
    case "sw":
      return buildCursor("resize-nesw", drawResizeNeSw, CENTER, CENTER, "nesw-resize");
    case "n":
    case "s":
      return buildCursor("resize-ns", drawResizeNs, CENTER, CENTER, "ns-resize");
    case "e":
    case "w":
      return buildCursor("resize-ew", drawResizeEw, CENTER, CENTER, "ew-resize");
    case "move":
      return buildCursor("move", drawMove, CENTER, CENTER, "move");
    default:
      return buildCursor("crosshair", drawCrosshair, CENTER, CENTER, "crosshair");
  }
}
