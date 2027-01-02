import "@thudakkam/shared/styles/globals.css";

import { Providers } from "@thudakkam/shared/components";
import { isLocale, translate } from "@thudakkam/shared/i18n";
import { cookieNames } from "@thudakkam/shared/server/config";
import type { Metadata, Viewport } from "next";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { bff } from "@/bff.config";

// Signed-in app: every page renders per request (session cookies), so nothing is prerendered.
export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const lang = isLocale(locale) ? locale : "en";
  return {
    title: { default: "Thudakkam — Broker dashboard", template: "%s · Thudakkam" },
    description: translate(lang, "common.tagline"),
    icons: { icon: "/brand/icon-64.png", apple: "/brand/apple-icon.png" },
    robots: "noindex, nofollow",
    other: { "csrf-cookie": cookieNames(bff.app).csrf },
  };
}

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#072A63" },
    { media: "(prefers-color-scheme: dark)", color: "#041431" },
  ],
};

export default async function LocaleLayout({ children, params }: { children: ReactNode; params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  return (
    <html lang={locale}>
      <body>
        <Providers locale={locale}>{children}</Providers>
      </body>
    </html>
  );
}
