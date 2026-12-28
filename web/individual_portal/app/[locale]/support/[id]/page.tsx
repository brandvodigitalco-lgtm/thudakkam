"use client";

import { useI18n } from "@thudakkam/shared/components";
import { SupportCaseDetail } from "@thudakkam/shared/profile";
import { useParams } from "next/navigation";
import { localePath } from "@thudakkam/shared/i18n";

export default function Page() {
  const { id } = useParams<{ id: string }>();
  const { locale } = useI18n();
  return <SupportCaseDetail id={id} backHref={localePath(locale, `/support`)} />;
}
