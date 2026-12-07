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
  const signIn = (
    <a href={`${portal}/${locale}/login`} className="inline-flex min-h-touch items-center rounded-md border border-blue-700 px-4 font-semibold text-blue-700 no-underline hover:bg-blue-50 hover:no-underline">
      {t("public.ctaSignIn")}
    </a>
  );
  const register = (
    <a href={`${portal}/${locale}/register`} className="inline-flex min-h-touch items-center rounded-md bg-primary px-4 font-semibold text-primary-fg no-underline hover:bg-primary-hover hover:no-underline">
      {t("public.ctaRegisterShort")}
    </a>
  );
  return (
    <div className="flex min-h-screen flex-col">
      <a href="#main" className="th-skip-link">{t("common.skipToContent")}</a>
      <header className="sticky top-0 z-40 border-b border-line bg-surface/95 backdrop-blur supports-[backdrop-filter]:bg-surface/85">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
          <Logo href={`/${locale}`} />
          <nav aria-label={t("common.mainNavigation")} className="hidden items-center gap-1 lg:flex">
            {links.map((l) => (
              <Link key={l.href} href={l.href} className="inline-flex min-h-touch items-center rounded-md px-3 text-fg no-underline hover:text-blue-700 hover:no-underline">
                {l.label}
              </Link>
            ))}
          </nav>
          <div className="hidden items-center gap-2 lg:flex">
            <LanguageSwitcher className="text-fg" />
            {signIn}
            {register}
          </div>
          {/* Mobile menu: a native disclosure, so it works before any script loads. */}
          <details className="group relative lg:hidden">
            <summary className="inline-flex min-h-touch min-w-touch cursor-pointer list-none items-center justify-center rounded-md border border-line [&::-webkit-details-marker]:hidden">
              <Menu />
              <span className="sr-only">{t("common.menu")}</span>
            </summary>
            <div className="absolute right-0 mt-2 w-[min(18rem,calc(100vw-2rem))] rounded-lg border border-line bg-surface p-3 shadow-xl">
              <nav aria-label={t("common.mainNavigation")} className="flex flex-col">
                {links.map((l) => (
                  <Link key={l.href} href={l.href} className="inline-flex min-h-touch items-center rounded-md px-3 text-fg no-underline hover:bg-blue-50 hover:no-underline">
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

function FooterColumn({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <h2 className="th-eyebrow text-gold-200">{title}</h2>
      <div className="mt-4 flex flex-col gap-1 [&>a]:inline-flex [&>a]:min-h-touch [&>a]:items-center [&>a]:text-header-fg [&>a]:no-underline hover:[&>a]:underline">{children}</div>
    </div>
  );
}
