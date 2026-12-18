import {
  ArrowArcLeft,
  ArrowArcRight,
  ArrowUpRight,
  CircleNotch,
  Copy,
  Cursor,
  Eyedropper,
  FloppyDisk,
  FolderSimplePlus,
  GridFour,
  Highlighter,
  Paperclip,
  PencilSimple,
  PushPin,
  QrCode,
  Record,
  Scan,
  Square,
  TextT,
  X,
} from "@phosphor-icons/react";
import { useState } from "react";

import { useI18n } from "../../lib/i18n";
import type { RecordingFormat } from "../../lib/tauri";
import {
  CAPTURE_COLORS,
  STROKE_PRESETS,
  type CaptureTool,
  type SelectionRect,
} from "./types";

interface CaptureToolbarProps {
  selection: SelectionRect;
  viewportWidth: number;
  viewportHeight: number;
  activeTool: CaptureTool;
  activeColor: string;
  activeStrokeWidth: number;
  recordFormat: RecordingFormat;
  canUndo: boolean;
  canRedo: boolean;
  busyAction:
    | "copy"
    | "save"
    | "save-as"
    | "shelf"
    | "ocr"
    | "pin"
    | "qr"
    | "record"
    | null;
  onSelectTool: (tool: CaptureTool) => void;
  onSelectColor: (hex: string) => void;
  onSelectStroke: (width: number, fontSize: number) => void;
  onToggleRecordFormat: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onCopy: () => void;
  onSave: () => void;
  onSaveAs: () => void;
  onSendToShelf: () => void;
  onOcr: () => void;
  onQr: () => void;
  onRecord: () => void;
  onPin: () => void;
  onCancel: () => void;
}

const TOOL_BUTTONS: {
  id: CaptureTool;
  label: string;
  labelVi: string;
  shortcut: string;
  Icon: typeof Cursor;
}[] = [
  { id: "select", label: "Move / Resize", labelVi: "Di chuyển / Đổi cỡ", shortcut: "V", Icon: Cursor },
  { id: "pen", label: "Freehand Pen", labelVi: "Bút vẽ tự do", shortcut: "P", Icon: PencilSimple },
  { id: "arrow", label: "Arrow", labelVi: "Mũi tên", shortcut: "A", Icon: ArrowUpRight },
  { id: "rect", label: "Rectangle", labelVi: "Hình chữ nhật", shortcut: "R", Icon: Square },
  { id: "highlight", label: "Highlighter", labelVi: "Bút đánh dấu", shortcut: "H", Icon: Highlighter },
  { id: "blur", label: "Mosaic Blur (Hide secrets)", labelVi: "Làm mờ ô vuông (Che thông tin nhạy cảm)", shortcut: "B", Icon: GridFour },
  { id: "text", label: "Add Text", labelVi: "Chèn chữ", shortcut: "T", Icon: TextT },
  { id: "eyedropper", label: "Color Picker (8× Loupe)", labelVi: "Hút màu (Kính lúp 8×)", shortcut: "I", Icon: Eyedropper },
];

export function CaptureToolbar({
  selection,
  viewportWidth,
  viewportHeight,
  activeTool,
  activeColor,
  activeStrokeWidth,
  recordFormat,
  canUndo,
  canRedo,
  busyAction,
  onSelectTool,
  onSelectColor,
  onSelectStroke,
  onToggleRecordFormat,
  onUndo,
  onRedo,
  onCopy,
  onSave,
  onSaveAs,
  onSendToShelf,
  onOcr,
  onQr,
  onRecord,
  onPin,
  onCancel,
}: CaptureToolbarProps) {
  const { tx } = useI18n();
  const [styleMenuOpen, setStyleMenuOpen] = useState(false);

  const margin = 10;
  const actionBarW = 626;
  const actionBarH = 42;
  const toolBarW = 44;
  const toolBarH = 392;

  // Action bar prefers bottom-right outside selection; flips above or inside if near screen edge.
  let actionLeft = selection.x + selection.w - actionBarW;
  actionLeft = Math.max(margin, Math.min(actionLeft, viewportWidth - actionBarW - margin));

  let actionTop = selection.y + selection.h + margin;
  if (actionTop + actionBarH > viewportHeight - margin) {
    actionTop =
      selection.y - actionBarH - margin >= margin
        ? selection.y - actionBarH - margin
        : Math.max(margin, viewportHeight - actionBarH - margin);
  }

  // Annotation toolbar prefers right side of selection; flips left or inside if near right edge.
  let toolLeft = selection.x + selection.w + margin;
  if (toolLeft + toolBarW > viewportWidth - margin) {
    toolLeft =
      selection.x - toolBarW - margin >= margin
        ? selection.x - toolBarW - margin
        : Math.max(margin, viewportWidth - toolBarW - margin);
  }

  let toolTop = selection.y;
  if (toolTop + toolBarH > viewportHeight - margin) {
    toolTop = Math.max(margin, viewportHeight - toolBarH - margin);
  }

  const popoverOnLeft = toolLeft + toolBarW + 216 > viewportWidth - margin;

  return (
    <>
      {/* Vertical Lightshot-style Annotation Toolbar */}
      <div
        data-testid="capture-annotation-toolbar"
        onMouseDown={(e) => e.stopPropagation()}
        style={{ left: toolLeft, top: toolTop }}
        className="fixed z-30 flex w-11 flex-col items-center gap-1 rounded-2xl border border-[#2E314A] bg-[#131422]/96 p-1.5 text-[#E9E8F8] shadow-[0_14px_32px_-8px_rgba(0,0,0,0.75)] backdrop-blur-xl"
      >
        {TOOL_BUTTONS.map(({ id, label, labelVi, shortcut, Icon }) => {
          const active = activeTool === id;
          return (
            <button
              key={id}
              type="button"
              data-testid={`capture-tool-${id}`}
              aria-label={label}
              aria-pressed={active}
              title={`${tx(label, labelVi)} (${shortcut})`}
              onClick={() => onSelectTool(id)}
              className={`flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl transition-colors ${
                active
                  ? "bg-[#8DB9F0] text-[#11182B]"
                  : "text-[#B6B8D6] hover:bg-[#E9E8F8]/10 hover:text-[#E9E8F8]"
              }`}
            >
              <Icon className="h-4 w-4" weight={active ? "bold" : "regular"} />
            </button>
          );
        })}

        <div className="my-0.5 h-px w-6 bg-[#E9E8F8]/14" />

        {/* Color & Stroke Picker Trigger */}
        <div className="relative">
          <button
            type="button"
            data-testid="capture-style-trigger"
            aria-label="Color and stroke width"
            title={tx("Color & Stroke size", "Màu mực & Cỡ nét")}
            onClick={() => setStyleMenuOpen((prev) => !prev)}
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-xl border border-[#E9E8F8]/14 bg-[#E9E8F8]/[0.06] transition-colors hover:border-[#8DB9F0]/60"
          >
            <span
              className="h-4 w-4 rounded-full ring-2 ring-[#E9E8F8]/40"
              style={{ backgroundColor: activeColor }}
            />
          </button>

          {styleMenuOpen && (
            <div
              data-testid="capture-style-popover"
              className={`absolute top-0 z-40 w-52 rounded-2xl border border-[#2E314A] bg-[#131422]/98 p-3 shadow-2xl backdrop-blur-xl ${
                popoverOnLeft ? "right-11" : "left-11"
              }`}
            >
              <div className="mb-2 text-[11px] font-medium text-[#A2A4C6]">
                {tx("Ink Color", "Màu mực")}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {CAPTURE_COLORS.map((swatch) => {
                  const selected = swatch.hex === activeColor;
                  return (
                    <button
                      key={swatch.id}
                      type="button"
                      aria-label={swatch.label}
                      title={swatch.label}
                      onClick={() => onSelectColor(swatch.hex)}
                      className={`h-6 w-6 cursor-pointer rounded-full transition-transform hover:scale-110 ${
                        selected
                          ? "ring-2 ring-[#8DB9F0] ring-offset-2 ring-offset-[#131422]"
                          : "ring-1 ring-[#E9E8F8]/25"
                      }`}
                      style={{ backgroundColor: swatch.hex }}
                    />
                  );
                })}
              </div>

              <div className="mt-3 mb-1.5 text-[11px] font-medium text-[#A2A4C6]">
                {tx("Stroke & Text Size", "Cỡ nét & Cỡ chữ")}
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {STROKE_PRESETS.map((preset) => {
                  const selected = activeStrokeWidth === preset.width;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => {
                        onSelectStroke(preset.width, preset.fontSize);
                        setStyleMenuOpen(false);
                      }}
                      className={`h-7 cursor-pointer rounded-lg border text-xs font-semibold transition-colors ${
                        selected
                          ? "border-[#8DB9F0] bg-[#8DB9F0]/22 text-[#8DB9F0]"
                          : "border-[#2E314A] bg-[#1B1D30] text-[#B6B8D6] hover:text-[#E9E8F8]"
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <button
          type="button"
          data-testid="capture-undo-btn"
          disabled={!canUndo}
          onClick={onUndo}
          aria-label="Undo annotation"
          title={tx("Undo (Ctrl+Z)", "Hoàn tác (Ctrl+Z)")}
          className="flex h-7 w-8 cursor-pointer items-center justify-center rounded-xl text-[#B6B8D6] transition-colors hover:bg-[#E9E8F8]/10 hover:text-[#E9E8F8] disabled:cursor-not-allowed disabled:opacity-35"
        >
          <ArrowArcLeft className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          data-testid="capture-redo-btn"
          disabled={!canRedo}
          onClick={onRedo}
          aria-label="Redo annotation"
          title={tx("Redo (Ctrl+Y)", "Làm lại (Ctrl+Y)")}
          className="flex h-7 w-8 cursor-pointer items-center justify-center rounded-xl text-[#B6B8D6] transition-colors hover:bg-[#E9E8F8]/10 hover:text-[#E9E8F8] disabled:cursor-not-allowed disabled:opacity-35"
        >
          <ArrowArcRight className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Horizontal Lightshot-style Action Bar — 3 calm obsidian clusters */}
      <div
        data-testid="capture-action-toolbar"
        onMouseDown={(e) => e.stopPropagation()}
        style={{ left: actionLeft, top: actionTop }}
        className="fixed z-30 flex h-10.5 items-center gap-1 whitespace-nowrap rounded-2xl border border-[#2E314A] bg-[#131422]/96 px-2 text-[#E9E8F8] shadow-[0_14px_32px_-8px_rgba(0,0,0,0.75)]"
      >
        {/* Cluster 1: Primary output */}
        <button
          type="button"
          data-testid="capture-copy-btn"
          disabled={busyAction !== null}
          onClick={onCopy}
          title={tx("Copy to Clipboard (Ctrl+C / Enter)", "Sao chép vào Clipboard (Ctrl+C / Enter)")}
          className="inline-flex h-7.5 cursor-pointer items-center gap-1.5 rounded-xl bg-[#8DB9F0] px-3 text-xs font-semibold text-[#11182B] transition-colors hover:bg-[#A4C8F5] disabled:opacity-55"
        >
          {busyAction === "copy" ? (
            <CircleNotch className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Copy className="h-3.5 w-3.5" weight="bold" />
          )}
          <span>{tx("Copy", "Chép")}</span>
        </button>

        <button
          type="button"
          data-testid="capture-save-btn"
          disabled={busyAction !== null}
          onClick={onSave}
          title={tx(
            "Quick Save PNG to Screenshots folder (Ctrl+S)",
            "Lưu nhanh PNG vào thư mục Ảnh chụp (Ctrl+S)",
          )}
          className="inline-flex h-7.5 cursor-pointer items-center gap-1.5 rounded-xl border border-[#E9E8F8]/14 bg-[#E9E8F8]/[0.06] px-2.5 text-xs font-medium text-[#E9E8F8] transition-colors hover:border-[#8DB9F0]/55 hover:bg-[#8DB9F0]/16 disabled:opacity-55"
        >
          {busyAction === "save" ? (
            <CircleNotch className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <FloppyDisk className="h-3.5 w-3.5 text-[#8DB9F0]" />
          )}
          <span>{tx("Save", "Lưu")}</span>
        </button>

        <button
          type="button"
          data-testid="capture-save-as-btn"
          disabled={busyAction !== null}
          onClick={onSaveAs}
          aria-label="Save Screenshot As"
          title={tx("Save As… (Ctrl+Shift+S)", "Lưu thành… (Ctrl+Shift+S)")}
          className="flex h-7.5 w-7.5 cursor-pointer items-center justify-center rounded-xl border border-[#E9E8F8]/14 bg-[#E9E8F8]/[0.06] text-[#C9CBE6] transition-colors hover:border-[#8DB9F0]/55 hover:text-[#E9E8F8] disabled:opacity-55"
        >
          {busyAction === "save-as" ? (
            <CircleNotch className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <FolderSimplePlus className="h-3.5 w-3.5" />
          )}
        </button>

        <span aria-hidden="true" className="mx-0.5 h-4 w-px bg-[#E9E8F8]/14" />

        {/* Cluster 2: Smart extraction & recording */}
        <button
          type="button"
          data-testid="capture-ocr-btn"
          disabled={busyAction !== null}
          onClick={onOcr}
          title={tx("Copy Text via Offline OCR (O)", "Quét chữ ngoại tuyến OCR (O)")}
          className={`inline-flex h-7.5 cursor-pointer items-center gap-1.5 rounded-xl border px-2.5 text-xs font-medium transition-colors disabled:opacity-55 ${
            busyAction === "ocr"
              ? "border-[#8DB9F0]/60 bg-[#8DB9F0]/20 text-[#8DB9F0]"
              : "border-[#E9E8F8]/14 bg-[#E9E8F8]/[0.06] text-[#E9E8F8] hover:border-[#8DB9F0]/55 hover:bg-[#8DB9F0]/14"
          }`}
        >
          {busyAction === "ocr" ? (
            <CircleNotch className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Scan className="h-3.5 w-3.5 text-[#C9CBE6]" weight="bold" />
          )}
          <span>OCR</span>
        </button>

        <button
          type="button"
          data-testid="capture-qr-btn"
          disabled={busyAction !== null}
          onClick={onQr}
          title={tx("Scan QR Code Offline (Q)", "Quét mã QR ngoại tuyến (Q)")}
          className={`inline-flex h-7.5 cursor-pointer items-center gap-1 rounded-xl border px-2 text-xs font-medium transition-colors disabled:opacity-55 ${
            busyAction === "qr"
              ? "border-[#8DB9F0]/60 bg-[#8DB9F0]/20 text-[#8DB9F0]"
              : "border-[#E9E8F8]/14 bg-[#E9E8F8]/[0.06] text-[#E9E8F8] hover:border-[#8DB9F0]/55 hover:bg-[#8DB9F0]/14"
          }`}
        >
          {busyAction === "qr" ? (
            <CircleNotch className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <QrCode className="h-3.5 w-3.5 text-[#C9CBE6]" weight="bold" />
          )}
          <span>QR</span>
        </button>

        <div className="inline-flex h-7.5 items-center overflow-hidden rounded-xl border border-[#E9E8F8]/14 bg-[#E9E8F8]/[0.06]">
          <button
            type="button"
            data-testid="capture-record-btn"
            disabled={busyAction !== null}
            onClick={onRecord}
            title={tx(
              `Record Region as ${recordFormat.toUpperCase()} (G)`,
              `Quay vùng chọn định dạng ${recordFormat.toUpperCase()} (G)`,
            )}
            className="inline-flex h-full cursor-pointer items-center gap-1.5 px-2.5 text-xs font-medium text-[#E9E8F8] transition-colors hover:bg-[#E9E8F8]/12 disabled:opacity-55"
          >
            {busyAction === "record" ? (
              <CircleNotch className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Record className="h-3.5 w-3.5 text-[#FB7185]" weight="fill" />
            )}
            <span>{tx("Rec", "Quay")}</span>
          </button>
          <button
            type="button"
            data-testid="capture-record-format-btn"
            disabled={busyAction !== null}
            onClick={onToggleRecordFormat}
            title={tx(
              "Switch recording format between MP4 and GIF",
              "Chuyển định dạng quay giữa MP4 và GIF",
            )}
            className="h-full cursor-pointer border-l border-[#E9E8F8]/14 px-1.5 font-mono text-[11px] font-semibold uppercase text-[#C9CBE6] transition-colors hover:bg-[#E9E8F8]/12 hover:text-[#E9E8F8] disabled:opacity-55"
          >
            {recordFormat}
          </button>
        </div>

        <span aria-hidden="true" className="mx-0.5 h-4 w-px bg-[#E9E8F8]/14" />

        {/* Cluster 3: Desktop handoff & exit */}
        <button
          type="button"
          data-testid="capture-pin-btn"
          disabled={busyAction !== null}
          onClick={onPin}
          title={tx(
            "Pin Screenshot on top of Desktop (Ctrl+P)",
            "Ghim ảnh nổi trên màn hình (Ctrl+P)",
          )}
          className="inline-flex h-7.5 cursor-pointer items-center gap-1.5 rounded-xl border border-[#E9E8F8]/14 bg-[#E9E8F8]/[0.06] px-2.5 text-xs font-medium text-[#E9E8F8] transition-colors hover:border-[#8DB9F0]/55 hover:bg-[#8DB9F0]/14 disabled:opacity-55"
        >
          {busyAction === "pin" ? (
            <CircleNotch className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <PushPin className="h-3.5 w-3.5 text-[#C9CBE6]" weight="duotone" />
          )}
          <span>{tx("Pin", "Ghim")}</span>
        </button>

        <button
          type="button"
          data-testid="capture-shelf-btn"
          disabled={busyAction !== null}
          onClick={onSendToShelf}
          title={tx(
            "Send straight to Dynamic Island File Shelf",
            "Gửi thẳng vào Kệ file trên Dynamic Island",
          )}
          className="inline-flex h-7.5 cursor-pointer items-center gap-1.5 rounded-xl border border-[#E9E8F8]/14 bg-[#E9E8F8]/[0.06] px-2.5 text-xs font-medium text-[#E9E8F8] transition-colors hover:border-[#8DB9F0]/55 hover:bg-[#8DB9F0]/14 disabled:opacity-55"
        >
          {busyAction === "shelf" ? (
            <CircleNotch className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <Paperclip className="h-3.5 w-3.5 text-[#C9CBE6]" weight="duotone" />
          )}
          <span>{tx("Shelf", "Kệ")}</span>
        </button>

        <button
          type="button"
          data-testid="capture-cancel-btn"
          onClick={onCancel}
          aria-label="Cancel capture"
          title={tx("Cancel (Esc)", "Hủy (Esc)")}
          className="flex h-7.5 w-7.5 cursor-pointer items-center justify-center rounded-xl border border-[#E9E8F8]/12 bg-[#E9E8F8]/[0.05] text-[#A2A4C6] transition-colors hover:border-[#FB7185]/50 hover:text-[#FB7185]"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </>
  );
}
