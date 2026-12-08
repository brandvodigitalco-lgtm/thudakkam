import { LanguageSwitcher, Logo } from "@thudakkam/shared/components";
import { type Locale, translate } from "@thudakkam/shared/i18n";
import { siteUrls } from "@thudakkam/shared/server/urls";
import Link from "next/link";
import type { ReactNode } from "react";

import { Menu } from "./icons";

export function SiteChrome({ locale, children }: { locale: Locale; children: ReactNode }) {
  const t = (key: string, params?: Record<string, string | number>) => translate(locale, key, params);
  const { portal, broker } = siteUrls();
  const links = [
    { href: `/${locale}#how`, label: t("public.nav_how") },
    { href: `/${locale}#why`, label: t("public.nav_why") },
    { href: `/${locale}#safety`, label: t("public.nav_safety") },
    { href: `/${locale}#faq`, label: t("public.nav_faq") },
  ];
  // Malayalam labels are longer, so the full desktop header needs a wider screen.
  const wide = locale === "ml" ? { show: "hidden 2xl:flex", hide: "2xl:hidden" } : { show: "hidden xl:flex", hide: "xl:hidden" };
  const signIn = (
    <a href={`${portal}/${locale}/login`} className="inline-flex min-h-touch items-center justify-center whitespace-nowrap rounded-full px-5 font-semibold text-navy-900 no-underline hover:bg-blue-50 hover:no-underline dark:text-gold-200">
      {t("public.ctaSignIn")}
    </a>
  );
  const register = (
    <a href={`${portal}/${locale}/register`} className="inline-flex min-h-touch items-center justify-center whitespace-nowrap rounded-full bg-navy-900 px-5 font-bold text-gold-200 no-underline shadow-md shadow-navy-900/20 hover:no-underline">
      {t("public.ctaRegisterShort")}
    </a>
  );
  return (
    <div className="flex min-h-screen flex-col">
      <a href="#main" className="th-skip-link">{t("common.skipToContent")}</a>
      <PromiseTicker t={t} />
      <header className="sticky top-0 z-40 border-b border-line/60 bg-surface/90 backdrop-blur-lg supports-[backdrop-filter]:bg-surface/75">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
          <Logo href={`/${locale}`} />
          <nav aria-label={t("common.mainNavigation")} className={`${wide.show} items-center gap-1 rounded-full bg-blue-50/80 p-1 ring-1 ring-line/60`}>
            {links.map((l) => (
              <Link key={l.href} href={l.href} className="inline-flex min-h-[2.5rem] items-center whitespace-nowrap rounded-full px-4 text-sm font-semibold text-fg no-underline hover:bg-surface hover:shadow-sm hover:no-underline">
                {l.label}
              </Link>
            ))}
          </nav>
          <div className={`${wide.show} items-center gap-2`}>
            <LanguageSwitcher className="text-fg" />
            <span className="hidden pl-2 text-sm text-muted 2xl:inline">{t("auth.haveAccount")}</span>
            {signIn}
            {register}
          </div>
          {/* Mobile menu: a native disclosure, so it works before any script loads. */}
          <details className={`group relative ${wide.hide}`}>
            <summary className="inline-flex min-h-touch min-w-touch cursor-pointer list-none items-center justify-center rounded-full bg-blue-50 ring-1 ring-line/60 [&::-webkit-details-marker]:hidden">
              <Menu />
              <span className="sr-only">{t("common.menu")}</span>
            </summary>
            <div className="absolute right-0 mt-2 w-[min(18rem,calc(100vw-2rem))] rounded-3xl border border-line/60 bg-surface p-3 shadow-2xl">
              <nav aria-label={t("common.mainNavigation")} className="flex flex-col">
                {links.map((l) => (
                  <Link key={l.href} href={l.href} className="inline-flex min-h-touch items-center rounded-full px-4 text-fg no-underline hover:bg-blue-50 hover:no-underline">
                    {l.label}
                  </Link>
                ))}
                <LanguageSwitcher className="text-fg" />
              </nav>
              <div className="mt-3 grid gap-2 border-t border-line pt-3">
                {register}
                {signIn}
              </div>
            </div>
          </details>
        </div>
      </header>
      <main id="main" className="flex-1">{children}</main>
      <footer className="bg-header text-header-fg">
        <div className="mx-auto grid max-w-6xl gap-10 px-4 py-12 sm:grid-cols-2 sm:px-6 lg:grid-cols-4">
          <div className="space-y-3">
            <Logo href={`/${locale}`} onDark />
            <p className="font-display italic text-header-fg">{t("common.tagline")}</p>
            <p className="text-sm text-header-fg/80">{t("public.footerAbout")}</p>
          </div>
          <FooterColumn title={t("public.footerExplore")}>
            <Link href={`/${locale}#how`}>{t("public.nav_how")}</Link>
            <Link href={`/${locale}#why`}>{t("public.nav_why")}</Link>
            <Link href={`/${locale}#safety`}>{t("public.nav_safety")}</Link>
            <Link href={`/${locale}#faq`}>{t("public.nav_faq")}</Link>
          </FooterColumn>
          <FooterColumn title={t("public.footerJoin")}>
            <a href={`${portal}/${locale}/register`}>{t("public.ctaRegister")}</a>
            <a href={`${portal}/${locale}/login`}>{t("public.ctaSignIn")}</a>
            <a href={`${broker}/${locale}/register`}>{t("public.ctaBroker")}</a>
          </FooterColumn>
          <FooterColumn title={t("public.footerHelp")}>
            <Link href={`/${locale}/legal/help`}>{t("public.nav_help")}</Link>
            <Link href={`/${locale}/legal/terms`}>{t("public.footerTerms")}</Link>
            <Link href={`/${locale}/legal/privacy`}>{t("public.footerPrivacy")}</Link>
          </FooterColumn>
        </div>
        <div className="border-t border-white/10">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-5 text-sm text-header-fg/80 sm:px-6">
            <p>{t("public.footerRights", { year: new Date().getFullYear() })}</p>
            <LanguageSwitcher className="text-header-fg" />
          </div>
        </div>
      </footer>
    </div>
  );
}

/** A thin navy band of promises above the header. Each one is a rule the backend enforces. The
 * list is rendered twice for a seamless loop; the copy is hidden from screen readers. */
function PromiseTicker({ t }: { t: (key: string) => string }) {
  const items = [1, 2, 3, 4, 5, 6].map((n) => t(`public.ticker${n}`));
  const row = (hidden: boolean) => (
    <ul aria-hidden={hidden || undefined} className="flex shrink-0 items-center">
      {items.map((i) => (
        <li key={i} className="flex items-center gap-3 whitespace-nowrap px-5">
          <span aria-hidden className="h-1.5 w-1.5 rotate-45 bg-gold-200" />
          {i}
        </li>
      ))}
    </ul>
  );
  return (
    <section aria-label={t("public.tickerLabel")} className="overflow-hidden bg-[rgb(4_20_49)] py-2 text-[0.8125rem] font-medium text-gold-200">
      <div className="th-marquee flex w-max">
        {row(false)}
        {row(true)}
      </div>
    </section>
  );
}

function FooterColumn({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <h2 className="th-eyebrow text-gold-200">{title}</h2>
      <div className="mt-4 flex flex-col gap-1 [&>a]:inline-flex [&>a]:min-h-touch [&>a]:items-center [&>a]:text-header-fg [&>a]:no-underline hover:[&>a]:underline">{children}</div>
    </div>
  );
}
