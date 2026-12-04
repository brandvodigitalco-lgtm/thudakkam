import { getSession } from "@thudakkam/shared/server/session";
import { redirect } from "next/navigation";
import { cache } from "react";

import { bff } from "@/bff.config";

/** One /auth/me lookup per request, shared by layouts and pages. */
export const currentUser = cache(() => getSession(bff));

/** Signed-in user holding `workspace`; otherwise redirect to sign-in or the account page. */
export async function requireWorkspace(locale: string, workspace: "candidate" | "guardian", next: string) {
  const me = await currentUser();
  if (!me) redirect(`/${locale}/login?next=${encodeURIComponent(next)}`);
  if (!me.workspaces.includes(workspace)) redirect(`/${locale}/account`);
  return me;
}
