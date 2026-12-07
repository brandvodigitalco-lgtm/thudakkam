"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { type ReactNode, useState } from "react";

import { type Locale, otherLocale, switchLocalePath } from "../i18n";
import { api } from "../lib/api";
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
    <Link href={href} className="flex items-center gap-2.5 no-underline hover:no-underline" aria-label="THUDAKKAM">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/mark.png" alt="" width={40} height={40} className={cx("h-10 w-10", onDark && "rounded-md bg-white p-0.5")} />
      <span className="leading-tight">
        <span className={cx("block font-display text-xl italic", onDark ? "text-gold-200" : "text-navy-900 dark:text-gold-200")}>
          Thudakkam
        </span>
        <span className={cx("block text-[0.65rem] font-semibold uppercase tracking-[0.3em] [&:lang(ml)]:tracking-normal", onDark ? "text-gold-200/80" : "text-gold-600")}>
          {subtitle ?? "Matrimony"}
        </span>
      </span>
    </Link>
  );
}

export function LanguageSwitcher({ className }: { className?: string }) {
  const { locale, t } = useI18n();
  const pathname = usePathname() ?? "/";
  const target = otherLocale(locale);
  const label = target === "ml" ? t("common.malayalam") : t("common.english");
  return (
    <Link
      href={switchLocalePath(pathname, target)}
      hrefLang={target}
      lang={target}
      aria-label={t("common.switchLanguage", { language: label })}
      className={cx("inline-flex min-h-touch items-center rounded-md px-3 font-medium", className)}
    >
      {label}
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
          router.replace(`/${locale}/login`);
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
}

/** Top bar + optional sidebar navigation, with skip link and landmarks. */
export function AppShell({
  logoHref,
  logoSubtitle,
  nav = [],
  userName,
  children,
  topActions,
}: {
  logoHref: string;
  logoSubtitle?: string;
  nav?: NavItem[];
  userName?: string;
  children: ReactNode;
  topActions?: ReactNode;
}) {
  const { t } = useI18n();
  const pathname = usePathname() ?? "";
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <div className="min-h-screen">
      <a href="#main" className="th-skip-link">
        {t("common.skipToContent")}
      </a>
      <header className="sticky top-0 z-30 border-b border-navy-900/20 bg-header text-header-fg">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-2 sm:px-6">
          <Logo href={logoHref} subtitle={logoSubtitle} onDark />
          <div className="flex items-center gap-2">
            {userName && <span className="hidden text-sm text-header-fg/90 md:inline">{t("common.signedInAs", { name: userName })}</span>}
            <LanguageSwitcher className="text-header-fg hover:bg-white/10 hover:no-underline" />
            {topActions}
            {nav.length > 0 && (
              <button
                type="button"
                className="inline-flex min-h-touch min-w-touch items-center justify-center rounded-md hover:bg-white/10 lg:hidden"
                aria-expanded={menuOpen}
                aria-controls="th-sidebar"
                onClick={() => setMenuOpen((v) => !v)}
              >
                <span className="sr-only">{t("common.menu")}</span>
                <svg aria-hidden width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M4 6h16M4 12h16M4 18h16" />
                </svg>
              </button>
            )}
          </div>
        </div>
      </header>
      <div className="mx-auto flex max-w-7xl gap-8 px-4 py-6 sm:px-6">
        {nav.length > 0 && (
          <nav
            id="th-sidebar"
            aria-label={t("common.mainNavigation")}
            className={cx("w-56 shrink-0 lg:block", menuOpen ? "block" : "hidden")}
          >
            <ul className="space-y-1">
              {nav.map((item) => {
                const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      aria-current={active ? "page" : undefined}
                      onClick={() => setMenuOpen(false)}
                      className={cx(
                        "flex min-h-touch items-center rounded-md px-3 font-medium no-underline hover:no-underline",
                        active ? "bg-blue-50 text-navy-900 dark:bg-accent-soft dark:text-gold-200" : "text-fg hover:bg-blue-50/60 dark:hover:bg-accent-soft",
                      )}
                    >
                      {item.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>
        )}
        <main id="main" tabIndex={-1} className="min-w-0 flex-1 focus:outline-none">
          {children}
        </main>
      </div>
    </div>
  );
}

/** Sign-in, registration and recovery screens. On large screens a brand panel sits beside the
 * form; on phones it shrinks to a compact header so the form starts near the top. `highlights`
 * (member apps) lists what the platform promises; staff screens pass an empty list. */
export function AuthLayout({ children, homeHref, highlights }: { children: ReactNode; homeHref: string; highlights?: string[] }) {
  const { t } = useI18n();
  const points = highlights ?? [t("auth.panel1"), t("auth.panel2"), t("auth.panel3")];
  return (
    <div className="flex min-h-screen flex-col lg:flex-row">
      <a href="#main" className="th-skip-link">
        {t("common.skipToContent")}
      </a>
      <aside className="relative hidden overflow-hidden bg-navy-900 text-white lg:flex lg:w-[44%] lg:flex-col lg:justify-between lg:p-12">
        <div aria-hidden className="absolute -right-24 -top-24 h-80 w-80 rounded-full bg-gold-200/10" />
        <div aria-hidden className="absolute -bottom-32 -left-20 h-96 w-96 rounded-full bg-blue-500/20" />
        <div aria-hidden className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-gold-600 via-gold-200 to-gold-600" />
        <Link href={homeHref} className="relative self-start" aria-label="THUDAKKAM">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/logo-stacked.png" alt="" width={140} height={197} className="h-auto w-[120px] rounded-xl bg-white p-2.5 shadow-lg" />
        </Link>
        <div className="relative max-w-md">
          <p className="font-display text-3xl italic leading-snug text-gold-200">{t("common.tagline")}</p>
          {points.length > 0 && (
            <ul className="mt-8 space-y-4">
              {points.map((p) => (
                <li key={p} className="flex items-start gap-3 text-blue-50">
                  <span aria-hidden className="mt-1 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-gold-200 text-xs font-bold text-navy-900">✓</span>
                  {p}
                </li>
              ))}
            </ul>
          )}
        </div>
        <p className="relative text-sm text-blue-100/80">{t("auth.panelFooter")}</p>
      </aside>
      <div className="flex flex-1 flex-col bg-bg">
        <div className="flex items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <span className="lg:invisible">
            <Logo href={homeHref} />
          </span>
          <LanguageSwitcher />
        </div>
        <main id="main" className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 pb-12 pt-4 lg:max-w-lg">
          <div className="rounded-lg border border-line bg-surface p-6 shadow-sm sm:p-8">{children}</div>
        </main>
      </div>
    </div>
  );
}

/** "Step 2 of 3" progress for multi-step forms; the current step is announced to screen readers. */
export function StepIndicator({ steps, current }: { steps: string[]; current: number }) {
  const { t } = useI18n();
  return (
    <nav aria-label={t("common.progress")} className="mb-6">
      <p className="mb-2 text-sm font-medium text-muted">
        {t("common.stepOf", { step: current + 1, total: steps.length })}
        {/* On phones the labels under the bars would not fit, so the current one is shown here. */}
        <span className="text-fg sm:hidden" aria-hidden="true">
          {" · "}
          {steps[current]}
        </span>
      </p>
      <ol className="flex gap-1.5 sm:gap-2">
        {steps.map((label, i) => (
          <li key={label} aria-current={i === current ? "step" : undefined} className="min-w-0 flex-1">
            <span className={cx("block h-1.5 rounded-full", i <= current ? "bg-gold-400" : "bg-line")} />
            <span className={cx("sr-only sm:not-sr-only sm:mt-1.5 sm:block sm:break-words sm:text-xs", i === current ? "font-semibold text-fg" : "text-muted")}>{label}</span>
          </li>
        ))}
      </ol>
    </nav>
  );
}
