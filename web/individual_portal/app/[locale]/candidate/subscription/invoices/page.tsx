import { InvoiceListPage } from "@thudakkam/shared/billing";
import type { Metadata } from "next";
import { localePath } from "@thudakkam/shared/i18n";

export const metadata: Metadata = { title: "Receipts" };

export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  return <InvoiceListPage base={localePath(locale, `/candidate/subscription`)} />;
}
