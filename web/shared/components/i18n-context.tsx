"use client";

import { createContext, type ReactNode, useCallback, useContext, useMemo } from "react";

import { type Locale, type Params, translate } from "../i18n";

interface I18nValue {
  locale: Locale;
  t: (key: string, params?: Params) => string;
  formatDate: (iso: string | null | undefined) => string;
}

const I18nContext = createContext<I18nValue | null>(null);

export function I18nProvider({ locale, children }: { locale: Locale; children: ReactNode }) {
  const t = useCallback((key: string, params?: Params) => translate(locale, key, params), [locale]);
  const formatDate = useCallback(
    (iso: string | null | undefined) =>
      iso
        ? new Intl.DateTimeFormat(locale === "ml" ? "ml-IN" : "en-IN", {
            dateStyle: "medium",
            timeStyle: "short",
            timeZone: "Asia/Kolkata",
          }).format(new Date(iso))
        : "—",
    [locale],
  );
  const value = useMemo(() => ({ locale, t, formatDate }), [locale, t, formatDate]);
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  const value = useContext(I18nContext);
  if (!value) throw new Error("useI18n must be used inside <I18nProvider>");
  return value;
}
