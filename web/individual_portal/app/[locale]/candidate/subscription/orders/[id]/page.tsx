import { OrderStatusPage } from "@thudakkam/shared/billing";
import type { Metadata } from "next";
import { localePath } from "@thudakkam/shared/i18n";

export const metadata: Metadata = { title: "Payment status" };

export default async function Page({ params }: { params: Promise<{ locale: string; id: string }> }) {
  const { locale, id } = await params;
  return <OrderStatusPage base={localePath(locale, `/candidate/subscription`)} orderId={id} />;
}
