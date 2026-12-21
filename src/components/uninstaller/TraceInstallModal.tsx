import {
  Broadcast,
  CircleNotch,
  FolderOpen,
  HardDrives,
  Package,
  Play,
  X,
} from "@phosphor-icons/react";
import { useEffect, useState } from "react";

import { useI18n } from "../../lib/i18n";
import {
  listDiskVolumes,
  pickInstallerFile,
  type DriveVolumeInfo,
  type TraceMode,
  type TraceStartRequest,
} from "../../lib/tauri";

interface TraceInstallModalProps {
  initialInstallerPath?: string | null;
  busy: boolean;
  onClose: () => void;
  onStart: (request: TraceStartRequest) => Promise<void> | void;
}

function guessNameFromPath(path: string): string {
  const leaf = path.trim().split(/[\\/]/).pop() ?? "";
  return leaf.replace(/\.(exe|msi)$/i, "").replace(/[-_]+/g, " ").trim();
}

export function TraceInstallModal({
  initialInstallerPath = null,
  busy,
  onClose,
  onStart,
}: TraceInstallModalProps) {
  const { tx } = useI18n();
  const [mode, setMode] = useState<TraceMode>(
    initialInstallerPath ? "installer" : "installer",
  );
  const [installerPath, setInstallerPath] = useState(
    initialInstallerPath ?? "",
  );
  const [customName, setCustomName] = useState(
    initialInstallerPath ? guessNameFromPath(initialInstallerPath) : "",
  );
  const [extraVolumes, setExtraVolumes] = useState<DriveVolumeInfo[]>([]);
  const [selectedDrives, setSelectedDrives] = useState<Set<string>>(
    () => new Set(),
  );
  const [picking, setPicking] = useState(false);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !busy) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [busy, onClose]);

  useEffect(() => {
    let mounted = true;
    void listDiskVolumes()
      .then((vols) => {
        if (!mounted) return;
        const nonSystem = vols.filter(
          (v) => !v.driveLetter.toUpperCase().startsWith("C"),
        );
        setExtraVolumes(nonSystem);
      })
      .catch(() => {
        // Optional drive list; ignore if unavailable
      });
    return () => {
      mounted = false;
    };
  }, []);

  const handleBrowse = async () => {
    setPicking(true);
    try {
      const picked = await pickInstallerFile();
      if (picked) {
        setInstallerPath(picked);
        if (!customName.trim()) {
          setCustomName(guessNameFromPath(picked));
        }
      }
    } finally {
      setPicking(false);
    }
  };

  const toggleDrive = (rootPath: string) => {
    setSelectedDrives((prev) => {
      const next = new Set(prev);
      if (next.has(rootPath)) next.delete(rootPath);
      else next.add(rootPath);
      return next;
    });
  };

  const canSubmit =
    !busy &&
    (mode === "manual"
      ? customName.trim().length > 0
      : installerPath.trim().length > 0);

  const handleSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    void onStart({
      mode,
      installerPath: mode === "installer" ? installerPath.trim() : null,
      customName: customName.trim() || null,
      extraDrives: [...selectedDrives],
    });
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="trace-install-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: "var(--backdrop-scrim)" }}
      onClick={() => {
        if (!busy) onClose();
      }}
    >
      <div
        className="w-full max-w-lg overflow-hidden rounded-xl border border-border-subtle bg-panel shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-border-subtle px-5 py-3.5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-soft text-sky-text">
              <Broadcast className="h-4 w-4" weight="duotone" />
            </div>
            <div>
              <h3
                id="trace-install-modal-title"
                className="text-sm font-semibold text-ink"
              >
                {tx("Install & Trace Program", "Cài đặt & Theo dõi ứng dụng")}
              </h3>
              <p className="text-[11px] text-ink-muted">
                {tx(
                  "Record every file and Registry key created during setup for 100% clean removal later.",
                  "Ghi lại mọi tệp và khóa Registry sinh ra khi cài để sau này gỡ sạch 100%.",
                )}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label={tx("Close", "Đóng")}
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-subtle-hover hover:text-ink disabled:opacity-45"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          {/* Mode selector */}
          <div
            role="radiogroup"
            aria-label={tx("Trace mode", "Chế độ theo dõi")}
            className="grid grid-cols-2 gap-2"
          >
            <button
              type="button"
              role="radio"
              aria-checked={mode === "installer"}
              onClick={() => setMode("installer")}
              className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-left transition-colors ${
                mode === "installer"
                  ? "border-sky-accent bg-sky-soft/60 text-ink"
                  : "border-border-subtle bg-recessed text-ink-secondary hover:border-border-strong hover:text-ink"
              }`}
            >
              <Package className="mt-0.5 h-4 w-4 shrink-0 text-sky-text" />
              <div>
                <div className="text-xs font-semibold text-ink">
                  {tx("Launch Installer", "Chạy bộ cài (.exe / .msi)")}
                </div>
                <div className="mt-0.5 text-[11px] leading-snug text-ink-muted">
                  {tx(
                    "Pick a setup file and launch it under monitoring.",
                    "Chọn tệp cài đặt và khởi chạy dưới chế độ theo dõi.",
                  )}
                </div>
              </div>
            </button>

            <button
              type="button"
              role="radio"
              aria-checked={mode === "manual"}
              onClick={() => setMode("manual")}
              className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-left transition-colors ${
                mode === "manual"
                  ? "border-sky-accent bg-sky-soft/60 text-ink"
                  : "border-border-subtle bg-recessed text-ink-secondary hover:border-border-strong hover:text-ink"
              }`}
            >
              <Broadcast className="mt-0.5 h-4 w-4 shrink-0 text-sky-text" />
              <div>
                <div className="text-xs font-semibold text-ink">
                  {tx("Manual Trace", "Theo dõi thủ công")}
                </div>
                <div className="mt-0.5 text-[11px] leading-snug text-ink-muted">
                  {tx(
                    "Start tracing first, then run any setup or plugins.",
                    "Bật ghi trước, sau đó tự chạy cài đặt hoặc plugin.",
                  )}
                </div>
              </div>
            </button>
          </div>

          {mode === "installer" && (
            <div className="space-y-1.5">
              <label
                htmlFor="trace-installer-path"
                className="block text-xs font-medium text-ink"
              >
                {tx("Installer file (.exe or .msi)", "Tệp cài đặt (.exe hoặc .msi)")}
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="trace-installer-path"
                  type="text"
                  value={installerPath}
                  onChange={(e) => setInstallerPath(e.target.value)}
                  placeholder="C:\Users\...\Downloads\Setup.exe"
                  className="h-9 min-w-0 flex-1 rounded-lg border border-border-subtle bg-recessed px-3 font-mono text-xs text-ink placeholder:text-ink-muted focus:border-sky-accent focus:outline-none"
                />
                <button
                  type="button"
                  disabled={picking || busy}
                  onClick={() => void handleBrowse()}
                  className="inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-border-subtle bg-subtle px-3 text-xs font-medium text-ink transition-colors hover:border-border-strong hover:bg-subtle-hover disabled:opacity-50"
                >
                  <FolderOpen className="h-3.5 w-3.5 text-ink-secondary" />
                  <span>{tx("Browse...", "Chọn tệp...")}</span>
                </button>
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <label
              htmlFor="trace-app-name"
              className="block text-xs font-medium text-ink"
            >
              {mode === "manual"
                ? tx("Program name", "Tên ứng dụng")
                : tx("Display label (optional)", "Tên hiển thị (tùy chọn)")}
            </label>
            <input
              id="trace-app-name"
              type="text"
              value={customName}
              onChange={(e) => setCustomName(e.target.value)}
              placeholder={
                mode === "manual"
                  ? tx("e.g. Adobe Plugin Pack or Portable App", "VD: Bộ plugin hoặc phần mềm mới")
                  : tx("Auto-detected from installer & Windows Registry", "Tự nhận diện từ bộ cài & Windows Registry")
              }
              className="h-9 w-full rounded-lg border border-border-subtle bg-recessed px-3 text-xs text-ink placeholder:text-ink-muted focus:border-sky-accent focus:outline-none"
            />
          </div>

          {extraVolumes.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5 text-xs font-medium text-ink">
                <HardDrives className="h-3.5 w-3.5 text-ink-secondary" />
                <span>
                  {tx(
                    "Also watch extra drives (C: core folders are always watched)",
                    "Theo dõi thêm ổ đĩa khác (thư mục lõi trên C: luôn được theo dõi)",
                  )}
                </span>
              </div>
              <div className="flex flex-wrap gap-2">
                {extraVolumes.map((vol) => {
                  const checked = selectedDrives.has(vol.rootPath);
                  return (
                    <label
                      key={vol.rootPath}
                      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs transition-colors ${
                        checked
                          ? "border-sky-accent bg-sky-soft/60 text-ink"
                          : "border-border-subtle bg-recessed text-ink-secondary hover:border-border-strong"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleDrive(vol.rootPath)}
                        className="h-3.5 w-3.5 accent-sky-accent"
                      />
                      <span className="font-mono font-medium">
                        {vol.driveLetter}:
                      </span>
                      {vol.label && (
                        <span className="text-[11px] text-ink-muted">
                          {vol.label}
                        </span>
                      )}
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          <p className="rounded-lg border border-border-subtle bg-recessed px-3 py-2 text-[11px] leading-relaxed text-ink-muted">
            {tx(
              "Zero kernel drivers and no UAC required while tracing. You can minimize or close Dashboard during setup and click Finish right from the Dynamic Island.",
              "Không cần driver hệ thống hay UAC khi ghi nhận. Bạn có thể đóng Dashboard trong lúc cài và bấm Hoàn tất ngay trên Dynamic Island.",
            )}
          </p>

          <div className="flex items-center justify-end gap-2 border-t border-border-subtle pt-3.5">
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="inline-flex h-8 cursor-pointer items-center rounded-lg border border-border-subtle bg-panel px-3 text-xs font-medium text-ink transition-colors hover:bg-subtle-hover disabled:opacity-50"
            >
              {tx("Cancel", "Hủy")}
            </button>
            <button
              type="submit"
              data-testid="trace-modal-start-btn"
              disabled={!canSubmit}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-cta px-4 text-xs font-semibold text-cta-ink transition-colors hover:bg-cta-hover disabled:opacity-50"
            >
              {busy ? (
                <CircleNotch className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play className="h-3.5 w-3.5" weight="fill" />
              )}
              <span>
                {mode === "installer"
                  ? tx("Start Tracing & Launch", "Bắt đầu theo dõi & Chạy cài")
                  : tx("Start Tracing", "Bắt đầu theo dõi")}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
