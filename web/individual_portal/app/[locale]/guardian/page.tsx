import type { Metadata } from "next";

import { GuardianOverview } from "@/components/family/guardian";
import { requireWorkspace } from "@/lib/session";
import { localePath } from "@thudakkam/shared/i18n";

export const metadata: Metadata = { title: "Family dashboard" };

export default async function Page({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const me = await requireWorkspace(locale, "guardian", localePath(locale, `/guardian`));
  return <GuardianOverview me={me} />;
}
