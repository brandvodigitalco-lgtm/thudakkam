import { getSession } from "@thudakkam/shared/server/session";
import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { bff } from "@/bff.config";

import { AccountClient } from "./account-client";
import { localePath } from "@thudakkam/shared/i18n";

export const metadata: Metadata = { title: "My account" };

// Reads the session cookie on every request — never prerender.
export const dynamic = "force-dynamic";

export default async function AccountPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const me = await getSession(bff);
  if (!me) redirect(`${localePath(locale, "/login")}?next=${localePath(locale, "/account")}`);
  return <AccountClient initialMe={me} />;
}
