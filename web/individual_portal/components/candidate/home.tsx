"use client";

/* Member home: a greeting, where the profile stands, and shortcuts into discovery. Every list
 * comes from an existing endpoint and is shown only when the backend allows discovery
 * (approved profile with partner preferences set); nothing is invented or cached locally.
 *
 *   GET candidate/profile/ · GET candidate/recommendations/ · GET candidate/recently-viewed/
 *   GET candidate/interests/?box=received */

import { Card, Icon, useApiQuery, useI18n } from "@thudakkam/shared/components";
import { type Interest, type MemberCard, MemberAvatar, PhotoCardRail, ProfilePhotoCard, type ProfileData, QueryView, StatusBadge } from "@thudakkam/shared/profile";
import Link from "next/link";
import { type ReactNode, useEffect, useState } from "react";
import { localePath } from "@thudakkam/shared/i18n";

import { CouplePhoto } from "@/components/couple-photo";
import { Art, type ArtName } from "@/components/page-header";

function useGreeting() {
  const { t } = useI18n();
  // Computed after mount so server and client render the same text first.
  const [key, setKey] = useState("hello");
  useEffect(() => {
    const h = new Date().getHours();
    setKey(h < 12 ? "morning" : h < 17 ? "afternoon" : "evening");
  }, []);
  return t(`home.greeting.${key}`);
}

function SectionHeader({ title, href, linkLabel }: { title: string; href?: string; linkLabel?: string }) {
  return (
    <div className="mb-3 flex items-center justify-between gap-3">
      <h2 className="text-lg font-bold text-fg">{title}</h2>
      {href && (
        <Link href={href} className="inline-flex min-h-touch items-center gap-1 rounded-full px-3 text-sm font-semibold text-link">
          {linkLabel}
          <Icon name="arrow" className="h-4 w-4" />
        </Link>
      )}
    </div>
  );
}

export function HomePage() {
  const { t, locale } = useI18n();
  const greeting = useGreeting();
  const profile = useApiQuery<ProfileData>("/api/backend/candidate/profile");
  const base = localePath(locale, `/candidate`);
  return (
    <div className="space-y-8">
      <QueryView query={profile}>
        {(p) => {
          const live = p.status === "approved" && Boolean(p.looking_for_set);
          return (
            <>
              <section className="relative overflow-hidden rounded-[2rem] bg-navy-900 p-6 pt-52 text-white shadow-xl sm:p-8 sm:pr-[46%]">
                {/* On top on phones, beside the words on wider screens; fades into the panel. */}
                <div aria-hidden className="absolute inset-x-0 top-0 h-52 sm:inset-y-0 sm:left-auto [mask-image:linear-gradient(to_top,transparent,black_45%)] sm:h-full sm:w-[45%] sm:[mask-image:linear-gradient(to_right,transparent,black_45%)]">
                  <CouplePhoto name="mandapam" sizes="(min-width: 640px) 45vw, 100vw" className="h-full w-full" />
                </div>
                <div aria-hidden className="absolute -bottom-24 left-1/3 h-64 w-64 rounded-full bg-blue-500/30 blur-3xl" />
                <div className="relative flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-sm text-blue-100">{greeting}</p>
                    <h1 className="mt-1 text-3xl font-bold tracking-tight text-white sm:text-4xl">{String(p.display_name || "")}</h1>
                    <p className="mt-3 max-w-xl text-blue-50/90">{live ? t("home.liveBody") : t(`home.status.${p.status}`, { pct: p.completeness_pct })}</p>
                  </div>
                  {live && (
                    <Link
                      href={`${base}/discover`}
                      aria-label={t("me.discover.tab.search")}
                      className="hidden h-12 w-12 shrink-0 items-center justify-center rounded-full bg-white/10 text-gold-200 sm:inline-flex ring-1 ring-white/20 hover:bg-white/20"
                    >
                      <Icon name="search" className="h-5 w-5" />
                    </Link>
                  )}
                </div>
                <div className="relative mt-6 flex flex-wrap items-center gap-3">
                  {live ? (
                    <Link href={`${base}/discover`} className="inline-flex min-h-touch items-center gap-2 rounded-full bg-gold-200 px-6 font-semibold text-navy-900 no-underline shadow-lg hover:bg-gold-400 hover:no-underline">
                      {t("home.discoverCta")}
                      <Icon name="arrow" className="h-4 w-4" />
                    </Link>
                  ) : (
                    <Link
                      href={["draft", "changes_required"].includes(String(p.status)) ? `${base}/onboarding` : `${base}/profile`}
                      className="inline-flex min-h-touch items-center gap-2 rounded-full bg-gold-200 px-6 font-semibold text-navy-900 no-underline shadow-lg hover:bg-gold-400 hover:no-underline"
                    >
                      {["draft", "changes_required"].includes(String(p.status)) ? t("onboarding.cardCta") : t("me.nav.profile")}
                      <Icon name="arrow" className="h-4 w-4" />
                    </Link>
                  )}
                  <span className="inline-flex items-center gap-2 rounded-full bg-white/10 px-4 py-2 text-sm ring-1 ring-white/15">
                    <span className="h-2 w-24 overflow-hidden rounded-full bg-white/20" aria-hidden>
                      <span className="block h-full rounded-full bg-gold-200" style={{ width: `${p.completeness_pct}%` }} />
                    </span>
                    {t("safety.profile.completeness", { pct: p.completeness_pct })}
                  </span>
                </div>
              </section>
              {live ? (
                <>
                  <nav aria-label={t("home.shortcuts")} className="grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4">
                    <ArtTile href={`${base}/search`} art="search" label={t("match.nav.search")} />
                    <ArtTile href={`${base}/shortlist`} art="shortlist" label={t("me.nav.shortlist")} />
                    <ArtTile href={`${base}/profile-views`} art="views" label={t("match.nav.views")} />
                    <ArtTile href={`${base}/preferences`} art="preferences" label={t("me.nav.preferences")} />
                  </nav>
                  <RecentRow base={base} />
                  <RecommendedRail base={base} />
                  <div className="grid gap-6 lg:grid-cols-2">
                    <ReceivedInterests base={base} />
                    <ShortcutCard href={`${base}/subscription`} art="plans" title={t("home.plansTitle")} body={t("home.plansBody")} />
                  </div>
                </>
              ) : (
                <div className="grid gap-6 sm:grid-cols-2">
                  <ShortcutCard href={`${base}/photos`} art="photos" title={t("me.nav.photos")} body={t("onboarding.photoHint")} />
                  <ShortcutCard href={`${base}/preferences`} art="preferences" title={t("me.nav.preferences")} body={t("onboarding.hint.preferences")} />
                </div>
              )}
            </>
          );
        }}
      </QueryView>
    </div>
  );
}

/** A shortcut that is mostly picture. */
function ArtTile({ href, art, label }: { href: string; art: ArtName; label: string }) {
  return (
    <Link
      href={href}
      className="flex flex-col items-center overflow-hidden rounded-3xl border border-line/70 bg-surface px-3 pt-4 text-center font-semibold text-fg no-underline shadow-sm transition-shadow hover:no-underline hover:shadow-md"
    >
      <span className="flex flex-1 items-center pb-3">{label}</span>
      <Art name={art} className="h-24 w-24 sm:h-28 sm:w-28" />
    </Link>
  );
}

function ShortcutCard({ href, art, title, body }: { href: string; art: ArtName; title: string; body: ReactNode }) {
  return (
    <Link href={href} className="group flex items-start gap-4 rounded-3xl border border-line/70 bg-surface p-5 no-underline shadow-sm transition-shadow hover:no-underline hover:shadow-md">
      <Art name={art} className="h-20 w-20 shrink-0" />
      <span className="min-w-0">
        <span className="block font-bold text-fg">{title}</span>
        <span className="mt-1 block text-sm text-muted">{body}</span>
      </span>
      <Icon name="arrow" className="ml-auto h-5 w-5 shrink-0 text-muted transition-transform group-hover:rotate-45" />
    </Link>
  );
}

function RecentRow({ base }: { base: string }) {
  const { t } = useI18n();
  const query = useApiQuery<MemberCard[]>("/api/backend/candidate/recently-viewed");
  const cards = query.data ?? [];
  if (cards.length === 0) return null;
  return (
    <section>
      <SectionHeader title={t("me.discover.tab.recent")} />
      <div className="-mx-4 flex gap-3 overflow-x-auto px-4 pb-1 sm:mx-0 sm:px-0">
        {cards.map((card) => (
          <MemberAvatar key={card.id} card={card} href={`${base}/profiles/${card.id}`} />
        ))}
      </div>
    </section>
  );
}

function RecommendedRail({ base }: { base: string }) {
  const { t } = useI18n();
  const query = useApiQuery<MemberCard[]>("/api/backend/candidate/recommendations");
  return (
    <section>
      <SectionHeader title={t("me.discover.tab.recommended")} href={`${base}/discover`} linkLabel={t("home.seeAll")} />
      <QueryView query={query}>
        {(cards) =>
          cards.length === 0 ? (
            <Card>
              <p className="text-muted">{t("me.discover.noRecommendations")}</p>
            </Card>
          ) : (
            <PhotoCardRail label={t("me.discover.tab.recommended")}>
              {cards.map((card) => (
                <ProfilePhotoCard key={card.id} card={card} href={`${base}/profiles/${card.id}`} />
              ))}
            </PhotoCardRail>
          )
        }
      </QueryView>
    </section>
  );
}

function ReceivedInterests({ base }: { base: string }) {
  const { t } = useI18n();
  const query = useApiQuery<Interest[]>("/api/backend/candidate/interests?box=received");
  return (
    <section className="rounded-3xl border border-line/70 bg-surface p-5 shadow-sm">
      <SectionHeader title={t("home.interestsTitle")} href={`${base}/interests`} linkLabel={t("home.seeAll")} />
      <QueryView query={query}>
        {(rows) => {
          const pending = rows.filter((r) => r.status === "sent").slice(0, 4);
          return pending.length === 0 ? (
            <p className="text-sm text-muted">{t("home.noInterests")}</p>
          ) : (
            <ul className="space-y-3">
              {pending.map((r) => (
                <li key={r.id} className="flex items-center gap-3">
                  <MemberAvatarSmall card={r.profile} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold">{r.profile.display_name}</p>
                    <p className="truncate text-sm text-muted">{[r.profile.age, r.profile.city].filter(Boolean).join(" · ")}</p>
                  </div>
                  <StatusBadge status="received" />
                </li>
              ))}
            </ul>
          );
        }}
      </QueryView>
      <Link
        href={`${base}/interests`}
        className="mt-4 flex min-h-touch w-full items-center justify-center rounded-full border border-line font-semibold text-fg no-underline hover:bg-blue-50 hover:no-underline dark:hover:bg-accent-soft"
      >
        {t("home.reviewInterests")}
      </Link>
    </section>
  );
}

function MemberAvatarSmall({ card }: { card: MemberCard }) {
  return (
    <span className="relative inline-flex h-11 w-11 shrink-0 overflow-hidden rounded-full bg-navy-900 ring-2 ring-gold-200">
      {card.primary_photo_id ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={`/api/backend/photos/${card.primary_photo_id}`} alt="" className="h-full w-full object-cover" />
      ) : (
        <span aria-hidden className="flex h-full w-full items-center justify-center font-display text-lg text-gold-200">
          {card.display_name.slice(0, 1).toUpperCase()}
        </span>
      )}
    </span>
  );
}
