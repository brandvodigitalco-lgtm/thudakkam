import { PaymentHistoryPage } from "@thudakkam/shared/billing";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Payments" };

export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  return <PaymentHistoryPage base={`/${locale}/candidate/subscription`} />;
}
