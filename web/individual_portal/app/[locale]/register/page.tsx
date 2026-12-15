import { siteUrls } from "@thudakkam/shared/server/urls";
import type { Metadata } from "next";

import { RegisterClient } from "./register-client";
import { localePath } from "@thudakkam/shared/i18n";

export const metadata: Metadata = { title: "Create account" };

export default async function RegisterPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ for?: string | string[] }>;
}) {
  const { locale } = await params;
  // The public homepage's sign-up card sends `?for=family` when a parent or guardian is
  // registering, so that account type starts selected. It carries no personal data.
  const { for: forWhom } = await searchParams;
  const family = forWhom === "family";
  const { publicSite } = siteUrls();
  return <RegisterClient family={family} termsHref={`${publicSite}${localePath(locale, `/legal/terms`)}`} privacyHref={`${publicSite}${localePath(locale, `/legal/privacy`)}`} />;
}
