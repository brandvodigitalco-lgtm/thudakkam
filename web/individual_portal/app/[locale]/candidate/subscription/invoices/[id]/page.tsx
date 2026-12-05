import { InvoicePage } from "@thudakkam/shared/billing";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Receipt" };

export default async function Page({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, id } = await params;
  return <InvoicePage base={`/${locale}/candidate/subscription`} invoiceId={id} />;
}
