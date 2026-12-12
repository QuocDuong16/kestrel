---
name: Kestrel
description: Dual-theme Twilight Air & Midnight Slate Windows desktop utility workbench crafted around Sky Blue (#8DB9F0), Soft Lavender (#E9E8F8), and Sunset Peach (#F5B69E), with custom frameless window chrome and self-hosted Be Vietnam Pro typography.
colors:
  twilight-sky: "#8DB9F0"
  twilight-lavender: "#E9E8F8"
  twilight-sunset: "#F5B69E"
  twilight-indigo: "#2B2956"
  twilight-indigo-hover: "#38356E"
  light-chrome: "#F3F2FC"
  light-panel: "#FFFFFF"
  light-panel-alt: "#F7F6FD"
  light-recessed: "#F1F0FA"
  light-border: "#D8D6EE"
  light-border-strong: "#C2BFE2"
  light-ink-primary: "#1E1D3A"
  light-ink-secondary: "#4C4B6E"
  light-ink-muted: "#626184"
  light-sky-text: "#2A5EA8"
  light-sunset-text: "#9E4A2B"
  dark-canvas: "#12131E"
  dark-chrome: "#171826"
  dark-panel: "#1B1C2B"
  dark-row: "#151622"
  dark-recessed: "#10111B"
  dark-hover: "#24263B"
  dark-border: "#2A2C40"
  dark-border-strong: "#3A3D57"
  dark-ink-secondary: "#B0B0CE"
  dark-ink-muted: "#8182A3"
  dark-cta-ink: "#11182B"
  status-ready: "#10B981"
  status-ready-dark: "#34D399"
  status-error-light: "#C83244"
  status-error-dark: "#FB7185"
  window-close-hover: "#E81123"
typography:
  headline:
    fontFamily: "Be Vietnam Pro, Segoe UI Variable Text, Segoe UI, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 600
    lineHeight: 1.35
    letterSpacing: "-0.015em"
  title:
    fontFamily: "Be Vietnam Pro, Segoe UI Variable Text, Segoe UI, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 600
    lineHeight: 1.4
    letterSpacing: "-0.01em"
  body:
    fontFamily: "Be Vietnam Pro, Segoe UI Variable Text, Segoe UI, system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.5
    letterSpacing: "0em"
  label:
    fontFamily: "Be Vietnam Pro, Segoe UI Variable Text, Segoe UI, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: 1.35
    letterSpacing: "0em"
  mono:
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace"
    fontSize: "0.71875rem"
    fontWeight: 400
    lineHeight: 1.45
    letterSpacing: "0em"
rounded:
  sm: "6px"
  md: "8px"
  lg: "12px"
  island-expanded: "28px"
  pill: "9999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
  header-height: "44px"
  rail-width: "78px"
components:
  button-primary-light:
    backgroundColor: "{colors.twilight-indigo}"
    textColor: "#FFFFFF"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    height: "32px"
    padding: "0 16px"
  button-primary-dark:
    backgroundColor: "{colors.twilight-sky}"
    textColor: "{colors.dark-cta-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    height: "32px"
    padding: "0 16px"
  button-subtle:
    backgroundColor: "{colors.light-panel-alt}"
    textColor: "{colors.light-ink-primary}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    height: "32px"
    padding: "0 10px"
  workbench-panel:
    backgroundColor: "{colors.light-panel}"
    textColor: "{colors.light-ink-primary}"
    rounded: "{rounded.lg}"
---

# Design System: Kestrel

## Overview

**Creative North Star: "The Twilight Precision Workbench"**

Kestrel is a dual-theme Windows desktop utility built around a distinctive three-color atmospheric triad — **Sky Blue (`#8DB9F0`)**, **Soft Lavender (`#E9E8F8`)**, and **Sunset Peach (`#F5B69E`)** — anchored by disciplined high-contrast inks so dense download queues, file paths, and Registry leftover tables stay effortless to scan day or night.

- **Twilight Light (default)**: Soft Lavender (`#E9E8F8`) canvas with crisp pure-white (`#FFFFFF`) hairline-bordered workbench panels, Deep Twilight Indigo (`#2B2956`) primary CTAs and ink (`#1E1D3A`), Sky Blue (`#8DB9F0`) active indicators/progress fills, and Sunset Peach (`#F5B69E`) warm caution/paused highlights.
- **Midnight Dark**: Deep Midnight Slate (`#12131E` / `#171826` / `#1B1C2B`) surfaces where Soft Lavender (`#E9E8F8`) becomes the calm primary ink, Sky Blue (`#8DB9F0` with `#11182B` dark ink) drives primary actions and active progress, and Sunset Peach (`#F5B69E`) accents paused/caution states.
- **Dynamic Island**: Always anchored in Deep Midnight Obsidian (`#131422`) for instant visual separation over arbitrary bright or dark Windows titlebars and browser tabs, lit exclusively by `#E9E8F8` text, `#8DB9F0` active controls/progress, and a `#8DB9F0 → #E9E8F8 → #F5B69E` harmonic media spectrum.

## Colors

### Signature Triad
- **Sky Blue (`#8DB9F0`)**: Primary brand accent. Active navigation rail indicator bar, active tab underline, active download progress bars, checked switches, focus rings, and Midnight Dark / Dynamic Island primary buttons (always paired with `#11182B` dark ink for >9:1 contrast). On Light surfaces, inline text links use deepened Sky Ink (`#2A5EA8`, 6.5:1 contrast).
- **Soft Lavender (`#E9E8F8`)**: Primary workspace canvas in Twilight Light and calm primary ink in Midnight Dark and Dynamic Island.
- **Sunset Peach (`#F5B69E`)**: Warm secondary accent strictly for standby/paused transfers, Medium-confidence leftover indicators, media spectrum upper harmonics, and warm theme highlights. On Light surfaces, inline text uses deepened Terracotta (`#9E4A2B`, 6.0:1 contrast).

### Anchor Neutrals
- **Twilight Light**: `#E9E8F8` canvas, `#F3F2FC` chrome (`TitleBar`/`NavRail`), `#FFFFFF` workbench panels, `#F7F6FD` sub-headers, `#F1F0FA` recessed wells, `#D8D6EE` structural borders, `#1E1D3A` primary ink, `#4C4B6E` secondary ink, `#626184` muted ink, `#2B2956` primary CTA (`hover: #38356E`, `#FFFFFF` ink).
- **Midnight Dark**: `#12131E` canvas, `#171826` chrome, `#1B1C2B` panels, `#151622` rows, `#10111B` recessed wells, `#2A2C40` structural borders, `#E9E8F8` primary ink, `#B0B0CE` secondary ink, `#8182A3` muted ink.

### Semantic (State Only)
- **Live Emerald** (`#10B981` light / `#34D399` dark): Live bridge dot, `aria2c ready`, `FFmpeg ready`, completed transfers, `High` confidence leftovers, and safety shield.
- **Alert Rose** (`#C83244` light / `#FB7185` dark): Error banners, failed transfer status, and destructive hover affordance.
- **Windows Close Red** (`#E81123`): Hover background exclusively on the top-right frameless Close button.

### Named Rules
- **The Pastel-Contrast Rule.** Never place white text on `#8DB9F0` or `#F5B69E`. Pair Sky Blue and Sunset Peach fills with `#11182B` dark ink (or use Deep Twilight Indigo `#2B2956` for white-text CTAs in Light mode) so every interactive control exceeds WCAG AA 4.5:1.
- **The State-Only Semantic Rule.** Emerald and rose appear strictly on live status dots, badges, and errors — never as decorative backgrounds.

## Typography

**Display & UI Font:** `Be Vietnam Pro` (self-hosted via `@fontsource/be-vietnam-pro`, weights `400`, `500`, `600`, `700`; fallback `"Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif`).
**Monospace Font:** System monospace (`ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`) strictly for technical data (URLs, hostnames, ports, file paths, registry keys, PIDs, hotkeys).

### Named Rules
- **The Tabular Data Rule.** Every dynamic numeric readout (clock, download speed, percentage, ETA, byte size, item count, PID, version) MUST use `tabular-nums`.
- **The Offline Font Rule.** Never link external font CDNs; keep `Be Vietnam Pro` bundled locally inside both the desktop app (`@fontsource/be-vietnam-pro`) and Chrome Extension (`extension/fonts/*.woff2`) to honor Kestrel's strict offline CSP.

## Iconography

**Icon Library:** **Phosphor Icons** (`@phosphor-icons/react`, MIT open-source; matching Phosphor duotone SVG paths in `extension/popup.html`), with `<IconContext.Provider value={{ weight: "regular" }}>` as the workbench baseline.

### Semantic Weight Grammar
- **`regular`**: Default toolbar buttons, transfer/app row controls, menus, and secondary inline indicators.
- **`duotone`**: Active `NavRail` icons, `FileTypeBadge` file-category thumbnails, Cleaner Health Strip (`Memory`, `HardDrive`), Theme switchers (`Sun`, `Moon`), and Dynamic Island drawer/modal header badges.
- **`fill`**: Media playback controls (`Play`, `Pause`, `SkipBack`, `SkipForward`), active pinned indicators (`PushPin`), Lightning Boost (`Lightning`), and status checkmarks/alerts (`CheckCircle`, `WarningCircle`).

## Layout & Elevation

- **Custom Top TitleBar (`44px`)**: Full-width frameless chrome with `data-tauri-drag-region`, brand/version on the left, live bridge telemetry capsule, Update check, 1-click **Twilight Light / Midnight Dark** theme toggle, Settings button, and Windows 11 window controls on the right.
- **Vertical Icon Rail (`78px`)**: Fixed left column hosting `Downloads` and `Uninstaller` at the top and `Settings` at the bottom, marked by a `3px` Sky Blue (`#8DB9F0`) active indicator.
- **Flat Structured Panels (`12px` radius)**: Panels sit flat on the canvas using crisp `1px` borders and stepped tonal fills without heavy drop shadows. Only the floating **Dynamic Island** uses ambient elevation (`0 16px 38px -12px rgba(10, 11, 24, 0.85)`).

## Components & Interactions

- **Theme Switcher**: Accessible both as a 1-click Sun/Moon icon in `TitleBar.tsx` and as a visual dual-card selector (`Twilight Light` / `Midnight Dark`) in `SettingsView.tsx`, persisted in `settings.json` + `localStorage` so lazy Dashboard windows open with matching native WebView2 background color and zero flash.
- **Dynamic Island**: Always-on-top spring-animated (`stiffness: 430, damping: 32, mass: 0.8`) Deep Midnight Obsidian (`#131422`) pill supporting IDM-style Quick Download intercept cards, live download progress, 4-second toasts, and SMTC media controls with a `#8DB9F0 → #E9E8F8 → #F5B69E` spectrum visualizer.
