import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";

export type DashboardTab = "downloads" | "uninstaller" | "cleaner" | "settings";
export type DashboardRouteTarget = DashboardTab | "cleaner:processes";
export type KestrelTheme = "light" | "dark";
export type IslandThemeMode = "follow" | "dark" | "light";
export type IslandDock = "top" | "left" | "right" | "floating";
export type IslandMode = "idle" | "active" | "expanded" | "shelf";

export interface IslandPosition {
  dock: IslandDock;
  xPermille: number;
  yPermille: number;
}

export const DEFAULT_ISLAND_POSITION: IslandPosition = {
  dock: "top",
  xPermille: 500,
  yPermille: 360,
};

export interface ThemeChangedPayload {
  theme: KestrelTheme;
  islandTheme: IslandThemeMode;
}

export interface IslandDragPreview {
  dragging: boolean;
  candidateDock: IslandDock | null;
}
export type DownloadEngine = "aria2" | "ytdlp";
export type DownloadStatus =
  | "queued"
  | "active"
  | "paused"
  | "complete"
  | "error"
  | "removed";

export interface SystemStatus {
  appVersion: string;
  platform: string;
  islandVisible: boolean;
  fullscreenSuppressed: boolean;
  dashboardOpen: boolean;
  autostartEnabled: boolean;
  autoHideWhenIdle: boolean;
  globalShortcut: string;
  theme: KestrelTheme;
}

export type AppLanguage = "en" | "vi";

export interface AppSettings {
  autoHideWhenIdle: boolean;
  defaultDownloadDir: string | null;
  globalShortcut: string;
  captureShortcut?: string;
  captureSaveDir?: string | null;
  theme: KestrelTheme;
  islandTheme?: IslandThemeMode;
  islandPosition?: IslandPosition;
  smartBoostEnabled: boolean;
  smartBoostThresholdPercent: number;
  downloadConnections?: number;
  autoCategorizeDownloads?: boolean;
  maxConcurrentDownloads?: number;
  downloadSpeedLimitBps?: number;
  language?: AppLanguage;
  onboardingCompleted?: boolean;
  contextMenuTraceEnabled?: boolean;
}

export type PostDownloadAction = "none" | "sleep" | "shutdown";

export interface PostActionCountdownEvent {
  action: PostDownloadAction;
  remainingSecs: number;
  active: boolean;
}

export interface BatchDownloadResult {
  added: number;
  skipped: number;
}

export interface DownloadChecksum {
  sha256: string;
  md5: string;
  fileSizeBytes: number;
  durationMs: number;
}

export interface CaptureWindowRect {
  x: number;
  y: number;
  width: number;
  height: number;
  title: string;
}

export interface CaptureMonitorRect {
  x: number;
  y: number;
  width: number;
  height: number;
  isPrimary: boolean;
}

export interface CaptureFrameMeta {
  id: string;
  width: number;
  height: number;
  virtualX: number;
  virtualY: number;
  frameUrl: string;
  defaultSaveDir: string;
  windows?: CaptureWindowRect[];
  monitors?: CaptureMonitorRect[];
}

export interface CaptureNoticePayload {
  action: "copy" | "save" | "shelf" | "qr" | "color" | "record" | string;
  title: string;
  width: number;
  height: number;
  filePath: string | null;
  openShelf: boolean;
  url?: string | null;
  colorHex?: string | null;
}

export interface CaptureActionResult {
  action: string;
  width: number;
  height: number;
  filePath: string | null;
  message: string;
  payload?: string | null;
  isUrl?: boolean | null;
}

export type RecordingFormat = "mp4" | "gif";

export interface RecordingStatus {
  state: "idle" | "recording" | "finalizing" | "error" | string;
  format: RecordingFormat | null;
  elapsedSec: number;
  width: number;
  height: number;
  outputPath: string | null;
  message: string | null;
}

export interface PrivacySnapshot {
  micActiveApps: string[];
  camActiveApps: string[];
  micMuted: boolean;
  micDeviceName: string;
}

export type MediaPlaybackState = "playing" | "paused" | "stopped";

export interface MediaSessionInfo {
  active: boolean;
  title: string;
  artist: string;
  sourceApp: string;
  playbackState: MediaPlaybackState;
  canNext: boolean;
  canPrevious: boolean;
  thumbnailDataUrl: string | null;
  positionSeconds: number | null;
  durationSeconds: number | null;
}

export interface RunningProcessInfo {
  pid: number;
  name: string;
  exePath: string | null;
}

export interface CloseProcessesResult {
  closedPids: number[];
  failedPids: number[];
}

export interface UpdateCheckResult {
  available: boolean;
  configured: boolean;
  currentVersion: string;
  latestVersion: string | null;
  body: string | null;
  date: string | null;
  message: string;
}

export interface UpdateProgressEvent {
  stage: "downloading" | "installing" | "restarting" | "error";
  downloadedBytes: number;
  totalBytes: number | null;
  percent: number | null;
  message: string;
}

export interface WhatsNewNotice {
  version: string;
  body: string | null;
  date: string | null;
}

export interface DownloadItem {
  id: string;
  gid: string | null;
  engine: DownloadEngine;
  url: string;
  filename: string;
  saveDir: string;
  filePath: string;
  totalBytes: number;
  completedBytes: number;
  speedBytesPerSec: number;
  progress: number;
  etaSeconds: number | null;
  connections: number;
  maxConnections?: number;
  status: DownloadStatus;
  phase?: string | null;
  phaseLabel?: string | null;
  numPieces?: number;
  completedPieces?: number;
  pieceLength?: number;
  chunkMap?: number[];
  errorMessage: string | null;
  createdAtMs: number;
  completedAtMs?: number | null;
  durationSecs?: number | null;
}

export interface DownloadConnectionInfo {
  index: number;
  uri: string;
  host: string;
  speedBytesPerSec: number;
  status: "receiving" | "connecting" | string;
}

export interface DownloadTransferDetails {
  id: string;
  engine: DownloadEngine;
  status: DownloadStatus;
  phase: string;
  phaseLabel: string;
  assemblyMode: string;
  activeConnections: number;
  maxConnections: number;
  numPieces: number;
  completedPieces: number;
  pieceLength: number;
  chunkMap: number[];
  servers: DownloadConnectionInfo[];
}

export interface DownloadsSnapshot {
  items: DownloadItem[];
  activeCount: number;
  totalSpeedBytesPerSec: number;
  overallProgress: number;
  primaryItem: DownloadItem | null;
  aria2Ready: boolean;
  aria2Error: string | null;
}

export interface BridgeInfo {
  bridgeUrl: string;
  wsUrl: string;
  token: string;
  port: number;
  aria2Ready: boolean;
  defaultDownloadDir: string;
}

export type FfmpegInstallState =
  | "missing"
  | "downloading"
  | "extracting"
  | "ready"
  | "error";

export interface FfmpegStatus {
  installed: boolean;
  path: string | null;
  dir: string | null;
  source: string | null;
  state: FfmpegInstallState;
  progress: number | null;
  message: string | null;
}

export type DownloadQualityPreset = "best" | "1080p" | "720p" | "audio";

export interface AddDownloadInput {
  url: string;
  filename?: string;
  saveDir?: string;
  cookies?: string;
  userAgent?: string;
  referer?: string;
  forceEngine?: DownloadEngine;
  qualityPreset?: DownloadQualityPreset;
}

export interface DownloadPrefill {
  url: string | null;
  title: string | null;
  artist: string | null;
  sourceApp: string | null;
  thumbnailDataUrl: string | null;
  cookies: string | null;
  referer: string | null;
  userAgent: string | null;
  urlSource: string | null;
  engine?: DownloadEngine | null;
  fileSizeBytes?: number | null;
}

export interface InterceptDownloadInput {
  url: string;
  filename?: string;
  fileSizeBytes?: number;
  cookies?: string;
  userAgent?: string;
  referer?: string;
  source?: string;
}

export interface PendingIntercept {
  id: string;
  url: string;
  filename: string;
  host: string;
  fileSizeBytes: number | null;
  engine: DownloadEngine;
  saveDir: string;
  source: string;
}

export type RegistryHive = "hklm" | "hklmWow6432" | "hkcu" | "appx";
export type ScanMode = "safe" | "moderate" | "advanced";
export type LeftoverKind = "file" | "directory" | "registryKey" | "registryValue";
export type LeftoverConfidence = "high" | "medium";

export interface InstalledApp {
  id: string;
  displayName: string;
  publisher: string | null;
  displayVersion: string | null;
  installLocation: string | null;
  uninstallString: string | null;
  quietUninstallString: string | null;
  estimatedSizeKb: number;
  installDate: string | null;
  registryKeyPath: string;
  hive: RegistryHive;
  architecture?: string;
  urlInfoAbout?: string | null;
  displayIcon?: string | null;
  iconDataUrl?: string | null;
  packageFullName?: string | null;
  packageFamilyName?: string | null;
}

export interface BrokenShortcutItem {
  id: string;
  name: string;
  shortcutPath: string;
  targetPath: string;
  locationLabel: string;
  sizeBytes: number;
  modifiedAtMs?: number | null;
  requiresElevation: boolean;
}

export interface BrokenShortcutScanResult {
  items: BrokenShortcutItem[];
  scannedCount: number;
  skippedCount: number;
}

export interface LeftoverItem {
  id: string;
  kind: LeftoverKind;
  path: string;
  confidence: LeftoverConfidence;
  reason: string;
  sizeBytes: number;
  valueName?: string | null;
  modifiedAtMs?: number | null;
}

export interface LeftoverScanResult {
  appId: string;
  appName: string;
  scanMode?: ScanMode;
  items: LeftoverItem[];
  skippedBlockedCount: number;
  totalReclaimableBytes: number;
  registryKeyCount?: number;
  registryValueCount?: number;
  folderCount?: number;
  fileCount?: number;
}

export interface RestorePointResult {
  created: boolean;
  note: string;
}

export interface PendingUninstallSession {
  id: string;
  app: InstalledApp;
  scanMode: ScanMode;
  restorePointCreated: boolean;
  restorePointNote: string;
  startedAtMs: number;
}

export interface MsiHealthStatus {
  isMsi: boolean;
  productGuid: string | null;
  rewriteIToX: boolean;
  missingSourceDetected: boolean;
  missingPath: string | null;
  reason: string | null;
}

export interface UninstallRunResult {
  appId: string;
  launchedCommand: string;
  exitCode: number | null;
  succeeded: boolean;
  message: string;
  brokenMsiDetected?: boolean;
  msiAutoFixedFlag?: boolean;
}

export interface CleanupRequest {
  appId: string;
  appName: string;
  selectedItems: LeftoverItem[];
  createRestorePoint: boolean;
}

export interface CleanupFailure {
  path: string;
  error: string;
}

export interface CleanupReport {
  backupRegFiles: string[];
  restorePointCreated: boolean;
  restorePointNote: string;
  trashedFiles: string[];
  deletedRegistryKeys: string[];
  blockedItems: string[];
  failedItems: CleanupFailure[];
}

const FALLBACK_STATUS: SystemStatus = {
  appVersion: "0.1.0",
  platform: "browser-preview",
  islandVisible: true,
  fullscreenSuppressed: false,
  dashboardOpen: false,
  autostartEnabled: false,
  autoHideWhenIdle: false,
  globalShortcut: "Alt+K",
  theme: "light",
};

export const EMPTY_MEDIA_SESSION: MediaSessionInfo = {
  active: false,
  title: "",
  artist: "",
  sourceApp: "",
  playbackState: "stopped",
  canNext: false,
  canPrevious: false,
  thumbnailDataUrl: null,
  positionSeconds: null,
  durationSeconds: null,
};

export const EMPTY_DOWNLOADS_SNAPSHOT: DownloadsSnapshot = {
  items: [],
  activeCount: 0,
  totalSpeedBytesPerSec: 0,
  overallProgress: 0,
  primaryItem: null,
  aria2Ready: false,
  aria2Error: null,
};

const FALLBACK_BRIDGE_INFO: BridgeInfo = {
  bridgeUrl: "http://127.0.0.1:47921",
  wsUrl: "ws://127.0.0.1:47921/ws",
  token: "kst_preview_token",
  port: 47921,
  aria2Ready: false,
  defaultDownloadDir: "~/Downloads",
};

const FALLBACK_FFMPEG_STATUS: FfmpegStatus = {
  installed: false,
  path: null,
  dir: null,
  source: null,
  state: "missing",
  progress: null,
  message: "Install FFmpeg on-demand to unlock 1080p/4K video+audio merging.",
};

export function isTauriRuntime(): boolean {
  return (
    typeof window !== "undefined" &&
    "__TAURI_INTERNALS__" in window &&
    Boolean((window as unknown as Record<string, unknown>).__TAURI_INTERNALS__)
  );
}

export async function openDashboard(tab?: DashboardRouteTarget): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await invoke("open_dashboard", { tab: tab ?? null });
}

export async function openMediaDownloadOptions(
  media: MediaSessionInfo,
): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await invoke("open_media_download_options", { media });
}

export async function takePendingDownloadPrefill(): Promise<DownloadPrefill | null> {
  if (!isTauriRuntime()) {
    return null;
  }
  try {
    return await invoke<DownloadPrefill | null>("take_pending_download_prefill");
  } catch {
    return null;
  }
}

export async function resolveMediaUrl(
  title: string,
  artist?: string | null,
): Promise<string> {
  if (!isTauriRuntime()) {
    return `https://www.youtube.com/results?search_query=${encodeURIComponent(title)}`;
  }
  return invoke<string>("resolve_media_url", {
    title,
    artist: artist ?? null,
  });
}

export async function onDashboardPrefillDownload(
  handler: (prefill: DownloadPrefill) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<DownloadPrefill>("dashboard:prefill-download", (event) => {
    handler(event.payload);
  });
}

export async function minimizeCurrentWindow(): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await getCurrentWindow().minimize();
}

export async function toggleMaximizeCurrentWindow(): Promise<boolean> {
  if (!isTauriRuntime()) {
    return false;
  }
  const win = getCurrentWindow();
  await win.toggleMaximize();
  return win.isMaximized();
}

export async function isCurrentWindowMaximized(): Promise<boolean> {
  if (!isTauriRuntime()) {
    return false;
  }
  return getCurrentWindow().isMaximized();
}

export async function closeCurrentWindow(): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await getCurrentWindow().close();
}

export async function setIslandExpanded(expanded: boolean): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await invoke("set_island_expanded", { expanded });
}

export async function setIslandMode(mode: IslandMode): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await invoke("set_island_mode", { mode });
}

export async function setIslandToastActive(active: boolean): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await invoke("set_island_toast_active", { active });
}

export async function onIslandToggleExpand(
  handler: () => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen("island:toggle-expand", () => {
    handler();
  });
}

export async function getIslandPosition(): Promise<IslandPosition> {
  if (!isTauriRuntime()) {
    return { ...DEFAULT_ISLAND_POSITION };
  }
  return invoke<IslandPosition>("get_island_position");
}

export async function startIslandDrag(): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await invoke("start_island_drag");
}

export async function beginIslandDrag(): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await invoke("begin_island_drag");
}

export async function startIslandNativeDrag(): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await getCurrentWindow().startDragging();
}

export async function finishIslandDrag(): Promise<IslandPosition> {
  if (!isTauriRuntime()) {
    return { ...DEFAULT_ISLAND_POSITION };
  }
  return invoke<IslandPosition>("finish_island_drag");
}

export async function onIslandDragPreview(
  handler: (preview: IslandDragPreview) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<IslandDragPreview>("island:drag-preview", (event) => {
    handler(event.payload);
  });
}

export async function setIslandPosition(
  position: IslandPosition,
): Promise<IslandPosition> {
  if (!isTauriRuntime()) {
    return position;
  }
  return invoke<IslandPosition>("set_island_position", { position });
}

export async function resetIslandPosition(): Promise<IslandPosition> {
  if (!isTauriRuntime()) {
    return { ...DEFAULT_ISLAND_POSITION };
  }
  return invoke<IslandPosition>("reset_island_position");
}

export async function onIslandPositionChanged(
  handler: (position: IslandPosition) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<IslandPosition>("island:position-changed", (event) => {
    handler(event.payload);
  });
}

export async function onAppThemeChanged(
  handler: (payload: ThemeChangedPayload) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<ThemeChangedPayload>("app:theme-changed", (event) => {
    handler(event.payload);
  });
}

export async function setIslandTheme(
  islandTheme: IslandThemeMode,
): Promise<AppSettings> {
  if (!isTauriRuntime()) {
    return {
      autoHideWhenIdle: false,
      defaultDownloadDir: null,
      globalShortcut: "Alt+K",
      captureShortcut: "Alt+S",
      captureSaveDir: null,
      theme: "light",
      islandTheme,
      islandPosition: { ...DEFAULT_ISLAND_POSITION },
      smartBoostEnabled: false,
      smartBoostThresholdPercent: 85,
      downloadConnections: 16,
      autoCategorizeDownloads: true,
    };
  }
  return invoke<AppSettings>("set_island_theme", { islandTheme });
}

export async function startScreenCapture(): Promise<CaptureFrameMeta> {
  if (!isTauriRuntime()) {
    return {
      id: "mock-cap",
      width: 1280,
      height: 720,
      virtualX: 0,
      virtualY: 0,
      frameUrl: "",
      defaultSaveDir: "/Pictures/Kestrel Screenshots",
      windows: [
        { x: 580, y: 180, width: 460, height: 260, title: "Notes" },
        {
          x: 180,
          y: 110,
          width: 920,
          height: 500,
          title: "Kestrel Preview Window",
        },
      ],
      monitors: [{ x: 0, y: 0, width: 1280, height: 720, isPrimary: true }],
    };
  }
  return invoke<CaptureFrameMeta>("start_screen_capture");
}

export async function getActiveCaptureFrame(): Promise<CaptureFrameMeta | null> {
  if (!isTauriRuntime()) {
    return {
      id: "mock-cap",
      width: 1280,
      height: 720,
      virtualX: 0,
      virtualY: 0,
      frameUrl: "",
      defaultSaveDir: "/Pictures/Kestrel Screenshots",
      windows: [
        { x: 580, y: 180, width: 460, height: 260, title: "Notes" },
        {
          x: 180,
          y: 110,
          width: 920,
          height: 500,
          title: "Kestrel Preview Window",
        },
      ],
      monitors: [{ x: 0, y: 0, width: 1280, height: 720, isPrimary: true }],
    };
  }
  return invoke<CaptureFrameMeta | null>("get_active_capture_frame");
}

export async function getCaptureFrameBytes(): Promise<ArrayBuffer | null> {
  if (!isTauriRuntime()) {
    return null;
  }
  return invoke<ArrayBuffer>("get_capture_frame_bytes");
}

export async function revealCaptureOverlay(): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await invoke("reveal_capture_overlay");
}

export async function cancelScreenCapture(): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await invoke("cancel_screen_capture");
}

export async function copyCaptureToClipboard(
  width: number,
  height: number,
  rgbaBase64: string,
  pngBase64: string,
): Promise<CaptureActionResult> {
  if (!isTauriRuntime()) {
    return {
      action: "copy",
      width,
      height,
      filePath: null,
      message: `Copied screenshot (${width}×${height})`,
    };
  }
  return invoke<CaptureActionResult>("copy_capture_to_clipboard", {
    width,
    height,
    rgbaBase64,
    pngBase64,
  });
}

export async function saveCapturePng(
  width: number,
  height: number,
  pngBase64: string,
  targetPath?: string | null,
): Promise<CaptureActionResult> {
  if (!isTauriRuntime()) {
    return {
      action: "save",
      width,
      height,
      filePath: targetPath ?? "/Pictures/Kestrel Screenshots/Kestrel_mock.png",
      message: "Saved Kestrel_mock.png",
    };
  }
  return invoke<CaptureActionResult>("save_capture_png", {
    width,
    height,
    pngBase64,
    targetPath: targetPath ?? null,
  });
}

export async function saveCapturePngAs(
  width: number,
  height: number,
  pngBase64: string,
): Promise<CaptureActionResult | null> {
  if (!isTauriRuntime()) {
    return {
      action: "save",
      width,
      height,
      filePath: "/Pictures/Kestrel Screenshots/Kestrel_custom.png",
      message: "Saved Kestrel_custom.png",
    };
  }
  return invoke<CaptureActionResult | null>("save_capture_png_as", {
    width,
    height,
    pngBase64,
  });
}

export async function sendCaptureToShelf(
  width: number,
  height: number,
  pngBase64: string,
): Promise<CaptureActionResult> {
  if (!isTauriRuntime()) {
    return {
      action: "shelf",
      width,
      height,
      filePath: "/tmp/Kestrel_mock.png",
      message: `Added to Shelf (${width}×${height})`,
    };
  }
  return invoke<CaptureActionResult>("send_capture_to_shelf", {
    width,
    height,
    pngBase64,
  });
}

export interface OcrPackStatus {
  state: "ready" | "missing" | "installing" | "error" | string;
  vietnameseReady: boolean;
  activeEngine: "tesseract-vi" | "windows-ocr" | string;
  progress: number | null;
  message: string | null;
  tesseractPath: string | null;
}

export async function getOcrPackStatus(): Promise<OcrPackStatus> {
  if (!isTauriRuntime()) {
    return {
      state: "missing",
      vietnameseReady: false,
      activeEngine: "windows-ocr",
      progress: null,
      message: "Using Windows OCR (English). Install Vietnamese pack (~36 MB) for accurate diacritics.",
      tesseractPath: null,
    };
  }
  return invoke<OcrPackStatus>("get_ocr_pack_status");
}

export async function installVietnameseOcrPack(): Promise<OcrPackStatus> {
  if (!isTauriRuntime()) {
    return {
      state: "ready",
      vietnameseReady: true,
      activeEngine: "tesseract-vi",
      progress: 100,
      message: "Tesseract 5 LSTM (Tiếng Việt + English) ready",
      tesseractPath: "/usr/bin/tesseract",
    };
  }
  return invoke<OcrPackStatus>("install_vietnamese_ocr_pack");
}

export async function removeVietnameseOcrPack(): Promise<OcrPackStatus> {
  if (!isTauriRuntime()) {
    return {
      state: "missing",
      vietnameseReady: false,
      activeEngine: "windows-ocr",
      progress: null,
      message:
        "Using Windows OCR (English). Install Vietnamese pack (~36 MB) for accurate diacritics.",
      tesseractPath: null,
    };
  }
  return invoke<OcrPackStatus>("remove_vietnamese_ocr_pack");
}

export async function onOcrPackStatus(
  handler: (status: OcrPackStatus) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<OcrPackStatus>("capture:ocr-status", (event) => {
    handler(event.payload);
  });
}

export async function ocrCaptureRegion(
  width: number,
  height: number,
  rgbaBase64: string,
): Promise<CaptureActionResult> {
  if (!isTauriRuntime()) {
    return {
      action: "ocr",
      width,
      height,
      filePath: null,
      message: `Copied OCR text (24 chars · 1 line)`,
    };
  }
  return invoke<CaptureActionResult>("ocr_capture_region", {
    width,
    height,
    rgbaBase64,
  });
}

export async function pinCaptureToScreen(
  relX: number,
  relY: number,
  width: number,
  height: number,
  rgbaBase64: string,
): Promise<CaptureActionResult> {
  if (!isTauriRuntime()) {
    return {
      action: "pin",
      width,
      height,
      filePath: null,
      message: `Pinned (${width}×${height})`,
    };
  }
  return invoke<CaptureActionResult>("pin_capture_to_screen", {
    relX,
    relY,
    width,
    height,
    rgbaBase64,
  });
}

export async function decodeCaptureQr(
  width: number,
  height: number,
  rgbaBase64: string,
): Promise<CaptureActionResult> {
  if (!isTauriRuntime()) {
    return {
      action: "qr",
      width,
      height,
      filePath: null,
      message: "QR URL copied · https://kestrel.app",
      payload: "https://kestrel.app",
      isUrl: true,
    };
  }
  return invoke<CaptureActionResult>("decode_capture_qr", {
    width,
    height,
    rgbaBase64,
  });
}

export async function copyCaptureColor(
  text: string,
  hex: string,
): Promise<CaptureActionResult> {
  if (!isTauriRuntime()) {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      void navigator.clipboard.writeText(text).catch(() => {});
    }
    return {
      action: "color",
      width: 1,
      height: 1,
      filePath: null,
      message: `Copied color ${text}`,
      payload: text,
      isUrl: false,
    };
  }
  return invoke<CaptureActionResult>("copy_capture_color", { text, hex });
}

export async function openExternalUrl(url: string): Promise<void> {
  if (!isTauriRuntime()) {
    window.open(url, "_blank", "noopener,noreferrer");
    return;
  }
  await invoke("open_external_url", { url });
}

export async function startRegionRecording(
  relX: number,
  relY: number,
  width: number,
  height: number,
  format: RecordingFormat,
): Promise<RecordingStatus> {
  if (!isTauriRuntime()) {
    return {
      state: "recording",
      format,
      elapsedSec: 0,
      width,
      height,
      outputPath: `/tmp/Kestrel_Rec_preview.${format}`,
      message: `Recording ${format.toUpperCase()}`,
    };
  }
  return invoke<RecordingStatus>("start_region_recording", {
    relX,
    relY,
    width,
    height,
    format,
  });
}

export async function stopScreenRecording(): Promise<RecordingStatus> {
  if (!isTauriRuntime()) {
    return {
      state: "idle",
      format: null,
      elapsedSec: 0,
      width: 0,
      height: 0,
      outputPath: null,
      message: null,
    };
  }
  return invoke<RecordingStatus>("stop_screen_recording");
}

export async function getRecordingStatus(): Promise<RecordingStatus> {
  if (!isTauriRuntime()) {
    return {
      state: "idle",
      format: null,
      elapsedSec: 0,
      width: 0,
      height: 0,
      outputPath: null,
      message: null,
    };
  }
  return invoke<RecordingStatus>("get_recording_status");
}

export async function onRecordingState(
  handler: (status: RecordingStatus) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<RecordingStatus>("capture:recording-state", (event) => {
    handler(event.payload);
  });
}

export async function getPrivacySnapshot(): Promise<PrivacySnapshot> {
  if (!isTauriRuntime()) {
    return {
      micActiveApps: [],
      camActiveApps: [],
      micMuted: false,
      micDeviceName: "Built-in Microphone",
    };
  }
  return invoke<PrivacySnapshot>("get_privacy_snapshot");
}

export async function toggleMicMute(): Promise<PrivacySnapshot> {
  if (!isTauriRuntime()) {
    return {
      micActiveApps: [],
      camActiveApps: [],
      micMuted: true,
      micDeviceName: "Built-in Microphone",
    };
  }
  return invoke<PrivacySnapshot>("toggle_mic_mute");
}

export async function onPrivacyState(
  handler: (snapshot: PrivacySnapshot) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<PrivacySnapshot>("island:privacy-state", (event) => {
    handler(event.payload);
  });
}

export async function setAppLanguage(
  language: AppLanguage,
): Promise<AppSettings> {
  if (!isTauriRuntime()) {
    return {
      autoHideWhenIdle: false,
      defaultDownloadDir: null,
      globalShortcut: "Alt+K",
      captureShortcut: "Alt+S",
      captureSaveDir: null,
      theme: "light",
      islandTheme: "follow",
      islandPosition: { ...DEFAULT_ISLAND_POSITION },
      smartBoostEnabled: false,
      smartBoostThresholdPercent: 85,
      downloadConnections: 16,
      autoCategorizeDownloads: true,
      language,
      onboardingCompleted: true,
    };
  }
  return invoke<AppSettings>("set_app_language", { language });
}

export async function onAppLanguageChanged(
  handler: (language: AppLanguage) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<AppLanguage>("app:language-changed", (event) => {
    handler(event.payload);
  });
}

export async function setOnboardingCompleted(
  completed: boolean,
): Promise<AppSettings> {
  if (!isTauriRuntime()) {
    return {
      autoHideWhenIdle: false,
      defaultDownloadDir: null,
      globalShortcut: "Alt+K",
      captureShortcut: "Alt+S",
      captureSaveDir: null,
      theme: "light",
      islandTheme: "follow",
      islandPosition: { ...DEFAULT_ISLAND_POSITION },
      smartBoostEnabled: false,
      smartBoostThresholdPercent: 85,
      downloadConnections: 16,
      autoCategorizeDownloads: true,
      language: "en",
      onboardingCompleted: completed,
      contextMenuTraceEnabled: true,
    };
  }
  return invoke<AppSettings>("set_onboarding_completed", { completed });
}

export async function setContextMenuTraceEnabled(
  enabled: boolean,
): Promise<AppSettings> {
  if (!isTauriRuntime()) {
    return {
      autoHideWhenIdle: false,
      defaultDownloadDir: null,
      globalShortcut: "Alt+K",
      captureShortcut: "Alt+S",
      captureSaveDir: null,
      theme: "light",
      islandTheme: "follow",
      islandPosition: { ...DEFAULT_ISLAND_POSITION },
      smartBoostEnabled: false,
      smartBoostThresholdPercent: 85,
      downloadConnections: 16,
      autoCategorizeDownloads: true,
      language: "en",
      onboardingCompleted: true,
      contextMenuTraceEnabled: enabled,
    };
  }
  return invoke<AppSettings>("set_context_menu_trace_enabled", { enabled });
}

export interface SystemAudioSnapshot {
  percent: number;
  muted: boolean;
  deviceName: string;
}

export type SystemHudEvent =
  | {
      kind: "volume";
      percent: number;
      muted: boolean;
      deviceName: string;
    }
  | {
      kind: "bluetooth";
      deviceName: string;
      batteryPercent: number | null;
      connected: boolean;
    }
  | {
      kind: "lockKey";
      key: "caps" | "num" | string;
      enabled: boolean;
    }
  | {
      kind: "mic";
      muted: boolean;
      deviceName: string;
    }
  | {
      kind: "privacy";
      appName: string;
      micActive: boolean;
      camActive: boolean;
    };

export async function getSystemAudioSnapshot(): Promise<SystemAudioSnapshot> {
  if (!isTauriRuntime()) {
    return { percent: 64, muted: false, deviceName: "Studio Speakers" };
  }
  return invoke<SystemAudioSnapshot>("get_system_audio_snapshot");
}

export async function setSystemVolume(
  percent: number,
): Promise<SystemAudioSnapshot> {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  if (!isTauriRuntime()) {
    return { percent: clamped, muted: false, deviceName: "Studio Speakers" };
  }
  return invoke<SystemAudioSnapshot>("set_system_volume", { percent: clamped });
}

export async function toggleSystemMute(): Promise<SystemAudioSnapshot> {
  if (!isTauriRuntime()) {
    return { percent: 64, muted: true, deviceName: "Studio Speakers" };
  }
  return invoke<SystemAudioSnapshot>("toggle_system_mute");
}

export async function onIslandHudEvent(
  handler: (event: SystemHudEvent) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<SystemHudEvent>("island:hud-event", (event) => {
    handler(event.payload);
  });
}

export async function openCaptureFileLocation(path: string): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await invoke("open_capture_file_location", { path });
}

export async function setDownloadSpeedLimit(
  limitBps: number,
): Promise<AppSettings> {
  if (!isTauriRuntime()) {
    return {
      autoHideWhenIdle: false,
      defaultDownloadDir: null,
      globalShortcut: "Alt+K",
      theme: "light",
      smartBoostEnabled: false,
      smartBoostThresholdPercent: 85,
      downloadSpeedLimitBps: limitBps,
    };
  }
  return invoke<AppSettings>("set_download_speed_limit", { limitBps });
}

export async function setMaxConcurrentDownloads(
  maxConcurrent: number,
): Promise<AppSettings> {
  if (!isTauriRuntime()) {
    return {
      autoHideWhenIdle: false,
      defaultDownloadDir: null,
      globalShortcut: "Alt+K",
      theme: "light",
      smartBoostEnabled: false,
      smartBoostThresholdPercent: 85,
      maxConcurrentDownloads: maxConcurrent,
    };
  }
  return invoke<AppSettings>("set_max_concurrent_downloads", { maxConcurrent });
}

export async function addBatchDownloads(
  urls: string[],
  saveDir?: string,
): Promise<BatchDownloadResult> {
  if (!isTauriRuntime()) {
    const valid = urls.filter((u) => /^https?:\/\//i.test(u.trim())).length;
    return { added: valid, skipped: urls.length - valid };
  }
  return invoke<BatchDownloadResult>("add_batch_downloads", {
    urls,
    saveDir: saveDir ?? null,
  });
}

export async function getPostDownloadAction(): Promise<PostDownloadAction> {
  if (!isTauriRuntime()) {
    return "none";
  }
  return invoke<PostDownloadAction>("get_post_download_action");
}

export async function setPostDownloadAction(
  action: PostDownloadAction,
): Promise<PostDownloadAction> {
  if (!isTauriRuntime()) {
    return action;
  }
  return invoke<PostDownloadAction>("set_post_download_action", { action });
}

export async function cancelPostDownloadAction(): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await invoke("cancel_post_download_action");
}

export async function onPostActionCountdown(
  handler: (event: PostActionCountdownEvent) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<PostActionCountdownEvent>(
    "downloads:post-action-countdown",
    (event) => {
      handler(event.payload);
    },
  );
}

export async function computeDownloadChecksum(
  id: string,
): Promise<DownloadChecksum> {
  if (!isTauriRuntime()) {
    return {
      sha256:
        "3c5a6c7b4a5e4e59e8d294895bb9083786712352c496619f29e041f014658367",
      md5: "753075a5195e8240559136776478594f",
      fileSizeBytes: 1024,
      durationMs: 12,
    };
  }
  return invoke<DownloadChecksum>("compute_download_checksum", { id });
}

export async function setCaptureShortcut(
  shortcut: string,
): Promise<AppSettings> {
  if (!isTauriRuntime()) {
    return {
      autoHideWhenIdle: false,
      defaultDownloadDir: null,
      globalShortcut: "Alt+K",
      captureShortcut: shortcut,
      captureSaveDir: null,
      theme: "light",
      islandTheme: "follow",
      islandPosition: { ...DEFAULT_ISLAND_POSITION },
      smartBoostEnabled: false,
      smartBoostThresholdPercent: 85,
      downloadConnections: 16,
      autoCategorizeDownloads: true,
    };
  }
  return invoke<AppSettings>("set_capture_shortcut", { shortcut });
}

export async function pickCaptureSaveFolder(): Promise<AppSettings | null> {
  if (!isTauriRuntime()) {
    return null;
  }
  return invoke<AppSettings | null>("pick_capture_save_folder");
}

export async function onIslandCaptureNotice(
  handler: (notice: CaptureNoticePayload) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<CaptureNoticePayload>("island:capture-notice", (event) => {
    handler(event.payload);
  });
}

export async function getAppSettings(): Promise<AppSettings> {
  if (!isTauriRuntime()) {
    return {
      autoHideWhenIdle: false,
      defaultDownloadDir: null,
      globalShortcut: "Alt+K",
      theme: "light",
      smartBoostEnabled: false,
      smartBoostThresholdPercent: 85,
      downloadConnections: 16,
      autoCategorizeDownloads: true,
    };
  }
  return invoke<AppSettings>("get_app_settings");
}

export async function setAutoHideWhenIdle(
  enabled: boolean,
): Promise<AppSettings> {
  if (!isTauriRuntime()) {
    return {
      autoHideWhenIdle: enabled,
      defaultDownloadDir: null,
      globalShortcut: "Alt+K",
      theme: "light",
      smartBoostEnabled: false,
      smartBoostThresholdPercent: 85,
      downloadConnections: 16,
      autoCategorizeDownloads: true,
    };
  }
  return invoke<AppSettings>("set_auto_hide_when_idle", { enabled });
}

export async function setAppTheme(theme: KestrelTheme): Promise<AppSettings> {
  if (!isTauriRuntime()) {
    return {
      autoHideWhenIdle: false,
      defaultDownloadDir: null,
      globalShortcut: "Alt+K",
      theme,
      smartBoostEnabled: false,
      smartBoostThresholdPercent: 85,
      downloadConnections: 16,
      autoCategorizeDownloads: true,
    };
  }
  return invoke<AppSettings>("set_app_theme", { theme });
}

export async function setSmartBoostSettings(
  enabled: boolean,
  thresholdPercent: number,
): Promise<AppSettings> {
  if (!isTauriRuntime()) {
    return {
      autoHideWhenIdle: false,
      defaultDownloadDir: null,
      globalShortcut: "Alt+K",
      theme: "light",
      smartBoostEnabled: enabled,
      smartBoostThresholdPercent: Math.max(70, Math.min(95, thresholdPercent)),
      downloadConnections: 16,
      autoCategorizeDownloads: true,
    };
  }
  return invoke<AppSettings>("set_smart_boost_settings", {
    enabled,
    thresholdPercent,
  });
}

export async function setDownloadConnections(
  connections: number,
): Promise<AppSettings> {
  if (!isTauriRuntime()) {
    const normalized = connections <= 6 ? 4 : connections <= 12 ? 8 : 16;
    return {
      autoHideWhenIdle: false,
      defaultDownloadDir: null,
      globalShortcut: "Alt+K",
      theme: "light",
      smartBoostEnabled: false,
      smartBoostThresholdPercent: 85,
      downloadConnections: normalized,
      autoCategorizeDownloads: true,
    };
  }
  return invoke<AppSettings>("set_download_connections", { connections });
}

export async function setAutoCategorizeDownloads(
  enabled: boolean,
): Promise<AppSettings> {
  if (!isTauriRuntime()) {
    return {
      autoHideWhenIdle: false,
      defaultDownloadDir: null,
      globalShortcut: "Alt+K",
      theme: "light",
      smartBoostEnabled: false,
      smartBoostThresholdPercent: 85,
      downloadConnections: 16,
      autoCategorizeDownloads: enabled,
    };
  }
  return invoke<AppSettings>("set_auto_categorize_downloads", { enabled });
}

export async function setAutostartEnabled(enabled: boolean): Promise<boolean> {
  if (!isTauriRuntime()) {
    return enabled;
  }
  return invoke<boolean>("set_autostart_enabled", { enabled });
}

export async function clearCompletedDownloads(): Promise<number> {
  if (!isTauriRuntime()) {
    return 0;
  }
  return invoke<number>("clear_completed_downloads");
}

export async function pickDownloadFolder(): Promise<BridgeInfo | null> {
  if (!isTauriRuntime()) {
    return null;
  }
  return invoke<BridgeInfo | null>("pick_download_folder");
}

export async function getMediaStatus(): Promise<MediaSessionInfo> {
  if (!isTauriRuntime()) {
    return EMPTY_MEDIA_SESSION;
  }
  try {
    return await invoke<MediaSessionInfo>("get_media_status");
  } catch {
    return EMPTY_MEDIA_SESSION;
  }
}

export async function onMediaStatus(
  handler: (media: MediaSessionInfo) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<MediaSessionInfo>("media:status", (event) => {
    handler(event.payload);
  });
}

export async function controlMediaPlayPause(): Promise<MediaSessionInfo | null> {
  if (!isTauriRuntime()) {
    return null;
  }
  return invoke<MediaSessionInfo>("control_media_play_pause");
}

export async function controlMediaNext(): Promise<MediaSessionInfo | null> {
  if (!isTauriRuntime()) {
    return null;
  }
  return invoke<MediaSessionInfo>("control_media_next");
}

export async function controlMediaSeek(
  positionSecs: number,
): Promise<MediaSessionInfo | null> {
  if (!isTauriRuntime()) {
    return null;
  }
  return invoke<MediaSessionInfo>("control_media_seek", {
    positionSecs: Math.max(0, Math.round(positionSecs)),
  });
}

/** Jumps a live stream back to its newest point (the live edge). */
export async function controlMediaSeekToLive(): Promise<MediaSessionInfo | null> {
  if (!isTauriRuntime()) {
    return null;
  }
  return invoke<MediaSessionInfo>("control_media_seek_to_live");
}

export async function controlMediaPrevious(): Promise<MediaSessionInfo | null> {
  if (!isTauriRuntime()) {
    return null;
  }
  return invoke<MediaSessionInfo>("control_media_previous");
}

export async function checkRunningProcesses(
  app: InstalledApp,
): Promise<RunningProcessInfo[]> {
  if (!isTauriRuntime()) {
    return [];
  }
  return invoke<RunningProcessInfo[]>("check_running_processes", { app });
}

export async function closeRunningProcesses(
  pids: number[],
): Promise<CloseProcessesResult> {
  if (!isTauriRuntime()) {
    return { closedPids: pids, failedPids: [] };
  }
  return invoke<CloseProcessesResult>("close_running_processes", { pids });
}

export async function getCachedUpdateInfo(): Promise<UpdateCheckResult | null> {
  if (!isTauriRuntime()) {
    return null;
  }
  try {
    return await invoke<UpdateCheckResult | null>("get_cached_update_info");
  } catch {
    return null;
  }
}

export async function checkForUpdates(): Promise<UpdateCheckResult> {
  if (!isTauriRuntime()) {
    return {
      available: false,
      configured: false,
      currentVersion: "0.1.0",
      latestVersion: null,
      body: null,
      date: null,
      message: "Running in browser preview (updater active in Tauri desktop app).",
    };
  }
  return invoke<UpdateCheckResult>("check_for_updates");
}

export async function installUpdate(): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await invoke("install_update");
}

export async function onUpdaterAvailable(
  handler: (result: UpdateCheckResult) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<UpdateCheckResult>("updater:available", (event) => {
    handler(event.payload);
  });
}

export async function onUpdaterProgress(
  handler: (progress: UpdateProgressEvent) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<UpdateProgressEvent>("updater:progress", (event) => {
    handler(event.payload);
  });
}

export async function getWhatsNewNotice(): Promise<WhatsNewNotice | null> {
  if (!isTauriRuntime()) {
    return null;
  }
  try {
    return await invoke<WhatsNewNotice | null>("get_whats_new_notice");
  } catch {
    return null;
  }
}

export async function dismissWhatsNewNotice(): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await invoke("dismiss_whats_new_notice");
}

export async function toggleIslandVisibility(): Promise<boolean> {
  if (!isTauriRuntime()) {
    return true;
  }
  return invoke<boolean>("toggle_island_visibility");
}

export async function getSystemStatus(): Promise<SystemStatus> {
  if (!isTauriRuntime()) {
    return FALLBACK_STATUS;
  }
  try {
    return await invoke<SystemStatus>("get_system_status");
  } catch {
    return FALLBACK_STATUS;
  }
}

export async function getDownloadsSnapshot(): Promise<DownloadsSnapshot> {
  if (!isTauriRuntime()) {
    return EMPTY_DOWNLOADS_SNAPSHOT;
  }
  try {
    return await invoke<DownloadsSnapshot>("get_downloads_snapshot");
  } catch {
    return EMPTY_DOWNLOADS_SNAPSHOT;
  }
}

export async function getDownloadDetails(
  id: string,
): Promise<DownloadTransferDetails | null> {
  if (!isTauriRuntime()) {
    return null;
  }
  try {
    return await invoke<DownloadTransferDetails>("get_download_details", {
      id,
    });
  } catch {
    return null;
  }
}

export async function getBridgeInfo(): Promise<BridgeInfo> {
  if (!isTauriRuntime()) {
    return FALLBACK_BRIDGE_INFO;
  }
  try {
    return await invoke<BridgeInfo>("get_bridge_info");
  } catch {
    return FALLBACK_BRIDGE_INFO;
  }
}

export async function regenerateBridgeToken(): Promise<BridgeInfo> {
  if (!isTauriRuntime()) {
    return {
      ...FALLBACK_BRIDGE_INFO,
      token: `kst_preview_${Date.now()}`,
    };
  }
  return invoke<BridgeInfo>("regenerate_bridge_token");
}

export async function addDownload(input: AddDownloadInput): Promise<DownloadItem | null> {
  if (!isTauriRuntime()) {
    return null;
  }
  return invoke<DownloadItem>("add_download", { request: input });
}

export async function stageDownloadIntercept(
  input: InterceptDownloadInput,
): Promise<PendingIntercept | null> {
  if (!isTauriRuntime()) {
    let host = "example.com";
    let filename = input.filename || "download";
    try {
      const parsed = new URL(input.url);
      host = parsed.hostname;
      const seg = parsed.pathname.split("/").filter(Boolean).pop();
      if (!input.filename && seg) {
        filename = seg;
      }
    } catch {
      // Ignore malformed preview URL.
    }
    const lowerHost = host.toLowerCase();
    const isVideo =
      lowerHost.includes("youtube.com") ||
      lowerHost.includes("youtu.be") ||
      lowerHost.includes("tiktok.com") ||
      lowerHost.includes("facebook.com");
    return {
      id: `icpt-preview-${Date.now()}`,
      url: input.url,
      filename,
      host,
      fileSizeBytes: input.fileSizeBytes ?? null,
      engine: isVideo ? "ytdlp" : "aria2",
      saveDir: "~/Downloads",
      source: input.source ?? "drop",
    };
  }
  return invoke<PendingIntercept>("stage_download_intercept", {
    request: input,
  });
}

export async function getPendingIntercepts(): Promise<PendingIntercept[]> {
  if (!isTauriRuntime()) {
    return [];
  }
  try {
    return await invoke<PendingIntercept[]>("get_pending_intercepts");
  } catch {
    return [];
  }
}

export async function confirmInterceptDownload(
  id: string,
  qualityPreset?: DownloadQualityPreset,
): Promise<DownloadItem | null> {
  if (!isTauriRuntime()) {
    return null;
  }
  return invoke<DownloadItem>("confirm_intercept_download", {
    id,
    qualityPreset: qualityPreset ?? null,
  });
}

export async function openInterceptInDashboard(id: string): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await invoke("open_intercept_in_dashboard", { id });
}

export async function dismissInterceptDownload(id: string): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await invoke("dismiss_intercept_download", { id });
}

export async function onIslandInterceptQueue(
  handler: (queue: PendingIntercept[]) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<PendingIntercept[]>("island:intercept-queue", (event) => {
    handler(event.payload);
  });
}

export async function pauseDownload(id: string): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await invoke("pause_download", { id });
}

export async function resumeDownload(id: string): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await invoke("resume_download", { id });
}

export interface PendingUrlRefresh {
  id: string;
  filename: string;
  oldUrl: string;
  saveDir: string;
  armedAtMs: number;
}

export interface RefreshDownloadUrlInput {
  id: string;
  newUrl: string;
  cookies?: string;
  userAgent?: string;
  referer?: string;
}

export interface DownloadUrlRefreshedEvent {
  oldId: string;
  newId: string;
  filename: string;
  url: string;
}

export async function cancelDownload(id: string): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await invoke("cancel_download", { id });
}

export async function refreshDownloadUrl(
  input: RefreshDownloadUrlInput,
): Promise<DownloadItem | null> {
  if (!isTauriRuntime()) {
    return null;
  }
  return invoke<DownloadItem>("refresh_download_url", { request: input });
}

export async function armDownloadUrlRefresh(
  id: string,
): Promise<PendingUrlRefresh> {
  if (!isTauriRuntime()) {
    return {
      id,
      filename: "download",
      oldUrl: "",
      saveDir: "~/Downloads",
      armedAtMs: Date.now(),
    };
  }
  return invoke<PendingUrlRefresh>("arm_download_url_refresh", { id });
}

export async function cancelDownloadUrlRefresh(): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await invoke("cancel_download_url_refresh");
}

export async function onDownloadUrlRefreshed(
  handler: (event: DownloadUrlRefreshedEvent) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<DownloadUrlRefreshedEvent>(
    "downloads:url-refreshed",
    (event) => {
      handler(event.payload);
    },
  );
}

export async function openDownloadFolder(id?: string): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await invoke("open_download_folder", { id: id ?? null });
}

export async function openDownloadedFile(id: string): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await invoke("open_downloaded_file", { id });
}

export async function deleteDownloadedFile(id: string): Promise<boolean> {
  if (!isTauriRuntime()) {
    return false;
  }
  return invoke<boolean>("delete_downloaded_file", { id });
}

export async function openChromeExtensionDownload(): Promise<string> {
  if (!isTauriRuntime()) {
    return "https://github.com/QuocDuong16/kestrel/releases/latest";
  }
  return invoke<string>("open_chrome_extension_download");
}

export async function onDashboardNavigate(
  handler: (tab: DashboardTab, subTab?: string) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<string>("dashboard:navigate", (event) => {
    const tab = event.payload;
    if (tab === "cleaner:processes") {
      handler("cleaner", "processes");
    } else if (
      tab === "uninstaller" ||
      tab === "cleaner" ||
      tab === "settings" ||
      tab === "downloads"
    ) {
      handler(tab);
    } else {
      handler("downloads");
    }
  });
}

export async function onDownloadsProgress(
  handler: (snapshot: DownloadsSnapshot) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<DownloadsSnapshot>("downloads:progress", (event) => {
    handler(event.payload);
  });
}

export async function getFfmpegStatus(): Promise<FfmpegStatus> {
  if (!isTauriRuntime()) {
    return FALLBACK_FFMPEG_STATUS;
  }
  try {
    return await invoke<FfmpegStatus>("get_ffmpeg_status");
  } catch {
    return FALLBACK_FFMPEG_STATUS;
  }
}

export async function installFfmpeg(): Promise<FfmpegStatus> {
  if (!isTauriRuntime()) {
    return {
      installed: true,
      path: "%LocalAppData%\\kestrel\\bin\\ffmpeg.exe",
      dir: "%LocalAppData%\\kestrel\\bin",
      source: "managed",
      state: "ready",
      progress: 100,
      message: "FFmpeg installed (preview).",
    };
  }
  return invoke<FfmpegStatus>("install_ffmpeg");
}

export async function removeManagedFfmpeg(): Promise<FfmpegStatus> {
  if (!isTauriRuntime()) {
    return { ...FALLBACK_FFMPEG_STATUS };
  }
  return invoke<FfmpegStatus>("remove_ffmpeg");
}

export async function onFfmpegStatus(
  handler: (status: FfmpegStatus) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<FfmpegStatus>("ffmpeg:status", (event) => {
    handler(event.payload);
  });
}

export async function listInstalledApps(): Promise<InstalledApp[]> {
  if (!isTauriRuntime()) {
    return [];
  }
  return invoke<InstalledApp[]>("list_installed_apps");
}

export async function createPreUninstallRestorePoint(
  appName: string,
): Promise<RestorePointResult> {
  if (!isTauriRuntime()) {
    return {
      created: true,
      note: `Preview restore point before uninstalling ${appName}.`,
    };
  }
  return invoke<RestorePointResult>("create_pre_uninstall_restore_point", {
    appName,
  });
}

export async function listPendingUninstallSessions(): Promise<
  PendingUninstallSession[]
> {
  if (!isTauriRuntime()) {
    return [];
  }
  try {
    return await invoke<PendingUninstallSession[]>(
      "list_pending_uninstall_sessions",
    );
  } catch {
    return [];
  }
}

export async function savePendingUninstallSession(
  session: PendingUninstallSession,
): Promise<PendingUninstallSession[]> {
  if (!isTauriRuntime()) {
    return [session];
  }
  return invoke<PendingUninstallSession[]>("save_pending_uninstall_session", {
    session,
  });
}

export async function clearPendingUninstallSession(
  sessionId: string,
): Promise<PendingUninstallSession[]> {
  if (!isTauriRuntime()) {
    return [];
  }
  return invoke<PendingUninstallSession[]>("clear_pending_uninstall_session", {
    sessionId,
  });
}

export async function openAppInstallFolder(path: string): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await invoke("open_app_install_folder", { path });
}

export async function checkMsiHealth(
  app: InstalledApp,
): Promise<MsiHealthStatus> {
  if (!isTauriRuntime()) {
    return {
      isMsi: false,
      productGuid: null,
      rewriteIToX: false,
      missingSourceDetected: false,
      missingPath: null,
      reason: null,
    };
  }
  try {
    return await invoke<MsiHealthStatus>("check_msi_health", { app });
  } catch {
    return {
      isMsi: false,
      productGuid: null,
      rewriteIToX: false,
      missingSourceDetected: false,
      missingPath: null,
      reason: null,
    };
  }
}

export async function runNativeUninstaller(
  app: InstalledApp,
): Promise<UninstallRunResult> {
  if (!isTauriRuntime()) {
    return {
      appId: app.id,
      launchedCommand: app.uninstallString ?? "preview-uninstall",
      exitCode: 0,
      succeeded: true,
      message: "Preview uninstaller completed.",
    };
  }
  return invoke<UninstallRunResult>("run_native_uninstaller", { app });
}

export async function scanAppLeftovers(
  app: InstalledApp,
  mode: ScanMode = "moderate",
): Promise<LeftoverScanResult> {
  if (!isTauriRuntime()) {
    return {
      appId: app.id,
      appName: app.displayName,
      scanMode: mode,
      items: [],
      skippedBlockedCount: 0,
      totalReclaimableBytes: 0,
      registryKeyCount: 0,
      registryValueCount: 0,
      folderCount: 0,
      fileCount: 0,
    };
  }
  return invoke<LeftoverScanResult>("scan_app_leftovers", { app, mode });
}

export async function executeLeftoverCleanup(
  request: CleanupRequest,
): Promise<CleanupReport> {
  if (!isTauriRuntime()) {
    return {
      backupRegFiles: [],
      restorePointCreated: false,
      restorePointNote: "Browser preview mode.",
      trashedFiles: [],
      deletedRegistryKeys: [],
      blockedItems: [],
      failedItems: [],
    };
  }
  return invoke<CleanupReport>("execute_leftover_cleanup", { request });
}

export async function listStoreApps(): Promise<InstalledApp[]> {
  if (!isTauriRuntime()) {
    return [];
  }
  return invoke<InstalledApp[]>("list_store_apps");
}

export async function scanBrokenShortcuts(): Promise<BrokenShortcutScanResult> {
  if (!isTauriRuntime()) {
    return { items: [], scannedCount: 0, skippedCount: 0 };
  }
  return invoke<BrokenShortcutScanResult>("scan_broken_shortcuts");
}

export async function cleanupBrokenShortcuts(
  items: BrokenShortcutItem[],
): Promise<CleanupReport> {
  if (!isTauriRuntime()) {
    return {
      backupRegFiles: [],
      restorePointCreated: false,
      restorePointNote: "Browser preview mode.",
      trashedFiles: items.map((i) => i.shortcutPath),
      deletedRegistryKeys: [],
      blockedItems: [],
      failedItems: [],
    };
  }
  return invoke<CleanupReport>("cleanup_broken_shortcuts", { items });
}

export interface SystemGlance {
  cpuPercent: number;
  memoryPercent: number;
  memoryUsedBytes: number;
  memoryTotalBytes: number;
  netDownBytesPerSec: number;
  netUpBytesPerSec: number;
}

export type ShelfItemKind =
  | "file"
  | "image"
  | "video"
  | "audio"
  | "archive"
  | "folder"
  | "text";

export interface ShelfItem {
  id: string;
  name: string;
  path: string;
  kind: ShelfItemKind;
  extension: string;
  sizeBytes: number;
  isTemp: boolean;
  textPreview: string | null;
  addedAtMs: number;
}

export type ConvertAction =
  | "compress-video"
  | "extract-mp3"
  | "convert-webp"
  | "convert-jpg"
  | "compress-zip";

export interface ConvertProgressEvent {
  jobId: string;
  action: ConvertAction;
  label: string;
  percent: number;
  done: boolean;
  error: string | null;
  outputItem: ShelfItem | null;
}

export interface NativeDragDropEvent {
  type: "enter" | "over" | "drop" | "leave";
  paths?: string[];
}

export async function getSystemGlance(): Promise<SystemGlance> {
  if (!isTauriRuntime()) {
    return {
      cpuPercent: 18.4,
      memoryPercent: 54.2,
      memoryUsedBytes: 8.7 * 1024 * 1024 * 1024,
      memoryTotalBytes: 16 * 1024 * 1024 * 1024,
      netDownBytesPerSec: 2_450_000,
      netUpBytesPerSec: 185_000,
    };
  }
  return invoke<SystemGlance>("get_system_glance");
}

export async function listShelfItems(): Promise<ShelfItem[]> {
  if (!isTauriRuntime()) {
    return [];
  }
  return invoke<ShelfItem[]>("list_shelf_items");
}

export async function addShelfPaths(paths: string[]): Promise<ShelfItem[]> {
  if (!isTauriRuntime()) {
    return [];
  }
  return invoke<ShelfItem[]>("add_shelf_paths", { paths });
}

export async function addShelfText(text: string): Promise<ShelfItem[]> {
  if (!isTauriRuntime()) {
    return [];
  }
  return invoke<ShelfItem[]>("add_shelf_text", { text });
}

export async function addShelfImage(
  base64Data: string,
  extHint = "png",
): Promise<ShelfItem[]> {
  if (!isTauriRuntime()) {
    return [];
  }
  return invoke<ShelfItem[]>("add_shelf_image", { base64Data, extHint });
}

export async function removeShelfItem(id: string): Promise<ShelfItem[]> {
  if (!isTauriRuntime()) {
    return [];
  }
  return invoke<ShelfItem[]>("remove_shelf_item", { id });
}

export async function clearShelf(): Promise<ShelfItem[]> {
  if (!isTauriRuntime()) {
    return [];
  }
  return invoke<ShelfItem[]>("clear_shelf");
}

export async function startShelfDrag(ids: string[]): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await invoke("start_shelf_drag", { ids });
}

export async function copyShelfItems(ids: string[]): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await invoke("copy_shelf_items", { ids });
}

export async function convertShelfItems(
  ids: string[],
  action: ConvertAction,
): Promise<ShelfItem> {
  if (!isTauriRuntime()) {
    throw new Error("Quick convert requires the desktop app.");
  }
  return invoke<ShelfItem>("convert_shelf_items", { ids, action });
}

export async function openShelfItemFolder(id: string): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await invoke("open_shelf_item_folder", { id });
}

export async function onShelfConvertProgress(
  handler: (event: ConvertProgressEvent) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<ConvertProgressEvent>("shelf:convert-progress", (event) => {
    handler(event.payload);
  });
}

export async function onWindowDragDrop(
  handler: (event: NativeDragDropEvent) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return getCurrentWindow().onDragDropEvent((event) => {
    const payload = event.payload;
    if (payload.type === "enter") {
      handler({ type: "enter", paths: payload.paths });
    } else if (payload.type === "over") {
      handler({ type: "over" });
    } else if (payload.type === "drop") {
      handler({ type: "drop", paths: payload.paths });
    } else {
      handler({ type: "leave" });
    }
  });
}

export type UnifiedDropEvent =
  | { type: "enter"; hint: "files" | "url" | "image" | "text" | string }
  | { type: "leave" }
  | { type: "dropFiles"; paths: string[] }
  | { type: "dropUrl"; url: string; isImage: boolean }
  | { type: "dropText"; text: string };

export async function onIslandUnifiedDrop(
  handler: (event: UnifiedDropEvent) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<UnifiedDropEvent>("island:unified-drop", (event) => {
    handler(event.payload);
  });
}

// --- Cleaner & PC Boost (v0.3.0) ---

export interface DriveSpaceInfo {
  driveLabel: string;
  totalBytes: number;
  freeBytes: number;
  usedBytes: number;
  usedPercent: number;
}

export interface BoostResult {
  ramBeforeBytes: number;
  ramAfterBytes: number;
  freedRamBytes: number;
  trimmedProcesses: number;
  freedTempBytes: number;
  deletedTempFiles: number;
  skippedLockedFiles: number;
  note: string;
}

export type CleanupCategory =
  | "safeTemp"
  | "appCache"
  | "windowsSystem"
  | "devCache"
  | "recycleBin";

export interface CleanupTargetEntry {
  id: string;
  category: CleanupCategory;
  title: string;
  description: string;
  path: string;
  sizeBytes: number;
  fileCount: number;
  requiresElevation: boolean;
  recommendedChecked: boolean;
  isRunning?: boolean;
  runningProcessName?: string | null;
  accessDenied?: boolean;
}

export interface DeepCleanScanResult {
  targets: CleanupTargetEntry[];
  totalReclaimableBytes: number;
  driveInfo: DriveSpaceInfo | null;
  elevatedScan?: boolean;
}

export interface CleanupTargetFailure {
  targetId: string;
  error: string;
}

export interface DeepCleanReport {
  freedBytes: number;
  deletedFiles: number;
  skippedFiles: number;
  clearedTargets: string[];
  failedTargets: CleanupTargetFailure[];
}

export interface DeepCleanProgressEvent {
  targetId: string;
  targetTitle: string;
  currentIndex: number;
  totalTargets: number;
  phase: "cleaning" | "elevating" | "done";
  freedBytesSoFar: number;
  deletedFilesSoFar: number;
  completedTargetIds: string[];
}

export interface DevProjectArtifact {
  id: string;
  projectName: string;
  kind: string;
  path: string;
  sizeBytes: number;
  lastModifiedMs: number;
  ageDays: number;
}

export interface LargeFileItem {
  id: string;
  name: string;
  path: string;
  folderLabel: string;
  extension: string;
  sizeBytes: number;
  modifiedAtMs: number | null;
}

export interface SmartBoostEvent {
  ramPercentBefore: number;
  freedRamBytes: number;
  freedTempBytes: number;
}

export async function runPcBoost(): Promise<BoostResult> {
  if (!isTauriRuntime()) {
    return {
      ramBeforeBytes: 14_200_000_000,
      ramAfterBytes: 12_850_000_000,
      freedRamBytes: 1_350_000_000,
      trimmedProcesses: 7,
      freedTempBytes: 342_500_000,
      deletedTempFiles: 184,
      skippedLockedFiles: 6,
      note: "Trimmed 7 background apps (preview).",
    };
  }
  return invoke<BoostResult>("run_pc_boost");
}

export async function getSystemDriveInfo(): Promise<DriveSpaceInfo | null> {
  if (!isTauriRuntime()) {
    return {
      driveLabel: "C:",
      totalBytes: 237_297_000_000,
      freeBytes: 17_897_000_000,
      usedBytes: 219_400_000_000,
      usedPercent: 92.5,
    };
  }
  try {
    return await invoke<DriveSpaceInfo | null>("get_system_drive_info");
  } catch {
    return null;
  }
}

export async function scanDeepCleanup(): Promise<DeepCleanScanResult> {
  if (!isTauriRuntime()) {
    return {
      targets: [],
      totalReclaimableBytes: 0,
      driveInfo: null,
      elevatedScan: false,
    };
  }
  return invoke<DeepCleanScanResult>("scan_deep_cleanup");
}

export async function scanDeepCleanupElevated(): Promise<DeepCleanScanResult> {
  if (!isTauriRuntime()) {
    return {
      targets: [],
      totalReclaimableBytes: 0,
      driveInfo: null,
      elevatedScan: true,
    };
  }
  return invoke<DeepCleanScanResult>("scan_deep_cleanup_elevated");
}

export async function executeDeepCleanup(
  targetIds: string[],
): Promise<DeepCleanReport> {
  if (!isTauriRuntime()) {
    return {
      freedBytes: 0,
      deletedFiles: 0,
      skippedFiles: 0,
      clearedTargets: targetIds,
      failedTargets: [],
    };
  }
  return invoke<DeepCleanReport>("execute_deep_cleanup", { targetIds });
}

export async function closeAndCleanTarget(
  targetId: string,
): Promise<DeepCleanReport> {
  if (!isTauriRuntime()) {
    return {
      freedBytes: 0,
      deletedFiles: 0,
      skippedFiles: 0,
      clearedTargets: [targetId],
      failedTargets: [],
    };
  }
  return invoke<DeepCleanReport>("close_and_clean_target", { targetId });
}

export async function scanDevProjects(
  roots: string[],
  minAgeDays: number,
): Promise<DevProjectArtifact[]> {
  if (!isTauriRuntime()) {
    return [];
  }
  return invoke<DevProjectArtifact[]>("scan_dev_projects", {
    roots,
    minAgeDays,
  });
}

export async function scanLargeFiles(
  minSizeMb: number,
): Promise<LargeFileItem[]> {
  if (!isTauriRuntime()) {
    return [];
  }
  return invoke<LargeFileItem[]>("scan_large_files", { minSizeMb });
}

export async function trashCleanerPaths(
  paths: string[],
): Promise<DeepCleanReport> {
  if (!isTauriRuntime()) {
    return {
      freedBytes: 0,
      deletedFiles: paths.length,
      skippedFiles: 0,
      clearedTargets: paths,
      failedTargets: [],
    };
  }
  return invoke<DeepCleanReport>("trash_cleaner_paths", { paths });
}

export async function revealCleanerPath(path: string): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await invoke("reveal_cleaner_path", { path });
}

export interface RunningAppGroup {
  id: string;
  displayName: string;
  exeName: string;
  exePath: string | null;
  iconDataUrl: string | null;
  memoryBytes: number;
  processCount: number;
  pids: number[];
  hasVisibleWindow: boolean;
}

export interface EndProcessResult {
  displayName: string;
  exeName: string;
  closedCount: number;
  freedBytes: number;
  stillRunningCount: number;
  note: string;
}

const mockRunningAppsCache: RunningAppGroup[] = [
  {
    id: "c:\\program files\\google\\chrome\\application\\chrome.exe",
    displayName: "Google Chrome",
    exeName: "chrome.exe",
    exePath: "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    iconDataUrl: null,
    memoryBytes: 2_580_000_000,
    processCount: 28,
    pids: [4102, 4128, 4190],
    hasVisibleWindow: true,
  },
  {
    id: "c:\\users\\dev\\appdata\\local\\programs\\antigravity\\antigravity.exe",
    displayName: "Antigravity IDE",
    exeName: "Antigravity.exe",
    exePath: "C:\\Users\\dev\\AppData\\Local\\Programs\\Antigravity\\Antigravity.exe",
    iconDataUrl: null,
    memoryBytes: 739_200_000,
    processCount: 9,
    pids: [5120, 5144],
    hasVisibleWindow: true,
  },
  {
    id: "c:\\users\\dev\\appdata\\local\\discord\\discord.exe",
    displayName: "Discord",
    exeName: "Discord.exe",
    exePath: "C:\\Users\\dev\\AppData\\Local\\Discord\\Discord.exe",
    iconDataUrl: null,
    memoryBytes: 384_600_000,
    processCount: 6,
    pids: [6100, 6104],
    hasVisibleWindow: true,
  },
  {
    id: "c:\\program files\\google\\drive file stream\\googledrivefs.exe",
    displayName: "Google Drive",
    exeName: "GoogleDriveFS.exe",
    exePath: "C:\\Program Files\\Google\\Drive File Stream\\GoogleDriveFS.exe",
    iconDataUrl: null,
    memoryBytes: 95_400_000,
    processCount: 3,
    pids: [7012],
    hasVisibleWindow: false,
  },
];

export async function listRunningApps(): Promise<RunningAppGroup[]> {
  if (!isTauriRuntime()) {
    return mockRunningAppsCache.map((item) => ({ ...item }));
  }
  return invoke<RunningAppGroup[]>("list_running_apps");
}

export async function endRunningApp(
  exeName: string,
  exePath?: string | null,
  displayName?: string | null,
): Promise<EndProcessResult> {
  if (!isTauriRuntime()) {
    const idx = mockRunningAppsCache.findIndex(
      (item) => item.exeName.toLowerCase() === exeName.toLowerCase(),
    );
    if (idx >= 0) {
      const [removed] = mockRunningAppsCache.splice(idx, 1);
      return {
        displayName: displayName || removed.displayName,
        exeName: removed.exeName,
        closedCount: removed.processCount,
        freedBytes: removed.memoryBytes,
        stillRunningCount: 0,
        note: `Ended ${removed.displayName} (${removed.processCount} process(es)).`,
      };
    }
    return {
      displayName: displayName || exeName,
      exeName,
      closedCount: 0,
      freedBytes: 0,
      stillRunningCount: 0,
      note: "Process already exited.",
    };
  }
  return invoke<EndProcessResult>("end_running_app", {
    exeName,
    exePath: exePath ?? null,
    displayName: displayName ?? null,
  });
}

export async function pickWorkspaceFolder(): Promise<string | null> {
  if (!isTauriRuntime()) {
    return null;
  }
  return invoke<string | null>("pick_workspace_folder");
}

export async function onSmartBoostTriggered(
  handler: (event: SmartBoostEvent) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<SmartBoostEvent>("cleaner:smart-boost", (event) => {
    handler(event.payload);
  });
}

export async function onDeepCleanProgress(
  handler: (event: DeepCleanProgressEvent) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<DeepCleanProgressEvent>("cleaner:progress", (event) => {
    handler(event.payload);
  });
}

// ---------------------------------------------------------------------------
// Guided PC Health Check
// ---------------------------------------------------------------------------

export type HealthStatus = "normal" | "attention" | "warning";

export type HealthStageId =
  | "pcInfo"
  | "network"
  | "spaceCleanup"
  | "startupApps"
  | "brokenShortcuts"
  | "security";

export interface HealthProgressEvent {
  currentStage: HealthStageId;
  currentLabel: string;
  detail: string;
  completedStages: HealthStageId[];
  stageBadges: Partial<Record<HealthStageId, string>>;
  percent: number;
}

export interface PcHealthSummary {
  osName: string;
  uptimeSeconds: number;
  memoryPercent: number;
  memoryUsedBytes: number;
  memoryTotalBytes: number;
  driveLetter: string;
  driveUsedPercent: number;
  driveFreeBytes: number;
  driveTotalBytes: number;
  pendingReboot: boolean;
  recommendRamBoost: boolean;
  status: HealthStatus;
}

export interface NetworkHealthSummary {
  connected: boolean;
  latencyMs: number | null;
  dnsOk: boolean;
  proxyEnabled: boolean;
  proxyServer: string | null;
  summary: string;
  recommendDnsFlush: boolean;
  status: HealthStatus;
  adapterName?: string | null;
  connectionType?: string | null;
  ipv4Address?: string | null;
  ipv6Address?: string | null;
  subnetMask?: string | null;
  defaultGateway?: string | null;
  dnsServers?: string[];
  linkSpeedMbps?: number | null;
}

export type StartupImpact = "high" | "medium" | "low";

export interface StartupAppItem {
  id: string;
  name: string;
  command: string;
  scope: string;
  registryValueName: string;
  enabled: boolean;
  protected: boolean;
  impact: StartupImpact;
  toggleable: boolean;
}

export interface SecurityHealthSummary {
  defenderRealtimeEnabled: boolean | null;
  firewallEnabled: boolean | null;
  summary: string;
  status: HealthStatus;
}

export interface UnusedAppSuggestion {
  appId: string;
  displayName: string;
  publisher: string | null;
  displayVersion: string | null;
  estimatedSizeBytes: number;
  unusedDays: number;
  lastUsedSource: string;
  iconDataUrl?: string | null;
}

export type UsageTraceCategory = "system" | "browser";

export interface UsageTraceItem {
  id: string;
  category: UsageTraceCategory;
  title: string;
  description: string;
  itemCount: number;
  sizeBytes: number;
  warningNote?: string | null;
  isBrowserRunning?: boolean;
}

export interface UsageTraceCleanReport {
  cleanedItems: number;
  freedBytes: number;
  clearedIds: string[];
  errors: string[];
}

export interface HealthCheckReport {
  checkedAtMs: number;
  score: number;
  pc: PcHealthSummary;
  network: NetworkHealthSummary;
  spaceCleanup: DeepCleanScanResult;
  startupApps: StartupAppItem[];
  brokenShortcuts: BrokenShortcutScanResult;
  security: SecurityHealthSummary;
  unusedApps?: UnusedAppSuggestion[];
  usageTraces?: UsageTraceItem[];
  cancelled: boolean;
}

export interface HealthOptimizeRequest {
  runRamBoost: boolean;
  flushDns: boolean;
  cleanupTargetIds: string[];
  disableStartupIds: string[];
  brokenShortcuts: BrokenShortcutItem[];
  cleanUsageTraceIds?: string[];
}

export interface HealthOptimizeReport {
  freedRamBytes: number;
  trimmedProcesses: number;
  dnsFlushed: boolean;
  cleanupFreedBytes: number;
  cleanupDeletedFiles: number;
  disabledStartupCount: number;
  removedShortcutsCount: number;
  cleanedTracesCount?: number;
  errors: string[];
}

const PREVIEW_HEALTH_REPORT: HealthCheckReport = {
  checkedAtMs: Date.now(),
  score: 79,
  pc: {
    osName: "Windows 11 Pro (24H2)",
    uptimeSeconds: 18_420,
    memoryPercent: 82.4,
    memoryUsedBytes: 13_400_000_000,
    memoryTotalBytes: 16_384_000_000,
    driveLetter: "C:",
    driveUsedPercent: 78.5,
    driveFreeBytes: 54_000_000_000,
    driveTotalBytes: 256_000_000_000,
    pendingReboot: false,
    recommendRamBoost: true,
    status: "attention",
  },
  network: {
    connected: true,
    latencyMs: 16,
    dnsOk: true,
    proxyEnabled: false,
    proxyServer: null,
    summary: "Online · DNS healthy · 16 ms",
    recommendDnsFlush: false,
    status: "normal",
    adapterName: "Intel(R) Ethernet Controller I226-V",
    connectionType: "Ethernet",
    ipv4Address: "192.168.1.5",
    ipv6Address: "fe80::2e4d:54ff:fe6a:1c20",
    subnetMask: "255.255.255.0",
    defaultGateway: "192.168.1.1",
    dnsServers: ["1.1.1.1", "8.8.8.8"],
    linkSpeedMbps: 2500,
  },
  spaceCleanup: {
    targets: [
      {
        id: "user_temp",
        category: "safeTemp",
        title: "User Temp Files",
        description: "Temporary installer and app scratch files.",
        path: "%TEMP%",
        sizeBytes: 620 * 1024 * 1024,
        fileCount: 412,
        requiresElevation: false,
        recommendedChecked: true,
      },
      {
        id: "browser_caches",
        category: "appCache",
        title: "Browser Caches",
        description: "Chrome/Edge HTTP & GPU caches (cookies untouched).",
        path: "%LocalAppData%\\Google\\Chrome\\User Data\\Default\\Cache",
        sizeBytes: 480 * 1024 * 1024,
        fileCount: 1890,
        requiresElevation: false,
        recommendedChecked: true,
      },
    ],
    totalReclaimableBytes: 1_100 * 1024 * 1024,
    driveInfo: {
      driveLabel: "C:",
      totalBytes: 256_000_000_000,
      freeBytes: 54_000_000_000,
      usedBytes: 202_000_000_000,
      usedPercent: 78.5,
    },
  },
  startupApps: [
    {
      id: "hkcu:Discord",
      name: "Discord",
      command: "C:\\Users\\dev\\AppData\\Local\\Discord\\Update.exe --processStart Discord.exe",
      scope: "HKCU",
      registryValueName: "Discord",
      enabled: true,
      protected: false,
      impact: "high",
      toggleable: true,
    },
    {
      id: "hkcu:Steam",
      name: "Steam Client Bootstrapper",
      command: "C:\\Program Files (x86)\\Steam\\steam.exe -silent",
      scope: "HKCU",
      registryValueName: "Steam",
      enabled: true,
      protected: false,
      impact: "high",
      toggleable: true,
    },
    {
      id: "hklm:SecurityHealth",
      name: "Windows Security Notification",
      command: "%windir%\\system32\\SecurityHealthSystray.exe",
      scope: "HKLM",
      registryValueName: "SecurityHealth",
      enabled: true,
      protected: true,
      impact: "low",
      toggleable: false,
    },
  ],
  brokenShortcuts: {
    items: [
      {
        id: "shortcut-1",
        name: "Old App.lnk",
        shortcutPath: "C:\\Users\\dev\\Desktop\\Old App.lnk",
        targetPath: "C:\\Program Files\\OldApp\\old.exe",
        locationLabel: "Desktop",
        sizeBytes: 2048,
        modifiedAtMs: 1_700_000_000_000,
        requiresElevation: false,
      },
    ],
    scannedCount: 24,
    skippedCount: 0,
  },
  security: {
    defenderRealtimeEnabled: true,
    firewallEnabled: true,
    summary: "Windows Defender & Firewall active",
    status: "normal",
  },
  unusedApps: [
    {
      appId: "HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\Discord",
      displayName: "Discord",
      publisher: "Discord Inc.",
      displayVersion: "1.0.9175",
      estimatedSizeBytes: 418_200 * 1024,
      unusedDays: 47,
      lastUsedSource: "UserAssist",
      iconDataUrl: null,
    },
    {
      appId: "HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\WinSCP",
      displayName: "WinSCP 6.7.1",
      publisher: "Martin Prikryl",
      displayVersion: "6.7.1",
      estimatedSizeBytes: 95_000 * 1024,
      unusedDays: 63,
      lastUsedSource: "Prefetch",
      iconDataUrl: null,
    },
  ],
  usageTraces: [
    {
      id: "trace-recent-access",
      category: "system",
      title: "Windows Recent Access",
      description: "Quick Access recent file shortcuts and Jump Lists.",
      itemCount: 9,
      sizeBytes: 42_000,
      warningNote: "Clears recent files list in File Explorer Quick Access.",
      isBrowserRunning: false,
    },
    {
      id: "trace-clipboard",
      category: "system",
      title: "Windows Clipboard",
      description: "Current text or image sitting in the system clipboard.",
      itemCount: 1,
      sizeBytes: 0,
      warningNote: null,
      isBrowserRunning: false,
    },
    {
      id: "trace-event-etl",
      category: "system",
      title: "Windows User Trace Logs (.etl)",
      description: "Old diagnostic `.etl` trace files older than 15 minutes.",
      itemCount: 27,
      sizeBytes: 1_850_000,
      warningNote: null,
      isBrowserRunning: false,
    },
    {
      id: "trace-chrome-history",
      category: "browser",
      title: "Browser History (Chrome / Edge / Brave)",
      description:
        "Visited URLs and Top Sites history (keeps bookmarks, passwords & cookies).",
      itemCount: 4,
      sizeBytes: 12_400_000,
      warningNote:
        "Clears browsing history; close open browsers for complete cleanup.",
      isBrowserRunning: true,
    },
    {
      id: "trace-chrome-session",
      category: "browser",
      title: "Browser Tab Sessions",
      description: "Saved tab-restore session snapshots across Chromium profiles.",
      itemCount: 33,
      sizeBytes: 4_100_000,
      warningNote: "Clears saved tab restore history; close browser first.",
      isBrowserRunning: true,
    },
  ],
  cancelled: false,
};

export async function getLastHealthReport(): Promise<HealthCheckReport | null> {
  if (!isTauriRuntime()) {
    return null;
  }
  return invoke<HealthCheckReport | null>("get_last_health_report");
}

export async function runHealthCheck(
  allowElevated = true,
): Promise<HealthCheckReport> {
  if (!isTauriRuntime()) {
    return {
      ...PREVIEW_HEALTH_REPORT,
      spaceCleanup: {
        ...PREVIEW_HEALTH_REPORT.spaceCleanup,
        elevatedScan: allowElevated,
      },
      checkedAtMs: Date.now(),
    };
  }
  return invoke<HealthCheckReport>("run_health_check", { allowElevated });
}

export async function cancelHealthCheck(): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await invoke("cancel_health_check");
}

export async function executeHealthOptimize(
  request: HealthOptimizeRequest,
): Promise<HealthOptimizeReport> {
  if (!isTauriRuntime()) {
    return {
      freedRamBytes: request.runRamBoost ? 1_200 * 1024 * 1024 : 0,
      trimmedProcesses: request.runRamBoost ? 18 : 0,
      dnsFlushed: request.flushDns,
      cleanupFreedBytes:
        request.cleanupTargetIds.length > 0 ? 1_100 * 1024 * 1024 : 0,
      cleanupDeletedFiles: request.cleanupTargetIds.length * 400,
      disabledStartupCount: request.disableStartupIds.length,
      removedShortcutsCount: request.brokenShortcuts.length,
      errors: [],
    };
  }
  return invoke<HealthOptimizeReport>("execute_health_optimize", { request });
}

export async function toggleStartupApp(
  id: string,
  enabled: boolean,
): Promise<StartupAppItem> {
  if (!isTauriRuntime()) {
    const base =
      PREVIEW_HEALTH_REPORT.startupApps.find((s) => s.id === id) ??
      PREVIEW_HEALTH_REPORT.startupApps[0];
    return { ...base, enabled };
  }
  return invoke<StartupAppItem>("toggle_startup_app", { id, enabled });
}

export async function openWindowsSecurity(): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await invoke("open_windows_security");
}

export async function cleanUsageTraces(
  traceIds: string[],
): Promise<UsageTraceCleanReport> {
  if (!isTauriRuntime()) {
    return {
      cleanedItems: traceIds.length * 5,
      freedBytes: traceIds.length * 128_000,
      clearedIds: traceIds,
      errors: [],
    };
  }
  return invoke<UsageTraceCleanReport>("clean_usage_traces", { traceIds });
}

export async function closeBrowsersAndCleanTraces(
  traceIds: string[],
): Promise<UsageTraceCleanReport> {
  if (!isTauriRuntime()) {
    return {
      cleanedItems: traceIds.length * 6,
      freedBytes: traceIds.length * 256_000,
      clearedIds: traceIds,
      errors: [],
    };
  }
  return invoke<UsageTraceCleanReport>("close_browsers_and_clean_traces", {
    traceIds,
  });
}

export async function onHealthProgress(
  handler: (event: HealthProgressEvent) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<HealthProgressEvent>("health:progress", (event) => {
    handler(event.payload);
  });
}

// ---------------------------------------------------------------------------
// WizTree-grade NTFS $MFT Disk Space Analyzer & Recycle Bin Confirmation
// ---------------------------------------------------------------------------

export type FileCategory =
  | "folder"
  | "video"
  | "archive"
  | "disk_image"
  | "audio"
  | "image"
  | "document"
  | "code"
  | "app_binary"
  | "system"
  | "other";

export interface DriveVolumeInfo {
  rootPath: string;
  driveLetter: string;
  label: string;
  filesystem: string;
  driveType: string;
  totalBytes: number;
  freeBytes: number;
  usedBytes: number;
  usedPercent: number;
  supportsMft: boolean;
}

export interface ExtensionStat {
  extension: string;
  category: FileCategory;
  allocatedBytes: number;
  logicalBytes: number;
  fileCount: number;
  percent: number;
}

export interface CategoryStat {
  category: FileCategory;
  allocatedBytes: number;
  fileCount: number;
  percent: number;
}

export interface DiskScanSummary {
  scanId: string;
  rootPath: string;
  engine: string;
  fallbackReason: string | null;
  elapsedMs: number;
  totalAllocatedBytes: number;
  totalLogicalBytes: number;
  totalFiles: number;
  totalFolders: number;
  driveTotalBytes: number | null;
  driveUsedBytes: number | null;
  rootNodeId: number;
  topExtensions: ExtensionStat[];
  categoryBreakdown: CategoryStat[];
}

export interface DiskNodeItem {
  id: number;
  parentId: number | null;
  name: string;
  fullPath: string;
  isDir: boolean;
  allocatedBytes: number;
  logicalBytes: number;
  fileCount: number;
  folderCount: number;
  percentOfParent: number;
  extension: string;
  category: FileCategory;
  modifiedEpochSecs: number;
  protected: boolean;
  isHardlinkDup: boolean;
}

export interface DiskBreadcrumb {
  nodeId: number;
  name: string;
  fullPath: string;
}

export interface DiskChildrenPage {
  parent: DiskNodeItem;
  breadcrumbs: DiskBreadcrumb[];
  totalChildren: number;
  items: DiskNodeItem[];
}

export interface TreemapRect {
  nodeId: number;
  name: string;
  fullPath: string;
  isDir: boolean;
  allocatedBytes: number;
  percentOfView: number;
  category: FileCategory;
  extension: string;
  protected: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface DiskScanProgressEvent {
  phase: string;
  engine: string;
  scannedEntries: number;
  percent: number;
  detail: string;
}

export interface DevScanProgressEvent {
  root: string;
  phase: string;
  scannedDirs: number;
  foundArtifacts: number;
  measuredBytes: number;
  currentPath: string;
}

export interface RecycleBinInfo {
  sizeBytes: number;
  itemCount: number;
}

export interface EmptyRecycleBinResult {
  freedBytes: number;
  removedItems: number;
}

export interface DiskTrashResult {
  trashedPaths: string[];
  failedPaths: string[];
  freedBytes: number;
  updatedSummary: DiskScanSummary | null;
}

export interface DuplicateFileItem {
  nodeId: number;
  name: string;
  fullPath: string;
  modifiedEpochSecs: number;
  recommendedKeep: boolean;
}

export interface DuplicateGroup {
  hash: string;
  sizeBytes: number;
  wastedBytes: number;
  extension: string;
  category: FileCategory;
  files: DuplicateFileItem[];
}

export interface DuplicateScanResult {
  elapsedMs: number;
  minBytes: number;
  totalGroups: number;
  totalDuplicateFiles: number;
  totalWastedBytes: number;
  groups: DuplicateGroup[];
}

export interface DuplicateProgressEvent {
  phase: string;
  hashedFiles: number;
  totalCandidates: number;
  percent: number;
  detail: string;
}

const PREVIEW_VOLUMES: DriveVolumeInfo[] = [
  {
    rootPath: "C:\\",
    driveLetter: "C:",
    label: "Windows SSD",
    filesystem: "NTFS",
    driveType: "fixed",
    totalBytes: 512_000_000_000,
    usedBytes: 286_400_000_000,
    freeBytes: 225_600_000_000,
    usedPercent: 55.9,
    supportsMft: true,
  },
  {
    rootPath: "D:\\",
    driveLetter: "D:",
    label: "Data & Games",
    filesystem: "NTFS",
    driveType: "fixed",
    totalBytes: 1_000_000_000_000,
    usedBytes: 612_000_000_000,
    freeBytes: 388_000_000_000,
    usedPercent: 61.2,
    supportsMft: true,
  },
];

let previewRecycleBin: RecycleBinInfo = {
  sizeBytes: 1_840_000_000,
  itemCount: 14,
};

const previewDiskNodes: DiskNodeItem[] = [
  {
    id: 0,
    parentId: null,
    name: "C:\\",
    fullPath: "C:\\",
    isDir: true,
    allocatedBytes: 109_220_000_000,
    logicalBytes: 109_220_000_000,
    fileCount: 14,
    folderCount: 8,
    percentOfParent: 100,
    extension: "",
    category: "folder",
    modifiedEpochSecs: 1_776_000_000,
    protected: true,
    isHardlinkDup: false,
  },
  {
    id: 1,
    parentId: 0,
    name: "Users",
    fullPath: "C:\\Users",
    isDir: true,
    allocatedBytes: 47_270_000_000,
    logicalBytes: 47_270_000_000,
    fileCount: 8,
    folderCount: 5,
    percentOfParent: 43.3,
    extension: "",
    category: "folder",
    modifiedEpochSecs: 1_776_000_000,
    protected: true,
    isHardlinkDup: false,
  },
  {
    id: 2,
    parentId: 0,
    name: "Program Files",
    fullPath: "C:\\Program Files",
    isDir: true,
    allocatedBytes: 22_500_000_000,
    logicalBytes: 22_500_000_000,
    fileCount: 1,
    folderCount: 1,
    percentOfParent: 20.6,
    extension: "",
    category: "folder",
    modifiedEpochSecs: 1_775_568_000,
    protected: true,
    isHardlinkDup: false,
  },
  {
    id: 3,
    parentId: 0,
    name: "Windows",
    fullPath: "C:\\Windows",
    isDir: true,
    allocatedBytes: 21_000_000_000,
    logicalBytes: 21_000_000_000,
    fileCount: 2,
    folderCount: 2,
    percentOfParent: 19.2,
    extension: "",
    category: "folder",
    modifiedEpochSecs: 1_775_136_000,
    protected: true,
    isHardlinkDup: false,
  },
  {
    id: 4,
    parentId: 0,
    name: "pagefile.sys",
    fullPath: "C:\\pagefile.sys",
    isDir: false,
    allocatedBytes: 16_000_000_000,
    logicalBytes: 16_000_000_000,
    fileCount: 1,
    folderCount: 0,
    percentOfParent: 14.6,
    extension: "sys",
    category: "system",
    modifiedEpochSecs: 1_776_000_000,
    protected: true,
    isHardlinkDup: false,
  },
  {
    id: 10,
    parentId: 1,
    name: "ubuntu-26.04.1-desktop-amd64.iso",
    fullPath: "C:\\Users\\Dev\\Downloads\\ubuntu-26.04.1-desktop-amd64.iso",
    isDir: false,
    allocatedBytes: 6_040_000_000,
    logicalBytes: 6_040_000_000,
    fileCount: 1,
    folderCount: 0,
    percentOfParent: 12.8,
    extension: "iso",
    category: "disk_image",
    modifiedEpochSecs: 1_775_996_400,
    protected: false,
    isHardlinkDup: false,
  },
  {
    id: 11,
    parentId: 1,
    name: "kestrel-launch-trailer.mkv",
    fullPath: "C:\\Users\\Dev\\Videos\\kestrel-launch-trailer.mkv",
    isDir: false,
    allocatedBytes: 8_750_000_000,
    logicalBytes: 8_750_000_000,
    fileCount: 1,
    folderCount: 0,
    percentOfParent: 18.5,
    extension: "mkv",
    category: "video",
    modifiedEpochSecs: 1_775_956_800,
    protected: false,
    isHardlinkDup: false,
  },
  {
    id: 12,
    parentId: 1,
    name: "ext4.vhdx",
    fullPath: "C:\\Users\\Dev\\AppData\\Local\\Docker\\ext4.vhdx",
    isDir: false,
    allocatedBytes: 18_400_000_000,
    logicalBytes: 18_400_000_000,
    fileCount: 1,
    folderCount: 0,
    percentOfParent: 38.9,
    extension: "vhdx",
    category: "disk_image",
    modifiedEpochSecs: 1_775_998_800,
    protected: false,
    isHardlinkDup: false,
  },
];

let previewDeletedPaths = new Set<string>();

function buildPreviewSummary(rootPath: string): DiskScanSummary {
  const activeFiles = previewDiskNodes.filter(
    (n) => !n.isDir && !previewDeletedPaths.has(n.fullPath),
  );
  const totalAllocated = activeFiles.reduce((s, n) => s + n.allocatedBytes, 0);
  return {
    scanId: "preview-scan-1",
    rootPath,
    engine: "ntfs_mft",
    fallbackReason: null,
    elapsedMs: 1420,
    totalAllocatedBytes: totalAllocated,
    totalLogicalBytes: totalAllocated,
    totalFiles: activeFiles.length,
    totalFolders: 4,
    driveTotalBytes: 512_000_000_000,
    driveUsedBytes: 286_400_000_000,
    rootNodeId: 0,
    topExtensions: [
      {
        extension: ".vhdx",
        category: "disk_image",
        allocatedBytes: 18_400_000_000,
        logicalBytes: 18_400_000_000,
        fileCount: 1,
        percent: 37.4,
      },
      {
        extension: ".sys",
        category: "system",
        allocatedBytes: 16_000_000_000,
        logicalBytes: 16_000_000_000,
        fileCount: 1,
        percent: 32.5,
      },
      {
        extension: ".mkv",
        category: "video",
        allocatedBytes: 8_750_000_000,
        logicalBytes: 8_750_000_000,
        fileCount: 1,
        percent: 17.8,
      },
      {
        extension: ".iso",
        category: "disk_image",
        allocatedBytes: 6_040_000_000,
        logicalBytes: 6_040_000_000,
        fileCount: 1,
        percent: 12.3,
      },
    ],
    categoryBreakdown: [
      {
        category: "disk_image",
        allocatedBytes: 24_440_000_000,
        fileCount: 2,
        percent: 49.7,
      },
      {
        category: "system",
        allocatedBytes: 16_000_000_000,
        fileCount: 1,
        percent: 32.5,
      },
      {
        category: "video",
        allocatedBytes: 8_750_000_000,
        fileCount: 1,
        percent: 17.8,
      },
    ],
  };
}

export async function listDiskVolumes(): Promise<DriveVolumeInfo[]> {
  if (!isTauriRuntime()) {
    return PREVIEW_VOLUMES;
  }
  return invoke<DriveVolumeInfo[]>("list_disk_volumes");
}

export async function scanDiskSpace(
  targetPath: string,
  preferMft = true,
): Promise<DiskScanSummary> {
  if (!isTauriRuntime()) {
    previewDeletedPaths = new Set();
    return buildPreviewSummary(targetPath || "C:\\");
  }
  return invoke<DiskScanSummary>("scan_disk_space", { targetPath, preferMft });
}

export async function cancelDiskScan(): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await invoke("cancel_disk_scan");
}

export async function getDiskChildren(
  nodeId: number,
  sortBy = "size",
  desc = true,
  offset = 0,
  limit = 150,
): Promise<DiskChildrenPage> {
  if (!isTauriRuntime()) {
    const parent =
      previewDiskNodes.find((n) => n.id === nodeId) ?? previewDiskNodes[0];
    const items = previewDiskNodes.filter(
      (n) => n.parentId === parent.id && !previewDeletedPaths.has(n.fullPath),
    );
    const breadcrumbs: DiskBreadcrumb[] =
      parent.id === 0
        ? [{ nodeId: 0, name: "C:\\", fullPath: "C:\\" }]
        : [
            { nodeId: 0, name: "C:\\", fullPath: "C:\\" },
            { nodeId: parent.id, name: parent.name, fullPath: parent.fullPath },
          ];
    return {
      parent,
      breadcrumbs,
      totalChildren: items.length,
      items,
    };
  }
  return invoke<DiskChildrenPage>("get_disk_children", {
    nodeId,
    sortBy,
    desc,
    offset,
    limit,
  });
}

export async function getDiskTreemap(
  nodeId: number,
  maxRects = 240,
): Promise<TreemapRect[]> {
  if (!isTauriRuntime()) {
    const items = previewDiskNodes.filter(
      (n) => n.parentId === nodeId && !previewDeletedPaths.has(n.fullPath),
    );
    const total = Math.max(
      1,
      items.reduce((s, n) => s + n.allocatedBytes, 0),
    );
    let cursorX = 0;
    return items.map((n) => {
      const w = n.allocatedBytes / total;
      const rect: TreemapRect = {
        nodeId: n.id,
        name: n.name,
        fullPath: n.fullPath,
        isDir: n.isDir,
        allocatedBytes: n.allocatedBytes,
        percentOfView: Math.round(w * 1000) / 10,
        category: n.category,
        extension: n.extension,
        protected: n.protected,
        x: cursorX,
        y: 0,
        w,
        h: 1,
      };
      cursorX += w;
      return rect;
    });
  }
  return invoke<TreemapRect[]>("get_disk_treemap", { nodeId, maxRects });
}

export async function searchDiskFiles(options: {
  query?: string;
  minBytes?: number;
  category?: string | null;
  extension?: string | null;
  olderThanDays?: number;
  limit?: number;
}): Promise<DiskNodeItem[]> {
  if (!isTauriRuntime()) {
    const q = (options.query ?? "").trim().toLowerCase();
    const minBytes = options.minBytes ?? 0;
    const extReq = options.extension?.replace(/^\./, "").toLowerCase() ?? "";
    const cutoffSecs =
      options.olderThanDays && options.olderThanDays > 0
        ? Math.floor(Date.now() / 1000) - options.olderThanDays * 86_400
        : null;
    return previewDiskNodes.filter((n) => {
      if (n.isDir || previewDeletedPaths.has(n.fullPath)) return false;
      if (n.allocatedBytes < minBytes) return false;
      if (cutoffSecs !== null && n.modifiedEpochSecs > cutoffSecs) return false;
      if (options.category && n.category !== options.category) return false;
      if (extReq && n.extension !== extReq) return false;
      if (q) {
        const clean = q.replace(/\*/g, "");
        if (
          !n.name.toLowerCase().includes(clean) &&
          !n.fullPath.toLowerCase().includes(clean)
        ) {
          return false;
        }
      }
      return true;
    });
  }
  return invoke<DiskNodeItem[]>("search_disk_files", {
    query: options.query ?? "",
    minBytes: options.minBytes ?? 0,
    category: options.category ?? null,
    extension: options.extension ?? null,
    olderThanDays:
      options.olderThanDays && options.olderThanDays > 0
        ? options.olderThanDays
        : null,
    limit: options.limit ?? 200,
  });
}

export async function findDiskDuplicates(
  minBytes = 1_048_576,
  maxGroups = 150,
): Promise<DuplicateScanResult> {
  if (!isTauriRuntime()) {
    const groups: DuplicateGroup[] = [];
    if (6_040_000_000 >= minBytes) {
      const p1 = "C:\\Users\\Dev\\Downloads\\ubuntu-26.04.1-desktop-amd64.iso";
      const p2 = "C:\\Users\\Dev\\Videos\\ubuntu-26.04.1-desktop-amd64 (copy).iso";
      if (!previewDeletedPaths.has(p2)) {
        groups.push({
          hash: "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
          sizeBytes: 6_040_000_000,
          wastedBytes: 6_040_000_000,
          extension: "iso",
          category: "disk_image",
          files: [
            {
              nodeId: 10,
              name: "ubuntu-26.04.1-desktop-amd64.iso",
              fullPath: p1,
              modifiedEpochSecs: 1_775_996_400,
              recommendedKeep: true,
            },
            {
              nodeId: 99,
              name: "ubuntu-26.04.1-desktop-amd64 (copy).iso",
              fullPath: p2,
              modifiedEpochSecs: 1_775_900_000,
              recommendedKeep: false,
            },
          ],
        });
      }
    }
    const totalWastedBytes = groups.reduce((s, g) => s + g.wastedBytes, 0);
    const totalDuplicateFiles = groups.reduce(
      (s, g) => s + Math.max(0, g.files.length - 1),
      0,
    );
    return {
      elapsedMs: 320,
      minBytes,
      totalGroups: groups.length,
      totalDuplicateFiles,
      totalWastedBytes,
      groups,
    };
  }
  return invoke<DuplicateScanResult>("find_disk_duplicates", {
    minBytes,
    maxGroups,
  });
}

export async function onDiskDupProgress(
  handler: (event: DuplicateProgressEvent) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<DuplicateProgressEvent>("disk:dup-progress", (event) => {
    handler(event.payload);
  });
}

export async function exportDiskCsv(
  folderId: number | null,
): Promise<string | null> {
  if (!isTauriRuntime()) {
    return "kestrel-disk-report.csv";
  }
  return invoke<string | null>("export_disk_csv", { folderId });
}

export async function trashDiskPaths(paths: string[]): Promise<DiskTrashResult> {
  if (!isTauriRuntime()) {
    const trashedPaths: string[] = [];
    const failedPaths: string[] = [];
    let freedBytes = 0;
    for (const p of paths) {
      const node = previewDiskNodes.find((n) => n.fullPath === p);
      if (node?.protected) {
        failedPaths.push(`${p} (protected)`);
      } else {
        previewDeletedPaths.add(p);
        trashedPaths.push(p);
        freedBytes += node?.allocatedBytes ?? 0;
      }
    }
    if (trashedPaths.length > 0) {
      previewRecycleBin = {
        sizeBytes: previewRecycleBin.sizeBytes + freedBytes,
        itemCount: previewRecycleBin.itemCount + trashedPaths.length,
      };
    }
    return {
      trashedPaths,
      failedPaths,
      freedBytes,
      updatedSummary: buildPreviewSummary("C:\\"),
    };
  }
  return invoke<DiskTrashResult>("trash_disk_paths", { paths });
}

export async function clearDiskScanCache(): Promise<void> {
  if (!isTauriRuntime()) {
    return;
  }
  await invoke("clear_disk_scan_cache");
}

export async function onDiskProgress(
  handler: (event: DiskScanProgressEvent) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<DiskScanProgressEvent>("disk:progress", (event) => {
    handler(event.payload);
  });
}

export async function onDevScanProgress(
  handler: (event: DevScanProgressEvent) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<DevScanProgressEvent>("cleaner:dev-projects-progress", (event) => {
    handler(event.payload);
  });
}

export async function getRecycleBinInfo(): Promise<RecycleBinInfo> {
  if (!isTauriRuntime()) {
    return { ...previewRecycleBin };
  }
  return invoke<RecycleBinInfo>("get_recycle_bin_info");
}

export async function emptyRecycleBinNow(): Promise<EmptyRecycleBinResult> {
  if (!isTauriRuntime()) {
    const res: EmptyRecycleBinResult = {
      freedBytes: previewRecycleBin.sizeBytes,
      removedItems: previewRecycleBin.itemCount,
    };
    previewRecycleBin = { sizeBytes: 0, itemCount: 0 };
    return res;
  }
  return invoke<EmptyRecycleBinResult>("empty_recycle_bin_now");
}

// ---------------------------------------------------------------------------
// Installation Monitor (Traced Programs — Revo Pro style)
// ---------------------------------------------------------------------------

export type TraceMode = "installer" | "manual";

export interface TraceStartRequest {
  mode: TraceMode;
  installerPath?: string | null;
  customName?: string | null;
  extraDrives?: string[];
}

export interface TraceStatusSnapshot {
  active: boolean;
  sessionId: string | null;
  appName: string;
  installerPath: string | null;
  mode: TraceMode;
  startedAtMs: number;
  elapsedSecs: number;
  filesDetected: number;
  dirsDetected: number;
  watchedRoots: string[];
  installerExited: boolean;
}

export interface TracedFileEntry {
  path: string;
  isDir: boolean;
  sizeBytes: number;
  childCount: number;
}

export interface TracedRegistryEntry {
  path: string;
  valueName: string | null;
  isKey: boolean;
}

export interface TracedProgram {
  id: string;
  displayName: string;
  publisher: string | null;
  displayVersion: string | null;
  installerPath: string | null;
  iconDataUrl: string | null;
  matchedAppId: string | null;
  installLocation: string | null;
  uninstallString: string | null;
  tracedAtMs: number;
  durationSecs: number;
  files: TracedFileEntry[];
  registryEntries: TracedRegistryEntry[];
  totalSizeBytes: number;
}

export const EMPTY_TRACE_STATUS: TraceStatusSnapshot = {
  active: false,
  sessionId: null,
  appName: "",
  installerPath: null,
  mode: "installer",
  startedAtMs: 0,
  elapsedSecs: 0,
  filesDetected: 0,
  dirsDetected: 0,
  watchedRoots: [],
  installerExited: false,
};

let previewActiveTrace: TraceStatusSnapshot = { ...EMPTY_TRACE_STATUS };
let previewTracedPrograms: TracedProgram[] = [
  {
    id: "trace-preview-obs",
    displayName: "OBS Studio 30.2.3",
    publisher: "OBS Project",
    displayVersion: "30.2.3",
    installerPath: "C:\\Users\\demo\\Downloads\\OBS-Studio-30.2.3-Windows-Installer.exe",
    iconDataUrl: null,
    matchedAppId: null,
    installLocation: "C:\\Program Files\\obs-studio",
    uninstallString: "C:\\Program Files\\obs-studio\\uninstall.exe",
    tracedAtMs: Date.now() - 86_400_000,
    durationSecs: 48,
    files: [
      {
        path: "C:\\Program Files\\obs-studio",
        isDir: true,
        sizeBytes: 312_400_000,
        childCount: 418,
      },
      {
        path: "C:\\Users\\demo\\AppData\\Roaming\\obs-studio",
        isDir: true,
        sizeBytes: 18_900_000,
        childCount: 27,
      },
      {
        path: "C:\\Users\\demo\\Desktop\\OBS Studio.lnk",
        isDir: false,
        sizeBytes: 2_140,
        childCount: 0,
      },
    ],
    registryEntries: [
      {
        path: "HKLM\\SOFTWARE\\OBS Studio",
        valueName: null,
        isKey: true,
      },
      {
        path: "HKCU\\Software\\OBS Studio",
        valueName: null,
        isKey: true,
      },
    ],
    totalSizeBytes: 331_302_140,
  },
];

export async function pickInstallerFile(): Promise<string | null> {
  if (!isTauriRuntime()) {
    return "C:\\Users\\demo\\Downloads\\SampleApp-2.1.0-Setup.exe";
  }
  return invoke<string | null>("pick_installer_file");
}

export async function getActiveTraceStatus(): Promise<TraceStatusSnapshot> {
  if (!isTauriRuntime()) {
    if (!previewActiveTrace.active) {
      return { ...EMPTY_TRACE_STATUS };
    }
    const elapsedSecs = Math.max(
      0,
      Math.floor((Date.now() - previewActiveTrace.startedAtMs) / 1000),
    );
    return {
      ...previewActiveTrace,
      elapsedSecs,
      filesDetected: previewActiveTrace.filesDetected + elapsedSecs * 3,
    };
  }
  return invoke<TraceStatusSnapshot>("get_active_trace_status");
}

export async function startInstallTrace(
  request: TraceStartRequest,
): Promise<TraceStatusSnapshot> {
  if (!isTauriRuntime()) {
    const appName =
      request.customName?.trim() ||
      request.installerPath?.split(/[\\/]/).pop()?.replace(/\.(exe|msi)$/i, "") ||
      "Traced Application";
    previewActiveTrace = {
      active: true,
      sessionId: `trace-preview-${Date.now()}`,
      appName,
      installerPath: request.installerPath ?? null,
      mode: request.mode,
      startedAtMs: Date.now(),
      elapsedSecs: 0,
      filesDetected: 14,
      dirsDetected: 3,
      watchedRoots: [
        "C:\\Program Files",
        "C:\\Program Files (x86)",
        "C:\\ProgramData",
        "C:\\Users\\demo\\AppData\\Local",
        "C:\\Users\\demo\\AppData\\Roaming",
        ...(request.extraDrives ?? []),
      ],
      installerExited: false,
    };
    return { ...previewActiveTrace };
  }
  return invoke<TraceStatusSnapshot>("start_install_trace", { request });
}

export async function finishInstallTrace(): Promise<TracedProgram> {
  if (!isTauriRuntime()) {
    const active = previewActiveTrace;
    const created: TracedProgram = {
      id: active.sessionId ?? `trace-preview-${Date.now()}`,
      displayName: active.appName || "Traced Application",
      publisher: null,
      displayVersion: null,
      installerPath: active.installerPath,
      iconDataUrl: null,
      matchedAppId: null,
      installLocation: `C:\\Program Files\\${active.appName || "TracedApp"}`,
      uninstallString: null,
      tracedAtMs: Date.now(),
      durationSecs: Math.max(1, Math.floor((Date.now() - active.startedAtMs) / 1000)),
      files: [
        {
          path: `C:\\Program Files\\${active.appName || "TracedApp"}`,
          isDir: true,
          sizeBytes: 42_600_000,
          childCount: 96,
        },
        {
          path: `C:\\Users\\demo\\Desktop\\${active.appName || "TracedApp"}.lnk`,
          isDir: false,
          sizeBytes: 1_920,
          childCount: 0,
        },
      ],
      registryEntries: [
        {
          path: `HKCU\\Software\\${active.appName || "TracedApp"}`,
          valueName: null,
          isKey: true,
        },
      ],
      totalSizeBytes: 42_601_920,
    };
    previewActiveTrace = { ...EMPTY_TRACE_STATUS };
    previewTracedPrograms = [created, ...previewTracedPrograms];
    return created;
  }
  return invoke<TracedProgram>("finish_install_trace");
}

export async function cancelInstallTrace(): Promise<void> {
  if (!isTauriRuntime()) {
    previewActiveTrace = { ...EMPTY_TRACE_STATUS };
    return;
  }
  await invoke("cancel_install_trace");
}

export async function listTracedPrograms(): Promise<TracedProgram[]> {
  if (!isTauriRuntime()) {
    return [...previewTracedPrograms];
  }
  return invoke<TracedProgram[]>("list_traced_programs");
}

export async function updateTracedProgramItems(
  traceId: string,
  files: TracedFileEntry[],
  registryEntries: TracedRegistryEntry[],
): Promise<TracedProgram> {
  if (!isTauriRuntime()) {
    const totalSizeBytes = files.reduce((acc, f) => acc + f.sizeBytes, 0);
    let updated: TracedProgram | null = null;
    previewTracedPrograms = previewTracedPrograms.map((prog) => {
      if (prog.id !== traceId) return prog;
      updated = { ...prog, files, registryEntries, totalSizeBytes };
      return updated;
    });
    if (!updated) {
      throw new Error("Traced program not found");
    }
    return updated;
  }
  return invoke<TracedProgram>("update_traced_program_items", {
    traceId,
    files,
    registryEntries,
  });
}

export async function deleteTracedProgram(traceId: string): Promise<void> {
  if (!isTauriRuntime()) {
    previewTracedPrograms = previewTracedPrograms.filter((p) => p.id !== traceId);
    return;
  }
  await invoke("delete_traced_program", { traceId });
}

export async function exportTracedProgramJson(
  traceId: string,
  suggestedName?: string | null,
): Promise<string | null> {
  if (!isTauriRuntime()) {
    return `${suggestedName ?? "kestrel"}-trace.json`;
  }
  return invoke<string | null>("export_traced_program_json", {
    traceId,
    suggestedName: suggestedName ?? null,
  });
}

export async function importTracedProgramJson(): Promise<TracedProgram | null> {
  if (!isTauriRuntime()) {
    const imported: TracedProgram = {
      id: `trace-imported-${Date.now()}`,
      displayName: "Imported App Trace",
      publisher: "Community",
      displayVersion: "1.0.0",
      installerPath: null,
      iconDataUrl: null,
      matchedAppId: null,
      installLocation: "C:\\Program Files\\ImportedApp",
      uninstallString: null,
      tracedAtMs: Date.now(),
      durationSecs: 25,
      files: [
        {
          path: "C:\\Program Files\\ImportedApp",
          isDir: true,
          sizeBytes: 15_400_000,
          childCount: 44,
        },
      ],
      registryEntries: [
        {
          path: "HKCU\\Software\\ImportedApp",
          valueName: null,
          isKey: true,
        },
      ],
      totalSizeBytes: 15_400_000,
    };
    previewTracedPrograms = [imported, ...previewTracedPrograms];
    return imported;
  }
  return invoke<TracedProgram | null>("import_traced_program_json");
}

export async function scanTracedLeftovers(
  traceId: string,
  includeHeuristic = false,
  scanMode: ScanMode = "moderate",
  matchedApp?: InstalledApp | null,
): Promise<LeftoverScanResult> {
  if (!isTauriRuntime()) {
    const found = previewTracedPrograms.find((p) => p.id === traceId);
    if (!found) {
      throw new Error("Traced program not found");
    }
    const fileItems: LeftoverItem[] = found.files.map((f, idx) => ({
      id: `traced-file-${idx}`,
      kind: f.isDir ? "directory" : "file",
      path: f.path,
      confidence: "high",
      reason: "Recorded during traced installation",
      sizeBytes: f.sizeBytes,
      valueName: null,
      modifiedAtMs: null,
    }));
    const regItems: LeftoverItem[] = found.registryEntries.map((r, idx) => ({
      id: `traced-reg-${idx}`,
      kind: r.isKey ? "registryKey" : "registryValue",
      path: r.path,
      confidence: "high",
      reason: "Recorded during traced installation",
      sizeBytes: 0,
      valueName: r.valueName,
      modifiedAtMs: null,
    }));
    if (
      matchedApp?.registryKeyPath &&
      !regItems.some(
        (r) => r.path.toLowerCase() === matchedApp.registryKeyPath.toLowerCase(),
      )
    ) {
      regItems.push({
        id: "traced-reg-uninstall",
        kind: "registryKey",
        path: matchedApp.registryKeyPath,
        confidence: "high",
        reason: "Lingering Windows Uninstall entry",
        sizeBytes: 0,
        valueName: null,
        modifiedAtMs: null,
      });
    }
    const items = [...fileItems, ...regItems];
    return {
      appId: matchedApp?.id ?? found.matchedAppId ?? `trace:${found.id}`,
      appName: matchedApp?.displayName ?? found.displayName,
      scanMode,
      items,
      skippedBlockedCount: 0,
      totalReclaimableBytes: found.totalSizeBytes,
      registryKeyCount: regItems.filter((i) => i.kind === "registryKey").length,
      registryValueCount: regItems.filter((i) => i.kind === "registryValue").length,
      folderCount: fileItems.filter((i) => i.kind === "directory").length,
      fileCount: fileItems.filter((i) => i.kind === "file").length,
    };
  }
  return invoke<LeftoverScanResult>("scan_traced_leftovers", {
    traceId,
    includeHeuristic,
    scanMode,
    matchedApp: matchedApp ?? null,
  });
}

export async function onInstallTraceProgress(
  handler: (snapshot: TraceStatusSnapshot) => void,
): Promise<UnlistenFn> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<TraceStatusSnapshot>("uninstaller:trace-progress", (event) => {
    handler(event.payload);
  });
}
