import { useCallback, useEffect, useState } from "react";

import { setAppTheme, type KestrelTheme } from "./tauri";

const THEME_STORAGE_KEY = "kestrel:theme";

export function normalizeTheme(raw: string | null | undefined): KestrelTheme {
  return raw === "dark" ? "dark" : "light";
}

export function getInitialTheme(): KestrelTheme {
  if (typeof window === "undefined") {
    return "light";
  }
  const injected = window.__KESTREL_THEME__;
  if (injected === "light" || injected === "dark") {
    return injected;
  }
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === "light" || stored === "dark") {
      return stored;
    }
  } catch {
    // Ignore storage read errors in restricted contexts.
  }
  return "light";
}

export function applyTheme(theme: KestrelTheme): void {
  if (typeof document === "undefined") {
    return;
  }
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
}

export function useTheme() {
  const [theme, setThemeState] = useState<KestrelTheme>(() => {
    const initial = getInitialTheme();
    applyTheme(initial);
    return initial;
  });

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key === THEME_STORAGE_KEY && event.newValue) {
        const next = normalizeTheme(event.newValue);
        applyTheme(next);
        setThemeState(next);
      }
    };
    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, []);

  const setTheme = useCallback((next: KestrelTheme) => {
    const normalized = normalizeTheme(next);
    applyTheme(normalized);
    setThemeState(normalized);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, normalized);
    } catch {
      // Ignore storage write errors.
    }
    void setAppTheme(normalized).catch(() => {
      // Ignore persistence errors in browser preview.
    });
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme(theme === "light" ? "dark" : "light");
  }, [setTheme, theme]);

  const syncFromSettings = useCallback((savedTheme: string | undefined) => {
    if (savedTheme !== "light" && savedTheme !== "dark") {
      return;
    }
    applyTheme(savedTheme);
    setThemeState(savedTheme);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, savedTheme);
    } catch {
      // Ignore storage write errors.
    }
  }, []);

  return {
    theme,
    setTheme,
    toggleTheme,
    syncFromSettings,
  };
}
