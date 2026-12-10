# Kestrel Sidecar Binaries

Tauri v2 bundles external binaries from this directory using the Rust target-triple suffix:

- Windows x64:
  - `aria2c-x86_64-pc-windows-msvc.exe`
  - `yt-dlp-x86_64-pc-windows-msvc.exe`
- Linux x64 (local development):
  - `aria2c-x86_64-unknown-linux-gnu`
  - `yt-dlp-x86_64-unknown-linux-gnu`

## Provisioning

- Local compile/lint placeholders (or symlinking host binaries on Linux):
  ```bash
  make sidecars-stub
  ```
- Download real official `aria2c` and `yt-dlp` release binaries:
  ```bash
  make sidecars-fetch
  ```

GitHub Actions (`.github/workflows/build-windows.yml`) automatically fetches the official Windows sidecar executables before packaging the NSIS installer.
