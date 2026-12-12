import { isLocale, type Locale, translate } from "@thudakkam/shared/i18n";
import { publicGet } from "@thudakkam/shared/server/session";
import { siteUrls } from "@thudakkam/shared/server/urls";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { CSSProperties, ReactNode } from "react";

import { Butterfly } from "@/components/butterfly";
import { FaqAccordion } from "@/components/faq-accordion";
import {
  ArrowRight,
  BadgeCheck,
  Briefcase,
  Chat,
  Check,
  EyeOff,
  Family,
  Flag,
  HandHeart,
  Language,
  Lock,
  Pause,
  Search,
  ShieldCheck,
  UserPlus,
  Users,
  XMark,
} from "@/components/icons";
import { QuickSearchForm } from "@/components/quick-search-form";
import { languageAlternates } from "@/components/seo";
import { SiteChrome } from "@/components/site-chrome";

// The sign-in and broker links come from runtime settings (PORTAL_URL, BROKER_URL). Rendering per
// request means a built image never carries the build machine's values, and a missing setting
// stops the page instead of linking to localhost.
export const dynamic = "force-dynamic";

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  if (!isLocale(locale)) return {};
  return { alternates: languageAlternates(locale, "") };
}

/* Public homepage. Every claim here describes a rule the backend enforces today. There are no
 * member profiles, counts or stories on this page: profiles are only ever shown to signed-in,
 * approved members who match each other's preferences (FRONTEND_AUDIT.md, refresh plan §5). */

interface Ref {
  id: string;
  name: string;
}

type T = (key: string, params?: Record<string, string | number>) => string;

const AGES = Array.from({ length: 53 }, (_, i) => 18 + i); // 18–70

/* Shared type scale. Malayalam headings are a step smaller and use more leading: the script is
 * taller and wider than Latin at the same size. */
const H2 =
  "th-display text-[2rem] font-bold leading-[1.12] text-navy-900 sm:text-[2.5rem] lg:text-[2.75rem] [&:lang(ml)]:text-[1.6rem] sm:[&:lang(ml)]:text-[2rem] lg:[&:lang(ml)]:text-[2.25rem]";
const LEAD = "text-pretty text-lg leading-relaxed text-fg/75 [&:lang(ml)]:text-[1.0625rem]";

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
      <GetStarted locale={locale} t={t} portal={portal} religions={religions} />
      <TrustStrip t={t} />
      <HowItWorks t={t} />
      <Safety t={t} />
      <WhyThudakkam t={t} />
      <Traditions t={t} />
      <Families t={t} locale={locale} portal={portal} broker={broker} />
      <Faq t={t} locale={locale} />
      <ClosingCta t={t} locale={locale} portal={portal} />
    </SiteChrome>
  );
}

/* ------------------------------------------------------------------ building blocks */

function Eyebrow({ children, tone = "gold" }: { children: ReactNode; tone?: "gold" | "light" }) {
  return (
    <p
      className={`text-[0.8125rem] font-bold uppercase tracking-[0.16em] [&:lang(ml)]:text-[0.9375rem] [&:lang(ml)]:normal-case [&:lang(ml)]:tracking-normal ${
        tone === "gold" ? "text-gold-ink" : "text-gold-200"
      }`}
    >
      {children}
    </p>
  );
}

function SectionHeading({ id, eyebrow, title, intro, align = "left", tone = "dark" }: { id: string; eyebrow: string; title: string; intro?: string; align?: "left" | "center"; tone?: "dark" | "light" }) {
  return (
    <header data-reveal className={align === "center" ? "mx-auto flex max-w-2xl flex-col items-center text-center" : "max-w-2xl"}>
      <Eyebrow tone={tone === "light" ? "light" : "gold"}>{eyebrow}</Eyebrow>
      <h2 id={id} className={`mt-4 ${H2} ${tone === "light" ? "!text-white" : ""}`}>{title}</h2>
      {intro && <p className={`mt-4 ${LEAD} ${tone === "light" ? "!text-blue-100/85" : ""}`}>{intro}</p>}
    </header>
  );
}

const delay = (i: number) => ({ "--th-reveal-delay": `${i * 70}ms` }) as CSSProperties;

/* ------------------------------------------------------------------ hero */

function Hero({ locale, t, portal }: { locale: Locale; t: T; portal: string }) {
  return (
    <section aria-labelledby="th-hero" className="relative overflow-hidden">
      <div aria-hidden className="pointer-events-none absolute inset-y-0 right-0 hidden w-[42%] bg-ivory-deep lg:block" />
      <div className="relative mx-auto grid max-w-site items-center gap-10 px-4 pb-16 pt-8 sm:px-6 sm:pt-12 lg:grid-cols-[1.08fr_0.92fr] lg:gap-14 lg:px-8 lg:pb-24 lg:pt-16">
        <div>
          <h1
            id="th-hero"
            className="th-display text-[2.5rem] font-extrabold leading-[1.05] text-navy-900 sm:text-[3.5rem] lg:text-[4rem] [&:lang(ml)]:text-[2.05rem] [&:lang(ml)]:font-bold sm:[&:lang(ml)]:text-[2.75rem] lg:[&:lang(ml)]:text-[3.1rem]"
          >
            {t("public.heroTitleA")} <span className="text-gold-ink">{t("public.heroTitleB")}</span>
          </h1>
          <p className={`mt-6 max-w-xl ${LEAD} sm:text-[1.1875rem] sm:[&:lang(ml)]:text-lg`}>{t("public.heroBody2")}</p>
          <div className="mt-8 flex flex-col gap-3 min-[420px]:flex-row min-[420px]:flex-wrap">
            <a
              href={`${portal}/${locale}/register`}
              className="group inline-flex min-h-[3.25rem] items-center justify-center gap-3 rounded-full bg-navy-900 pl-7 pr-2 font-bold text-white no-underline shadow-[0_10px_24px_-12px_rgb(7_42_99/0.7)] transition-[background-color,transform] duration-200 hover:-translate-y-px hover:bg-blue-700 hover:no-underline"
            >
              {/* The full label is long in Malayalam, so small phones get the short one. */}
              <span className="sm:hidden">{t("public.ctaRegisterShort")}</span>
              <span className="hidden sm:inline">{t("public.ctaRegister")}</span>
              <span className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-gold-200 text-navy-900 transition-transform duration-200 group-hover:translate-x-0.5">
                <ArrowRight className="h-4 w-4" />
              </span>
            </a>
            <a
              href="#how"
              className="inline-flex min-h-[3.25rem] items-center justify-center rounded-full border border-navy-900/20 px-7 font-semibold text-navy-900 no-underline transition-colors hover:border-navy-900/50 hover:bg-white hover:no-underline"
            >
              {t("public.heroSecondary")}
            </a>
          </div>
          <ul aria-label={t("public.heroTrustLabel")} className="mt-9 grid gap-3 border-t border-navy-900/10 pt-6 sm:grid-cols-3 sm:gap-4">
            {[1, 2, 3].map((n) => (
              <li key={n} className="flex items-start gap-2.5 text-[0.9375rem] font-semibold leading-snug text-navy-900 [&:lang(ml)]:text-[0.9375rem] [&:lang(ml)]:leading-normal">
                <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-navy-900 text-gold-200">
                  <Check className="h-3 w-3" />
                </span>
                {t(`public.heroTrust${n}`)}
              </li>
            ))}
          </ul>
        </div>

        <figure className="relative mx-auto w-full max-w-[26rem] lg:max-w-none">
          <div aria-hidden className="th-arch absolute -inset-3 border border-gold-400/60 sm:-inset-4" />
          <div className="th-arch relative aspect-[4/5] overflow-hidden bg-navy-900 shadow-[0_30px_60px_-30px_rgb(7_42_99/0.6)] max-lg:aspect-[5/5.4]">
            {/* The owner's couple portrait. Decorative: it is not a member profile. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/images/kerala-couple-1000.webp"
              srcSet="/images/kerala-couple-640.webp 640w, /images/kerala-couple-1000.webp 1000w, /images/kerala-couple-1400.webp 1400w"
              sizes="(min-width: 1024px) 34rem, (min-width: 480px) 26rem, 92vw"
              alt=""
              width={1000}
              height={1273}
              fetchPriority="high"
              className="absolute inset-0 h-full w-full object-cover object-[50%_60%]"
            />
          </div>
          <Butterfly className="absolute -right-2 top-10 hidden sm:inline-block" size={38} drift={false} rotate={14} />
          <figcaption className="absolute -bottom-6 left-1/2 flex w-[88%] max-w-[22rem] -translate-x-1/2 items-start gap-3 rounded-2xl border border-navy-900/10 bg-white/95 p-4 text-sm font-semibold leading-snug text-navy-900 shadow-[0_16px_40px_-20px_rgb(7_42_99/0.55)] backdrop-blur lg:left-[-1.5rem] lg:translate-x-0 [&:lang(ml)]:leading-normal">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gold-50 text-gold-ink ring-1 ring-gold-200">
              <Lock className="h-[1.125rem] w-[1.125rem]" />
            </span>
            {t("public.heroBadge")}
          </figcaption>
        </figure>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ register + search */

function GetStarted({ locale, t, portal, religions }: { locale: Locale; t: T; portal: string; religions: Ref[] }) {
  return (
    <section id="start" aria-labelledby="th-start" className="scroll-mt-24 border-t border-navy-900/10 bg-white py-16 sm:py-20">
      <div className="mx-auto max-w-site px-4 sm:px-6 lg:px-8">
        <SectionHeading id="th-start" eyebrow={t("public.startEyebrow")} title={t("public.startTitle")} />
        <div className="mt-10 grid gap-6 lg:grid-cols-[0.95fr_1.05fr]">
          <RegisterCard locale={locale} t={t} portal={portal} />
          <SearchCard locale={locale} t={t} portal={portal} religions={religions} />
        </div>
      </div>
    </section>
  );
}

const card = "rounded-[1.5rem] border border-navy-900/10 bg-white p-6 shadow-[0_18px_44px_-30px_rgb(7_42_99/0.45)] sm:p-8";

/** Sign-up card. It cannot post the registration itself (the site only allows forms to its own
 * origin, and a name or mobile number must never travel in a link), so it opens the portal's
 * registration with the chosen account type. Nothing personal is collected here. */
function RegisterCard({ locale, t, portal }: { locale: Locale; t: T; portal: string }) {
  const option = (value: string, id: string, icon: ReactNode, title: string, hint: string, checked = false) => (
    <label htmlFor={id} className="relative block cursor-pointer">
      <input id={id} type="radio" name="for" value={value} defaultChecked={checked} className="peer sr-only" />
      <span className="flex h-full items-center gap-4 rounded-2xl border border-navy-900/15 bg-ivory p-4 pr-12 transition-[border-color,background-color,box-shadow] duration-200 hover:border-navy-900/35 peer-checked:border-navy-900 peer-checked:bg-blue-50/70 peer-checked:shadow-[inset_0_0_0_1px_rgb(7_42_99)] peer-focus-visible:outline peer-focus-visible:outline-[3px] peer-focus-visible:outline-offset-2 peer-focus-visible:outline-focus">
        <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-navy-900 text-gold-200">{icon}</span>
        <span className="flex flex-col gap-0.5">
          <span className="font-bold leading-snug text-navy-900 [&:lang(ml)]:leading-normal">{title}</span>
          <span className="text-sm leading-snug text-muted [&:lang(ml)]:leading-normal">{hint}</span>
        </span>
      </span>
      <span aria-hidden className="absolute right-4 top-1/2 inline-flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-full border-2 border-navy-900/25 bg-white text-white transition-colors peer-checked:border-navy-900 peer-checked:bg-navy-900">
        <Check className="h-3.5 w-3.5" />
      </span>
    </label>
  );
  return (
    <div data-reveal className={`${card} flex flex-col bg-gradient-to-b from-white to-ivory/60`}>
      <h3 id="th-register" className="text-xl font-bold text-navy-900 sm:text-2xl [&:lang(ml)]:text-xl">{t("public.regTitle")}</h3>
      <p className="mt-1.5 text-muted">{t("public.regSub")}</p>
      <QuickSearchForm action={`${portal}/${locale}/register`} labelledBy="th-register" className="group/reg mt-6 flex flex-1 flex-col gap-5">
        <fieldset>
          <legend className="mb-3 text-sm font-bold text-navy-900 [&:lang(ml)]:text-[0.9375rem]">{t("public.regFor")}</legend>
          <div className="grid gap-3">
            {option("", "reg-self", <UserPlus className="h-5 w-5" />, t("public.regSelf"), t("public.regSelfHint"), true)}
            {option("family", "reg-family", <Family className="h-5 w-5" />, t("public.regFamily"), t("public.regFamilyHint"))}
          </div>
        </fieldset>
        <p aria-live="polite" className="hidden rounded-2xl border border-gold-200 bg-gold-50 px-4 py-3 text-sm leading-relaxed text-navy-900 group-has-[#reg-family:checked]/reg:block">
          {t("public.regFamilyNote")}
        </p>
        <div className="mt-auto space-y-4">
          <button
            type="submit"
            className="inline-flex min-h-[3.25rem] w-full items-center justify-center gap-2 rounded-full bg-navy-900 px-6 font-bold text-white shadow-[0_10px_24px_-12px_rgb(7_42_99/0.7)] transition-colors duration-200 hover:bg-blue-700"
          >
            {t("public.ctaRegisterShort")}
            <ArrowRight className="h-4 w-4" />
          </button>
          <p className="text-center text-sm text-muted">
            {t("auth.haveAccount")}{" "}
            <a href={`${portal}/${locale}/login`} className="inline-flex min-h-touch items-center font-bold text-navy-900">
              {t("public.ctaSignIn")}
            </a>
          </p>
        </div>
      </QuickSearchForm>
    </div>
  );
}

/** Quick search. It opens the portal's Discover page (after sign-in) with the chosen filters. */
function SearchCard({ locale, t, portal, religions }: { locale: Locale; t: T; portal: string; religions: Ref[] }) {
  const field =
    "block w-full min-h-[3rem] appearance-none rounded-xl border border-navy-900/15 bg-ivory bg-[length:1rem] bg-[right_0.9rem_center] bg-no-repeat px-4 text-base text-fg transition-[border-color,box-shadow] duration-200 hover:border-navy-900/35 focus:border-navy-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500/40";
  const chevron = "bg-[url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23072A63' stroke-width='2' stroke-linecap='round'%3E%3Cpath d='M6 9l6 6 6-6'/%3E%3C/svg%3E\")] pr-10";
  return (
    <div data-reveal style={delay(1)} className={`${card} flex flex-col`}>
      <div className="flex items-start gap-4">
        <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gold-50 text-gold-ink ring-1 ring-gold-200">
          <Search className="h-5 w-5" />
        </span>
        <div>
          <h3 id="th-quick-search" className="text-xl font-bold text-navy-900 sm:text-2xl [&:lang(ml)]:text-xl">{t("public.quickTitle")}</h3>
          <p className="mt-1.5 text-muted">{t("public.quickSub")}</p>
        </div>
      </div>
      <QuickSearchForm
        action={`${portal}/${locale}/candidate/discover`}
        labelledBy="th-quick-search"
        ageError={t("public.quickAgeError")}
        className="mt-6 flex flex-1 flex-col gap-5"
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <QuickField label={t("public.quickAgeFrom")} id="qs-age-min">
            <select id="qs-age-min" name="age_min" defaultValue="" className={`${field} ${chevron}`}>
              <option value="">{t("public.quickAny")}</option>
              {AGES.map((a) => (
                <option key={a} value={a}>{a}</option>
              ))}
            </select>
          </QuickField>
          <QuickField label={t("public.quickAgeTo")} id="qs-age-max">
            <select id="qs-age-max" name="age_max" defaultValue="" className={`${field} ${chevron}`}>
              <option value="">{t("public.quickAny")}</option>
              {AGES.map((a) => (
                <option key={a} value={a}>{a}</option>
              ))}
            </select>
          </QuickField>
          {religions.length > 0 && (
            <QuickField label={t("profile.field.religion")} id="qs-religion">
              <select id="qs-religion" name="religion" defaultValue="" className={`${field} ${chevron}`}>
                <option value="">{t("public.quickAny")}</option>
                {religions.map((r) => (
                  <option key={r.id} value={r.id}>{r.name}</option>
                ))}
              </select>
            </QuickField>
          )}
          <QuickField label={t("profile.field.city")} id="qs-city" wide={religions.length === 0}>
            <input id="qs-city" name="city" maxLength={100} autoComplete="address-level2" placeholder={t("public.quickCityPlaceholder")} className={`${field} placeholder:text-muted/80`} />
          </QuickField>
        </div>
        <div className="mt-auto space-y-4">
          <button
            type="submit"
            className="inline-flex min-h-[3.25rem] w-full items-center justify-center gap-2 rounded-full py-2 text-center leading-snug border border-navy-900 bg-white px-5 font-bold text-navy-900 [&:lang(ml)]:text-[0.9375rem] transition-colors duration-200 hover:bg-navy-900 hover:text-white"
          >
            <Search className="h-5 w-5" /> {t("public.quickSubmit")}
          </button>
          <p className="text-sm leading-relaxed text-muted">{t("public.quickNote")}</p>
        </div>
      </QuickSearchForm>
    </div>
  );
}

function QuickField({ label, id, wide = false, children }: { label: string; id: string; wide?: boolean; children: ReactNode }) {
  return (
    <div className={`space-y-1.5 ${wide ? "sm:col-span-2" : ""}`}>
      <label htmlFor={id} className="block text-sm font-bold text-navy-900 [&:lang(ml)]:text-[0.9375rem]">{label}</label>
      {children}
    </div>
  );
}

/* ------------------------------------------------------------------ trust */

function TrustStrip({ t }: { t: T }) {
  const items = [
    { icon: <BadgeCheck />, title: t("public.trust1Title"), body: t("public.trust1Body") },
    { icon: <HandHeart />, title: t("public.trust2Title"), body: t("public.trust2Body") },
    { icon: <Family />, title: t("public.trust3Title"), body: t("public.trust3Body") },
    { icon: <Language />, title: t("public.trust4Title"), body: t("public.trust4Body") },
  ];
  return (
    <section aria-label={t("public.trustLabel")} className="border-y border-navy-900/10 bg-ivory">
      <ul className="mx-auto grid max-w-site sm:grid-cols-2 lg:grid-cols-4">
        {items.map((i, n) => (
          <li
            key={i.title}
            data-reveal
            style={delay(n)}
            className="flex items-start gap-4 border-navy-900/10 px-4 py-7 max-sm:[&:not(:last-child)]:border-b sm:px-6 sm:odd:border-r sm:[&:nth-child(-n+2)]:border-b lg:px-8 lg:[&:not(:last-child)]:border-r lg:[&:nth-child(-n+2)]:border-b-0"
          >
            <span className="mt-0.5 text-gold-ink">{i.icon}</span>
            <span>
              <span className="block font-bold text-navy-900">{i.title}</span>
              <span className="mt-1 block text-[0.9375rem] leading-relaxed text-fg/70">{i.body}</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ------------------------------------------------------------------ how it works */

function HowItWorks({ t }: { t: T }) {
  const steps = [
    { icon: <UserPlus />, title: t("public.step1Title"), body: t("public.step1Body") },
    { icon: <ShieldCheck />, title: t("public.step2Title"), body: t("public.step2Body") },
    { icon: <Search />, title: t("public.step3Title"), body: t("public.step3Body") },
    { icon: <Chat />, title: t("public.step4Title"), body: t("public.step4Body") },
  ];
  return (
    <section id="how" aria-labelledby="th-how" className="scroll-mt-24 bg-white py-20 sm:py-28">
      <div className="mx-auto max-w-site px-4 sm:px-6 lg:px-8">
        <SectionHeading id="th-how" eyebrow={t("public.howEyebrow")} title={t("public.howTitle")} intro={t("public.howIntro")} />
        <ol className="relative mt-14 grid gap-5 sm:grid-cols-2 lg:grid-cols-4 lg:gap-6">
          <span aria-hidden className="absolute left-0 right-0 top-[1.75rem] hidden h-px bg-gradient-to-r from-gold-400/0 via-gold-400/70 to-gold-400/0 lg:block" />
          {steps.map((s, i) => (
            <li key={s.title} data-reveal style={delay(i)} className="relative flex flex-col rounded-[1.25rem] border border-navy-900/10 bg-ivory/60 p-6 transition-[border-color,transform] duration-300 hover:-translate-y-0.5 hover:border-navy-900/25 lg:bg-transparent lg:border-0 lg:p-0 lg:hover:translate-y-0">
              <div className="flex items-center gap-4">
                <span className="relative inline-flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-navy-900 text-gold-200 ring-8 ring-white">
                  {s.icon}
                </span>
                <span className="text-sm font-bold text-gold-ink" aria-hidden>
                  {String(i + 1).padStart(2, "0")}
                </span>
              </div>
              <h3 className="mt-5 text-lg font-bold text-navy-900">
                <span className="sr-only">{t("public.stepLabel", { n: i + 1 })}: </span>
                {s.title}
              </h3>
              <p className="mt-2 leading-relaxed text-fg/75">{s.body}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ safety and privacy */

/** Each line restates a rule the backend enforces (see the FAQ). */
function Safety({ t }: { t: T }) {
  const never = [1, 2, 3, 4].map((n) => t(`public.never${n}`));
  const always = [1, 2, 3, 4].map((n) => t(`public.always${n}`));
  return (
    <section id="safety" aria-labelledby="th-safety" className="relative scroll-mt-24 overflow-hidden bg-navy-950 py-20 text-white sm:py-28">
      <div aria-hidden className="absolute inset-0 bg-[radial-gradient(60rem_30rem_at_85%_0%,rgb(18_78_139/0.45),transparent_70%)]" />
      <div className="relative mx-auto grid max-w-site gap-12 px-4 sm:px-6 lg:grid-cols-[0.85fr_1.15fr] lg:gap-16 lg:px-8">
        <div>
          <SectionHeading id="th-safety" eyebrow={t("public.promiseEyebrow")} title={t("public.promiseTitle")} intro={t("public.promiseIntro")} tone="light" />
          <p data-reveal className="mt-8 flex items-start gap-3 rounded-2xl border border-white/10 bg-white/[0.04] p-5 text-[0.9375rem] leading-relaxed text-blue-100">
            <ShieldCheck className="mt-0.5 h-6 w-6 shrink-0 text-gold-200" />
            {t("public.safetyAdults")}
          </p>
        </div>
        <div className="grid gap-5 md:grid-cols-2">
          <article data-reveal className="rounded-[1.25rem] border border-white/10 bg-white/[0.04] p-6 sm:p-7">
            <h3 className="flex items-center gap-3 text-lg font-bold text-gold-200">
              <EyeOff className="h-6 w-6" /> {t("public.neverTitle")}
            </h3>
            <ul className="mt-6 space-y-4">
              {never.map((n) => (
                <li key={n} className="flex items-start gap-3 leading-relaxed text-blue-50">
                  <span className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-white/20 text-gold-200">
                    <XMark className="h-3.5 w-3.5" />
                  </span>
                  {n}
                </li>
              ))}
            </ul>
          </article>
          <article data-reveal style={delay(1)} className="rounded-[1.25rem] bg-white p-6 text-fg sm:p-7">
            <h3 className="flex items-center gap-3 text-lg font-bold text-navy-900">
              <span className="text-gold-ink"><HandHeart /></span> {t("public.alwaysTitle")}
            </h3>
            <ul className="mt-6 space-y-4">
              {always.map((n) => (
                <li key={n} className="flex items-start gap-3 leading-relaxed">
                  <span className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-navy-900 text-gold-200">
                    <Check className="h-3.5 w-3.5" />
                  </span>
                  {n}
                </li>
              ))}
            </ul>
          </article>
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ why */

function WhyThudakkam({ t }: { t: T }) {
  const icons = [<Users key="1" />, <EyeOff key="2" />, <HandHeart key="3" />, <BadgeCheck key="4" />, <Pause key="5" />, <Flag key="6" />];
  const points = [1, 2, 3, 4, 5, 6].map((n) => t(`public.why${n}`));
  return (
    <section id="why" aria-labelledby="th-why" className="scroll-mt-24 py-20 sm:py-28">
      <div className="mx-auto grid max-w-site gap-12 px-4 sm:px-6 lg:grid-cols-[0.8fr_1.2fr] lg:gap-16 lg:px-8">
        <div>
          <SectionHeading id="th-why" eyebrow={t("public.whyEyebrow")} title={t("public.whyTitle")} intro={t("public.whyIntro")} />
          <blockquote data-reveal className="mt-10 border-l-2 border-gold-400 pl-5 font-display text-xl italic leading-snug text-navy-900 [&:lang(ml)]:font-sans [&:lang(ml)]:not-italic [&:lang(ml)]:font-semibold [&:lang(ml)]:leading-normal">
            {t("public.whyQuote")}
          </blockquote>
        </div>
        <ul className="grid gap-px self-start overflow-hidden rounded-[1.25rem] border border-navy-900/10 bg-navy-900/10 sm:grid-cols-2">
          {points.map((p, i) => (
            <li key={p} data-reveal style={delay(i % 2)} className="flex items-start gap-4 bg-white p-6">
              <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gold-50 text-gold-ink ring-1 ring-gold-200">{icons[i]}</span>
              <span className="pt-1.5 font-semibold leading-relaxed text-navy-900 [&:lang(ml)]:font-medium">{p}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ traditions (owner-supplied photos, decorative) */

const TRADITION_PHOTOS = [
  { name: "nikah-couple", pos: "50% 35%" },
  { name: "church-couple", pos: "50% 40%" },
  { name: "pheras-couple", pos: "50% 45%" },
  { name: "varmala-couple", pos: "50% 30%" },
];

function Traditions({ t }: { t: T }) {
  return (
    <section id="traditions" aria-labelledby="th-traditions" className="scroll-mt-24 border-t border-navy-900/10 bg-ivory-deep py-20 sm:py-28">
      <div className="mx-auto max-w-site px-4 sm:px-6 lg:px-8">
        <SectionHeading id="th-traditions" eyebrow={t("public.galleryEyebrow")} title={t("public.galleryTitle")} intro={t("public.galleryIntro")} />
        <ul className="mt-12 grid grid-cols-2 gap-3 sm:gap-5 lg:grid-cols-4">
          {TRADITION_PHOTOS.map((p, i) => (
            <li key={p.name} data-reveal style={delay(i)} className="relative aspect-[4/5] overflow-hidden rounded-[1.25rem] bg-navy-900 shadow-[0_20px_40px_-24px_rgb(7_42_99/0.55)]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={`/images/${p.name}-640.webp`}
                srcSet={`/images/${p.name}-640.webp 640w, /images/${p.name}-1000.webp 1000w`}
                sizes="(min-width: 1024px) 18rem, 46vw"
                alt=""
                width={640}
                height={800}
                loading="lazy"
                decoding="async"
                style={{ objectPosition: p.pos }}
                className="absolute inset-0 h-full w-full object-cover"
              />
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ family and brokers */

function Families({ t, locale, portal, broker }: { t: T; locale: Locale; portal: string; broker: string }) {
  const points = (prefix: string) => [1, 2, 3].map((n) => t(`public.${prefix}Point${n}`));
  return (
    <section id="family" aria-labelledby="th-families" className="scroll-mt-24 border-t border-navy-900/10 bg-white py-20 sm:py-28">
      <div className="mx-auto max-w-site px-4 sm:px-6 lg:px-8">
        <SectionHeading id="th-families" eyebrow={t("public.familiesEyebrow")} title={t("public.familiesTitle")} intro={t("public.familiesIntro")} />
        <div className="mt-12 grid gap-6 md:grid-cols-[1.15fr_0.85fr]">
          <article data-reveal className="flex flex-col rounded-[1.5rem] bg-ivory-deep p-7 sm:p-9">
            <span className="inline-flex h-12 w-12 items-center justify-center rounded-xl bg-navy-900 text-gold-200"><Family /></span>
            <h3 className="mt-5 text-xl font-bold text-navy-900 sm:text-2xl [&:lang(ml)]:text-xl">{t("public.parentsTitle")}</h3>
            <p className="mt-3 leading-relaxed text-fg/75">{t("public.parentsBody")}</p>
            <ul className="mt-6 grid gap-3 sm:grid-cols-3">
              {points("parents").map((p) => (
                <li key={p} className="flex items-start gap-2.5 rounded-xl bg-white/70 p-3 text-sm font-semibold leading-snug text-navy-900 [&:lang(ml)]:leading-normal">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-gold-ink" />
                  {p}
                </li>
              ))}
            </ul>
            <a
              href={`${portal}/${locale}/register?for=family`}
              className="mt-8 inline-flex min-h-[3rem] items-center justify-center gap-2 self-stretch rounded-full bg-navy-900 px-6 text-center sm:self-start font-bold text-white no-underline transition-colors hover:bg-blue-700 hover:no-underline"
            >
              {t("public.parentsCta")} <ArrowRight className="h-4 w-4" />
            </a>
          </article>
          <article data-reveal style={delay(1)} className="flex flex-col rounded-[1.5rem] border border-navy-900/10 p-7 sm:p-9">
            <span className="inline-flex h-12 w-12 items-center justify-center rounded-xl bg-gold-50 text-gold-ink ring-1 ring-gold-200"><Briefcase /></span>
            <h3 className="mt-5 text-xl font-bold text-navy-900 sm:text-2xl [&:lang(ml)]:text-xl">{t("public.brokersTitle")}</h3>
            <p className="mt-3 leading-relaxed text-fg/75">{t("public.brokersBody")}</p>
            <ul className="mt-6 space-y-3">
              {points("brokers").map((p) => (
                <li key={p} className="flex items-start gap-2.5 text-[0.9375rem] font-semibold leading-snug text-navy-900 [&:lang(ml)]:leading-normal">
                  <Check className="mt-0.5 h-4 w-4 shrink-0 text-gold-ink" />
                  {p}
                </li>
              ))}
            </ul>
            <div className="flex-1" />
            <a
              href={`${broker}/${locale}/register`}
              className="mt-8 inline-flex min-h-[3rem] items-center justify-center gap-2 self-stretch rounded-full border border-navy-900/25 px-6 text-center sm:self-start font-bold text-navy-900 no-underline transition-colors hover:border-navy-900 hover:no-underline"
            >
              {t("public.brokersCta")} <ArrowRight className="h-4 w-4" />
            </a>
          </article>
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ FAQ */

function Faq({ t, locale }: { t: T; locale: Locale }) {
  const items = [1, 2, 3, 4, 5, 6, 7].map((n) => ({ q: t(`public.faq${n}Q`), a: t(`public.faq${n}A`) }));
  return (
    <section id="faq" aria-labelledby="th-faq" className="scroll-mt-24 py-20 sm:py-28">
      <div className="mx-auto grid max-w-site gap-10 px-4 sm:px-6 lg:grid-cols-[0.7fr_1.3fr] lg:gap-16 lg:px-8">
        <div>
          <SectionHeading id="th-faq" eyebrow={t("public.faqEyebrow")} title={t("public.faqTitle")} />
          <p data-reveal className="mt-6 text-fg/75">
            {t("public.faqMore")}{" "}
            <a href={`/${locale}/legal/help`} className="font-bold text-navy-900 underline decoration-gold-400 decoration-2 underline-offset-4">
              {t("public.faqMoreLink")}
            </a>
          </p>
        </div>
        <div data-reveal>
          <FaqAccordion items={items} />
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ closing */

function ClosingCta({ t, locale, portal }: { t: T; locale: Locale; portal: string }) {
  return (
    <section aria-labelledby="th-closing" className="mx-auto max-w-site px-4 pb-20 sm:px-6 sm:pb-28 lg:px-8">
      <div data-reveal className="relative overflow-hidden rounded-[1.75rem] bg-navy-900 px-6 py-14 text-center text-white sm:px-12 sm:py-20">
        <div aria-hidden className="absolute inset-0 bg-[radial-gradient(40rem_20rem_at_50%_120%,rgb(238_215_144/0.22),transparent_70%)]" />
        <Butterfly className="relative mx-auto mb-5 block" size={40} drift={false} />
        <h2 id="th-closing" className={`relative mx-auto max-w-2xl ${H2} !text-white`}>{t("public.closingTitle")}</h2>
        <p className="relative mx-auto mt-5 max-w-xl text-lg leading-relaxed text-blue-100/85 [&:lang(ml)]:text-[1.0625rem]">{t("public.closingBody")}</p>
        <div className="relative mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
          <a
            href={`${portal}/${locale}/register`}
            className="group inline-flex min-h-[3.25rem] items-center gap-3 rounded-full bg-gold-200 pl-7 pr-2 font-bold text-navy-900 no-underline transition-[background-color,transform] duration-200 hover:-translate-y-px hover:bg-[rgb(245_228_176)] hover:no-underline"
          >
            <span className="sm:hidden">{t("public.ctaRegisterShort")}</span>
            <span className="hidden sm:inline">{t("public.ctaRegister")}</span>
            <span className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-navy-900 text-gold-200 transition-transform group-hover:translate-x-0.5">
              <ArrowRight className="h-4 w-4" />
            </span>
          </a>
          <a href={`${portal}/${locale}/login`} className="inline-flex min-h-[3.25rem] items-center px-5 font-semibold text-white no-underline hover:underline">
            {t("public.ctaSignIn")}
          </a>
        </div>
      </div>
    </section>
  );
}
