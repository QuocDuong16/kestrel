import {
  AppWindow,
  VinylRecord,
  File,
  FileZip,
  FileCode,
  FileImage,
  FileXls,
  FileText,
  FilmStrip,
  MusicNotes,
} from "@phosphor-icons/react";

import { extractFileExtension } from "../lib/format";
import type { DownloadEngine } from "../lib/tauri";

interface FileTypeBadgeProps {
  filename: string;
  engine: DownloadEngine;
}

type FileCategory =
  | "video"
  | "audio"
  | "archive"
  | "installer"
  | "disk"
  | "document"
  | "spreadsheet"
  | "image"
  | "code"
  | "generic";

const EXT_CATEGORY_MAP: Record<string, FileCategory> = {
  // Video
  mp4: "video",
  mkv: "video",
  webm: "video",
  mov: "video",
  avi: "video",
  m4v: "video",
  flv: "video",
  wmv: "video",
  // Audio
  mp3: "audio",
  flac: "audio",
  wav: "audio",
  m4a: "audio",
  ogg: "audio",
  opus: "audio",
  aac: "audio",
  // Archives
  zip: "archive",
  rar: "archive",
  "7z": "archive",
  tar: "archive",
  gz: "archive",
  tgz: "archive",
  bz2: "archive",
  xz: "archive",
  zst: "archive",
  // Installers & executables
  exe: "installer",
  msi: "installer",
  msix: "installer",
  dmg: "installer",
  pkg: "installer",
  deb: "installer",
  rpm: "installer",
  apk: "installer",
  appimage: "installer",
  // Disk images
  iso: "disk",
  img: "disk",
  vhd: "disk",
  vhdx: "disk",
  // Documents
  pdf: "document",
  doc: "document",
  docx: "document",
  txt: "document",
  md: "document",
  rtf: "document",
  epub: "document",
  // Spreadsheets / slides
  xls: "spreadsheet",
  xlsx: "spreadsheet",
  csv: "spreadsheet",
  ppt: "spreadsheet",
  pptx: "spreadsheet",
  // Images
  png: "image",
  jpg: "image",
  jpeg: "image",
  webp: "image",
  gif: "image",
  svg: "image",
  bmp: "image",
  ico: "image",
  // Code
  json: "code",
  yaml: "code",
  yml: "code",
  toml: "code",
  js: "code",
  ts: "code",
  py: "code",
  rs: "code",
};

function resolveCategory(ext: string, engine: DownloadEngine): FileCategory {
  if (ext && EXT_CATEGORY_MAP[ext]) {
    return EXT_CATEGORY_MAP[ext];
  }
  if (engine === "ytdlp") {
    return "video";
  }
  return "generic";
}

function getCategoryVisual(category: FileCategory) {
  switch (category) {
    case "video":
      return {
        icon: FilmStrip,
        boxClass: "border-sky-accent/35 bg-sky-soft text-sky-text",
        tagClass: "bg-sky-accent/25 text-sky-text",
      };
    case "audio":
      return {
        icon: MusicNotes,
        boxClass: "border-sunset-accent/40 bg-sunset-soft text-sunset-text",
        tagClass: "bg-sunset-accent/30 text-sunset-text",
      };
    case "archive":
      return {
        icon: FileZip,
        boxClass: "border-sunset-accent/40 bg-sunset-soft text-sunset-text",
        tagClass: "bg-sunset-accent/30 text-sunset-text",
      };
    case "installer":
      return {
        icon: AppWindow,
        boxClass: "border-sky-accent/35 bg-sky-soft text-sky-text",
        tagClass: "bg-sky-accent/25 text-sky-text",
      };
    case "disk":
      return {
        icon: VinylRecord,
        boxClass: "border-border-strong bg-recessed text-ink-secondary",
        tagClass: "bg-subtle text-ink-secondary",
      };
    case "document":
      return {
        icon: FileText,
        boxClass: "border-status-ready/30 bg-status-ready-soft text-status-ready",
        tagClass: "bg-status-ready-soft text-status-ready",
      };
    case "spreadsheet":
      return {
        icon: FileXls,
        boxClass: "border-status-ready/30 bg-status-ready-soft text-status-ready",
        tagClass: "bg-status-ready-soft text-status-ready",
      };
    case "image":
      return {
        icon: FileImage,
        boxClass: "border-sky-accent/35 bg-sky-soft text-sky-text",
        tagClass: "bg-sky-accent/25 text-sky-text",
      };
    case "code":
      return {
        icon: FileCode,
        boxClass: "border-border-strong bg-recessed text-ink-secondary",
        tagClass: "bg-subtle text-ink-secondary",
      };
    default:
      return {
        icon: File,
        boxClass: "border-border-subtle bg-recessed text-ink-secondary",
        tagClass: "bg-subtle text-ink-muted",
      };
  }
}

export function FileTypeBadge({ filename, engine }: FileTypeBadgeProps) {
  const ext = extractFileExtension(filename);
  const category = resolveCategory(ext, engine);
  const { icon: Icon, boxClass, tagClass } = getCategoryVisual(category);
  const shortExt = ext ? ext.slice(0, 4).toUpperCase() : engine === "ytdlp" ? "VID" : "FILE";

  return (
    <div
      data-testid="file-type-badge"
      data-category={category}
      aria-hidden="true"
      className={`flex h-10 w-11 shrink-0 flex-col items-center justify-center gap-0.5 rounded-lg border ${boxClass}`}
    >
      <Icon className="h-4 w-4" weight="duotone" />
      <span
        className={`rounded px-1 font-mono text-[11px] font-semibold leading-none tracking-tight ${tagClass}`}
      >
        {shortExt}
      </span>
    </div>
  );
}
