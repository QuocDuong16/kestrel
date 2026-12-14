import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";

import {
  cancelScreenCapture,
  copyCaptureToClipboard,
  getActiveCaptureFrame,
  getCaptureFrameBytes,
  revealCaptureOverlay,
  saveCapturePng,
  saveCapturePngAs,
  sendCaptureToShelf,
  type CaptureFrameMeta,
} from "../../lib/tauri";
import { CaptureToolbar } from "./CaptureToolbar";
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
  const [frameMeta, setFrameMeta] = useState<CaptureFrameMeta | null>(null);
  const [viewport, setViewport] = useState(() => ({
    w: typeof window !== "undefined" ? window.innerWidth : 1280,
    h: typeof window !== "undefined" ? window.innerHeight : 720,
  }));
  const [selection, setSelection] = useState<SelectionRect | null>(null);
  const [activeTool, setActiveTool] = useState<CaptureTool>("select");
  const [activeColor, setActiveColor] = useState<string>(CAPTURE_COLORS[0].hex);
  const [strokeWidth, setStrokeWidth] = useState<number>(STROKE_PRESETS[1].width);
  const [fontSize, setFontSize] = useState<number>(STROKE_PRESETS[1].fontSize);
  const [annotations, setAnnotations] = useState<CaptureAnnotation[]>([]);
  const [redoStack, setRedoStack] = useState<CaptureAnnotation[]>([]);
  const [draftAnnotation, setDraftAnnotation] =
    useState<CaptureAnnotation | null>(null);
  const [pendingText, setPendingText] = useState<PendingTextEditor | null>(null);
  const [hoverHandle, setHoverHandle] = useState<ResizeHandle | null>(null);
  const [busyAction, setBusyAction] = useState<
    "copy" | "save" | "save-as" | "shelf" | null
  >(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [imageReady, setImageReady] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const dragRef = useRef<DragSession | null>(null);
  const textInputRef = useRef<HTMLInputElement | null>(null);
  const revealedRef = useRef(false);

  useEffect(() => {
    const onResize = () => {
      setViewport({ w: window.innerWidth, h: window.innerHeight });
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // Load frozen capture frame immediately using injected `__KESTREL_CAPTURE_META__` (zero IPC
  // wait) + zero-copy loopback `<img>` streaming, falling back to binary IPC `getCaptureFrameBytes`.
  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;

    const loadImageFromUrl = (src: string, onFail?: () => void) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        if (!active) return;
        imageRef.current = img;
        setImageReady(true);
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

  useEffect(() => {
    if (pendingText) {
      textInputRef.current?.focus();
    }
  }, [pendingText]);

  const commitPendingText = useCallback(() => {
    if (!pendingText) return;
    const trimmed = pendingText.value.trim();
    if (trimmed.length > 0) {
      const next: CaptureAnnotation = {
        id: `txt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        kind: "text",
        color: activeColor,
        strokeWidth,
        position: { x: pendingText.x, y: pendingText.y },
        text: trimmed,
        fontSize,
      };
      setAnnotations((prev) => [...prev, next]);
      setRedoStack([]);
    }
    setPendingText(null);
  }, [activeColor, fontSize, pendingText, strokeWidth]);

  // Repaint the full-screen canvas whenever frame, selection, or annotations update.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    canvas.width = Math.round(viewport.w * dpr);
    canvas.height = Math.round(viewport.h * dpr);

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, viewport.w, viewport.h);

    const img = imageRef.current;
    if (img) {
      ctx.drawImage(img, 0, 0, viewport.w, viewport.h);
    } else {
      ctx.fillStyle = "#161828";
      ctx.fillRect(0, 0, viewport.w, viewport.h);
    }

    // Dim the entire desktop outside the chosen selection.
    ctx.fillStyle = "rgba(10, 11, 22, 0.48)";
    ctx.fillRect(0, 0, viewport.w, viewport.h);

    if (selection && selection.w >= 2 && selection.h >= 2) {
      const nativeW = frameMeta?.width ?? viewport.w;
      const nativeH = frameMeta?.height ?? viewport.h;
      const imgScaleX = nativeW / Math.max(1, viewport.w);
      const imgScaleY = nativeH / Math.max(1, viewport.h);

      // Reveal bright original pixels + annotations cleanly clipped inside selection.
      ctx.save();
      ctx.beginPath();
      ctx.rect(selection.x, selection.y, selection.w, selection.h);
      ctx.clip();

      if (img) {
        ctx.drawImage(img, 0, 0, viewport.w, viewport.h);
      } else {
        ctx.fillStyle = "#22243B";
        ctx.fillRect(selection.x, selection.y, selection.w, selection.h);
      }

      const allAnns = draftAnnotation
        ? [...annotations, draftAnnotation]
        : annotations;
      drawAnnotations(ctx, img, allAnns, {
        offsetX: 0,
        offsetY: 0,
        scaleX: 1,
        scaleY: 1,
        imgToDisplayScaleX: imgScaleX,
        imgToDisplayScaleY: imgScaleY,
      });
      ctx.restore();

      // Crisp Sky Blue border around the selection.
      ctx.strokeStyle = "#8DB9F0";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(
        selection.x + 0.5,
        selection.y + 0.5,
        Math.max(0, selection.w - 1),
        Math.max(0, selection.h - 1),
      );

      // Draw 8 clean resize handles when in select mode.
      if (activeTool === "select") {
        const pts: Point[] = [
          { x: selection.x, y: selection.y },
          { x: selection.x + selection.w / 2, y: selection.y },
          { x: selection.x + selection.w, y: selection.y },
          { x: selection.x + selection.w, y: selection.y + selection.h / 2 },
          { x: selection.x + selection.w, y: selection.y + selection.h },
          { x: selection.x + selection.w / 2, y: selection.y + selection.h },
          { x: selection.x, y: selection.y + selection.h },
          { x: selection.x, y: selection.y + selection.h / 2 },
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
    }

    ctx.restore();

    // Once the decoded desktop frame has been painted onto the canvas, reveal the hidden
    // overlay window on the next compositor frame so there is ZERO black-screen flash.
    if (imageReady && !revealedRef.current) {
      revealedRef.current = true;
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          void revealCaptureOverlay();
        });
      });
    }
  }, [
    activeTool,
    annotations,
    draftAnnotation,
    frameMeta,
    imageReady,
    selection,
    viewport,
  ]);

  const buildExport = useCallback(() => {
    if (!selection || selection.w < MIN_SELECTION_PX || selection.h < MIN_SELECTION_PX) {
      return null;
    }
    const nativeW = frameMeta?.width ?? viewport.w;
    const nativeH = frameMeta?.height ?? viewport.h;
    return exportAnnotatedSelection(
      imageRef.current,
      selection,
      annotations,
      viewport.w,
      viewport.h,
      nativeW,
      nativeH,
    );
  }, [annotations, frameMeta, selection, viewport]);

  const handleCopy = useCallback(async () => {
    commitPendingText();
    const exported = buildExport();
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
  }, [buildExport, commitPendingText]);

  const handleSave = useCallback(async () => {
    commitPendingText();
    const exported = buildExport();
    if (!exported) return;
    setBusyAction("save");
    setErrorBanner(null);
    try {
      await saveCapturePng(exported.width, exported.height, exported.pngBase64);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : String(err));
      setBusyAction(null);
    }
  }, [buildExport, commitPendingText]);

  const handleSaveAs = useCallback(async () => {
    commitPendingText();
    const exported = buildExport();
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
  }, [buildExport, commitPendingText]);

  const handleSendToShelf = useCallback(async () => {
    commitPendingText();
    const exported = buildExport();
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
  }, [buildExport, commitPendingText]);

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

  // Keyboard shortcuts: Esc, Ctrl+C, Ctrl+S, Ctrl+Shift+S, Ctrl+Z, Ctrl+Y, Ctrl+A, Enter, single-key tools.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (pendingText) {
        if (event.key === "Escape") {
          event.preventDefault();
          setPendingText(null);
        } else if (event.key === "Enter") {
          event.preventDefault();
          commitPendingText();
        }
        return;
      }

      if (event.key === "Escape") {
        event.preventDefault();
        handleCancel();
        return;
      }

      const mod = event.ctrlKey || event.metaKey;
      const lower = event.key.toLowerCase();

      if (mod && lower === "a") {
        event.preventDefault();
        setSelection({ x: 0, y: 0, w: viewport.w, h: viewport.h });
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
      if (event.key === "Enter" && selection) {
        event.preventDefault();
        void handleCopy();
        return;
      }

      if (!mod && selection) {
        const toolMap: Record<string, CaptureTool> = {
          v: "select",
          p: "pen",
          a: "arrow",
          r: "rect",
          h: "highlight",
          b: "blur",
          t: "text",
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
    commitPendingText,
    handleCancel,
    handleCopy,
    handleRedo,
    handleSave,
    handleSaveAs,
    handleUndo,
    pendingText,
    selection,
    viewport,
  ]);

  const handleMouseDown = (event: ReactMouseEvent<HTMLCanvasElement>) => {
    if (event.button !== 0) return;
    const pt = { x: event.clientX, y: event.clientY };

    if (pendingText) {
      commitPendingText();
      return;
    }

    // No selection yet -> start dragging a fresh selection rectangle.
    if (!selection) {
      dragRef.current = { mode: "create-selection", origin: pt };
      setSelection({ x: pt.x, y: pt.y, w: 0, h: 0 });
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
      } else {
        setAnnotations([]);
        setRedoStack([]);
        dragRef.current = { mode: "create-selection", origin: pt };
        setSelection({ x: pt.x, y: pt.y, w: 0, h: 0 });
      }
      return;
    }

    // Text tool: place inline text box right where the user clicks inside selection.
    if (activeTool === "text") {
      setPendingText({ x: pt.x, y: pt.y, value: "" });
      return;
    }

    // Annotation drawing tools (pen, highlight, arrow, rect, blur).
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
    setDraftAnnotation(draft);
  };

  const handleMouseMove = (event: ReactMouseEvent<HTMLCanvasElement>) => {
    const pt = { x: event.clientX, y: event.clientY };
    const session = dragRef.current;

    if (!session) {
      if (selection && activeTool === "select") {
        setHoverHandle(hitTestHandle(pt, selection));
      } else if (hoverHandle !== null) {
        setHoverHandle(null);
      }
      return;
    }

    if (session.mode === "create-selection") {
      setSelection(
        clampSelection(
          normalizeRect(session.origin.x, session.origin.y, pt.x, pt.y),
          viewport.w,
          viewport.h,
        ),
      );
      return;
    }

    if (session.mode === "resize-selection" && session.handle && session.initialRect) {
      const dx = pt.x - session.origin.x;
      const dy = pt.y - session.origin.y;
      setSelection(
        applyResize(
          session.initialRect,
          session.handle,
          dx,
          dy,
          viewport.w,
          viewport.h,
        ),
      );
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
      setDraftAnnotation(updated);
    }
  };

  const handleMouseUp = () => {
    const session = dragRef.current;
    if (!session) return;
    dragRef.current = null;

    if (session.mode === "create-selection") {
      setSelection((prev) =>
        prev && prev.w >= MIN_SELECTION_PX && prev.h >= MIN_SELECTION_PX
          ? prev
          : null,
      );
      return;
    }

    if (session.mode === "draw-annotation" && session.draftAnnotation) {
      const finalized = session.draftAnnotation;
      setDraftAnnotation(null);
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
      data-testid="screenshot-overlay"
      className="fixed inset-0 h-screen w-screen overflow-hidden select-none bg-[#0C0D16]"
    >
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
        className="block h-full w-full"
      />

      {/* Initial guidance pill before user drags a selection */}
      {!hasValidSelection && (
        <div
          data-testid="capture-hint-pill"
          className="pointer-events-none fixed top-5 left-1/2 z-20 -translate-x-1/2 rounded-full border border-[#2E314A] bg-[#131422]/94 px-4 py-1.5 text-xs font-medium text-[#E9E8F8] shadow-xl backdrop-blur-xl"
        >
          Drag to select capture area ·{" "}
          <span className="text-[#8DB9F0]">Ctrl+A</span> full screen ·{" "}
          <span className="text-[#F5B69E]">Esc</span> cancel
        </div>
      )}

      {/* Selection W × H badge */}
      {hasValidSelection && (
        <div
          data-testid="capture-dimensions-badge"
          style={{
            left: Math.max(8, Math.min(selection.x, viewport.w - 110)),
            top: selection.y >= 34 ? selection.y - 28 : selection.y + 8,
          }}
          className="pointer-events-none fixed z-20 rounded-lg border border-[#2E314A] bg-[#131422]/94 px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-[#E9E8F8] shadow-lg backdrop-blur-md"
        >
          {displaySelW} × {displaySelH}
        </div>
      )}

      {/* Inline Text annotation input */}
      {pendingText && (
        <input
          ref={textInputRef}
          data-testid="capture-text-input"
          type="text"
          value={pendingText.value}
          placeholder="Type note & press Enter..."
          onChange={(e) =>
            setPendingText((prev) =>
              prev ? { ...prev, value: e.target.value } : null,
            )
          }
          onBlur={commitPendingText}
          style={{
            left: Math.max(8, Math.min(pendingText.x, viewport.w - 220)),
            top: Math.max(8, Math.min(pendingText.y, viewport.h - 44)),
            color: activeColor,
            fontSize: `${fontSize}px`,
          }}
          className="fixed z-40 min-w-[180px] rounded-lg border border-[#8DB9F0] bg-[#131422]/92 px-2 py-1 font-semibold shadow-xl outline-none backdrop-blur-md placeholder:text-xs placeholder:font-normal placeholder:text-[#8E91B5]"
        />
      )}

      {/* Floating Lightshot Toolbars */}
      {hasValidSelection && (
        <CaptureToolbar
          selection={selection}
          viewportWidth={viewport.w}
          viewportHeight={viewport.h}
          activeTool={activeTool}
          activeColor={activeColor}
          activeStrokeWidth={strokeWidth}
          canUndo={annotations.length > 0}
          canRedo={redoStack.length > 0}
          busyAction={busyAction}
          onSelectTool={setActiveTool}
          onSelectColor={setActiveColor}
          onSelectStroke={(w, fs) => {
            setStrokeWidth(w);
            setFontSize(fs);
          }}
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
          onCancel={handleCancel}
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
