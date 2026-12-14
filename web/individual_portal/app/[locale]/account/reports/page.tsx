import { getSession } from "@thudakkam/shared/server/session";
import { redirect } from "next/navigation";

import { bff } from "@/bff.config";
import { MemberShell } from "@/components/safety/member-shell";

import { ReportsClient } from "./reports-client";
import { localePath } from "@thudakkam/shared/i18n";

export const dynamic = "force-dynamic";

export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const me = await getSession(bff);
  if (!me) redirect(`${localePath(locale, "/login")}?next=${localePath(locale, "/account/reports")}`);
  return (
    <MemberShell me={me}>
      <ReportsClient />
    </MemberShell>
  );
}
