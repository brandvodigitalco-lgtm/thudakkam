import { isLocale, type Locale, translate } from "@thudakkam/shared/i18n";
import { publicGet } from "@thudakkam/shared/server/session";
import { siteUrls } from "@thudakkam/shared/server/urls";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { HeroArt, KasavuRule } from "@/components/hero-art";
import { BadgeCheck, Briefcase, Chat, Check, ChevronDown, Family, HandHeart, Language, Search, ShieldCheck, UserPlus } from "@/components/icons";
import { QuickSearchForm } from "@/components/quick-search-form";
import { SiteChrome } from "@/components/site-chrome";

/* Public homepage. Every claim here describes a rule the backend enforces today. There are no
 * member profiles, counts or stories on this page: profiles are only ever shown to signed-in,
 * approved members who match each other's preferences (FRONTEND_AUDIT.md, refresh plan §5). */

interface Ref {
  id: string;
  name: string;
}

type T = (key: string, params?: Record<string, string | number>) => string;

const AGES = Array.from({ length: 53 }, (_, i) => 18 + i); // 18–70

export default async function Home({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!isLocale(locale)) notFound();
  const t: T = (key, p) => translate(locale, key, p);
  const { portal, broker } = siteUrls();
  // Public reference data (no sign-in). If the backend is unreachable the religion filter is
  // simply left out; the other fields still work.
  const religions = (await publicGet<Ref[]>("reference/religions/", locale)) ?? [];

  return (
    <SiteChrome locale={locale}>
      <Hero locale={locale} t={t} portal={portal} religions={religions} />
      <TrustStrip t={t} />
      <HowItWorks t={t} />
      <WhyThudakkam t={t} />
      <Safety t={t} />
      <Families t={t} locale={locale} portal={portal} broker={broker} />
      <Faq t={t} />
      <ClosingCta t={t} locale={locale} portal={portal} />
    </SiteChrome>
  );
}

/* ------------------------------------------------------------------ hero + quick search */

function Hero({ locale, t, portal, religions }: { locale: Locale; t: T; portal: string; religions: Ref[] }) {
  const field = "block w-full min-h-touch rounded-md border border-line bg-surface px-3 text-base text-fg";
  return (
    <section className="relative isolate overflow-hidden bg-navy-900 text-white">
      <HeroArt className="absolute inset-0 -z-10 h-full w-full" />
      <div aria-hidden className="absolute inset-0 -z-10 bg-gradient-to-b from-navy-900/70 to-navy-900/30 lg:bg-gradient-to-r lg:from-navy-900/90 lg:via-navy-900/40 lg:to-transparent" />
      <div className="mx-auto max-w-6xl px-4 pb-10 pt-14 sm:px-6 sm:pt-20 lg:pb-16">
        <div className="max-w-2xl">
          <p className="th-eyebrow text-gold-200">{t("public.heroEyebrow")}</p>
          <h1 className="mt-4 font-display text-4xl leading-tight text-white sm:text-5xl lg:text-6xl">
            {t("public.heroTitleA")} <span className="text-gold-200">{t("public.heroTitleB")}</span>
          </h1>
          <p className="mt-5 max-w-xl text-lg text-blue-50">{t("public.heroBody2")}</p>
          <div className="mt-8 flex flex-wrap gap-3">
            <a href={`${portal}/${locale}/register`} className="inline-flex min-h-touch items-center rounded-md bg-gold-200 px-6 font-semibold text-navy-900 no-underline shadow-lg shadow-navy-900/30 hover:bg-gold-50 hover:no-underline">
              {t("public.ctaRegister")}
            </a>
            <a href="#how" className="inline-flex min-h-touch items-center rounded-md border border-white/60 px-6 font-semibold text-white no-underline hover:bg-white/10 hover:no-underline">
              {t("public.nav_how")}
            </a>
          </div>
        </div>

        <QuickSearchForm
          action={`${portal}/${locale}/candidate/discover`}
          labelledBy="th-quick-search"
          className="mt-12 rounded-lg bg-surface p-5 text-fg shadow-2xl shadow-navy-900/40 ring-1 ring-gold-200/60 sm:p-6"
        >
          <h2 id="th-quick-search" className="flex items-center gap-2 font-display text-xl text-navy-900">
            <Search className="h-5 w-5 text-gold-600" /> {t("public.quickTitle")}
          </h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1.4fr_1.4fr_auto] lg:items-end">
            <QuickField label={t("public.quickAgeFrom")} id="qs-age-min">
              <select id="qs-age-min" name="age_min" defaultValue="" className={field}>
                <option value="">{t("public.quickAny")}</option>
                {AGES.map((a) => (
                  <option key={a} value={a}>{a}</option>
                ))}
              </select>
            </QuickField>
            <QuickField label={t("public.quickAgeTo")} id="qs-age-max">
              <select id="qs-age-max" name="age_max" defaultValue="" className={field}>
                <option value="">{t("public.quickAny")}</option>
                {AGES.map((a) => (
                  <option key={a} value={a}>{a}</option>
                ))}
              </select>
            </QuickField>
            {religions.length > 0 && (
              <QuickField label={t("profile.field.religion")} id="qs-religion">
                <select id="qs-religion" name="religion" defaultValue="" className={field}>
                  <option value="">{t("public.quickAny")}</option>
                  {religions.map((r) => (
                    <option key={r.id} value={r.id}>{r.name}</option>
                  ))}
                </select>
              </QuickField>
            )}
            <QuickField label={t("profile.field.city")} id="qs-city">
              <input id="qs-city" name="city" maxLength={100} placeholder={t("public.quickCityPlaceholder")} className={`${field} placeholder:text-muted`} />
            </QuickField>
            <button type="submit" className="inline-flex min-h-touch items-center justify-center gap-2 rounded-md bg-primary px-6 font-semibold text-primary-fg hover:bg-primary-hover">
              <Search className="h-5 w-5" /> {t("public.quickSubmit")}
            </button>
          </div>
          <p className="mt-3 text-sm text-muted">{t("public.quickNote")}</p>
        </QuickSearchForm>
      </div>
    </section>
  );
}

function QuickField({ label, id, children }: { label: string; id: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium text-fg">{label}</label>
      {children}
    </div>
  );
}

/* ------------------------------------------------------------------ sections */

function TrustStrip({ t }: { t: T }) {
  const items = [
    { icon: <BadgeCheck />, title: t("public.trust1Title"), body: t("public.trust1Body") },
    { icon: <HandHeart />, title: t("public.trust2Title"), body: t("public.trust2Body") },
    { icon: <Family />, title: t("public.trust3Title"), body: t("public.trust3Body") },
    { icon: <Language />, title: t("public.trust4Title"), body: t("public.trust4Body") },
  ];
  return (
    <section aria-label={t("public.trustLabel")} className="border-b border-gold-200/60 bg-gold-50">
      <ul className="mx-auto grid max-w-6xl gap-6 px-4 py-8 sm:grid-cols-2 sm:px-6 lg:grid-cols-4">
        {items.map((i) => (
          <li key={i.title} className="flex items-start gap-3">
            <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-surface text-gold-600 ring-1 ring-gold-200">{i.icon}</span>
            <span>
              <span className="block font-semibold text-navy-900">{i.title}</span>
              <span className="block text-sm text-muted">{i.body}</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function SectionHeading({ eyebrow, title, intro, id }: { eyebrow: string; title: string; intro?: string; id: string }) {
  return (
    <header className="mx-auto max-w-2xl text-center">
      <p className="th-eyebrow text-gold-600">{eyebrow}</p>
      <h2 id={id} className="mt-3 font-display text-3xl text-navy-900 dark:text-gold-200 sm:text-4xl">{title}</h2>
      <KasavuRule className="mt-4" />
      {intro && <p className="mt-4 text-lg text-muted">{intro}</p>}
    </header>
  );
}

function HowItWorks({ t }: { t: T }) {
  const steps = [
    { icon: <UserPlus />, title: t("public.step1Title"), body: t("public.step1Body") },
    { icon: <ShieldCheck />, title: t("public.step2Title"), body: t("public.step2Body") },
    { icon: <Search />, title: t("public.step3Title"), body: t("public.step3Body") },
    { icon: <Chat />, title: t("public.step4Title"), body: t("public.step4Body") },
  ];
  return (
    <section id="how" aria-labelledby="th-how" className="scroll-mt-20 py-16 sm:py-20">
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <SectionHeading id="th-how" eyebrow={t("public.howEyebrow")} title={t("public.howTitle")} intro={t("public.howIntro")} />
        <ol className="mt-12 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {steps.map((s, i) => (
            <li key={s.title} className="relative rounded-lg border border-line bg-surface p-6 shadow-sm">
              <span aria-hidden className="absolute -top-3 left-6 rounded-full bg-navy-900 px-3 py-0.5 text-sm font-semibold text-gold-200">{String(i + 1).padStart(2, "0")}</span>
              <span className="mt-2 inline-flex h-12 w-12 items-center justify-center rounded-full bg-blue-50 text-blue-700">{s.icon}</span>
              <h3 className="mt-4 text-lg font-semibold text-navy-900 dark:text-gold-200">{s.title}</h3>
              <p className="mt-2 text-muted">{s.body}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

function WhyThudakkam({ t }: { t: T }) {
  const points = [1, 2, 3, 4, 5, 6].map((n) => t(`public.why${n}`));
  return (
    <section id="why" aria-labelledby="th-why" className="scroll-mt-20 bg-surface py-16 sm:py-20">
      <div className="mx-auto grid max-w-6xl items-center gap-12 px-4 sm:px-6 lg:grid-cols-2">
        <div>
          <p className="th-eyebrow text-gold-600">{t("public.whyEyebrow")}</p>
          <h2 id="th-why" className="mt-3 font-display text-3xl text-navy-900 dark:text-gold-200 sm:text-4xl">{t("public.whyTitle")}</h2>
          <p className="mt-4 text-lg text-muted">{t("public.whyIntro")}</p>
          <ul className="mt-8 space-y-3">
            {points.map((p) => (
              <li key={p} className="flex items-start gap-3 rounded-md border border-line bg-bg px-4 py-3">
                <span className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-gold-200 text-navy-900">
                  <Check className="h-4 w-4" />
                </span>
                <span>{p}</span>
              </li>
            ))}
          </ul>
        </div>
        <figure className="relative mx-auto w-full max-w-md">
          <div aria-hidden className="absolute -inset-4 rounded-[2rem] bg-gradient-to-br from-gold-50 to-blue-50" />
          <div className="relative overflow-hidden rounded-[1.5rem] bg-navy-900 p-8 text-center shadow-xl">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/logo-stacked.png" alt="" width={280} height={395} className="mx-auto h-auto w-40 rounded-xl bg-white p-3 sm:w-48" />
            <blockquote className="mt-6 font-display text-xl italic text-gold-200">{t("public.whyQuote")}</blockquote>
            <figcaption className="mt-3 text-sm text-blue-100">{t("common.tagline")}</figcaption>
          </div>
        </figure>
      </div>
    </section>
  );
}

function Safety({ t }: { t: T }) {
  const items = [1, 2, 3, 4].map((n) => ({ title: t(`public.safe${n}Title`), body: t(`public.safety${n}`) }));
  return (
    <section id="safety" aria-labelledby="th-safety" className="scroll-mt-20 py-16 sm:py-20">
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <SectionHeading id="th-safety" eyebrow={t("public.safetyEyebrow")} title={t("public.safetyTitle")} />
        <ul className="mt-12 grid gap-6 sm:grid-cols-2">
          {items.map((i) => (
            <li key={i.title} className="flex gap-4 rounded-lg border border-line bg-surface p-6">
              <span className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-navy-900 text-gold-200">
                <ShieldCheck />
              </span>
              <span>
                <span className="block text-lg font-semibold text-navy-900 dark:text-gold-200">{i.title}</span>
                <span className="mt-1 block text-muted">{i.body}</span>
              </span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function Families({ t, locale, portal, broker }: { t: T; locale: Locale; portal: string; broker: string }) {
  return (
    <section aria-labelledby="th-families" className="bg-gold-50 py-16 sm:py-20">
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <SectionHeading id="th-families" eyebrow={t("public.familiesEyebrow")} title={t("public.familiesTitle")} intro={t("public.familiesIntro")} />
        <div className="mt-12 grid gap-6 md:grid-cols-2">
          <article className="flex flex-col rounded-lg border border-gold-200 bg-surface p-6 shadow-sm">
            <span className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-blue-50 text-blue-700"><Family /></span>
            <h3 className="mt-4 text-xl font-semibold text-navy-900">{t("public.parentsTitle")}</h3>
            <p className="mt-2 flex-1 text-muted">{t("public.parentsBody")}</p>
            <a href={`${portal}/${locale}/register`} className="mt-6 inline-flex min-h-touch items-center self-start rounded-md bg-primary px-5 font-semibold text-primary-fg no-underline hover:bg-primary-hover hover:no-underline">
              {t("public.parentsCta")}
            </a>
          </article>
          <article className="flex flex-col rounded-lg border border-gold-200 bg-surface p-6 shadow-sm">
            <span className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-blue-50 text-blue-700"><Briefcase /></span>
            <h3 className="mt-4 text-xl font-semibold text-navy-900">{t("public.brokersTitle")}</h3>
            <p className="mt-2 flex-1 text-muted">{t("public.brokersBody")}</p>
            <a href={`${broker}/${locale}/register`} className="mt-6 inline-flex min-h-touch items-center self-start rounded-md border border-blue-700 px-5 font-semibold text-blue-700 no-underline hover:bg-blue-50 hover:no-underline">
              {t("public.ctaBroker")}
            </a>
          </article>
        </div>
      </div>
    </section>
  );
}

function Faq({ t }: { t: T }) {
  const items = [1, 2, 3, 4, 5, 6, 7].map((n) => ({ q: t(`public.faq${n}Q`), a: t(`public.faq${n}A`) }));
  return (
    <section id="faq" aria-labelledby="th-faq" className="scroll-mt-20 py-16 sm:py-20">
      <div className="mx-auto max-w-3xl px-4 sm:px-6">
        <SectionHeading id="th-faq" eyebrow={t("public.faqEyebrow")} title={t("public.faqTitle")} />
        <div className="mt-10 divide-y divide-line rounded-lg border border-line bg-surface">
          {items.map((i) => (
            <details key={i.q} className="group px-5">
              <summary className="flex min-h-touch cursor-pointer list-none items-center justify-between gap-4 py-4 font-semibold text-navy-900 dark:text-gold-200 [&::-webkit-details-marker]:hidden">
                {i.q}
                <ChevronDown className="h-5 w-5 shrink-0 text-gold-600 transition-transform group-open:rotate-180" />
              </summary>
              <p className="pb-5 text-muted">{i.a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

function ClosingCta({ t, locale, portal }: { t: T; locale: Locale; portal: string }) {
  return (
    <section className="px-4 pb-16 sm:px-6 sm:pb-20">
      <div className="relative mx-auto max-w-6xl overflow-hidden rounded-[1.5rem] bg-navy-900 px-6 py-12 text-center text-white sm:px-12">
        <div aria-hidden className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-gold-600 via-gold-200 to-gold-600" />
        <h2 className="font-display text-3xl text-white sm:text-4xl">{t("public.closingTitle")}</h2>
        <p className="mx-auto mt-4 max-w-xl text-lg text-blue-100">{t("public.closingBody")}</p>
        <a href={`${portal}/${locale}/register`} className="mt-8 inline-flex min-h-touch items-center rounded-md bg-gold-200 px-8 font-semibold text-navy-900 no-underline hover:bg-gold-50 hover:no-underline">
          {t("public.ctaRegister")}
        </a>
      </div>
    </section>
  );
}
