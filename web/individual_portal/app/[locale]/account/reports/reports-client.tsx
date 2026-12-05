"use client";

import { useI18n } from "@thudakkam/shared/components";
import { MyReports } from "@thudakkam/shared/profile";

export function ReportsClient() {
  const { t } = useI18n();
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">{t("safety.nav.reports")}</h1>
      <MyReports />
    </div>
  );
}
