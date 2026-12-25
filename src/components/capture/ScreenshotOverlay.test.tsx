import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import * as tauriBridge from "../../lib/tauri";
import { clampSelection, normalizeRect } from "./renderer";
import { ScreenshotOverlay } from "./ScreenshotOverlay";

function mockCanvas2dContext() {
  const ctxMock = {
    save: vi.fn(),
    restore: vi.fn(),
    scale: vi.fn(),
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    strokeRect: vi.fn(),
    drawImage: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    rect: vi.fn(),
    roundRect: vi.fn(),
    clip: vi.fn(),
    setLineDash: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    fillText: vi.fn(),
    strokeText: vi.fn(),
    getImageData: vi.fn((_x: number, _y: number, w: number, h: number) => ({
      data: new Uint8ClampedArray(Math.max(4, w * h * 4)),
    })),
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter",
    globalAlpha: 1,
    font: "",
    textBaseline: "alphabetic",
    imageSmoothingEnabled: true,
  };

  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    ctxMock as unknown as CanvasRenderingContext2D,
  );
  vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue(
    "data:image/png;base64,iVBORw0KGgo=",
  );
  return ctxMock;
}

describe("ScreenshotOverlay (Kestrel Capture)", () => {
  beforeEach(() => {
    mockCanvas2dContext();
    vi.spyOn(tauriBridge, "getActiveCaptureFrame").mockResolvedValue({
      id: "cap-test",
      width: window.innerWidth || 1280,
      height: window.innerHeight || 720,
      virtualX: 0,
      virtualY: 0,
      frameUrl: "",
      defaultSaveDir: "/Pictures/Kestrel Screenshots",
      windows: [
        { x: 220, y: 140, width: 320, height: 220, title: "Notes" },
        {
          x: 100,
          y: 80,
          width: 720,
          height: 500,
          title: "Kestrel Preview Window",
        },
      ],
      monitors: [
        {
          x: 0,
          y: 0,
          width: window.innerWidth || 1280,
          height: window.innerHeight || 720,
          isPrimary: true,
        },
      ],
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("normalizes and clamps selection rectangles accurately", () => {
    expect(normalizeRect(300, 200, 100, 50)).toEqual({
      x: 100,
      y: 50,
      w: 200,
      h: 150,
    });
    expect(clampSelection({ x: -20, y: 10, w: 2000, h: 900 }, 1280, 720)).toEqual({
      x: 0,
      y: 10,
      w: 1280,
      h: 710,
    });
  });

  it("drags a selection region, draws Arrow & Blur annotations with Undo/Redo, and copies to clipboard", async () => {
    const copySpy = vi
      .spyOn(tauriBridge, "copyCaptureToClipboard")
      .mockResolvedValue({
        action: "copy",
        width: 300,
        height: 200,
        filePath: null,
        message: "Copied screenshot (300×200)",
      });

    render(<ScreenshotOverlay />);
    expect(screen.getByTestId("capture-hint-pill")).toBeInTheDocument();

    const canvas = screen.getByTestId("screenshot-canvas");
    fireEvent.mouseDown(canvas, { button: 0, clientX: 100, clientY: 120 });
    fireEvent.mouseMove(canvas, { clientX: 400, clientY: 320 });
    fireEvent.mouseUp(canvas);

    expect(await screen.findByTestId("capture-dimensions-badge")).toHaveTextContent(
      "300 × 200",
    );
    expect(screen.getByTestId("capture-annotation-toolbar")).toBeInTheDocument();
    expect(screen.getByTestId("capture-action-toolbar")).toBeInTheDocument();

    // Switch to Arrow tool and draw an arrow.
    fireEvent.click(screen.getByTestId("capture-tool-arrow"));
    fireEvent.mouseDown(canvas, { button: 0, clientX: 140, clientY: 160 });
    fireEvent.mouseMove(canvas, { clientX: 280, clientY: 260 });
    fireEvent.mouseUp(canvas);

    // Switch to Mosaic Blur tool and redact an area.
    fireEvent.click(screen.getByTestId("capture-tool-blur"));
    fireEvent.mouseDown(canvas, { button: 0, clientX: 150, clientY: 200 });
    fireEvent.mouseMove(canvas, { clientX: 320, clientY: 240 });
    fireEvent.mouseUp(canvas);

    const undoBtn = screen.getByTestId("capture-undo-btn");
    const redoBtn = screen.getByTestId("capture-redo-btn");
    expect(undoBtn).not.toBeDisabled();
    expect(redoBtn).toBeDisabled();

    fireEvent.click(undoBtn);
    expect(redoBtn).not.toBeDisabled();
    fireEvent.click(redoBtn);
    expect(redoBtn).toBeDisabled();

    // Copy via button triggers Rust clipboard write.
    fireEvent.click(screen.getByTestId("capture-copy-btn"));
    await waitFor(() => {
      expect(copySpy).toHaveBeenCalledTimes(1);
    });
    expect(copySpy.mock.calls[0][0]).toBe(300);
    expect(copySpy.mock.calls[0][1]).toBe(200);
  });

  it("supports Ctrl+A full-screen select, Quick Save, Send to Shelf, and Esc cancel", async () => {
    const saveSpy = vi.spyOn(tauriBridge, "saveCapturePng").mockResolvedValue({
      action: "save",
      width: 1280,
      height: 720,
      filePath: "/Pictures/Kestrel Screenshots/Kestrel_1.png",
      message: "Saved Kestrel_1.png",
    });
    const shelfSpy = vi
      .spyOn(tauriBridge, "sendCaptureToShelf")
      .mockResolvedValue({
        action: "shelf",
        width: 1280,
        height: 720,
        filePath: "/tmp/Kestrel_1.png",
        message: "Added to Shelf",
      });
    const cancelSpy = vi
      .spyOn(tauriBridge, "cancelScreenCapture")
      .mockResolvedValue();

    render(<ScreenshotOverlay />);

    fireEvent.keyDown(window, { key: "a", ctrlKey: true });
    expect(await screen.findByTestId("capture-action-toolbar")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("capture-save-btn"));
    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalledTimes(1);
    });

    // Render fresh overlay to test Shelf & Esc.
    render(<ScreenshotOverlay />);
    const canvases = screen.getAllByTestId("screenshot-canvas");
    fireEvent.mouseDown(canvases[1], { button: 0, clientX: 50, clientY: 50 });
    fireEvent.mouseMove(canvases[1], { clientX: 250, clientY: 200 });
    fireEvent.mouseUp(canvases[1]);

    const shelfBtns = await screen.findAllByTestId("capture-shelf-btn");
    fireEvent.click(shelfBtns[shelfBtns.length - 1]);
    await waitFor(() => {
      expect(shelfSpy).toHaveBeenCalledTimes(1);
    });

    fireEvent.keyDown(window, { key: "Escape" });
    expect(cancelSpy).toHaveBeenCalled();
  });

  it("places multiline inline Text editor, keeps Enter for newlines, commits on Ctrl+Enter, and renders every line", async () => {
    const ctxMock = mockCanvas2dContext();
    render(<ScreenshotOverlay />);

    const canvas = screen.getByTestId("screenshot-canvas");
    fireEvent.mouseDown(canvas, { button: 0, clientX: 80, clientY: 80 });
    fireEvent.mouseMove(canvas, { clientX: 480, clientY: 360 });
    fireEvent.mouseUp(canvas);

    await screen.findByTestId("capture-annotation-toolbar");

    // Switch to Text tool and click inside selection.
    fireEvent.click(screen.getByTestId("capture-tool-text"));
    fireEvent.mouseDown(canvas, { button: 0, clientX: 160, clientY: 160 });
    fireEvent.mouseUp(canvas);

    const input = await screen.findByTestId("capture-text-input");
    expect(input.tagName).toBe("TEXTAREA");
    // Immediate focus bounce right after mouseup must NOT dismiss the input.
    fireEvent.blur(input);
    expect(screen.getByTestId("capture-text-input")).toBeInTheDocument();

    // Plain Enter must keep editor open so users can add multiple lines.
    fireEvent.change(input, { target: { value: "Line 1" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(screen.getByTestId("capture-text-input")).toBeInTheDocument();

    fireEvent.change(input, { target: { value: "Line 1\nLine 2" } });
    fireEvent.keyDown(input, { key: "Enter", ctrlKey: true });

    expect(screen.queryByTestId("capture-text-input")).not.toBeInTheDocument();
    expect(screen.getByTestId("capture-undo-btn")).not.toBeDisabled();
    await waitFor(() => {
      const drawnLines = ctxMock.fillText.mock.calls.map((c) => c[0]);
      expect(drawnLines).toContain("Line 1");
      expect(drawnLines).toContain("Line 2");
    });
  });

  it("replaces default WebView2 right-click menu with custom Kestrel Capture context menu", async () => {
    const cancelSpy = vi
      .spyOn(tauriBridge, "cancelScreenCapture")
      .mockResolvedValue();

    render(<ScreenshotOverlay />);
    const overlay = screen.getByTestId("screenshot-overlay");

    // Right-click before selection shows Select Full Screen & Exit Capture and suppresses native menu.
    const preventEvent = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: 300,
      clientY: 220,
    });
    overlay.dispatchEvent(preventEvent);
    expect(preventEvent.defaultPrevented).toBe(true);

    expect(await screen.findByTestId("capture-context-menu")).toBeInTheDocument();
    expect(screen.queryByTestId("capture-ctx-copy")).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("capture-ctx-fullscreen"));
    expect(await screen.findByTestId("capture-action-toolbar")).toBeInTheDocument();

    // Right-click with an active selection reveals Copy, Save, Reselect Area, and Exit Capture.
    fireEvent.contextMenu(overlay, { clientX: 400, clientY: 260 });
    expect(await screen.findByTestId("capture-ctx-copy")).toBeInTheDocument();
    expect(screen.getByTestId("capture-ctx-reselect")).toBeInTheDocument();

    fireEvent.click(screen.getByTestId("capture-ctx-reselect"));
    expect(
      screen.queryByTestId("capture-action-toolbar"),
    ).not.toBeInTheDocument();

    // Right-click -> Exit Capture closes capture cleanly.
    fireEvent.contextMenu(overlay, { clientX: 400, clientY: 260 });
    fireEvent.click(await screen.findByTestId("capture-ctx-exit"));
    expect(cancelSpy).toHaveBeenCalledTimes(1);
  });

  it("renders all 4 capture modes and snaps in Window mode and Fullscreen mode", async () => {
    render(<ScreenshotOverlay />);

    expect(screen.getByTestId("capture-mode-bar")).toBeInTheDocument();
    expect(screen.getByTestId("capture-mode-rectangle")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByTestId("capture-mode-window")).toBeInTheDocument();
    expect(screen.getByTestId("capture-mode-fullscreen")).toBeInTheDocument();
    expect(screen.getByTestId("capture-mode-freeform")).toBeInTheDocument();

    // Wait for mock frameMeta (windows list) to load.
    await waitFor(() => {
      expect(tauriBridge.getActiveCaptureFrame).toHaveBeenCalled();
    });

    // Switch to Window mode, hover topmost window "Notes", and click to snap selection.
    fireEvent.click(screen.getByTestId("capture-mode-window"));
    expect(screen.getByTestId("capture-mode-window")).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    const canvas = screen.getByTestId("screenshot-canvas");
    fireEvent.mouseMove(canvas, { clientX: 300, clientY: 200 });
    fireEvent.mouseDown(canvas, { button: 0, clientX: 300, clientY: 200 });
    fireEvent.mouseUp(canvas);

    expect(await screen.findByTestId("capture-dimensions-badge")).toHaveTextContent(
      "320 × 220",
    );
    expect(screen.getByTestId("capture-action-toolbar")).toBeInTheDocument();

    // 1-click Fullscreen selects entire viewport immediately.
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;
    fireEvent.click(screen.getByTestId("capture-mode-fullscreen"));
    expect(screen.getByTestId("capture-mode-fullscreen")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(await screen.findByTestId("capture-dimensions-badge")).toHaveTextContent(
      `${vw} × ${vh}`,
    );
    expect(screen.getByTestId("capture-action-toolbar")).toBeInTheDocument();
  });

  it("draws a Freeform lasso polygon, computes bounds, clips export canvas, and copies", async () => {
    const ctxMock = mockCanvas2dContext();
    const copySpy = vi
      .spyOn(tauriBridge, "copyCaptureToClipboard")
      .mockResolvedValue({
        action: "copy",
        width: 200,
        height: 150,
        filePath: null,
        message: "Copied screenshot (200×150)",
      });

    render(<ScreenshotOverlay />);

    fireEvent.click(screen.getByTestId("capture-mode-freeform"));
    expect(screen.getByTestId("capture-mode-freeform")).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    const canvas = screen.getByTestId("screenshot-canvas");
    fireEvent.mouseDown(canvas, { button: 0, clientX: 100, clientY: 100 });
    fireEvent.mouseMove(canvas, { clientX: 300, clientY: 120 });
    fireEvent.mouseMove(canvas, { clientX: 280, clientY: 250 });
    fireEvent.mouseMove(canvas, { clientX: 120, clientY: 230 });
    fireEvent.mouseUp(canvas);

    expect(await screen.findByTestId("capture-dimensions-badge")).toHaveTextContent(
      "200 × 150",
    );
    expect(screen.getByTestId("capture-action-toolbar")).toBeInTheDocument();

    ctxMock.clip.mockClear();
    fireEvent.click(screen.getByTestId("capture-copy-btn"));
    await waitFor(() => {
      expect(copySpy).toHaveBeenCalledTimes(1);
    });
    expect(copySpy.mock.calls[0][0]).toBe(200);
    expect(copySpy.mock.calls[0][1]).toBe(150);
    expect(ctxMock.clip).toHaveBeenCalled();
  });
});
