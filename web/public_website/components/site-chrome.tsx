import { Logo } from "@thudakkam/shared/components";
import { type Locale, localePath, translate } from "@thudakkam/shared/i18n";
import { siteUrls } from "@thudakkam/shared/server/urls";
import type { ReactNode } from "react";

import { LanguageSwitch } from "./language-switch";
import { RevealOnScroll } from "./reveal";
import { SiteHeader } from "./site-header";

export function SiteChrome({ locale, children }: { locale: Locale; children: ReactNode }) {
  const t = (key: string, params?: Record<string, string | number>) => translate(locale, key, params);
  const { portal, broker } = siteUrls();
  const home = localePath(locale);
  const links = [
    { href: `${home}#how`, label: t("public.nav_how") },
    { href: `${home}#safety`, label: t("public.nav_safety") },
    { href: `${home}#family`, label: t("public.nav_family"), secondary: true },
    { href: `${home}#why`, label: t("public.nav_why"), secondary: true },
    { href: `${home}#faq`, label: t("public.nav_faq") },
  ];
  return (
    <div className="flex min-h-screen flex-col bg-white">
      <a href="#main" className="th-skip-link">{t("common.skipToContent")}</a>
      <SiteHeader
        locale={locale}
        links={links}
        signInHref={`${portal}${localePath(locale, `/login`)}`}
        registerHref={`${portal}${localePath(locale, `/register`)}`}
        labels={{
          nav: t("common.mainNavigation"),
          menuOpen: t("public.menuOpen"),
          menuClose: t("public.menuClose"),
          language: t("public.languageHeading"),
          switchTo: t("public.switchToOther"),
          signIn: t("public.ctaSignIn"),
          register: t("public.ctaRegisterShort"),
          haveAccount: t("auth.haveAccount"),
        }}
      />
      <main id="main" className="flex-1">{children}</main>
      <footer className="bg-blush-deep text-maroon-900">
        <div className="mx-auto grid max-w-site gap-10 px-4 pb-10 pt-16 sm:grid-cols-2 sm:px-6 lg:grid-cols-[1.4fr_1fr_1fr_1fr] lg:px-8">
          <div className="max-w-sm space-y-4">
            <Logo href={home} />
            <p className="text-[0.9375rem] font-semibold">{t("common.tagline")}</p>
            <p className="text-[0.9375rem] leading-relaxed text-fg/85">{t("public.footerAbout")}</p>
          </div>
          <FooterColumn title={t("public.footerExplore")}>
            {links.map((l) => (
              <a key={l.href} href={l.href}>{l.label}</a>
            ))}
          </FooterColumn>
          <FooterColumn title={t("public.footerJoin")}>
            <a href={`${portal}${localePath(locale, `/register`)}`}>{t("public.ctaRegister")}</a>
            <a href={`${portal}${localePath(locale, `/login`)}`}>{t("public.ctaSignIn")}</a>
            <a href={`${broker}${localePath(locale, `/register`)}`}>{t("public.ctaBroker")}</a>
          </FooterColumn>
          <FooterColumn title={t("public.footerHelp")}>
            <a href={localePath(locale, "/legal/help")}>{t("public.nav_help")}</a>
            <a href={localePath(locale, "/legal/terms")}>{t("public.footerTerms")}</a>
            <a href={localePath(locale, "/legal/privacy")}>{t("public.footerPrivacy")}</a>
          </FooterColumn>
        </div>
        <div className="border-t border-maroon-900/15">
          <div className="mx-auto flex max-w-site flex-wrap items-center justify-between gap-3 px-4 py-5 text-sm text-fg/80 sm:px-6 lg:px-8">
            <p>{t("public.footerRights", { year: new Date().getFullYear() })}</p>
            <LanguageSwitch locale={locale} label={t("public.switchToOther")} variant="plain" className="text-maroon-900 hover:text-rose-700" />
          </div>
        </div>
      </footer>
      <RevealOnScroll />
    </div>
  );
}

function FooterColumn({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <h2 className="text-base font-bold">{title}</h2>
      <div className="mt-4 flex flex-col [&>a]:inline-flex [&>a]:min-h-[2.75rem] [&>a]:items-center [&>a]:text-[0.9375rem] [&>a]:text-fg/85 [&>a]:no-underline [&>a]:transition-colors hover:[&>a]:text-rose-700">{children}</div>
    </div>
  );
}
