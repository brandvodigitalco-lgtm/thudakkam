import { isLocale, translate } from "@thudakkam/shared/i18n";
import { siteUrls } from "@thudakkam/shared/server/urls";
import { notFound } from "next/navigation";

import { SiteChrome } from "@/components/site-chrome";

// The sign-in and broker links come from runtime settings (PORTAL_URL, BROKER_URL). Rendering per
// request means a built image never carries the build machine's values, and a missing setting
// stops the page instead of linking to localhost.
export const dynamic = "force-dynamic";

export default async function Home({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t = (key: string) => translate(locale, key);
  const { portal, broker } = siteUrls();
  const steps = [1, 2, 3].map((n) => ({ title: t(`public.how${n}Title`), body: t(`public.how${n}Body`) }));
  return (
    <SiteChrome locale={locale}>
      <section className="bg-gradient-to-b from-blue-50 to-bg dark:from-surface">
        <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 py-16 sm:px-6 md:grid-cols-[3fr_2fr]">
          <div>
            <h1 className="font-display text-4xl leading-tight text-navy-900 dark:text-gold-200 sm:text-5xl">{t("public.heroTitle")}</h1>
            <p className="mt-5 max-w-xl text-lg text-muted">{t("public.heroBody")}</p>
            <div className="mt-8 flex flex-wrap gap-3">
              <a href={`${portal}/${locale}/register`} className="inline-flex min-h-touch items-center rounded-md bg-primary px-6 font-semibold text-primary-fg no-underline hover:bg-primary-hover hover:no-underline">
                {t("public.ctaRegister")}
              </a>
              <a href={`${broker}/${locale}/register`} className="inline-flex min-h-touch items-center rounded-md border border-line bg-surface px-6 font-semibold no-underline hover:no-underline">
                {t("public.ctaBroker")}
              </a>
            </div>
            <p className="mt-6 text-sm text-muted">{t("public.launchNote")}</p>
          </div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/brand/logo-stacked.png" alt="" width={280} height={395} className="mx-auto h-auto w-56 sm:w-64" />
        </div>
      </section>
      <section id="how" className="mx-auto max-w-6xl scroll-mt-20 px-4 py-16 sm:px-6">
        <h2 className="font-display text-3xl text-navy-900 dark:text-gold-200">{t("public.howTitle")}</h2>
        <ol className="mt-8 grid gap-6 md:grid-cols-3">
          {steps.map((step, i) => (
            <li key={step.title} className="rounded-lg border border-line bg-surface p-6">
              <span aria-hidden className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-gold-50 font-semibold text-navy-900 ring-1 ring-gold-200">{i + 1}</span>
              <h3 className="mt-4 text-lg font-semibold">{step.title}</h3>
              <p className="mt-2 text-muted">{step.body}</p>
            </li>
          ))}
        </ol>
      </section>
      <section id="safety" className="scroll-mt-20 bg-surface">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
          <h2 className="font-display text-3xl text-navy-900 dark:text-gold-200">{t("public.safetyTitle")}</h2>
          <ul className="mt-8 grid gap-4 md:grid-cols-2">
            {[1, 2, 3, 4].map((n) => (
              <li key={n} className="flex gap-3 rounded-lg border border-line p-5">
                <span aria-hidden className="text-gold-600">♥</span>
                <span>{t(`public.safety${n}`)}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>
    </SiteChrome>
  );
}
