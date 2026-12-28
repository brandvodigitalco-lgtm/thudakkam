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

import { Art, type ArtName, PageHeader } from "@/components/page-header";

export function AccountClient({ initialMe }: { initialMe: Me }) {
  const { t, locale } = useI18n();
  const [me, setMe] = useState(initialMe);
  const reload = () => api<Me>("/api/backend/auth/me", { locale }).then((r) => setMe(r.data));

  return (
    <AppShell logoHref={localePath(locale, `/account`)} userName={me.full_name} topActions={<SignOutButton variant="inverse" />}>
      <div className="mx-auto max-w-3xl space-y-6">
        <MaintenanceBanner />
        <PageHeader
          art="account"
          title={t("account.welcome", { name: me.full_name })}
          intro={
            <span className="flex flex-wrap items-center gap-2">
              {t("account.roles")}:
              {me.roles.map((r) => (
                <Badge key={r} tone="gold">{t(`roles.${r}`)}</Badge>
              ))}
            </span>
          }
        />
        <nav aria-label={t("account.workspaces")} className="grid gap-4 sm:grid-cols-2">
          {me.workspaces.includes("candidate") && (
            <AccountLink art="matches" href={localePath(locale, `/candidate/profile`)} title={t("candidate.workspace")} hint={t("account.candidateWorkspaceHint")} />
          )}
          {me.workspaces.includes("candidate") && (
            <AccountLink art="brokers" href={localePath(locale, `/candidate/brokers`)} title={t("candidate.nav.brokers")} hint={t("account.brokersHint")} />
          )}
          <AccountLink art="help" href={localePath(locale, `/support`)} title={t("safety.nav.support")} hint={t("safety.support.hint")} />
          <AccountLink art="privacy" href={localePath(locale, `/account/reports`)} title={t("safety.nav.reports")} hint={t("safety.report.hint")} />
          <AccountLink art="history" href={localePath(locale, `/account/appeals`)} title={t("appeals.nav")} hint={t("appeals.hint")} />
          {me.workspaces.includes("guardian") && (
            <AccountLink art="family" href={localePath(locale, `/guardian`)} title={t("guardian.workspace")} hint={t("account.guardianWorkspaceHint")} />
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

function AccountLink({ art, href, title, hint }: { art: ArtName; href: string; title: string; hint: string }) {
  return (
    <Link href={href} className="flex items-end gap-4 overflow-hidden rounded-3xl border border-line bg-surface pl-4 pr-5 pt-3 no-underline hover:border-primary hover:no-underline">
      <Art name={art} className="h-20 w-20 shrink-0" />
      <span className="min-w-0 self-center pb-3">
        <span className="block font-semibold text-fg">{title}</span>
        <span className="text-sm text-muted">{hint}</span>
      </span>
    </Link>
  );
}
