import en from "./en.json";
import enabled from "./enabled.json";
import ml from "./ml.json";

export const locales = ["en", "ml"] as const;
export type Locale = (typeof locales)[number];
export const defaultLocale: Locale = "en";
/**
 * Languages offered to people right now. The owner asked (2026-12-12) for English only for the
 * time being; the Malayalam text in ml.json stays maintained so it can be switched back on by
 * adding "ml" to enabled.json. Disabled languages redirect to English, their switches are hidden
 * and next-config.mjs leaves their text out of what visitors download.
 */
export const enabledLocales: readonly Locale[] = enabled as Locale[];
export const isMultilingual = enabledLocales.length > 1;

/**
 * The address of a page in a language. With one language switched on, addresses carry no
 * language part at all (thudakkam.in/, not thudakkam.in/en); the middleware maps them to the
 * English pages. `path` is the part after the language, starting with "/" ("" for home).
 */
export function localePath(locale: Locale | string, path = ""): string {
  if (isMultilingual) return `/${locale}${path}`;
  return path || "/";
}

export function isEnabledLocale(value: unknown): boolean {
  return isLocale(value) && enabledLocales.includes(value);
}
export type Dictionary = typeof en;
export type Params = Record<string, string | number>;

const dictionaries: Record<Locale, Dictionary> = { en, ml: ml as Dictionary };

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (locales as readonly string[]).includes(value);
}

export function getDictionary(locale: Locale): Dictionary {
  return dictionaries[locale] ?? dictionaries.en;
}

function lookup(dict: unknown, key: string): string | undefined {
  let node: unknown = dict;
  for (const part of key.split(".")) {
    if (node && typeof node === "object" && part in (node as Record<string, unknown>)) {
      node = (node as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }
  return typeof node === "string" ? node : undefined;
}

/** Translate a dotted key with {placeholder} interpolation. Falls back to English, then the key. */
export function translate(locale: Locale, key: string, params?: Params): string {
  const template = lookup(getDictionary(locale), key) ?? lookup(dictionaries.en, key) ?? key;
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match,
  );
}

export function otherLocale(locale: Locale): Locale {
  return locale === "en" ? "ml" : "en";
}

/** Replace the leading /en or /ml segment of a path. */
export function switchLocalePath(pathname: string, target: Locale): string {
  const parts = pathname.split("/");
  if (isLocale(parts[1])) {
    parts[1] = target;
    return parts.join("/") || `/${target}`;
  }
  return `/${target}${pathname === "/" ? "" : pathname}`;
}
