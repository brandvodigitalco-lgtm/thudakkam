"use client";

import {
  AppShell,
  Badge,
  DetailsCard,
  EmailCard,
  PasswordCard,
  SessionsCard,
  DataExportCard,
  SignOutButton,
  api,
  useI18n,
} from "@thudakkam/shared/components";
import type { Me } from "@thudakkam/shared/lib/types";
import { DeletionRequestCard, MaintenanceBanner } from "@thudakkam/shared/profile";
import Link from "next/link";
import { useState } from "react";
import { localePath } from "@thudakkam/shared/i18n";

export function AccountClient({ initialMe }: { initialMe: Me }) {
  const { t, locale } = useI18n();
  const [me, setMe] = useState(initialMe);
  const reload = () => api<Me>("/api/backend/auth/me", { locale }).then((r) => setMe(r.data));

  return (
    <AppShell logoHref={localePath(locale, `/account`)} userName={me.full_name} topActions={<SignOutButton variant="inverse" />}>
      <div className="mx-auto max-w-3xl space-y-6">
        <MaintenanceBanner />
        <header className="space-y-2">
          <h1 className="text-2xl font-semibold">{t("account.welcome", { name: me.full_name })}</h1>
          <p className="flex flex-wrap items-center gap-2 text-muted">
            {t("account.roles")}:
            {me.roles.map((r) => (
              <Badge key={r} tone="gold">{t(`roles.${r}`)}</Badge>
            ))}
          </p>
        </header>
        <nav aria-label={t("account.workspaces")} className="grid gap-4 sm:grid-cols-2">
          {me.workspaces.includes("candidate") && (
            <Link href={localePath(locale, `/candidate/profile`)} className="rounded-lg border border-line bg-surface p-4 no-underline hover:border-primary hover:no-underline">
              <span className="block font-semibold text-fg">{t("candidate.workspace")}</span>
              <span className="text-sm text-muted">{t("account.candidateWorkspaceHint")}</span>
            </Link>
          )}
          {me.workspaces.includes("candidate") && (
            <Link href={localePath(locale, `/candidate/brokers`)} className="rounded-lg border border-line bg-surface p-4 no-underline hover:border-primary hover:no-underline">
              <span className="block font-semibold text-fg">{t("candidate.nav.brokers")}</span>
              <span className="text-sm text-muted">{t("account.brokersHint")}</span>
            </Link>
          )}
          <Link href={localePath(locale, `/support`)} className="rounded-lg border border-line bg-surface p-4 no-underline hover:border-primary hover:no-underline">
            <span className="block font-semibold text-fg">{t("safety.nav.support")}</span>
            <span className="text-sm text-muted">{t("safety.support.hint")}</span>
          </Link>
          <Link href={localePath(locale, `/account/reports`)} className="rounded-lg border border-line bg-surface p-4 no-underline hover:border-primary hover:no-underline">
            <span className="block font-semibold text-fg">{t("safety.nav.reports")}</span>
            <span className="text-sm text-muted">{t("safety.report.hint")}</span>
          </Link>
          <Link href={localePath(locale, `/account/appeals`)} className="rounded-lg border border-line bg-surface p-4 no-underline hover:border-primary hover:no-underline">
            <span className="block font-semibold text-fg">{t("appeals.nav")}</span>
            <span className="text-sm text-muted">{t("appeals.hint")}</span>
          </Link>
          {me.workspaces.includes("guardian") && (
            <Link href={localePath(locale, `/guardian`)} className="rounded-lg border border-line bg-surface p-4 no-underline hover:border-primary hover:no-underline">
              <span className="block font-semibold text-fg">{t("guardian.workspace")}</span>
              <span className="text-sm text-muted">{t("account.guardianWorkspaceHint")}</span>
            </Link>
          )}
        </nav>
        <DetailsCard me={me} onSaved={setMe} />
        <EmailCard me={me} onSaved={setMe} />
        <PasswordCard onChanged={reload} />
        <SessionsCard />
        <DataExportCard />
        <DeletionRequestCard />
      </div>
    </AppShell>
  );
}
