"use client";

import { AppShell, ErrorState, SignOutButton, useI18n } from "@thudakkam/shared/components";
import type { Me } from "@thudakkam/shared/lib/types";
import { createContext, type ReactNode, useContext } from "react";

import { type Area, NAV, can } from "./access";
import { localePath } from "@thudakkam/shared/i18n";

const AdminContext = createContext<Me | null>(null);

export function useAdmin(): Me {
  const me = useContext(AdminContext);
  if (!me) throw new Error("useAdmin outside AdminShell");
  return me;
}

export function AdminShell({ me, children }: { me: Me; children: ReactNode }) {
  const { t, locale } = useI18n();
  const nav = NAV.filter((item) => can(me, ...item.areas)).map((item) => ({ href: localePath(locale, `${item.path}`), label: t(item.label) }));
  return (
    <AdminContext.Provider value={me}>
      <AppShell logoHref={localePath(locale, `/dashboard`)} logoSubtitle="Admin" nav={nav} userName={me.full_name} topActions={<SignOutButton variant="inverse" />}>
        {children}
      </AppShell>
    </AdminContext.Provider>
  );
}

/** Renders children only if the signed-in admin may use the area. */
export function RequireArea({ area, children }: { area: Area | Area[]; children: ReactNode }) {
  const me = useAdmin();
  const { t } = useI18n();
  const areas = Array.isArray(area) ? area : [area];
  return can(me, ...areas) ? <>{children}</> : <ErrorState message={t("errors.forbidden")} />;
}

/** True if the signed-in admin holds a permission for any of the areas. */
export function useCan(): (...areas: Area[]) => boolean {
  const me = useAdmin();
  return (...areas: Area[]) => can(me, ...areas);
}

export function PageTitle({ children, intro, actions }: { children: ReactNode; intro?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div>
        <h1 className="text-2xl font-semibold">{children}</h1>
        {intro && <p className="mt-1 max-w-3xl text-muted">{intro}</p>}
      </div>
      {actions}
    </header>
  );
}
