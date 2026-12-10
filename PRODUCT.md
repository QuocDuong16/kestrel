# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Windows 10/11 power users and developers who want a single lightweight, always-available desktop utility for accelerated file/video downloads, safe deep software uninstallation, and glanceable system activity without running multiple heavy Electron apps in the background.

## Product Purpose

Kestrel combines three daily Windows utilities into one low-RAM Tauri v2 desktop application:

1. **Dynamic Island**: A top-center, focus-safe overlay pill for live download progress, 4-second completion/error notices, Windows media playback controls (SMTC), and drag-and-drop / `Ctrl+V` link capture.
2. **Download Manager**: An IDM-style multi-connection (`aria2c ×16`) downloader with automatic `yt-dlp` video routing, on-demand FFmpeg (`1080p/4K`) installation, persistent history, and a Manifest V3 Chrome Extension bridge.
3. **Deep Uninstaller**: A Revo-style two-step Windows software remover with running-process warnings, dry-run leftover inspection, and 3-layer safety protections.

Success means the tool stays invisible and low-memory while idle in the System Tray, responds instantaneously when invoked, and completes downloads or uninstalls reliably with zero destructive surprises.

## Positioning

Unlike bloated Electron desktop suites or unguarded registry cleaners, Kestrel runs its background engine in native Rust (`tokio`), destroys the Dashboard WebView2 process completely on close to return RAM to Windows, keeps the Dynamic Island non-focus-stealing with click-through borders, and enforces hardcoded 3-layer safety guards before any leftover file or registry removal.

## Operating Context

- **Primary OS**: Windows 10/11 (`x86_64-pc-windows-msvc`), distributed as signed NSIS installers (`Kestrel_<version>_x64-setup.exe`) with signed in-app auto-updates (`latest.json`) and a companion Chrome Extension `.zip`.
- **Development OS**: Linux (`x86_64-unknown-linux-gnu`) using `#[cfg(not(target_os = "windows"))]` mocks while cross-linting all `#[cfg(target_os = "windows")]` Win32/Registry/SMTC modules via `x86_64-pc-windows-msvc`.
- **Daily rituals**: Launching at Windows startup into the System Tray; toggling the Dynamic Island with `Alt+K` or hovering the top screen edge; letting Chrome Extension hand off downloads > 5 MB over `127.0.0.1:47921`; opening the lazy Dashboard to manage queues, uninstall apps, or install signed updates.

## Capabilities and Constraints

- **Framework & Runtime**: Tauri v2 (`@tauri-apps/api/core`, `capabilities/default.json`, v2 plugins only), async Rust (`tokio`), React + TypeScript + Vite + Tailwind CSS + Framer Motion + Lucide Icons.
- **RAM Optimization (Lazy WebView)**: Only the lightweight `island` window runs persistently alongside the System Tray; the `dashboard` window is created on demand off the main Win32 UI thread and destroyed completely on close.
- **No Console Popups**: All background Windows sidecars (`aria2c`, `yt-dlp`) and helper commands (`reg.exe`, `powershell.exe`, `curl.exe`) run silently with `CREATE_NO_WINDOW`.
- **Strict Uninstaller Safety (3 Layers)**:
  - Layer 1: Hardcoded blocklist protecting `C:\Windows`, `System32`, `SysWOW64`, `WinSxS`, `Users\Default`, shared `Program Files\Common Files`, and core Windows/Microsoft Registry hives.
  - Layer 2: Automatic `.reg` backup export + optional Windows System Restore Point (`Checkpoint-Computer`) before cleanup.
  - Layer 3: Explicit user confirmation after dry-run preview (defaulting only `High`-confidence items checked) and soft-delete to Recycle Bin (`trash`).
- **Offline CSP Compliance**: Strict Tauri CSP (`default-src 'self'; font-src 'self' data:`) — all fonts and UI assets must be self-hosted locally inside the bundle.

## Brand Commitments

- **Product Name**: Kestrel
- **Icon Mark**: Geometric `KestrelMark` monogram (`src/components/KestrelMark.tsx`) and app icons in `src-tauri/icons/`.
- **Binding Typography**: `Be Vietnam Pro` self-hosted locally for crisp Vietnamese and English UI legibility.
- **Binding Desktop Aesthetic**: Matte-carbon developer workbench with a custom frameless top header bar, narrow vertical icon rail, live local-bridge status indicator, and restrained electric-cobalt primary action accent.

## Evidence on Hand

- Implemented Tauri v2 desktop application (`src-tauri/`, `src/`) with 41 Rust unit tests, 18 React unit tests, and 10 tooling script tests.
- Manifest V3 Chrome Extension (`extension/`).
- Signed Windows release pipeline (`.github/workflows/build-windows.yml`) and release history (`CHANGELOG.md`).
- No marketing landing page, testimonials, or external pricing/licensing claims exist; do not fabricate them.

## Product Principles

1. **Tool disappears into the task**: Surface the primary workflow (download queue, installed apps) immediately; never block daily operations with tutorial banners or architecture explainers.
2. **Low-RAM discipline**: Keep background footprint minimal and reclaim Dashboard WebView2 memory completely upon closing the window.
3. **Explicit safety before destruction**: Never delete files or Registry keys silently; preview leftovers, separate confidence levels, back up first, and soft-delete by default.
4. **Native Windows ergonomics**: Respect focus (`WS_EX_NOACTIVATE`), click-through borders, fullscreen apps, dark window chrome, and keyboard shortcuts (`Alt+K`, `Ctrl+V`, `Esc`).
5. **Cross-platform verifiability**: Keep every Windows-only API isolated under `#[cfg(target_os = "windows")]` with deterministic Linux mocks so every commit passes full CI checks.

## Accessibility & Inclusion

- Full keyboard operability across navigation rail, forms, toggle switches, checkboxes, and window controls with visible cobalt focus rings.
- High-contrast text (≥ 4.5:1 for body and controls on matte dark surfaces) and semantic status indicators always paired with explicit text labels or icons, never color alone.
- Tabular numerals (`tabular-nums`) for all clocks, transfer speeds, file sizes, percentages, ETAs, versions, and process IDs.
