import type { ReactNode } from "react";

import { CandidateShell } from "@/components/family/candidate";
import { requireWorkspace } from "@/lib/session";

export const dynamic = "force-dynamic";

export default async function CandidateLayout({ children, params }: { children: ReactNode; params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const me = await requireWorkspace(locale, "candidate", `/${locale}/candidate/family`);
  return <CandidateShell me={me}>{children}</CandidateShell>;
}
