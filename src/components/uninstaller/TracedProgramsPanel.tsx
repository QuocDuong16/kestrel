import {
  Check,
  Database,
  DownloadSimple,
  File,
  Folder,
  MagnifyingGlass,
  Broadcast,
  Trash,
  UploadSimple,
  X,
} from "@phosphor-icons/react";
import { useEffect, useMemo, useState } from "react";

import { formatBytes } from "../../lib/format";
import { useI18n } from "../../lib/i18n";
import type {
  TracedFileEntry,
  TracedProgram,
  TracedRegistryEntry,
} from "../../lib/tauri";
import { formatShortDate } from "./types";

interface TraceInspectorModalProps {
  program: TracedProgram;
  saving: boolean;
  onClose: () => void;
  onSave: (
    traceId: string,
    files: TracedFileEntry[],
    registryEntries: TracedRegistryEntry[],
  ) => Promise<void> | void;
  onExport: (program: TracedProgram) => void;
  onUninstall: (program: TracedProgram) => void;
}

export function TraceInspectorModal({
  program,
  saving,
  onClose,
  onSave,
  onExport,
  onUninstall,
}: TraceInspectorModalProps) {
  const { tx } = useI18n();
  const [tab, setTab] = useState<"files" | "registry">("files");
  const [query, setQuery] = useState("");
  const [files, setFiles] = useState<TracedFileEntry[]>(program.files);
  const [registryEntries, setRegistryEntries] = useState<TracedRegistryEntry[]>(
    program.registryEntries,
  );
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !saving) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, saving]);

  const filteredFiles = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return files;
    return files.filter((f) => f.path.toLowerCase().includes(q));
  }, [files, query]);

  const filteredRegistry = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return registryEntries;
    return registryEntries.filter(
      (r) =>
        r.path.toLowerCase().includes(q) ||
        (r.valueName ?? "").toLowerCase().includes(q),
    );
  }, [query, registryEntries]);

  const totalBytes = useMemo(
    () => files.reduce((acc, f) => acc + f.sizeBytes, 0),
    [files],
  );

  const removeFile = (path: string) => {
    setFiles((prev) => prev.filter((f) => f.path !== path));
    setDirty(true);
  };

  const removeRegistry = (path: string, valueName: string | null) => {
    setRegistryEntries((prev) =>
      prev.filter((r) => !(r.path === path && r.valueName === valueName)),
    );
    setDirty(true);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="trace-inspector-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: "var(--backdrop-scrim)" }}
      onClick={() => {
        if (!saving) onClose();
      }}
    >
      <div
        className="flex max-h-[82vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-border-subtle bg-panel shadow-2xl"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-border-subtle px-5 py-3.5">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <Broadcast className="h-4 w-4 shrink-0 text-sky-text" />
              <h3
                id="trace-inspector-title"
                className="truncate text-sm font-semibold text-ink"
              >
                {program.displayName}
              </h3>
              {program.displayVersion && (
                <span className="shrink-0 font-mono text-[11px] text-ink-muted tabular-nums">
                  v{program.displayVersion}
                </span>
              )}
            </div>
            <p className="mt-0.5 text-[11px] text-ink-muted tabular-nums">
              {tx(
                `Traced ${formatShortDate(program.tracedAtMs)} · ${files.length} path(s) (${formatBytes(totalBytes)}) · ${registryEntries.length} Registry entry(s)`,
                `Đã ghi ${formatShortDate(program.tracedAtMs)} · ${files.length} đường dẫn (${formatBytes(totalBytes)}) · ${registryEntries.length} mục Registry`,
              )}
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label={tx("Close", "Đóng")}
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-subtle-hover hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tabs & search */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-subtle bg-panel-alt px-5 py-2">
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => setTab("files")}
              className={`-mb-2.5 inline-flex cursor-pointer items-center gap-1.5 border-b-2 py-2 text-xs font-medium transition-colors ${
                tab === "files"
                  ? "border-sky-accent text-ink"
                  : "border-transparent text-ink-muted hover:text-ink"
              }`}
            >
              <Folder className="h-3.5 w-3.5" />
              <span>{tx("Files & Folders", "Tệp & Thư mục")}</span>
              <span className="rounded-full bg-recessed px-1.5 py-0.5 text-[11px] tabular-nums text-ink-muted">
                {files.length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setTab("registry")}
              className={`-mb-2.5 inline-flex cursor-pointer items-center gap-1.5 border-b-2 py-2 text-xs font-medium transition-colors ${
                tab === "registry"
                  ? "border-sky-accent text-ink"
                  : "border-transparent text-ink-muted hover:text-ink"
              }`}
            >
              <Database className="h-3.5 w-3.5" />
              <span>{tx("Registry", "Registry")}</span>
              <span className="rounded-full bg-recessed px-1.5 py-0.5 text-[11px] tabular-nums text-ink-muted">
                {registryEntries.length}
              </span>
            </button>
          </div>

          <div className="flex h-8 w-56 items-center gap-2 rounded-lg border border-border-subtle bg-recessed px-2.5 focus-within:border-sky-accent">
            <MagnifyingGlass className="h-3.5 w-3.5 shrink-0 text-ink-muted" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={tx("Filter trace items...", "Lọc mục đã ghi...")}
              className="min-w-0 flex-1 bg-transparent text-xs text-ink placeholder:text-ink-muted focus:outline-none"
            />
          </div>
        </div>

        {/* Scrollable item list */}
        <div className="flex-1 overflow-y-auto bg-row">
          {tab === "files" ? (
            filteredFiles.length === 0 ? (
              <div className="py-12 text-center text-xs text-ink-muted">
                {tx(
                  "No traced files or folders match this filter.",
                  "Không có tệp hay thư mục nào khớp bộ lọc.",
                )}
              </div>
            ) : (
              <ul className="divide-y divide-border-subtle">
                {filteredFiles.map((entry) => (
                  <li
                    key={entry.path}
                    className="flex items-center justify-between gap-3 px-5 py-2 hover:bg-row-hover"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      {entry.isDir ? (
                        <Folder
                          className="h-4 w-4 shrink-0 text-sky-text"
                          weight="duotone"
                        />
                      ) : (
                        <File className="h-4 w-4 shrink-0 text-ink-muted" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div
                          className="truncate font-mono text-xs text-ink"
                          title={entry.path}
                        >
                          {entry.path}
                        </div>
                        <div className="text-[11px] text-ink-muted tabular-nums">
                          {entry.isDir
                            ? tx(
                                `Folder${entry.childCount > 0 ? ` · ${entry.childCount} traced items` : ""} · ${formatBytes(entry.sizeBytes)}`,
                                `Thư mục${entry.childCount > 0 ? ` · ${entry.childCount} mục đã ghi` : ""} · ${formatBytes(entry.sizeBytes)}`,
                              )
                            : tx(
                                `File · ${formatBytes(entry.sizeBytes)}`,
                                `Tệp · ${formatBytes(entry.sizeBytes)}`,
                              )}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => removeFile(entry.path)}
                      title={tx(
                        "Exclude from trace log (keeps file on disk)",
                        "Loại khỏi nhật ký (không xóa tệp trên ổ đĩa)",
                      )}
                      aria-label={`Remove ${entry.path} from trace`}
                      className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-ink-muted transition-colors hover:bg-status-error-soft hover:text-status-error"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )
          ) : filteredRegistry.length === 0 ? (
            <div className="py-12 text-center text-xs text-ink-muted">
              {tx(
                "No traced Registry entries match this filter.",
                "Không có mục Registry nào khớp bộ lọc.",
              )}
            </div>
          ) : (
            <ul className="divide-y divide-border-subtle">
              {filteredRegistry.map((entry) => {
                const key = `${entry.path}::${entry.valueName ?? ""}`;
                return (
                  <li
                    key={key}
                    className="flex items-center justify-between gap-3 px-5 py-2 hover:bg-row-hover"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      <Database className="h-4 w-4 shrink-0 text-sunset-text" />
                      <div className="min-w-0 flex-1">
                        <div
                          className="truncate font-mono text-xs text-ink"
                          title={entry.path}
                        >
                          {entry.path}
                        </div>
                        <div className="text-[11px] text-ink-muted">
                          {entry.isKey
                            ? tx("Registry Key", "Khóa Registry")
                            : tx(
                                `Value: ${entry.valueName ?? ""}`,
                                `Giá trị: ${entry.valueName ?? ""}`,
                              )}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        removeRegistry(entry.path, entry.valueName)
                      }
                      title={tx(
                        "Exclude from trace log (keeps Registry entry untouched)",
                        "Loại khỏi nhật ký (giữ nguyên trong Registry)",
                      )}
                      aria-label={`Remove ${entry.path} from trace`}
                      className="flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-ink-muted transition-colors hover:bg-status-error-soft hover:text-status-error"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle bg-panel-alt px-5 py-3">
          <button
            type="button"
            onClick={() => onExport(program)}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border-subtle bg-panel px-3 text-xs font-medium text-ink transition-colors hover:border-border-strong hover:bg-subtle-hover"
          >
            <DownloadSimple className="h-3.5 w-3.5 text-ink-secondary" />
            <span>{tx("Export JSON", "Xuất JSON")}</span>
          </button>

          <div className="flex items-center gap-2">
            {dirty && (
              <button
                type="button"
                disabled={saving}
                onClick={() =>
                  void Promise.resolve(
                    onSave(program.id, files, registryEntries),
                  ).then(() => setDirty(false))
                }
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-cta px-3.5 text-xs font-semibold text-cta-ink transition-colors hover:bg-cta-hover disabled:opacity-50"
              >
                <Check className="h-3.5 w-3.5" weight="bold" />
                <span>
                  {saving
                    ? tx("Saving...", "Đang lưu...")
                    : tx("Save Changes", "Lưu thay đổi")}
                </span>
              </button>
            )}
            <button
              type="button"
              disabled={saving}
              onClick={() => onUninstall(program)}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-status-error-cta px-3.5 text-xs font-semibold text-status-error-cta-ink transition-colors hover:bg-status-error-cta-hover disabled:opacity-50"
            >
              <Trash className="h-3.5 w-3.5" weight="bold" />
              <span>{tx("Uninstall with Trace", "Gỡ theo nhật ký")}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

interface TracedProgramsPanelProps {
  programs: TracedProgram[];
  loading: boolean;
  traceActive: boolean;
  notice: string | null;
  onOpenNewTrace: () => void;
  onInspect: (program: TracedProgram) => void;
  onUninstall: (program: TracedProgram) => void;
  onExport: (program: TracedProgram) => void;
  onImport: () => void;
  onDelete: (traceId: string) => void;
}

export function TracedProgramsPanel({
  programs,
  loading,
  traceActive,
  notice,
  onOpenNewTrace,
  onInspect,
  onUninstall,
  onExport,
  onImport,
  onDelete,
}: TracedProgramsPanelProps) {
  const { tx } = useI18n();
  const [search, setSearch] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return programs;
    return programs.filter(
      (p) =>
        p.displayName.toLowerCase().includes(q) ||
        (p.publisher ?? "").toLowerCase().includes(q) ||
        (p.installLocation ?? "").toLowerCase().includes(q),
    );
  }, [programs, search]);

  return (
    <div className="flex flex-1 flex-col overflow-hidden rounded-xl border border-border-subtle bg-panel">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle px-3.5 py-2.5">
        <div className="flex h-9 min-w-[220px] flex-1 items-center gap-2 rounded-lg border border-border-subtle bg-recessed px-2.5 focus-within:border-sky-accent">
          <MagnifyingGlass className="h-3.5 w-3.5 shrink-0 text-ink-muted" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={tx(
              "Search traced installation logs...",
              "Tìm kiếm nhật ký cài đặt đã theo dõi...",
            )}
            aria-label="Filter traced programs"
            className="min-w-0 flex-1 bg-transparent text-xs text-ink placeholder:text-ink-muted focus:outline-none"
          />
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid="traced-import-btn"
            onClick={onImport}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border-subtle bg-subtle px-3 text-xs font-medium text-ink transition-colors hover:border-border-strong hover:bg-subtle-hover"
          >
            <UploadSimple className="h-3.5 w-3.5 text-ink-secondary" />
            <span>{tx("Import JSON", "Nhập JSON")}</span>
          </button>
          <button
            type="button"
            data-testid="traced-new-btn"
            disabled={traceActive}
            onClick={onOpenNewTrace}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-cta px-3 text-xs font-semibold text-cta-ink transition-colors hover:bg-cta-hover disabled:opacity-50"
          >
            <Broadcast className="h-3.5 w-3.5" weight="bold" />
            <span>{tx("Trace Install...", "Cài & Theo dõi...")}</span>
          </button>
        </div>
      </div>

      {notice && (
        <div className="border-b border-status-ready-border bg-status-ready-soft px-4 py-2 text-xs text-status-ready">
          {notice}
        </div>
      )}

      {loading ? (
        <div className="flex flex-1 items-center justify-center py-16 text-xs text-ink-muted">
          {tx("Loading traced programs...", "Đang tải danh sách ứng dụng đã theo dõi...")}
        </div>
      ) : filtered.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center px-6 py-16 text-center">
          <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl bg-sky-soft text-sky-text">
            <Broadcast className="h-5 w-5" weight="duotone" />
          </div>
          <p className="text-[13px] font-semibold text-ink">
            {programs.length === 0
              ? tx(
                  "No traced installations yet",
                  "Chưa có ứng dụng nào được theo dõi",
                )
              : tx(
                  "No matching traced programs",
                  "Không tìm thấy nhật ký phù hợp",
                )}
          </p>
          <p className="mt-1 max-w-md text-xs leading-relaxed text-ink-muted">
            {tx(
              "Install an app with Kestrel Installation Monitor to capture every folder, shortcut, and Registry entry created during setup — so you can uninstall it completely later without guessing.",
              "Cài đặt ứng dụng qua chế độ Theo dõi cài đặt của Kestrel để ghi lại mọi thư mục, lối tắt và khóa Registry phát sinh — giúp gỡ sạch 100% về sau mà không cần đoán mò.",
            )}
          </p>
          {programs.length === 0 && (
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                disabled={traceActive}
                onClick={onOpenNewTrace}
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-cta px-3.5 text-xs font-semibold text-cta-ink transition-colors hover:bg-cta-hover disabled:opacity-50"
              >
                <Broadcast className="h-3.5 w-3.5" weight="bold" />
                <span>{tx("Trace Install...", "Cài & Theo dõi...")}</span>
              </button>
              <button
                type="button"
                onClick={onImport}
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border-subtle bg-subtle px-3 text-xs font-medium text-ink transition-colors hover:border-border-strong hover:bg-subtle-hover"
              >
                <UploadSimple className="h-3.5 w-3.5 text-ink-secondary" />
                <span>{tx("Import Trace JSON", "Nhập tệp JSON")}</span>
              </button>
            </div>
          )}
        </div>
      ) : (
        <ul
          className="divide-y divide-border-subtle bg-row"
          aria-label="Traced programs"
        >
          {filtered.map((program) => {
            const confirmingDelete = confirmDeleteId === program.id;
            const initial =
              program.displayName.trim().charAt(0).toUpperCase() || "T";
            return (
              <li
                key={program.id}
                className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-row-hover"
              >
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  {program.iconDataUrl ? (
                    <img
                      src={program.iconDataUrl}
                      alt=""
                      className="h-9 w-9 shrink-0 rounded-lg border border-border-subtle bg-recessed object-contain p-1"
                    />
                  ) : (
                    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-sky-accent/35 bg-sky-soft text-xs font-semibold text-sky-text">
                      {initial}
                    </div>
                  )}

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-[13px] font-medium text-ink">
                        {program.displayName}
                      </span>
                      <span className="inline-flex shrink-0 items-center gap-1 rounded bg-sky-soft px-1.5 py-0.5 text-[11px] font-medium text-sky-text">
                        <Broadcast className="h-3 w-3" />
                        <span>{tx("Traced", "Đã theo dõi")}</span>
                      </span>
                      {program.displayVersion && (
                        <span className="shrink-0 font-mono text-[11px] text-ink-muted tabular-nums">
                          v{program.displayVersion}
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-ink-muted tabular-nums">
                      <span>{formatShortDate(program.tracedAtMs)}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-medium text-ink-secondary">
                        {formatBytes(program.totalSizeBytes)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {tx(
                          `${program.files.length} paths`,
                          `${program.files.length} đường dẫn`,
                        )}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {tx(
                          `${program.registryEntries.length} Registry`,
                          `${program.registryEntries.length} Registry`,
                        )}
                      </span>
                      {program.installLocation && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span
                            className="max-w-[320px] truncate font-mono text-[11px] text-ink-muted/80"
                            title={program.installLocation}
                          >
                            {program.installLocation}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onInspect(program)}
                    className="h-7 cursor-pointer rounded-lg border border-border-subtle bg-subtle px-2.5 text-[11.5px] font-medium text-ink transition-colors hover:border-border-strong hover:bg-subtle-hover"
                  >
                    {tx("Inspect", "Xem chi tiết")}
                  </button>
                  <button
                    type="button"
                    onClick={() => onExport(program)}
                    title={tx("Export trace JSON", "Xuất nhật ký JSON")}
                    aria-label={`Export ${program.displayName} trace`}
                    className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-border-subtle bg-subtle text-ink-secondary transition-colors hover:border-border-strong hover:text-ink"
                  >
                    <DownloadSimple className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onUninstall(program)}
                    aria-label={`Uninstall traced ${program.displayName}`}
                    className="h-7 cursor-pointer rounded-lg border border-border-subtle bg-subtle px-3 text-[11.5px] font-medium text-ink transition-colors hover:border-status-error-border hover:bg-status-error-soft hover:text-status-error"
                  >
                    {tx("Uninstall", "Gỡ sạch")}
                  </button>

                  {confirmingDelete ? (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmDeleteId(null);
                          onDelete(program.id);
                        }}
                        className="h-7 cursor-pointer rounded-lg bg-status-error-cta px-2.5 text-[11px] font-semibold text-status-error-cta-ink transition-colors hover:bg-status-error-cta-hover"
                      >
                        {tx("Confirm", "Xóa")}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="h-7 cursor-pointer rounded-lg border border-border-subtle bg-panel px-2 text-[11px] text-ink-muted hover:text-ink"
                      >
                        {tx("Keep", "Giữ")}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(program.id)}
                      title={tx(
                        "Delete trace log (keeps app installed)",
                        "Xóa nhật ký (không gỡ ứng dụng)",
                      )}
                      aria-label={`Delete trace log for ${program.displayName}`}
                      className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-ink-muted transition-colors hover:bg-status-error-soft hover:text-status-error"
                    >
                      <Trash className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
