---
name: Kestrel
description: Matte-carbon Windows desktop utility workbench with electric cobalt accents, custom frameless window chrome, and self-hosted Be Vietnam Pro typography.
colors:
  cobalt-primary: "#2563eb"
  cobalt-bright: "#3b82f6"
  cobalt-soft: "#60a5fa"
  carbon-canvas: "#141416"
  carbon-chrome: "#1a1a1d"
  carbon-panel: "#1a1a1e"
  carbon-row: "#151518"
  carbon-recessed: "#121215"
  carbon-hover: "#242429"
  carbon-border: "#2a2a2f"
  carbon-border-strong: "#36363d"
  ink-primary: "#f4f4f5"
  ink-secondary: "#a1a1aa"
  ink-muted: "#71717a"
  status-ready: "#34d399"
  status-warning: "#f59e0b"
  status-error: "#f87171"
  window-close-hover: "#e81123"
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
  sm: "4px"
  md: "6px"
  lg: "8px"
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
  button-primary:
    backgroundColor: "{colors.cobalt-primary}"
    textColor: "#ffffff"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    height: "32px"
    padding: "0 16px"
  button-primary-hover:
    backgroundColor: "{colors.cobalt-bright}"
    textColor: "#ffffff"
  button-subtle:
    backgroundColor: "#222227"
    textColor: "{colors.ink-primary}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    height: "32px"
    padding: "0 10px"
  button-subtle-hover:
    backgroundColor: "#2a2a31"
    textColor: "#ffffff"
  input-underline:
    backgroundColor: "transparent"
    textColor: "{colors.ink-primary}"
    typography: "{typography.title}"
    padding: "0 0 6px 0"
  input-recessed:
    backgroundColor: "{colors.carbon-recessed}"
    textColor: "{colors.ink-primary}"
    typography: "{typography.label}"
    rounded: "{rounded.md}"
    height: "36px"
    padding: "0 10px"
  nav-rail-tile:
    backgroundColor: "transparent"
    textColor: "{colors.ink-secondary}"
    typography: "{typography.label}"
    padding: "12px 6px"
  nav-rail-tile-active:
    backgroundColor: "#23252c"
    textColor: "{colors.ink-primary}"
  workbench-panel:
    backgroundColor: "{colors.carbon-panel}"
    textColor: "{colors.ink-primary}"
    rounded: "{rounded.lg}"
---

# Design System: Kestrel

## Overview

**Creative North Star: "The Precision Carbon Workbench"**

Kestrel is an Operate-mode Windows desktop utility engineered for speed, calm scannability, and zero visual noise. Every screen reads like a dedicated native developer instrument: matte dark-carbon surfaces stepped by subtle tonal shifts, crisp 1px structural hairlines, a frameless custom top bar carrying live local-bridge telemetry, and a narrow vertical icon rail that leaves maximum room for the active task.

Decoration is treated as friction. The interface rejects stacked glowing cards, rainbow pill buttons, architecture marketing blurbs, and verbose onboarding boxes. One confident electric-cobalt accent anchors primary actions, active tabs, and selection indicators while semantic greens, ambers, and reds appear strictly on real system states.

**Key Characteristics:**
- Matte neutral carbon hierarchy (`#141416` canvas, `#1a1a1d` chrome, `#1a1a1e` workbench panels, `#121215` recessed wells) with zero muddy navy tint or decorative blur.
- Frameless `44px` custom desktop titlebar featuring live bridge status telemetry and native Windows 11 window controls.
- Narrow `78px` vertical icon-above-label navigation rail with a crisp `2.5px` cobalt active indicator bar.
- Self-hosted `Be Vietnam Pro` UI typography paired with tabular numerals and monospace exclusively for URLs, paths, ports, PIDs, and `.reg` files.
- Flat hairline-divided lists inside structured workbench containers rather than floating card grids.

## Colors

A restrained matte-carbon neutral palette anchored by a single electric-cobalt action accent and minimal, strictly state-driven semantic indicators.

### Primary
- **Electric Cobalt** (`#2563eb` resting, `#3b82f6` hover/indicator, `#60a5fa` inline active text): Reserved for the primary CTA per screen (`Download`, `Uninstall`, `Update & Restart`, `Move to Recycle Bin`), active navigation rail indicator bar, active tab underline, active download progress bars, checked switches, and keyboard focus rings.

### Neutral
- **Carbon Canvas** (`#141416`): Main Dashboard scrollable workspace background.
- **Carbon Chrome** (`#1a1a1d`): Custom frameless `TitleBar` and vertical `NavRail` shell surfaces.
- **Carbon Panel** (`#1a1a1e`): Structured workbench containers, filter bars, and modal/confirmation frames.
- **Carbon Row** (`#151518`): Flat list body inside workbench containers (`divide-y` rows).
- **Carbon Recessed** (`#121215` / `#141417`): Status capsules, select inputs, search fields, and compound endpoint prefixes.
- **Carbon Border** (`#2a2a2f` structural, `#36363d` interactive hover): Crisp `1px` dividers defining geometry without drop shadows.
- **Zinc Ink Scale** (`#f4f4f5` primary, `#a1a1aa` secondary, `#71717a` muted): High-contrast legible hierarchy on dark carbon.

### Semantic (State Only)
- **Live Emerald** (`#34d399`): Active local bridge dot (`Bridge listening`), `aria2c ready`, `FFmpeg ready`, completed transfers, `High` confidence leftover labels, and safety shield icon.
- **Caution Amber** (`#f59e0b`): Standby/paused transfer state, running process warning icon, and `Medium` confidence leftover labels.
- **Alert Rose** (`#f87171`): Error messages, failed transfer status, and destructive hover affordance.
- **Windows Close Red** (`#e81123`): Hover background exclusively on the top-right frameless window Close button.

### Named Rules
- **The Single-Accent Rule.** Electric cobalt (`#2563eb` / `#3b82f6`) is the only brand/action color. Secondary controls always stay neutral carbon (`#222227`) — never assign competing amber, sky, or emerald borders to neighboring toolbar buttons.
- **The State-Only Semantic Rule.** Green, amber, and red appear only on live status dots, text badges, and icons reflecting real runtime state — never as decorative card backgrounds or marketing callout boxes.

## Typography

**Display & UI Font:** `Be Vietnam Pro` (self-hosted via `@fontsource/be-vietnam-pro`, weights `400`, `500`, `600`, `700`; fallback `"Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif`).
**Monospace Font:** System monospace (`ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`) strictly for technical data (URLs, hostnames, ports, file paths, registry keys, PIDs, hotkeys).

**Character:** Crisp geometric Vietnamese-first humanist sans with wide open counters and balanced diacritics, giving dense desktop tables and short button labels sharp legibility at `11px–14px`.

### Hierarchy
- **Headline** (`600`, `16px` / `1rem`, `1.35`, `-0.015em`): View titles (`Deep Uninstaller`, `Settings`).
- **Title** (`600`, `13px–14px`, `1.4`, `-0.01em`): Brand header (`Kestrel`), primary URL input text, and section sub-headings.
- **Body** (`400–500`, `13px` / `0.8125rem`, `1.5`): Queue filenames, installed app names, and settings rows.
- **Label** (`500`, `11.5px–12px`, `1.35`): Toolbar buttons, underline tabs, filter labels, metadata rows, and rail tile labels (`11px`).
- **Mono Data** (`400`, `11px–11.5px`, `1.45`): Bridge endpoint (`127.0.0.1:47921`), engine tags (`aria2c ×16`), install paths, registry keys, and keyboard shortcuts (`Alt+K`).

### Named Rules
- **The Tabular Data Rule.** Every dynamic numeric readout (clock, download speed, percentage, ETA, byte size, item count, PID, version) MUST use `tabular-nums` so columns never jitter during live updates.
- **The Offline Font Rule.** Never link external font CDNs; `Be Vietnam Pro` must stay self-hosted in `dist/assets/` to satisfy Kestrel's strict offline Tauri CSP (`font-src 'self'`).

## Layout

The Dashboard uses a fixed desktop workbench frame (`1100×720` default, `860×580` minimum) built around three persistent regions:

1. **Custom Top TitleBar (`44px` height)**: Full-width frameless chrome spanning above both rail and content. Draggable via `data-tauri-drag-region`; holds brand/version on the left and live engine status capsule + Update + Settings + native window controls on the right.
2. **Vertical Icon Rail (`78px` width)**: Fixed left column hosting primary workspaces (`Downloads`, `Uninstaller`) at the top and `Settings` pinned at the bottom.
3. **Scrollable Workbench Canvas (`flex-1`, `px-7 py-6`, `max-w-5xl` centered)**: Task-first vertical rhythm — top action/command bar, single bordered workbench container with flat `divide-y` list rows, and compact bottom utility bar when needed.

The **Dynamic Island** runs in a separate transparent always-on-top window centered `6px` below the primary monitor top edge (`160×34` idle, `256×38` active transfer/media/toast, `380×140` expanded spring panel).

## Elevation & Depth

Dashboard surfaces are **flat and tonally layered** — depth comes from crisp `1px` `#2a2a2f` borders and stepped neutral charcoal values (`#121215` → `#141416` → `#1a1a1e` → `#222227`), never from soft card drop shadows or glass blur.

Only the floating **Dynamic Island** overlay window uses elevation, casting a single deep ambient shadow against arbitrary Windows wallpapers and applications underneath.

### Shadow Vocabulary
- **Island Floating Ambient** (`box-shadow: 0 14px 34px -10px rgba(0, 0, 0, 0.88), inset 0 1px 0 rgba(255, 255, 255, 0.1)`): Exclusively on the floating Dynamic Island pill surface (`Island.tsx`).

### Named Rules
- **The Flat-Workbench Rule.** Inside the Dashboard window, never use drop shadows or backdrop-blur on panels, lists, or buttons; rely on tonal steps and `1px` borders.

## Shapes

- **Workbench Containers (`8px` / `rounded-lg`)**: Main queue panel, Uninstaller table container, Settings group blocks, and compound bridge bar.
- **Interactive Controls (`6px` / `rounded-md`)**: Primary/secondary buttons, selects, recessed inputs, status capsules, and icon action buttons.
- **Compact Tags (`4px` / `rounded`)**: Inline monospace engine tags (`aria2c ×16`) and count indicators.
- **Dynamic Island (`9999px` pill collapsed / `28px` radius expanded)**: Distinct hardware-like floating silhouette separated cleanly from the sharp desktop workbench.

## Components

### Buttons
Consistent `32px` (`h-8`) toolbar height and `28px` (`h-7`) dense row/footer height; crisp `6px` corners (`rounded-md`).
- **Primary**: Solid Electric Cobalt (`#2563eb`), pure white `600` text, `hover: #3b82f6`, `disabled: opacity-45`. Used once per action bar (`Download`, `Update & Restart`, `Uninstall`, `Move to Recycle Bin`).
- **Subtle / Secondary**: Carbon fill (`#222227`), `1px solid #2e2e35`, `#e4e4e7` text, `hover: #2a2a31` with `#3d3d46` border.
- **Icon Action**: Transparent `28×28` square (`rounded-md`), `#a1a1aa` icon, `hover: #292931` (`hover: bg-rose-500/15 text-rose-300` for cancel/remove).

### Inputs / Fields
- **Command Underline Input (Downloads URL bar)**: Transparent background, `1px` bottom stroke (`#34343c`), shifts cleanly to `#3b82f6` on focus with zero outer box clutter.
- **Recessed Field / Select (Uninstaller filters)**: `#141417` fill, `1px solid #2d2d34`, `6px` radius, `36px` height (`h-9`), `#3b82f6` focus border, paired with small `11px` top labels (`Application`, `Publisher`, `Minimum size`, `Sort`).
- **Compound Endpoint Bar**: Recessed `#131316` container with a `#202026` monospace prefix segment (`http://127.0.0.1:47921`) separated by a `1px` vertical border from its label.

### Navigation
- **Vertical Icon Rail (`NavRail.tsx`)**: Full-bleed `78px` column, centered icon (`18px`, `strokeWidth: 1.75`) stacked over `11px` label. Active state fills `#23252c` with a `2.5px` `#3b82f6` left edge indicator bar.
- **Underline Filter Tabs**: Borderless text tabs (`All`, `Active`, `Completed`) sitting flush on a `1px` bottom border with a `2px` `#3b82f6` active underline.

### Workbench Containers
- **Structured List Panel**: Single `8px`-radius `#1a1a1e` container (`1px solid #2a2a2f`) housing a header strip and a `#151518` list body separated by `1px solid #25252b` hairlines (`divide-y`), row hover `#1c1c21`. Never nest cards inside cards.

### Custom Frameless TitleBar (Signature Component)
`44px` (`h-11`) `#1a1a1d` chrome bar (`TitleBar.tsx`) combining `data-tauri-drag-region`, brand + version + host tag, a live `#121215` listening status capsule (`● Bridge listening at 127.0.0.1:47921 | aria2c ready [N]`), update check trigger, settings gear button, and native-proportioned `44×44` Minimize / Maximize / Close buttons.

### Dynamic Island (Signature Component)
Always-on-top spring-animated (`stiffness: 430, damping: 32, mass: 0.8`) obsidian `#111114` floating pill (`Island.tsx`) with cobalt `#3b82f6` active progress ring/bar, 4-second completion toast, SMTC media transport controls, and zero-focus-stealing Win32 behavior.

## Do's and Don'ts

### Do:
- **Do** keep one Electric Cobalt (`#2563eb`) primary CTA per toolbar or confirmation bar and style all neighboring utility actions in uniform subtle carbon (`#222227`).
- **Do** present queues, installed apps, leftovers, and settings inside flat hairline-divided workbench containers (`#1a1a1e` frame, `#151518` rows, `1px` `#25252b` dividers).
- **Do** place the primary user input or task immediately below the header with zero introductory marketing paragraphs.
- **Do** use `Be Vietnam Pro` for all UI copy and `tabular-nums` on every numeric value.
- **Do** keep all `TitleBar` empty space marked `data-tauri-drag-region` while leaving interactive buttons clickable without drag interference.

### Don't:
- **Don't** nest rounded cards inside cards or wrap every individual list row in its own floating `rounded-2xl` box.
- **Don't** add architecture explainers (such as "Lazy WebView" blurbs) or permanent multi-line safety lecture banners above working toolbars.
- **Don't** mix competing colored borders/fills (amber vs sky vs emerald buttons side-by-side) across toolbar controls.
- **Don't** use raw browser default checkboxes in settings panels; use styled accessible switches or cobalt-accented checkboxes inside dense multi-select tables.
- **Don't** load remote fonts from Google Fonts or CDNs; keep all typography bundled locally to honor Kestrel's CSP.
