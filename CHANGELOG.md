# Changelog

All notable changes to **Kestrel** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/).

## [0.11.9] - 2026-12-25

### Added
- **Windows Snipping Tool-Style 4 Capture Modes (`capture/{types,win,mock,mod}.rs`, `lib/tauri.ts`, `components/capture/{types,renderer,ScreenshotOverlay}.ts(x)`, `ScreenshotOverlay.test.tsx`)**:
  - Added a bilingual top-center capture mode bar (`1`–`4` shortcuts) in **Alt+S Kestrel Capture**: **Rectangle**, **Window**, **Fullscreen**, and **Freeform**.
  - **Window mode**: Enumerates visible, non-minimized, non-cloaked top-level windows in front-to-back Z-order via Win32 `EnumWindows` + `DwmGetWindowAttribute(DWMWA_CLOAKED / DWMWA_EXTENDED_FRAME_BOUNDS)` (with Linux mock windows for dev/CI), highlights the hovered window with its title and dimensions, and snaps selection on a single click.
  - **Fullscreen mode**: Selects the full virtual screen in one click and exposes a compact per-display picker (`All screens`, `Display 1`, `Display 2`, ...) on multi-monitor setups via `EnumDisplayMonitors`.
  - **Freeform mode**: Draws a smooth freehand lasso polygon with an `evenodd` scrim cutout, computes tight bounding dimensions, supports moving/resizing the polygon symmetrically, and clips exported PNG/RGBA output cleanly with transparent alpha outside the drawn shape for Copy, Save, Save As, File Shelf, and Pin to Screen.
- **Completed Download Delete Confirmation Modal (`DownloadsView.tsx`, `Dashboard.test.tsx`)**:
  - Clicking Trash on a completed download now opens a confirmation modal letting users choose between removing the entry from history only (default) or also moving the downloaded file on disk to the Recycle Bin.

### Fixed
- **Clean Fragment Removal on Cancelled Downloads (`download/native/{mod,tests}.rs`, `download/manager.rs`)**:
  - Ensures cancelling active, paused, or historical downloads removes leftover partial artifacts cleanly — including Native `.kestrel.part`/`.kestrel.state` files (awaiting checkpoint shutdown and dropping open file/response handles before unlinking) and `yt-dlp` `.part`/`.ytdl`/`.part-Frag*`/`.temp.*`/`.f<id>.*` fragments.

## [0.11.8] - 2026-12-25

### Fixed
- **Browser-Assisted Download Handoff for Gemini, AI Chat & `blob:` Downloads (`download/{types,manager,server}.rs`, `extension/{intercept-rules,background}.js`, `scripts/extension-intercept.test.mjs`)**:
  - Kept single-use / browser-session-bound exports (`contribution.usercontent.google.com`, `chatgpt.com/backend-api/*`, `claude.ai/api/*`) and client-generated `blob:` files untouched inside Chrome (no `pause()` or `cancel()` at 0ms) so transfers complete cleanly without `HTTP 403 Forbidden`, while keeping `drive.usercontent.google.com` and regular downloads accelerated in Kestrel.
  - Added `POST /api/v1/browser-complete` and `DownloadManager::ingest_browser_download()` so the instant Chrome finishes saving a tracked download (`chrome.downloads.onChanged`, persisted in `chrome.storage.session` across MV3 service-worker sleep), Kestrel automatically moves it into the right categorized folder (`Documents/`, `Compressed/`, `Images/`, etc.) with cross-drive and lock retry handling, logs it to `history.json`, surfaces the completion toast on Dynamic Island, and clears the moved entry from Chrome's download shelf.
  - Added `sanitize_cookie_header()` in `download/native/probe.rs` to drop individual non-ASCII cookie segments instead of discarding the entire `Cookie` header.

## [0.11.7] - 2026-12-25

### Fixed
- **Authenticated Google/Gemini (`contribution.usercontent.google.com`) & One-Time Download `403 Forbidden` Fix (`download/native/{probe,mod,tests}.rs`, `extension/{background,intercept-rules}.js`, `scripts/extension-intercept.test.mjs`)**:
  - Updated the native HTTP probe to send standard browser navigation headers (`Accept`, `Sec-Fetch-Dest: document`, `Sec-Fetch-Mode: navigate`, `Sec-Fetch-User: ?1`, and target-aware `Sec-Fetch-Site`), fall back to plain `GET` when a `Range: bytes=0-0` probe returns `403 Forbidden`, and reuse open `200 OK` responses (`ProbeOutcome.initial_stream`) so single-stream / one-time signed URLs never issue a second `GET`.
  - Added a `Policy::none()` probe client with `send_with_same_site_redirects()` to preserve and merge `Set-Cookie` headers across same-site redirect hops (e.g. `contribution.usercontent.google.com` ↔ `accounts.google.com`) while stripping `Cookie` on cross-site redirects.
  - Added an ephemeral in-memory `chrome.webRequest.onBeforeSendHeaders` ring buffer (TTL 60s, never persisted to `chrome.storage`) in the Chrome Extension to forward verified `Cookie`/`Referer`/`Authorization` headers, and scoped CHIPS `partitionKey` cookie queries to the real `topLevelSite` origin instead of `partitionKey: {}`.

## [0.11.6] - 2026-12-24

### Fixed
- **Dynamic Island Media Detection Reliability (`media/win.rs`, `media/mod.rs`, `Island.tsx`, `Island.test.tsx`)**:
  - Replaced per-call `CoInitializeEx`/`CoUninitialize` on random Tokio blocking threads with a dedicated persistent pure-MTA worker thread (`kestrel-media-worker`) holding a thread-local `GlobalSystemMediaTransportControlsSessionManager`, bounded `recv_timeout` recovery, automatic manager refresh after repeated empty polls or errors, improved session fallback priority (`Playing > Changing > active Current > Paused/Opened`), and stopped caching `None` thumbnails permanently.
  - Added a 4s `tokio::time::timeout` safety guard in `spawn_media_watcher`, stabilized `Island.tsx`'s `applyDownloadsSnapshot` via `txRef.current` so `onMediaStatus` never tears down on language switches, and added `!active` guards to async event listeners in `Island.tsx` and `Dashboard.tsx`.
- **Onboarding & Settings FFmpeg Install Progress and Fast Extraction (`download/ffmpeg.rs`, `OnboardingModal.tsx`, `SettingsView.tsx`, `Dashboard.tsx`, `OnboardingModal.test.tsx`)**:
  - Switched FFmpeg download to `reqwest` streaming with live byte-exact progress (`0..90%`, smooth asymptotic fallback when `Content-Length` is missing), cached `LIVE_STATUS` across reopen, bounded extraction (`90s`) and verification (`20s`) timeouts with `Stdio::null()` stdin, replaced slow PowerShell `Expand-Archive` with selective `.NET ZipFile` extraction of `ffmpeg.exe` / `ffprobe.exe` only, and emitted `Ready` before background temp cleanup so Windows Defender locks never stall completion.
  - Updated `OnboardingModal` and `SettingsView` to show live `%` / `Extracting...` labels, progress bars, and inline error feedback instead of a static `"..."` spinner, and made `OnboardingModal` scrollable on compact window heights.
- **Responsive Dashboard Default & Minimum Window Size (`dashboard.rs`, `Dashboard.tsx`)**:
  - Replaced hardcoded `1100×720` (`min 860×580`) Dashboard dimensions with work-area-aware responsive sizing (`980×640` max, ≤86% of active monitor logical work area; `720×460` min clamped for smaller screens), centered strictly within the monitor `work_area()` (never behind the taskbar), and tightened `<main>` padding on compact viewports (`px-5 py-4 lg:px-7 lg:py-6`).

## [0.11.5] - 2026-12-24

### Added
- **Windows Explorer Right-Click Menu — "Install & Trace with Kestrel" (`uninstaller/trace/{win,mock,mod}.rs`, `settings.rs`, `commands.rs`, `lib.rs`, `SettingsView.tsx`, `Dashboard.tsx`, `nsis/hooks.nsh`)**:
  - Registers a zero-UAC, per-user shell verb under `HKCU\Software\Classes\exefile\shell\KestrelTraceInstall` and `Msi.Package\shell\KestrelTraceInstall` (appearing under **App extensions / Show more options** on Windows 11 and directly on Windows 10) with the Kestrel icon and localized Vietnamese/English label.
  - Clicking **Install & Trace with Kestrel** passes `--trace-install "%1"` via Tauri single-instance (or cold start) to immediately start tracing, launch the installer, and surface the live tracing pill on Dynamic Island without opening Dashboard.
  - Added a **Windows right-click menu (Install & Trace)** toggle in **Settings**, automatic language-label sync, and full Registry cleanup in `NSIS_HOOK_POSTUNINSTALL` on real uninstall.

## [0.11.4] - 2026-12-23

### Fixed
- **Traced Programs Reinstall Matching & Complete Uninstall Removal (`uninstaller/trace/{filter,win,mod}.rs`, `commands.rs`, `tauri.ts`, `uninstaller/types.ts`, `UninstallerView.tsx`)**:
  - Added install-path fallback matching (`match_installed_app_by_paths` / `matchInstalledAppForTrace`) so reinstalling or upgrading an existing app (where its Windows `Uninstall` Registry key already existed prior to tracing) still links to the real `InstalledApp`, collapses its install folder cleanly, and records its `Uninstall` Registry key.
  - Upgraded `scan_traced_leftovers` to accept and auto-resolve the matched `InstalledApp` so lingering `Uninstall` keys and real app heuristics are always included when uninstalling from **Traced Programs** (fixing previously saved unlinked traces automatically).
  - Automatically removes the completed trace log from **Traced Programs** once a traced uninstall finishes cleanly with zero failures, keeping both **Desktop Apps** and **Traced Programs** synchronized.

## [0.11.3] - 2026-12-22

### Fixed
- **Prevent YouTube Autoplay Skipping to Next Video on Live-Edge Jump (`media/win.rs`, `extension/content.js`)**:
  - Updated `extension/content.js` to trust YouTube's native `.ytp-live-badge` click exclusively without synchronously overwriting `video.currentTime` right afterward, and restricted fallback `video.seekable.end` seeking to unbounded live streams (`duration === Infinity`) with a 2.5s safety margin.
  - Increased the Windows SMTC live-edge safety margin in `media_seek_to_live()` from 0.5s to 3s and skipped seeking when playback is already within 4s of the live edge so DASH chunk boundaries never trigger HTML5 `ended` / Autoplay skip.

## [0.11.2] - 2026-12-22

### Fixed
- **False Error Banner After Successful YouTube Live-Edge Jump (`media/win.rs`, `Island.tsx`)**:
  - Removed the false-positive `!accepted` rejection check after `TryChangePlaybackPositionAsync` in `media_seek_to_live()` (matching `media_seek()`), because Chromium's Windows SMTC handler executes live-edge seeks asynchronously while returning `Ok(false)`.
  - Fixed Tauri v2 string-error unwrapping in `handleMediaSeekToLive` so genuine error messages are surfaced cleanly instead of falling back to the generic label.

## [0.11.1] - 2026-12-22

### Fixed
- **YouTube Livestream "LIVE" Jump Button on Dynamic Island (`download/manager.rs`, `download/server.rs`, `media/win.rs`, `commands.rs`, `extension/background.js`, `extension/content.js`, `IslandMediaCard.tsx`, `Island.tsx`)**:
  - Resolved the SMTC contradiction where clicking **LIVE** failed whenever `EndTime == 0` (such as YouTube livestreams with `duration = Infinity`) and silently swallowed the error while the Island was expanded.
  - Added a direct 2-tier live-edge jump: Tier 1 pushes `kestrel:media-seek-to-live` over the Kestrel Chrome Extension WebSocket to click YouTube's `.ytp-live-badge` / seek `<video>.seekable.end` + resume playback (even in background tabs); Tier 2 checks Windows SMTC `MaxSeekTime` as well as `EndTime`; and `IslandMediaCard` now displays inline confirmation/error feedback directly on the card.

## [0.11.0] - 2026-12-21

### Added
- **Installation Monitor — Traced Programs (`src-tauri/src/uninstaller/trace/*`, `TraceInstallModal.tsx`, `TracedProgramsPanel.tsx`, `UninstallerView.tsx`, `AppListPanel.tsx`, `WizardUninstallScanStep.tsx`)**:
  - Built a Revo Uninstaller Pro–grade **Hybrid Dual-Engine** installation monitor with **zero kernel drivers**, **zero UAC required while tracing**, and **< 2 MB RAM** overhead:
    - Real-time filesystem tracking via Win32 overlapped `ReadDirectoryChangesW` (cleanly cancelled via `CancelIoEx` + `GetOverlappedResult`) across the 7 core Windows installation roots (`Program Files`, `Program Files (x86)`, `ProgramData`, `LocalAppData`, `AppData`, User Desktop, Public Desktop) plus optional extra drives (`D:\`, `E:\`, …).
    - Fast scoped before/after Win32 Registry diff (`RegEnumKeyExW` + `RegEnumValueW`, `KEY_READ`) across `HKCU/HKLM/WOW6432Node\SOFTWARE`, `Uninstall` hives (auto-identifying newly installed app metadata, version, icon, install location, and `UninstallString`), `HKCU\Software\Classes` third-party protocols/ProgIDs, and `Run` / `RunOnce` startup entries.
    - Pure-Rust noise filtering (OS, browser profiles/caches, `%TEMP%`, GPU shader caches, Kestrel self-activity), smart directory collapsing, atomic JSON persistence under `%LOCALAPPDATA%\kestrel\traces\<id>.json`, and strict Layer 1 safety blocklist enforcement across save, edit, import, and uninstall.
  - Added the **Traced Programs / Đã theo dõi** 4th tab and **`Trace Install...`** action inside **Deep Uninstaller** supporting both **Launch Installer (`.exe`/`.msi`)** and **Manual Trace** modes, an interactive **Trace Inspector Modal** to filter/exclude noisy entries, **Export / Import JSON**, automatic **`Traced`** badges on matching **Desktop Apps**, and seamless 4-step traced leftover cleanup (`scan_traced_leftovers`) with optional heuristic scan merging.
- **Dynamic Island Live Tracing Pill & 1-Click Downloads Handoff (`Island.tsx`, `IslandCompactPills.tsx`, `IslandSideNotch.tsx`, `IslandIdleCard.tsx`, `IslandCompletedCard.tsx`, `DownloadsView.tsx`)**:
  - Streams live `uninstaller:trace-progress` counts and elapsed time (`+N · MM:SS`) directly to **Dynamic Island** (top pill, side notch, and expanded header) with a 1-click **Finish / Xong** button so Dashboard can stay closed while installing.
  - Surfaces a 1-click **`Install & Trace / Cài & Theo dõi`** button on completed `.exe` and `.msi` downloads in both **Downloads** and **IslandCompletedCard**, immediately starting monitoring and launching the downloaded installer.

## [0.10.7] - 2026-12-20

### Added
- **Jump Live Streams Back to the Live Edge (`media/win.rs`, `media/mock.rs`, `commands.rs`, `lib.rs`, `tauri.ts`, `Island.tsx`, `IslandMediaCard.tsx`)**: Live streams report no duration, so the Island kept the animated wave and locked the timeline; after pausing and resuming, a stream could drift minutes behind and there was no way to catch up. The wave row now carries a **LIVE** button that calls the new `control_media_seek_to_live` command, which seeks a hair behind SMTC's timeline end (`TryChangePlaybackPositionAsync`) so the player jumps back to the newest content. Players that expose no live position or reject the seek surface a clear error.

## [0.10.6] - 2026-12-19

### Improved
- **Adaptive Media Controls & Timeline Skip Gestures (`IslandMediaCard.tsx`)**: When the source app reports no queue (e.g. YouTube in Chrome), the previously always-dimmed Prev/Next buttons are replaced by working **−10s / +10s** seek buttons; apps with a real queue (Spotify) keep track skipping. Double-clicking the left or right half of the timeline seeks ∓10s, and arrow keys on the focused slider move 5s (10s with Shift) instead of 1s.

## [0.10.5] - 2026-12-19

### Added
- **Seekable Media Timeline on Dynamic Island (`media/win.rs`, `media/mock.rs`, `commands.rs`, `tauri.ts`, `Island.tsx`, `IslandMediaCard.tsx`)**: The Now Playing progress bar is now a draggable and keyboard-seekable timeline backed by SMTC `TryChangePlaybackPositionAsync` (guarded by `IsPlaybackPositionEnabled`, so apps that disallow external seeking fail with a clear error). Seeks update optimistically with a short lock so late SMTC events do not snap the bar back. Livestreams without duration keep the animated wave and remain unseekable.

### Improved
- **Download Command Bar, Titlebar Capsule & Extension Footer (`DownloadsView.tsx`, `TitleBar.tsx`)**: Merged Change/Open Folder into one split button showing the real folder name, gave the URL field clear/paste affordances plus a source-recognition chip (video / direct file / web), moved the filename field and a video quality preset into an Options disclosure, and collapsed the queue selects into one Quick Settings popover. The titlebar bridge address is click-to-copy, idle media shows a real label, and Check for Updates is an icon button with an update dot. The extension footer now collapses by default, groups Token / Connect JSON into a copy menu, and asks for confirmation before revoking the bridge token.
- **Settings Page Restructure (`SettingsView.tsx`)**: Split the flat list into 8 titled sections with quick-nav anchors, extracted one shared `SegmentedControl` (consistent sizing and focus rings), surfaced the free-floating Island dock state, made toggles accessible (`role="switch"`), merged FFmpeg and the OCR pack into one Optional Components pattern with real progress bars, and replaced the hardcoded version fallback with `__APP_VERSION__` injected from `package.json`.
- **Cleaner Health Strip & Dev Projects Workbench (`CleanerView.tsx`, `DevProjectsTab.tsx`)**: The health strip now shows a real comfortable/high-usage state with shortcuts to Processes and Disk Analyzer, and the Recycle Bin button reads as a warning when it holds data. Dev Projects gains an `aria-pressed` age filter locked while busy, disabled root removal during scans, a neutral disabled trash CTA, a results summary bar with Select all / Clear, and an actionable empty state. The dev-project scan also streams live progress (`cleaner:dev-projects-progress`) with phase, current path, and scanned/found/measured counters.

### Fixed
- **Misaligned Island Activity Tabs (`IslandActivityTabs.tsx`)**: Fixed-width icon slots align every label, the shelf count is a corner badge instead of a label suffix, the active pill slides with layout animation, and the tablist supports arrow-key/Home/End navigation with roving tabindex.
- **Clipped Media Clock Labels (`IslandMediaCard.tsx`)**: Hour-long durations (`1:23:45`) no longer truncate in the fixed-width time labels.
- **High-Contrast Capture Cursors (`capture/cursors.ts`, `ScreenshotOverlay.tsx`)**: Capture mode draws two-tone (black halo + white core) PNG cursors per tool and resize handle so the pointer stays visible over the dark scrim and light screenshot regions.

## [0.10.4] - 2026-12-19

### Improved
- **Live Dev Projects Scan Progress (`scanner.rs`, `types.rs`, `commands.rs`, `mod.rs`, `tauri.ts`, `CleanerView.tsx`, `DevProjectsTab.tsx`)**: The workspace artifact scan no longer blocks behind a bare spinner. Rust now streams `cleaner:dev-projects-progress` events (a walk tick every 200 folders plus per-artifact measurements) and the tab renders the current phase, an indeterminate shimmer bar, the folder being processed, and live scanned/found/measured counters.
- **Clearer Deep Cleanup Action Toolbar (`DeepCleanupTab.tsx`)**: Regrouped the controls into a single card with the three secondary actions (`Select Safe`, `Clear`, `Rescan`) merged into one segmented control, moved the **Scan as Admin** callout into its own full-width banner, and turned the selected size into a badge inside the primary CTA so the button keeps a stable width.
- **High-Contrast Capture Cursors (`capture/cursors.ts`, `ScreenshotOverlay.tsx`)**: Capture mode now uses purpose-drawn two-tone cursors (black halo + white core) per tool and resize handle instead of the flat native pointer, keeping the cursor legible over the dark scrim and light screenshot regions on any background.

## [0.10.3] - 2026-12-18

### Fixed
- **Broken CSS Tokens & WCAG Contrast Across Twilight Light, Light Island & Dark Destructive CTAs (`src/index.css`, `HealthCheckTab.tsx`, `BrokenShortcutsPanel.tsx`, `SettingsView.tsx`, `EmptyRecycleBinModal.tsx`, `AppListPanel.tsx`, `BatchUninstallPanel.tsx`, `Island*.tsx`, `ChunkProgressBar.tsx`, `OnboardingModal.tsx`, `DiskAnalyzerTab.tsx`)**:
  - Added semantic destructive CTA tokens (`--status-error-cta-*`), `--status-ready-border`, and dedicated Light/Dark Dynamic Island error tokens (`--island-error*`) so every badge, icon, hover state, and destructive button meets WCAG AA contrast across both themes.
  - Repaired 4 undefined CSS token references (`--track-off`, `text-peach-text`, `border-status-ready-border`, `danger`), eliminated 42 raw dark-only Tailwind palette classes across dual-theme Dynamic Island, and fixed Light Island hover & cross-theme toast contrast bugs.
- **Destructive Action Safeguards & Explicit Deep Cleanup UAC (`CleanerView.tsx`, `DeepCleanupTab.tsx`, `DiskAnalyzerTab.tsx`, `ProcessesTab.tsx`)**:
  - Opening the **Deep Cleanup** tab now runs a fast standard user-space scan by default without popping up a surprise UAC dialog; Administrator scan is triggered explicitly via **Scan as Admin**.
  - Selecting **Recycle Bin** inside Deep Cleanup now routes through the **Empty Recycle Bin** permanent-deletion confirmation modal.
  - Added inline 2-click confirmation on Disk Analyzer tree Trash icons and foreground app termination in **Processes**, removed the post-trash "Empty Recycle Bin" nudge, and added an explicit warning if all copies (including `Keep`) are checked in **Duplicates**.

### Improved
- **Comprehensive De-Slop UI Polish, Accessibility & Bilingual Copy (`HealthCheckHero.tsx`, `CaptureToolbar.tsx`, `TitleBar.tsx`, `UninstallerView.tsx`, `Dashboard.tsx`, `DownloadsView.tsx`, `App.tsx`)**:
  - Replaced the 438-line decorative motherboard SVG + `blur-3xl` glow + duplicate floating pills in `HealthCheckHero` with a compact 6-stage status bar, and distilled `CaptureToolbar` from rainbow buttons into 3 calm obsidian clusters with a single Sky Blue primary CTA (`Copy`).
  - Removed duplicate `Settings` (TitleBar) and `Recycle Bin` (Disk Analyzer toolbar) controls, collapsed Cleaner's RAM/Drive strip into a single slim bar in Disk Analyzer, unified Dashboard sub-tabs on underline indicators, demoted per-row `Uninstall` buttons to subtle outlines, and simplified Startup Apps to a single live reversible switch per row.
  - Raised all 29 undersized `10px`/`10.5px` functional labels to `≥ 11px` (0 true-positive findings on `impeccable detect`), added global `:focus-visible` rings, `<MotionConfig reducedMotion="user">`, `Esc` dismiss on Onboarding, Dashboard shortcuts (`Ctrl+1..4`, `Ctrl+F`), Disk Tree keyboard navigation, consistent `var(--backdrop-scrim)` modal overlays, and localized remaining English strings.

## [0.10.2] - 2026-12-17

### Fixed
- **`Alt+S` Capture Freeze When Kestrel Dashboard Is Focused (`src-tauri/src/platform/win.rs`, `src-tauri/src/dashboard.rs`, `src-tauri/src/island.rs`, `src-tauri/src/capture/mod.rs`, `src/lib/webviewHardening.ts`)**:
  - Installed a ComCtl32 window subclass (`SetWindowSubclass`) on Kestrel's frameless Dashboard and Island HWNDs to swallow Win32 `WM_SYSCOMMAND (SC_KEYMENU)` so pressing `Alt+S` or `Alt+K` while Dashboard is focused no longer traps Kestrel's UI thread in Windows' invisible modal menu loop until the next mouse click.
  - Added asynchronous `WM_CANCELMODE` cancellation before creating the Capture overlay and suppressed bare Left-`Alt` menu-focus events in WebView2 (preserving `AltGr`).
- **Windows 11 App-Open Zoom/Fade Transition on Capture Overlay (`src-tauri/src/capture/win.rs`)**:
  - Enabled `DWMWA_TRANSITIONS_FORCEDISABLED` and `DWMWA_WINDOW_CORNER_PREFERENCE = DWMWCP_DONOTROUND` on the Capture overlay HWND before showing it so entering and exiting Capture Mode snaps instantaneously in a single frame without Windows 11's dark fade/zoom app-launch animation.

### Improved
- **6–10× Faster Parallel Duplicate File Finder & Live Cancel Button (`src-tauri/src/cleaner/disk/duplicates.rs`, `src/components/CleanerView.tsx`, `src/components/cleaner/DiskAnalyzerTab.tsx`)**:
  - Parallelized both partial hashing and full SHA-256 verification across up to 6 worker threads with a 3-point partial hash (Head 16 KB + Middle 16 KB + Tail 16 KB), 1 MB streaming read buffers, and top-wasted-space Stage-3 prioritization.
  - Changed the default Duplicate Finder threshold to **`10 MB+`** (`1 MB+` and `100 MB+` remain 1 click away), added a live **`Cancel / Hủy`** button on the progress bar, and localized all hashing phase messages cleanly.

## [0.10.1] - 2026-12-17

### Fixed
- **Instant `Alt+S` Capture Mode Activation & Foreground Focus (`src-tauri/src/capture/win.rs`, `src-tauri/src/capture/mod.rs`, `src/components/capture/ScreenshotOverlay.tsx`)**:
  - Replaced the hidden-window nested `requestAnimationFrame` reveal trigger (which Chromium/WebView2 throttles while `visible: false`) with immediate `img.decode()` + synchronous canvas paint + short macrotask reveal and automatic DOM container focus.
  - Dispatched `reveal_capture_overlay` onto the main UI thread with Win32 `AttachThreadInput` + `SetWindowPos(HWND_TOPMOST)` + `ShowWindow` + `BringWindowToTop` + `SetForegroundWindow` + `SetActiveWindow` + `SetFocus`, eliminating the wasted activation click previously required before dragging or pressing `Esc` / `I` / `Q`.
- **NTFS `$BadClus` Sparse Virtual Stream Inflation (`src-tauri/src/cleaner/disk/mft_parser.rs`)**:
  - Skipped NTFS MFT Record 8 (`$BadClus`) and named virtual streams (`name_len > 0`) on core NTFS metafiles (`target_id < 16`) so `$BadClus:$Bad`'s virtual volume-sized sparse extent (e.g. `180 GB`) no longer distorts Disk Analyzer totals or Treemap proportions.

### Improved
- **Disk Analyzer & Full-Dashboard UI Polish (`DiskAnalyzerTab.tsx`, `CleanerView.tsx`, `UninstallerView.tsx`, `AppListPanel.tsx`, `BrokenShortcutsPanel.tsx`, `DownloadsView.tsx`, `SettingsView.tsx`)**:
  - Redesigned **Disk Analyzer** into a compact single-row volume `<select>` control bar, slim mode/telemetry strip, and integrated Breadcrumb/Sort/Split-View (`Columns` / `Rows`) Tree & Treemap workbench with auto-scroll-to-top and explicit folder-zoom buttons.
  - Widened Dashboard workbenches (`Cleaner`, `Uninstaller`, `Downloads`) from `max-w-5xl` to **`max-w-[1440px]`** (and `Settings` to `max-w-4xl`) so maximized monitors use screen width cleanly instead of leaving wide empty side margins.
  - Collapsed the **Uninstaller** stacked filter header into a single-row inline bar, aligned the Refresh button with the 3-tab bar, humanized single-token PascalCase Microsoft Store package names (e.g. `BingNews` → `Bing News`, `MicrosoftPCManager` → `Microsoft PC Manager`), kept long `WindowsApps` install paths single-line truncated, and replaced the cavernous **Broken Shortcuts** empty panel with a balanced card featuring audit summary chips.

## [0.10.0] - 2026-12-17

### Added
- **WizTree-Speed NTFS `$MFT` Disk Space Analyzer (`src-tauri/src/cleaner/disk/*`, `DiskAnalyzerTab.tsx`, `DiskTreemapCanvas.tsx`, `CleanerView.tsx`)**:
  - Upgraded the **Large Files** sub-tab into a full **Disk Analyzer** powered by a pure-Rust, zero-third-party **NTFS Master File Table (`$MFT`)** streaming engine (`FSCTL_GET_NTFS_VOLUME_DATA`, `FSCTL_GET_RETRIEVAL_POINTERS` + Record 0 Data Runs fallback, USA fixup verification, 4Kn NVMe sector alignment, Resident/Sparse/Compressed sizing, Extension MFT record merging, and WinSxS hardlink deduplication).
  - Runs the raw `$MFT` reader in a short-lived UAC elevated worker (`--elevated-disk-scan`) transferring a compact `KDSK` binary snapshot back to Kestrel, with automatic fallback to a multi-threaded parallel folder scanner when UAC is declined, when scanning FAT32/exFAT/network volumes, or when analyzing a custom folder.
  - Features **4 synchronized views**: **Inline Expandable Tree (`▸`) & Cushion Treemap** (simultaneous multi-folder inline expansion, `%` bars, breadcrumbs, HiDPI `<canvas>` Bruls-Huizing-van Wijk Squarified Cushion Treemap with hover tooltips, click-to-highlight, double-click zoom, and custom Kestrel right-click menu), **Top Files & Instant Search** (`*.mp4`, `*.iso`, size/category/extension/**modified-age** filters `> 30d / > 6m / > 1y`, batch Recycle Bin move), **File Types** (category + top-extension breakdown), and **3-Stage `$MFT` + SHA-256 Duplicate File Finder** (`src-tauri/src/cleaner/disk/duplicates.rs` — groups exact-size files in milliseconds, filters via 32 KB head+tail partial SHA-256, verifies 100% byte identity with full SHA-256, marks canonical copy `Keep`, and moves extra copies to Recycle Bin).
  - Adds **Export CSV** (`export_disk_csv`, UTF-8 with BOM for clean Vietnamese Excel import).
  - Enforces a hardcoded system safety blocklist (`C:\Windows`, `System32`, `WinSxS`, `Program Files`, `pagefile.sys`, `hiberfil.sys`, `swapfile.sys`, `$Recycle.Bin`, `System Volume Information`, `[NTFS Metadata]`) and automatically releases the in-memory `DiskArena` back to the OS whenever the Dashboard window is destroyed (`WindowEvent::Destroyed`).
- **Windows Store Bloatware Filter & Sequential Batch Uninstall (`AppListPanel.tsx`, `BatchUninstallPanel.tsx`, `UninstallerView.tsx`, `uninstaller/types.ts`)**:
  - Tags well-known pre-installed Microsoft Store bloatware packages (Clipchamp, Bing News/Weather/Finance, Solitaire, Xbox Overlay, Cortana, Copilot, etc.) with a **`Bloatware`** badge, a 1-click **`Bloatware (N)`** filter chip, and a **`Select Bloatware`** action while keeping core Windows/Store packages safely hidden.
  - Added **Batch Uninstall Mode** across both **Desktop Apps** and **Store Apps** with optional pre-batch System Restore Point, sequential execution with live per-app status (`Queued / Uninstalling / Removed / Failed`), and safe **Stop Queue** control.
- **Chrome Extension Floating IDM-Style Video Sniffer Pill & Partitioned Cookie Forwarding (`extension/content.js`, `extension/background.js`, `extension/manifest.json`, `extension/popup.html`, `extension/popup.js`)**:
  - Added an isolated **Shadow DOM** floating **`Kestrel · Download video`** pill that docks near active `<video>` players (auto-hiding in fullscreen, with per-page `×` dismiss and a popup toggle) whenever `.mp4`, `.webm`, HLS `.m3u8`, or DASH `.mpd` streams are detected on a tab — 1-click hands off directly to Kestrel's Native Rust engine or `yt-dlp`/FFmpeg muxer.
  - Upgraded `buildCookieHeader()` to include Chrome CHIPS partitioned cookies (`partitionKey: {}`) and merge same-registrable-domain parent-page session cookies for authenticated CDN downloads without persisting cookies to history.
- **Empty Recycle Bin with Confirmation Modal (`EmptyRecycleBinModal.tsx`, `CleanerView.tsx`, `cleaner/win.rs`)**:
  - Displays live Recycle Bin size & item count (`SHQueryRecycleBinW`) on both the **Cleaner** System Drive strip and the **Disk Analyzer** toolbar.
  - Opens a dedicated confirmation modal showing exact item count, total bytes, and an explicit irreversible-deletion warning before calling `SHEmptyRecycleBinW`, then refreshes drive free space immediately.
- **Process Management Tab & Dynamic Island 1-Click RAM Jump (`src-tauri/src/cleaner/processes.rs`, `ProcessesTab.tsx`, `SystemGlanceStrip.tsx`, `dashboard.rs`)**:
  - Added a Microsoft PC Manager-style **Processes / Tiến trình** sub-tab inside **Cleaner** grouping multi-process apps by executable with real `.exe` icons, PE `FileDescription`/`ProductName` labels, Task-Manager-accurate `PrivateWorkingSetSize` RAM totals, search filter, Open File Location, graceful 2-phase `WM_CLOSE` → `TerminateProcess` closing, hardcoded Windows & Kestrel process-tree protection, and 0% background CPU (polls every 3s only while the tab is open).
  - Made the **`RAM xx%`** indicator on Dynamic Island's `SystemGlanceStrip` clickable to jump straight to Dashboard → **Cleaner → Processes** (`cleaner:processes`).

### Fixed
- **Rectangular Shadow Halo Around Edge-Docked Side Notch (`src/index.css`, `src/components/Island.tsx`, `src-tauri/src/island.rs`)**:
  - Replaced the oversized `38px`-blur outer box-shadow (which clipped sharply against the compact Side Notch transparent window bounds over light backgrounds) with a tight fade-in-bounds elevation shadow (`--island-side-shadow` & `--island-shadow`), gave Side Notch windows extra transparent shadow fade margin (`74×162` / `78×190`), and removed redundant outer `backdrop-blur-xl` on the transparent WebView2 host.

## [0.9.2] - 2026-12-16

### Fixed
- **Dynamic Island & Sidebar Vietnamese Layout Overflow (`Island.tsx`, `src-tauri/src/island.rs`, `SystemGlanceStrip.tsx`, `IslandIdleCard.tsx`, `IslandActivityTabs.tsx`, `NavRail.tsx`, `CaptureToolbar.tsx`)**:
  - Locked `SystemGlanceStrip` metrics (`CPU`, `RAM`, Boost pill, `↓/↑` network throughput) to strict single-line `flex-nowrap whitespace-nowrap` and tightened the Vietnamese Boost pill label to **`Tối ưu`** so telemetry values never wrap onto two lines or break out of their pill border.
  - Widened expanded Dynamic Island cards from `404px` to **`428px`** (host window `440px` → `464px`, synced hit-test dimensions) and tuned Quick Tools & Activity Tabs spacing + concise labels (`Chụp ảnh`, `Kệ file`, `Tập trung`, `Dọn dẹp`, `Đang phát`, `Công cụ`) so zero labels truncate with `...`.
  - Widened `NavRail` (`78px` → `88px` + `whitespace-nowrap`) and hardened `CaptureToolbar` with `whitespace-nowrap` so Vietnamese navigation and capture action labels always sit cleanly on one line.

## [0.9.1] - 2026-12-16

### Improved
- **Complete 100% Vietnamese / English Localization Across Every UI Surface** (`src/lib/i18n.tsx`, `src/hooks/useClock.ts`, and all 40+ UI components):
  - Completed full bilingual translation across **Downloads** (`DownloadsView`, `DownloadOptionsModal`, `DownloadTransferInspector`, `DownloadErrorModal`, `RefreshUrlModal`, including right-click context menu, segment inspector, checksum verification, and expired-URL refresh).
  - Completed full bilingual translation across **PC Boost, Health Check & Deep Cleaner** (`CleanerView`, `HealthCheckTab`, `HealthCheckHero`, `NetworkHealthCard`, `DeepCleanupTab`, `DevProjectsTab`, `LargeFilesTab`).
  - Completed full bilingual translation across **Deep Uninstaller** (`UninstallerView`, `AppListPanel`, `UninstallerShared`, `WizardConfirmStep`, `WizardUninstallScanStep`, `WizardLeftoverSteps`, `BrokenShortcutsPanel`, `RegistryTreeView`).
  - Completed full bilingual translation across **Dynamic Island, File Shelf, System Glance & Kestrel Capture** (`Island`, `IslandCompactPills`, `IslandSideNotch`, `IslandActivityTabs`, `IslandIdleCard`, `IslandDownloadCard`, `IslandCompletedCard`, `IslandInterceptCard`, `IslandMediaCard`, `IslandFocusCard`, `IslandShelfView`, `SystemGlanceStrip`, `ScreenshotOverlay`, `CaptureToolbar`, `CaptureContextMenu`, `EyedropperLoupe`), plus locale-aware date formatting in `useClock`.
  - Completed full bilingual translation across **Settings, Dashboard banners, TitleBar tooltips, Shortcuts Cheatsheet, and Release Notes**.
  - Added automated Vitest verification confirming Vietnamese rendering across Dashboard, Settings, Cleaner, and Uninstaller (`OnboardingModal.test.tsx`).

## [0.9.0] - 2026-12-16

### Added
- **Kestrel Capture Pro Plus — 8× Eyedropper Color Picker (`I`) & Offline QR Code Decoder (`Q`)**:
  - **Pixel-Perfect 8× Eyedropper Loupe** (`EyedropperLoupe.tsx`, `ScreenshotOverlay.tsx`, `capture/mod.rs`): press `I` inside Capture (even before dragging a selection) to inspect an `11×11` magnified pixel grid with live `#RRGGBB` and `rgb(r, g, b)` readouts; left-click copies `#HEX` (`Shift+Click` copies `RGB`) and displays a color-swatch toast on Dynamic Island.
  - **100% Offline QR Code Scanner** (`src-tauri/src/capture/qr.rs`, `rqrr = 0.10.1`): decodes standard and inverted dark-mode QR codes with automatic quiet-zone padding, copies the decoded payload to clipboard, and surfaces a 1-click **Open** button on Dynamic Island for `http(s)://` URLs.
- **Dynamic Island Mini Screen Recorder (MP4 & GIF)** (`src-tauri/src/capture/recorder.rs`, `capture/win.rs`, `IslandCompactPills.tsx`, `IslandSideNotch.tsx`):
  - Select any region in Kestrel Capture, toggle **MP4** (30 fps H.264 `+faststart`) or **GIF** (15 fps 2-pass palettegen/paletteuse), and press **Rec (`G`)** using Kestrel's managed/system FFmpeg (0 MB added to core installer).
  - Renders a zero-WebView click-through Win32 red recording border excluded from capture (`WDA_EXCLUDEFROMCAPTURE`) so the border never appears inside the video, shows a live **`● REC 00:08`** pill with 1-click **Stop** on both Dynamic Island and Left/Right Side Notch, stops gracefully via `stdin "q\n"`, and **automatically drops finished clips straight into File Shelf**.
- **Mic & Webcam Privacy Guard + 1-Click Global Mic Mute** (`src-tauri/src/hud/win.rs`, `hud/mod.rs`, `IslandCompactPills.tsx`, `IslandIdleCard.tsx`):
  - Monitors active Microphone & Webcam apps via Windows `CapabilityAccessManager\ConsentStore` (Packaged & NonPackaged) with macOS/iOS-style orange (Mic) and green (Camera) indicator dots on Dynamic Island & Side Notch plus real-time app notifications (`Discord · Mic`, `Zoom · Cam & Mic`).
  - Adds a **1-click Global Mic Mute** toggle powered by Win32 CoreAudio `eCapture` (`IAudioEndpointVolume::SetMute`).
- **Multi-Language Support (Tiếng Việt / English) & 3-Step First-Run Onboarding** (`src/lib/i18n.tsx`, `src/lib/locales/{en,vi}.ts`, `OnboardingModal.tsx`, `SettingsView.tsx`, `settings.rs`):
  - Added a typed zero-dependency Vietnamese / English language switcher persisted in `settings.json` and synced live across Dashboard, Dynamic Island, and Capture via `app:language-changed`.
  - Added a sleek, skippable 3-step Welcome Guide (Language/Theme/Island Dock → Shortcuts & Superpowers → Optional Add-ons: Vietnamese OCR, FFmpeg, Chrome Extension) with a **Replay Welcome Guide** button in Settings.

### Fixed
- **Tesseract-OCR Remaining in Installed Apps After Clicking Remove (`src-tauri/src/capture/ocr.rs`, `src-tauri/nsis/hooks.nsh`)**:
  - Updated `find_tesseract_uninstaller()` and `NSIS_HOOK_POSTUNINSTALL` to target UB-Mannheim's actual **`tesseract-uninstall.exe`** binary (falling back to `uninstall.exe`), invoke it cleanly even for users who originally installed Tesseract in `v0.8.1`/`v0.8.2`, and poll briefly until NSIS's async `%TEMP%` cleanup child finishes removing both `C:\Program Files\Tesseract-OCR` and its Windows Installed Apps registry entry.

## [0.8.3] - 2026-12-16

### Improved
- **Higher-Accuracy Vietnamese OCR Preprocessing & Engine Flags (`src-tauri/src/capture/ocr.rs`)**:
  - Replaced Rec.601 grayscale conversion on uniform-background crops with **Euclidean RGB color-distance from the border median background** so colored headings (e.g. blue `#3B82F6`), muted gray subtext (`#8A909E`), and thin anti-aliased Vietnamese diacritics (`ằ`, `ấ`, `ả`, `ệ`) all convert into crisp dark ink on pure white instead of washing out under Otsu thresholding.
  - Upgraded adaptive upscaling to **3×** for compact UI crops (`< 900×350`) with a mild **3×3 unsharp mask** after bilinear scaling, and switched Tesseract invocation to `-l vie --oem 1 --psm 6 --dpi 300 -c preserve_interword_spaces=1` so English dictionary scoring no longer strips uppercase Vietnamese diacritics (`BẰNG CẤP` → `BANG CAP`).

### Added
- **1-Click Remove for On-Demand Downloads (`SettingsView.tsx`, `ocr.rs`, `ffmpeg.rs`, `commands.rs`)**:
  - Added a **Remove** action beside **Vietnamese OCR** (removes `tessdata`, managed folder, and silently uninstalls `Tesseract-OCR` if Kestrel itself installed it via `tesseract_managed.marker`) and beside **Managed FFmpeg** (`%LocalAppData%\kestrel\bin\ffmpeg.exe` & `ffprobe.exe`, while displaying `System PATH` for user-installed system FFmpeg).
- **Zero-Leftover Windows NSIS Uninstaller (`src-tauri/nsis/hooks.nsh`)**:
  - Added `NSIS_HOOK_PREUNINSTALL` and `NSIS_HOOK_POSTUNINSTALL` guarded by `${If} $UpdateMode <> 1` so silent auto-updates (`/UPDATE`) preserve all user data and tools, while real uninstalls cleanly wipe `%LOCALAPPDATA%\kestrel`, `%LOCALAPPDATA%\io.niand.kestrel` (WebView2 cache), `%APPDATA%\io.niand.kestrel`, `Run` + `StartupApproved\Run` registry entries, NSIS install keys, `%TEMP%\kestrel-*` temp files, and Kestrel-managed Tesseract — without ever touching `Downloads` or `Pictures`.

### Fixed
- **Vietnamese OCR Installer Stuck at 98% (`src-tauri/src/capture/ocr.rs`)**:
  - Cleared `OCR_INSTALLING` and `LIVE_OCR_STATUS` *before* evaluating the final `OcrPackStatus`, ensuring Settings switches immediately from `Installing (98%)` to `VI + EN Ready` on completion.
- Removed stale `aria2c.exe` kill line from `src-tauri/nsis/hooks.nsh`.

## [0.8.2] - 2026-12-16

### Fixed
- **Vietnamese OCR Pack Installer Hang at 15% (`src-tauri/src/capture/ocr.rs`, `SettingsView.tsx`)**:
  - Removed the custom `/D=` switch when launching UB-Mannheim's NSIS Tesseract 5.5 installer (which triggered a known `MULTIUSER` NSIS silent-install hang) and switched to clean `/S` silent installation with `SW_SHOWNORMAL` and a hard 120-second process wait timeout plus `reqwest` `connect_timeout(20s)` / `read_timeout(30s)`.
  - Cached the real live `OcrPackStatus` in `LIVE_OCR_STATUS` instead of returning a hardcoded `15%` placeholder whenever Settings re-queries install progress.
  - Reset UI button state to `"error"` immediately if installation fails or UAC is cancelled so users can retry without getting stuck on a disabled button.

## [0.8.1] - 2026-12-16

### Added
- **Offline Vietnamese + English OCR Pack (Tesseract 5 LSTM — On-Demand Install)** (`src-tauri/src/capture/ocr.rs`, `SettingsView.tsx`):
  - Added a 1-click **Install Vietnamese OCR** manager under **Settings → Kestrel Capture** that downloads official **Tesseract 5.5.0** + `tessdata_best/vie.traineddata` + `tessdata_fast/eng.traineddata` on demand into `%LOCALAPPDATA%\kestrel\bin\` (0 MB added to Kestrel's core installer).
  - Built a fast pure-Rust OCR image preprocessor (`preprocess_rgba_for_ocr`) that automatically detects Dark Mode screenshots and inverts them to dark ink on white, normalizes contrast (`0.5%–99.5%`), upscales small crops `2×` bilinearly, and pads a `16px` white margin — boosting accuracy for both Tesseract 5 (`vie+eng`) and Windows built-in OCR.
- **Interactive Volume Slider in Expanded Dynamic Island (`Playing` Card)** (`IslandMediaCard.tsx`, `Island.tsx`):
  - Added a sleek inline Volume slider + Mute toggle (with mouse-wheel support) directly inside the expanded `Playing` card, plus a floating System HUD feedback pill at the top of the expanded Island whenever Volume, Bluetooth Battery, or Caps/NumLock events trigger while expanded.

### Fixed
- **Windows CapsLock / NumLock HUD Detection** (`src-tauri/src/hud/win.rs`, `hud/mod.rs`):
  - Replaced background-thread `GetKeyState` polling (which stalled without a thread message loop) with global `GetAsyncKeyState` edge detection paired with authoritative main-UI-thread `GetKeyState` reads via `app.run_on_main_thread`, ensuring CapsLock and NumLock HUD popups fire reliably from any foreground app.

## [0.8.0] - 2026-12-16

### Added
- **Kestrel Capture Pro — Offline Windows OCR & Native Win32 Pin-to-Screen**:
  - **Offline OCR Text Extraction (`O`)** (`src-tauri/src/capture/win.rs`, `mod.rs`): integrates Windows 10/11 built-in `Windows.Media.Ocr.OcrEngine` (100% offline, 0 MB bundled models, supports installed Windows language packs including Vietnamese & English) directly into Kestrel Capture's action bar and right-click menu to copy recognized text straight to clipboard.
  - **Zero-WebView Pin-to-Screen (`Ctrl+P`)** (`src-tauri/src/capture/win.rs`): pins any annotated capture region as a native always-on-top Win32 floating window (~1 MB RAM, zero WebView2 overhead) with drag-to-move, crisp `HALFTONE` mouse-wheel zoom (`25%–300%`), `Ctrl + Wheel` opacity adjustment (`30%–100%`), `Ctrl+C` re-copy, and `Double-click / Right-click / Esc` dismiss.
- **Dynamic Island System HUD (Volume · Bluetooth Battery · Caps/NumLock)**:
  - Added a single lightweight OS watcher thread (`src-tauri/src/hud/`: `mod.rs`, `win.rs`, `mock.rs`) monitoring Win32 CoreAudio master volume/mute/output-device switches (`IAudioEndpointVolume`), Bluetooth device connections & battery percentages via SetupAPI `DEVPKEY_Bluetooth_Battery`, and `CapsLock` / `NumLock` toggle transitions.
  - Added smooth auto-dismissing System HUD pills in both horizontal Dynamic Island (`IslandCompactPills.tsx`, with interactive scroll-to-adjust volume and click-to-mute) and vertical Left/Right Side Notch (`IslandSideNotch.tsx`).
- **Kestrel Downloader "IDM Pro" Upgrades**:
  - **Global Token-Bucket Speed Limiter** (`src-tauri/src/download/native/mod.rs`, `settings.rs`): live bandwidth cap (`Unlimited`, `2 / 5 / 10 / 25 / 50 MB/s`) persisted in settings with a zero-lock fast path at `Unlimited`.
  - **Max Concurrent Downloads Queue Limit** (`1 / 2 / 3 / 5` parallel transfers): automatically queues overflow jobs (`Waiting in queue...`) and promotes them as active slots finish.
  - **Batch URL Importer** (`DownloadsView.tsx`, `manager.rs`): paste up to 50 HTTP/HTTPS URLs (1 per line) with automatic deduplication and valid-link counting.
  - **Post-Download Auto-Action (Sleep / Shutdown PC)** (`manager.rs`, `platform/win.rs`, `DownloadsView.tsx`, `Island.tsx`): one-shot queue completion action with a safe, prominent **15-second cancellable countdown** surfaced on both Dashboard and Dynamic Island (triggers strictly when a transfer completes, never on Pause/Cancel).
  - **SHA-256 & MD5 File Integrity Verifier** (`src-tauri/src/download/checksum.rs`, `DownloadTransferInspector.tsx`): single-pass 1 MiB streaming hasher for multi-gigabyte files with copyable hashes and instant expected-hash comparison (`Match verified` / `Mismatch`).

## [0.7.2] - 2026-12-15

### Improved
- **Dynamic Island & WebView2 Memory Optimization (Level 1)**:
  - **Window-Level Code-Splitting (`React.lazy`)** (`src/App.tsx`): split `Island` (`140 kB`), `Dashboard` (`356.5 kB`), and `ScreenshotOverlay` (`55.6 kB`) into independent lazy chunks so the always-resident Dynamic Island WebView never parses, compiles, or retains Dashboard, Uninstaller, Cleaner, or Capture code in V8 heap.
  - **Unified Lean WebView2 Browser Flags** (`src-tauri/tauri.conf.json`, `platform/mod.rs`, `dashboard.rs`, `capture/mod.rs`): disabled unnecessary Chromium/Edge background services (`background-networking`, `component-update`, `sync`, `Translate`, `MediaRouter`, `msPdfOOUI`, `msSmartScreenProtection`) and capped disk/media caches identically across all windows to keep a single shared low-memory WebView2 environment (enforced by unit test).
  - **Automatic Process-Tree Working-Set Trimming** (`src-tauri/src/platform/win.rs`, `platform/mod.rs`): walks `kestrel.exe` and all descendant `msedgewebview2.exe` processes via Win32 ToolHelp snapshots and calls `K32EmptyWorkingSet` after startup settle (5s), Dashboard close (1.5s), Capture overlay close (1.5s), and debounced Island idle transitions (rate-limited to once per 45s) so freed WebView2 memory returns immediately to Windows.

## [0.7.1] - 2026-12-15

### Fixed
- **Kestrel Native Segment Map (`0..=100`% Fill) & Progress Ring / ETA Accuracy**:
  - Fixed `build_chunk_map` (`src-tauri/src/download/native/state.rs`) and completed snapshot fallback (`native/mod.rs`) to emit real `0..=100` fill percentages per bucket instead of `0/1/2` state codes (which rendered completed 32-piece bars as 2%-wide slivers), and added a `isComplete` guard in `ChunkProgressBar.tsx` so older `v0.7.0` completed entries also render solid green.
  - Fixed swapped `(completed_bytes, total_bytes)` arguments in `compute_progress_percent` and `compute_eta_seconds` (`src-tauri/src/download/native/mod.rs`) that pinned Dynamic Island's `ProgressRing` and `%` at `100%` from the first chunk and suppressed live ETA.
  - Hid the zero-progress dot cap in `ProgressRing.tsx` (`0%`) and ensured ultra-fast downloads finishing within a single 200ms poll tick still trigger the Dynamic Island completion card (`Island.tsx`).
- **Windows & CDN Edge-Case Hardening**:
  - Updated `probe_download` (`src-tauri/src/download/native/probe.rs`) so multi-segment `Range` mode only activates when the server actually honors `Range: bytes=0-0` with `206 Partial Content`, falling back cleanly to single-stream for CDNs that advertise `Accept-Ranges: bytes` yet return `200 OK`.
  - Added transient sharing/access-violation retry backoff (up to ~2.2s) in `finalize_partial_file` (`src-tauri/src/download/native/io.rs`) to survive brief Windows Defender / Explorer locks right before finalizing `.kestrel.part`.
  - Fixed Windows overwrite behavior in `save_history` (`src-tauri/src/download/history.rs`) and persisted `Paused` transfers across app restarts (preserved by `Clear Completed`) so paused downloads remain resumable from `.kestrel.part` + `.kestrel.state` after reboot.
  - Added 400ms time-based buffer flushes + immediate initial speed sampling for smooth progress on slower links, instant sibling-worker wake on fatal HTTP/disk errors, and `"Retrying..."` worker status display in `DownloadTransferInspector.tsx`.

## [0.7.0] - 2026-12-15

### Added
- **Kestrel Native Download Engine (100% Pure Rust — Replaces `aria2c`)**:
  - Built a custom high-throughput HTTP/HTTPS multi-segment download accelerator directly inside Kestrel's Rust core (`src-tauri/src/download/native/`: `probe.rs`, `state.rs`, `io.rs`, `scheduler.rs`, `mod.rs`) powered by `tokio` + `reqwest` (`native-tls` + `system-proxy`).
  - **IDM-Style Dynamic Work-Stealing (`SegmentCoordinator`)**: finished workers automatically split the largest remaining active tail (`>= 2 MiB`) at 4 KiB page boundaries with strict non-overlapping bounds so slow tail connections never stall completion.
  - **Zero-Merge Direct-Offset Disk I/O (`PositionalFile`)**: per-worker 256 KiB write buffers flush directly to exact byte offsets via Win32 `FileExt::seek_write` (and Unix `FileExt::write_all_at`) into `<file>.kestrel.part`, finalizing via atomic 0 ms `rename`.
  - **Smart Probing & Edge-Case Resilience**: probes with `GET Range: bytes=0-0` (safe against `HEAD`-blocking CDNs), parses RFC 5987 UTF-8 `Content-Disposition` filenames across redirects, forwards browser `Cookie` / `Referer` / `User-Agent`, falls back cleanly to single-stream on `200 OK` / unknown-size servers, and handles transient `503` / `429 Too Many Requests` with exponential backoff and adaptive concurrency throttling.
  - **Durable Pause/Resume & Refresh Expired URL**: checkpoints completed byte intervals, `ETag`, and `Last-Modified` atomically to `<file>.kestrel.state` (every 1s and on Pause/Error/Shutdown), enabling instant resume across restarts and seamless recovery when signed URLs expire (`401`/`403`/`410`).
  - **Real-HTTP Integration Test Suite (`download/native/tests.rs`)**: 9 unit & local `axum` HTTP integration tests verifying parallel work-stealing bit-for-bit integrity, single-stream fallback, UTF-8 redirects, Pause/Resume, Refresh Expired URL (`403` → `206`), and `503`/`429` retry recovery.

### Changed
- **Removed External `aria2c.exe` (GPLv2) Sidecar Completely**:
  - Dropped `src-tauri/src/download/aria2.rs` and `binaries/aria2c` from `src-tauri/tauri.conf.json`, `scripts/prepare-sidecars.mjs`, and `.github/workflows/build-windows.yml` — shrinking the Windows installer by ~5 MB, eliminating RPC daemon startup/polling failures, and achieving a 100% GPL-free core bundle (`yt-dlp` retained for video streams).
  - Updated TitleBar, Downloads queue, Quick Download Island cards, and transfer details modals to display **`Kestrel Native`** / **`Native ready`**.

## [0.6.3] - 2026-12-15

### Fixed
- **Prevented False Admin Scan Prompts on User Folders & Post-Clean Refreshes**:
  - Restricted `access_denied` reporting (`src-tauri/src/cleaner/win.rs`) strictly to `requires_elevation` Windows System Junk targets so user-owned folders with protected system junctions (such as `INetCache`) never trigger a false Admin Scan prompt.
  - Preserved `Admin Verified` elevated scan measurements across post-clean Zero-UAC refreshes (`mergePostCleanScan` in `src/components/CleanerView.tsx`) instead of regressing cleared/verified system targets back to `Retry as Admin (UAC)`.

### Improved
- **Distilled Deep Cleanup & PC Boost Layout (Anti-Clutter Pass)**:
  - Removed the duplicate stacked **In-Use Apps** callout card above the list and moved 1-click **Close & Clean** inline directly onto each running app's row (`src/components/cleaner/DeepCleanupTab.tsx`).
  - Removed the redundant UAC warning banner and collapsed the multi-line Admin Scan box into a single compact toolbar pill (`N protected · Scan as Admin`) shown only when UAC was genuinely declined.
  - Made **Boost Now** and **Deep Cleanup** completion notices single-line dismissible banners (`×`) that automatically clear each other so two green banners never stack, bringing the cleanup targets list cleanly above the fold.

## [0.6.2] - 2026-12-15

### Fixed
- **4-Layer Accuracy Upgrade for Unused Apps Detection (PC Health Check)**:
  - **Active Processes & Startup Exclusion** (`src-tauri/src/health/win.rs`, `unused.rs`): enumerates all currently running processes (`CreateToolhelp32Snapshot`) and enabled Startup Apps with safe boundary-prefix matching (e.g. `tailscale` ↔ `tailscale-ipn` / `tailscaled`) so active tray, VPN, and background services are never flagged as unused.
  - **Windows Kernel `BAM` / `DAM` Timestamps** (`src-tauri/src/cleaner/win.rs`): reads `HKLM\SYSTEM\CurrentControlSet\Services\{bam,dam}\State\UserSettings\<SID>` inside the existing Stage 3 `--elevated-cleaner-scan` worker (zero extra UAC prompts), surviving `Prefetch` cleanup and accurately capturing UAC-elevated apps like `Revo Uninstaller`.
  - **`UserAssist` `.lnk` Shortcut Support** (`src-tauri/src/health/unused.rs`, `win.rs`): extracts normalized stems from Start Menu / Desktop `.lnk` entries under `{F4E57C4B-...}` (e.g. `Revo Uninstaller.lnk` → `revouninstaller`, `ONLYOFFICE Desktop Editors.lnk` → `onlyoffice`) alongside `.exe` entries.
  - **Hardware Utility Filtering & MSI Directory Fallback** (`src-tauri/src/health/unused.rs`): excluded `Intel® Driver & Support Assistant` and added `DisplayIcon` parent-folder fallback when MSI apps omit `InstallLocation`.

## [0.6.1] - 2026-12-15

### Fixed
- **Excluded CLI Developer Toolchains & Hardware Vendor Utilities from Unused Apps**:
  - Normalized trademark symbols (`®`, `™`, `(r)`, `(tm)`) and expanded `is_system_or_runtime_app` (`src-tauri/src/health/unused.rs`) so CLI tools/runtimes never tracked by Windows `UserAssist` (`Git`, `Node.js`, `Python`, `Java/JDK`, `Go`, `Rust`, `CMake`, `LLVM`, `PowerShell`, etc.) and vendor/companion packages (`Intel® Graphics Software`, `NVIDIA App`, `AMD Adrenalin`, `Epic Online Services`, anti-cheat services) are never falsely flagged as unused.
  - Extended `install_location` executable scanning into immediate `bin/` and `cmd/` subfolders for more accurate `UserAssist`/`Prefetch` matching.
- **Native Win32 DNS Flush (`DnsFlushResolverCache`)**:
  - Upgraded `flush_dns_cache` (`src-tauri/src/health/win.rs`) to invoke `dnsapi.dll!DnsFlushResolverCache` directly without spawning a console subprocess, falling back to `ipconfig.exe /flushdns` and surfacing the actual Windows diagnostic message if DNS Client (`Dnscache`) is unavailable.
- **Machine-Wide (`HKLM` / `HKLM32`) Startup App Toggling via Batched UAC Worker**:
  - Fixed a Registry access bug where falling back to `RegCreateKeyW` opened `HKLM\...\StartupApproved\Run` read-only and failed with `code 5` (`ERROR_ACCESS_DENIED`), replacing it with `RegCreateKeyExW(..., KEY_SET_VALUE)`.
  - Added a one-shot `--elevated-startup` CLI worker (`src-tauri/src/health/win.rs`, `mod.rs`, `lib.rs`) that batches all machine-wide (`HKLM`/`HKLM32`) startup toggles into a single native UAC prompt (with an `Admin UAC` badge in `HealthCheckTab.tsx`) instead of failing with Access Denied.

### Added
- **1-Click "Close Browser & Clean" for Locked Browser Usage Traces**:
  - Added `close_browsers_and_clean_traces` (`src-tauri/src/commands.rs`, `health/win.rs`) reusing Kestrel's graceful two-phase `WM_CLOSE` → fallback closer for Chrome/Edge/Brave, surfaced via a **Close Browser & Clean** button in **PC Health Check → Usage Traces** whenever browser traces are selected or skipped while a browser is open.

## [0.6.0] - 2026-12-15

### Added
- **Health Check Pro — Rich Network Diagnostics & Real-Time Speed Graph**:
  - Extended `NetworkHealthSummary` (`src-tauri/src/health/types.rs`, `win.rs`) using native Win32 `GetAdaptersAddresses` (`Win32_Networking_WinSock`) to inspect the active primary adapter: **Adapter Name**, **Connection Type** (Ethernet / Wi-Fi), **IPv4 Address**, **IPv6 Address**, **Subnet Mask**, **Default Gateway**, **DNS Servers**, and **Link Speed (Mbps)**.
  - Built `NetworkHealthCard` (`src/components/cleaner/NetworkHealthCard.tsx`) with a zero-dependency dual-series SVG real-time throughput sparkline (Upload ↑ / Download ↓ polled every 1s strictly while expanded) alongside the structured adapter details card and 1-click IPv4 copy.
- **Health Check Pro — Unused Apps (> 30 Days) → Deep Uninstaller Handoff**:
  - Added read-only unused-application detection (`src-tauri/src/health/unused.rs`, `win.rs`) cross-referencing `HKCU\...\Explorer\UserAssist` (ROT13 path decoding + 64-bit `FILETIME` timestamps), `C:\Windows\Prefetch\*.pf` timestamps (piggybacking elevated Prefetch mtimes from the existing Stage 3 `--elevated-cleaner-scan` worker with zero extra UAC prompts), and `InstallDate` against installed applications while excluding OS components, runtimes, drivers, and Kestrel itself.
  - Added an expandable **Apps Recommended for Uninstall** section in **PC Health Check** (`src/components/cleaner/HealthCheckTab.tsx`) where clicking **Uninstall** hands the exact app straight to **Kestrel Deep Uninstaller** (`Dashboard.tsx` → `UninstallerView.tsx`) and opens Step 1 confirmation (preserving full manual confirmation and Layer 1/2 safety protections).
- **Health Check Pro — Opt-In Usage Traces Cleanup (Unchecked by Default)**:
  - Added allowlisted privacy trace scanning & cleanup (`src-tauri/src/health/traces.rs`, `win.rs`, `clean_usage_traces` Tauri command) covering **System Usage Traces** (`Windows Recent Access`, `Windows Clipboard`, `Windows Event Trace Log *.etl > 15m`) and **Browser Usage Traces** (`Chrome / Edge History` & `Chrome / Edge Session`, with active-browser detection and clear locked-file error reporting instead of false success when Chrome/Edge is open).
  - Strictly **unchecked by default** in **PC Health Check** so users never accidentally wipe clipboard contents, recent files, or browser history; supports both standalone **Clean Selected Traces** and inclusion in **Optimize Selected** only when explicitly ticked.

## [0.5.6] - 2026-12-15

### Added
- **Automatic Admin Scan (UAC) for Deep Cleanup & PC Health Check**:
  - Added a one-shot, read-only elevated scan CLI worker (`--elevated-cleaner-scan`, `src-tauri/src/cleaner/mod.rs`, `win.rs`) strictly constrained to the static `ALLOWED_WINDOWS_SYSTEM_TARGETS` allowlist so Kestrel accurately measures protected Windows folders (`C:\Windows\Temp`, `C:\Windows\Prefetch`, `C:\Windows\Logs\CBS`, `C:\Windows\Minidump`, `Windows Defender Scan Logs`) without running any permanent background `SYSTEM` service or breaking Explorer drag-and-drop (UIPI).
  - Automatically triggers Admin Scan when starting **PC Health Check** (Stage 3: Space Cleanup) or entering the **Deep Cleanup** tab / clicking **Rescan**, reusing `Admin Verified` results across both tabs without prompting UAC twice, falling back silently to Zero-UAC scan if UAC is cancelled, and skipping UAC on post-clean/post-optimize refreshes.
  - Added clear `Admin Verified` badges in both **Health Check** and **Deep Cleanup**, plus `Protected folder` indicators when elevated read permission was declined.
- **Expanded Safe Cache & System Junk Coverage**:
  - Added **Spotify Microsoft Store (MSIX)** cache discovery (`Packages\SpotifyAB.SpotifyMusic_*\LocalCache\Spotify\Data|Storage`), **Windows Temporary Internet Cache (`INetCache`)**, **Microsoft Store Apps Temporary Cache** (`TempState` & `AC\INetCache`), **Google Drive Logs & Crash Cache**, and expanded Chromium (`BrowserMetrics`, `Media Cache`), Discord (`DawnGraphiteCache`, `Service Worker\CacheStorage`, `logs`), VS Code (`Dawn*`, `CachedProfilesData`), and Windows Error Reporting (`ReportQueue`) coverage.
  - Added allowlisted Windows System Junk targets: **Windows Prefetch (`*.pf` only)**, **Windows Servicing Logs (`CBS` `*.log`/`*.cab` > 15 min)**, **Windows Kernel Crash Minidumps (`*.dmp`)**, and **Windows Defender Scan Logs** (history logs only — never Quarantine or definitions).

### Improved
- **More Thorough Startup & Firewall Diagnostics in Health Check**:
  - Extended `list_startup_apps` (`src-tauri/src/health/win.rs`) to also inspect 32-bit machine startup entries (`HKLM\SOFTWARE\WOW6432Node\...\Run` & `StartupApproved\Run32`), and extended Windows Firewall status checks to cover `DomainProfile` alongside `StandardProfile` and `PublicProfile`.

## [0.5.5] - 2026-12-15

### Added
- **Dynamic Island Activity Mode Switcher (`Playing/DL · Tools · Shelf · Focus`)**:
  - Added a compact segmented tab switcher (`src/components/island/IslandActivityTabs.tsx`) directly beneath the drag handle whenever media playback or an active download is running, allowing 1-click access to **Capture**, **Shelf**, **Focus**, **Cleaner**, **Downloads**, and **Uninstaller** without pausing media or downloads.
  - Added smooth mouse-wheel cycling across `Playing/DL ↔ Tools ↔ Shelf ↔ Focus` (while preserving native vertical scrolling inside the File Shelf list) and hid redundant per-card `Shelf`/`Back` buttons while the switcher is shown; pure Idle mode stays completely clean with no extra bar.
- **Multiline Text Annotation in Kestrel Capture**:
  - Upgraded the inline Capture text editor (`src/components/capture/ScreenshotOverlay.tsx`) from single-line `<input>` to an auto-expanding `<textarea>` matching the canvas renderer's `1.25` line height: **`Enter`** (or `Shift+Enter`) inserts a new line with Vietnamese IME safety, while **`Ctrl+Enter`** or clicking outside commits the note.
- **Custom Kestrel Capture Right-Click Context Menu**:
  - Replaced WebView2's default browser image menu with a custom viewport-clamped `CaptureContextMenu` (`src/components/capture/CaptureContextMenu.tsx`) offering **Copy**, **Save**, **Save As…**, **Send to Shelf**, **Undo**, **Reselect Area**, **Select Full Screen**, and **Exit Capture**.

### Improved
- **Native Desktop WebView2 Hardening**:
  - Added global `installWebviewHardening` (`src/lib/webviewHardening.ts`) across Dynamic Island, Dashboard, and Capture windows to suppress default browser right-click menus (`Back`, `Refresh`, `Save as`, `Print`, `More tools`) while preserving native Cut/Copy/Paste inside text inputs, textareas, and active text selections, and blocking unintended browser shortcuts (`Ctrl+P`, `Ctrl+U`, `Ctrl+J`, `Ctrl+S` outside Capture, `Alt+←/→`, `F7`, and `F5`/`Ctrl+R` in release builds).

## [0.5.4] - 2026-12-15

### Fixed
- **Prevented Dynamic Island from Appearing in or Over Kestrel Capture Screenshots**:
  - Added an atomic `capture_hidden` state guard (`src-tauri/src/state.rs`, `src-tauri/src/island.rs`) that pauses `spawn_fullscreen_watcher` (`ensure_island_topmost`), `set_island_mode`, and `spawn_cursor_interaction_watcher` throughout an active Kestrel Capture session so Dynamic Island never pops back on top of the capture overlay.
  - Applied synchronous Win32 DWM exclusion (`SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE)` + `ShowWindow(SW_HIDE)` + dual `DwmFlush()`) on the main UI thread before `BitBlt` (`src-tauri/src/capture/win.rs`, `src-tauri/src/capture/mod.rs`), with clean `WDA_NONE` and Island visibility restoration once capture completes or is canceled.

## [0.5.3] - 2026-12-14

### Fixed
- **Fixed Inline Text Annotation Input in Kestrel Capture**:
  - Prevented canvas `mousedown` focus stealing (`event.preventDefault()`), added a 180ms mouseup blur guard, isolated input `onMouseDown`/`onKeyDown` from single-key tool shortcuts, enabled `select-text`, and guarded `Enter` with `!isComposing` for seamless Vietnamese IME (UniKey) typing.

### Improved
- **Silky 144 FPS Selection & Drawing in Kestrel Capture**:
  - Refactored `ScreenshotOverlay.tsx` into a two-layer GPU-composited architecture: a static frozen `<img>` base layer (zero redraws during drag) underneath an overlay `<canvas>` sized once per viewport (eliminating per-pixel VRAM texture reallocation).
  - Switched selection dragging, resizing, and live annotation strokes to imperative `requestAnimationFrame` painting with 4-strip scrim rectangles and direct `W × H` badge updates (zero React re-renders per mouse move), temporarily hiding floating toolbars during active selection drags.

## [0.5.2] - 2026-12-14

### Fixed
- **Eliminated 1–2s Black Flash When Launching Kestrel Capture**:
  - Kept the lazy `screenshot` overlay hidden (`prepare_capture_overlay_bounds` with `SWP_NOACTIVATE`) while WebView2 initializes and paints the frozen desktop frame, revealing it atomically via `reveal_capture_overlay()` only after the first painted `<canvas>` frame (`requestAnimationFrame`), with a 3-second safety fallback.
  - Injected `window.__KESTREL_CAPTURE_META__` directly in `initialization_script` and prioritized zero-copy loopback `<img>` streaming into WebView2's native C++ BMP decoder (with binary IPC `get_capture_frame_bytes` fallback) to eliminate multi-megabyte JS heap copies and make capture appear seamlessly in a single frame.

## [0.5.1] - 2026-12-14

### Fixed
- **Fixed Black Screen on Kestrel Capture Overlay (Windows Production Build)**:
  - Updated `src-tauri/tauri.conf.json` Content Security Policy (`img-src 'self' data: blob: http://127.0.0.1:*; connect-src 'self' http://127.0.0.1:* ws://127.0.0.1:*;`) which previously blocked the `screenshot` WebView from loading the captured desktop frame.
  - Added direct binary Tauri IPC transfer (`get_capture_frame_bytes` returning `tauri::ipc::Response` → `Blob` object URL) as the primary frame loader in `ScreenshotOverlay.tsx` for zero-CORS, zero-network-dependency rendering.
  - Forced opaque alpha (`255`) on every pixel in `encode_bgra_to_bmp` (`src-tauri/src/capture/bmp.rs`) to prevent Win32 GDI `BitBlt`'s `0x00` alpha byte from rendering transparent/black under Chromium's BMP decoder.

### Added
- **Keyboard Shortcuts Reference & Quick Modal**:
  - Added `ShortcutsCheatsheet` and `ShortcutsModal` (`src/components/ShortcutsCheatsheet.tsx`) listing every hotkey across Global Desktop (`Alt+K`, `Alt+S` / custom capture shortcut), Dynamic Island & File Shelf (`Ctrl+V`, `Esc`), Kestrel Capture (`Ctrl+A`, `Ctrl+C`, `Ctrl+S`, `Ctrl+Shift+S`, `Ctrl+Z`/`Ctrl+Y`, single-key tools `V/P/A/R/H/B/T`), and Dashboard (`?`, `Ctrl+,`).
  - Accessible both inside **Settings → Keyboard Shortcuts Reference** and from anywhere in Dashboard via the new **Keyboard** button in the TitleBar (or pressing `?`).

### Improved
- **Breathable Dynamic Island Idle Card Layout**:
  - Redesigned `IslandIdleCard.tsx` with a single-line non-wrapping clock/date header (only `Pin` on the right), a balanced 4-pill **Quick Tools** bar (**Capture**, **Shelf**, **Focus**, **Cleaner**), compact **Downloads** & **Uninstaller** launchers, and unified expanded width (`404px`) matching File Shelf so switching tabs never jumps horizontally.

## [0.5.0] - 2026-12-14

### Added
- **Kestrel Capture — Lightshot-Style Screen Capture & Annotation Suite**:
  - **Instant Multi-Monitor Freeze Frame (~20ms) & Lazy WebView**: Added `src-tauri/src/capture/` (`win.rs` using Win32 GDI `BitBlt(SRCCOPY | CAPTUREBLT)` across the full Virtual Screen + `mock.rs` for Linux dev/CI). Temporarily hides Dynamic Island before freezing the frame, streams an uncompressed 32-bit BMP (`bmp.rs`) via the authenticated local bridge (`/api/v1/capture/frame`) in <10ms, and completely destroys the `screenshot` WebView & frame buffer upon completion to reclaim 100% RAM.
  - **Full Annotation & Redaction Toolkit**: Added `ScreenshotOverlay.tsx`, `CaptureToolbar.tsx`, and `renderer.ts` with interactive region selection, `W × H` native-resolution readout, 8 corner/edge resize handles, **Move/Resize**, **Freehand Pen**, **Arrow**, **Rectangle**, **Highlighter**, **Mosaic Blur** (pixelation redaction for passwords & sensitive info), **Inline Text**, 7 ink colors, 3 stroke/font sizes (`S / M / L`), and full **Undo / Redo** (`Ctrl+Z` / `Ctrl+Y`).
  - **One-Click Copy, Quick Save, Save As & File Shelf Drop**:
    - **Copy (`Ctrl+C` / `Enter` / double-click)**: writes both `CF_DIB` and registered `"PNG"` formats simultaneously to the Windows Clipboard for crisp pasting into Zalo, Discord, Word, Chrome, and Figma.
    - **Quick Save (`Ctrl+S`) & Save As (`Ctrl+Shift+S`)**: saves directly to `Pictures/Kestrel Screenshots/Kestrel_YYYYMMDD_HHMMSS.png` (customizable in Settings) or via native Save As dialog.
    - **Send to File Shelf**: drops the annotated capture straight into Dynamic Island's File Shelf for instant drag-out or WebP/JPG compression.
  - **Global Hotkey, Dynamic Island Button & Settings**: Added `Alt+S` default capture shortcut (switchable to `Ctrl+Shift+S` or `PrintScreen` in **Settings**), a **Camera** quick button on Dynamic Island (`IslandIdleCard`), a System Tray **"Capture Screenshot"** entry, and a customizable quick-save folder.

## [0.4.5] - 2026-12-14

### Fixed
- **Eliminated Downward Jump When Dropping Floating Island Near Top Edge**:
  - Updated `IslandPosition::sanitized()` (`src-tauri/src/settings.rs`) and `snap_position_from_window_rect` (`src-tauri/src/island.rs`) so `Floating` positions permit full `0..=1000` vertical anchor precision instead of clamping to `60..=940` (which previously pushed near-top floating drops ~65–90px downward).
  - Widened magnetic edge snap thresholds (`84px` side edge, `160px` top-center) and automatically unpinned the Island on drag release (`Island.tsx`) so moving the cursor away after snapping immediately collapses into the vertical Side Notch.

## [0.4.4] - 2026-12-14

### Added
- **Live Magnetic Ghost Snap Preview Overlay**:
  - Added a zero-WebView2-RAM native Win32 layered Ghost Snap Preview (`src-tauri/src/platform/win.rs` & `render_snap_ghost_bgra`) that renders an anti-aliased Sky Blue (`#8DB9F0`) rounded capsule right along the Left Edge, Right Edge, or Top Center whenever you drag Dynamic Island into a magnetic snap zone (tracking vertical position smoothly along left/right edges).
  - Added live directional snap badges (`← Snap Left Notch`, `Snap Right Notch →`, `↑ Snap Top Center`, `Drop to Float`) and glowing side-edge accents directly on the dragged Island card via `island:drag-preview`.

### Fixed
- **Fixed Dynamic Island Freezing / Locking Click-Through After Dragging on Windows**:
  - Replaced Tauri's asynchronous `startDragging()` call (which resolved before Windows finished `WM_NCLBUTTONDOWN`, causing `finish_island_drag` to run prematurely and leaving the 80ms click-through watcher checking stale `TopCenter` coordinates) with a dedicated 120Hz Rust cursor-tracking drag loop (`start_island_drag`, `GetCursorPos` + `GetAsyncKeyState(VK_LBUTTON)`) that cleanly snaps, clamps within monitor bounds, persists `settings.json`, and unlocks interaction the exact millisecond the mouse button is released.
  - Hardened the 80ms click-through watcher (`is_cursor_in_window_pill_rect`) to check against the Island window's actual live `outer_position()` and `outer_size()` so the Island can never become click-through/unresponsive.
  - Fixed a TypeScript strict-check mismatch in `IslandSideNotch.tsx` for active Focus Timer detection.

## [0.4.3] - 2026-12-14

### Added
- **Movable Dynamic Island with Magnetic Side Notch & One-Click Re-center**:
  - Added a dedicated top grip handle (`DotsSix`) on the expanded Dynamic Island (and bottom grip on Side Notch) powered by native window dragging (`begin_island_drag` → `startDragging` → `finish_island_drag`) so moving the Island never conflicts with File Shelf drags or clicks.
  - Added magnetic edge snapping (`src-tauri/src/island.rs`) with persistent anchor ratios (`settings.json`): releasing near the left or right screen edge transforms the collapsed Island into a sleek vertical **Side Notch** (`IslandSideNotch.tsx`) showing stacked clock digits, vertical download ring, spinning vinyl + equalizer, vertical Focus countdown, or Shelf badge, and smoothly expands cards inward (left edge expands right; right edge expands left; lower floating pills expand upward).
  - Updated transparent click-through hit-testing and Auto-hide peek strips to adapt dynamically to the active dock edge (`Top`, `Left`, `Right`, `Floating`).
  - Added one-click **Center** re-center button directly on the Island when off-center, **Reset Island Position (Center)** in the System Tray menu, and **Dynamic Island dock position** (`Top Center` / `Left Notch` / `Right Notch` / `Reset`) in **Settings**.
- **Dynamic Island Light & Dark Theme Support**:
  - Built a dedicated `--island-*` semantic surface token palette in `src/index.css` covering both **Twilight Air (Light)** frosted lavender-white glass (`#F7F6FD/96`, `#1E1D3A` ink, WCAG AA Sky `#2A5EA8` & Sunset `#9E4A2B` accents) and **Midnight Twilight (Dark)** across `Island.tsx`, all Island cards, `IslandSideNotch`, `IslandShelfView`, `SystemGlanceStrip`, `ProgressRing`, `AudioVisualizer`, and `ChunkProgressBar`.
  - Added real-time `app:theme-changed` synchronization from Rust plus a **Dynamic Island theme** selector in **Settings** (`Follow App`, `Always Light`, `Always Dark`).

## [0.4.2] - 2026-12-14

### Added
- **Dynamic Island Focus / Pomodoro Timer Mini**:
  - Added a drift-free wall-clock Focus & Break timer (`src/hooks/useFocusTimer.ts` & `src/components/island/IslandFocusCard.tsx`) right inside Dynamic Island with 4 quick presets (**`15m`**, **`25m`**, **`45m`**, **`5m Break`**), Start / Pause / Resume / Reset / Switch Phase controls, daily completed-session counter, and a gentle Web Audio dual-chime completion alert.
  - Displays a live `ProgressRing` + countdown pill (`Focus 24:18` / `Break 04:42`) on the compact Dynamic Island while running or paused, and automatically opens the Focus card on hover for instant control.

### Removed
- **Retired Redundant Clipboard History Module**:
  - Removed the background clipboard polling watcher (`src-tauri/src/clipboard/`), `Alt+V` global shortcut, `IslandClipboardView`, and the `miniz_oxide` crate to reduce idle RAM/disk footprint and keep Dynamic Island uncluttered (Windows `Win+V` handles everyday clipboard history natively, while **File Shelf** continues supporting `Ctrl+V` paste for screenshots and text snippets).

## [0.4.1] - 2026-12-14

### Improved
- **Dynamic Island Completed-Download Actions (`Open File` & `Open Folder`)**:
  - Added a dedicated `IslandCompletedCard` view inside the expanded Dynamic Island whenever a download finishes — hovering over the `Done: <filename>` pill now pauses the auto-dismiss timer (6.5s default, 1.8s after mouse leave) and presents file type, size, saved category subfolder, and one-click **Open File** and **Open Folder** buttons instead of collapsing into the generic clock view.
  - Added compact **Open File** and **Open Folder** icon buttons directly on the `Done:` pill for instant one-click access.
- **Direct Dashboard Access While Media Is Playing**:
  - Added an **Open Downloads Dashboard** (`SquaresFour`) button to `IslandMediaCard` alongside the relabeled **Save** button (for downloading the active video/audio stream) and **Uninstaller** button, so you can open the Downloads manager anytime while Spotify/YouTube is playing.

## [0.4.0] - 2026-12-14

### Added
- **Guided One-Click PC Health Check (Cleaner → Health Check)**:
  - Added a dedicated `src-tauri/src/health/` backend module (`win.rs` for Windows 10/11 + `mock.rs` for Linux dev/test) executing a 6-stage guided system check with live `health:progress` events and mid-scan **Cancel** support:
    1. **PC & Memory Health**: checks physical RAM pressure (recommends selective PC Boost when ≥ 75%), system drive free space, Windows version/uptime (`GetTickCount64`), and pending Windows Update/CBS reboots.
    2. **Network Check**: probes DNS resolution, TCP latency (`1.1.1.1` / `8.8.8.8`), and active Windows System Proxy status, with an optional silent **Flush DNS Cache** (`ipconfig /flushdns` with `CREATE_NO_WINDOW`).
    3. **Space Cleanup**: integrates Kestrel's dry-run `scan_deep_cleanup` engine to report safe reclaimable caches and temp files.
    4. **Startup Apps Manager (Reversible)**: enumerates `HKCU\...\Run` and `HKLM\...\Run` alongside Windows Task Manager's `StartupApproved\Run` binary flags, classifies `High` / `Medium` / `Low` boot impact, protects core Windows security/driver entries and Kestrel itself, and lets users toggle startup apps off or back on reversibly without ever deleting original registry keys (always unchecked by default).
    5. **Broken Shortcuts**: reuses Kestrel's Desktop & Start Menu broken `.lnk` scanner and safely moves dead shortcuts to the Recycle Bin.
    6. **Windows Security (Read-Only)**: checks Windows Defender real-time protection and Firewall status with a direct shortcut to open Windows Security (`windowsdefender://`), never mutating security settings.
  - Added `HealthCheckHero.tsx` (custom Twilight Light / Midnight Dark isometric hardware vector illustration with Framer Motion scan sweep and live floating status callout pills) and `HealthCheckTab.tsx` (idle screen, live 6-step scanning progress list, radial `0–100` Health Score summary, and 1-click **Optimize Selected** confirmation workbench) as the first sub-tab inside **Cleaner**.
- **IDM-Style Automatic Download Folder Categorization**:
  - Automatically routes downloaded files into clean category subfolders (`Compressed`, `Programs`, `Documents`, `Music`, `Video`, `Images`, and `Other` for unrecognized extensions) inside your configured Downloads directory (created lazily on demand). `yt-dlp` video downloads save into `Video` and Audio-Only MP3 downloads save into `Music`.
  - Previews the exact destination subfolder live on Dynamic Island's Quick Download Card and in the Dashboard Download Options modal, with a persistent **Auto-sort downloads into category folders (IDM style)** toggle under **Settings → Downloads & Media** (enabled by default).

## [0.3.9] - 2026-12-12

### Fixed
- **Eliminate Intermittent Empty-Queue & Transfer Inspector Flicker Under Heavy Downloads**:
  - Replaced `aria2c`'s 3 separate RPC roundtrips (`tellActive`, `tellWaiting`, `tellStopped`) with a single atomic `system.multicall` batch in `src-tauri/src/download/aria2.rs` (3× lower RPC contention on single-threaded `aria2c`, 8s timeout with keep-alive pooling, and strict fault rejection).
  - Preserved last-known `aria2c` transfers and per-stream server telemetry (`last_aria2_items`, `last_aria2_servers`) in `src-tauri/src/download/manager.rs` across transient disk-flush/Defender RPC hiccups so active transfers never vanish into *"No transfers in queue"* or drop the poller to 5s idle sleep.
  - Switched `src/components/DownloadTransferInspector.tsx` from overlapping `setInterval` polls to a non-overlapping `setTimeout` chain with transient miss smoothing so the **Active Connections** grid stays rock-steady, and guarded `src/components/Dashboard.tsx`'s initial `getDownloadsSnapshot()` call from overwriting newer live `downloads:progress` events.

## [0.3.8] - 2026-12-12

### Added
- **Refresh Expired Download URL (IDM-Style Seamless Resume)**:
  - Added `refresh_download_url`, `arm_download_url_refresh`, and `cancel_download_url_refresh` in the Rust download engine (`src-tauri/src/download/`). When a signed URL (Google Drive, OneDrive, Fshare, CDN links) expires mid-transfer (`403`/`410`), Kestrel preserves the existing partial file and `.aria2` control map on disk (`--continue=true`, `--auto-file-renaming=false`) and resumes right where it left off with a fresh URL and cookies.
  - Added the **Refresh Expired URL** modal in Dashboard Downloads (accessible directly on failed transfers or from any incomplete item's right-click menu), supporting both pasting a new link directly and clicking **Listen from Chrome** so re-clicking Download on the source page automatically captures the fresh URL & cookies via Chrome Extension.
- **HLS (`.m3u8`) / DASH (`.mpd`) & Progressive Video Sniffer in Chrome Extension**:
  - Upgraded Kestrel Download Bridge (`extension/`) to passively detect HLS (`.m3u8`), DASH (`.mpd`), and progressive video streams (`>= 512 KB`, filtering out `.ts`/`.m4s` chunks and YouTube `googlevideo` splits) on any non-DRM webpage using the existing `webRequest` listener (zero extra Chrome permissions).
  - Displays a live detected-video count badge on the Chrome toolbar icon and a **Detected Videos** section inside the Extension popup with format pills (`HLS`, `DASH`, `MP4`), quality/size tags, and one-click download handoff (passing `Referer` and `Cookies` to Dynamic Island).
  - Updated Rust download routing (`routing.rs` & `ytdlp.rs`) to automatically route `.m3u8` / `.mpd` manifests to `yt-dlp` + `FFmpeg` with `--concurrent-fragments 8` for fast parallel segment downloading and automatic `.mp4` output naming.
- **Gigabit `aria2c` Tuning & Live Max Parallel Connections Setting**:
  - Enabled `--disk-cache=64M` and increased `--min-split-size` (`-k`) from `1M` to `4M` to eliminate NTFS/Defender write stalls and reduce tiny HTTP Range churn on multi-GB downloads over Gigabit fiber.
  - Added a persistent **Max parallel connections (`4` / `8` / `16`)** selector under **Settings → Downloads & Media** that pushes updates live to the running `aria2c` RPC daemon (`aria2.changeGlobalOption`) without restarting Kestrel.

## [0.3.7] - 2026-12-12

### Fixed
- **Direct-File Download Options Modal (`.zip` / `.exe` / Google Drive)**: Passed `engine` and `fileSizeBytes` through `DownloadPrefill` so clicking **Options** on Dynamic Island for direct `aria2c` files (such as Google Drive `.zip` archives) hides the YouTube/TikTok video quality presets (`4K / 1080p / MP3`), displays the matching file-type icon and `aria2c · Up to 16 parallel streams` summary, and pre-fills the **Save as filename** input directly.
- **Midnight Dark Error-Token Drift in Cleaner**: Replaced hardcoded Tailwind `rose-500` / `dark:text-rose-300` classes in `CleanerView` and `DeepCleanupTab` with Kestrel's `[data-theme]`-aware `status-error` semantic tokens so failure alerts maintain crisp contrast in both Twilight Light and Midnight Dark.

### Changed
- **Phosphor Icons Migration (`@phosphor-icons/react`) & Extension Offline `Be Vietnam Pro`**:
  - Replaced `lucide-react` across all desktop UI components with **Phosphor Icons** (`@phosphor-icons/react`, MIT) using a restrained semantic weight system (`regular` baseline, `duotone` for active `NavRail` items, `FileTypeBadge` thumbnails, Cleaner Health Strip, Theme cards & Island hero badges, and `fill` for media playback controls, pinned states, Boost, and status checkmarks), and updated the Chrome Extension Sun/Moon theme SVGs to match Phosphor duotone paths.
  - Bundled self-hosted `Be Vietnam Pro` `.woff2` font subsets (`400`/`500`/`600`/`700`, Vietnamese + Latin) directly inside `extension/fonts/` with `@font-face` rules in `extension/popup.css` so the Chrome Extension renders identically to the desktop app even on Windows PCs without the font installed.
- **Impeccable UI Polish & AI-Slop Cleanup**:
  - Normalized 39 off-ramp `10px`/`10.5px` micro-font classes across 14 components (`Cleaner`, `DownloadTransferInspector`, `Uninstaller`, `BrokenShortcutsPanel`, `IslandShelfView`, `IslandClipboardView`, `SystemGlanceStrip`, and Island cards) up to `DESIGN.md`'s readable type ramp (`0` findings on `impeccable detect`).
  - Unified the `Downloads` workbench header with `Cleaner`, `Uninstaller`, and `Settings` (removing the uppercase eyebrow kicker), merged `CleanerView`'s floating RAM/Drive cards into one hairline-divided Health Strip, consolidated `DeepCleanupTab`'s stacked category cards into a single structured workbench container, flattened nested boxes inside `DownloadTransferInspector`, removed redundant decorative swatch dots in `SettingsView`, and added themed `::selection` styling in `src/index.css`.

## [0.3.6] - 2026-12-12

### Added
- **IDM-Style Transfer Progress, Segmented Chunk Map & Connection Inspector**:
  - Extended `aria2c` RPC polling to decode live `bitfield`, `numPieces`, `pieceLength`, and integrity verification states into a 32-segment chunk map (`ChunkProgressBar`) shown right on every transfer row in the Dashboard and on Dynamic Island's Active Download card.
  - Added on-demand `get_download_details` (backed by `aria2.getServers`) and an inline **Transfer Details** inspector in Dashboard Downloads displaying live active streams (`X / 16 streams active`), exact completed pieces (`completed / total · piece size`), direct-offset assembly status (*0s rebuild wait*), and the live per-connection worker table (`#1..#16` with individual speeds and mirror hosts — polled only while expanded).
  - Added live `yt-dlp` pipeline phase tracking (`1. Video Stream` → `2. Audio Stream` → `3. FFmpeg Merge`) with animated merging status on both Dashboard and Dynamic Island.

### Fixed
- **Clean Extension Error Log (`Invalid downloadId`)**: Prevented `extension/background.js` from invoking `suggest()` after `chrome.downloads.cancel()` and `chrome.downloads.erase()` have already removed the intercepted download from Chrome's DownloadManager, and cleanly consumed `chrome.runtime.lastError` in `contextMenus` callbacks and `popup.js` badge refresh messages so `chrome://extensions` stays error-free.

## [0.3.5] - 2026-12-12

### Added
- **IDM-Grade Web App `blob:` Download Tracer (`webRequest` Sniffer)**: Upgraded Kestrel Download Bridge (`extension/`) to passively observe `chrome.webRequest.onHeadersReceived` into an in-memory + `chrome.storage.session` ring buffer. When modern web apps (such as Microsoft Store web installers like `Spotify - Music and Podcasts Installer.exe`, SharePoint, or SPA download buttons) fetch a file via JS and trigger a `blob:` download, Kestrel automatically traces it back to the original upstream HTTP(S) URL (by filename, `Content-Length`, and origin) and opens the Quick Download Card on Dynamic Island, while safely leaving genuinely offline-generated blobs (e.g. canvas exports) to Chrome.
- **MIME-Type Detection, Expanded Installer Extensions & IDM Strict Mode**: Added MIME-type matching (`application/x-msdownload`, `application/vnd.microsoft.portable-executable`, `application/x-msi`, `application/octet-stream`, archives, PDFs, `video/*`, `audio/*`), expanded installer/package/document extensions (`.msixbundle`, `.appx`, `.cab`, `.vsix`, `.docx`, `.xlsx`, `.torrent`, ...), and added a **"Catch ALL downloads (IDM mode)"** toggle in the extension popup.
- **Live Toolbar Status Badge & Full Diagnostic Feedback**: Added a live status badge on the Chrome toolbar `K` icon (`!` red for missing/invalid token, `OFF` slate when Kestrel desktop is closed, `II` amber when paused, brief green `✓` flash on intercept) and clear skip/fallback reasons in the popup.

### Fixed
- **0ms Pause for Small/Fast Installers & Chrome PNA/LNA Compatibility**: Cached extension settings in RAM so `chrome.downloads.pause()` fires synchronously at `0ms` inside `onDeterminingFilename` before fast sub-1 MB installers finish writing to disk, and added `Access-Control-Allow-Private-Network: true` to Kestrel's local bridge server (`src-tauri/src/download/server.rs`) plus `http://localhost/*` host permission for modern Chrome Local Network Access preflights.

## [0.3.4] - 2026-12-11

### Fixed
- **Prevent Deep Cleaner from Breaking Manifest V3 Chrome/Edge/Brave Extensions**: Removed `Service Worker\ScriptCache` from Chromium profile cleanup in `src-tauri/src/cleaner/rules.rs` (keeping `Cache\Cache_Data`, `Code Cache`, `GPUCache`, `Dawn*`, `GrShaderCache`, and `Service Worker\CacheStorage` intact). Because Chromium indexes installed MV3 extension service workers (`background.js`) in `Service Worker\Database` pointing to `Service Worker\ScriptCache`, wiping `ScriptCache` previously caused `"Failed to load the script unexpectedly"` errors after running `Close & Clean`.

## [0.3.3] - 2026-12-11

### Changed
- **Graceful Two-Phase `"Close & Clean"` Shutdown (`WM_CLOSE` → Fallback `TerminateProcess`)**: Upgraded `close_and_clean_target` in `src-tauri/src/cleaner/win.rs` to first post `WM_CLOSE` to all top-level windows of the target app and wait up to 2 seconds so browsers (Chrome / Edge / Brave) save sessions cleanly (preventing *"Chrome didn't shut down correctly"* restore prompts) and editors (VS Code) flush hot-exit drafts, falling back to `TerminateProcess` only for straggler background/helper processes still holding cache locks.

### Fixed
- **Drag & Drop Browser Links, Images, and Text onto Dynamic Island on Windows**: Replaced Tauri/WebView2's `CF_HDROP`-only drop handler on the Island window with a Unified Win32 OLE `IDropTarget` (`src-tauri/src/island_drop/`) covering the Island HWND and its WebView2 child windows. Dragging a **link or image** from Chrome/Edge/Firefox no longer shows a 🚫 blocked cursor — it smoothly expands Dynamic Island into a drop zone and opens the **Quick Download Card** upon release, while dragging **selected text** parks a snippet in **File Shelf** and dragging **Explorer files/folders** continues to open File Shelf with full local paths (skipping internal File Shelf drag-out).

## [0.3.2] - 2026-12-11

### Added
- **Multi-Profile Chromium & Service Worker / Shader Cache Sweep**: Upgraded Chrome, Edge, and Brave cleanup to automatically discover every browser profile (`Default`, `Profile *`, `Guest Profile`, `System Profile`) and clean `Cache\Cache_Data`, `Code Cache`, `GPUCache`, `DawnCache`, `Service Worker\CacheStorage`, `Service Worker\ScriptCache`, `GrShaderCache`, `GraphiteDawnCache`, and `Crashpad\reports` while strictly preserving Cookies, Login Data, History, and Bookmarks.
- **In-Use Apps `"Close & Clean"` Workflow**: Detects when target apps (`chrome.exe`, `msedge.exe`, `brave.exe`, `discord.exe`, `code.exe`, `spotify.exe`, `zalo.exe`) are currently running and locking cache files, surfacing a dedicated **In-Use Apps** card with reclaimable size and a 1-click **`Close & Clean`** button per app (only closes an app when explicitly clicked).
- **GPU Shader, Explorer Thumbnail, Cryptnet & Extra Electron Caches**: Added NVIDIA / AMD / Intel GPU Driver Shader Caches, Windows Explorer Thumbnail Cache (`thumbcache_*.db` / `iconcache_*.db` only), Windows Network Certificate Cache (`LocalLow\Microsoft\CryptnetUrlCache`), plus extra VS Code (`CachedExtensionVSIXs`, `logs`, `Service Worker\CacheStorage`, `Crashpad`) and Discord (`DawnCache`, `DawnWebGPUCache`, `Crashpad`) cache paths.

## [0.3.1] - 2026-12-11

### Added
- **Live Per-Target Deep Cleanup Progress**: Streams `cleaner:progress` events from Rust during Deep Cleanup so Dashboard displays a live progress bar, current target (`Cleaning Google Chrome Cache (3/8)...` or `Elevating: Windows System Junk`), real-time freed bytes / deleted files counters, and per-row status pills (**Cleaning...**, **Cleaned**, **Queued**).
- **Always-Available System Glance & `⚡ Boost` Strip on Dynamic Island**: Added `SystemGlanceStrip` (CPU %, RAM %, Network ↓/↑, and one-tap **⚡ Boost**) to both the expanded **Now Playing** media card and **Active Download** card so PC Boost stays accessible even while watching videos or downloading files.

### Fixed
- **Animated Audio Equalizer & Livestream Wave on Now Playing**: Fixed the 5 equalizer bars freezing flat at 100% height (`|||||`) on Windows PCs with desktop animation effects disabled (`prefers-reduced-motion: reduce`), switched to center-origin glowing harmonic bars, and added a live pulsing indicator + animated gradient shimmer track for livestreams and web videos without duration metadata.

## [0.3.0] - 2026-12-11

### Added
- **Zero-UAC PC Boost (Selective RAM Trim & Safe Temp Cleanup)**: Added one-tap **⚡ Boost** right inside Dynamic Island's `SystemGlanceStrip` (highlighting in Sunset Peach `#F5B69E` when RAM ≥ 85% and displaying a calm *"Freed X RAM · Y temp"* toast) and a **Boost Now** action in the Dashboard. Uses Win32 `K32EmptyWorkingSet` selectively on background user processes > 80 MB while skipping the active foreground window, active SMTC audio/video players, and core Windows/Kestrel processes, plus safe temp cleanup (`%TEMP%`, `%LocalAppData%\CrashDumps`) with a 15-minute age guard and locked-file skip.
- **Opt-In Smart Boost (Background RAM Optimizer)**: Added **Smart Boost** in **Settings** (disabled by default, configurable `80%` / `85%` / `90%` RAM threshold, 30-minute cooldown, and automatic pause whenever fullscreen games or videos are detected).
- **Dashboard `Cleaner` Tab (Deep Cleanup · Dev Projects · Large Files)**:
  - **System Health Strip**: Live horizontal **Memory (RAM)** and **System Drive (`C:`)** usage bars via Win32 `GlobalMemoryStatusEx` and `GetDiskFreeSpaceExW`.
  - **Deep Cleanup (Dry-Run Preview)**: Scans and directly reclaims space across **Safe Temp**, **App & Browser Caches** (Chrome, Edge, Brave, Discord, VS Code, Spotify, Zalo — strictly web/GPU cache subdirectories, never touching Cookies, Logins, or History), **Windows System Junk** (`C:\Windows\Temp`, `SoftwareDistribution\Download`, Delivery Optimization, WER) via a strictly static allowlisted `--elevated-cleaner` on-demand UAC helper that preserves Uninstaller's `C:\Windows` blocklist, **Global Dev Caches** (`pnpm`, `npm`, `pip`, `cargo`, `nuget`, `gradle`), and **Windows Recycle Bin**.
  - **Dev Projects Scanner**: Lets developers pick workspace roots and filter stale `target/` (verified beside `Cargo.toml`) and `node_modules/` / `.next/` / `dist/` (verified beside `package.json`) by age (`Any` / `7+` / `14+` / `30+ days`), always moving selected folders safely to the **Recycle Bin**.
  - **Large Files Finder**: Scans `Downloads`, `Desktop`, `Documents`, and `Videos` for files ≥ `100` / `200` / `500 MB` with **Reveal in File Explorer** and safe **Move to Recycle Bin**.
- **Auto-Detect Broken MSI & Force Uninstall (WinGet `%TEMP%` MSI Fix)**:
  - Automatically rewrites `MsiExec.exe /I{GUID}` (Modify/Repair) into `/X{GUID}` (direct Uninstall) so MSI apps stop demanding deleted source files unnecessarily.
  - Pre-flight MSI health check detects missing cached `LocalPackage` or deleted `%TEMP%\WinGet` `InstallSource`/`LastUsedSource` right in Step 1 and surfaces a 1-click **Force Uninstall & Scan** button (still respecting Process Close + System Restore Point).
  - Reactive auto-detect catches broken MSI exit codes (`1612`/`1602`/`1603`/`1605`) and automatically launches a safe dry-run scan covering the stuck leaf `Uninstall\{GUID}` key, its Windows Installer product registration key (`Installer\Products\<32-HEX-PackedGUID>`), and leftover install folders — with automatic `.reg` backup, Recycle Bin soft-delete, and on-demand UAC.

### Fixed
- **Reliable Windows Media (SMTC) Detection Across PCs**: Initialized COM/WinRT MTA (`CoInitializeEx(COINIT_MULTITHREADED)`) safely on SMTC worker threads, cached the session manager with automatic recovery, accepted `Changing` playback states and active `Playing` sessions with missing title/artist metadata (`"Now Playing"` fallback), and added display labels for Brave, Cốc Cốc, Opera, PotPlayer, mpv, TIDAL, foobar2000, and Windows Media Player.
- **Prevented False Dynamic Island Auto-Hiding on Windows**: Updated fullscreen detection to ignore normal maximized framed windows (`IsZoomed` + `WS_CAPTION`/`WS_THICKFRAME`, fixing false hides when Windows *"Auto-hide taskbar"* is enabled), ignore fullscreen apps on other monitors, skip DWM-cloaked / Windows 11 shell overlays (`MultitaskingViewFrame`, `XamlExplorerHostIslandWindow`, `Windows.UI.Core.CoreWindow`), and periodically re-assert `HWND_TOPMOST` with `SW_SHOWNOACTIVATE` so `Win+D` or sleep/wake never hides or buries the Island.

## [0.2.1] - 2026-12-11

### Changed
- **Real Zlib/DEFLATE PNG Compression for Clipboard Screenshots**: Upgraded Kestrel's clipboard PNG codec (`src-tauri/src/clipboard/png_codec.rs`) to PNG Sub filtering + `miniz_oxide` DEFLATE level 6, shrinking captured 1080p screenshots from ~8 MB raw down to ~150–400 KB with lossless round-trip `CF_DIB` restore and zero new transitive crates.
- **Modularized Dynamic Island & Deep Uninstaller Frontend**: Split `Island.tsx` and `UninstallerView.tsx` into focused sub-components under `src/components/island/` and `src/components/uninstaller/` while preserving identical UI/UX behavior and deduplicating `.reg` backup paths in cleanup reports.

## [0.2.0] - 2026-12-11

### Added
- **Dynamic Island File Shelf (Dropover / Alcove style)**: Drag files or folders from File Explorer onto the top-edge Dynamic Island (or paste screenshots and text snippets with `Ctrl+V` while expanded) to park them temporarily, then drag single items or **Drag All** straight back out into Zalo, Discord, Gmail, Chrome, or Explorer via native Win32 OLE `DoDragDrop` (`CF_HDROP`) — plus 1-click **Copy to Clipboard**.
- **Quick Convert & Compress on Drop**: Contextual one-click actions directly inside the File Shelf powered by Kestrel's managed FFmpeg and native Windows `tar.exe` — **Compress Video** (720p H.264/AAC `+faststart` for Zalo/Discord), **Extract MP3**, **→ WebP**, **→ JPG**, and **Compress ZIP** — saving cleanly beside source files with live progress and placing outputs straight onto the Shelf ready to drag out.
- **System Glance Telemetry Strip**: Ultra-compact real-time **CPU %**, **RAM %**, and **Network ↓/↑ throughput** bar inside the expanded Dynamic Island powered by lightweight native Win32 APIs (`GetSystemTimes`, `GlobalMemoryStatusEx`, `GetIfTable2`), polling only while expanded for 0% idle overhead.
- **Chrome Extension Right-Click `"Download with Kestrel"`**: Added `"Download with Kestrel"` context menus for any link, image, video, or audio element (plus `"Download Page Video with Kestrel"` on web pages and automatic `blob:` video fallback to `pageUrl` for `yt-dlp`), routing straight into Dynamic Island's quick confirmation card with live browser cookies and referer.
- **Microsoft Store (`Appx`) Uninstaller & Broken Shortcut Cleaner**: Added 3 clean sub-tabs under **Deep Uninstaller** (**Desktop Apps** · **Store Apps** · **Broken Shortcuts**), supporting real Store PNG logos, Layer 1 protection for Windows system/runtime packages, `Remove-AppxPackage` + `%LocalAppData%\Packages\<Family>` leftover sweeps, pure-Rust `[MS-SHLLINK]` `.lnk` target resolution during app uninstalls, and a standalone Desktop / Public Desktop / Start Menu / Taskbar dead-shortcut cleaner with safe Recycle Bin + on-demand UAC cleanup.
- **Clipboard History Mini (`Alt+V`)**: Tracks the last 20 copied text snippets and screenshots (via lightweight Win32 `GetClipboardSequenceNumber` polling with zero idle overhead), respects Windows password-manager privacy formats (`ExcludeClipboardContentFromMonitorProcessing` / `CanIncludeInClipboardHistory`), supports permanent pinned favorites persisted to `%LocalAppData%\kestrel\clipboard.json`, 1-click copy-and-collapse (`CF_UNICODETEXT` or dual `CF_DIB` + `CF_HDROP` for images), and 1-click handoff to the **File Shelf** for quick conversion or drag-out.

## [0.1.9] - 2026-12-11

### Fixed
- **Windows `aria2c` "unreachable network" (`WSAENETUNREACH`) error on dual-stack CDNs**: Added `--disable-ipv6=true`, automatic retries (`--max-tries=5`, `--retry-wait=2`), socket timeouts (`--connect-timeout=15`, `--timeout=30`), and a standard Chrome fallback `--user-agent` to `aria2c`, fixing direct downloads from Cloudflare/dual-stack hosts (such as TeamViewer, Facebook, and Google) on IPv4-only routers and VPN/WARP setups.
- **Clean per-download `user-agent` and `referer` RPC options**: Passed browser `user-agent` and `referer` through native `aria2.addUri` options instead of raw HTTP headers so Chrome Extension values override defaults cleanly without duplicate headers.

## [0.1.8] - 2026-12-11

### Added
- **Revo-Grade 4-Step Deep Uninstaller Wizard**: Replaced the flat leftover preview with a guided 4-step workflow: (1) **Confirm & Pre-Uninstall** with inline running-process closure and **Windows System Restore Point creation before uninstall**, (2) **Built-in Uninstaller & Scan Mode** (`Safe` / `Moderate` / `Advanced`) with manual **Scan** control, (3) **Hierarchical Registry Tree View** locking protected Windows parent hives while allowing safe selection of leftover keys and individual values, and (4) **Leftover Files & Folders** soft-deleted to Recycle Bin.
- **Reboot-Resilient Uninstall Sessions**: Persists active uninstall session metadata (`%LocalAppData%\kestrel\pending_uninstalls.json`) before launching the vendor uninstaller; if the vendor uninstaller forces a Windows reboot mid-wizard, Kestrel automatically surfaces **Resume Leftover Scan** in the System Tray and Dashboard so leftover scanning continues even after the app disappears from Windows Registry.
- **Real Windows App Icons & Cleaner App List**: Extracts native application icons from `DisplayIcon`/`.exe` binaries via Win32 `ExtractIconExW`, adds `64-bit`/`32-bit` architecture and install-date columns, and streamlines each row to a single **Uninstall** button plus a right-click / `⋮` menu (**Uninstall**, **Open Install Folder**, **Copy Uninstall Command**, **Force Scan Leftovers**).
- **Deeper Leftover Engine v2**: Scans install-folder leaf tokens (e.g. `ai.opencode.desktop`), `%USERPROFILE%\.config\<app>`, `%USERPROFILE%\.<app>`, orphaned Start Menu/Desktop `.lnk` shortcuts, `HKCU\Software\Classes\<protocol>`, `App Paths`, and app-specific `RegistryValue` entries in `MuiCache`, `Run`, and `Compatibility Assistant\Store` (removed cleanly via `RegDeleteValueW` after `.reg` backup).
- **On-Demand UAC Elevation**: Keeps Kestrel running as a standard user (preserving Windows Autostart and Chrome-to-Island drag-and-drop) while automatically invoking a single silent elevated helper (`kestrel.exe --elevated-restore-point` / `--elevated-cleanup`) via Win32 `ShellExecuteExW` (`"runas"`) whenever System Restore Points, `HKLM`, or `Program Files` cleanup require Administrator privileges.

## [0.1.7] - 2026-12-11

### Added
- **IDM-Style Download Rows & Right-Click Context Menu**: Added category-coded file-type badges (`ZIP`, `EXE`, `WEBM`, `MP4`, `MP3`, `PDF`, `ISO`, etc.), recorded completion duration & average speed (`durationSecs` persisted in `history.json`), double-click to launch completed files, and a full right-click / `⋮` context menu (**Open File**, **Open Containing Folder**, **Pause/Resume**, **Redownload/Retry**, **Copy Download URL**, **Copy File Path**, **Remove from List**, and safe **Delete File to Recycle Bin**).
- **Twilight Light & Midnight Dark Extension Popup**: Redesigned the Manifest V3 Chrome Extension popup with custom pill toggle switches, a Light/Dark theme switcher matching Kestrel's Sky Blue / Lavender / Sunset Peach palette, and live last-interception feedback.

### Fixed
- **Reliable `.zip` & archive interception in Chrome**: Switched the Chrome Extension from `onCreated` to `chrome.downloads.onDeterminingFilename` with immediate pause, always-catch rules for common archives/installers/media (`.zip`, `.rar`, `.7z`, `.exe`, `.msi`, `.mp4`, `.pdf`...) regardless of size threshold, and proper handling of Chrome's `fileSize === 0` chunked/redirect quirk.
- **Smooth Dynamic Island corner radius during hover expansion**: Replaced `borderRadius: 9999` with exact half-height pill radii (`17px` / `19px` → `28px`) and GPU compositing so Framer Motion's spring never overshoots negative into a brief square-corner flash.

## [0.1.6] - 2026-12-10

### Added
- **IDM-Style Quick Download Card on Dynamic Island**: Intercepted downloads from the Chrome Extension (`POST /api/v1/intercept`), drag-and-drop, and `Ctrl+V` now spring open an inline confirmation card right inside the Dynamic Island showing filename, host, file size/queue badge, 1-click video quality presets (`Best`, `1080p`, `720p`, `MP3`) or direct `aria2c ×16` save folder summary, plus **Cancel**, **Options** (opens full Dashboard options modal), and **Start Download**.
- **Dual Theme — Twilight Light & Midnight Dark**: Rebuilt Kestrel's design system around Sky Blue (`#8DB9F0`), Soft Lavender (`#E9E8F8`), and Sunset Peach (`#F5B69E`) with a 1-click Sun/Moon switcher in the `TitleBar`, visual **Appearance** selector cards in `Settings`, persisted theme preference in `settings.json` with zero-flash lazy Dashboard window creation, and a harmonized Midnight Obsidian Dynamic Island featuring a `#8DB9F0 → #E9E8F8 → #F5B69E` media spectrum visualizer.

### Fixed
- **Windows cross-compile cleanup**: Removed duplicate `bring_window_to_front` helper in `platform/win.rs` and kept browser session cookies/headers strictly in Rust memory (`#[serde(skip_serializing)]`) during download interception.

## [0.1.5] - 2026-12-10

### Added
- **One-click Media Download Options from Dynamic Island**: Clicking **Download** while a video or song is playing on Dynamic Island now opens the **Download Options Modal** pre-filled with the media artwork, title, and resolved video URL, letting you pick **Best Quality (1080p/4K)**, **1080p MP4**, **720p MP4**, or **Audio Only (MP3/M4A)**, customize filename/folder, and confirm in one click.
- **Live Browser Media Tab Bridge (`POST /api/v1/media-tab`)**: Updated the Manifest V3 Chrome Extension to report active audible/video tabs (with cookies) to Kestrel for instant 0ms exact URL pre-fill, backed by automatic `yt-dlp` title-to-URL fallback resolution when the extension is not connected.

## [0.1.4] - 2026-12-10

### Added
- **Upgraded Media Dynamic Island**: Added live Windows SMTC video/album artwork (`Thumbnail()`), soft ambient artwork backdrop glow, spring artwork scale on Play/Pause, a GPU-composited 5-bar harmonic `AudioVisualizer`, vinyl disc fallback animation, and a live interpolated playback timeline bar (`GetTimelineProperties()`).

### Fixed
- **Instant Play/Pause icon sync**: Preferred actively playing SMTC sessions, used explicit `TryPauseAsync` / `TryPlayAsync`, pushed updated `media:status` immediately after transport clicks, and added 0ms optimistic Play/Pause icon morphing on the Island.
- **Reliable Downloads button click from Dynamic Island**: Added Win32 foreground lifting (`bring_window_to_front`) when opening/focusing Dashboard from the non-activating (`WS_EX_NOACTIVATE`) Island and expanded the bottom hit-test region across Windows DPI scales.

## [0.1.3] - 2026-12-10

### Fixed
- **Seamless Windows auto-update & installer overwrite**: Bound `aria2c` and `yt-dlp` sidecars to a Windows Job Object (`set_process_group(true)`), shut down background engines and persisted pending release notes before NSIS extraction starts, and added an `NSIS_HOOK_PREINSTALL` hook (`src-tauri/nsis/hooks.nsh`) to release any lingering `aria2c.exe`/`yt-dlp.exe` file locks automatically.
- **Windows Explorer folder reveal**: Normalized forward slashes from `aria2c` paths and passed `/select,"<path>"` via `CommandExt::raw_arg` so opening a downloaded file's folder highlights the file reliably even when paths contain spaces.
- **TitleBar bridge capsule alignment**: Prevented the vertical separator inside the live bridge status pill from crowding the loopback port number on narrower windows.

### Added
- **Download Error Details Modal**: Replaced sprawling raw error strings on failed download rows with a compact **View error details** trigger opening a clean modal containing the full error log, source URL, recovery hint, **Copy Error**, and one-click **Retry Download**.

## [0.1.2] - 2026-12-10

### Changed
- **Precision Carbon Workbench UI**: Redesigned Dashboard and Dynamic Island around a matte-carbon neutral palette (`#141416` / `#1a1a1d` / `#1a1a1e`) with a single electric-cobalt action accent (`#2563eb` / `#3b82f6`), removing nested cards, marketing blurbs, and competing button colors.
- **Custom Frameless TitleBar & Vertical Icon Rail**: Replaced the default Windows titlebar with a frameless `44px` draggable header featuring live local-bridge telemetry (`Bridge listening at 127.0.0.1:47921`), quick update/settings triggers, and Windows 11-proportioned window controls alongside a compact `78px` left icon rail (`Downloads`, `Uninstaller`, `Settings`).
- **Self-Hosted Be Vietnam Pro Typography**: Bundled `@fontsource/be-vietnam-pro` (400/500/600/700, Vietnamese + Latin subsets) directly into the app assets for crisp offline rendering under Kestrel's strict CSP.

### Added
- **Dedicated Settings View**: Moved startup, Dynamic Island auto-hide, global hotkey (`Alt+K`), default download folder, FFmpeg status, and updater controls into a clean Settings workspace.
- **Product & Design System Specs**: Added `PRODUCT.md`, `DESIGN.md`, and `.impeccable/design.json` to keep future features aligned with Kestrel's design system.

## [0.1.1] - 2026-12-10

### Fixed
- **No startup console window on Windows**: Fixed bundled `aria2c` / `yt-dlp` sidecar resolution (`aria2c` / `yt-dlp` next to `kestrel.exe`) and enforced `CREATE_NO_WINDOW` on fallback spawns so no black terminal window opens when Kestrel starts.
- **Responsive Lazy Dashboard on Windows**: Moved `WebviewWindowBuilder` execution off the synchronous Win32 UI thread (for Island commands, System Tray, and Single Instance) and switched to `initialization_script` + dark `#0b0d11` window background, fixing the frozen white Dashboard window and unresponsive Close button.

### Added
- **In-app Chrome Extension download button**: Added a **Get Extension (.zip)** button inside **Dashboard → Downloads** and attached `kestrel-extension-latest.zip` alongside versioned extension archives on GitHub Releases.
- **Project documentation**: Added a comprehensive `README.md` covering Windows installation, Chrome Extension setup, architecture, local `mise`/`Makefile` development, and signed releases.

## [0.1.0] - 2026-12-10

### Added
- **Dynamic Island**: Always-on-top glossy spring pill (`WS_EX_NOACTIVATE`, `WS_EX_TOOLWINDOW`) with transparent click-through border, fullscreen auto-hide, top-edge peek auto-hide, `Alt+K` global shortcut, drag-and-drop / `Ctrl+V` link capture, 4-second completion/error toasts, and Windows SMTC media controls.
- **High-Speed Download Manager**: 16-connection `aria2c` RPC sidecar with `yt-dlp` video fallback, on-demand FFmpeg installer (`1080p/4K` merging), persistent download history, custom folder selection, and Manifest V3 Chrome Extension bridge.
- **Deep Uninstaller**: 3-branch Windows Registry scanner with running-process warning, dry-run leftover preview, and 3-layer safety (hardcoded Windows/Microsoft blocklist, automatic `.reg` backup + System Restore Point, and Recycle Bin soft-delete).
- **Auto-Update & Lazy WebView Architecture**: Signed Tauri v2 in-app updater with release notes viewer and on-demand Dashboard WebView that releases RAM on close.
