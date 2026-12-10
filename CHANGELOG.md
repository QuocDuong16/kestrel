# Changelog

All notable changes to **Kestrel** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/).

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
