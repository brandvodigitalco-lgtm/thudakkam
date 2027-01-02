import { isLocale, type Locale, localePath, translate } from "@thudakkam/shared/i18n";
import { publicGet } from "@thudakkam/shared/server/session";
import { siteUrls } from "@thudakkam/shared/server/urls";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { CSSProperties, ReactNode } from "react";

import { Butterflies, Butterfly } from "@/components/butterfly";
import { FaqAccordion } from "@/components/faq-accordion";
import {
  ArrowRight,
  BadgeCheck,
  Chat,
  Check,
  Family,
  HandHeart,
  Pause,
  Search,
  ShieldCheck,
  UserPlus,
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
 * approved members who match each other's preferences (FRONTEND_AUDIT.md, refresh plan §5).
 * The couples in the photos are decoration, never members or success stories, so they carry no
 * names or captions. Sources: documentation/PHOTO_CREDITS.md. */

interface Ref {
  id: string;
  name: string;
}

type T = (key: string, params?: Record<string, string | number>) => string;

const AGES = Array.from({ length: 53 }, (_, i) => 18 + i); // 18–70

/* Shared type scale. Malayalam headings are a step smaller and use more leading: the script is
 * taller and wider than Latin at the same size. */
const H2 =
  "th-display text-balance text-[1.875rem] font-bold leading-[1.15] text-navy-900 sm:text-[2.25rem] lg:text-[2.5rem] [&:lang(ml)]:text-[1.6rem] sm:[&:lang(ml)]:text-[2rem] lg:[&:lang(ml)]:text-[2.25rem]";
const LEAD = "text-pretty text-lg leading-relaxed text-fg/80 [&:lang(ml)]:text-[1.0625rem]";
const SITE = "mx-auto max-w-site px-4 sm:px-6 lg:px-8";
/** Solid navy button; the main action of a section. */
const CTA =
  "inline-flex min-h-[3.25rem] items-center justify-center gap-2 rounded-full bg-navy-900 px-7 text-center font-bold text-white no-underline shadow-[0_12px_26px_-14px_rgb(7_42_99/0.8)] transition-colors duration-200 hover:bg-blue-700 hover:no-underline";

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
      <QuickSearch locale={locale} t={t} portal={portal} religions={religions} />
      <TrustTiles t={t} />
      <WhyThudakkam t={t} />
      <Safety t={t} />
      <Parents t={t} locale={locale} portal={portal} />
      <GetStarted locale={locale} t={t} portal={portal} />
      <HowItWorks t={t} />
      <Traditions t={t} />
      <ClosingCta t={t} locale={locale} portal={portal} />
      <Faq t={t} locale={locale} />
      <Brokers t={t} locale={locale} broker={broker} />
    </SiteChrome>
  );
}

/* ------------------------------------------------------------------ building blocks */

const delay = (i: number) => ({ "--th-reveal-delay": `${i * 70}ms` }) as CSSProperties;

/** A decorative photo from public/images, in the widths that exist for it. */
function Photo({ name, widths, sizes, pos = "50% 50%", className = "" }: { name: string; widths: number[]; sizes: string; pos?: string; className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={`/images/${name}-${widths[0]}.webp`}
      srcSet={widths.map((w) => `/images/${name}-${w}.webp ${w}w`).join(", ")}
      sizes={sizes}
      alt=""
      loading="lazy"
      decoding="async"
      style={{ objectPosition: pos }}
      className={`absolute inset-0 h-full w-full object-cover ${className}`}
    />
  );
}

/** A large photo in a diamond with a small one tucked into its lower corner. */
function Diamonds({ photo, pos, small, smallPos, flip = false }: { photo: string; pos?: string; small: string; smallPos?: string; flip?: boolean }) {
  return (
    <div aria-hidden data-reveal className="relative mx-auto aspect-square w-full max-w-[21rem] sm:max-w-[26rem]">
      <div className="th-diamond absolute inset-[14.5%] rounded-[2rem] shadow-[0_0_50px_-12px_rgb(7_42_99/0.55)]">
        <Photo name={photo} widths={[480, 900]} sizes="(min-width: 640px) 26rem, 21rem" pos={pos} />
      </div>
      <div className={`th-diamond absolute bottom-[9%] h-[27%] w-[27%] rounded-[1.25rem] ring-[6px] ring-bg ${flip ? "left-[10%]" : "right-[10%]"}`}>
        <Photo name={small} widths={[320]} sizes="8rem" pos={smallPos} />
      </div>
      <Butterfly drift={false} size={38} rotate={flip ? -18 : 18} className={`absolute top-[14%] ${flip ? "left-[14%]" : "right-[14%]"}`} />
    </div>
  );
}

/** Photo diamonds on one side, words on the other; `flip` puts the photos on the right. */
function Story({ id, titleId, title, intro, flip = false, diamonds, children }: { id: string; titleId: string; title: string; intro: string; flip?: boolean; diamonds: ReactNode; children: ReactNode }) {
  return (
    <section id={id} aria-labelledby={titleId} className="scroll-mt-20 py-8 sm:py-10">
      <div className={`${SITE} grid items-center gap-8 md:gap-12 lg:gap-20 ${flip ? "md:grid-cols-[1.15fr_1fr]" : "md:grid-cols-[1fr_1.15fr]"}`}>
        <div className={flip ? "md:order-2" : ""}>{diamonds}</div>
        <div data-reveal>
          <h2 id={titleId} className={H2}>{title}</h2>
          <p className={`mt-4 max-w-prose ${LEAD}`}>{intro}</p>
          {children}
        </div>
      </div>
    </section>
  );
}

function Point({ children, no = false }: { children: ReactNode; no?: boolean }) {
  return (
    <li className="flex items-start gap-3 leading-snug text-fg [&:lang(ml)]:leading-normal">
      <span aria-hidden className={`mt-px inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${no ? "bg-blue-100 text-blue-700" : "bg-blue-700 text-white"}`}>
        {no ? <XMark className="h-3 w-3" /> : <Check className="h-3 w-3" />}
      </span>
      {children}
    </li>
  );
}

/* ------------------------------------------------------------------ hero */

function Hero({ locale, t, portal }: { locale: Locale; t: T; portal: string }) {
  return (
    <section aria-labelledby="th-hero" className="relative isolate overflow-hidden bg-ivory lg:flex lg:items-end lg:min-h-[max(38rem,calc(100svh-11rem))]">
      {/* Decorative photo: nobody in it is a member. On wide screens it fills the right side and
          fades into the page on the left, where the card sits, so the couple stay clear of it. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/images/beach-walk-couple-1400.webp"
        srcSet="/images/beach-walk-couple-800.webp 800w, /images/beach-walk-couple-1400.webp 1400w, /images/beach-walk-couple-2000.webp 2000w"
        sizes="(min-width: 1024px) 66vw, 100vw"
        alt=""
        width={1400}
        height={1273}
        fetchPriority="high"
        className="h-[21rem] w-full object-cover object-[50%_22%] sm:h-[26rem] md:h-[32rem] lg:absolute lg:inset-y-0 lg:right-0 lg:-z-10 lg:h-full lg:w-[66%] lg:[mask-image:linear-gradient(to_right,transparent,black_38%)]"
      />
      <Butterflies set="hero" />
      <div className="relative mx-auto -mt-20 w-full max-w-site px-4 pb-10 sm:px-6 lg:mt-0 lg:px-8 lg:pb-28">
        <div className="max-w-[31rem] max-lg:mx-auto rounded-[1.75rem] bg-white/[0.88] p-6 shadow-[0_24px_60px_-28px_rgb(4_24_58/0.6)] backdrop-blur-md sm:p-8">
          <h1 id="th-hero" className="th-display text-balance text-[1.875rem] font-extrabold leading-[1.12] text-navy-900 sm:text-[2.25rem] [&:lang(ml)]:text-[1.9rem] [&:lang(ml)]:font-bold sm:[&:lang(ml)]:text-[2.4rem]">
            {t("public.heroTitleA")} {t("public.heroTitleB")}
          </h1>
          <p className="mt-3 text-pretty leading-relaxed text-fg sm:text-lg">{t("public.heroBody2")}</p>
          <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2">
            <a href={`${portal}${localePath(locale, `/register`)}`} className={`${CTA} max-sm:w-full`}>
              {t("public.ctaRegister")}
            </a>
            <a href="#how" className="inline-flex min-h-touch items-center font-bold text-navy-900 underline decoration-gold-400 decoration-2 underline-offset-4 max-sm:mx-auto">
              {t("public.heroSecondary")}
            </a>
          </div>
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ quick search */

/** Quick search, on a navy bar over the foot of the hero. It opens the portal's Discover page
 * (after sign-in) with the chosen filters. */
function QuickSearch({ locale, t, portal, religions }: { locale: Locale; t: T; portal: string; religions: Ref[] }) {
  const field =
    "block w-full min-h-[3rem] appearance-none rounded-xl border-0 bg-white bg-[length:1rem] bg-[right_0.8rem_center] bg-no-repeat px-3.5 text-base text-fg focus:outline-none focus:ring-[3px] focus:ring-gold-400";
  const chevron = "pr-9";
  const chevronStyle = {
    backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23072A63' stroke-width='2' stroke-linecap='round'%3E%3Cpath d='M6 9l6 6 6-6'/%3E%3C/svg%3E")`,
  };
  const label = "mb-1.5 block text-sm font-semibold text-white [&:lang(ml)]:text-[0.9375rem]";
  return (
    <section aria-labelledby="th-quick-search" className="relative z-10 mx-auto max-w-site px-4 sm:px-6 lg:-mt-16 lg:px-8">
      <div className="rounded-[1.5rem] bg-gradient-to-br from-navy-900 to-blue-700 p-5 text-white shadow-[0_26px_50px_-26px_rgb(7_42_99/0.8)] sm:p-7">
        <h2 id="th-quick-search" className="text-lg font-bold sm:text-xl">{t("public.quickTitle")}</h2>
        <QuickSearchForm
          action={`${portal}${localePath(locale, `/candidate/discover`)}`}
          labelledBy="th-quick-search"
          ageError={t("public.quickAgeError")}
          className="mt-4 grid grid-cols-2 items-end gap-3 md:grid-cols-[repeat(4,minmax(0,1fr))_auto] lg:gap-4"
        >
          <div>
            <label htmlFor="qs-age-min" className={label}>{t("public.quickAgeFrom")}</label>
            <select id="qs-age-min" name="age_min" defaultValue="" className={`${field} ${chevron}`} style={chevronStyle}>
              <option value="">{t("public.quickAny")}</option>
              {AGES.map((a) => (
                <option key={a} value={a}>{a}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="qs-age-max" className={label}>{t("public.quickAgeTo")}</label>
            <select id="qs-age-max" name="age_max" defaultValue="" className={`${field} ${chevron}`} style={chevronStyle}>
              <option value="">{t("public.quickAny")}</option>
              {AGES.map((a) => (
                <option key={a} value={a}>{a}</option>
              ))}
            </select>
          </div>
          {religions.length > 0 && (
            <div>
              <label htmlFor="qs-religion" className={label}>{t("profile.field.religion")}</label>
              <select id="qs-religion" name="religion" defaultValue="" className={`${field} ${chevron}`} style={chevronStyle}>
                <option value="">{t("public.quickAny")}</option>
                {religions.map((r) => (
                  <option key={r.id} value={r.id}>{r.name}</option>
                ))}
              </select>
            </div>
          )}
          <div className={religions.length > 0 ? "" : "col-span-2"}>
            <label htmlFor="qs-city" className={label}>{t("profile.field.city")}</label>
            <input id="qs-city" name="city" maxLength={100} autoComplete="address-level2" placeholder={t("public.quickCityPlaceholder")} className={`${field} placeholder:text-muted`} />
          </div>
          <button
            type="submit"
            className="col-span-2 inline-flex min-h-[3rem] items-center justify-center gap-2 rounded-xl bg-gold-200 px-6 py-2 text-center font-bold leading-snug text-navy-900 transition-colors duration-200 hover:bg-white md:col-span-1"
          >
            <Search className="h-5 w-5" /> {t("public.quickSubmit")}
          </button>
        </QuickSearchForm>
        <p className="mt-4 text-sm leading-relaxed text-white/80">{t("public.quickNote")}</p>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ trust */

const TILE = "inline-flex items-center justify-center bg-gradient-to-br from-navy-900 to-blue-700 text-white shadow-[0_16px_30px_-16px_rgb(7_42_99/0.75)]";

function TrustTiles({ t }: { t: T }) {
  const icon = "h-9 w-9 sm:h-10 sm:w-10";
  const items = [
    { icon: <BadgeCheck className={icon} />, title: t("public.trust1Title"), body: t("public.trust1Body") },
    { icon: <HandHeart className={icon} />, title: t("public.trust2Title"), body: t("public.trust2Body") },
    { icon: <Family className={icon} />, title: t("public.trust3Title"), body: t("public.trust3Body") },
    { icon: <Pause className={icon} />, title: t("public.trust4Title"), body: t("public.trust4Body") },
  ];
  return (
    <section aria-labelledby="th-trust" className={`${SITE} pb-12 pt-20 sm:pt-24`}>
      <h2 id="th-trust" className={`${H2} text-center`}>{t("public.trustLabel")}</h2>
      <ul className="mt-10 grid grid-cols-2 gap-x-4 gap-y-8 sm:gap-x-8 lg:grid-cols-4">
        {items.map((i, n) => (
          <li key={i.title} data-reveal style={delay(n)} className="flex flex-col items-center text-center">
            <span className={`${TILE} h-36 w-full max-w-[13rem] flex-col gap-3 rounded-[1.5rem] px-3 font-bold leading-tight sm:h-40`}>
              {i.icon}
              {i.title}
            </span>
            <span className="mt-4 max-w-[15rem] text-pretty text-[0.9375rem] leading-relaxed text-fg/80">{i.body}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ------------------------------------------------------------------ why, privacy, family */

/** Each line here and in Safety restates a rule the backend enforces (see the FAQ). */
function WhyThudakkam({ t }: { t: T }) {
  return (
    <Story id="why" titleId="th-why" title={t("public.whyTitle")} intro={t("public.whyIntro")} diamonds={<Diamonds photo="white-wedding-couple" small="bouquet-hands" />}>
      <ul className="mt-6 grid gap-x-8 gap-y-3.5 lg:grid-cols-2">
        {[1, 2, 3, 4, 5, 6].map((n) => (
          <Point key={n}>{t(`public.why${n}`)}</Point>
        ))}
      </ul>
    </Story>
  );
}

function Safety({ t }: { t: T }) {
  const list = (titleKey: string, prefix: string, no: boolean) => (
    <div>
      <h3 className="text-lg font-bold text-navy-900">{t(titleKey)}</h3>
      <ul className="mt-3 space-y-3">
        {[1, 2, 3, 4].map((n) => (
          <Point key={n} no={no}>{t(`public.${prefix}${n}`)}</Point>
        ))}
      </ul>
    </div>
  );
  return (
    <Story id="safety" titleId="th-safety" title={t("public.promiseTitle")} intro={t("public.promiseIntro")} flip diamonds={<Diamonds photo="beach-hands" small="ring-hands" flip />}>
      <div className="mt-6 grid gap-x-8 gap-y-6 lg:grid-cols-2">
        {list("public.alwaysTitle", "always", false)}
        {list("public.neverTitle", "never", true)}
      </div>
      <p className="mt-6 flex items-start gap-3 text-[0.9375rem] leading-relaxed text-muted">
        <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-blue-700" />
        {t("public.safetyAdults")}
      </p>
    </Story>
  );
}

function Parents({ t, locale, portal }: { t: T; locale: Locale; portal: string }) {
  return (
    <Story id="family" titleId="th-families" title={t("public.familiesTitle")} intro={t("public.familiesIntro")} diamonds={<Diamonds photo="young-family" small="family-laughter" smallPos="45% 50%" />}>
      <h3 className="mt-6 text-lg font-bold text-navy-900">{t("public.parentsTitle")}</h3>
      <p className="mt-1.5 max-w-prose leading-relaxed text-fg/80">{t("public.parentsBody")}</p>
      <ul className="mt-4 space-y-3">
        {[1, 2, 3].map((n) => (
          <Point key={n}>{t(`public.parentsPoint${n}`)}</Point>
        ))}
      </ul>
      <a href={`${portal}${localePath(locale, `/register?for=family`)}`} className={`${CTA} mt-7 max-sm:w-full`}>
        {t("public.parentsCta")}
      </a>
    </Story>
  );
}

/* ------------------------------------------------------------------ register */

function GetStarted({ locale, t, portal }: { locale: Locale; t: T; portal: string }) {
  const print = "absolute overflow-hidden rounded-[1.5rem] shadow-[0_30px_50px_-28px_rgb(4_24_58/0.7)]";
  const heart = "absolute z-10 inline-flex h-14 w-14 items-center justify-center rounded-full bg-white text-blue-700 shadow-[0_10px_24px_-10px_rgb(4_24_58/0.45)]";
  return (
    <section id="start" aria-labelledby="th-start" className="mt-12 scroll-mt-20 bg-gradient-to-b from-blue-50 to-blue-100 py-16 sm:py-24">
      <div className={`${SITE} grid items-center gap-12 lg:grid-cols-2 lg:gap-16`}>
        <div>
          <h2 id="th-start" className={`${H2} max-lg:text-center`}>{t("public.startTitle")}</h2>
          {/* Two prints, one over the other. */}
          <div aria-hidden data-reveal className="relative mx-auto mt-10 aspect-[10/9] w-full max-w-[28rem]">
            <div className={`${print} right-[6%] top-0 h-[78%] w-[48%] rotate-[8deg]`}>
              <Photo name="proposal-couple" widths={[480, 900]} sizes="14rem" pos="60% 60%" />
            </div>
            <div className={`${print} bottom-0 left-[5%] h-[80%] w-[50%] -rotate-[8deg]`}>
              <Photo name="shoreline-couple" widths={[480, 900]} sizes="15rem" pos="50% 40%" />
            </div>
            <span className={`${heart} left-[38%] top-[2%]`}><HeartShape /></span>
            <span className={`${heart} bottom-[4%] left-[50%]`}><HeartShape /></span>
          </div>
        </div>
        <RegisterCard locale={locale} t={t} portal={portal} />
      </div>
    </section>
  );
}

function HeartShape() {
  return (
    <svg viewBox="0 0 24 24" className="h-7 w-7" fill="currentColor">
      <path d="M12 20.5S3.5 15.4 3.5 9.3A4.6 4.6 0 0 1 12 6.9a4.6 4.6 0 0 1 8.5 2.4c0 6.1-8.5 11.2-8.5 11.2Z" />
    </svg>
  );
}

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
    <div data-reveal className="flex flex-col rounded-[1.75rem] bg-white p-6 shadow-[0_24px_60px_-34px_rgb(7_42_99/0.5)] ring-1 ring-navy-900/10 sm:p-8">
      <h3 id="th-register" className="text-xl font-bold text-navy-900 sm:text-2xl [&:lang(ml)]:text-xl">{t("public.regTitle")}</h3>
      <p className="mt-1.5 text-muted">{t("public.regSub")}</p>
      <QuickSearchForm action={`${portal}${localePath(locale, `/register`)}`} labelledBy="th-register" className="group/reg mt-6 flex flex-1 flex-col gap-5">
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
            {t("public.regCta")}
            <ArrowRight className="h-4 w-4" />
          </button>
          <p className="text-center text-sm text-muted">
            {t("auth.haveAccount")}{" "}
            <a href={`${portal}${localePath(locale, `/login`)}`} className="inline-flex min-h-touch items-center font-bold text-navy-900">
              {t("public.ctaSignIn")}
            </a>
          </p>
        </div>
      </QuickSearchForm>
    </div>
  );
}

/* ------------------------------------------------------------------ how it works */

function HowItWorks({ t }: { t: T }) {
  const icon = "h-9 w-9";
  const steps = [
    { icon: <UserPlus className={icon} />, title: t("public.step1Title"), body: t("public.step1Body") },
    { icon: <ShieldCheck className={icon} />, title: t("public.step2Title"), body: t("public.step2Body") },
    { icon: <Search className={icon} />, title: t("public.step3Title"), body: t("public.step3Body") },
    { icon: <Chat className={icon} />, title: t("public.step4Title"), body: t("public.step4Body") },
  ];
  return (
    <section id="how" aria-labelledby="th-how" className="scroll-mt-20 py-16 sm:py-24">
      <div className={SITE}>
        <h2 id="th-how" className={`${H2} text-center`}>{t("public.howTitle")}</h2>
        <p className={`mx-auto mt-4 max-w-2xl text-center ${LEAD}`}>{t("public.howIntro")}</p>
        <ol className="mt-12 grid gap-8 lg:grid-cols-4 lg:gap-6">
          {steps.map((s, i) => (
            <li key={s.title} data-reveal style={delay(i)} className="relative flex gap-5 lg:flex-col lg:items-center lg:gap-0 lg:text-center">
              {/* The way from one step to the next: down the side on phones, across on desktops. */}
              {i < steps.length - 1 && (
                <span aria-hidden className="absolute -bottom-6 left-10 top-[5.5rem] border-l-2 border-dashed border-blue-500/50 lg:bottom-auto lg:left-[calc(50%+3.25rem)] lg:right-[calc(-50%+1.75rem)] lg:top-10 lg:border-l-0 lg:border-t-2" />
              )}
              <span className={`${TILE} h-20 w-20 shrink-0 rounded-[1.25rem]`}>{s.icon}</span>
              <div>
                <h3 className="text-lg font-bold text-navy-900 lg:mt-5">
                  <span className="sr-only">{t("public.stepLabel", { n: i + 1 })}: </span>
                  {s.title}
                </h3>
                <p className="mt-1.5 text-pretty leading-relaxed text-fg/80">{s.body}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ communities (decorative photos) */

/* The middle photo is on top; the two outer ones leave on phones, where five would be slivers. */
const FAN = [
  { name: "scooter-couple", widths: [480, 900], pos: "50% 30%", className: "z-10 mt-12 max-sm:hidden" },
  { name: "suit-saree-couple", widths: [480, 900], pos: "50% 50%", className: "z-20 mt-8 sm:mt-6" },
  { name: "blue-hijab-couple", widths: [480, 900], pos: "50% 30%", className: "z-30" },
  { name: "forest-couple", widths: [480, 900], pos: "50% 50%", className: "z-20 mt-8 sm:mt-6" },
  { name: "sea-breeze-couple", widths: [480, 900], pos: "50% 40%", className: "z-10 mt-12 max-sm:hidden" },
];

function Traditions({ t }: { t: T }) {
  return (
    <section id="traditions" aria-labelledby="th-traditions" className="scroll-mt-20 pb-14 pt-4 sm:pb-16">
      <div className={SITE}>
        <h2 id="th-traditions" className={`${H2} text-center`}>{t("public.galleryTitle")}</h2>
        <p className={`mx-auto mt-4 max-w-2xl text-center ${LEAD}`}>{t("public.galleryIntro")}</p>
        <div aria-hidden data-reveal className="mx-auto mt-10 flex max-w-5xl items-start px-1">
          {FAN.map((p, i) => (
            <div key={p.name} className={`relative aspect-[3/4] min-w-0 flex-1 overflow-hidden rounded-[1.25rem] shadow-[0_0_34px_-8px_rgb(4_24_58/0.75)] ${i > 0 ? "-ml-5 sm:-ml-8" : "max-sm:ml-0"} ${i === 1 ? "max-sm:ml-0" : ""} ${i === 2 ? "flex-[1.2]" : ""} ${p.className}`}>
              <Photo name={p.name} widths={p.widths} sizes="(min-width: 640px) 16rem, 42vw" pos={p.pos} />
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ closing call */

function ClosingCta({ t, locale, portal }: { t: T; locale: Locale; portal: string }) {
  return (
    <section aria-labelledby="th-closing" className="isolate relative px-4 pb-16 text-center sm:px-6 sm:pb-24">
      <div data-reveal className="mx-auto max-w-2xl">
        <h2 id="th-closing" className={H2}>{t("public.closingTitle")}</h2>
        <p className={`mt-4 ${LEAD}`}>{t("public.closingBody")}</p>
        <div className="mt-7 flex flex-col items-center justify-center gap-x-4 gap-y-2 sm:flex-row">
          <a href={`${portal}${localePath(locale, `/register`)}`} className={`${CTA} max-sm:w-full`}>
            {t("public.ctaRegister")}
          </a>
          <a href={`${portal}${localePath(locale, `/login`)}`} className="inline-flex min-h-[3.25rem] items-center px-4 font-bold text-navy-900">
            {t("public.ctaSignIn")}
          </a>
        </div>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ FAQ */

function Faq({ t, locale }: { t: T; locale: Locale }) {
  const items = [1, 2, 3, 4, 5, 6, 7].map((n) => ({ q: t(`public.faq${n}Q`), a: t(`public.faq${n}A`) }));
  return (
    <section id="faq" aria-labelledby="th-faq" className="scroll-mt-20 bg-blue-50 py-16 sm:py-24">
      <div className={`${SITE} grid gap-8 lg:grid-cols-[0.7fr_1.3fr] lg:gap-16`}>
        <div>
          <h2 id="th-faq" className={H2}>{t("public.faqTitle")}</h2>
          <p className="mt-5 text-fg/80">
            {t("public.faqMore")}{" "}
            <a href={localePath(locale, `/legal/help`)} className="font-bold text-navy-900 underline decoration-gold-400 decoration-2 underline-offset-4">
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

/* ------------------------------------------------------------------ brokers */

/** Two navy panels at different heights, the title on one and the details on the other. */
function Brokers({ t, locale, broker }: { t: T; locale: Locale; broker: string }) {
  return (
    <section aria-labelledby="th-brokers" className="relative isolate overflow-hidden bg-bg pb-6 pt-10 text-white sm:pb-8 sm:pt-14">
      <div aria-hidden className="absolute inset-x-0 bottom-6 top-16 -z-10 bg-navy-900 sm:bottom-8 sm:top-20" />
      <div aria-hidden className="th-band absolute bottom-12 left-0 top-10 -z-10 w-full bg-gradient-to-br from-navy-900 to-blue-700 sm:bottom-14 sm:top-14 md:w-[42%]" />
      <div className={`${SITE} grid gap-6 py-16 md:grid-cols-[0.65fr_1.35fr] md:items-center md:gap-16 md:py-20`}>
        <h2 id="th-brokers" className={`${H2} !text-white`}>{t("public.brokersTitle")}</h2>
        <div className="md:pl-10">
          <p className="max-w-prose text-lg leading-relaxed text-white/90">{t("public.brokersBody")}</p>
          <ul className="mt-5 space-y-2.5">
            {[1, 2, 3].map((n) => (
              <li key={n} className="flex items-start gap-3 leading-snug">
                <Check className="mt-0.5 h-4 w-4 shrink-0 text-gold-200" />
                {t(`public.brokersPoint${n}`)}
              </li>
            ))}
          </ul>
          <a
            href={`${broker}${localePath(locale, `/register`)}`}
            className="mt-7 inline-flex min-h-[3rem] items-center justify-center rounded-full bg-gold-200 px-7 font-bold text-navy-900 no-underline transition-colors hover:bg-white hover:no-underline max-sm:w-full"
          >
            {t("public.brokersCta")}
          </a>
        </div>
      </div>
    </section>
  );
}
