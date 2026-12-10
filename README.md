# Kestrel

A lightweight, low-RAM **Windows 10/11 desktop utility** built with **Tauri v2**, **Rust**, and **React**, combining a focus-safe **Dynamic Island**, an IDM-style **16-connection Download Manager** with a Chrome Manifest V3 extension, a 3-layer safe **Deep Uninstaller**, and signed **in-app auto-updates**.

## Features

### Dynamic Island
- Borderless, transparent, always-on-top pill centered at the top edge of the primary monitor with Framer Motion spring animations.
- **Zero focus stealing** on Windows (`WS_EX_NOACTIVATE` + `WS_EX_TOOLWINDOW`), **click-through transparent border** so top-edge browser tabs stay clickable, and automatic hiding during fullscreen games or videos.
- **Live activity states**: real-time download speed & circular progress ring, 3.5-second completion/error toast with one-click folder reveal, Windows SMTC media controls (Spotify, Chrome, Edge, VLC, Apple Music), drag-and-drop / `Ctrl+V` instant link drop, `Alt+K` global toggle, and optional **Auto-hide when idle**.

### Download Manager (IDM-style)
- Bundled **`aria2c`** RPC sidecar running silently in the background (`-x 16 -s 16 -k 1M --file-allocation=none --continue=true`) with automatic **`yt-dlp`** fallback for YouTube, TikTok, Facebook, and social media URLs.
- **On-demand FFmpeg installer** inside the Downloads tab to unlock 1080p/4K video+audio merging without bloating the NSIS installer.
- **Chrome Extension (Manifest V3)** in [`extension/`](extension/) that intercepts large downloads (> 5 MB by default) with session cookies, `Referer`, and `User-Agent`, falling back cleanly to Chrome when Kestrel is closed.
- Persistent download history (`history.json`), custom default save folder picker, and persistent token-authenticated local HTTP/WebSocket bridge on `127.0.0.1:47921`.

### Deep Uninstaller (Revo-style, 3-Layer Safety)
- Scans all 3 Windows Registry uninstall hives (`HKLM`, `HKLM\WOW6432Node`, `HKCU`), detects running processes before uninstalling, runs native uninstallers via Win32 `ShellExecuteExW`, and scans AppData / LocalAppData / ProgramData / Program Files / Registry leftovers with `High` and `Medium` confidence scoring.
- **Layer 1 (Hardcoded Blocklist)**: strictly blocks `C:\Windows`, `System32`, `SysWOW64`, `WinSxS`, `Users\Default`, `Program Files\Common Files`, and core Windows/Microsoft Registry trees.
- **Layer 2 (Automatic Backup)**: exports selected Registry keys to `.reg` backup files and creates a Windows System Restore Point (`Checkpoint-Computer`) before cleanup.
- **Layer 3 (Soft Delete + Dry-Run Confirmation)**: requires explicit user review and moves leftover files/folders to the Recycle Bin (`trash`) rather than deleting permanently.

### Low-RAM Lazy WebView & Auto-Updater
- Runs silently in the **System Tray** with **Single Instance** protection and optional **Launch at Startup**.
- The **Dashboard** WebView is never created at boot — it is instantiated on demand and completely destroyed on close to return WebView2 RAM to Windows.
- Signed **in-app auto-updates** via GitHub Releases (`latest.json` + minisign signature verification) with release notes preview and post-update **What's New** banner.

---

## Installation (Windows 10/11)

1. Download the latest Windows installer (`Kestrel_<version>_x64-setup.exe`) from [**GitHub Releases**](https://github.com/QuocDuong16/kestrel/releases/latest) and run it.
2. Kestrel launches into the top-center **Dynamic Island** and **System Tray**.
3. Press **`Alt+K`** or hover over the Island to open **Downloads** or **Uninstaller**.

### Installing the Chrome Extension

1. In Kestrel, open **Dashboard → Downloads** and click **Get Extension (.zip)** — or download `kestrel-extension-*.zip` directly from [**GitHub Releases**](https://github.com/QuocDuong16/kestrel/releases/latest).
2. Extract the `.zip` archive to a permanent folder (for example `C:\Users\<you>\kestrel-extension`).
3. Open `chrome://extensions` (or `edge://extensions` / `brave://extensions`), enable **Developer mode**, click **Load unpacked**, and select the extracted folder.
4. In **Dashboard → Downloads**, click **Copy Token** (or **Copy Connect JSON**), then open the extension popup and click **Paste & Connect**.

---

## Architecture

| Layer | Location | Notes |
| --- | --- | --- |
| Tauri v2 backend & tray | [`src-tauri/src/`](src-tauri/src/) | Async Rust (`tokio`), Lazy Dashboard builder, System Tray, global shortcut, single instance |
| Cross-platform Win32 / Mock | [`src-tauri/src/platform/`](src-tauri/src/platform/), [`media/`](src-tauri/src/media/), [`uninstaller/`](src-tauri/src/uninstaller/) | All Win32/Registry/SMTC code lives under `#[cfg(target_os = "windows")]`; Linux uses `#[cfg(not(target_os = "windows"))]` mocks |
| Download engine & bridge | [`src-tauri/src/download/`](src-tauri/src/download/) | `aria2c` RPC + `yt-dlp` sidecars, on-demand FFmpeg, adaptive polling, `axum` local bridge |
| Auto-updater | [`src-tauri/src/updater.rs`](src-tauri/src/updater.rs) | `tauri-plugin-updater` (`native-tls`) + `tauri-plugin-process`, startup check, What's New state |
| Frontend UI | [`src/`](src/) | React + TypeScript + Vite + Tailwind CSS + Framer Motion + Lucide Icons |
| Chrome Extension (MV3) | [`extension/`](extension/) | `chrome.downloads.onCreated` interceptor + popup token pairing |

---

## Local Development

All toolchain versions (Rust, Node.js, pnpm, `actionlint`, `shellcheck`, `cargo-audit`, `cargo-deny`, `cargo-llvm-cov`, `cargo-machete`) are pinned in [`mise.toml`](mise.toml) and [`mise.lock`](mise.lock).

```bash
# Install pinned toolchain and frontend dependencies
make toolchain-install
make deps-install

# Prepare local sidecar stubs (or fetch real aria2c / yt-dlp binaries)
make sidecars-stub
# make sidecars-fetch

# Run Tauri v2 in development mode (Linux uses mock platform/media/uninstaller)
make dev
```

### Common Make Targets

| Command | Description |
| --- | --- |
| `make quality-check` | Full local & CI gate (`toolchain-check`, `version-check`, `scripts-test`, `actions-lint`, `format-check`, `rust-check`, `windows-clippy`, `clippy`, `rust-test`, `deny-check`, `ui-lint`, `ui-typecheck`, `ui-test`, `ui-build`) |
| `make test` | Run Rust (`cargo test`) and React (`vitest`) test suites |
| `make windows-clippy` | Cross-lint Windows `#[cfg(target_os = "windows")]` modules from Linux (`x86_64-pc-windows-msvc`) |
| `make rust-machete` | Detect unused Rust dependencies |
| `make audit` | Run `cargo audit` and `pnpm audit --prod` |
| `make outdated` | List newer direct dependencies in Rust and pnpm |
| `make bump VERSION=0.1.1` | Synchronize version across `Cargo.toml`, `package.json`, `src-tauri/tauri.conf.json`, `extension/manifest.json`, and `Cargo.lock` |

---

## Releasing a New Version

1. Update [`CHANGELOG.md`](CHANGELOG.md) with a `## [X.Y.Z] - YYYY-MM-DD` section (automatically used for GitHub Release notes and in-app **What's New**).
2. Bump all manifests and verify everything:
   ```bash
   make bump VERSION=0.1.1
   make quality-check
   ```
3. Commit, tag, and push:
   ```bash
   git add -A
   git commit -m "chore(release): v0.1.1"
   git tag v0.1.1
   git push origin main --tags
   ```
4. GitHub Actions ([`.github/workflows/build-windows.yml`](.github/workflows/build-windows.yml)) builds and signs the NSIS installer, publishes `latest.json` for in-app auto-updates, and attaches `kestrel-extension-vX.Y.Z.zip` and `kestrel-extension-latest.zip` to the GitHub Release.
