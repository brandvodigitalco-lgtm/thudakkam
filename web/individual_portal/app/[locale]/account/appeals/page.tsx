import { RestrictionsAndAppeals } from "@thudakkam/shared/profile";
import { getSession } from "@thudakkam/shared/server/session";
import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { bff } from "@/bff.config";
import { MemberShell } from "@/components/safety/member-shell";
import { localePath } from "@thudakkam/shared/i18n";

export const metadata: Metadata = { title: "Restrictions and appeals" };

export const dynamic = "force-dynamic";

export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const me = await getSession(bff);
  if (!me) redirect(`${localePath(locale, "/login")}?next=${localePath(locale, "/account/appeals")}`);
  return (
    <MemberShell me={me}>
      <RestrictionsAndAppeals />
    </MemberShell>
  );
}
