import { isLocale, type Locale, translate } from "@thudakkam/shared/i18n";
import { publicGet } from "@thudakkam/shared/server/session";
import { siteUrls } from "@thudakkam/shared/server/urls";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { Butterfly } from "@/components/butterfly";
import { ArrowUpRight, BadgeCheck, Briefcase, Chat, Check, ChevronDown, Family, HandHeart, Language, Phone, Search, ShieldCheck, UserPlus, XMark } from "@/components/icons";
import { QuickSearchForm } from "@/components/quick-search-form";
import { SiteChrome } from "@/components/site-chrome";

// The sign-in and broker links come from runtime settings (PORTAL_URL, BROKER_URL). Rendering per
// request means a built image never carries the build machine's values, and a missing setting
// stops the page instead of linking to localhost.
export const dynamic = "force-dynamic";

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
      <Hero locale={locale} t={t} portal={portal} />
      <SearchBar locale={locale} t={t} portal={portal} religions={religions} />
      <TrustStrip t={t} />
      <HowItWorks t={t} />
      <Promises t={t} />
      <WhyThudakkam t={t} />
      <Families t={t} locale={locale} portal={portal} broker={broker} />
      <Faq t={t} />
      <ClosingCta t={t} locale={locale} portal={portal} />
    </SiteChrome>
  );
}

/* ------------------------------------------------------------------ hero + register + search */

function Hero({ locale, t, portal }: { locale: Locale; t: T; portal: string }) {
  return (
    <section className="relative isolate overflow-hidden bg-navy-900 text-white">
      {/* The owner's couple portrait (decorative: it is not a member profile). Full-bleed on
          large screens; a photo band above the text on phones. */}
      <div className="relative -z-10 aspect-[4/3] sm:aspect-[16/9] lg:absolute lg:inset-0 lg:aspect-auto">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/images/hero-couple-1600.webp"
          srcSet="/images/hero-couple-800.webp 800w, /images/hero-couple-1200.webp 1200w, /images/hero-couple-1600.webp 1600w"
          sizes="100vw"
          alt=""
          width={1600}
          height={1067}
          fetchPriority="high"
          className="absolute inset-0 h-full w-full object-cover object-[50%_25%]"
        />
        <div aria-hidden className="absolute inset-0 bg-gradient-to-t from-navy-900 via-navy-900/25 to-transparent lg:hidden" />
        <div aria-hidden className="absolute inset-0 hidden bg-[linear-gradient(90deg,rgb(var(--th-navy-900)/0.92)_0%,rgb(var(--th-navy-900)/0.35)_38%,rgb(var(--th-navy-900)/0.25)_55%,rgb(var(--th-navy-900)/0.85)_100%)] lg:block" />
        <div aria-hidden className="absolute inset-x-0 bottom-0 hidden h-2/5 bg-gradient-to-t from-navy-900 to-transparent lg:block" />
      </div>
      <Butterfly className="absolute left-[5%] top-[8%] hidden lg:inline-block" size={40} duration={16} rotate={-12} />
      <Butterfly className="absolute left-[44%] top-[12%] hidden lg:inline-block" size={34} tone="light" duration={12} delay={-3} rotate={10} />
      <Butterfly className="absolute right-[34%] bottom-[30%] hidden lg:inline-block" size={46} duration={18} delay={-6} rotate={-8} />
      <Butterfly className="absolute right-[4%] top-[6%] hidden lg:inline-block" size={36} tone="blue" duration={13} delay={-2} rotate={14} />

      <div className="mx-auto grid max-w-6xl gap-10 px-4 pb-24 sm:px-6 lg:min-h-[42rem] lg:grid-cols-[1fr_25rem] lg:items-end lg:pb-32 lg:pt-16">
        <div className="relative -mt-16 sm:-mt-24 lg:mt-0 lg:max-w-xl lg:pb-4">
          <h1 className="text-4xl font-extrabold leading-[1.1] tracking-tight text-white drop-shadow-[0_2px_12px_rgb(0_0_0/0.35)] sm:text-5xl lg:text-[3.4rem] [&:lang(ml)]:text-[1.95rem] [&:lang(ml)]:font-bold [&:lang(ml)]:leading-[1.35] sm:[&:lang(ml)]:text-[2.65rem] lg:[&:lang(ml)]:text-[3rem]">
            {t("public.heroTitleA")} <span className="text-gold-200">{t("public.heroTitleB")}</span>
          </h1>
          <p className="mt-5 max-w-lg text-lg text-blue-50/90 [&:lang(ml)]:mt-4 [&:lang(ml)]:leading-[1.65]">{t("public.heroBody2")}</p>
          <a href="#how" className="mt-6 inline-flex min-h-touch items-center gap-2 font-semibold text-gold-200 no-underline hover:underline">
            {t("public.nav_how")} <ArrowUpRight className="h-4 w-4" />
          </a>
        </div>
        <RegisterCard locale={locale} t={t} portal={portal} />
      </div>
    </section>
  );
}

/** The hero sign-up card. It cannot post the registration itself (the site only allows forms to
 * its own origin, and a name or mobile number must never travel in a link), so it opens the
 * portal's registration with the chosen account type. Nothing personal is collected here. */
function RegisterCard({ locale, t, portal }: { locale: Locale; t: T; portal: string }) {
  const option = (value: string, id: string, icon: ReactNode, title: string, hint: string, checked = false) => (
    <label htmlFor={id} className="relative block cursor-pointer">
      <input id={id} type="radio" name="for" value={value} defaultChecked={checked} className="peer sr-only" />
      <span className="flex h-full flex-col gap-2 rounded-2xl bg-bg p-4 ring-1 [&:lang(ml)]:flex-row [&:lang(ml)]:items-center [&:lang(ml)]:gap-3 [&:lang(ml)]:py-3 [&:lang(ml)]:pr-11 ring-line transition peer-checked:bg-blue-50 peer-checked:ring-2 peer-checked:ring-navy-900 peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-focus">
        <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-navy-900 text-gold-200">{icon}</span>
        {/* Malayalam labels are longer: there the two options stack and each reads as one row. */}
        <span className="flex flex-col gap-2 [&:lang(ml)]:gap-0.5">
          <span className="font-bold leading-snug text-navy-900 [&:lang(ml)]:leading-[1.45]">{title}</span>
          <span className="text-sm leading-snug text-muted [&:lang(ml)]:leading-normal">{hint}</span>
        </span>
      </span>
      <span aria-hidden className="absolute right-3 top-3 hidden h-6 w-6 items-center justify-center rounded-full bg-navy-900 text-gold-200 peer-checked:inline-flex [&:lang(ml)]:top-1/2 [&:lang(ml)]:-translate-y-1/2">
        <Check className="h-4 w-4" />
      </span>
    </label>
  );
  return (
    <div className="relative self-center overflow-hidden rounded-[2rem] bg-surface text-fg shadow-2xl shadow-navy-900/60 ring-1 ring-white/30 lg:mt-8">
      <div className="relative flex items-center gap-3 bg-gradient-to-r from-navy-900 to-blue-700 px-6 py-4">
        <Butterfly size={30} drift={false} rotate={-10} />
        <h2 id="th-register" className="text-lg font-bold text-gold-200 [&:lang(ml)]:text-[1.0625rem]">{t("public.regTitle")}</h2>
      </div>
      <QuickSearchForm action={`${portal}/${locale}/register`} labelledBy="th-register" className="group/reg space-y-5 p-6 [&:lang(ml)]:space-y-4">
        <p className="text-muted">{t("public.regSub")}</p>
        <fieldset>
          <legend className="mb-3 font-semibold text-fg">{t("public.regFor")}</legend>
          <div className="grid grid-cols-2 gap-3 [&:lang(ml)]:grid-cols-1 [&:lang(ml)]:gap-2.5">
            {option("", "reg-self", <UserPlus className="h-5 w-5" />, t("public.regSelf"), t("public.regSelfHint"), true)}
            {option("family", "reg-family", <Family className="h-5 w-5" />, t("public.regFamily"), t("public.regFamilyHint"))}
          </div>
        </fieldset>
        <p className="hidden rounded-2xl bg-gold-50 px-4 py-3 text-sm text-navy-900 ring-1 ring-gold-200 group-has-[#reg-family:checked]/reg:block">{t("public.regFamilyNote")}</p>
        <button type="submit" className="group inline-flex min-h-[3.25rem] w-full items-center justify-center gap-3 rounded-full bg-gold-200 font-bold text-navy-900 shadow-lg shadow-gold-400/30 transition-transform hover:-translate-y-0.5">
          {t("public.ctaRegisterShort")}
          <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-navy-900 text-gold-200 transition-transform group-hover:rotate-45">
            <ArrowUpRight className="h-4 w-4" />
          </span>
        </button>
        <ul className="space-y-2 text-sm text-fg [&:lang(ml)]:leading-normal">
          {[1, 2, 3].map((n) => (
            <li key={n} className="flex items-start gap-2.5">
              <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-gold-50 text-gold-600 ring-1 ring-gold-200">
                {n === 1 ? <Phone className="h-3.5 w-3.5" /> : <Check className="h-3.5 w-3.5" />}
              </span>
              {t(`public.regPoint${n}`)}
            </li>
          ))}
        </ul>
        <p className="border-t border-line pt-4 text-center text-sm text-muted">
          {t("auth.haveAccount")}{" "}
          <a href={`${portal}/${locale}/login`} className="font-bold text-navy-900">{t("public.ctaSignIn")}</a>
        </p>
      </QuickSearchForm>
    </div>
  );
}

/** Quick search bar overlapping the hero's lower edge. It opens the portal's Discover page. */
function SearchBar({ locale, t, portal, religions }: { locale: Locale; t: T; portal: string; religions: Ref[] }) {
  const field = "block w-full min-h-touch rounded-2xl border border-transparent bg-blue-50 px-4 text-base text-fg ring-1 ring-line/70 transition-shadow focus:bg-surface focus:ring-2 focus:ring-blue-500";
  return (
    <section className="relative z-10 -mt-14 px-4 sm:px-6">
      <QuickSearchForm
        action={`${portal}/${locale}/candidate/discover`}
        labelledBy="th-quick-search"
        className="relative mx-auto max-w-6xl rounded-[1.75rem] bg-surface p-5 text-fg shadow-[0_24px_60px_-20px_rgb(7_42_99/0.55)] ring-1 ring-line/60 sm:p-6"
      >
        <Butterfly className="absolute -right-3 -top-6 hidden sm:inline-block" size={40} drift={false} rotate={18} />
        <h2 id="th-quick-search" className="flex items-center gap-3 text-lg font-bold text-navy-900">
          <span className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-gold-50 text-gold-600 ring-1 ring-gold-200">
            <Search className="h-5 w-5" />
          </span>
          {t("public.quickTitle")}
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
          <button type="submit" className="inline-flex min-h-touch items-center justify-center gap-2 rounded-2xl bg-navy-900 px-7 font-bold text-gold-200 shadow-lg shadow-navy-900/30 transition-transform hover:-translate-y-0.5">
            <Search className="h-5 w-5" /> {t("public.quickSubmit")}
          </button>
        </div>
        <p className="mt-4 text-sm text-muted [&:lang(ml)]:leading-relaxed">{t("public.quickNote")}</p>
      </QuickSearchForm>
    </section>
  );
}

function QuickField({ label, id, children }: { label: string; id: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block pl-4 text-sm font-semibold text-fg [&:lang(ml)]:leading-normal">{label}</label>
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
    <section aria-label={t("public.trustLabel")} className="mt-10 px-4 sm:px-6">
      <ul className="mx-auto grid max-w-6xl gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {items.map((i) => (
          <li key={i.title} className="flex items-start gap-4 rounded-3xl bg-surface p-5 shadow-[0_12px_40px_-16px_rgb(7_42_99/0.35)] ring-1 ring-line/60">
            <span className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gold-50 text-gold-600 ring-1 ring-gold-200">{i.icon}</span>
            <span>
              <span className="block font-bold text-navy-900 dark:text-gold-200 [&:lang(ml)]:leading-snug">{i.title}</span>
              <span className="mt-0.5 block text-sm text-muted [&:lang(ml)]:mt-1.5 [&:lang(ml)]:text-[0.9375rem] [&:lang(ml)]:leading-normal">{i.body}</span>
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
      <h2 id={id} className="mt-4 text-3xl font-extrabold tracking-tight text-navy-900 dark:text-gold-200 sm:text-[2.6rem] sm:leading-tight [&:lang(ml)]:text-[1.7rem] [&:lang(ml)]:font-bold [&:lang(ml)]:leading-[1.4] sm:[&:lang(ml)]:text-[2.2rem]">{title}</h2>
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

/** Our promises: each line restates a rule the backend enforces (see the FAQ and safety copy). */
function Promises({ t }: { t: T }) {
  const never = [1, 2, 3, 4].map((n) => t(`public.never${n}`));
  const always = [1, 2, 3, 4].map((n) => t(`public.always${n}`));
  return (
    <section id="safety" aria-labelledby="th-safety" className="scroll-mt-20 py-20 sm:py-24">
      <div className="mx-auto max-w-6xl px-4 sm:px-6">
        <SectionHeading id="th-safety" eyebrow={t("public.promiseEyebrow")} title={t("public.promiseTitle")} intro={t("public.promiseIntro")} />
        <div className="mt-14 grid gap-6 md:grid-cols-2">
          <article className="relative overflow-hidden rounded-[2rem] bg-navy-900 p-7 text-white shadow-2xl shadow-navy-900/30 sm:p-9">
            <div aria-hidden className="absolute -right-16 -top-16 h-56 w-56 rounded-full bg-blue-500/30 blur-3xl" />
            <Butterfly className="absolute right-6 top-6" size={34} tone="light" duration={13} />
            <h3 className="relative flex items-center gap-3 text-xl font-bold text-gold-200">
              <ShieldCheck /> {t("public.neverTitle")}
            </h3>
            <ul className="relative mt-6 space-y-4">
              {never.map((n) => (
                <li key={n} className="flex items-start gap-3">
                  <span className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white/10 text-gold-200 ring-1 ring-white/20">
                    <XMark className="h-4 w-4" />
                  </span>
                  <span className="text-blue-50">{n}</span>
                </li>
              ))}
            </ul>
          </article>
          <article className="relative overflow-hidden rounded-[2rem] bg-surface p-7 shadow-[0_12px_40px_-16px_rgb(7_42_99/0.35)] ring-1 ring-gold-200/70 sm:p-9">
            <div aria-hidden className="absolute -bottom-16 -right-16 h-56 w-56 rounded-full bg-gold-200/30 blur-3xl" />
            <h3 className="relative flex items-center gap-3 text-xl font-bold text-navy-900">
              <span className="text-gold-600"><HandHeart /></span> {t("public.alwaysTitle")}
            </h3>
            <ul className="relative mt-6 space-y-4">
              {always.map((n) => (
                <li key={n} className="flex items-start gap-3">
                  <span className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-navy-900 text-gold-200">
                    <Check className="h-4 w-4" />
                  </span>
                  <span>{n}</span>
                </li>
              ))}
            </ul>
          </article>
        </div>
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
        <h2 className="relative text-3xl font-extrabold tracking-tight text-white sm:text-5xl [&:lang(ml)]:text-[1.75rem] [&:lang(ml)]:font-bold sm:[&:lang(ml)]:text-[2.6rem]">{t("public.closingTitle")}</h2>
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
