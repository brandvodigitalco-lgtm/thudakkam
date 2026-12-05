"use client";

import { AppShell, SignOutButton, useApiQuery, useI18n } from "@thudakkam/shared/components";
import type { Me } from "@thudakkam/shared/lib/types";
import { MaintenanceBanner, QueryView } from "@thudakkam/shared/profile";
import { usePathname } from "next/navigation";
import { createContext, type ReactNode, useContext } from "react";

import { ApplicationView } from "./application";
import type { BrokerProfile } from "./types";

interface BrokerContextValue {
  me: Me;
  broker: BrokerProfile;
  reload: () => void;
}

const BrokerContext = createContext<BrokerContextValue | null>(null);

export function useBroker(): BrokerContextValue {
  const value = useContext(BrokerContext);
  if (!value) throw new Error("useBroker outside BrokerShell");
  return value;
}

/** Signed-in broker frame. Until an admin approves the broker profile, every page except the
 * account page shows the application. The backend enforces the same rule on every request. */
export function BrokerShell({ me, children }: { me: Me; children: ReactNode }) {
  const { t, locale } = useI18n();
  const pathname = usePathname();
  const query = useApiQuery<BrokerProfile>("/api/backend/brokers/me");
  const approved = query.data?.status === "approved";
  const base = `/${locale}/dashboard`;
  const nav = approved
    ? [
        { href: base, label: t("broker.nav.overview") },
        { href: `${base}/clients`, label: t("broker.nav.clients") },
        { href: `${base}/invitations`, label: t("broker.nav.invitations") },
        { href: `${base}/plan`, label: t("broker.nav.plan") },
        { href: `${base}/notifications`, label: t("broker.nav.notifications") },
        { href: `${base}/support`, label: t("safety.nav.support") },
        { href: `${base}/reports`, label: t("safety.nav.reports") },
        { href: `${base}/account`, label: t("broker.nav.account") },
      ]
    : [
        { href: base, label: t("broker.nav.application") },
        { href: `${base}/support`, label: t("safety.nav.support") },
        { href: `${base}/account`, label: t("broker.nav.account") },
      ];
  // Account and support pages stay open while the application is pending, so a broker can get help.
  const onAccount = pathname?.endsWith("/dashboard/account") || pathname?.includes("/dashboard/support");
  return (
    <AppShell logoHref={base} logoSubtitle={t("broker.title")} nav={nav} userName={me.full_name} topActions={<SignOutButton variant="inverse" />}>
      <MaintenanceBanner />
      <QueryView query={query}>
        {(broker) => (
          <BrokerContext.Provider value={{ me, broker, reload: query.reload }}>
            {broker.status === "approved" || onAccount ? children : <ApplicationView />}
          </BrokerContext.Provider>
        )}
      </QueryView>
    </AppShell>
  );
}

export function PageTitle({ children, intro, actions }: { children: ReactNode; intro?: ReactNode; actions?: ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold">{children}</h1>
        {intro && <p className="mt-1 max-w-3xl text-muted">{intro}</p>}
      </div>
      {actions}
    </header>
  );
}

export function formatMoney(amount: string, currency: string, locale: string): string {
  try {
    return new Intl.NumberFormat(locale === "ml" ? "ml-IN" : "en-IN", { style: "currency", currency }).format(Number(amount));
  } catch {
    return `${currency} ${amount}`;
  }
}

export function limitText(value: number | null, t: (k: string, p?: Record<string, string | number>) => string): string {
  return value === null ? t("broker.plan.unlimited") : String(value);
}

/** Link styled as a button (navigation, not an action). */
export const linkButton = {
  primary:
    "inline-flex min-h-touch items-center justify-center rounded-md bg-primary px-4 py-2 font-semibold text-primary-fg no-underline hover:bg-primary-hover hover:no-underline",
  secondary:
    "inline-flex min-h-touch items-center justify-center rounded-md border border-line bg-surface px-4 py-2 font-semibold text-fg no-underline hover:bg-blue-50 hover:no-underline dark:hover:bg-accent-soft",
};
