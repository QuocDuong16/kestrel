import {
  Check,
  Copy,
  FolderOpen,
  ClockCounterClockwise,
  MagnifyingGlass,
  Trash,
  X,
} from "@phosphor-icons/react";

import { useI18n } from "../../lib/i18n";
import {
  openAppInstallFolder,
  type InstalledApp,
  type PendingUninstallSession,
} from "../../lib/tauri";
import { MENU_ITEM_CLASS, type AppMenuState } from "./types";

export function AppIconBadge({
  app,
  size = "sm",
}: {
  app: InstalledApp;
  size?: "sm" | "lg";
}) {
  const box = size === "lg" ? "h-11 w-11 rounded-xl" : "h-8 w-8 rounded-lg";
  const initials = app.displayName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]?.toUpperCase() ?? "")
    .join("");

  if (app.iconDataUrl) {
    return (
      <span
        className={`flex shrink-0 items-center justify-center overflow-hidden border border-border-subtle bg-recessed p-1 ${box}`}
      >
        <img
          src={app.iconDataUrl}
          alt=""
          className="h-full w-full object-contain"
        />
      </span>
    );
  }

  return (
    <span
      aria-hidden="true"
      className={`flex shrink-0 items-center justify-center border border-border-subtle bg-sky-soft font-semibold text-sky-text ${box} ${
        size === "lg" ? "text-sm" : "text-[11px]"
      }`}
    >
      {initials || "AP"}
    </span>
  );
}

export function WizardStepper({ step }: { step: 1 | 2 | 3 | 4 }) {
  const { tx } = useI18n();
  const steps = [
    { num: 1, label: tx("Confirm", "Xác nhận") },
    { num: 2, label: tx("Uninstall & Scan", "Gỡ & Quét") },
    { num: 3, label: "Registry" },
    { num: 4, label: tx("Files & Folders", "Tệp & Thư mục") },
  ] as const;

  return (
    <ol
      aria-label="Uninstall progress"
      className="flex flex-wrap items-center gap-2 border-b border-border-subtle bg-panel-alt px-4 py-2.5 text-[11.5px]"
    >
      {steps.map((s, idx) => {
        const done = s.num < step;
        const current = s.num === step;
        return (
          <li key={s.num} className="flex items-center gap-2">
            <span
              className={`inline-flex h-5 w-5 items-center justify-center rounded-full font-mono text-[11px] font-semibold ${
                done
                  ? "bg-status-ready-soft text-status-ready"
                  : current
                    ? "bg-cta text-cta-ink"
                    : "bg-recessed text-ink-muted"
              }`}
            >
              {done ? <Check className="h-3 w-3" /> : s.num}
            </span>
            <span
              className={
                current
                  ? "font-semibold text-ink"
                  : done
                    ? "text-ink-secondary"
                    : "text-ink-muted"
              }
            >
              {s.label}
            </span>
            {idx < steps.length - 1 && (
              <span aria-hidden="true" className="text-border-strong">
                /
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

export function ResumePendingBanner({
  sessions,
  onResume,
  onDismiss,
}: {
  sessions: PendingUninstallSession[];
  onResume: (session: PendingUninstallSession) => void;
  onDismiss: (sessionId: string) => void;
}) {
  const { tx } = useI18n();
  if (sessions.length === 0) return null;

  return (
    <div
      data-testid="resume-uninstall-banner"
      className="flex flex-col gap-2.5 rounded-xl border border-sky-accent bg-panel p-3.5"
    >
      {sessions.map((session) => (
        <div
          key={session.id}
          className="flex flex-wrap items-center justify-between gap-3"
        >
          <div className="flex min-w-0 items-center gap-3">
            <AppIconBadge app={session.app} />
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-[13px] font-semibold text-ink">
                <ClockCounterClockwise className="h-3.5 w-3.5 shrink-0 text-sky-text" />
                <span className="truncate">
                  {tx(
                    `Resume Leftover Scan — ${session.app.displayName}`,
                    `Tiếp tục quét tệp thừa — ${session.app.displayName}`,
                  )}
                </span>
              </div>
              <p className="mt-0.5 text-xs text-ink-secondary">
                {tx(
                  "Previous uninstall was interrupted (such as a system reboot). Resume scanning remaining files and Registry keys.",
                  "Lần gỡ trước bị gián đoạn (như khi khởi động lại máy). Tiếp tục quét tệp và khóa Registry còn sót lại.",
                )}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => onResume(session)}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg bg-cta px-3.5 text-xs font-semibold text-cta-ink transition-colors hover:bg-cta-hover"
            >
              <span>{tx("Resume Scan", "Tiếp tục quét")}</span>
            </button>
            <button
              type="button"
              onClick={() => onDismiss(session.id)}
              aria-label={`Dismiss pending scan for ${session.app.displayName}`}
              title={tx("Dismiss", "Bỏ qua")}
              className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-border-subtle bg-subtle text-ink-secondary transition-colors hover:bg-subtle-hover hover:text-ink"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

export function AppContextMenu({
  menu,
  onClose,
  onStartWizard,
  onForceScanOnly,
}: {
  menu: AppMenuState;
  onClose: () => void;
  onStartWizard: (app: InstalledApp) => void;
  onForceScanOnly: (app: InstalledApp) => void;
}) {
  const { tx } = useI18n();
  return (
    <div
      role="menu"
      aria-label={`Actions for ${menu.app.displayName}`}
      onClick={(event) => event.stopPropagation()}
      style={{ left: menu.x, top: menu.y }}
      className="fixed z-50 w-56 overflow-hidden rounded-xl border border-border-strong bg-panel p-1.5 text-ink"
    >
      <div className="truncate border-b border-border-subtle px-2.5 py-1.5 text-[11px] font-medium text-ink-muted">
        {menu.app.displayName}
      </div>

      <div className="py-1">
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            const target = menu.app;
            onClose();
            onStartWizard(target);
          }}
          className={MENU_ITEM_CLASS}
        >
          <Trash className="h-3.5 w-3.5 text-sky-text" />
          <span>{tx("Uninstall (4-Step Wizard)", "Gỡ cài đặt (4 bước)")}</span>
        </button>

        {menu.app.installLocation && (
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const loc = menu.app.installLocation;
              onClose();
              if (loc) void openAppInstallFolder(loc);
            }}
            className={MENU_ITEM_CLASS}
          >
            <FolderOpen className="h-3.5 w-3.5 text-ink-secondary" />
            <span>{tx("Open Install Folder", "Mở thư mục cài đặt")}</span>
          </button>
        )}

        {menu.app.uninstallString && (
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              const cmd = menu.app.uninstallString;
              onClose();
              if (cmd) void navigator.clipboard.writeText(cmd).catch(() => {});
            }}
            className={MENU_ITEM_CLASS}
          >
            <Copy className="h-3.5 w-3.5 text-ink-secondary" />
            <span>{tx("Copy Uninstall Command", "Sao chép lệnh gỡ cài đặt")}</span>
          </button>
        )}
      </div>

      <div className="border-t border-border-subtle pt-1">
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            const target = menu.app;
            onClose();
            onForceScanOnly(target);
          }}
          className={MENU_ITEM_CLASS}
        >
          <MagnifyingGlass className="h-3.5 w-3.5 text-sunset-text" />
          <span>{tx("Force Scan Leftovers", "Cưỡng chế quét tệp thừa")}</span>
        </button>
      </div>
    </div>
  );
}
