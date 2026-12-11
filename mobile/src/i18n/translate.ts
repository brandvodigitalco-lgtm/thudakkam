import webEn from "../../../web/shared/i18n/en.json";
import webMl from "../../../web/shared/i18n/ml.json";
import mobileEn from "./mobile.en.json";
import mobileMl from "./mobile.ml.json";

export type Language = "en" | "ml";
export const LANGUAGES: Language[] = ["en", "ml"];

type Dict = Record<string, unknown>;

/** Web dictionaries are shared with the website; app-only text sits under the `mobile` namespace. */
const dictionaries: Record<Language, Dict> = {
  en: { ...(webEn as Dict), mobile: mobileEn },
  ml: { ...(webMl as Dict), mobile: mobileMl },
};

function lookup(dict: Dict, key: string): string | undefined {
  let node: unknown = dict;
  for (const part of key.split(".")) {
    if (!node || typeof node !== "object") return undefined;
    node = (node as Dict)[part];
  }
  return typeof node === "string" ? node : undefined;
}

/** `t("auth.codeHint", {phone})`. Falls back to English, then to the key itself. */
export function translate(language: Language, key: string, params?: Record<string, string | number>): string {
  const text = lookup(dictionaries[language], key) ?? lookup(dictionaries.en, key) ?? key;
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (match, name: string) => (name in params ? String(params[name]) : match));
}

export function hasKey(language: Language, key: string): boolean {
  return lookup(dictionaries[language], key) !== undefined;
}

export function isLanguage(value: unknown): value is Language {
  return value === "en" || value === "ml";
}
