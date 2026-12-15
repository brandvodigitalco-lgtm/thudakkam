"use client";

import { useI18n } from "@thudakkam/shared/components";
import { SupportCases } from "@thudakkam/shared/profile";
import { localePath } from "@thudakkam/shared/i18n";

export default function Page() {
  const { t, locale } = useI18n();
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">{t("safety.nav.support")}</h1>
      <SupportCases base={localePath(locale, `/support`)} />
    </div>
  );
}
