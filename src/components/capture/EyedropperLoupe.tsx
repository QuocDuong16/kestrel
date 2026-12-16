import { useEffect, useRef } from "react";

import { useI18n } from "../../lib/i18n";

export interface SampledPixelPatch {
  x: number;
  y: number;
  r: number;
  g: number;
  b: number;
  hex: string;
  rgb: string;
  /** 11 × 11 × 4 RGBA pixel data centered on the cursor. */
  patch: Uint8ClampedArray;
}

interface EyedropperLoupeProps {
  sample: SampledPixelPatch;
  viewportWidth: number;
  viewportHeight: number;
}

const GRID_SIZE = 11;
const CELL_PX = 10;
const CANVAS_PX = GRID_SIZE * CELL_PX;

export function EyedropperLoupe({
  sample,
  viewportWidth,
  viewportHeight,
}: EyedropperLoupeProps) {
  const { tx } = useI18n();
  const loupeCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = loupeCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.clearRect(0, 0, CANVAS_PX, CANVAS_PX);
    for (let gy = 0; gy < GRID_SIZE; gy++) {
      for (let gx = 0; gx < GRID_SIZE; gx++) {
        const idx = (gy * GRID_SIZE + gx) * 4;
        const r = sample.patch[idx] ?? 0;
        const g = sample.patch[idx + 1] ?? 0;
        const b = sample.patch[idx + 2] ?? 0;
        ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
        ctx.fillRect(gx * CELL_PX, gy * CELL_PX, CELL_PX, CELL_PX);
      }
    }

    // Subtle pixel gridlines
    ctx.strokeStyle = "rgba(255, 255, 255, 0.14)";
    ctx.lineWidth = 0.5;
    for (let i = 1; i < GRID_SIZE; i++) {
      const p = i * CELL_PX + 0.5;
      ctx.beginPath();
      ctx.moveTo(p, 0);
      ctx.lineTo(p, CANVAS_PX);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, p);
      ctx.lineTo(CANVAS_PX, p);
      ctx.stroke();
    }

    // Crisp double-contrast center target pixel highlight
    const center = Math.floor(GRID_SIZE / 2) * CELL_PX;
    ctx.strokeStyle = "#0F101B";
    ctx.lineWidth = 2.5;
    ctx.strokeRect(center - 0.5, center - 0.5, CELL_PX + 1, CELL_PX + 1);
    ctx.strokeStyle = "#FFFFFF";
    ctx.lineWidth = 1.5;
    ctx.strokeRect(center + 0.5, center + 0.5, CELL_PX - 1, CELL_PX - 1);
  }, [sample]);

  const cardW = 144;
  const cardH = 186;
  const offset = 22;
  const left =
    sample.x + offset + cardW > viewportWidth - 10
      ? Math.max(10, sample.x - offset - cardW)
      : sample.x + offset;
  const top =
    sample.y + offset + cardH > viewportHeight - 10
      ? Math.max(10, sample.y - offset - cardH)
      : sample.y + offset;

  return (
    <div
      data-testid="capture-eyedropper-loupe"
      style={{ left, top, width: cardW }}
      className="pointer-events-none fixed z-40 flex flex-col items-center gap-2 rounded-2xl border border-[#2E314A] bg-[#131422]/96 p-2.5 text-[#E9E8F8] shadow-2xl backdrop-blur-xl"
    >
      <canvas
        ref={loupeCanvasRef}
        width={CANVAS_PX}
        height={CANVAS_PX}
        className="rounded-xl ring-1 ring-[#E9E8F8]/20"
      />
      <div className="flex w-full items-center gap-2">
        <span
          className="h-5 w-5 shrink-0 rounded-md ring-1 ring-[#E9E8F8]/35"
          style={{ backgroundColor: sample.hex }}
        />
        <div className="min-w-0 flex-1 leading-tight">
          <div className="font-mono text-[12px] font-bold tracking-wide text-[#E9E8F8]">
            {sample.hex}
          </div>
          <div className="truncate font-mono text-[10px] text-[#A2A4C6]">
            {sample.rgb}
          </div>
        </div>
      </div>
      <div className="w-full text-center text-[10px] font-medium text-[#8E91B5]">
        {tx("Click HEX · ⇧Click RGB", "Bấm chép HEX · ⇧Bấm chép RGB")}
      </div>
    </div>
  );
}
