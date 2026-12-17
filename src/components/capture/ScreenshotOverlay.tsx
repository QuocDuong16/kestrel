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
import { EyedropperLoupe, type SampledPixelPatch } from "./EyedropperLoupe";
import {
  clampSelection,
  drawAnnotations,
  exportAnnotatedSelection,
  normalizeRect,
} from "./renderer";
import {
  CAPTURE_COLORS,
  STROKE_PRESETS,
  type CaptureAnnotation,
  type CaptureTool,
  type Point,
  type ResizeHandle,
  type SelectionRect,
} from "./types";

const MIN_SELECTION_PX = 8;
const HANDLE_HIT_PX = 10;

interface DragSession {
  mode: "create-selection" | "resize-selection" | "draw-annotation";
  handle?: ResizeHandle;
  origin: Point;
  initialRect?: SelectionRect;
  draftAnnotation?: CaptureAnnotation;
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

function cursorForToolOrHandle(
  tool: CaptureTool,
  handle: ResizeHandle | null,
): string {
  if (tool !== "select") {
    return tool === "text" ? "text" : "crosshair";
  }
  switch (handle) {
    case "nw":
    case "se":
      return "nwse-resize";
    case "ne":
    case "sw":
      return "nesw-resize";
    case "n":
    case "s":
      return "ns-resize";
    case "e":
    case "w":
      return "ew-resize";
    case "move":
      return "move";
    default:
      return "crosshair";
  }
}

export function ScreenshotOverlay() {
  const { tx } = useI18n();
  const [frameMeta, setFrameMeta] = useState<CaptureFrameMeta | null>(null);
  const [frameSrc, setFrameSrc] = useState<string | null>(null);
  const [viewport, setViewport] = useState(() => ({
    w: typeof window !== "undefined" ? window.innerWidth : 1280,
    h: typeof window !== "undefined" ? window.innerHeight : 720,
  }));
  const [selection, setSelection] = useState<SelectionRect | null>(null);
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
  const liveDraftRef = useRef<CaptureAnnotation | null>(null);
  const annotationsRef = useRef<CaptureAnnotation[]>([]);
  const activeToolRef = useRef<CaptureTool>("select");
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
    frameMetaRef.current = frameMeta;
  }, [frameMeta]);

  useEffect(() => {
    viewportRef.current = viewport;
  }, [viewport]);

  useEffect(() => {
    liveSelectionRef.current = selection;
  }, [selection]);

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
    const draft = liveDraftRef.current;
    const anns = annotationsRef.current;
    const tool = activeToolRef.current;
    const meta = frameMetaRef.current;
    const img = imageRef.current;

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, vw, vh);

    const hasSel = sel !== null && sel.w >= 2 && sel.h >= 2;
    ctx.fillStyle =
      tool === "eyedropper" ? "rgba(10, 11, 22, 0.08)" : "rgba(10, 11, 22, 0.48)";

    if (!hasSel) {
      ctx.fillRect(0, 0, vw, vh);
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
        const nativeW = meta?.width ?? vw;
        const nativeH = meta?.height ?? vh;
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

      // Draw 8 clean resize handles when in select mode.
      if (tool === "select") {
        const pts: Point[] = [
          { x: sel.x, y: sel.y },
          { x: sel.x + sel.w / 2, y: sel.y },
          { x: sel.x + sel.w, y: sel.y },
          { x: sel.x + sel.w, y: sel.y + sel.h / 2 },
          { x: sel.x + sel.w, y: sel.y + sel.h },
          { x: sel.x + sel.w / 2, y: sel.y + sel.h },
          { x: sel.x, y: sel.y + sel.h },
          { x: sel.x, y: sel.y + sel.h / 2 },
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
      }

      // Imperatively sync the live W × H badge without triggering a React render.
      const badge = dimBadgeRef.current;
      if (badge) {
        const nativeW = meta?.width ?? vw;
        const nativeH = meta?.height ?? vh;
        const dispW = Math.max(1, Math.round((sel.w * nativeW) / Math.max(1, vw)));
        const dispH = Math.max(1, Math.round((sel.h * nativeH) / Math.max(1, vh)));
        badge.textContent = `${dispW} × ${dispH}`;
        badge.style.display =
          sel.w >= MIN_SELECTION_PX && sel.h >= MIN_SELECTION_PX ? "block" : "none";
        badge.style.left = `${Math.max(8, Math.min(sel.x, vw - 110))}px`;
        badge.style.top = `${sel.y >= 34 ? sel.y - 28 : sel.y + 8}px`;
      }
    }

    if (!hasSel && dimBadgeRef.current) {
      dimBadgeRef.current.style.display = "none";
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
      return exportAnnotatedSelection(
        imageRef.current,
        sel,
        finalAnns,
        viewport.w,
        viewport.h,
        nativeW,
        nativeH,
      );
    },
    [annotations, frameMeta, selection, viewport],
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

  const handleSelectFullScreen = useCallback(() => {
    setContextMenu(null);
    const full = { x: 0, y: 0, w: viewport.w, h: viewport.h };
    liveSelectionRef.current = full;
    setSelection(full);
  }, [viewport]);

  const handleClearSelection = useCallback(() => {
    setContextMenu(null);
    setPendingText(null);
    liveDraftRef.current = null;
    liveSelectionRef.current = null;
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

    // No selection yet -> start dragging a fresh selection rectangle (imperative 144fps).
    if (!selection) {
      dragRef.current = { mode: "create-selection", origin: pt };
      liveSelectionRef.current = { x: pt.x, y: pt.y, w: 0, h: 0 };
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
        };
        setIsDraggingSelection(true);
      } else {
        setAnnotations([]);
        setRedoStack([]);
        dragRef.current = { mode: "create-selection", origin: pt };
        liveSelectionRef.current = { x: pt.x, y: pt.y, w: 0, h: 0 };
        setSelection(null);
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
      liveSelectionRef.current = applyResize(
        session.initialRect,
        session.handle,
        dx,
        dy,
        viewport.w,
        viewport.h,
      );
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

    if (session.mode === "create-selection" || session.mode === "resize-selection") {
      setIsDraggingSelection(false);
      const finalRect = liveSelectionRef.current;
      if (
        finalRect &&
        finalRect.w >= MIN_SELECTION_PX &&
        finalRect.h >= MIN_SELECTION_PX
      ) {
        setSelection(finalRect);
      } else {
        liveSelectionRef.current = null;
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
          cursor: cursorForToolOrHandle(activeTool, hoverHandle),
        }}
        className="fixed inset-0 z-10 block h-full w-full"
      />

      {/* Initial guidance pill before user drags a selection */}
      {!hasValidSelection && !isDraggingSelection && (
        <div
          data-testid="capture-hint-pill"
          className="pointer-events-none fixed top-5 left-1/2 z-20 -translate-x-1/2 rounded-full border border-[#2E314A] bg-[#131422]/94 px-4 py-1.5 text-xs font-medium text-[#E9E8F8] shadow-xl backdrop-blur-xl"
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
          ) : (
            <>
              {tx("Drag to select", "Kéo chọn vùng")} ·{" "}
              <span className="text-amber-300">I</span>{" "}
              {tx("color picker", "hút màu")} ·{" "}
              <span className="text-[#8DB9F0]">Ctrl+A</span>{" "}
              {tx("full screen", "toàn màn hình")} ·{" "}
              <span className="text-[#E9E8F8]">
                {tx("Right-click", "Chuột phải")}
              </span>{" "}
              menu · <span className="text-[#F5B69E]">Esc</span>{" "}
              {tx("exit", "thoát")}
            </>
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
        className="pointer-events-none fixed z-20 rounded-lg border border-[#2E314A] bg-[#131422]/94 px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-[#E9E8F8] shadow-lg backdrop-blur-md"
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
