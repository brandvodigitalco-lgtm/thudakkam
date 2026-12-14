"use client";

import { AppShell, SignOutButton, useI18n } from "@thudakkam/shared/components";
import { MaintenanceBanner } from "@thudakkam/shared/profile";
import type { Me } from "@thudakkam/shared/lib/types";
import type { ReactNode } from "react";
import { localePath } from "@thudakkam/shared/i18n";

/** Shell for pages shared by candidates and guardians (support, my reports). */
export function MemberShell({ me, children }: { me: Me; children: ReactNode }) {
  const { t, locale } = useI18n();
  const nav = [
    { href: localePath(locale, `/account`), label: t("candidate.nav.account") },
    { href: localePath(locale, `/support`), label: t("safety.nav.support") },
    { href: localePath(locale, `/account/reports`), label: t("safety.nav.reports") },
    { href: localePath(locale, `/account/appeals`), label: t("appeals.nav") },
    ...(me.workspaces.includes("candidate") ? [{ href: localePath(locale, `/candidate/family`), label: t("candidate.workspace") }] : []),
    ...(me.workspaces.includes("guardian") ? [{ href: localePath(locale, `/guardian`), label: t("guardian.workspace") }] : []),
  ];
  return (
    <AppShell logoHref={localePath(locale, `/account`)} nav={nav} userName={me.full_name} topActions={<SignOutButton variant="inverse" />}>
      <div className="mx-auto max-w-3xl">
        <MaintenanceBanner />
        {children}
      </div>
    </AppShell>
  );
}
