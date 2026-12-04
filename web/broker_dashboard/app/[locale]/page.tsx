import { isLocale } from "@thudakkam/shared/i18n";
import { getSession } from "@thudakkam/shared/server/session";
import { redirect } from "next/navigation";

import { bff } from "@/bff.config";

// Reads the session cookie on every request — never prerender.
export const dynamic = "force-dynamic";

export default async function BrokerHome({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const lang = isLocale(locale) ? locale : "en";
  redirect((await getSession(bff)) ? `/${lang}/dashboard` : `/${lang}/login`);
}
