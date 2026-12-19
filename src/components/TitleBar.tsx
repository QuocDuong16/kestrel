import {
  ArrowsClockwise,
  Copy,
  CircleNotch,
  Keyboard,
  Minus,
  Moon,
  Square,
  Sun,
  X,
} from "@phosphor-icons/react";
import { useCallback, useEffect, useState } from "react";

import { formatSpeed } from "../lib/format";
import { useI18n } from "../lib/i18n";
import {
  closeCurrentWindow,
  isCurrentWindowMaximized,
  minimizeCurrentWindow,
  toggleMaximizeCurrentWindow,
  type BridgeInfo,
  type DownloadsSnapshot,
  type KestrelTheme,
  type SystemStatus,
  type UpdateCheckResult,
} from "../lib/tauri";
import { KestrelMark } from "./KestrelMark";

interface TitleBarProps {
  theme: KestrelTheme;
  onToggleTheme: () => void;
  status: SystemStatus | null;
  bridge: BridgeInfo | null;
  downloads: DownloadsSnapshot;
  updateInfo: UpdateCheckResult | null;
  checkingUpdate: boolean;
  installingUpdate: boolean;
  onCheckForUpdates: () => void;
  onOpenShortcuts: () => void;
}

export function TitleBar({
  theme,
  onToggleTheme,
  status,
  bridge,
  downloads,
  updateInfo,
  checkingUpdate,
  installingUpdate,
  onCheckForUpdates,
  onOpenShortcuts,
}: TitleBarProps) {
  const { t, tx } = useI18n();
  const [maximized, setMaximized] = useState(false);
  const [bridgeCopied, setBridgeCopied] = useState(false);

  useEffect(() => {
    let active = true;
    void isCurrentWindowMaximized().then((value) => {
      if (active) {
        setMaximized(value);
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const handleToggleMaximize = useCallback(async () => {
    const next = await toggleMaximizeCurrentWindow();
    setMaximized(next);
  }, []);

  const bridgeAddress = bridge
    ? bridge.bridgeUrl.replace(/^https?:\/\//, "")
    : "127.0.0.1:47921";

  const isDark = theme === "dark";

  return (
    <header
      data-tauri-drag-region
      className="flex h-11 shrink-0 select-none items-center justify-between border-b border-border-subtle bg-chrome pl-3.5 transition-colors"
    >
      {/* Left: Brand + version + host platform */}
      <div
        data-tauri-drag-region
        className="flex min-w-0 items-center gap-2.5"
      >
        <div
          data-tauri-drag-region
          className="flex items-center gap-2 text-ink"
        >
          <span className="flex h-6 w-6 items-center justify-center rounded-lg bg-sky-soft text-sky-text">
            <KestrelMark className="h-3.5 w-3.5" />
          </span>
          <h1 className="text-[13px] font-semibold tracking-tight text-ink">
            Kestrel
          </h1>
        </div>

        <span aria-hidden="true" className="h-3.5 w-px bg-border-subtle" />

        <span className="inline-flex items-center gap-1.5 text-[11.5px] text-ink-secondary tabular-nums">
          {updateInfo?.available && (
            <span
              data-testid="update-available-dot"
              title={tx(
                `Update v${updateInfo.latestVersion} available`,
                `Có bản cập nhật mới v${updateInfo.latestVersion}`,
              )}
              className="h-1.5 w-1.5 rounded-full bg-sunset-accent ring-2 ring-sunset-soft"
            />
          )}
          {status?.appVersion && <span>v{status.appVersion}</span>}
        </span>

        {status?.platform &&
          status.platform !== "browser-preview" &&
          status.platform !== "initializing" && (
            <span className="hidden text-[11px] text-ink-muted sm:inline">
              {status.platform}
            </span>
          )}
      </div>

      {/* Center/Right: Live engine status capsule + Update + Theme + Settings + Native window controls */}
      <div className="flex h-full items-center gap-2">
        <div
          title={
            downloads.aria2Ready
              ? tx(
                  `Local extension bridge active on ${bridgeAddress}`,
                  `Cầu nối tiện ích đang chạy tại ${bridgeAddress}`,
                )
              : tx(
                  "Kestrel Native engine standing by",
                  "Động cơ Kestrel Native đang sẵn sàng",
                )
          }
          className="hidden h-7 shrink-0 items-center gap-2.5 whitespace-nowrap rounded-lg border border-border-subtle bg-recessed px-2.5 text-[11.5px] md:flex"
        >
          <span className="inline-flex shrink-0 items-center gap-1.5 text-ink-secondary">
            <span
              className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                downloads.aria2Ready
                  ? "bg-status-ready-dot"
                  : "bg-sunset-accent"
              }`}
            />
            <span className="hidden text-ink-muted lg:inline">
              {t("titlebar.bridge")}
            </span>
            <span className="text-ink-muted lg:hidden">
              {tx("Bridge", "Cầu nối")}
            </span>
            <button
              type="button"
              data-testid="titlebar-bridge-address"
              onClick={() => {
                void navigator.clipboard
                  .writeText(bridge?.bridgeUrl ?? `http://${bridgeAddress}`)
                  .then(() => {
                    setBridgeCopied(true);
                    window.setTimeout(() => setBridgeCopied(false), 1800);
                  });
              }}
              title={tx("Click to copy", "Bấm để chép")}
              className="cursor-pointer rounded font-mono text-[11px] text-ink tabular-nums transition-colors hover:text-sky-text"
            >
              {bridgeAddress}
            </button>
            {bridgeCopied && (
              <span className="text-[10.5px] font-medium text-status-ready">
                {tx("copied", "đã chép")}
              </span>
            )}
          </span>

          <span
            aria-hidden="true"
            className="h-3.5 w-px shrink-0 bg-border-subtle"
          />

          <span className="inline-flex shrink-0 items-center gap-1.5 text-ink-secondary tabular-nums">
            {downloads.activeCount > 0 && (
              <span>
                {formatSpeed(downloads.totalSpeedBytesPerSec)}
              </span>
            )}
            <span
              className={
                downloads.activeCount > 0
                  ? "text-ink"
                  : "text-ink-muted"
              }
            >
              {downloads.activeCount > 0
                ? tx("active", "đang tải")
                : downloads.aria2Ready
                  ? t("titlebar.nativeReady")
                  : tx("standby", "chờ")}
            </span>
            <span className="inline-flex h-4 min-w-4 items-center justify-center rounded bg-status-ready-soft px-1 font-mono text-[11px] font-semibold text-status-ready">
              {downloads.activeCount}
            </span>
          </span>
        </div>

        <button
          type="button"
          data-testid="titlebar-update-btn"
          onClick={onCheckForUpdates}
          disabled={checkingUpdate || installingUpdate}
          aria-label={t("titlebar.checkUpdates")}
          title={
            updateInfo && !updateInfo.available
              ? updateInfo.message
              : tx(
                  "Check GitHub Releases for a newer Kestrel version",
                  "Kiểm tra GitHub Releases xem có bản Kestrel mới hơn không",
                )
          }
          className="relative flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-border-subtle bg-subtle text-ink-secondary transition-colors hover:border-border-strong hover:bg-subtle-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-accent disabled:opacity-50"
        >
          {checkingUpdate ? (
            <CircleNotch className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <ArrowsClockwise className="h-3.5 w-3.5" weight="duotone" />
          )}
          {updateInfo?.available && (
            <span className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-sunset-accent ring-2 ring-chrome" />
          )}
        </button>

        <button
          type="button"
          data-testid="titlebar-shortcuts-btn"
          onClick={onOpenShortcuts}
          aria-label="Keyboard Shortcuts"
          title={t("titlebar.shortcuts")}
          className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-border-subtle bg-subtle text-ink-secondary transition-colors hover:border-border-strong hover:bg-subtle-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-accent"
        >
          <Keyboard className="h-3.5 w-3.5" weight="duotone" />
        </button>

        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={
            isDark ? "Switch to Twilight Light theme" : "Switch to Midnight Dark theme"
          }
          title={
            isDark
              ? tx("Switch to Twilight Light", "Chuyển sang giao diện Sáng")
              : tx("Switch to Midnight Dark", "Chuyển sang giao diện Tối")
          }
          className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-border-subtle bg-subtle text-ink-secondary transition-colors hover:border-border-strong hover:bg-subtle-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-sky-accent"
        >
          {isDark ? (
            <Sun className="h-3.5 w-3.5 text-sunset-accent" weight="duotone" />
          ) : (
            <Moon className="h-3.5 w-3.5 text-cta" weight="duotone" />
          )}
        </button>

        {/* Frameless window controls (Windows 11 proportions) */}
        <div
          className="ml-1 flex h-full items-center border-l border-border-subtle"
          aria-label="Window controls"
        >
          <button
            type="button"
            onClick={() => void minimizeCurrentWindow()}
            aria-label="Minimize window"
            title={tx("Minimize", "Thu nhỏ")}
            className="flex h-full w-11 cursor-pointer items-center justify-center text-ink-secondary transition-colors hover:bg-subtle-hover hover:text-ink"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => void handleToggleMaximize()}
            aria-label={maximized ? "Restore window" : "Maximize window"}
            title={
              maximized
                ? tx("Restore", "Khôi phục kích thước")
                : tx("Maximize", "Phóng to")
            }
            className="flex h-full w-11 cursor-pointer items-center justify-center text-ink-secondary transition-colors hover:bg-subtle-hover hover:text-ink"
          >
            {maximized ? (
              <Copy className="h-3 w-3 rotate-90" />
            ) : (
              <Square className="h-3 w-3" />
            )}
          </button>
          <button
            type="button"
            onClick={() => void closeCurrentWindow()}
            aria-label="Close window"
            title={tx(
              "Close (releases Dashboard RAM)",
              "Đóng (giải phóng toàn bộ RAM Dashboard)",
            )}
            className="flex h-full w-11 cursor-pointer items-center justify-center text-ink-secondary transition-colors hover:bg-[#e81123] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
    </header>
  );
}
