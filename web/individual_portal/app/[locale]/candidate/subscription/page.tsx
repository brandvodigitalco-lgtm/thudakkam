import { BillingOverviewPage } from "@thudakkam/shared/billing";
import type { Metadata } from "next";
import { localePath } from "@thudakkam/shared/i18n";

export const metadata: Metadata = { title: "Subscription" };

export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  return <BillingOverviewPage base={localePath(locale, `/candidate/subscription`)} />;
}
