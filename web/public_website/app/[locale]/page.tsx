import { isLocale, type Locale, translate } from "@thudakkam/shared/i18n";
import { publicGet } from "@thudakkam/shared/server/session";
import { siteUrls } from "@thudakkam/shared/server/urls";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { Butterfly } from "@/components/butterfly";
import { ArrowUpRight, BadgeCheck, Briefcase, Chat, Check, ChevronDown, Family, HandHeart, Language, Search, ShieldCheck, UserPlus } from "@/components/icons";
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
  const field = "block w-full min-h-touch rounded-full border border-transparent bg-blue-50 px-5 text-base text-fg ring-1 ring-line/70 transition-shadow focus:bg-surface focus:ring-2 focus:ring-blue-500";
  return (
    <section className="relative isolate overflow-hidden bg-navy-900 text-white">
      <div aria-hidden className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_top_right,rgb(var(--th-blue-700))_0%,rgb(var(--th-navy-900))_55%)]" />
      <div aria-hidden className="absolute inset-0 -z-10 opacity-[0.07] [background-image:radial-gradient(rgb(var(--th-gold-200))_1px,transparent_1px)] [background-size:22px_22px]" />
      <div aria-hidden className="absolute -right-24 top-1/4 -z-10 h-[28rem] w-[28rem] rounded-full bg-gold-200/15 blur-3xl" />
      <div aria-hidden className="absolute inset-0 -z-10 bg-gradient-to-b from-navy-900/80 via-navy-900/50 to-navy-900/70 lg:bg-gradient-to-r lg:from-navy-900/95 lg:via-navy-900/50 lg:to-transparent" />
      <div aria-hidden className="absolute -left-32 top-10 -z-10 h-96 w-96 rounded-full bg-blue-500/30 blur-3xl" />
      {/* butterflies */}
      <Butterfly className="absolute left-[6%] top-[14%] hidden sm:inline-block" size={40} duration={16} rotate={-12} />
      <Butterfly className="absolute left-[46%] top-[10%] hidden sm:inline-block" size={34} tone="light" duration={12} delay={-3} rotate={10} />
      <Butterfly className="absolute right-[30%] top-[22%] hidden lg:inline-block" size={56} duration={18} delay={-6} rotate={-8} />
      <Butterfly className="absolute right-[8%] top-[12%] hidden lg:inline-block" size={38} tone="blue" duration={13} delay={-2} rotate={14} />
      <Butterfly className="absolute right-[18%] top-[48%] hidden lg:inline-block" size={30} tone="light" duration={11} delay={-8} />

      <div className="mx-auto max-w-6xl px-4 pb-12 pt-14 sm:px-6 sm:pt-20 lg:pb-20 lg:pt-24">
        <div className="grid items-center gap-12 lg:grid-cols-[1.25fr_1fr]">
        <div className="max-w-2xl">
          <p className="inline-flex items-center gap-2 rounded-full border border-white/20 bg-white/10 px-4 py-1.5 text-sm font-semibold text-gold-200 backdrop-blur">
            <span className="h-2 w-2 rounded-full bg-gold-200" />
            {t("public.heroEyebrow")}
          </p>
          <h1 className="mt-6 text-4xl font-extrabold leading-[1.1] tracking-tight [&:lang(ml)]:leading-[1.45] [&:lang(ml)]:tracking-normal text-white sm:text-5xl lg:text-[3.5rem]">
            {t("public.heroTitleA")}{" "}
            <span className="rounded-2xl bg-gold-200 px-3 text-navy-900 [-webkit-box-decoration-break:clone] [box-decoration-break:clone]">{t("public.heroTitleB")}</span>
          </h1>
          <p className="mt-6 max-w-xl text-lg text-blue-50/90">{t("public.heroBody2")}</p>
          <div className="mt-9 flex flex-wrap items-center gap-3">
            <a
              href={`${portal}/${locale}/register`}
              className="group inline-flex min-h-[3.25rem] items-center gap-3 rounded-full bg-gold-200 py-1.5 pl-6 pr-1.5 font-bold text-navy-900 no-underline shadow-xl shadow-navy-900/40 transition-transform hover:-translate-y-0.5 hover:no-underline"
            >
              {t("public.ctaRegister")}
              <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-navy-900 text-gold-200 transition-transform group-hover:rotate-45">
                <ArrowUpRight className="h-5 w-5" />
              </span>
            </a>
            <a href="#how" className="inline-flex min-h-[3.25rem] items-center rounded-full border border-white/25 bg-white/10 px-6 font-semibold text-white no-underline backdrop-blur hover:bg-white/20 hover:no-underline">
              {t("public.nav_how")}
            </a>
          </div>
        </div>

        <HeroPhoto t={t} />
        </div>

        <QuickSearchForm
          action={`${portal}/${locale}/candidate/discover`}
          labelledBy="th-quick-search"
          className="relative mt-14 rounded-[2rem] bg-surface/95 p-5 text-fg shadow-2xl shadow-navy-900/50 ring-1 ring-white/40 backdrop-blur sm:p-7"
        >
          <Butterfly className="absolute -right-3 -top-6" size={44} drift={false} rotate={18} />
          <h2 id="th-quick-search" className="flex items-center gap-3 text-xl font-bold text-navy-900">
            <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-gold-50 text-gold-600 ring-1 ring-gold-200">
              <Search className="h-5 w-5" />
            </span>
            {t("public.quickTitle")}
          </h2>
          <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1.4fr_1.4fr_auto] lg:items-end">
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
            <button type="submit" className="inline-flex min-h-touch items-center justify-center gap-2 rounded-full bg-navy-900 px-7 font-bold text-gold-200 shadow-lg shadow-navy-900/30 transition-transform hover:-translate-y-0.5">
              <Search className="h-5 w-5" /> {t("public.quickSubmit")}
            </button>
          </div>
          <p className="mt-4 text-sm text-muted">{t("public.quickNote")}</p>
        </QuickSearchForm>
      </div>
    </section>
  );
}

/** The couple portrait supplied by the owner (decorative: it is not a member profile). */
function HeroPhoto({ t }: { t: T }) {
  return (
    <div className="relative mx-auto w-full max-w-md lg:max-w-none">
      <div aria-hidden className="absolute -inset-3 rotate-3 rounded-[2.75rem] bg-gradient-to-br from-gold-200/70 via-gold-400/30 to-blue-500/30" />
      <div className="relative aspect-[4/5] overflow-hidden rounded-[2.5rem] shadow-2xl shadow-navy-900/60 ring-4 ring-white/15">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/images/hero-couple-1200.webp"
          srcSet="/images/hero-couple-800.webp 800w, /images/hero-couple-1200.webp 1200w"
          sizes="(min-width: 1024px) 480px, 90vw"
          alt=""
          width={1200}
          height={800}
          fetchPriority="high"
          className="absolute inset-0 h-full w-full object-cover object-[45%_center]"
        />
        <div aria-hidden className="absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-navy-900/70 to-transparent" />
        <p className="absolute inset-x-5 bottom-5 font-display text-lg italic text-gold-200">{t("common.tagline")}</p>
      </div>
      <Butterfly className="absolute -left-6 top-10" size={54} duration={15} />
      <Butterfly className="absolute -right-4 top-1/3" size={40} tone="light" duration={12} delay={-4} />
      <Butterfly className="absolute bottom-24 -left-3" size={30} tone="blue" duration={13} delay={-7} />
      <span aria-hidden className="th-float absolute -right-3 top-6 hidden items-center gap-2 rounded-2xl border border-white/30 bg-white/20 px-4 py-2.5 text-sm font-semibold text-white shadow-xl backdrop-blur-md sm:inline-flex">
        <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-gold-200 text-navy-900"><BadgeCheck className="h-4 w-4" /></span>
        {t("public.trust1Title")}
      </span>
      <span aria-hidden className="th-float absolute -left-4 bottom-20 hidden items-center gap-2 rounded-2xl border border-white/30 bg-white/20 px-4 py-2.5 text-sm font-semibold text-white shadow-xl backdrop-blur-md [animation-delay:-3s] sm:inline-flex">
        <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-gold-200 text-navy-900"><HandHeart className="h-4 w-4" /></span>
        {t("public.trust2Title")}
      </span>
    </div>
  );
}

function QuickField({ label, id, children }: { label: string; id: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block pl-4 text-sm font-semibold text-fg">{label}</label>
      {children}
    </div>
  );
}

/* ------------------------------------------------------------------ sections */

const tile = "inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-navy-900 to-blue-700 text-gold-200 shadow-lg shadow-navy-900/20";

function TrustStrip({ t }: { t: T }) {
  const items = [
    { icon: <BadgeCheck />, title: t("public.trust1Title"), body: t("public.trust1Body") },
    { icon: <HandHeart />, title: t("public.trust2Title"), body: t("public.trust2Body") },
    { icon: <Family />, title: t("public.trust3Title"), body: t("public.trust3Body") },
    { icon: <Language />, title: t("public.trust4Title"), body: t("public.trust4Body") },
  ];
  return (
    <section aria-label={t("public.trustLabel")} className="relative z-10 -mt-6 px-4 sm:px-6">
      <ul className="mx-auto grid max-w-6xl gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {items.map((i) => (
          <li key={i.title} className="flex items-start gap-4 rounded-3xl bg-surface p-5 shadow-[0_12px_40px_-16px_rgb(7_42_99/0.35)] ring-1 ring-line/60">
            <span className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gold-50 text-gold-600 ring-1 ring-gold-200">{i.icon}</span>
            <span>
              <span className="block font-bold text-navy-900 dark:text-gold-200">{i.title}</span>
              <span className="mt-0.5 block text-sm text-muted">{i.body}</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function SectionHeading({ eyebrow, title, intro, id, align = "center" }: { eyebrow: string; title: string; intro?: string; id: string; align?: "center" | "left" }) {
  return (
    <header className={align === "center" ? "mx-auto max-w-2xl text-center" : "max-w-2xl"}>
      <p className="inline-flex items-center gap-2 rounded-full bg-gold-50 px-4 py-1.5 text-sm font-semibold text-gold-600 ring-1 ring-gold-200 dark:bg-accent-soft">
        <Butterfly size={20} drift={false} />
        {eyebrow}
      </p>
      <h2 id={id} className="mt-4 text-3xl font-extrabold tracking-tight text-navy-900 dark:text-gold-200 sm:text-[2.6rem] sm:leading-tight">{title}</h2>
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
    <section id="how" aria-labelledby="th-how" className="scroll-mt-20 py-20 sm:py-24">
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <SectionHeading id="th-how" eyebrow={t("public.howEyebrow")} title={t("public.howTitle")} intro={t("public.howIntro")} />
        <ol className="mt-14 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {steps.map((s, i) => (
            <li key={s.title} className="group relative overflow-hidden rounded-[1.75rem] bg-surface p-6 shadow-[0_10px_30px_-14px_rgb(7_42_99/0.3)] ring-1 ring-line/60 transition-transform hover:-translate-y-1">
              <span aria-hidden className="absolute -right-2 -top-4 text-7xl font-extrabold text-blue-50 dark:text-accent-soft">{String(i + 1).padStart(2, "0")}</span>
              <span className={`relative ${tile}`}>{s.icon}</span>
              <h3 className="relative mt-5 text-lg font-bold text-navy-900 dark:text-gold-200">{s.title}</h3>
              <p className="relative mt-2 text-muted">{s.body}</p>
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
    <section id="why" aria-labelledby="th-why" className="scroll-mt-20 overflow-hidden bg-surface py-20 sm:py-24">
      <div className="mx-auto grid max-w-6xl items-center gap-14 px-4 sm:px-6 lg:grid-cols-2">
        <div>
          <SectionHeading id="th-why" eyebrow={t("public.whyEyebrow")} title={t("public.whyTitle")} intro={t("public.whyIntro")} align="left" />
          <ul className="mt-8 grid gap-3 sm:grid-cols-2">
            {points.map((p) => (
              <li key={p} className="flex items-start gap-3 rounded-2xl bg-bg px-4 py-3.5 ring-1 ring-line/60">
                <span className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-navy-900 text-gold-200">
                  <Check className="h-4 w-4" />
                </span>
                <span>{p}</span>
              </li>
            ))}
          </ul>
        </div>
        <figure className="relative mx-auto w-full max-w-md">
          <div aria-hidden className="absolute -inset-6 rounded-[2.5rem] bg-gradient-to-br from-gold-200/50 via-blue-50 to-blue-100 blur-sm" />
          <Butterfly className="absolute -left-6 top-6 z-10" size={52} duration={15} />
          <Butterfly className="absolute -right-4 bottom-16 z-10" size={36} tone="blue" duration={12} delay={-4} />
          <div className="relative overflow-hidden rounded-[2rem] bg-navy-900 p-8 text-center shadow-2xl">
            <div aria-hidden className="absolute -right-10 -top-10 h-40 w-40 rounded-full bg-gold-200/20 blur-2xl" />
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/brand/logo-stacked.png" alt="" width={280} height={395} className="relative mx-auto h-auto w-40 rounded-3xl bg-white p-3 shadow-xl sm:w-48" />
            <blockquote className="relative mt-6 font-display text-xl italic text-gold-200">{t("public.whyQuote")}</blockquote>
            <figcaption className="relative mt-3 text-sm text-blue-100">{t("common.tagline")}</figcaption>
          </div>
        </figure>
      </div>
    </section>
  );
}

function Safety({ t }: { t: T }) {
  const items = [1, 2, 3, 4].map((n) => ({ title: t(`public.safe${n}Title`), body: t(`public.safety${n}`) }));
  return (
    <section id="safety" aria-labelledby="th-safety" className="scroll-mt-20 py-20 sm:py-24">
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <SectionHeading id="th-safety" eyebrow={t("public.safetyEyebrow")} title={t("public.safetyTitle")} />
        <ul className="mt-14 grid gap-5 sm:grid-cols-2">
          {items.map((i) => (
            <li key={i.title} className="flex gap-5 rounded-[1.75rem] bg-surface p-6 shadow-[0_10px_30px_-14px_rgb(7_42_99/0.3)] ring-1 ring-line/60">
              <span className={tile}>
                <ShieldCheck />
              </span>
              <span>
                <span className="block text-lg font-bold text-navy-900 dark:text-gold-200">{i.title}</span>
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
    <section aria-labelledby="th-families" className="relative overflow-hidden bg-gradient-to-b from-gold-50 to-bg py-20 sm:py-24">
      <Butterfly className="absolute right-[8%] top-12 hidden sm:inline-block" size={44} duration={17} />
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <SectionHeading id="th-families" eyebrow={t("public.familiesEyebrow")} title={t("public.familiesTitle")} intro={t("public.familiesIntro")} />
        <div className="mt-14 grid gap-6 md:grid-cols-2">
          <article className="flex flex-col rounded-[2rem] bg-surface p-7 shadow-[0_12px_40px_-16px_rgb(7_42_99/0.35)] ring-1 ring-gold-200/70">
            <span className={tile}><Family /></span>
            <h3 className="mt-5 text-xl font-bold text-navy-900">{t("public.parentsTitle")}</h3>
            <p className="mt-2 flex-1 text-muted">{t("public.parentsBody")}</p>
            <a href={`${portal}/${locale}/register`} className="mt-7 inline-flex min-h-touch items-center gap-2 self-start rounded-full bg-navy-900 px-6 font-bold text-gold-200 no-underline shadow-lg shadow-navy-900/20 hover:no-underline">
              {t("public.parentsCta")} <ArrowUpRight className="h-4 w-4" />
            </a>
          </article>
          <article className="flex flex-col rounded-[2rem] bg-surface p-7 shadow-[0_12px_40px_-16px_rgb(7_42_99/0.35)] ring-1 ring-gold-200/70">
            <span className={tile}><Briefcase /></span>
            <h3 className="mt-5 text-xl font-bold text-navy-900">{t("public.brokersTitle")}</h3>
            <p className="mt-2 flex-1 text-muted">{t("public.brokersBody")}</p>
            <a href={`${broker}/${locale}/register`} className="mt-7 inline-flex min-h-touch items-center gap-2 self-start rounded-full border border-navy-900/20 bg-blue-50 px-6 font-bold text-navy-900 no-underline hover:bg-blue-100 hover:no-underline">
              {t("public.ctaBroker")} <ArrowUpRight className="h-4 w-4" />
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
    <section id="faq" aria-labelledby="th-faq" className="scroll-mt-20 py-20 sm:py-24">
      <div className="mx-auto max-w-3xl px-4 sm:px-6">
        <SectionHeading id="th-faq" eyebrow={t("public.faqEyebrow")} title={t("public.faqTitle")} />
        <div className="mt-12 space-y-3">
          {items.map((i) => (
            <details key={i.q} className="group rounded-3xl bg-surface px-6 shadow-sm ring-1 ring-line/60 open:shadow-[0_10px_30px_-14px_rgb(7_42_99/0.3)]">
              <summary className="flex min-h-touch cursor-pointer list-none items-center justify-between gap-4 py-5 font-bold text-navy-900 dark:text-gold-200 [&::-webkit-details-marker]:hidden">
                {i.q}
                <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-blue-50 text-navy-900 transition-transform group-open:rotate-180 group-open:bg-gold-200">
                  <ChevronDown className="h-5 w-5" />
                </span>
              </summary>
              <p className="pb-6 text-muted">{i.a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

function ClosingCta({ t, locale, portal }: { t: T; locale: Locale; portal: string }) {
  return (
    <section className="px-4 pb-20 sm:px-6 sm:pb-24">
      <div className="relative mx-auto max-w-6xl overflow-hidden rounded-[2.5rem] bg-navy-900 px-6 py-16 text-center text-white shadow-2xl sm:px-12">
        <div aria-hidden className="absolute -left-20 -top-24 h-72 w-72 rounded-full bg-blue-500/40 blur-3xl" />
        <div aria-hidden className="absolute -bottom-24 -right-16 h-72 w-72 rounded-full bg-gold-200/25 blur-3xl" />
        <Butterfly className="absolute left-[10%] top-10" size={46} duration={14} />
        <Butterfly className="absolute right-[12%] top-16 hidden sm:inline-block" size={34} tone="light" duration={11} delay={-5} />
        <Butterfly className="absolute bottom-10 right-[22%] hidden sm:inline-block" size={28} tone="blue" duration={13} delay={-2} />
        <h2 className="relative text-3xl font-extrabold tracking-tight text-white sm:text-5xl">{t("public.closingTitle")}</h2>
        <p className="relative mx-auto mt-5 max-w-xl text-lg text-blue-100">{t("public.closingBody")}</p>
        <a
          href={`${portal}/${locale}/register`}
          className="group relative mt-9 inline-flex min-h-[3.25rem] items-center gap-3 rounded-full bg-gold-200 py-1.5 pl-7 pr-1.5 font-bold text-navy-900 no-underline shadow-xl hover:no-underline"
        >
          {t("public.ctaRegister")}
          <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-navy-900 text-gold-200 transition-transform group-hover:rotate-45">
            <ArrowUpRight className="h-5 w-5" />
          </span>
        </a>
      </div>
    </section>
  );
}
