import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { BrokerInvitationLanding } from "@/components/brokers/candidate-brokers";
import { CandidateShell } from "@/components/family/candidate";
import { GuardianShell } from "@/components/family/guardian";
import { currentUser } from "@/lib/session";
import { localePath } from "@thudakkam/shared/i18n";

export const metadata: Metadata = { title: "Broker invitation" };

/** Landing page for a broker's invitation link. The token never leaves the browser except in a POST body. */
export default async function Page({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<{ token?: string }> }) {
  const { locale } = await params;
  const { token = "" } = await searchParams;
  const me = await currentUser();
  if (!me) {
    const next = `${localePath(locale, "/brokers/invitation")}${token ? `?token=${encodeURIComponent(token)}` : ""}`;
    redirect(localePath(locale, `/login?next=${encodeURIComponent(next)}`));
  }
  const landing = <BrokerInvitationLanding token={token.slice(0, 100)} me={me} />;
  return me.workspaces.includes("candidate") ? <CandidateShell me={me}>{landing}</CandidateShell> : <GuardianShell me={me}>{landing}</GuardianShell>;
}
