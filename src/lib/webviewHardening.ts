const NON_TEXT_INPUT_TYPES = new Set([
  "button",
  "checkbox",
  "color",
  "file",
  "hidden",
  "image",
  "radio",
  "range",
  "reset",
  "submit",
]);

function isEditableTextTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  if (target.isContentEditable) {
    return true;
  }
  const editable = target.closest(
    'input, textarea, [contenteditable="true"], [contenteditable=""]',
  );
  if (!editable) {
    return false;
  }
  if (editable instanceof HTMLTextAreaElement) {
    return !editable.disabled;
  }
  if (editable instanceof HTMLInputElement) {
    return (
      !editable.disabled &&
      !NON_TEXT_INPUT_TYPES.has((editable.type || "text").toLowerCase())
    );
  }
  return true;
}

function hasActiveTextSelection(): boolean {
  const selection = window.getSelection();
  return Boolean(selection && selection.toString().trim().length > 0);
}

export interface WebviewHardeningOptions {
  /** Allow F5 / Ctrl+R reload shortcuts during local Vite development. */
  allowDevReload?: boolean;
}

/**
 * Suppresses default WebView2 browser chrome (context menu, Print, Save Webpage,
 * browser Back/Forward, Caret Browsing F7, and production reload shortcuts) so
 * Kestrel behaves like a native Windows desktop app across Island, Dashboard,
 * and Capture windows while keeping native Cut/Copy/Paste inside text inputs.
 */
export function installWebviewHardening(
  options: WebviewHardeningOptions = {},
): () => void {
  const allowDevReload = options.allowDevReload ?? import.meta.env.DEV;

  const onContextMenu = (event: MouseEvent) => {
    if (event.defaultPrevented) {
      return;
    }
    if (isEditableTextTarget(event.target) || hasActiveTextSelection()) {
      return;
    }
    event.preventDefault();
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented) {
      return;
    }
    const mod = event.ctrlKey || event.metaKey;
    const key = event.key;
    const lower = key.toLowerCase();

    // Prevent bare Left-Alt taps from activating Chromium/WebView2's hidden menu bar
    // (which otherwise traps global Alt+S / Alt+K hotkeys when Dashboard is focused).
    // Leave AltGr (`ctrlKey && altKey` or `AltGraph`) untouched for international keyboards.
    if (key === "Alt" && !event.ctrlKey) {
      event.preventDefault();
      return;
    }

    // Always block browser-only chrome shortcuts that have no desktop meaning here.
    if (
      (mod && (lower === "p" || lower === "u" || lower === "j")) ||
      (event.altKey && (key === "ArrowLeft" || key === "ArrowRight")) ||
      key === "F7"
    ) {
      event.preventDefault();
      return;
    }

    // Block WebView2 "Save webpage as..." unless a window (e.g. Capture) already handled Ctrl+S.
    if (mod && lower === "s") {
      event.preventDefault();
      return;
    }

    // Prevent accidental full WebView reloads in release builds.
    if (!allowDevReload && (key === "F5" || (mod && lower === "r"))) {
      event.preventDefault();
    }
  };

  window.addEventListener("contextmenu", onContextMenu);
  window.addEventListener("keydown", onKeyDown);

  return () => {
    window.removeEventListener("contextmenu", onContextMenu);
    window.removeEventListener("keydown", onKeyDown);
  };
}
