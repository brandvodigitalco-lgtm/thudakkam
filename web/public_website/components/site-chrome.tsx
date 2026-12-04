import { LanguageSwitcher, Logo } from "@thudakkam/shared/components";
import { type Locale, translate } from "@thudakkam/shared/i18n";
import { siteUrls } from "@thudakkam/shared/server/urls";
import Link from "next/link";
import type { ReactNode } from "react";

export function SiteChrome({ locale, children }: { locale: Locale; children: ReactNode }) {
  const t = (key: string, params?: Record<string, string | number>) => translate(locale, key, params);
  const { portal } = siteUrls();
  return (
    <div className="flex min-h-screen flex-col">
      <a href="#main" className="th-skip-link">{t("common.skipToContent")}</a>
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <Logo href={`/${locale}`} />
          <nav aria-label={t("common.mainNavigation")} className="flex flex-wrap items-center gap-1">
            <Link href={`/${locale}#how`} className="min-h-touch rounded-md px-3 py-2 text-fg">{t("public.nav_how")}</Link>
            <Link href={`/${locale}#safety`} className="min-h-touch rounded-md px-3 py-2 text-fg">{t("public.nav_safety")}</Link>
            <Link href={`/${locale}/legal/help`} className="min-h-touch rounded-md px-3 py-2 text-fg">{t("public.nav_help")}</Link>
            <LanguageSwitcher />
            <a href={`${portal}/${locale}/login`} className="inline-flex min-h-touch items-center rounded-md bg-primary px-4 font-semibold text-primary-fg no-underline hover:bg-primary-hover hover:no-underline">
              {t("public.ctaSignIn")}
            </a>
          </nav>
        </div>
      </header>
      <main id="main" className="flex-1">{children}</main>
      <footer className="bg-header text-header-fg">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-8 sm:px-6">
          <p className="font-display italic">{t("common.tagline")}</p>
          <nav aria-label="Legal" className="flex flex-wrap gap-4">
            <Link href={`/${locale}/legal/terms`} className="text-header-fg">{t("public.footerTerms")}</Link>
            <Link href={`/${locale}/legal/privacy`} className="text-header-fg">{t("public.footerPrivacy")}</Link>
          </nav>
          <p className="w-full text-sm text-header-fg/80">{t("public.footerRights", { year: new Date().getFullYear() })}</p>
        </div>
      </footer>
    </div>
  );
}
