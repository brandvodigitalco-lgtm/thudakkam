/**
 * Server-side text in English and Malayalam. Messages are written in English in the code (the
 * same text as the Django backend), and the Malayalam comes from locale/ml.po, which was the
 * Django backend's translation file. Placeholders use the same `%(name)s` / `%(name)d` form.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export type Language = "en" | "ml";
export const LANGUAGES: Language[] = ["en", "ml"];

function unquote(line: string): string {
  const body = line.slice(line.indexOf('"') + 1, line.lastIndexOf('"'));
  return body.replace(/\\(["\\nt])/g, (_m, ch: string) => ({ n: "\n", t: "\t" })[ch] ?? ch);
}

/** Minimal .po reader: msgid / msgstr pairs with continuation lines; plurals use msgstr[0]. */
export function parsePo(text: string): Map<string, string> {
  const entries = new Map<string, string>();
  let id: string | null = null;
  let str: string | null = null;
  let target: "id" | "str" | null = null;
  let fuzzy = false;
  const flush = () => {
    if (id && str && !fuzzy) entries.set(id, str);
    id = str = null;
    target = null;
    fuzzy = false;
  };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("#,") && line.includes("fuzzy")) {
      flush();
      fuzzy = true;
    } else if (line.startsWith("msgid ")) {
      if (id !== null) flush();
      id = unquote(line);
      target = "id";
    } else if (line.startsWith("msgid_plural")) {
      target = null;
    } else if (line.startsWith("msgstr ") || line.startsWith("msgstr[0]")) {
      str = unquote(line);
      target = "str";
    } else if (line.startsWith("msgstr[")) {
      target = null;
    } else if (line.startsWith('"')) {
      if (target === "id") id = (id ?? "") + unquote(line);
      else if (target === "str") str = (str ?? "") + unquote(line);
    } else if (line === "") {
      flush();
    }
  }
  flush();
  return entries;
}

const here = dirname(fileURLToPath(import.meta.url));
const catalogues: Record<Language, Map<string, string>> = {
  en: new Map(),
  ml: new Map([
    ...parsePo(readFileSync(join(here, "../../locale/ml.django.po"), "utf8")),
    ...parsePo(readFileSync(join(here, "../../locale/ml.po"), "utf8")),
  ]),
};

export function translate(language: Language, message: string, params?: Record<string, string | number>): string {
  const text = (language === "en" ? undefined : catalogues[language].get(message)) ?? message;
  if (!params) return text;
  return text
    .replace(/%\((\w+)\)[sd]/g, (match, name: string) => (name in params ? String(params[name]) : match))
    .replace(/\{(\w+)\}/g, (match, name: string) => (name in params ? String(params[name]) : match)); // str.format() style
}

/** First supported language in an Accept-Language header; English otherwise (like Django's LocaleMiddleware). */
export function pickLanguage(header: string | undefined): Language {
  if (!header) return "en";
  const wanted = header
    .split(",")
    .map((part) => {
      const [tag = "", ...rest] = part.trim().split(";");
      const q = rest.find((p) => p.trim().startsWith("q="));
      return { tag: tag.toLowerCase(), q: q ? Number(q.trim().slice(2)) || 0 : 1 };
    })
    .filter((entry) => entry.q > 0)
    .sort((a, b) => b.q - a.q);
  for (const { tag } of wanted) {
    const base = tag.split("-")[0];
    if (base === "ml" || base === "en") return base;
  }
  return "en";
}
