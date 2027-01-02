import { siteUrls } from "@thudakkam/shared/server/urls";
import type { Metadata } from "next";

import { RegisterClient } from "./register-client";
import { localePath } from "@thudakkam/shared/i18n";

export const metadata: Metadata = { title: "Create account" };

export default async function RegisterPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const { publicSite } = siteUrls();
  return <RegisterClient termsHref={`${publicSite}${localePath(locale, `/legal/terms`)}`} privacyHref={`${publicSite}${localePath(locale, `/legal/privacy`)}`} />;
}
