"use client";

import { Logo } from "@thudakkam/shared/components";
import type { Locale } from "@thudakkam/shared/i18n";
import { useCallback, useEffect, useRef, useState } from "react";

import { LanguageSwitch } from "./language-switch";
import { ArrowRight, Menu, XMark } from "./icons";
import { isMultilingual, localePath } from "@thudakkam/shared/i18n";

export interface HeaderLabels {
  nav: string;
  menuOpen: string;
  menuClose: string;
  language: string;
  switchTo: string;
  signIn: string;
  register: string;
  haveAccount: string;
}

/* Sticky site header. The language switch is always in the bar itself, at every width, so it is
 * never hidden behind the menu. Below the full-nav breakpoint the section links, sign-in and
 * registration move into a sheet that opens under the bar; the language option is repeated at the
 * top of that sheet as a large row. */
export function SiteHeader({
  locale,
  links,
  labels,
  signInHref,
  registerHref,
}: {
  locale: Locale;
  /** `secondary` links leave the desktop bar on narrower desktops (they stay in the footer and in the page). */
  links: { href: string; label: string; secondary?: boolean }[];
  labels: HeaderLabels;
  signInHref: string;
  registerHref: string;
}) {
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  // Malayalam labels are longer, so the full desktop nav needs a little more room.
  const full = locale === "ml" ? "xl" : "lg";

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 8);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  const close = useCallback((returnFocus = true) => {
    setOpen(false);
    if (returnFocus) button.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
      if (e.key === "Tab" && sheet.current) {
        // Keep keyboard focus inside the open menu (the toggle button counts as inside).
        const items = [button.current, ...sheet.current.querySelectorAll<HTMLElement>("a, button")].filter(Boolean) as HTMLElement[];
        const first = items[0];
        const last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last?.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first?.focus();
        }
      }
    };
    const onResize = () => {
      if (window.matchMedia(`(min-width: ${full === "xl" ? 1280 : 1024}px)`).matches) close(false);
    };
    // Tapping anywhere outside the bar and the menu closes it.
    const onPointer = (e: PointerEvent) => {
      const header = sheet.current?.closest("header");
      if (header && !header.contains(e.target as Node)) close(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    window.addEventListener("resize", onResize);
    sheet.current?.querySelector<HTMLElement>("a")?.focus();
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("resize", onResize);
    };
  }, [open, close, full]);

  const navShow = full === "xl" ? "hidden xl:flex" : "hidden lg:flex";
  const menuShow = full === "xl" ? "xl:hidden" : "lg:hidden";

  return (
    <header
      className={`sticky top-0 z-40 bg-maroon-900 text-white transition-shadow duration-300 ${scrolled || open ? "shadow-[0_10px_30px_-14px_rgb(42_6_18/0.7)]" : ""}`}
    >
      <div className="mx-auto flex h-[4.25rem] max-w-site items-center gap-3 px-4 sm:h-[4.75rem] sm:px-6 lg:px-8">
        <div className="mr-auto shrink-0">
          <Logo href={localePath(locale)} onDark />
        </div>

        <nav aria-label={labels.nav} className={`${navShow} items-center gap-1`}>
          {links.map((l) => (
            <a
              key={l.href}
              href={l.href}
              className={`relative min-h-[2.75rem] items-center whitespace-nowrap px-3 [&:lang(ml)]:px-2.5 ${l.secondary ? (full === "xl" ? "hidden 2xl:inline-flex" : "hidden xl:inline-flex") : "inline-flex"} text-[0.9375rem] font-semibold text-white/85 no-underline transition-colors after:absolute after:inset-x-3 after:bottom-2 after:h-px after:origin-left after:scale-x-0 after:bg-gold-200 after:transition-transform hover:text-white hover:no-underline hover:after:scale-x-100`}
            >
              {l.label}
            </a>
          ))}
        </nav>

        <div className="flex items-center gap-2">
          <LanguageSwitch locale={locale} label={labels.switchTo} />
          <a href={signInHref} className={`${navShow} min-h-[2.75rem] items-center whitespace-nowrap rounded-full px-4 text-[0.9375rem] font-bold text-white no-underline ring-1 ring-inset ring-white/40 transition-colors hover:bg-white/10 hover:no-underline`}>
            {labels.signIn}
          </a>
          <a href={registerHref} className={`${navShow} min-h-[2.75rem] items-center whitespace-nowrap rounded-full bg-gold-200 px-5 text-[0.9375rem] font-bold text-maroon-900 no-underline transition-colors hover:bg-white hover:no-underline`}>
            {labels.register}
          </a>
          <button
            ref={button}
            type="button"
            aria-expanded={open}
            aria-controls="th-menu"
            onClick={() => setOpen((o) => !o)}
            className={`${menuShow} inline-flex h-11 w-11 items-center justify-center rounded-full text-white ring-1 ring-inset ring-white/40 transition-colors hover:bg-white/10`}
          >
            {open ? <XMark className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            <span className="sr-only">{open ? labels.menuClose : labels.menuOpen}</span>
          </button>
        </div>
      </div>

      {/* Mobile and tablet menu. Hidden (and out of the tab order) while closed. */}
      <div className={`${menuShow}`}>
        <div
          id="th-menu"
          ref={sheet}
          data-open={open}
          className={`th-sheet absolute inset-x-0 top-full max-h-[calc(100dvh-4.25rem)] overflow-y-auto border-b border-maroon-900/10 bg-white shadow-[0_24px_40px_-24px_rgb(84_12_36/0.45)] ${
            open ? "visible translate-y-0 opacity-100" : "invisible -translate-y-2 opacity-0"
          }`}
        >
          <div className="mx-auto max-w-site space-y-5 px-4 pb-6 pt-4 sm:px-6">
            {/* Shown only while more than one language is switched on (see enabledLocales). */}
            {isMultilingual && (
            <div>
                <p className="mb-2 text-xs font-bold uppercase tracking-[0.14em] text-muted [&:lang(ml)]:text-sm [&:lang(ml)]:normal-case [&:lang(ml)]:tracking-normal">{labels.language}</p>
                <LanguageSwitch locale={locale} label={labels.switchTo} variant="row" />
              </div>
            )}
            <nav aria-label={labels.nav}>
              <ul className="divide-y divide-maroon-900/10 border-y border-maroon-900/10">
                {links.map((l) => (
                  <li key={l.href}>
                    <a
                      href={l.href}
                      onClick={() => close(false)}
                      className="flex min-h-[3.25rem] items-center justify-between text-[1.0625rem] font-semibold text-maroon-900 no-underline hover:no-underline"
                    >
                      {l.label}
                      <ArrowRight className="h-4 w-4 text-maroon-900/40" />
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
            <div className="grid gap-3 sm:grid-cols-2">
              <a href={registerHref} className="inline-flex min-h-[3.25rem] items-center justify-center rounded-full bg-rose-700 px-6 font-bold text-white no-underline hover:bg-maroon-900 hover:no-underline">
                {labels.register}
              </a>
              <a href={signInHref} className="inline-flex min-h-[3.25rem] items-center justify-center rounded-full border border-maroon-900/20 px-6 font-semibold text-maroon-900 no-underline hover:bg-maroon-900/5 hover:no-underline">
                <span className="mr-1.5 font-normal text-muted">{labels.haveAccount}</span> {labels.signIn}
              </a>
            </div>
          </div>
        </div>
      </div>
    </header>
  );
}
