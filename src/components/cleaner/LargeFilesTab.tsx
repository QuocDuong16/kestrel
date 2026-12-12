import {
  CheckCircle,
  FileZip,
  FolderOpen,
  HardDrive,
  CircleNotch,
  ArrowsClockwise,
  Trash,
} from "@phosphor-icons/react";
import { useMemo } from "react";

import { formatBytes } from "../../lib/format";
import type { DeepCleanReport, LargeFileItem } from "../../lib/tauri";

interface LargeFilesTabProps {
  minSizeMb: number;
  files: LargeFileItem[];
  scanning: boolean;
  trashing: boolean;
  selectedPaths: Set<string>;
  report: DeepCleanReport | null;
  onChangeMinSize: (mb: number) => void;
  onScan: () => void;
  onTogglePath: (path: string) => void;
  onRevealPath: (path: string) => void;
  onTrashSelected: () => void;
}

const THRESHOLDS = [
  { mb: 100, label: "100 MB+" },
  { mb: 200, label: "200 MB+" },
  { mb: 500, label: "500 MB+" },
];

export function LargeFilesTab({
  minSizeMb,
  files,
  scanning,
  trashing,
  selectedPaths,
  report,
  onChangeMinSize,
  onScan,
  onTogglePath,
  onRevealPath,
  onTrashSelected,
}: LargeFilesTabProps) {
  const selectedBytes = useMemo(
    () =>
      files
        .filter((f) => selectedPaths.has(f.path))
        .reduce((sum, f) => sum + f.sizeBytes, 0),
    [files, selectedPaths],
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border-subtle bg-panel px-4 py-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 text-[11px] font-medium text-ink-muted">
            Minimum size:
          </span>
          {THRESHOLDS.map((opt) => (
            <button
              key={opt.mb}
              type="button"
              onClick={() => onChangeMinSize(opt.mb)}
              className={`h-7 cursor-pointer rounded-lg border px-2.5 text-[11.5px] font-medium transition-colors ${
                minSizeMb === opt.mb
                  ? "border-sky-accent bg-sky-soft text-sky-text"
                  : "border-border-subtle bg-recessed text-ink-secondary hover:border-border-strong hover:text-ink"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onScan}
            disabled={scanning || trashing}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border-subtle bg-subtle px-3 text-xs font-medium text-ink transition-colors hover:border-border-strong hover:bg-subtle-hover disabled:opacity-50"
          >
            <ArrowsClockwise
              className={`h-3.5 w-3.5 ${scanning ? "animate-spin" : ""}`}
            />
            <span>{scanning ? "Scanning..." : "Scan User Folders"}</span>
          </button>
          <button
            type="button"
            data-testid="large-files-trash-btn"
            onClick={onTrashSelected}
            disabled={scanning || trashing || selectedPaths.size === 0}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-cta px-3.5 text-xs font-semibold text-cta-ink transition-colors hover:bg-cta-hover disabled:opacity-50"
          >
            {trashing ? (
              <CircleNotch className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Trash className="h-3.5 w-3.5" />
            )}
            <span>Move to Recycle Bin ({formatBytes(selectedBytes)})</span>
          </button>
        </div>
      </div>

      {report && (
        <div className="rounded-xl border border-status-ready-dot/40 bg-status-ready-soft px-4 py-3 text-xs text-ink">
          <div className="flex items-center gap-2 font-semibold text-status-ready">
            <CheckCircle className="h-4 w-4 shrink-0" />
            <span>
              Moved {report.clearedTargets.length} large file(s) (
              {formatBytes(report.freedBytes)}) to the Recycle Bin.
            </span>
          </div>
        </div>
      )}

      {scanning ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-border-subtle bg-panel py-12 text-xs text-ink-secondary">
          <CircleNotch className="h-5 w-5 animate-spin text-sky-accent" />
          <span>Scanning Downloads, Desktop, Documents, and Videos...</span>
        </div>
      ) : files.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-border-subtle bg-panel py-12 text-xs text-ink-muted">
          <HardDrive className="h-5 w-5 opacity-70" />
          <span>
            No files larger than {minSizeMb} MB found in your user folders.
          </span>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-border-subtle bg-panel">
          <ul className="divide-y divide-border-subtle">
            {files.map((file) => {
              const checked = selectedPaths.has(file.path);
              return (
                <li
                  key={file.id}
                  className="flex items-center justify-between gap-3 px-4 py-2.5 transition-colors hover:bg-row-hover"
                >
                  <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-3">
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={trashing}
                      onChange={() => onTogglePath(file.path)}
                      className="mt-0.5 h-4 w-4 shrink-0 cursor-pointer rounded border-border-strong accent-sky-accent"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <FileZip className="h-3.5 w-3.5 shrink-0 text-ink-muted" />
                        <span className="truncate text-[13px] font-medium text-ink">
                          {file.name}
                        </span>
                        <span className="rounded bg-recessed px-1.5 py-0.5 text-[11px] font-medium text-ink-secondary">
                          {file.folderLabel}
                        </span>
                        {file.extension && (
                          <span className="rounded bg-sunset-soft px-1.5 py-0.5 font-mono text-[11px] uppercase text-sunset-text">
                            .{file.extension}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 truncate font-mono text-[11px] text-ink-muted">
                        {file.path}
                      </p>
                    </div>
                  </label>

                  <div className="flex shrink-0 items-center gap-2">
                    <span className="font-mono text-xs font-semibold tabular-nums text-ink">
                      {formatBytes(file.sizeBytes)}
                    </span>
                    <button
                      type="button"
                      onClick={() => onRevealPath(file.path)}
                      title="Reveal in File Explorer"
                      className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-border-subtle bg-subtle text-ink-secondary transition-colors hover:border-border-strong hover:text-ink"
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
