"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { type ReactNode, useEffect, useState } from "react";

import { isMultilingual, type Locale, localePath, otherLocale, switchLocalePath } from "../i18n";
import { api } from "../lib/api";
import { Icon } from "./icons";
import { useI18n } from "./i18n-context";
import { Button, cx } from "./primitives";
import { ToastProvider } from "./toast";
import { I18nProvider } from "./i18n-context";

export function Providers({ locale, children }: { locale: Locale; children: ReactNode }) {
  return (
    <I18nProvider locale={locale}>
      <ToastProvider>{children}</ToastProvider>
    </I18nProvider>
  );
}

/** Placeholder horizontal lockup derived from the supplied logo (brand README: variant 1). */
export function Logo({ href, subtitle, onDark = false }: { href: string; subtitle?: string; onDark?: boolean }) {
  return (
    <Link href={href} className="flex items-center gap-2.5 no-underline hover:no-underline" aria-label="Thudakkam">
      {onDark ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src="/brand/mark-on-dark.png" alt="" width={40} height={40} className="h-10 w-10" />
      ) : (
        // The mark's light version on a maroon tile: its blue version clashes with the crimson theme.
        <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-maroon-900">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/mark-on-dark.png" alt="" width={34} height={34} className="h-[2.125rem] w-[2.125rem]" />
        </span>
      )}
      <span className="leading-tight">
        <span className={cx("block font-display text-xl italic", onDark ? "text-gold-200" : "text-maroon-900 dark:text-gold-200")}>
          Thudakkam
        </span>
        <span className={cx("hidden text-[0.65rem] font-semibold uppercase min-[400px]:block tracking-[0.3em] [&:lang(ml)]:tracking-normal", onDark ? "text-gold-200/80" : "text-gold-600 dark:text-gold-200/80")}>
          {subtitle ?? "Matrimony"}
        </span>
      </span>
    </Link>
  );
}

export function LanguageSwitcher({ className }: { className?: string }) {
  const { locale, t } = useI18n();
  const enabled = isMultilingual;
  const pathname = usePathname() ?? "/";
  const target = otherLocale(locale);
  const label = target === "ml" ? t("common.malayalam") : t("common.english");
  // Keep the query string and #fragment (e.g. ?next=… on the sign-in page) when switching.
  const [suffix, setSuffix] = useState("");
  useEffect(() => {
    const update = () => setSuffix(`${window.location.search}${window.location.hash}`);
    update();
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, [pathname]);
  if (!enabled) return null;
  return (
    <Link
      href={`${switchLocalePath(pathname, target)}${suffix}`}
      hrefLang={target}
      lang={target}
      title={t(target === "ml" ? "common.switchToMalayalam" : "common.switchToEnglish")}
      className={cx("inline-flex min-h-touch items-center rounded-md px-3 font-medium", className)}
    >
      {label}
      <span className="sr-only" lang={locale}>{`, ${t(target === "ml" ? "common.switchToMalayalam" : "common.switchToEnglish")}`}</span>
    </Link>
  );
}

export function SignOutButton({ variant = "secondary" }: { variant?: "secondary" | "ghost" | "inverse" }) {
  const { locale, t } = useI18n();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant={variant}
      loading={busy}
      onClick={async () => {
        setBusy(true);
        try {
          await api("/api/auth/logout", { method: "POST", locale });
        } finally {
          router.replace(localePath(locale, `/login`));
          router.refresh();
        }
      }}
    >
      {t("common.signOut")}
    </Button>
  );
}

export interface NavItem {
  href: string;
  label: string;
  /** Icon name from ./icons (sidebar and bottom tabs). */
  icon?: string;
  /** Sidebar group heading; consecutive items with the same group are listed together. */
  group?: string;
}

function isActive(pathname: string, href: string) {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** Top bar + sidebar navigation, with skip link and landmarks. On phones the sidebar becomes a
 * slide-over menu, and `tabs` (up to five) become a bottom tab bar. */
export function AppShell({
  logoHref,
  logoSubtitle,
  nav = [],
  moreNav = [],
  tabs = [],
  userName,
  children,
  topActions,
}: {
  logoHref: string;
  logoSubtitle?: string;
  nav?: NavItem[];
  /** Less-used pages, folded under "More" (open by itself on one of those pages). */
  moreNav?: NavItem[];
  tabs?: NavItem[];
  userName?: string;
  children: ReactNode;
  topActions?: ReactNode;
}) {
  const { t } = useI18n();
  const pathname = usePathname() ?? "";
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMenuOpen(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [menuOpen]);
  // Tab bar items are matched most-specific first, so only one is current.
  const currentTab = [...tabs].sort((a, b) => b.href.length - a.href.length).find((tab) => isActive(pathname, tab.href))?.href;

  // The most specific match wins, so /family/notes doesn't also mark /family.
  const currentHref = [...nav, ...moreNav].filter((item) => isActive(pathname, item.href)).sort((a, b) => b.href.length - a.href.length)[0]?.href;
  const renderItems = (items: NavItem[]) => (
    <ul className="space-y-0.5">
      {items.map((item, i) => {
        const active = item.href === currentHref;
        const heading = item.group && item.group !== items[i - 1]?.group ? item.group : null;
        return (
          <li key={item.href}>
            {heading && <p className={cx("px-3 pb-1 text-xs font-semibold uppercase tracking-wider text-muted [&:lang(ml)]:tracking-normal", i > 0 && "pt-5")}>{heading}</p>}
            <Link
              href={item.href}
              aria-current={active ? "page" : undefined}
              onClick={() => setMenuOpen(false)}
              className={cx(
                "flex min-h-touch items-center gap-3 rounded-xl px-3 font-medium no-underline transition-colors hover:no-underline",
                active ? "bg-rose-700 text-white shadow-md shadow-rose-700/25 dark:bg-gold-200 dark:text-maroon-900" : "text-fg hover:bg-rose-50 dark:hover:bg-accent-soft",
              )}
            >
              {item.icon && <Icon name={item.icon} className="h-5 w-5 shrink-0" />}
              <span className="min-w-0">{item.label}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
  const navList = (
    <>
      {renderItems(nav)}
      {moreNav.length > 0 && (
        <details className="group mt-2" open={moreNav.some((item) => item.href === currentHref) || undefined}>
          <summary className="flex min-h-touch cursor-pointer list-none items-center gap-3 rounded-xl px-3 font-medium text-fg hover:bg-rose-50 dark:hover:bg-accent-soft [&::-webkit-details-marker]:hidden">
            <Icon name="menu" className="h-5 w-5 shrink-0" />
            {t("common.more")}
            <span aria-hidden className="ml-auto pr-1 text-muted transition-transform group-open:rotate-90">›</span>
          </summary>
          <div className="mt-1">{renderItems(moreNav)}</div>
        </details>
      )}
    </>
  );

  return (
    <div className="min-h-screen">
      <a href="#main" className="th-skip-link">
        {t("common.skipToContent")}
      </a>
      <header className="sticky top-0 z-30 border-b border-white/10 bg-header text-header-fg shadow-sm">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 px-3 py-2 sm:px-6">
          <Logo href={logoHref} subtitle={logoSubtitle} onDark />
          <div className="flex items-center gap-1 sm:gap-2">
            {userName && <span className="hidden text-sm text-header-fg/90 md:inline">{t("common.signedInAs", { name: userName })}</span>}
            <LanguageSwitcher className="text-header-fg hover:bg-white/10 hover:no-underline" />
            {topActions && <div className="hidden sm:flex">{topActions}</div>}
            {(nav.length > 0 || topActions) && (
              <button
                type="button"
                className={cx("inline-flex min-h-touch min-w-touch items-center justify-center rounded-full hover:bg-white/10", nav.length > 0 ? "lg:hidden" : "sm:hidden")}
                aria-expanded={menuOpen}
                aria-controls="th-sidebar"
                onClick={() => setMenuOpen(true)}
              >
                <span className="sr-only">{t("common.menu")}</span>
                <Icon name="menu" className="h-6 w-6" />
              </button>
            )}
          </div>
        </div>
      </header>
      {menuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button type="button" aria-label={t("common.close")} className="absolute inset-0 h-full w-full bg-maroon-900/50 backdrop-blur-sm" onClick={() => setMenuOpen(false)} />
          <nav
            id="th-sidebar"
            aria-label={t("common.mainNavigation")}
            className="absolute right-0 top-0 flex h-full w-[min(20rem,88vw)] flex-col overflow-y-auto rounded-l-3xl bg-surface p-4 shadow-2xl"
          >
            <div className="mb-3 flex items-center justify-between">
              {userName ? <p className="truncate px-3 text-sm text-muted">{t("common.signedInAs", { name: userName })}</p> : <span />}
              <button type="button" className="inline-flex min-h-touch min-w-touch items-center justify-center rounded-full hover:bg-rose-50" onClick={() => setMenuOpen(false)}>
                <span className="sr-only">{t("common.close")}</span>
                <Icon name="close" className="h-6 w-6" />
              </button>
            </div>
            {navList}
            {topActions && <div className="mt-6 border-t border-line pt-4 [&_button]:w-full [&_button]:border-line [&_button]:text-fg">{topActions}</div>}
          </nav>
        </div>
      )}
      <div className="mx-auto flex max-w-7xl gap-8 px-4 py-6 sm:px-6">
        {nav.length > 0 && (
          <nav aria-label={t("common.mainNavigation")} className="hidden w-60 shrink-0 lg:block">
            <div className="sticky top-20 max-h-[calc(100vh-6rem)] overflow-y-auto pb-6 pr-1">{navList}</div>
          </nav>
        )}
        <main id="main" tabIndex={-1} className={cx("min-w-0 flex-1 focus:outline-none", tabs.length > 0 && "pb-28 lg:pb-0")}>
          {children}
        </main>
      </div>
      {tabs.length > 0 && (
        <nav aria-label={t("common.quickNavigation")} className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] shadow-[0_-10px_30px_-18px_rgb(84_12_36/0.45)] lg:hidden">
          <ul className="mx-auto flex max-w-md items-stretch justify-between px-2">
            {tabs.map((tab) => {
              const active = tab.href === currentTab;
              return (
                <li key={tab.href} className="min-w-0 flex-1">
                  <Link
                    href={tab.href}
                    aria-current={active ? "page" : undefined}
                    className={cx(
                      "relative flex min-h-[3.75rem] flex-col items-center justify-center gap-1 px-1 py-1.5 text-[0.7rem] [&:lang(ml)]:px-1 font-medium no-underline transition-colors hover:no-underline",
                      active ? "font-bold text-link before:absolute before:inset-x-3 before:top-0 before:h-[3px] before:rounded-b-full before:bg-primary" : "text-muted hover:text-fg",
                    )}
                  >
                    {tab.icon && <Icon name={tab.icon} className="h-5 w-5" />}
                    <span className="max-w-full truncate [&:lang(ml)]:text-[0.62rem]">{tab.label}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      )}
    </div>
  );
}

/** Sign-in, registration and recovery screens. On large screens a brand panel sits beside the
 * form; on phones it shrinks to a compact header so the form starts near the top. `highlights`
 * (member apps) lists what the platform promises; staff screens pass an empty list. `photo` fills
 * the panel, and a slim strip above the form on phones. */
export function AuthLayout({ children, homeHref, highlights, photo }: { children: ReactNode; homeHref: string; highlights?: string[]; photo?: ReactNode }) {
  const { t } = useI18n();
  const points = highlights ?? [t("auth.panel1"), t("auth.panel2"), t("auth.panel3")];
  return (
    <div className="flex min-h-screen flex-col lg:flex-row">
      <a href="#main" className="th-skip-link">
        {t("common.skipToContent")}
      </a>
      <aside
        className={cx(
          "relative hidden overflow-hidden bg-maroon-900 text-white lg:flex lg:w-[44%] lg:flex-col lg:justify-between lg:p-12",
          // Long forms scroll past the photo instead of stretching it.
          Boolean(photo) && "lg:sticky lg:top-0 lg:h-screen lg:min-h-[40rem]",
        )}
      >
        {photo ? (
          // Faces stay clear of the logo above and the words below, also on short laptop screens.
          <div aria-hidden className="absolute inset-x-0 top-0 h-[64%] [&>img]:h-full [&>img]:w-full [&>img]:object-[50%_8%]">
            {photo}
            <div className="absolute inset-0 bg-gradient-to-b from-maroon-900/40 via-transparent via-40% to-maroon-900" />
            <div className="absolute inset-0 bg-gradient-to-r from-maroon-900/95 via-maroon-900/60 via-20% to-transparent to-40%" />
          </div>
        ) : (
          <>
            <div aria-hidden className="absolute -right-24 -top-24 h-80 w-80 rounded-full bg-gold-200/10" />
            <div aria-hidden className="absolute -bottom-32 -left-20 h-96 w-96 rounded-full bg-rose-500/20" />
          </>
        )}
        <div aria-hidden className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-gold-600 via-gold-200 to-gold-600" />
        <Link href={homeHref} className="relative self-start" aria-label="Thudakkam">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/logo-stacked-on-dark.png" alt="" width={140} height={197} className={cx("h-auto", photo ? "w-[96px]" : "w-[120px]")} />
        </Link>
        <div className={cx("relative max-w-md", Boolean(photo) && "mb-6 mt-auto")}>
          <p className={cx("font-display italic leading-snug text-gold-200", photo ? "text-2xl" : "text-3xl")}>{t("common.tagline")}</p>
          {points.length > 0 && (
            <ul className={photo ? "mt-4 space-y-2" : "mt-8 space-y-4"}>
              {points.map((p) => (
                <li key={p} className="flex items-start gap-3 text-rose-50">
                  <span aria-hidden className="mt-1 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-gold-200 text-xs font-bold text-maroon-900">✓</span>
                  {p}
                </li>
              ))}
            </ul>
          )}
        </div>
        <p className="relative text-sm text-rose-100/80">{t("auth.panelFooter")}</p>
      </aside>
      <div className="flex flex-1 flex-col bg-bg">
        <div className="flex items-center justify-between gap-3 bg-gradient-to-b from-maroon-900 to-[#7B1236] px-4 pb-14 pt-3 text-white sm:px-6 lg:bg-none lg:pb-3 lg:text-fg">
          <span className="lg:invisible">
            <Logo href={homeHref} onDark />
          </span>
          <LanguageSwitcher />
        </div>
        {photo && (
          <div aria-hidden className="mx-auto -mt-11 w-full max-w-md px-4 lg:hidden [&>img]:h-36 [&>img]:w-full [&>img]:rounded-3xl">
            {photo}
          </div>
        )}
        <main id="main" className={cx("mx-auto flex w-full max-w-md flex-1 flex-col px-4 pb-12 lg:max-w-lg lg:pt-4", photo ? "pt-4 lg:justify-center" : "-mt-9 lg:mt-0 lg:justify-center")}>
          <div className="rounded-3xl border border-line/70 bg-surface p-6 shadow-[0_8px_30px_-12px_rgb(84_12_36/0.18)] sm:p-8">{children}</div>
        </main>
      </div>
    </div>
  );
}

/** "Step 2 of 3" progress for multi-step forms; the current step is announced to screen readers. */
/** `compact` shows only the current step's name, for journeys with many steps. */
export function StepIndicator({ steps, current, compact = false }: { steps: string[]; current: number; compact?: boolean }) {
  const { t } = useI18n();
  return (
    <nav aria-label={t("common.progress")} className="mb-6">
      {compact && current > 0 && (
        <p className="float-right text-sm font-semibold text-fg">{t("common.percentDone", { percent: Math.round((current / steps.length) * 100) })}</p>
      )}
      <p className="mb-2 text-sm font-medium text-muted">
        {t("common.stepOf", { step: current + 1, total: steps.length })}
        {/* On phones the labels under the bars would not fit, so the current one is shown here. */}
        <span className={cx("text-fg", !compact && "sm:hidden")} aria-hidden="true">
          {" · "}
          {steps[current]}
        </span>
      </p>
      <ol className="flex gap-1.5 sm:gap-2">
        {steps.map((label, i) => (
          <li key={label} aria-current={i === current ? "step" : undefined} className="min-w-0 flex-1">
            <span className={cx("block h-1.5 rounded-full", i <= current ? "bg-gold-400" : "bg-line")} />
            <span className={cx("sr-only", !compact && "sm:not-sr-only sm:mt-1.5 sm:block sm:break-words sm:text-xs", i === current ? "font-semibold text-fg" : "text-muted")}>{label}</span>
          </li>
        ))}
      </ol>
    </nav>
  );
}
