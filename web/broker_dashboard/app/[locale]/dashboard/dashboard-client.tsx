"use client";

import {
  Alert,
  AppShell,
  Badge,
  Card,
  DetailsCard,
  EmailCard,
  PasswordCard,
  SessionsCard,
  SignOutButton,
  api,
  useI18n,
} from "@thudakkam/shared/components";
import type { Me } from "@thudakkam/shared/lib/types";
import { useState } from "react";

export function DashboardClient({ initialMe }: { initialMe: Me }) {
  const { t, locale, formatDate } = useI18n();
  const [me, setMe] = useState(initialMe);
  const reload = () => api<Me>("/api/backend/auth/me", { locale }).then((r) => setMe(r.data));
  return (
    <AppShell logoHref={`/${locale}/dashboard`} logoSubtitle="Broker" userName={me.full_name} topActions={<SignOutButton variant="inverse" />}>
      <div className="mx-auto max-w-3xl space-y-6">
        <h1 className="text-2xl font-semibold">{t("broker.title")}</h1>
        <Card title={t("broker.statusTitle")}>
          <dl className="grid gap-3 sm:grid-cols-2">
            <div>
              <dt className="text-sm text-muted">{t("common.status")}</dt>
              <dd><Badge tone="success">{t(`status.${me.status}`)}</Badge></dd>
            </div>
            <div>
              <dt className="text-sm text-muted">{t("account.roles")}</dt>
              <dd className="flex flex-wrap gap-2">{me.roles.map((r) => <Badge key={r} tone="gold">{t(`roles.${r}`)}</Badge>)}</dd>
            </div>
            <div>
              <dt className="text-sm text-muted">{t("common.created")}</dt>
              <dd>{formatDate(me.created_at)}</dd>
            </div>
          </dl>
          <p className="mt-4">{t("broker.statusIntro")}</p>
        </Card>
        <Alert tone="info">
          {t("broker.nextRelease")}
          <span className="mt-1 block">{t("broker.consentNote")}</span>
        </Alert>
        <DetailsCard me={me} onSaved={setMe} />
        <EmailCard me={me} onSaved={setMe} />
        <PasswordCard me={me} onChanged={reload} />
        <SessionsCard />
      </div>
    </AppShell>
  );
}
