import { afterEach, describe, expect, it } from "vitest";

import { installWebviewHardening } from "./webviewHardening";

describe("installWebviewHardening", () => {
  let cleanup: (() => void) | null = null;

  afterEach(() => {
    cleanup?.();
    cleanup = null;
    document.body.innerHTML = "";
    window.getSelection()?.removeAllRanges();
  });

  it("blocks browser context menu on buttons/surfaces while preserving it in text inputs and textareas", () => {
    cleanup = installWebviewHardening({ allowDevReload: false });

    const btn = document.createElement("button");
    btn.textContent = "Downloads";
    const input = document.createElement("input");
    input.type = "text";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    const textarea = document.createElement("textarea");
    document.body.append(btn, input, checkbox, textarea);

    const btnEvt = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
    });
    btn.dispatchEvent(btnEvt);
    expect(btnEvt.defaultPrevented).toBe(true);

    const checkboxEvt = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
    });
    checkbox.dispatchEvent(checkboxEvt);
    expect(checkboxEvt.defaultPrevented).toBe(true);

    const inputEvt = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
    });
    input.dispatchEvent(inputEvt);
    expect(inputEvt.defaultPrevented).toBe(false);

    const textareaEvt = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
    });
    textarea.dispatchEvent(textareaEvt);
    expect(textareaEvt.defaultPrevented).toBe(false);
  });

  it("blocks browser-only shortcuts (Ctrl+P, Ctrl+R, F5, Ctrl+S, Alt+Left, F7) in production mode", () => {
    cleanup = installWebviewHardening({ allowDevReload: false });

    const blocked: KeyboardEventInit[] = [
      { key: "p", ctrlKey: true },
      { key: "r", ctrlKey: true },
      { key: "s", ctrlKey: true },
      { key: "u", ctrlKey: true },
      { key: "F5" },
      { key: "F7" },
      { key: "ArrowLeft", altKey: true },
    ];

    for (const init of blocked) {
      const evt = new KeyboardEvent("keydown", {
        ...init,
        bubbles: true,
        cancelable: true,
      });
      window.dispatchEvent(evt);
      expect(evt.defaultPrevented).toBe(true);
    }

    // Standard editing shortcuts like Ctrl+C / Ctrl+V remain untouched.
    const copyEvt = new KeyboardEvent("keydown", {
      key: "c",
      ctrlKey: true,
      bubbles: true,
      cancelable: true,
    });
    window.dispatchEvent(copyEvt);
    expect(copyEvt.defaultPrevented).toBe(false);
  });
});
