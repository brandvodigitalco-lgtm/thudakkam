"use client";

/* Member home: a greeting, where the profile stands, and shortcuts into discovery. Every list
 * comes from an existing endpoint and is shown only when the backend allows discovery
 * (approved profile with partner preferences set); nothing is invented or cached locally.
 *
 *   GET candidate/profile/ · candidate/recommendations/ · candidate/search/ · candidate/discover/new/
 *   GET candidate/recently-viewed/ · candidate/interests/?box=received · candidate/conversations/
 *   GET candidate/connections/ · candidate/profile-views/ · candidate/photos/ · candidate/verification/ */

import { Card, Icon, useApiQuery, useI18n } from "@thudakkam/shared/components";
import { type Interest, type MemberCard, MemberAvatar, PhotoCardRail, ProfilePhotoCard, type ProfileData, QueryView } from "@thudakkam/shared/profile";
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
              <section className="relative overflow-hidden rounded-[2rem] bg-gradient-to-br from-blue-700 to-navy-900 p-5 pt-32 text-white shadow-xl sm:p-8 sm:pr-[46%]">
                {/* On top on phones, beside the words on wider screens; fades into the panel. */}
                <div aria-hidden className="absolute inset-x-0 top-0 h-40 sm:inset-y-0 sm:left-auto [mask-image:linear-gradient(to_top,transparent,black_45%)] sm:h-full sm:w-[45%] sm:[mask-image:linear-gradient(to_right,transparent,black_45%)]">
                  <CouplePhoto name="mandapam" sizes="(min-width: 640px) 45vw, 100vw" className="h-full w-full" />
                </div>
                <div aria-hidden className="absolute -bottom-24 left-1/3 h-64 w-64 rounded-full bg-blue-500/40 blur-3xl" />
                <div className="relative flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <p className="text-sm text-blue-100">{greeting}</p>
                    <h1 className="mt-1 text-2xl font-bold tracking-tight text-white sm:text-4xl">{String(p.display_name || "")}</h1>
                    <p className="mt-2 max-w-xl text-blue-50/90">{live ? t("home.liveBody") : t(`home.status.${p.status}`, { pct: p.completeness_pct })}</p>
                  </div>
                </div>
                <div className="relative mt-4 flex flex-wrap items-center gap-3">
                  {live ? (
                    <Link href={`${base}/discover`} className="inline-flex min-h-touch items-center gap-2 rounded-xl bg-gold-200 px-6 font-semibold text-navy-900 no-underline shadow-lg hover:bg-gold-400 hover:no-underline">
                      {t("home.discoverCta")}
                      <Icon name="arrow" className="h-4 w-4" />
                    </Link>
                  ) : (
                    <Link
                      href={["draft", "changes_required"].includes(String(p.status)) ? `${base}/onboarding` : `${base}/profile`}
                      className="inline-flex min-h-touch items-center gap-2 rounded-xl bg-gold-200 px-6 font-semibold text-navy-900 no-underline shadow-lg hover:bg-gold-400 hover:no-underline"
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
                  <ActivityStrip base={base} />
                  <Nudges base={base} />
                  <ReceivedInterests base={base} />
                  <SuggestedRail base={base} />
                  <NewRail base={base} />
                  <nav aria-label={t("home.shortcuts")} className="grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4">
                    <ArtTile href={`${base}/search`} art="search" label={t("match.nav.search")} />
                    <ArtTile href={`${base}/shortlist`} art="shortlist" label={t("me.nav.shortlist")} />
                    <ArtTile href={`${base}/preferences`} art="preferences" label={t("me.nav.preferences")} />
                    <ArtTile href={`${base}/photos`} art="photos" label={t("me.nav.photos")} />
                  </nav>
                  <RecentRow base={base} />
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

/** What happened while they were away, as four numbers. A number that didn't load is left out. */
function ActivityStrip({ base }: { base: string }) {
  const { t } = useI18n();
  const interests = useApiQuery<Interest[]>("/api/backend/candidate/interests?box=received");
  const chats = useApiQuery<{ unread: number }[]>("/api/backend/candidate/conversations");
  const connections = useApiQuery<unknown[]>("/api/backend/candidate/connections");
  const views = useApiQuery<unknown[]>("/api/backend/candidate/profile-views");
  const items = [
    { key: "interests", href: "interests", icon: "heart", query: interests, count: interests.data?.filter((i) => i.status === "sent").length, isNew: true },
    { key: "messages", href: "messages", icon: "chat", query: chats, count: chats.data?.reduce((n, c) => n + c.unread, 0), isNew: true },
    { key: "views", href: "profile-views", icon: "eye", query: views, count: views.meta?.total, isNew: false },
    { key: "connections", href: "connections", icon: "link", query: connections, count: connections.meta?.total, isNew: false },
  ].filter((i) => !i.query.error);
  return (
    <nav aria-label={t("home.activity.title")}>
      <ul className="flex divide-x divide-line/70 rounded-3xl border border-line/70 bg-surface py-1 shadow-sm">
        {items.map((i) => (
          <li key={i.key} className="min-w-0 flex-1">
            <Link href={`${base}/${i.href}`} className="flex h-full flex-col items-center gap-1 px-1 py-3 text-center text-fg no-underline hover:no-underline sm:flex-row sm:justify-center sm:gap-3 sm:px-3">
              <span
                className={`inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${i.isNew && i.count ? "bg-gold-200 text-navy-900" : "bg-blue-50 text-blue-700 dark:bg-accent-soft dark:text-blue-100"}`}
              >
                <Icon name={i.icon} className="h-5 w-5" />
              </span>
              <span className="min-w-0 sm:text-left">
                <span className="block text-xl font-bold leading-tight tabular-nums">{i.count ?? "–"}</span>
                <span className="block text-xs leading-tight text-muted sm:text-sm">{t(`home.activity.${i.key}`)}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** The two things that help a live profile most, each gone once it is done. */
function Nudges({ base }: { base: string }) {
  const { t } = useI18n();
  const photos = useApiQuery<unknown[]>("/api/backend/candidate/photos");
  const verification = useApiQuery<{ verified: boolean; can_submit: boolean }>("/api/backend/candidate/verification");
  const noPhoto = photos.data?.length === 0;
  const verify = Boolean(verification.data && !verification.data.verified && verification.data.can_submit);
  if (!noPhoto && !verify) return null;
  return (
    <div className={`grid gap-4 ${noPhoto && verify ? "sm:grid-cols-2" : ""}`}>
      {noPhoto && <ShortcutCard href={`${base}/photos`} art="photos" title={t("home.nudge.photoTitle")} body={t("home.nudge.photoBody")} />}
      {verify && <ShortcutCard href={`${base}/verification`} art="verification" title={t("home.nudge.verifyTitle")} body={t("home.nudge.verifyBody")} />}
    </div>
  );
}

function MemberRail({ title, href, base, cards }: { title: string; href: string; base: string; cards: MemberCard[] }) {
  const { t } = useI18n();
  return (
    <section>
      <SectionHeader title={title} href={href} linkLabel={t("home.seeAll")} />
      <PhotoCardRail label={title}>
        {cards.map((card) => (
          <ProfilePhotoCard key={card.id} card={card} href={`${base}/profiles/${card.id}`} />
        ))}
      </PhotoCardRail>
    </section>
  );
}

/** Today's picks; on a day without any, everyone who fits, so the page always has people on it. */
function SuggestedRail({ base }: { base: string }) {
  const { t } = useI18n();
  const picks = useApiQuery<MemberCard[]>("/api/backend/candidate/recommendations");
  const none = picks.data?.length === 0;
  const everyone = useApiQuery<MemberCard[]>(none ? "/api/backend/candidate/search" : null);
  const title = t("me.discover.tab.recommended");
  if (picks.data && !none) return <MemberRail title={title} href={`${base}/discover`} base={base} cards={picks.data} />;
  return (
    <QueryView query={none ? everyone : picks}>
      {(cards) =>
        cards.length > 0 ? (
          <MemberRail title={t("home.everyoneTitle")} href={`${base}/discover`} base={base} cards={cards.slice(0, 9)} />
        ) : (
          <section>
            <SectionHeader title={title} href={`${base}/preferences`} linkLabel={t("me.nav.preferences")} />
            <Card>
              <p className="text-muted">{t("me.discover.noRecommendations")}</p>
            </Card>
          </section>
        )
      }
    </QueryView>
  );
}

/** People who joined this week, without anyone who is already in today's picks. */
function NewRail({ base }: { base: string }) {
  const { t } = useI18n();
  const query = useApiQuery<MemberCard[]>("/api/backend/candidate/discover/new");
  const picks = useApiQuery<MemberCard[]>("/api/backend/candidate/recommendations");
  if (picks.loading) return null;
  const fresh = (query.data ?? []).filter((c) => !picks.data?.some((p) => p.id === c.id));
  if (fresh.length === 0) return null;
  return <MemberRail title={t("match.discover.tab.new")} href={`${base}/discover`} base={base} cards={fresh.slice(0, 9)} />;
}

/** People waiting for an answer; the section is only there when somebody is. */
function ReceivedInterests({ base }: { base: string }) {
  const { t } = useI18n();
  const query = useApiQuery<Interest[]>("/api/backend/candidate/interests?box=received");
  const pending = (query.data ?? []).filter((r) => r.status === "sent").slice(0, 4);
  if (pending.length === 0) return null;
  return (
    <section>
      <SectionHeader title={t("home.waitingTitle")} href={`${base}/interests`} linkLabel={t("home.seeAll")} />
      <ul className="grid gap-3 sm:grid-cols-2">
        {pending.map((r) => (
          <li key={r.id}>
            <Link href={`${base}/interests`} className="flex items-center gap-3 rounded-3xl border border-line/70 bg-surface p-3 pr-4 text-fg no-underline shadow-sm transition-shadow hover:no-underline hover:shadow-md">
              <MemberAvatarSmall card={r.profile} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{r.profile.display_name}</span>
                <span className="block truncate text-sm text-muted">{[r.profile.age, r.profile.occupation, r.profile.city].filter(Boolean).join(", ")}</span>
              </span>
              <span className="shrink-0 text-sm font-semibold text-link">{t("home.answer")}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function MemberAvatarSmall({ card }: { card: MemberCard }) {
  return (
    <span className="relative inline-flex h-14 w-14 shrink-0 overflow-hidden rounded-full bg-navy-900">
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
