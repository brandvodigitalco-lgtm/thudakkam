"use client";

import { useI18n } from "@thudakkam/shared/components";
import { SupportCases } from "@thudakkam/shared/profile";
import { localePath } from "@thudakkam/shared/i18n";

import { PageHeader } from "@/components/page-header";

export default function Page() {
  const { t, locale } = useI18n();
  return (
    <div className="space-y-6">
      <PageHeader art="help" title={t("safety.nav.support")} intro={t("safety.support.hint")} />
      <SupportCases base={localePath(locale, `/support`)} />
    </div>
  );
}
