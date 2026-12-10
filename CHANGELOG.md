# Changelog

All notable changes to **Kestrel** are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/).

## [0.1.0] - 2026-12-10

### Added
- **Dynamic Island**: Always-on-top glossy spring pill (`WS_EX_NOACTIVATE`, `WS_EX_TOOLWINDOW`) with transparent click-through border, fullscreen auto-hide, top-edge peek auto-hide, `Alt+K` global shortcut, drag-and-drop / `Ctrl+V` link capture, 4-second completion/error toasts, and Windows SMTC media controls.
- **High-Speed Download Manager**: 16-connection `aria2c` RPC sidecar with `yt-dlp` video fallback, on-demand FFmpeg installer (`1080p/4K` merging), persistent download history, custom folder selection, and Manifest V3 Chrome Extension bridge.
- **Deep Uninstaller**: 3-branch Windows Registry scanner with running-process warning, dry-run leftover preview, and 3-layer safety (hardcoded Windows/Microsoft blocklist, automatic `.reg` backup + System Restore Point, and Recycle Bin soft-delete).
- **Auto-Update & Lazy WebView Architecture**: Signed Tauri v2 in-app updater with release notes viewer and on-demand Dashboard WebView that releases RAM on close.
