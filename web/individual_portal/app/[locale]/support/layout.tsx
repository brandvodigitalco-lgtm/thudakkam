import { getSession } from "@thudakkam/shared/server/session";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";

import { bff } from "@/bff.config";
import { MemberShell } from "@/components/safety/member-shell";

export const dynamic = "force-dynamic";

export default async function SupportLayout({ children, params }: { children: ReactNode; params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const me = await getSession(bff);
  if (!me) redirect(`/${locale}/login?next=/${locale}/support`);
  return <MemberShell me={me}>{children}</MemberShell>;
}
