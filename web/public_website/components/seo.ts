import { enabledLocales, isMultilingual, type Locale, localePath } from "@thudakkam/shared/i18n";
import { siteUrls } from "@thudakkam/shared/server/urls";
import type { Metadata } from "next";

/** Canonical and hreflang links for a page that exists in both languages. `path` is the part
 * after the locale ("" for the homepage, "/legal/terms" for a legal page). */
export function languageAlternates(locale: Locale, path: string): Metadata["alternates"] {
  const base = siteUrls().publicSite.replace(/\/$/, "");
  const url = (l: Locale) => `${base}${localePath(l, path)}`;
  if (!isMultilingual) return { canonical: url(locale) };
  return {
    canonical: url(locale),
    languages: {
      ...Object.fromEntries(enabledLocales.map((l) => [l, url(l)])),
      "x-default": url("en"),
    },
  };
}
