import {
  ArrowArcLeft,
  ArrowCounterClockwise,
  Copy,
  CornersOut,
  Eyedropper,
  FloppyDisk,
  FolderSimplePlus,
  Paperclip,
  PushPin,
  QrCode,
  Record,
  Scan,
  X,
} from "@phosphor-icons/react";

import { useI18n } from "../../lib/i18n";

interface CaptureContextMenuProps {
  x: number;
  y: number;
  viewportWidth: number;
  viewportHeight: number;
  hasSelection: boolean;
  canUndo: boolean;
  busy: boolean;
  onCopy: () => void;
  onSave: () => void;
  onSaveAs: () => void;
  onSendToShelf: () => void;
  onOcr: () => void;
  onQr: () => void;
  onRecord: () => void;
  onPickColor: () => void;
  onPin: () => void;
  onUndo: () => void;
  onSelectFullScreen: () => void;
  onClearSelection: () => void;
  onCancel: () => void;
}

export function CaptureContextMenu({
  x,
  y,
  viewportWidth,
  viewportHeight,
  hasSelection,
  canUndo,
  busy,
  onCopy,
  onSave,
  onSaveAs,
  onSendToShelf,
  onOcr,
  onQr,
  onRecord,
  onPickColor,
  onPin,
  onUndo,
  onSelectFullScreen,
  onClearSelection,
  onCancel,
}: CaptureContextMenuProps) {
  const { tx } = useI18n();
  const menuW = 232;
  const menuH = hasSelection ? 430 : 126;
  const margin = 8;
  const left = Math.max(margin, Math.min(x, viewportWidth - menuW - margin));
  const top = Math.max(margin, Math.min(y, viewportHeight - menuH - margin));

  const itemClass =
    "flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] font-medium text-[#E9E8F8] transition-colors hover:bg-[#22253A] disabled:cursor-not-allowed disabled:opacity-40";

  return (
    <div
      role="menu"
      aria-label="Kestrel Capture menu"
      data-testid="capture-context-menu"
      style={{ left, top, width: menuW }}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      className="fixed z-50 rounded-xl border border-[#2E314A] bg-[#131422]/96 p-1.5 shadow-2xl backdrop-blur-xl"
    >
      {hasSelection && (
        <>
          <button
            type="button"
            role="menuitem"
            disabled={busy}
            data-testid="capture-ctx-copy"
            onClick={onCopy}
            className={itemClass}
          >
            <span className="flex items-center gap-2">
              <Copy className="h-3.5 w-3.5 text-[#8DB9F0]" weight="duotone" />
              <span>{tx("Copy", "Sao chép")}</span>
            </span>
            <span className="font-mono text-[11px] text-[#8E91B5]">Ctrl+C</span>
          </button>

          <button
            type="button"
            role="menuitem"
            disabled={busy}
            data-testid="capture-ctx-save"
            onClick={onSave}
            className={itemClass}
          >
            <span className="flex items-center gap-2">
              <FloppyDisk
                className="h-3.5 w-3.5 text-[#B4B6D0]"
                weight="duotone"
              />
              <span>{tx("Save", "Lưu ảnh")}</span>
            </span>
            <span className="font-mono text-[11px] text-[#8E91B5]">Ctrl+S</span>
          </button>

          <button
            type="button"
            role="menuitem"
            disabled={busy}
            data-testid="capture-ctx-save-as"
            onClick={onSaveAs}
            className={itemClass}
          >
            <span className="flex items-center gap-2">
              <FolderSimplePlus
                className="h-3.5 w-3.5 text-[#B4B6D0]"
                weight="duotone"
              />
              <span>{tx("Save As…", "Lưu thành…")}</span>
            </span>
            <span className="font-mono text-[11px] text-[#8E91B5]">
              Ctrl+⇧+S
            </span>
          </button>

          <button
            type="button"
            role="menuitem"
            disabled={busy}
            data-testid="capture-ctx-ocr"
            onClick={onOcr}
            className={itemClass}
          >
            <span className="flex items-center gap-2">
              <Scan className="h-3.5 w-3.5 text-emerald-300" weight="bold" />
              <span>{tx("Copy Text (OCR)", "Quét chữ (OCR)")}</span>
            </span>
            <span className="font-mono text-[11px] text-[#8E91B5]">O</span>
          </button>

          <button
            type="button"
            role="menuitem"
            disabled={busy}
            data-testid="capture-ctx-qr"
            onClick={onQr}
            className={itemClass}
          >
            <span className="flex items-center gap-2">
              <QrCode className="h-3.5 w-3.5 text-sky-300" weight="bold" />
              <span>{tx("Scan QR Code", "Quét mã QR")}</span>
            </span>
            <span className="font-mono text-[11px] text-[#8E91B5]">Q</span>
          </button>

          <button
            type="button"
            role="menuitem"
            disabled={busy}
            data-testid="capture-ctx-record"
            onClick={onRecord}
            className={itemClass}
          >
            <span className="flex items-center gap-2">
              <Record className="h-3.5 w-3.5 text-rose-400" weight="fill" />
              <span>{tx("Record Region", "Quay vùng chọn")}</span>
            </span>
            <span className="font-mono text-[11px] text-[#8E91B5]">G</span>
          </button>

          <button
            type="button"
            role="menuitem"
            disabled={busy}
            data-testid="capture-ctx-pin"
            onClick={onPin}
            className={itemClass}
          >
            <span className="flex items-center gap-2">
              <PushPin className="h-3.5 w-3.5 text-[#8DB9F0]" weight="duotone" />
              <span>{tx("Pin to Screen", "Ghim lên màn hình")}</span>
            </span>
            <span className="font-mono text-[11px] text-[#8E91B5]">Ctrl+P</span>
          </button>

          <button
            type="button"
            role="menuitem"
            disabled={busy}
            data-testid="capture-ctx-shelf"
            onClick={onSendToShelf}
            className={itemClass}
          >
            <span className="flex items-center gap-2">
              <Paperclip
                className="h-3.5 w-3.5 text-[#F5B69E]"
                weight="duotone"
              />
              <span>{tx("Send to Shelf", "Gửi lên Kệ file")}</span>
            </span>
          </button>

          <div className="my-1 h-px bg-[#262942]" />

          <button
            type="button"
            role="menuitem"
            disabled={!canUndo}
            data-testid="capture-ctx-undo"
            onClick={onUndo}
            className={itemClass}
          >
            <span className="flex items-center gap-2">
              <ArrowArcLeft className="h-3.5 w-3.5 text-[#B4B6D0]" />
              <span>{tx("Undo", "Hoàn tác")}</span>
            </span>
            <span className="font-mono text-[11px] text-[#8E91B5]">Ctrl+Z</span>
          </button>

          <button
            type="button"
            role="menuitem"
            data-testid="capture-ctx-reselect"
            onClick={onClearSelection}
            className={itemClass}
          >
            <span className="flex items-center gap-2">
              <ArrowCounterClockwise className="h-3.5 w-3.5 text-[#B4B6D0]" />
              <span>{tx("Reselect Area", "Chọn lại vùng")}</span>
            </span>
          </button>
        </>
      )}

      <button
        type="button"
        role="menuitem"
        data-testid="capture-ctx-eyedropper"
        onClick={onPickColor}
        className={itemClass}
      >
        <span className="flex items-center gap-2">
          <Eyedropper className="h-3.5 w-3.5 text-amber-300" weight="duotone" />
          <span>{tx("Color Picker (Loupe)", "Hút màu (Kính lúp)")}</span>
        </span>
        <span className="font-mono text-[11px] text-[#8E91B5]">I</span>
      </button>

      <button
        type="button"
        role="menuitem"
        data-testid="capture-ctx-fullscreen"
        onClick={onSelectFullScreen}
        className={itemClass}
      >
        <span className="flex items-center gap-2">
          <CornersOut className="h-3.5 w-3.5 text-[#8DB9F0]" weight="duotone" />
          <span>{tx("Select Full Screen", "Chọn toàn màn hình")}</span>
        </span>
        <span className="font-mono text-[11px] text-[#8E91B5]">Ctrl+A</span>
      </button>

      <div className="my-1 h-px bg-[#262942]" />

      <button
        type="button"
        role="menuitem"
        data-testid="capture-ctx-exit"
        onClick={onCancel}
        className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] font-medium text-[#F29BA8] transition-colors hover:bg-[#3A1E29]"
      >
        <span className="flex items-center gap-2">
          <X className="h-3.5 w-3.5" weight="bold" />
          <span>{tx("Exit Capture", "Thoát chụp ảnh")}</span>
        </span>
        <span className="font-mono text-[11px] text-[#F29BA8]/75">Esc</span>
      </button>
    </div>
  );
}
