"use client";

import { AuthLayout, useI18n } from "@thudakkam/shared/components";
import { AppealLinkPage } from "@thudakkam/shared/profile";
import { localePath } from "@thudakkam/shared/i18n";

/** Public page for the signed link in a suspension notice (no session; see AppealLinkPage). */
export function AppealLinkClient({ helpHref }: { helpHref: string }) {
  const { locale } = useI18n();
  return (
    <AuthLayout homeHref={localePath(locale)}>
      <AppealLinkPage helpHref={helpHref} />
    </AuthLayout>
  );
}
