import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import { en, type TranslationKey } from "./locales/en";
import { vi } from "./locales/vi";
import {
  getAppSettings,
  onAppLanguageChanged,
  setAppLanguage,
  type AppLanguage,
} from "./tauri";

const LANG_STORAGE_KEY = "kestrel.lang";

const DICTIONARIES: Record<AppLanguage, Record<TranslationKey, string>> = {
  en,
  vi,
};

export function normalizeLanguage(raw?: string | null): AppLanguage {
  return raw?.trim().toLowerCase() === "vi" ? "vi" : "en";
}

export function getInitialLanguage(): AppLanguage {
  if (typeof window !== "undefined") {
    const injected = (window as Window & { __KESTREL_LANG__?: string })
      .__KESTREL_LANG__;
    if (injected === "vi" || injected === "en") {
      return injected;
    }
    try {
      const stored = window.localStorage.getItem(LANG_STORAGE_KEY);
      if (stored === "vi" || stored === "en") {
        return stored;
      }
    } catch {
      // Ignore storage access restrictions.
    }
  }
  return "en";
}

interface I18nContextValue {
  lang: AppLanguage;
  setLanguage: (next: AppLanguage) => Promise<void>;
  t: (key: TranslationKey) => string;
  tx: (enText: string, viText: string) => string;
}

const I18nContext = createContext<I18nContextValue>({
  lang: "en",
  setLanguage: async () => {},
  t: (key) => en[key],
  tx: (enText) => enText,
});

export function I18nProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<AppLanguage>(() => getInitialLanguage());

  useEffect(() => {
    let active = true;
    void getAppSettings()
      .then((settings) => {
        if (!active || !settings.language) return;
        const normalized = normalizeLanguage(settings.language);
        setLangState(normalized);
        try {
          window.localStorage.setItem(LANG_STORAGE_KEY, normalized);
        } catch {
          // Ignore storage errors.
        }
      })
      .catch(() => {});

    let unlisten: (() => void) | null = null;
    void onAppLanguageChanged((incoming) => {
      if (!active) return;
      const normalized = normalizeLanguage(incoming);
      setLangState(normalized);
      try {
        window.localStorage.setItem(LANG_STORAGE_KEY, normalized);
      } catch {
        // Ignore storage errors.
      }
    }).then((fn) => {
      unlisten = fn;
    });

    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  const setLanguage = useCallback(async (next: AppLanguage) => {
    const normalized = normalizeLanguage(next);
    setLangState(normalized);
    try {
      window.localStorage.setItem(LANG_STORAGE_KEY, normalized);
    } catch {
      // Ignore storage errors.
    }
    await setAppLanguage(normalized).catch(() => {});
  }, []);

  const t = useCallback(
    (key: TranslationKey): string => DICTIONARIES[lang][key] ?? en[key],
    [lang],
  );

  const tx = useCallback(
    (enText: string, viText: string): string => (lang === "vi" ? viText : enText),
    [lang],
  );

  const value = useMemo(
    () => ({ lang, setLanguage, t, tx }),
    [lang, setLanguage, t, tx],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
