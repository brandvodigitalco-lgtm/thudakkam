"use client";

import { useI18n } from "@thudakkam/shared/components";
import { BillingOverviewPage } from "@thudakkam/shared/billing";

import { PageHeader } from "@/components/page-header";

export function PlansPage({ base }: { base: string }) {
  const { t } = useI18n();
  return <BillingOverviewPage base={base} header={<PageHeader art="plans" title={t("billing.title")} intro={t("billing.intro")} />} />;
}
