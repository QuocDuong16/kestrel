import {
  ArrowSquareOut,
  CheckCircle,
  FolderOpen,
  Broadcast,
  X,
} from "@phosphor-icons/react";

import { formatBytes } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import type { SystemGlance } from "../../lib/tauri";
import { FileTypeBadge } from "../FileTypeBadge";
import { SystemGlanceStrip } from "../SystemGlanceStrip";
import type { IslandToast } from "./IslandCompactPills";

interface IslandCompletedCardProps {
  toast: IslandToast;
  glance: SystemGlance | null;
  boosting: boolean;
  onBoost: () => void;
  onOpenProcesses?: () => void;
  onOpenFile: () => void;
  onOpenFolder: () => void;
  onInstallAndTrace?: () => void;
  onDismiss: () => void;
}

function compactSaveFolder(saveDir?: string): string | null {
  if (!saveDir) return null;
  const parts = saveDir.split(/[\\/]+/).filter(Boolean);
  if (parts.length <= 2) return saveDir;
  return parts.slice(-2).join("/");
}

export function IslandCompletedCard({
  toast,
  glance,
  boosting,
  onBoost,
  onOpenProcesses,
  onOpenFile,
  onOpenFolder,
  onInstallAndTrace,
  onDismiss,
}: IslandCompletedCardProps) {
  const { tx } = useI18n();
  const filename =
    toast.filename || toast.title.replace(/^Done:\s*/i, "").trim();
  const folderLabel = compactSaveFolder(toast.saveDir);
  const isInstaller = /\.(exe|msi)$/i.test(filename);

  return (
    <div
      data-testid="island-completed-card"
      className="flex h-full w-full flex-col justify-between"
    >
      {/* Top header */}
      <div className="flex items-start justify-between gap-2.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <FileTypeBadge filename={filename} engine="aria2" />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-island-ready">
              <CheckCircle className="h-3.5 w-3.5 shrink-0" weight="fill" />
              <span>{tx("Download complete", "Tải xuống hoàn tất")}</span>
            </div>
            <div
              title={filename}
              className="mt-0.5 truncate text-[13px] font-semibold text-island-ink"
            >
              {filename}
            </div>
            <div className="mt-0.5 truncate text-[11px] text-island-ink-muted tabular-nums">
              {toast.fileSizeBytes && toast.fileSizeBytes > 0
                ? formatBytes(toast.fileSizeBytes)
                : tx("Saved", "Đã lưu")}
              {folderLabel ? ` · ${folderLabel}` : ""}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={(event) => {
            event.stopPropagation();
            onDismiss();
          }}
          aria-label="Dismiss completed download notification"
          title="Dismiss"
          className="flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-full border border-island-chip-border bg-island-chip text-island-ink-muted transition-colors hover:border-island-sky/50 hover:text-island-ink"
        >
          <X className="h-3 w-3" />
        </button>
      </div>

      {/* Primary actions: Install & Trace (for .exe/.msi) + Open File + Open Folder */}
      <div className={isInstaller && onInstallAndTrace ? "grid grid-cols-3 gap-1.5" : "grid grid-cols-2 gap-2"}>
        {isInstaller && onInstallAndTrace && (
          <button
            type="button"
            data-testid="island-completed-install-trace"
            onClick={(event) => {
              event.stopPropagation();
              onInstallAndTrace();
            }}
            className="inline-flex h-8.5 cursor-pointer items-center justify-center gap-1 rounded-xl bg-island-cta px-2 text-[11.5px] font-semibold text-island-cta-ink transition-colors hover:bg-island-cta-hover focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-island-sky"
          >
            <Broadcast className="h-3.5 w-3.5 shrink-0" weight="bold" />
            <span className="truncate">{tx("Install & Trace", "Cài & Theo dõi")}</span>
          </button>
        )}

        <button
          type="button"
          data-testid="island-completed-open-file"
          onClick={(event) => {
            event.stopPropagation();
            onOpenFile();
          }}
          className={`inline-flex h-8.5 cursor-pointer items-center justify-center gap-1.5 rounded-xl px-2.5 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-island-sky ${
            isInstaller && onInstallAndTrace
              ? "border border-island-chip-border bg-island-chip text-island-ink hover:border-island-sky/60 hover:bg-island-chip-hover"
              : "bg-island-cta text-island-cta-ink hover:bg-island-cta-hover"
          }`}
        >
          <ArrowSquareOut className="h-3.5 w-3.5 shrink-0" weight="bold" />
          <span className="truncate">{tx("Open File", "Mở tệp")}</span>
        </button>

        <button
          type="button"
          data-testid="island-completed-open-folder"
          onClick={(event) => {
            event.stopPropagation();
            onOpenFolder();
          }}
          className="inline-flex h-8.5 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-island-chip-border bg-island-chip px-2.5 text-xs font-semibold text-island-ink transition-colors hover:border-island-sky/60 hover:bg-island-chip-hover focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-island-sky"
        >
          <FolderOpen className="h-3.5 w-3.5 shrink-0 text-island-sky" />
          <span className="truncate">{tx("Folder", "Thư mục")}</span>
        </button>
      </div>

      <SystemGlanceStrip
        glance={glance}
        boosting={boosting}
        onBoost={onBoost}
        onOpenProcesses={onOpenProcesses}
      />
    </div>
  );
}
