"use client";

import {
  Alert,
  AppShell,
  Badge,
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

export function AccountClient({ initialMe }: { initialMe: Me }) {
  const { t, locale } = useI18n();
  const [me, setMe] = useState(initialMe);
  const reload = () => api<Me>("/api/backend/auth/me", { locale }).then((r) => setMe(r.data));

  return (
    <AppShell logoHref={`/${locale}/account`} userName={me.full_name} topActions={<SignOutButton variant="inverse" />}>
      <div className="mx-auto max-w-3xl space-y-6">
        <header className="space-y-2">
          <h1 className="text-2xl font-semibold">{t("account.welcome", { name: me.full_name })}</h1>
          <p className="flex flex-wrap items-center gap-2 text-muted">
            {t("account.roles")}:
            {me.roles.map((r) => (
              <Badge key={r} tone="gold">{t(`roles.${r}`)}</Badge>
            ))}
          </p>
        </header>
        <Alert tone="info">
          {t("account.nextRelease")}
          {me.workspaces.includes("guardian") && <span className="mt-1 block">{t("account.guardianNote")}</span>}
        </Alert>
        <DetailsCard me={me} onSaved={setMe} />
        <EmailCard me={me} onSaved={setMe} />
        <PasswordCard me={me} onChanged={reload} />
        <SessionsCard />
      </div>
    </AppShell>
  );
}
