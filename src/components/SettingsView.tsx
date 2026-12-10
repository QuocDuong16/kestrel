import { FolderOpen, Loader2 } from "lucide-react";

import type {
  BridgeInfo,
  FfmpegStatus,
  SystemStatus,
  UpdateCheckResult,
} from "../lib/tauri";

interface SettingsViewProps {
  status: SystemStatus | null;
  bridge: BridgeInfo | null;
  ffmpeg: FfmpegStatus | null;
  updateInfo: UpdateCheckResult | null;
  checkingUpdate: boolean;
  installingUpdate: boolean;
  onToggleAutostart: () => Promise<void>;
  onToggleAutoHide: () => Promise<void>;
  onPickDownloadFolder: () => Promise<void>;
  onInstallFfmpeg: () => Promise<void>;
  onCheckForUpdates: () => Promise<void>;
}

interface SwitchRowProps {
  title: string;
  description: string;
  checked: boolean;
  onChange: () => void;
}

function SwitchRow({ title, description, checked, onChange }: SwitchRowProps) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-4 px-4 py-3.5 transition-colors hover:bg-[#1e1e23]">
      <div className="min-w-0">
        <div className="text-[13px] font-medium text-zinc-100">{title}</div>
        <div className="mt-0.5 text-xs text-zinc-500">{description}</div>
      </div>
      <span className="relative inline-flex h-5 w-9 shrink-0 items-center">
        <input
          type="checkbox"
          checked={checked}
          onChange={onChange}
          className="peer sr-only"
        />
        <span className="h-5 w-9 rounded-full bg-[#2e2e36] transition-colors peer-checked:bg-[#2563eb] peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[#3b82f6]" />
        <span className="pointer-events-none absolute left-0.5 h-4 w-4 rounded-full bg-white transition-transform peer-checked:translate-x-4" />
      </span>
    </label>
  );
}

const ACTION_BTN_CLASS =
  "inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border border-[#2e2e35] bg-[#222227] px-3 text-xs font-medium text-zinc-200 transition-colors hover:border-[#3d3d46] hover:bg-[#2a2a31] hover:text-white disabled:opacity-50";

export function SettingsView({
  status,
  bridge,
  ffmpeg,
  updateInfo,
  checkingUpdate,
  installingUpdate,
  onToggleAutostart,
  onToggleAutoHide,
  onPickDownloadFolder,
  onInstallFfmpeg,
  onCheckForUpdates,
}: SettingsViewProps) {
  return (
    <section
      aria-labelledby="settings-heading"
      className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-5"
    >
      <header className="border-b border-[#25252a] pb-4">
        <h2
          id="settings-heading"
          className="text-base font-semibold tracking-tight text-zinc-100"
        >
          Settings
        </h2>
        <p className="mt-1 text-xs text-zinc-500">
          Desktop startup behavior, Dynamic Island preferences, storage, and
          signed updates.
        </p>
      </header>

      {/* Desktop & Dynamic Island */}
      <div className="overflow-hidden rounded-lg border border-[#2a2a2f] bg-[#1a1a1e] divide-y divide-[#26262c]">
        <SwitchRow
          title="Launch at startup"
          description="Start Kestrel automatically in the System Tray when you sign in to Windows."
          checked={Boolean(status?.autostartEnabled)}
          onChange={() => void onToggleAutostart()}
        />
        <SwitchRow
          title="Auto-hide when idle"
          description="Hide the Dynamic Island pill until a download, media playback, or top-edge hover occurs."
          checked={Boolean(status?.autoHideWhenIdle)}
          onChange={() => void onToggleAutoHide()}
        />
        <div className="flex items-center justify-between gap-4 px-4 py-3.5">
          <div>
            <div className="text-[13px] font-medium text-zinc-100">
              Island global hotkey
            </div>
            <div className="mt-0.5 text-xs text-zinc-500">
              Toggle the Dynamic Island from any desktop application.
            </div>
          </div>
          <kbd className="rounded-md border border-[#2f2f37] bg-[#131316] px-2.5 py-1 font-mono text-xs text-zinc-200">
            {status?.globalShortcut ?? "Alt+K"}
          </kbd>
        </div>
      </div>

      {/* Downloads & Media */}
      <div className="overflow-hidden rounded-lg border border-[#2a2a2f] bg-[#1a1a1e] divide-y divide-[#26262c]">
        <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5">
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-medium text-zinc-100">
              Default download folder
            </div>
            <div className="mt-0.5 truncate font-mono text-xs text-zinc-500">
              {bridge?.defaultDownloadDir ?? "~/Downloads"}
            </div>
          </div>
          <button
            type="button"
            onClick={() => void onPickDownloadFolder()}
            className={ACTION_BTN_CLASS}
          >
            <FolderOpen className="h-3.5 w-3.5 text-zinc-400" />
            <span>Change Folder</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5">
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-medium text-zinc-100">
              FFmpeg binary (1080p/4K merging)
            </div>
            <div className="mt-0.5 text-xs text-zinc-500">
              {ffmpeg?.installed
                ? (ffmpeg.path ?? "FFmpeg ready for high-resolution video muxing.")
                : "Optional static FFmpeg binary downloaded on demand into %LocalAppData%\\kestrel\\bin."}
            </div>
          </div>
          {ffmpeg?.installed ? (
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              <span>Installed</span>
            </span>
          ) : (
            <button
              type="button"
              onClick={() => void onInstallFfmpeg()}
              disabled={
                ffmpeg?.state === "downloading" ||
                ffmpeg?.state === "extracting"
              }
              className={ACTION_BTN_CLASS}
            >
              {ffmpeg?.state === "downloading" ||
              ffmpeg?.state === "extracting" ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Installing...</span>
                </>
              ) : (
                <span>Install FFmpeg</span>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Updates & Runtime */}
      <div className="overflow-hidden rounded-lg border border-[#2a2a2f] bg-[#1a1a1e]">
        <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5">
          <div>
            <div className="text-[13px] font-medium text-zinc-100">
              Kestrel v{status?.appVersion ?? "0.1.1"}
            </div>
            <div className="mt-0.5 text-xs text-zinc-500">
              {updateInfo?.message ??
                `Running on ${status?.platform ?? "initializing"} · Closing Dashboard releases WebView2 RAM.`}
            </div>
          </div>
          <button
            type="button"
            onClick={() => void onCheckForUpdates()}
            disabled={checkingUpdate || installingUpdate}
            className={ACTION_BTN_CLASS}
          >
            {checkingUpdate ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Checking...</span>
              </>
            ) : (
              <span>Check Again</span>
            )}
          </button>
        </div>
      </div>
    </section>
  );
}
