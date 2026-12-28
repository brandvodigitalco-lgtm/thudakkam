import { getDictionary, isLocale, isMultilingual } from "@thudakkam/shared/i18n";
import { getSession } from "@thudakkam/shared/server/session";
import Link from "next/link";
import { redirect } from "next/navigation";

import { bff } from "@/bff.config";

// Reads the session cookie on every request — never prerender.
export const dynamic = "force-dynamic";

export default async function PortalHome({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const lang = isLocale(locale) ? locale : "en";
  if (await getSession(bff)) redirect(`/${lang}/account`);
  const d = getDictionary(lang);
  return (
    <main id="main" className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center gap-6 px-4 text-center">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/logo-stacked.png" alt="Thudakkam" width={160} height={225} className="h-auto w-40 dark:hidden" />
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/brand/logo-stacked-on-dark.png" alt="Thudakkam" width={160} height={225} className="hidden h-auto w-40 dark:block" />
      <p className="font-display text-lg italic text-muted">{d.common.tagline}</p>
      {isMultilingual && (
      <nav aria-label={d.common.language} className="flex gap-3">
        <Link href="/en" hrefLang="en" lang="en" className="min-h-touch rounded-md border border-line px-4 py-2">English</Link>
        <Link href="/ml" hrefLang="ml" lang="ml" className="min-h-touch rounded-md border border-line px-4 py-2">മലയാളം</Link>
      </nav>
      )}
      <div className="flex w-full flex-col gap-3">
        <Link href={`/${lang}/register`} className="flex min-h-touch items-center justify-center rounded-md bg-primary px-5 font-semibold text-primary-fg no-underline hover:bg-primary-hover hover:no-underline">
          {d.common.register}
        </Link>
        <Link href={`/${lang}/login`} className="flex min-h-touch items-center justify-center rounded-md border border-line bg-surface px-5 font-semibold no-underline hover:no-underline">
          {d.common.signIn}
        </Link>
      </div>
    </main>
  );
}
