"use client";

import { isMultilingual, type Locale, otherLocale, switchLocalePath } from "@thudakkam/shared/i18n";
import { useEffect, useState } from "react";

import { Globe } from "./icons";

/* Link to the same page in the other language. The server renders the plain path; once the page
 * runs, the link also carries the current query string and #section, so a visitor reading the FAQ
 * in English lands on the FAQ in Malayalam. It is a normal link (a full page load), so the new
 * page gets the right <html lang>, fonts and metadata, and the middleware remembers the choice in
 * the th-locale cookie for later visits to "/". */
export function LanguageSwitch({
  locale,
  label,
  variant = "pill",
  className = "",
}: {
  locale: Locale;
  /** What the link does, in the current language, e.g. "Read this site in Malayalam". */
  label: string;
  variant?: "pill" | "row" | "plain";
  className?: string;
}) {
  const target = otherLocale(locale);
  const name = target === "ml" ? "മലയാളം" : "English";
  const [href, setHref] = useState(`/${target}`);

  useEffect(() => {
    const update = () => {
      const { pathname, search, hash } = window.location;
      setHref(`${switchLocalePath(pathname, target)}${search}${hash}`);
    };
    update();
    window.addEventListener("hashchange", update);
    window.addEventListener("popstate", update);
    return () => {
      window.removeEventListener("hashchange", update);
      window.removeEventListener("popstate", update);
    };
  }, [target]);

  // Also refresh just before use, in case the hash changed without an event.
  const refresh = () => {
    const { pathname, search, hash } = window.location;
    setHref(`${switchLocalePath(pathname, target)}${search}${hash}`);
  };

  const styles = {
    pill: "inline-flex min-h-[2.5rem] items-center gap-2 rounded-full border border-maroon-900/15 bg-white px-3.5 text-sm font-semibold text-maroon-900 transition-colors hover:border-maroon-900/40 hover:bg-rose-50",
    row: "flex min-h-[3.25rem] w-full items-center justify-between gap-3 rounded-2xl border border-maroon-900/10 bg-rose-50 px-4 text-base font-semibold text-maroon-900 transition-colors hover:bg-rose-50",
    plain: "inline-flex min-h-touch items-center gap-2 text-sm font-semibold",
  }[variant];

  if (!isMultilingual) return null;
  return (
    <a
      href={href}
      hrefLang={target}
      lang={target}
      title={label}
      onPointerEnter={refresh}
      onFocus={refresh}
      className={`${styles} no-underline hover:no-underline ${className}`}
    >
      <Globe className="h-[1.125rem] w-[1.125rem] shrink-0" />
      <span className={variant === "row" ? "flex-1" : undefined}>
        {name}
        {/* The visible name stays first in the accessible name (WCAG 2.5.3); this adds what it does. */}
        <span className="sr-only" lang={locale}>{`, ${label}`}</span>
      </span>
      {variant === "row" && <span aria-hidden className="text-sm font-medium text-muted">{target.toUpperCase()}</span>}
    </a>
  );
}
