import type { ReactNode } from "react";

import { GuardianShell } from "@/components/family/guardian";
import { requireWorkspace } from "@/lib/session";
import { localePath } from "@thudakkam/shared/i18n";

export const dynamic = "force-dynamic";

export default async function GuardianLayout({ children, params }: { children: ReactNode; params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const me = await requireWorkspace(locale, "guardian", localePath(locale, `/guardian`));
  return <GuardianShell me={me}>{children}</GuardianShell>;
}
