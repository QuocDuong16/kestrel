import { AppWindow, Lasso, Monitor, Selection } from "@phosphor-icons/react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";

import { useI18n } from "../../lib/i18n";
import {
  cancelScreenCapture,
  copyCaptureColor,
  copyCaptureToClipboard,
  decodeCaptureQr,
  getActiveCaptureFrame,
  getCaptureFrameBytes,
  ocrCaptureRegion,
  pinCaptureToScreen,
  revealCaptureOverlay,
  saveCapturePng,
  saveCapturePngAs,
  sendCaptureToShelf,
  startRegionRecording,
  type CaptureFrameMeta,
  type RecordingFormat,
} from "../../lib/tauri";
import { CaptureContextMenu } from "./CaptureContextMenu";
import { CaptureToolbar } from "./CaptureToolbar";
import { captureCursor } from "./cursors";
import { EyedropperLoupe, type SampledPixelPatch } from "./EyedropperLoupe";
import {
  clampSelection,
  drawAnnotations,
  exportAnnotatedSelection,
  normalizeRect,
  polygonBounds,
  scalePolygon,
  translatePolygon,
} from "./renderer";
import {
  CAPTURE_COLORS,
  STROKE_PRESETS,
  type CaptureAnnotation,
  type CaptureMode,
  type CaptureTool,
  type Point,
  type ResizeHandle,
  type SelectionRect,
} from "./types";

const MIN_SELECTION_PX = 8;
const HANDLE_HIT_PX = 10;
const FREEFORM_MIN_POINT_DIST = 3;

const CAPTURE_MODES: {
  id: CaptureMode;
  label: string;
  labelVi: string;
  shortcut: string;
  Icon: typeof Selection;
}[] = [
  {
    id: "rectangle",
    label: "Rectangle",
    labelVi: "Khung chữ nhật",
    shortcut: "1",
    Icon: Selection,
  },
  {
    id: "window",
    label: "Window",
    labelVi: "Cửa sổ",
    shortcut: "2",
    Icon: AppWindow,
  },
  {
    id: "fullscreen",
    label: "Fullscreen",
    labelVi: "Toàn màn hình",
    shortcut: "3",
    Icon: Monitor,
  },
  {
    id: "freeform",
    label: "Freeform",
    labelVi: "Vẽ tự do",
    shortcut: "4",
    Icon: Lasso,
  },
];

interface DragSession {
  mode:
    | "create-selection"
    | "create-freeform"
    | "resize-selection"
    | "draw-annotation";
  handle?: ResizeHandle;
  origin: Point;
  initialRect?: SelectionRect;
  initialPolygon?: Point[];
  draftAnnotation?: CaptureAnnotation;
}

interface HoveredWindowHighlight {
  rect: SelectionRect;
  title: string;
}

function tracePolygonPath(ctx: CanvasRenderingContext2D, points: Point[]) {
  if (points.length === 0) return;
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) {
    ctx.lineTo(points[i].x, points[i].y);
  }
}

interface PendingTextEditor {
  x: number;
  y: number;
  value: string;
  openedAt: number;
}

function hitTestHandle(pt: Point, rect: SelectionRect): ResizeHandle | null {
  const handles: { id: ResizeHandle; x: number; y: number }[] = [
    { id: "nw", x: rect.x, y: rect.y },
    { id: "n", x: rect.x + rect.w / 2, y: rect.y },
    { id: "ne", x: rect.x + rect.w, y: rect.y },
    { id: "e", x: rect.x + rect.w, y: rect.y + rect.h / 2 },
    { id: "se", x: rect.x + rect.w, y: rect.y + rect.h },
    { id: "s", x: rect.x + rect.w / 2, y: rect.y + rect.h },
    { id: "sw", x: rect.x, y: rect.y + rect.h },
    { id: "w", x: rect.x, y: rect.y + rect.h / 2 },
  ];

  for (const h of handles) {
    if (
      Math.abs(pt.x - h.x) <= HANDLE_HIT_PX &&
      Math.abs(pt.y - h.y) <= HANDLE_HIT_PX
    ) {
      return h.id;
    }
  }

  if (
    pt.x >= rect.x &&
    pt.x <= rect.x + rect.w &&
    pt.y >= rect.y &&
    pt.y <= rect.y + rect.h
  ) {
    return "move";
  }

  return null;
}

function applyResize(
  initial: SelectionRect,
  handle: ResizeHandle,
  dx: number,
  dy: number,
  maxW: number,
  maxH: number,
): SelectionRect {
  if (handle === "move") {
    const nextX = Math.max(0, Math.min(initial.x + dx, maxW - initial.w));
    const nextY = Math.max(0, Math.min(initial.y + dy, maxH - initial.h));
    return { x: nextX, y: nextY, w: initial.w, h: initial.h };
  }

  let left = initial.x;
  let top = initial.y;
  let right = initial.x + initial.w;
  let bottom = initial.y + initial.h;

  if (handle.includes("w")) left += dx;
  if (handle.includes("e")) right += dx;
  if (handle.includes("n")) top += dy;
  if (handle.includes("s")) bottom += dy;

  return clampSelection(normalizeRect(left, top, right, bottom), maxW, maxH);
}

export function ScreenshotOverlay() {
  const { tx } = useI18n();
  const [frameMeta, setFrameMeta] = useState<CaptureFrameMeta | null>(null);
  const [frameSrc, setFrameSrc] = useState<string | null>(null);
  const [viewport, setViewport] = useState(() => ({
    w: typeof window !== "undefined" ? window.innerWidth : 1280,
    h: typeof window !== "undefined" ? window.innerHeight : 720,
  }));
  const [captureMode, setCaptureMode] = useState<CaptureMode>("rectangle");
  const [selection, setSelection] = useState<SelectionRect | null>(null);
  const [freeformPath, setFreeformPath] = useState<Point[] | null>(null);
  const [isDraggingSelection, setIsDraggingSelection] = useState(false);
  const [activeTool, setActiveTool] = useState<CaptureTool>("select");
  const [activeColor, setActiveColor] = useState<string>(CAPTURE_COLORS[0].hex);
  const [strokeWidth, setStrokeWidth] = useState<number>(STROKE_PRESETS[1].width);
  const [fontSize, setFontSize] = useState<number>(STROKE_PRESETS[1].fontSize);
  const [annotations, setAnnotations] = useState<CaptureAnnotation[]>([]);
  const [redoStack, setRedoStack] = useState<CaptureAnnotation[]>([]);
  const [pendingText, setPendingText] = useState<PendingTextEditor | null>(null);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number } | null>(
    null,
  );
  const [hoverHandle, setHoverHandle] = useState<ResizeHandle | null>(null);
  const [busyAction, setBusyAction] = useState<
    "copy" | "save" | "save-as" | "shelf" | "ocr" | "pin" | "qr" | "record" | null
  >(null);
  const [recordFormat, setRecordFormat] = useState<RecordingFormat>("mp4");
  const [eyedropperSample, setEyedropperSample] =
    useState<SampledPixelPatch | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [imageReady, setImageReady] = useState(false);

  const overlayRootRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const samplerCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const dragRef = useRef<DragSession | null>(null);
  const textInputRef = useRef<HTMLTextAreaElement | null>(null);
  const dimBadgeRef = useRef<HTMLDivElement | null>(null);
  const revealedRef = useRef(false);

  // Live refs for zero-React-rerender 120/144fps canvas painting during drag.
  const liveSelectionRef = useRef<SelectionRect | null>(null);
  const liveFreeformRef = useRef<Point[] | null>(null);
  const hoveredWindowRef = useRef<HoveredWindowHighlight | null>(null);
  const isDraggingRef = useRef(false);
  const liveDraftRef = useRef<CaptureAnnotation | null>(null);
  const annotationsRef = useRef<CaptureAnnotation[]>([]);
  const activeToolRef = useRef<CaptureTool>("select");
  const captureModeRef = useRef<CaptureMode>("rectangle");
  const frameMetaRef = useRef<CaptureFrameMeta | null>(null);
  const viewportRef = useRef(viewport);
  const rafIdRef = useRef<number | null>(null);

  useEffect(() => {
    annotationsRef.current = annotations;
  }, [annotations]);

  useEffect(() => {
    activeToolRef.current = activeTool;
  }, [activeTool]);

  useEffect(() => {
    captureModeRef.current = captureMode;
  }, [captureMode]);

  useEffect(() => {
    frameMetaRef.current = frameMeta;
  }, [frameMeta]);

  useEffect(() => {
    viewportRef.current = viewport;
  }, [viewport]);

  useEffect(() => {
    liveSelectionRef.current = selection;
  }, [selection]);

  useEffect(() => {
    liveFreeformRef.current = freeformPath;
  }, [freeformPath]);

  useEffect(() => {
    isDraggingRef.current = isDraggingSelection;
  }, [isDraggingSelection]);

  useEffect(() => {
    const onResize = () => {
      setViewport({ w: window.innerWidth, h: window.innerHeight });
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Size the overlay canvas ONLY when viewport changes (never on mousemove!) to avoid
  // reallocating a multi-megabyte GPU backing store on every pixel of drag.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    canvas.width = Math.round(viewport.w * dpr);
    canvas.height = Math.round(viewport.h * dpr);
  }, [viewport]);

  /**
   * Imperative 144fps overlay painter: draws ONLY the 4 dark scrim strips around the selection,
   * clipped vector annotations, crisp border, and resize handles — ZERO full-screen bitmap blits!
   */
  const paintOverlay = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const { w: vw, h: vh } = viewportRef.current;
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const sel = liveSelectionRef.current;
    const poly = liveFreeformRef.current;
    const hoveredWin = hoveredWindowRef.current;
    const draft = liveDraftRef.current;
    const anns = annotationsRef.current;
    const tool = activeToolRef.current;
    const mode = captureModeRef.current;
    const meta = frameMetaRef.current;
    const img = imageRef.current;
    const nativeW = meta?.width ?? vw;
    const nativeH = meta?.height ?? vh;
    const hasFreeform = poly !== null && poly.length >= 2;
    const hasSel = sel !== null && sel.w >= 2 && sel.h >= 2;

    const drawResizeHandles = (rect: SelectionRect) => {
      if (tool !== "select") return;
      const pts: Point[] = [
        { x: rect.x, y: rect.y },
        { x: rect.x + rect.w / 2, y: rect.y },
        { x: rect.x + rect.w, y: rect.y },
        { x: rect.x + rect.w, y: rect.y + rect.h / 2 },
        { x: rect.x + rect.w, y: rect.y + rect.h },
        { x: rect.x + rect.w / 2, y: rect.y + rect.h },
        { x: rect.x, y: rect.y + rect.h },
        { x: rect.x, y: rect.y + rect.h / 2 },
      ];
      for (const pt of pts) {
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 4, 0, Math.PI * 2);
        ctx.fillStyle = "#8DB9F0";
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = "#FFFFFF";
        ctx.stroke();
      }
    };

    const syncDimBadge = (rect: SelectionRect, titlePrefix?: string) => {
      const badge = dimBadgeRef.current;
      if (!badge) return;
      const dispW = Math.max(1, Math.round((rect.w * nativeW) / Math.max(1, vw)));
      const dispH = Math.max(1, Math.round((rect.h * nativeH) / Math.max(1, vh)));
      const label = titlePrefix
        ? `${titlePrefix} · ${dispW} × ${dispH}`
        : `${dispW} × ${dispH}`;
      badge.textContent = label;
      const visible = rect.w >= MIN_SELECTION_PX && rect.h >= MIN_SELECTION_PX;
      badge.style.display = visible ? "block" : "none";
      const maxBadgeLeft = Math.max(8, vw - (titlePrefix ? 260 : 110));
      badge.style.left = `${Math.max(8, Math.min(rect.x, maxBadgeLeft))}px`;
      badge.style.top = `${rect.y >= 34 ? rect.y - 28 : rect.y + 8}px`;
    };

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, vw, vh);

    ctx.fillStyle =
      tool === "eyedropper" ? "rgba(10, 11, 22, 0.08)" : "rgba(10, 11, 22, 0.48)";

    if (hasFreeform) {
      if (poly.length >= 3) {
        ctx.beginPath();
        ctx.rect(0, 0, vw, vh);
        tracePolygonPath(ctx, poly);
        ctx.closePath();
        ctx.fill("evenodd");
      } else {
        ctx.fillRect(0, 0, vw, vh);
      }

      // Render vector annotations clipped cleanly inside the freeform polygon.
      const totalAnns = draft ? [...anns, draft] : anns;
      if (totalAnns.length > 0 && poly.length >= 3) {
        ctx.save();
        ctx.beginPath();
        tracePolygonPath(ctx, poly);
        ctx.closePath();
        ctx.clip();
        drawAnnotations(ctx, img, totalAnns, {
          offsetX: 0,
          offsetY: 0,
          scaleX: 1,
          scaleY: 1,
          imgToDisplayScaleX: nativeW / Math.max(1, vw),
          imgToDisplayScaleY: nativeH / Math.max(1, vh),
        });
        ctx.restore();
      }

      // Crisp Sky Blue lasso contour.
      ctx.beginPath();
      tracePolygonPath(ctx, poly);
      if (poly.length >= 3 && !isDraggingRef.current) {
        ctx.closePath();
      }
      ctx.strokeStyle = "#8DB9F0";
      ctx.lineWidth = 2;
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      ctx.stroke();

      // Subtle dashed closing line while actively drawing.
      if (poly.length >= 3 && isDraggingRef.current) {
        ctx.save();
        ctx.setLineDash([5, 5]);
        ctx.strokeStyle = "rgba(141, 185, 240, 0.65)";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(poly[poly.length - 1].x, poly[poly.length - 1].y);
        ctx.lineTo(poly[0].x, poly[0].y);
        ctx.stroke();
        ctx.restore();
      }

      if (hasSel && !isDraggingRef.current) {
        ctx.save();
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = "rgba(141, 185, 240, 0.45)";
        ctx.lineWidth = 1;
        ctx.strokeRect(
          sel.x + 0.5,
          sel.y + 0.5,
          Math.max(0, sel.w - 1),
          Math.max(0, sel.h - 1),
        );
        ctx.restore();
        drawResizeHandles(sel);
      }

      if (hasSel) {
        syncDimBadge(sel);
      } else if (dimBadgeRef.current) {
        dimBadgeRef.current.style.display = "none";
      }
    } else if (!hasSel && mode === "window" && hoveredWin) {
      const hr = hoveredWin.rect;
      const sx = Math.max(0, hr.x);
      const sy = Math.max(0, hr.y);
      const sr = Math.min(vw, hr.x + hr.w);
      const sb = Math.min(vh, hr.y + hr.h);

      if (sy > 0) ctx.fillRect(0, 0, vw, sy);
      if (sb < vh) ctx.fillRect(0, sb, vw, vh - sb);
      if (sx > 0) ctx.fillRect(0, sy, sx, Math.max(0, sb - sy));
      if (sr < vw) ctx.fillRect(sr, sy, vw - sr, Math.max(0, sb - sy));

      ctx.strokeStyle = "#8DB9F0";
      ctx.lineWidth = 2;
      ctx.strokeRect(
        hr.x + 1,
        hr.y + 1,
        Math.max(0, hr.w - 2),
        Math.max(0, hr.h - 2),
      );
      syncDimBadge(hr, hoveredWin.title || undefined);
    } else if (!hasSel) {
      ctx.fillRect(0, 0, vw, vh);
      if (dimBadgeRef.current) {
        dimBadgeRef.current.style.display = "none";
      }
    } else {
      // Paint 4 lightweight scrim rectangles around the selection so the static frozen
      // desktop image underneath shines through at 100% sharpness with 0 drawImage cost!
      const sx = Math.max(0, sel.x);
      const sy = Math.max(0, sel.y);
      const sr = Math.min(vw, sel.x + sel.w);
      const sb = Math.min(vh, sel.y + sel.h);

      if (sy > 0) ctx.fillRect(0, 0, vw, sy); // Top strip
      if (sb < vh) ctx.fillRect(0, sb, vw, vh - sb); // Bottom strip
      if (sx > 0) ctx.fillRect(0, sy, sx, Math.max(0, sb - sy)); // Left strip
      if (sr < vw) ctx.fillRect(sr, sy, vw - sr, Math.max(0, sb - sy)); // Right strip

      // Render vector annotations clipped cleanly inside selection.
      const totalAnns = draft ? [...anns, draft] : anns;
      if (totalAnns.length > 0) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(sel.x, sel.y, sel.w, sel.h);
        ctx.clip();
        drawAnnotations(ctx, img, totalAnns, {
          offsetX: 0,
          offsetY: 0,
          scaleX: 1,
          scaleY: 1,
          imgToDisplayScaleX: nativeW / Math.max(1, vw),
          imgToDisplayScaleY: nativeH / Math.max(1, vh),
        });
        ctx.restore();
      }

      // Crisp Sky Blue border around the selection.
      ctx.strokeStyle = "#8DB9F0";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(
        sel.x + 0.5,
        sel.y + 0.5,
        Math.max(0, sel.w - 1),
        Math.max(0, sel.h - 1),
      );

      drawResizeHandles(sel);
      syncDimBadge(sel);
    }

    ctx.restore();
  }, []);

  const schedulePaint = useCallback(() => {
    if (rafIdRef.current !== null) return;
    rafIdRef.current = window.requestAnimationFrame(() => {
      rafIdRef.current = null;
      paintOverlay();
    });
  }, [paintOverlay]);

  useEffect(() => {
    return () => {
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
      }
    };
  }, []);

  // Repaint whenever committed React state changes (tool, annotations, viewport, selection).
  useEffect(() => {
    paintOverlay();
    if (imageReady && !revealedRef.current) {
      revealedRef.current = true;
      // Chromium/WebView2 throttles `requestAnimationFrame` on hidden (`visible: false`) windows,
      // so using nested rAF here would stall until Rust's fallback timer or a manual click.
      // Reveal on a short macrotask right after React commits + synchronous `paintOverlay()`,
      // then focus the overlay container so drag/Esc/shortcuts work on the very first input.
      window.setTimeout(() => {
        paintOverlay();
        void revealCaptureOverlay().then(() => {
          window.focus();
          overlayRootRef.current?.focus({ preventScroll: true });
        });
      }, 16);
    }
  }, [activeTool, annotations, frameMeta, imageReady, paintOverlay, selection, viewport]);

  // Load frozen capture frame immediately using injected `__KESTREL_CAPTURE_META__` (zero IPC
  // wait) + zero-copy loopback `<img>` streaming, falling back to binary IPC `getCaptureFrameBytes`.
  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;

    const loadImageFromUrl = (src: string, onFail?: () => void) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        const finalize = () => {
          if (!active) return;
          imageRef.current = img;
          setFrameSrc(src);
          setImageReady(true);
        };
        if (typeof img.decode === "function") {
          void img.decode().catch(() => undefined).finally(finalize);
        } else {
          finalize();
        }
      };
      img.onerror = () => {
        if (!active) return;
        if (onFail) {
          onFail();
        } else {
          setErrorBanner("Failed to decode captured desktop frame.");
          setImageReady(true);
        }
      };
      img.src = src;
    };

    const loadViaBinaryIpc = async () => {
      const rawBytes = await getCaptureFrameBytes().catch(() => null);
      if (!active) return;
      if (rawBytes && rawBytes.byteLength > 54) {
        const blob = new Blob([rawBytes], { type: "image/bmp" });
        objectUrl = URL.createObjectURL(blob);
        loadImageFromUrl(objectUrl);
      } else {
        setImageReady(true);
      }
    };

    void (async () => {
      try {
        const meta =
          window.__KESTREL_CAPTURE_META__ ?? (await getActiveCaptureFrame());
        if (!active || !meta) {
          if (active) setImageReady(true);
          return;
        }
        setFrameMeta(meta);

        if (meta.frameUrl) {
          loadImageFromUrl(meta.frameUrl, () => {
            void loadViaBinaryIpc();
          });
          return;
        }

        await loadViaBinaryIpc();
      } catch {
        if (active) setImageReady(true);
      }
    })();

    return () => {
      active = false;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, []);

  // Focus the inline text input reliably on mount (after mouseup finishes).
  useEffect(() => {
    if (!pendingText) return;
    const focusNow = () => {
      textInputRef.current?.focus();
    };
    focusNow();
    const raf = window.requestAnimationFrame(focusNow);
    return () => window.cancelAnimationFrame(raf);
  }, [pendingText?.openedAt]); // eslint-disable-line react-hooks/exhaustive-deps

  const commitPendingText = useCallback(
    (force = false) => {
      if (!pendingText) return;
      if (!force && Date.now() - pendingText.openedAt < 180) {
        // Ignore spurious focus bounce right as the user releases the mouse button.
        textInputRef.current?.focus();
        return;
      }
      const normalized = pendingText.value.replace(/\r\n/g, "\n");
      const trimmed = normalized.trim();
      if (trimmed.length > 0) {
        const cleaned = normalized.replace(/^\n+|\n+$/g, "");
        const next: CaptureAnnotation = {
          id: `txt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          kind: "text",
          color: activeColor,
          strokeWidth,
          position: { x: pendingText.x, y: pendingText.y },
          text: cleaned,
          fontSize,
        };
        setAnnotations((prev) => [...prev, next]);
        setRedoStack([]);
      }
      setPendingText(null);
    },
    [activeColor, fontSize, pendingText, strokeWidth],
  );

  const buildExport = useCallback(
    (extraTextAnnotation?: CaptureAnnotation) => {
      const sel = liveSelectionRef.current ?? selection;
      if (!sel || sel.w < MIN_SELECTION_PX || sel.h < MIN_SELECTION_PX) {
        return null;
      }
      const nativeW = frameMeta?.width ?? viewport.w;
      const nativeH = frameMeta?.height ?? viewport.h;
      const finalAnns = extraTextAnnotation
        ? [...annotations, extraTextAnnotation]
        : annotations;
      const clipPoly = liveFreeformRef.current ?? freeformPath;
      return exportAnnotatedSelection(
        imageRef.current,
        sel,
        finalAnns,
        viewport.w,
        viewport.h,
        nativeW,
        nativeH,
        clipPoly,
      );
    },
    [annotations, frameMeta, freeformPath, selection, viewport],
  );

  const flushPendingTextForExport = useCallback((): CaptureAnnotation | undefined => {
    if (!pendingText) return undefined;
    const normalized = pendingText.value.replace(/\r\n/g, "\n");
    const trimmed = normalized.trim();
    setPendingText(null);
    if (!trimmed) return undefined;
    const cleaned = normalized.replace(/^\n+|\n+$/g, "");
    const next: CaptureAnnotation = {
      id: `txt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      kind: "text",
      color: activeColor,
      strokeWidth,
      position: { x: pendingText.x, y: pendingText.y },
      text: cleaned,
      fontSize,
    };
    setAnnotations((prev) => [...prev, next]);
    return next;
  }, [activeColor, fontSize, pendingText, strokeWidth]);

  const handleCopy = useCallback(async () => {
    const extra = flushPendingTextForExport();
    const exported = buildExport(extra);
    if (!exported) return;
    setBusyAction("copy");
    setErrorBanner(null);
    try {
      await copyCaptureToClipboard(
        exported.width,
        exported.height,
        exported.rgbaBase64,
        exported.pngBase64,
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
      setBusyAction(null);
    }
  }, [buildExport, flushPendingTextForExport]);

  const handleSave = useCallback(async () => {
    const extra = flushPendingTextForExport();
    const exported = buildExport(extra);
    if (!exported) return;
    setBusyAction("save");
    setErrorBanner(null);
    try {
      await saveCapturePng(exported.width, exported.height, exported.pngBase64);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
      setBusyAction(null);
    }
  }, [buildExport, flushPendingTextForExport]);

  const handleSaveAs = useCallback(async () => {
    const extra = flushPendingTextForExport();
    const exported = buildExport(extra);
    if (!exported) return;
    setBusyAction("save-as");
    setErrorBanner(null);
    try {
      const res = await saveCapturePngAs(
        exported.width,
        exported.height,
        exported.pngBase64,
      );
      if (!res) {
        setBusyAction(null);
      }
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
      setBusyAction(null);
    }
  }, [buildExport, flushPendingTextForExport]);

  const handleSendToShelf = useCallback(async () => {
    const extra = flushPendingTextForExport();
    const exported = buildExport(extra);
    if (!exported) return;
    setBusyAction("shelf");
    setErrorBanner(null);
    try {
      await sendCaptureToShelf(
        exported.width,
        exported.height,
        exported.pngBase64,
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
      setBusyAction(null);
    }
  }, [buildExport, flushPendingTextForExport]);

  const handleOcr = useCallback(async () => {
    const extra = flushPendingTextForExport();
    const exported = buildExport(extra);
    if (!exported) return;
    setBusyAction("ocr");
    setErrorBanner(null);
    try {
      await ocrCaptureRegion(
        exported.width,
        exported.height,
        exported.rgbaBase64,
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
      setBusyAction(null);
    }
  }, [buildExport, flushPendingTextForExport]);

  const handlePin = useCallback(async () => {
    const extra = flushPendingTextForExport();
    const sel = liveSelectionRef.current ?? selection;
    const exported = buildExport(extra);
    if (!exported || !sel) return;
    setBusyAction("pin");
    setErrorBanner(null);
    try {
      const nativeW = frameMeta?.width ?? viewport.w;
      const nativeH = frameMeta?.height ?? viewport.h;
      const scaleX = viewport.w > 0 ? nativeW / viewport.w : 1;
      const scaleY = viewport.h > 0 ? nativeH / viewport.h : 1;
      const relX = Math.round(sel.x * scaleX);
      const relY = Math.round(sel.y * scaleY);
      await pinCaptureToScreen(
        relX,
        relY,
        exported.width,
        exported.height,
        exported.rgbaBase64,
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
      setBusyAction(null);
    }
  }, [buildExport, flushPendingTextForExport, frameMeta, selection, viewport]);

  const handleDecodeQr = useCallback(async () => {
    const extra = flushPendingTextForExport();
    const exported = buildExport(extra);
    if (!exported) return;
    setBusyAction("qr");
    setErrorBanner(null);
    try {
      await decodeCaptureQr(
        exported.width,
        exported.height,
        exported.rgbaBase64,
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
      setBusyAction(null);
    }
  }, [buildExport, flushPendingTextForExport]);

  const handleStartRecord = useCallback(async () => {
    const sel = liveSelectionRef.current ?? selection;
    if (!sel) return;
    setBusyAction("record");
    setErrorBanner(null);
    try {
      const nativeW = frameMeta?.width ?? viewport.w;
      const nativeH = frameMeta?.height ?? viewport.h;
      const scaleX = viewport.w > 0 ? nativeW / viewport.w : 1;
      const scaleY = viewport.h > 0 ? nativeH / viewport.h : 1;
      const relX = Math.round(sel.x * scaleX);
      const relY = Math.round(sel.y * scaleY);
      const recW = Math.max(16, Math.round(sel.w * scaleX));
      const recH = Math.max(16, Math.round(sel.h * scaleY));
      await startRegionRecording(relX, relY, recW, recH, recordFormat);
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      setErrorBanner(raw.replace(/^FFMPEG_MISSING:\s*/i, ""));
      setBusyAction(null);
    }
  }, [frameMeta, recordFormat, selection, viewport]);

  const samplePixelAt = useCallback(
    (clientX: number, clientY: number): SampledPixelPatch | null => {
      const img = imageRef.current;
      if (!img || !img.naturalWidth || !img.naturalHeight) return null;
      const vw = Math.max(1, viewportRef.current.w);
      const vh = Math.max(1, viewportRef.current.h);
      const imgX = Math.max(
        0,
        Math.min(img.naturalWidth - 1, Math.floor((clientX * img.naturalWidth) / vw)),
      );
      const imgY = Math.max(
        0,
        Math.min(img.naturalHeight - 1, Math.floor((clientY * img.naturalHeight) / vh)),
      );

      let sampler = samplerCanvasRef.current;
      if (!sampler) {
        sampler = document.createElement("canvas");
        sampler.width = 11;
        sampler.height = 11;
        samplerCanvasRef.current = sampler;
      }
      const sctx = sampler.getContext("2d", { willReadFrequently: true });
      if (!sctx) return null;

      sctx.clearRect(0, 0, 11, 11);
      sctx.imageSmoothingEnabled = false;
      sctx.drawImage(img, imgX - 5, imgY - 5, 11, 11, 0, 0, 11, 11);
      const patch = sctx.getImageData(0, 0, 11, 11).data;
      const centerIdx = (5 * 11 + 5) * 4;
      const r = patch[centerIdx] ?? 0;
      const g = patch[centerIdx + 1] ?? 0;
      const b = patch[centerIdx + 2] ?? 0;
      const hex = `#${[r, g, b]
        .map((c) => c.toString(16).padStart(2, "0"))
        .join("")
        .toUpperCase()}`;
      const rgb = `rgb(${r}, ${g}, ${b})`;
      return { x: clientX, y: clientY, r, g, b, hex, rgb, patch };
    },
    [],
  );

  const handleCommitEyedropper = useCallback(
    async (sample: SampledPixelPatch, asRgb: boolean) => {
      const value = asRgb ? sample.rgb : sample.hex;
      try {
        await copyCaptureColor(value, sample.hex);
      } catch (err) {
        setErrorBanner(err instanceof Error ? err.message : String(err));
      }
    },
    [],
  );

  const handleCancel = useCallback(() => {
    void cancelScreenCapture();
  }, []);

  const handleUndo = useCallback(() => {
    setAnnotations((prev) => {
      if (prev.length === 0) return prev;
      const last = prev[prev.length - 1];
      setRedoStack((r) => [...r, last]);
      return prev.slice(0, -1);
    });
  }, []);

  const handleRedo = useCallback(() => {
    setRedoStack((prev) => {
      if (prev.length === 0) return prev;
      const restored = prev[prev.length - 1];
      setAnnotations((a) => [...a, restored]);
      return prev.slice(0, -1);
    });
  }, []);

  const hitTestWindow = useCallback((pt: Point): HoveredWindowHighlight | null => {
    const meta = frameMetaRef.current;
    const windows = meta?.windows;
    if (!meta || !windows || windows.length === 0) return null;
    const { w: vw, h: vh } = viewportRef.current;
    const scaleX = vw / Math.max(1, meta.width);
    const scaleY = vh / Math.max(1, meta.height);

    for (const win of windows) {
      const rect = clampSelection(
        {
          x: Math.round(win.x * scaleX),
          y: Math.round(win.y * scaleY),
          w: Math.round(win.width * scaleX),
          h: Math.round(win.height * scaleY),
        },
        vw,
        vh,
      );
      if (
        rect.w >= MIN_SELECTION_PX &&
        rect.h >= MIN_SELECTION_PX &&
        pt.x >= rect.x &&
        pt.x <= rect.x + rect.w &&
        pt.y >= rect.y &&
        pt.y <= rect.y + rect.h
      ) {
        return { rect, title: win.title };
      }
    }
    return null;
  }, []);

  const handleSelectFullScreen = useCallback(() => {
    setContextMenu(null);
    hoveredWindowRef.current = null;
    liveFreeformRef.current = null;
    setFreeformPath(null);
    const full = { x: 0, y: 0, w: viewport.w, h: viewport.h };
    liveSelectionRef.current = full;
    setSelection(full);
  }, [viewport]);

  const handleSelectMonitor = useCallback(
    (mon: { x: number; y: number; width: number; height: number }) => {
      const meta = frameMetaRef.current;
      const nativeW = meta?.width ?? viewport.w;
      const nativeH = meta?.height ?? viewport.h;
      const scaleX = viewport.w / Math.max(1, nativeW);
      const scaleY = viewport.h / Math.max(1, nativeH);
      const rect = clampSelection(
        {
          x: Math.round(mon.x * scaleX),
          y: Math.round(mon.y * scaleY),
          w: Math.round(mon.width * scaleX),
          h: Math.round(mon.height * scaleY),
        },
        viewport.w,
        viewport.h,
      );
      hoveredWindowRef.current = null;
      liveFreeformRef.current = null;
      setFreeformPath(null);
      setAnnotations([]);
      setRedoStack([]);
      setActiveTool("select");
      liveSelectionRef.current = rect;
      setSelection(rect);
    },
    [viewport],
  );

  const handleSwitchMode = useCallback(
    (nextMode: CaptureMode) => {
      setContextMenu(null);
      setPendingText(null);
      liveDraftRef.current = null;
      hoveredWindowRef.current = null;
      liveFreeformRef.current = null;
      setFreeformPath(null);
      setAnnotations([]);
      setRedoStack([]);
      setActiveTool("select");
      captureModeRef.current = nextMode;
      setCaptureMode(nextMode);

      if (nextMode === "fullscreen") {
        const full = { x: 0, y: 0, w: viewport.w, h: viewport.h };
        liveSelectionRef.current = full;
        setSelection(full);
      } else {
        liveSelectionRef.current = null;
        setSelection(null);
      }
      schedulePaint();
    },
    [schedulePaint, viewport],
  );

  const handleClearSelection = useCallback(() => {
    setContextMenu(null);
    setPendingText(null);
    liveDraftRef.current = null;
    liveSelectionRef.current = null;
    liveFreeformRef.current = null;
    hoveredWindowRef.current = null;
    setFreeformPath(null);
    setAnnotations([]);
    setRedoStack([]);
    setSelection(null);
    setActiveTool("select");
  }, []);

  const handleContextMenu = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('[data-testid="capture-text-input"]')) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (pendingText) {
        commitPendingText(true);
      }
      setContextMenu({ x: event.clientX, y: event.clientY });
    },
    [commitPendingText, pendingText],
  );

  // Keyboard shortcuts: Esc, Ctrl+C, Ctrl+S, Ctrl+Shift+S, Ctrl+Z, Ctrl+Y, Ctrl+A, Enter, single-key tools.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // Never intercept typing when the inline Text input is active.
      if (pendingText) {
        if (event.key === "Escape") {
          event.preventDefault();
          setPendingText(null);
        } else if (
          (event.ctrlKey || event.metaKey) &&
          event.key === "Enter" &&
          !event.isComposing
        ) {
          event.preventDefault();
          commitPendingText(true);
        }
        return;
      }

      if (event.key === "Escape") {
        event.preventDefault();
        if (contextMenu) {
          setContextMenu(null);
          return;
        }
        handleCancel();
        return;
      }

      const mod = event.ctrlKey || event.metaKey;
      const lower = event.key.toLowerCase();

      if (mod && lower === "a") {
        event.preventDefault();
        hoveredWindowRef.current = null;
        liveFreeformRef.current = null;
        setFreeformPath(null);
        captureModeRef.current = "fullscreen";
        setCaptureMode("fullscreen");
        const full = { x: 0, y: 0, w: viewport.w, h: viewport.h };
        liveSelectionRef.current = full;
        setSelection(full);
        return;
      }
      if (mod && lower === "c" && selection) {
        event.preventDefault();
        void handleCopy();
        return;
      }
      if (mod && event.shiftKey && lower === "s" && selection) {
        event.preventDefault();
        void handleSaveAs();
        return;
      }
      if (mod && lower === "s" && selection) {
        event.preventDefault();
        void handleSave();
        return;
      }
      if (mod && lower === "p" && selection) {
        event.preventDefault();
        void handlePin();
        return;
      }
      if (mod && lower === "z" && !event.shiftKey) {
        event.preventDefault();
        handleUndo();
        return;
      }
      if ((mod && lower === "y") || (mod && event.shiftKey && lower === "z")) {
        event.preventDefault();
        handleRedo();
        return;
      }
      if (event.key === "Enter" && activeTool === "eyedropper" && eyedropperSample) {
        event.preventDefault();
        void handleCommitEyedropper(eyedropperSample, event.shiftKey);
        return;
      }
      if (event.key === "Enter" && selection) {
        event.preventDefault();
        void handleCopy();
        return;
      }

      if (!mod && (event.key === "1" || event.key === "2" || event.key === "3" || event.key === "4")) {
        event.preventDefault();
        const modeMap: Record<string, CaptureMode> = {
          "1": "rectangle",
          "2": "window",
          "3": "fullscreen",
          "4": "freeform",
        };
        handleSwitchMode(modeMap[event.key]);
        return;
      }

      if (!mod && lower === "i") {
        event.preventDefault();
        setActiveTool((prev) => (prev === "eyedropper" ? "select" : "eyedropper"));
        return;
      }

      if (!mod && selection) {
        if (lower === "o") {
          event.preventDefault();
          void handleOcr();
          return;
        }
        if (lower === "q") {
          event.preventDefault();
          void handleDecodeQr();
          return;
        }
        if (lower === "g") {
          event.preventDefault();
          void handleStartRecord();
          return;
        }
        const toolMap: Record<string, CaptureTool> = {
          v: "select",
          p: "pen",
          a: "arrow",
          r: "rect",
          h: "highlight",
          b: "blur",
          t: "text",
          i: "eyedropper",
        };
        if (toolMap[lower]) {
          event.preventDefault();
          setActiveTool(toolMap[lower]);
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    activeTool,
    commitPendingText,
    contextMenu,
    eyedropperSample,
    handleCancel,
    handleCommitEyedropper,
    handleCopy,
    handleDecodeQr,
    handleOcr,
    handlePin,
    handleRedo,
    handleSave,
    handleSaveAs,
    handleStartRecord,
    handleSwitchMode,
    handleUndo,
    pendingText,
    selection,
    viewport,
  ]);

  const handleMouseDown = (event: ReactMouseEvent<HTMLCanvasElement>) => {
    if (event.button !== 0) return;
    const pt = { x: event.clientX, y: event.clientY };

    if (contextMenu) {
      setContextMenu(null);
      return;
    }

    if (pendingText) {
      commitPendingText(true);
      return;
    }

    if (activeTool === "eyedropper") {
      const sample = samplePixelAt(pt.x, pt.y) ?? eyedropperSample;
      if (sample) {
        void handleCommitEyedropper(sample, event.shiftKey);
      }
      return;
    }

    // No selection yet -> branch on active CaptureMode.
    if (!selection) {
      if (captureMode === "window") {
        const hitWin = hoveredWindowRef.current ?? hitTestWindow(pt);
        hoveredWindowRef.current = null;
        liveFreeformRef.current = null;
        setFreeformPath(null);
        const picked = hitWin?.rect ?? {
          x: 0,
          y: 0,
          w: viewport.w,
          h: viewport.h,
        };
        liveSelectionRef.current = picked;
        setSelection(picked);
        paintOverlay();
        return;
      }

      if (captureMode === "freeform") {
        liveFreeformRef.current = [pt];
        liveSelectionRef.current = { x: pt.x, y: pt.y, w: 0, h: 0 };
        dragRef.current = { mode: "create-freeform", origin: pt };
        isDraggingRef.current = true;
        setIsDraggingSelection(true);
        schedulePaint();
        return;
      }

      dragRef.current = { mode: "create-selection", origin: pt };
      liveSelectionRef.current = { x: pt.x, y: pt.y, w: 0, h: 0 };
      isDraggingRef.current = true;
      setIsDraggingSelection(true);
      schedulePaint();
      return;
    }

    // In select mode, drag resize handles / move inside selection, or start a new selection outside.
    if (activeTool === "select") {
      const hit = hitTestHandle(pt, selection);
      if (hit) {
        dragRef.current = {
          mode: "resize-selection",
          handle: hit,
          origin: pt,
          initialRect: selection,
          initialPolygon: liveFreeformRef.current ?? freeformPath ?? undefined,
        };
        isDraggingRef.current = true;
        setIsDraggingSelection(true);
      } else {
        setAnnotations([]);
        setRedoStack([]);
        if (captureMode === "window") {
          const hitWin = hitTestWindow(pt);
          hoveredWindowRef.current = null;
          liveFreeformRef.current = null;
          setFreeformPath(null);
          if (hitWin) {
            liveSelectionRef.current = hitWin.rect;
            setSelection(hitWin.rect);
          } else {
            liveSelectionRef.current = null;
            setSelection(null);
          }
          schedulePaint();
          return;
        }
        if (captureMode === "freeform") {
          liveFreeformRef.current = [pt];
          liveSelectionRef.current = { x: pt.x, y: pt.y, w: 0, h: 0 };
          setFreeformPath(null);
          setSelection(null);
          dragRef.current = { mode: "create-freeform", origin: pt };
          isDraggingRef.current = true;
          setIsDraggingSelection(true);
          schedulePaint();
          return;
        }
        liveFreeformRef.current = null;
        setFreeformPath(null);
        dragRef.current = { mode: "create-selection", origin: pt };
        liveSelectionRef.current = { x: pt.x, y: pt.y, w: 0, h: 0 };
        setSelection(null);
        isDraggingRef.current = true;
        setIsDraggingSelection(true);
        schedulePaint();
      }
      return;
    }

    // Text tool: prevent canvas default focus stealing and spawn inline text input cleanly!
    if (activeTool === "text") {
      event.preventDefault();
      setPendingText({
        x: pt.x,
        y: pt.y,
        value: "",
        openedAt: Date.now(),
      });
      return;
    }

    // Annotation drawing tools (pen, highlight, arrow, rect, blur) — imperative 144fps!
    const id = `ann-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const draft: CaptureAnnotation =
      activeTool === "pen" || activeTool === "highlight"
        ? {
            id,
            kind: activeTool,
            color: activeColor,
            strokeWidth,
            points: [pt],
          }
        : {
            id,
            kind: activeTool,
            color: activeColor,
            strokeWidth,
            start: pt,
            end: pt,
          };

    dragRef.current = {
      mode: "draw-annotation",
      origin: pt,
      draftAnnotation: draft,
    };
    liveDraftRef.current = draft;
    schedulePaint();
  };

  const handleMouseMove = (event: ReactMouseEvent<HTMLCanvasElement>) => {
    const pt = { x: event.clientX, y: event.clientY };

    if (activeTool === "eyedropper") {
      const sampled = samplePixelAt(pt.x, pt.y);
      if (sampled) {
        setEyedropperSample(sampled);
      }
      return;
    }

    const session = dragRef.current;

    if (!session) {
      if (!selection && captureMode === "window") {
        const hitWin = hitTestWindow(pt);
        const prev = hoveredWindowRef.current;
        const changed =
          hitWin?.title !== prev?.title ||
          hitWin?.rect.x !== prev?.rect.x ||
          hitWin?.rect.y !== prev?.rect.y ||
          hitWin?.rect.w !== prev?.rect.w ||
          hitWin?.rect.h !== prev?.rect.h;
        if (changed) {
          hoveredWindowRef.current = hitWin;
          schedulePaint();
        }
        return;
      }
      if (selection && activeTool === "select") {
        const nextHandle = hitTestHandle(pt, selection);
        if (nextHandle !== hoverHandle) {
          setHoverHandle(nextHandle);
        }
      } else if (hoverHandle !== null) {
        setHoverHandle(null);
      }
      return;
    }

    if (session.mode === "create-freeform") {
      const current = liveFreeformRef.current ?? [];
      const last = current[current.length - 1];
      if (
        !last ||
        Math.hypot(pt.x - last.x, pt.y - last.y) >= FREEFORM_MIN_POINT_DIST
      ) {
        const nextPoly = [...current, pt];
        liveFreeformRef.current = nextPoly;
        liveSelectionRef.current = polygonBounds(nextPoly, viewport.w, viewport.h);
        schedulePaint();
      }
      return;
    }

    if (session.mode === "create-selection") {
      liveSelectionRef.current = clampSelection(
        normalizeRect(session.origin.x, session.origin.y, pt.x, pt.y),
        viewport.w,
        viewport.h,
      );
      schedulePaint();
      return;
    }

    if (
      session.mode === "resize-selection" &&
      session.handle &&
      session.initialRect
    ) {
      const dx = pt.x - session.origin.x;
      const dy = pt.y - session.origin.y;
      const nextRect = applyResize(
        session.initialRect,
        session.handle,
        dx,
        dy,
        viewport.w,
        viewport.h,
      );
      liveSelectionRef.current = nextRect;
      if (session.initialPolygon && session.initialPolygon.length >= 3) {
        liveFreeformRef.current =
          session.handle === "move"
            ? translatePolygon(
                session.initialPolygon,
                nextRect.x - session.initialRect.x,
                nextRect.y - session.initialRect.y,
                viewport.w,
                viewport.h,
              )
            : scalePolygon(session.initialPolygon, session.initialRect, nextRect);
      }
      schedulePaint();
      return;
    }

    if (session.mode === "draw-annotation" && session.draftAnnotation) {
      const prev = session.draftAnnotation;
      let updated: CaptureAnnotation;
      if (prev.kind === "pen" || prev.kind === "highlight") {
        updated = { ...prev, points: [...prev.points, pt] };
      } else if (
        prev.kind === "arrow" ||
        prev.kind === "rect" ||
        prev.kind === "blur"
      ) {
        updated = { ...prev, end: pt };
      } else {
        updated = prev;
      }
      session.draftAnnotation = updated;
      liveDraftRef.current = updated;
      schedulePaint();
    }
  };

  const handleMouseUp = () => {
    const session = dragRef.current;
    if (!session) return;
    dragRef.current = null;

    if (session.mode === "create-freeform") {
      isDraggingRef.current = false;
      setIsDraggingSelection(false);
      const poly = liveFreeformRef.current;
      const bounds =
        poly && poly.length >= 3
          ? polygonBounds(poly, viewport.w, viewport.h)
          : null;
      if (
        poly &&
        bounds &&
        bounds.w >= MIN_SELECTION_PX &&
        bounds.h >= MIN_SELECTION_PX
      ) {
        liveSelectionRef.current = bounds;
        setFreeformPath(poly);
        setSelection(bounds);
      } else {
        liveFreeformRef.current = null;
        liveSelectionRef.current = null;
        setFreeformPath(null);
        setSelection(null);
      }
      paintOverlay();
      return;
    }

    if (session.mode === "create-selection" || session.mode === "resize-selection") {
      isDraggingRef.current = false;
      setIsDraggingSelection(false);
      const finalRect = liveSelectionRef.current;
      if (
        finalRect &&
        finalRect.w >= MIN_SELECTION_PX &&
        finalRect.h >= MIN_SELECTION_PX
      ) {
        setSelection(finalRect);
        if (session.mode === "resize-selection" && session.initialPolygon) {
          setFreeformPath(liveFreeformRef.current);
        }
      } else {
        liveSelectionRef.current = null;
        liveFreeformRef.current = null;
        setFreeformPath(null);
        setSelection(null);
      }
      paintOverlay();
      return;
    }

    if (session.mode === "draw-annotation" && session.draftAnnotation) {
      const finalized = session.draftAnnotation;
      liveDraftRef.current = null;
      setAnnotations((prev) => [...prev, finalized]);
      setRedoStack([]);
    }
  };

  const handleDoubleClick = (event: ReactMouseEvent<HTMLCanvasElement>) => {
    if (!selection || activeTool !== "select") return;
    const pt = { x: event.clientX, y: event.clientY };
    if (hitTestHandle(pt, selection) === "move") {
      void handleCopy();
    }
  };

  const hasValidSelection =
    selection !== null &&
    selection.w >= MIN_SELECTION_PX &&
    selection.h >= MIN_SELECTION_PX;

  const nativeW = frameMeta?.width ?? viewport.w;
  const nativeH = frameMeta?.height ?? viewport.h;
  const displaySelW = hasValidSelection
    ? Math.max(1, Math.round((selection.w * nativeW) / Math.max(1, viewport.w)))
    : 0;
  const displaySelH = hasValidSelection
    ? Math.max(1, Math.round((selection.h * nativeH) / Math.max(1, viewport.h)))
    : 0;

  return (
    <div
      ref={overlayRootRef}
      tabIndex={-1}
      data-testid="screenshot-overlay"
      onContextMenu={handleContextMenu}
      className="fixed inset-0 h-screen w-screen overflow-hidden select-none bg-[#0C0D16] outline-none"
    >
      {/* Layer 1: Static GPU-composited frozen desktop screenshot (painted ONCE, 0 redraws!) */}
      {frameSrc && (
        <img
          src={frameSrc}
          alt=""
          draggable={false}
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 h-full w-full object-fill"
        />
      )}

      {/* Layer 2: Lightweight 144fps scrim, selection & annotation overlay canvas */}
      <canvas
        ref={canvasRef}
        data-testid="screenshot-canvas"
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onDoubleClick={handleDoubleClick}
        style={{
          cursor: captureCursor(activeTool, hoverHandle),
        }}
        className="fixed inset-0 z-10 block h-full w-full"
      />

      {/* Top-center Windows Snipping Tool-style Capture Mode Bar */}
      {!isDraggingSelection && !pendingText && (
        <div
          onMouseDown={(e) => e.stopPropagation()}
          className="fixed top-4 left-1/2 z-30 flex -translate-x-1/2 flex-col items-center gap-1.5"
        >
          <div
            data-testid="capture-mode-bar"
            role="toolbar"
            aria-label={tx("Capture mode", "Chế độ chụp")}
            className="flex items-center gap-1 rounded-2xl border border-[#2E314A] bg-[#131422]/96 p-1 text-[#E9E8F8] shadow-[0_14px_32px_-8px_rgba(0,0,0,0.75)] backdrop-blur-xl"
          >
            {CAPTURE_MODES.map(({ id, label, labelVi, shortcut, Icon }) => {
              const active = captureMode === id;
              return (
                <button
                  key={id}
                  type="button"
                  data-testid={`capture-mode-${id}`}
                  aria-pressed={active}
                  title={`${tx(label, labelVi)} (${shortcut})`}
                  onClick={() => handleSwitchMode(id)}
                  className={`flex cursor-pointer items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-[11px] font-medium whitespace-nowrap transition-colors ${
                    active
                      ? "bg-[#8DB9F0] text-[#11182B]"
                      : "text-[#B6B8D6] hover:bg-[#E9E8F8]/10 hover:text-[#E9E8F8]"
                  }`}
                >
                  <Icon
                    className="h-3.5 w-3.5 shrink-0"
                    weight={active ? "bold" : "regular"}
                  />
                  <span>{tx(label, labelVi)}</span>
                </button>
              );
            })}
          </div>

          {/* Multi-monitor quick selector when Fullscreen mode is active */}
          {captureMode === "fullscreen" &&
            (frameMeta?.monitors?.length ?? 0) > 1 && (
              <div
                data-testid="capture-monitor-bar"
                className="flex items-center gap-1 rounded-xl border border-[#2E314A] bg-[#131422]/94 p-1 shadow-xl backdrop-blur-xl"
              >
                <button
                  type="button"
                  data-testid="capture-monitor-all"
                  onClick={handleSelectFullScreen}
                  className="cursor-pointer rounded-lg px-2 py-1 text-[11px] font-medium text-[#E9E8F8] transition-colors hover:bg-[#E9E8F8]/10"
                >
                  {tx("All screens", "Tất cả màn hình")}
                </button>
                {(frameMeta?.monitors ?? []).map((mon, idx) => (
                  <button
                    key={`${mon.x}-${mon.y}-${idx}`}
                    type="button"
                    data-testid={`capture-monitor-${idx}`}
                    onClick={() => handleSelectMonitor(mon)}
                    className="cursor-pointer rounded-lg px-2 py-1 text-[11px] font-medium text-[#B6B8D6] tabular-nums transition-colors hover:bg-[#E9E8F8]/10 hover:text-[#E9E8F8]"
                  >
                    {tx(`Display ${idx + 1}`, `Màn ${idx + 1}`)}
                    {mon.isPrimary ? " ★" : ""}
                  </button>
                ))}
              </div>
            )}

          {/* Initial guidance pill before user locks a selection */}
          {!hasValidSelection && (
            <div
              data-testid="capture-hint-pill"
              className="pointer-events-none rounded-full border border-[#2E314A] bg-[#131422]/94 px-4 py-1.5 text-[11px] font-medium text-[#E9E8F8] shadow-xl backdrop-blur-xl"
            >
              {activeTool === "eyedropper" ? (
                <>
                  <span className="text-amber-300">
                    {tx("Color Picker (8× Loupe)", "Hút màu (Kính lúp 8×)")}
                  </span>{" "}
                  · {tx("Click to copy", "Bấm để chép")}{" "}
                  <span className="text-[#8DB9F0]">#HEX</span> · Shift+Click{" "}
                  <span className="text-[#8DB9F0]">RGB</span> ·{" "}
                  <span className="text-[#F5B69E]">I / Esc</span>{" "}
                  {tx("back", "quay lại")}
                </>
              ) : captureMode === "window" ? (
                <>
                  {tx(
                    "Hover & click a window to capture",
                    "Di chuột & bấm vào cửa sổ để chụp",
                  )}{" "}
                  · <span className="text-[#8DB9F0]">1–4</span>{" "}
                  {tx("modes", "chế độ")} ·{" "}
                  <span className="text-[#F5B69E]">Esc</span>{" "}
                  {tx("exit", "thoát")}
                </>
              ) : captureMode === "freeform" ? (
                <>
                  {tx(
                    "Draw a freehand loop to clip",
                    "Vẽ vòng tự do để cắt vùng",
                  )}{" "}
                  · <span className="text-[#8DB9F0]">1–4</span>{" "}
                  {tx("modes", "chế độ")} ·{" "}
                  <span className="text-[#F5B69E]">Esc</span>{" "}
                  {tx("exit", "thoát")}
                </>
              ) : (
                <>
                  {tx("Drag to select", "Kéo chọn vùng")} ·{" "}
                  <span className="text-[#8DB9F0]">1–4</span>{" "}
                  {tx("modes", "chế độ")} ·{" "}
                  <span className="text-amber-300">I</span>{" "}
                  {tx("color picker", "hút màu")} ·{" "}
                  <span className="text-[#8DB9F0]">Ctrl+A</span>{" "}
                  {tx("full screen", "toàn màn hình")} ·{" "}
                  <span className="text-[#F5B69E]">Esc</span>{" "}
                  {tx("exit", "thoát")}
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* Pixel-perfect 8× Eyedropper Magnifier Loupe */}
      {activeTool === "eyedropper" && eyedropperSample && (
        <EyedropperLoupe
          sample={eyedropperSample}
          viewportWidth={viewport.w}
          viewportHeight={viewport.h}
        />
      )}

      {/* Selection W × H badge (imperatively positioned at 144fps during drag) */}
      <div
        ref={dimBadgeRef}
        data-testid="capture-dimensions-badge"
        style={{
          display: hasValidSelection ? "block" : "none",
          left: hasValidSelection
            ? Math.max(8, Math.min(selection.x, viewport.w - 110))
            : 8,
          top: hasValidSelection
            ? selection.y >= 34
              ? selection.y - 28
              : selection.y + 8
            : 8,
        }}
        className="pointer-events-none fixed z-20 max-w-[260px] truncate rounded-lg border border-[#2E314A] bg-[#131422]/94 px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-[#E9E8F8] shadow-lg backdrop-blur-md"
      >
        {displaySelW} × {displaySelH}
      </div>

      {/* Inline Multiline Text annotation editor (Enter = newline, Ctrl+Enter / click outside = commit) */}
      {pendingText && (() => {
        const lines = pendingText.value.split("\n");
        const boxLeft = Math.max(8, Math.min(pendingText.x, viewport.w - 260));
        const boxTop = Math.max(8, Math.min(pendingText.y, viewport.h - 84));
        const maxWidth = Math.max(220, viewport.w - boxLeft - 16);
        const longestChars = Math.max(
          18,
          ...lines.map((line) => line.length + 2),
        );
        const estWidth = Math.min(
          maxWidth,
          Math.max(220, Math.round(longestChars * fontSize * 0.62) + 28),
        );
        return (
          <div
            style={{ left: boxLeft, top: boxTop }}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            className="fixed z-40 flex flex-col items-start gap-1"
          >
            <textarea
              ref={textInputRef}
              data-testid="capture-text-input"
              autoFocus
              rows={Math.max(1, lines.length)}
              value={pendingText.value}
              placeholder={tx("Type note...", "Nhập ghi chú...")}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Escape") {
                  e.preventDefault();
                  setPendingText(null);
                } else if (
                  (e.ctrlKey || e.metaKey) &&
                  e.key === "Enter" &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault();
                  commitPendingText(true);
                }
              }}
              onChange={(e) =>
                setPendingText((prev) =>
                  prev ? { ...prev, value: e.target.value } : null,
                )
              }
              onBlur={() => commitPendingText(false)}
              style={{
                width: `${estWidth}px`,
                maxWidth: `${maxWidth}px`,
                maxHeight: `${Math.max(120, viewport.h - boxTop - 44)}px`,
                color: activeColor,
                fontSize: `${fontSize}px`,
                lineHeight: 1.25,
                userSelect: "text",
                WebkitUserSelect: "text",
              }}
              className="resize-none overflow-auto whitespace-pre select-text rounded-lg border-2 border-[#8DB9F0] bg-[#131422]/94 px-2.5 py-1 font-semibold shadow-2xl outline-none backdrop-blur-md placeholder:text-xs placeholder:font-normal placeholder:text-[#8E91B5]"
            />
            <span className="pointer-events-none rounded-md border border-[#2E314A] bg-[#131422]/92 px-2 py-0.5 text-[11px] font-medium text-[#A4A8C6] shadow-md backdrop-blur-md">
              {tx(
                "Enter: new line · Ctrl+Enter or click outside: done",
                "Enter: xuống dòng · Ctrl+Enter hoặc bấm ra ngoài: xong",
              )}
            </span>
          </div>
        );
      })()}

      {/* Floating Lightshot Toolbars (hidden while actively dragging/resizing for distraction-free 144fps drag) */}
      {hasValidSelection && !isDraggingSelection && (
        <CaptureToolbar
          selection={selection}
          viewportWidth={viewport.w}
          viewportHeight={viewport.h}
          activeTool={activeTool}
          activeColor={activeColor}
          activeStrokeWidth={strokeWidth}
          recordFormat={recordFormat}
          canUndo={annotations.length > 0}
          canRedo={redoStack.length > 0}
          busyAction={busyAction}
          onSelectTool={setActiveTool}
          onSelectColor={setActiveColor}
          onSelectStroke={(w, fs) => {
            setStrokeWidth(w);
            setFontSize(fs);
          }}
          onToggleRecordFormat={() =>
            setRecordFormat((prev) => (prev === "mp4" ? "gif" : "mp4"))
          }
          onUndo={handleUndo}
          onRedo={handleRedo}
          onCopy={() => {
            void handleCopy();
          }}
          onSave={() => {
            void handleSave();
          }}
          onSaveAs={() => {
            void handleSaveAs();
          }}
          onSendToShelf={() => {
            void handleSendToShelf();
          }}
          onOcr={() => {
            void handleOcr();
          }}
          onQr={() => {
            void handleDecodeQr();
          }}
          onRecord={() => {
            void handleStartRecord();
          }}
          onPin={() => {
            void handlePin();
          }}
          onCancel={handleCancel}
        />
      )}

      {/* Custom Right-Click Context Menu (replaces default WebView2 browser menu) */}
      {contextMenu && (
        <CaptureContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          viewportWidth={viewport.w}
          viewportHeight={viewport.h}
          hasSelection={hasValidSelection}
          canUndo={annotations.length > 0}
          busy={busyAction !== null}
          onCopy={() => {
            setContextMenu(null);
            void handleCopy();
          }}
          onSave={() => {
            setContextMenu(null);
            void handleSave();
          }}
          onSaveAs={() => {
            setContextMenu(null);
            void handleSaveAs();
          }}
          onSendToShelf={() => {
            setContextMenu(null);
            void handleSendToShelf();
          }}
          onOcr={() => {
            setContextMenu(null);
            void handleOcr();
          }}
          onQr={() => {
            setContextMenu(null);
            void handleDecodeQr();
          }}
          onRecord={() => {
            setContextMenu(null);
            void handleStartRecord();
          }}
          onPickColor={() => {
            setContextMenu(null);
            setActiveTool("eyedropper");
          }}
          onPin={() => {
            setContextMenu(null);
            void handlePin();
          }}
          onUndo={() => {
            setContextMenu(null);
            handleUndo();
          }}
          onSelectFullScreen={handleSelectFullScreen}
          onClearSelection={handleClearSelection}
          onCancel={() => {
            setContextMenu(null);
            handleCancel();
          }}
        />
      )}

      {/* Error Toast if Copy/Save fails */}
      {errorBanner && (
        <div
          role="alert"
          className="fixed bottom-5 left-1/2 z-40 -translate-x-1/2 rounded-xl border border-rose-400/50 bg-[#1B1220]/96 px-4 py-2 text-xs font-medium text-rose-200 shadow-2xl"
        >
          {errorBanner}
        </div>
      )}
    </div>
  );
}
