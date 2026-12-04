import { getSession } from "@thudakkam/shared/server/session";
import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { bff } from "@/bff.config";

import { DashboardClient } from "./dashboard-client";

export const metadata: Metadata = { title: "Broker dashboard" };

// Reads the session cookie on every request — never prerender.
export const dynamic = "force-dynamic";

export default async function BrokerDashboard({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const me = await getSession(bff);
  if (!me) redirect(`/${locale}/login?next=/${locale}/dashboard`);
  return <DashboardClient initialMe={me} />;
}
