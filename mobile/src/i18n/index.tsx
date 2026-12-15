import * as SecureStore from "expo-secure-store";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import { setLanguage as setApiLanguage } from "../api/client";
import { isLanguage, translate, type Language } from "./translate";

export { translate, type Language } from "./translate";

const KEY = "thudakkam.language";

interface I18n {
  language: Language;
  /** null until the stored choice has loaded; false when the person has not chosen yet. */
  chosen: boolean | null;
  setLanguage: (language: Language) => Promise<void>;
  t: (key: string, params?: Record<string, string | number>) => string;
}

const I18nContext = createContext<I18n | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [language, setLang] = useState<Language>("en");
  const [chosen, setChosen] = useState<boolean | null>(null);

  useEffect(() => {
    SecureStore.getItemAsync(KEY)
      .then((stored) => {
        if (isLanguage(stored)) {
          setLang(stored);
          setApiLanguage(stored);
          setChosen(true);
        } else {
          setChosen(false);
        }
      })
      .catch(() => setChosen(false));
  }, []);

  const setLanguage = useCallback(async (next: Language) => {
    setLang(next);
    setApiLanguage(next);
    setChosen(true);
    await SecureStore.setItemAsync(KEY, next).catch(() => undefined);
  }, []);

  const value = useMemo<I18n>(
    () => ({ language, chosen, setLanguage, t: (key, params) => translate(language, key, params) }),
    [language, chosen, setLanguage],
  );
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18n {
  const value = useContext(I18nContext);
  if (!value) throw new Error("useI18n must be used inside I18nProvider");
  return value;
}
