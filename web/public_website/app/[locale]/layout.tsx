import "@thudakkam/shared/styles/globals.css";
import "../site.css";

import { Providers } from "@thudakkam/shared/components";
import { isLocale, isMultilingual, locales, translate } from "@thudakkam/shared/i18n";
import { cookieNames } from "@thudakkam/shared/server/config";
import { siteUrls } from "@thudakkam/shared/server/urls";
import type { Metadata, Viewport } from "next";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { bff } from "@/bff.config";

export function generateStaticParams() {
  return locales.map((locale) => ({ locale }));
}

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const lang = isLocale(locale) ? locale : "en";
  return {
    metadataBase: new URL(siteUrls().publicSite),
    title: { default: translate(lang, "public.metaTitle"), template: `%s · ${translate(lang, "common.appName")}` },
    description: translate(lang, "public.metaDescription"),
    openGraph: {
      type: "website",
      siteName: translate(lang, "common.appName"),
      title: translate(lang, "public.metaTitle"),
      description: translate(lang, "public.metaDescription"),
      locale: lang === "ml" ? "ml_IN" : "en_IN",
      ...(isMultilingual ? { alternateLocale: lang === "ml" ? "en_IN" : "ml_IN" } : {}),
      images: [{ url: "/images/garland-ceremony-1400.webp", width: 1400, height: 933 }],
    },
    icons: { icon: "/brand/icon-64.png", apple: "/brand/apple-icon.png" },
    robots: "index, follow",
    other: { "csrf-cookie": cookieNames(bff.app).csrf },
  };
}

export const viewport: Viewport = {
  // The public site is designed for one fixed palette, so it stays light even
  // when the visitor's device is in dark mode.
  themeColor: "#072A63",
  colorScheme: "light",
};

export default async function LocaleLayout({ children, params }: { children: ReactNode; params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  return (
    <html lang={locale} data-theme="light">
      <body>
        <Providers locale={locale}>{children}</Providers>
      </body>
    </html>
  );
}
