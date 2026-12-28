import type { ReactNode } from "react";

import { CandidateShell } from "@/components/family/candidate";
import { bff } from "@/bff.config";
import { requireWorkspace } from "@/lib/session";
import { localePath } from "@thudakkam/shared/i18n";
import { sessionGet } from "@thudakkam/shared/server/session";

export const dynamic = "force-dynamic";

export default async function CandidateLayout({ children, params }: { children: ReactNode; params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const [me, profile] = await Promise.all([
    requireWorkspace(locale, "candidate", localePath(locale, `/candidate/family`)),
    sessionGet<{ status: string }>(bff, "candidate/profile/"),
  ]);
  return <CandidateShell me={me} signingUp={profile?.status === "draft"}>{children}</CandidateShell>;
}
