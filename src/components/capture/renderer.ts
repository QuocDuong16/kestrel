import type { CaptureAnnotation, Point, SelectionRect } from "./types";

export function normalizeRect(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): SelectionRect {
  const x = Math.min(x1, x2);
  const y = Math.min(y1, y2);
  return {
    x,
    y,
    w: Math.abs(x2 - x1),
    h: Math.abs(y2 - y1),
  };
}

export function clampSelection(
  rect: SelectionRect,
  maxWidth: number,
  maxHeight: number,
): SelectionRect {
  const x = Math.max(0, Math.min(rect.x, maxWidth));
  const y = Math.max(0, Math.min(rect.y, maxHeight));
  const w = Math.max(0, Math.min(rect.w, maxWidth - x));
  const h = Math.max(0, Math.min(rect.h, maxHeight - y));
  return { x, y, w, h };
}

export function polygonBounds(
  points: Point[],
  maxWidth: number,
  maxHeight: number,
): SelectionRect | null {
  if (points.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const pt of points) {
    if (pt.x < minX) minX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y > maxY) maxY = pt.y;
  }
  return clampSelection(normalizeRect(minX, minY, maxX, maxY), maxWidth, maxHeight);
}

export function translatePolygon(
  points: Point[],
  dx: number,
  dy: number,
  maxWidth: number,
  maxHeight: number,
): Point[] {
  return points.map((pt) => ({
    x: Math.max(0, Math.min(pt.x + dx, maxWidth)),
    y: Math.max(0, Math.min(pt.y + dy, maxHeight)),
  }));
}

export function scalePolygon(
  points: Point[],
  from: SelectionRect,
  to: SelectionRect,
): Point[] {
  const fromW = Math.max(1, from.w);
  const fromH = Math.max(1, from.h);
  return points.map((pt) => ({
    x: to.x + ((pt.x - from.x) / fromW) * to.w,
    y: to.y + ((pt.y - from.y) / fromH) * to.h,
  }));
}

function drawSmoothStroke(
  ctx: CanvasRenderingContext2D,
  points: Point[],
  scaleX: number,
  scaleY: number,
  offsetX: number,
  offsetY: number,
) {
  if (points.length === 0) return;
  ctx.beginPath();
  const p0x = (points[0].x - offsetX) * scaleX;
  const p0y = (points[0].y - offsetY) * scaleY;
  ctx.moveTo(p0x, p0y);

  if (points.length === 1) {
    ctx.lineTo(p0x + 0.5, p0y + 0.5);
    ctx.stroke();
    return;
  }

  for (let i = 1; i < points.length - 1; i++) {
    const currX = (points[i].x - offsetX) * scaleX;
    const currY = (points[i].y - offsetY) * scaleY;
    const nextX = (points[i + 1].x - offsetX) * scaleX;
    const nextY = (points[i + 1].y - offsetY) * scaleY;
    const midX = (currX + nextX) / 2;
    const midY = (currY + nextY) / 2;
    ctx.quadraticCurveTo(currX, currY, midX, midY);
  }
  const last = points[points.length - 1];
  ctx.lineTo((last.x - offsetX) * scaleX, (last.y - offsetY) * scaleY);
  ctx.stroke();
}

function drawArrow(
  ctx: CanvasRenderingContext2D,
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  strokeWidth: number,
  color: string,
) {
  const dx = endX - startX;
  const dy = endY - startY;
  const len = Math.hypot(dx, dy);
  if (len < 2) return;

  const angle = Math.atan2(dy, dx);
  const headLen = Math.max(12, strokeWidth * 3.8);
  const headAngle = Math.PI / 7;

  // Shorten shaft slightly so it meets the arrowhead cleanly without protruding past the tip.
  const shaftEndX = endX - Math.cos(angle) * (headLen * 0.65);
  const shaftEndY = endY - Math.sin(angle) * (headLen * 0.65);

  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = strokeWidth;
  ctx.lineCap = "round";

  ctx.beginPath();
  ctx.moveTo(startX, startY);
  ctx.lineTo(shaftEndX, shaftEndY);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(endX, endY);
  ctx.lineTo(
    endX - headLen * Math.cos(angle - headAngle),
    endY - headLen * Math.sin(angle - headAngle),
  );
  ctx.lineTo(
    endX - headLen * Math.cos(angle + headAngle),
    endY - headLen * Math.sin(angle + headAngle),
  );
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawMosaicBlur(
  ctx: CanvasRenderingContext2D,
  sourceImage: CanvasImageSource | null,
  srcX: number,
  srcY: number,
  srcW: number,
  srcH: number,
  dstX: number,
  dstY: number,
  dstW: number,
  dstH: number,
  blockSize: number,
) {
  if (dstW < 2 || dstH < 2) return;
  if (!sourceImage) {
    // Graceful fallback in headless test environments without a decoded bitmap.
    ctx.save();
    ctx.fillStyle = "rgba(18, 19, 30, 0.85)";
    ctx.fillRect(dstX, dstY, dstW, dstH);
    ctx.restore();
    return;
  }

  const smallW = Math.max(1, Math.round(dstW / Math.max(6, blockSize)));
  const smallH = Math.max(1, Math.round(dstH / Math.max(6, blockSize)));

  const tmp = document.createElement("canvas");
  tmp.width = smallW;
  tmp.height = smallH;
  const tmpCtx = tmp.getContext("2d");
  if (!tmpCtx) return;

  tmpCtx.imageSmoothingEnabled = true;
  tmpCtx.drawImage(sourceImage, srcX, srcY, srcW, srcH, 0, 0, smallW, smallH);

  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(tmp, 0, 0, smallW, smallH, dstX, dstY, dstW, dstH);
  ctx.restore();
}

/**
 * Renders vector annotations (Pen, Highlight, Arrow, Box, Mosaic Blur, Text) onto `ctx`.
 * Used identically for live overlay preview (offset = 0, scale = 1) and native-resolution export.
 */
export function drawAnnotations(
  ctx: CanvasRenderingContext2D,
  sourceImage: HTMLImageElement | null,
  annotations: CaptureAnnotation[],
  opts: {
    offsetX: number;
    offsetY: number;
    scaleX: number;
    scaleY: number;
    imgToDisplayScaleX: number;
    imgToDisplayScaleY: number;
  },
) {
  const {
    offsetX,
    offsetY,
    scaleX,
    scaleY,
    imgToDisplayScaleX,
    imgToDisplayScaleY,
  } = opts;
  const strokeScale = (scaleX + scaleY) * 0.5;

  for (const ann of annotations) {
    ctx.save();

    if (ann.kind === "blur") {
      const r = normalizeRect(ann.start.x, ann.start.y, ann.end.x, ann.end.y);
      const dstX = (r.x - offsetX) * scaleX;
      const dstY = (r.y - offsetY) * scaleY;
      const dstW = r.w * scaleX;
      const dstH = r.h * scaleY;

      const srcX = r.x * imgToDisplayScaleX;
      const srcY = r.y * imgToDisplayScaleY;
      const srcW = r.w * imgToDisplayScaleX;
      const srcH = r.h * imgToDisplayScaleY;

      const blockSize = Math.max(8, Math.round(ann.strokeWidth * 3.2 * strokeScale));
      drawMosaicBlur(
        ctx,
        sourceImage,
        srcX,
        srcY,
        srcW,
        srcH,
        dstX,
        dstY,
        dstW,
        dstH,
        blockSize,
      );
      ctx.restore();
      continue;
    }

    if (ann.kind === "pen" || ann.kind === "highlight") {
      ctx.strokeStyle = ann.color;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      if (ann.kind === "highlight") {
        ctx.globalAlpha = 0.36;
        ctx.lineWidth = ann.strokeWidth * 3.8 * strokeScale;
      } else {
        ctx.lineWidth = ann.strokeWidth * strokeScale;
      }
      drawSmoothStroke(ctx, ann.points, scaleX, scaleY, offsetX, offsetY);
      ctx.restore();
      continue;
    }

    if (ann.kind === "arrow") {
      const sx = (ann.start.x - offsetX) * scaleX;
      const sy = (ann.start.y - offsetY) * scaleY;
      const ex = (ann.end.x - offsetX) * scaleX;
      const ey = (ann.end.y - offsetY) * scaleY;
      drawArrow(ctx, sx, sy, ex, ey, ann.strokeWidth * strokeScale, ann.color);
      ctx.restore();
      continue;
    }

    if (ann.kind === "rect") {
      const r = normalizeRect(ann.start.x, ann.start.y, ann.end.x, ann.end.y);
      const x = (r.x - offsetX) * scaleX;
      const y = (r.y - offsetY) * scaleY;
      const w = r.w * scaleX;
      const h = r.h * scaleY;
      ctx.strokeStyle = ann.color;
      ctx.lineWidth = ann.strokeWidth * strokeScale;
      ctx.lineJoin = "round";
      ctx.beginPath();
      if (typeof ctx.roundRect === "function") {
        ctx.roundRect(x, y, w, h, Math.min(6 * strokeScale, w / 4, h / 4));
      } else {
        ctx.rect(x, y, w, h);
      }
      ctx.stroke();
      ctx.restore();
      continue;
    }

    if (ann.kind === "text" && ann.text.trim().length > 0) {
      const x = (ann.position.x - offsetX) * scaleX;
      const y = (ann.position.y - offsetY) * scaleY;
      const sizePx = Math.max(12, Math.round(ann.fontSize * strokeScale));
      ctx.font = `600 ${sizePx}px "Be Vietnam Pro", "Segoe UI", sans-serif`;
      ctx.textBaseline = "top";
      ctx.lineWidth = Math.max(2, Math.round(sizePx * 0.14));
      ctx.strokeStyle =
        ann.color.toUpperCase() === "#1E1D3A"
          ? "rgba(255, 255, 255, 0.85)"
          : "rgba(15, 16, 28, 0.78)";
      ctx.fillStyle = ann.color;
      const lines = ann.text.split("\n");
      lines.forEach((line, idx) => {
        const lineY = y + idx * (sizePx * 1.25);
        ctx.strokeText(line, x, lineY);
        ctx.fillText(line, x, lineY);
      });
      ctx.restore();
    }
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export interface ExportedCapturePayload {
  width: number;
  height: number;
  rgbaBase64: string;
  pngBase64: string;
}

/**
 * Composites the selected region and all vector annotations at full native screen resolution
 * and produces both raw RGBA (for Windows `CF_DIB`) and PNG bytes (for PNG Clipboard / Save / Shelf).
 */
export function exportAnnotatedSelection(
  sourceImage: HTMLImageElement | null,
  selection: SelectionRect,
  annotations: CaptureAnnotation[],
  displayWidth: number,
  displayHeight: number,
  nativeWidth: number,
  nativeHeight: number,
  clipPolygon?: Point[] | null,
): ExportedCapturePayload {
  const safeDisplayW = Math.max(1, displayWidth);
  const safeDisplayH = Math.max(1, displayHeight);
  const scaleX = nativeWidth / safeDisplayW;
  const scaleY = nativeHeight / safeDisplayH;

  const outWidth = Math.max(1, Math.round(selection.w * scaleX));
  const outHeight = Math.max(1, Math.round(selection.h * scaleY));

  const canvas = document.createElement("canvas");
  canvas.width = outWidth;
  canvas.height = outHeight;
  const ctx = canvas.getContext("2d");

  if (!ctx) {
    return {
      width: outWidth,
      height: outHeight,
      rgbaBase64: "",
      pngBase64: "",
    };
  }

  const hasClipPolygon = Array.isArray(clipPolygon) && clipPolygon.length >= 3;
  ctx.save();
  if (hasClipPolygon) {
    ctx.beginPath();
    const first = clipPolygon[0];
    ctx.moveTo((first.x - selection.x) * scaleX, (first.y - selection.y) * scaleY);
    for (let i = 1; i < clipPolygon.length; i++) {
      const pt = clipPolygon[i];
      ctx.lineTo((pt.x - selection.x) * scaleX, (pt.y - selection.y) * scaleY);
    }
    ctx.closePath();
    ctx.clip();
  }

  if (sourceImage) {
    ctx.drawImage(
      sourceImage,
      selection.x * scaleX,
      selection.y * scaleY,
      selection.w * scaleX,
      selection.h * scaleY,
      0,
      0,
      outWidth,
      outHeight,
    );
  } else {
    ctx.fillStyle = "#181928";
    ctx.fillRect(0, 0, outWidth, outHeight);
  }

  drawAnnotations(ctx, sourceImage, annotations, {
    offsetX: selection.x,
    offsetY: selection.y,
    scaleX,
    scaleY,
    imgToDisplayScaleX: scaleX,
    imgToDisplayScaleY: scaleY,
  });

  ctx.restore();

  const imgData = ctx.getImageData(0, 0, outWidth, outHeight);
  const rgbaBase64 = bytesToBase64(new Uint8Array(imgData.data.buffer));
  const pngDataUrl = canvas.toDataURL("image/png");
  const pngBase64 = pngDataUrl.includes(",")
    ? pngDataUrl.split(",")[1]
    : pngDataUrl;

  return {
    width: outWidth,
    height: outHeight,
    rgbaBase64,
    pngBase64,
  };
}
