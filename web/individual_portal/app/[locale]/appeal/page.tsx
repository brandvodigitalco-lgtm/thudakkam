import { siteUrls } from "@thudakkam/shared/server/urls";
import type { Metadata } from "next";

import { AppealLinkClient } from "./appeal-link-client";
import { localePath } from "@thudakkam/shared/i18n";

// The address carries a signed token until the page removes it: never index or send a referrer.
export const metadata: Metadata = { title: "Appeal a suspension", referrer: "no-referrer", robots: { index: false, follow: false } };

export default async function AppealLinkPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  return <AppealLinkClient helpHref={`${siteUrls().publicSite}${localePath(locale, `/legal/help`)}`} />;
}
