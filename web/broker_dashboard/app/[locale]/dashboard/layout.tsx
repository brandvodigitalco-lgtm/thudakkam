import { getSession } from "@thudakkam/shared/server/session";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";

import { bff } from "@/bff.config";
import { BrokerShell } from "@/components/broker/shell";
import { localePath } from "@thudakkam/shared/i18n";

// Reads the session cookie on every request — never prerender.
export const dynamic = "force-dynamic";

export default async function DashboardLayout({ children, params }: { children: ReactNode; params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const me = await getSession(bff);
  if (!me) redirect(`${localePath(locale, "/login")}?next=${localePath(locale, "/dashboard")}`);
  return <BrokerShell me={me}>{children}</BrokerShell>;
}
