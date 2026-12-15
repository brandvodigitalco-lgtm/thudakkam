import { getSession } from "@thudakkam/shared/server/session";
import { redirect } from "next/navigation";
import { cache } from "react";

import { bff } from "@/bff.config";
import { localePath } from "@thudakkam/shared/i18n";

/** One /auth/me lookup per request, shared by layouts and pages. */
export const currentUser = cache(() => getSession(bff));

/** Signed-in user holding `workspace`; otherwise redirect to sign-in or the account page. */
export async function requireWorkspace(locale: string, workspace: "candidate" | "guardian", next: string) {
  const me = await currentUser();
  if (!me) redirect(localePath(locale, `/login?next=${encodeURIComponent(next)}`));
  if (!me.workspaces.includes(workspace)) redirect(localePath(locale, `/account`));
  return me;
}
