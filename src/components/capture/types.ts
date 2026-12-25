export type CaptureMode = "rectangle" | "window" | "fullscreen" | "freeform";

export type CaptureTool =
  | "select"
  | "pen"
  | "arrow"
  | "rect"
  | "highlight"
  | "blur"
  | "text"
  | "eyedropper";

export interface Point {
  x: number;
  y: number;
}

export interface SelectionRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface BaseAnnotation {
  id: string;
  color: string;
  strokeWidth: number;
}

export interface PenAnnotation extends BaseAnnotation {
  kind: "pen" | "highlight";
  points: Point[];
}

export interface ShapeAnnotation extends BaseAnnotation {
  kind: "arrow" | "rect" | "blur";
  start: Point;
  end: Point;
}

export interface TextAnnotation extends BaseAnnotation {
  kind: "text";
  position: Point;
  text: string;
  fontSize: number;
}

export type CaptureAnnotation =
  | PenAnnotation
  | ShapeAnnotation
  | TextAnnotation;

export interface CaptureColorSwatch {
  id: string;
  label: string;
  hex: string;
}

export const CAPTURE_COLORS: CaptureColorSwatch[] = [
  { id: "red", label: "Coral Red", hex: "#EF4444" },
  { id: "sunset", label: "Sunset Peach", hex: "#F5B69E" },
  { id: "amber", label: "Amber Gold", hex: "#F59E0B" },
  { id: "emerald", label: "Emerald", hex: "#10B981" },
  { id: "sky", label: "Sky Blue", hex: "#8DB9F0" },
  { id: "white", label: "White", hex: "#FFFFFF" },
  { id: "ink", label: "Deep Indigo", hex: "#1E1D3A" },
];

export const STROKE_PRESETS = [
  { id: "s", label: "S", width: 2.5, fontSize: 15 },
  { id: "m", label: "M", width: 4, fontSize: 20 },
  { id: "l", label: "L", width: 6.5, fontSize: 26 },
] as const;

export type ResizeHandle =
  | "nw"
  | "n"
  | "ne"
  | "e"
  | "se"
  | "s"
  | "sw"
  | "w"
  | "move";
