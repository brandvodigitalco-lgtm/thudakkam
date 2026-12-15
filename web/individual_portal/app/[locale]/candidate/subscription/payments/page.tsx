import { PaymentHistoryPage } from "@thudakkam/shared/billing";
import type { Metadata } from "next";
import { localePath } from "@thudakkam/shared/i18n";

export const metadata: Metadata = { title: "Payments" };

export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  return <PaymentHistoryPage base={localePath(locale, `/candidate/subscription`)} />;
}
