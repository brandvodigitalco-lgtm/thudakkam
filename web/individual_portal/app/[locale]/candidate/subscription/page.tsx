import type { Metadata } from "next";
import { localePath } from "@thudakkam/shared/i18n";

import { PlansPage } from "@/components/candidate/plans-page";

export const metadata: Metadata = { title: "Subscription" };

export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  return <PlansPage base={localePath(locale, `/candidate/subscription`)} />;
}
