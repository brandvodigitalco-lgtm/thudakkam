"use client";

import { AppShell, ErrorState, SignOutButton, useI18n } from "@thudakkam/shared/components";
import type { Me } from "@thudakkam/shared/lib/types";
import { createContext, type ReactNode, useContext } from "react";

import { type Area, NAV, can } from "./access";

const AdminContext = createContext<Me | null>(null);

export function useAdmin(): Me {
  const me = useContext(AdminContext);
  if (!me) throw new Error("useAdmin outside AdminShell");
  return me;
}

export function AdminShell({ me, children }: { me: Me; children: ReactNode }) {
  const { t, locale } = useI18n();
  const nav = NAV.filter((item) => can(me.roles, item.area)).map((item) => ({ href: `/${locale}${item.path}`, label: t(item.label) }));
  return (
    <AdminContext.Provider value={me}>
      <AppShell logoHref={`/${locale}/dashboard`} logoSubtitle="Admin" nav={nav} userName={me.full_name} topActions={<SignOutButton variant="inverse" />}>
        {children}
      </AppShell>
    </AdminContext.Provider>
  );
}

/** Renders children only if the signed-in admin may use the area. */
export function RequireArea({ area, children }: { area: Area; children: ReactNode }) {
  const me = useAdmin();
  const { t } = useI18n();
  return can(me.roles, area) ? <>{children}</> : <ErrorState message={t("errors.forbidden")} />;
}

export function PageTitle({ children, intro }: { children: ReactNode; intro?: ReactNode }) {
  return (
    <header className="mb-6">
      <h1 className="text-2xl font-semibold">{children}</h1>
      {intro && <p className="mt-1 max-w-3xl text-muted">{intro}</p>}
    </header>
  );
}
