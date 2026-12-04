import type { Metadata } from "next";

import { GuardianSettings } from "@/components/family/guardian";
import { requireWorkspace } from "@/lib/session";

export const metadata: Metadata = { title: "Account settings" };

export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const me = await requireWorkspace(locale, "guardian", `/${locale}/guardian/settings`);
  return <GuardianSettings me={me} />;
}
