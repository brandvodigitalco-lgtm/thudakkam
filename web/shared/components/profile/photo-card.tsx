"use client";

/* Photo-first member cards for discovery. They show only what the backend returned for this
 * viewer: the photo appears only when the member's photo privacy allows it, and the verified
 * badge only when the backend says the identity document was checked (card.verified.identity).
 * Member cards never carry contact details or verification documents. */

import { Icon, useI18n } from "@thudakkam/shared/components";
import Link from "next/link";
import type { ReactNode } from "react";

import { StatusBadge, useDisplayValue, useHeight } from "./common";
import type { MemberCard } from "./types";

function Photo({ card, className }: { card: MemberCard; className?: string }) {
  const { t } = useI18n();
  return card.primary_photo_id ? (
    // Streamed through the BFF after a per-request authorisation check on the backend.
    // eslint-disable-next-line @next/next/no-img-element
    <img src={`/api/backend/photos/${card.primary_photo_id}`} alt="" loading="lazy" className={`absolute inset-0 h-full w-full object-cover ${className ?? ""}`} />
  ) : (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[radial-gradient(circle_at_30%_20%,rgb(var(--th-blue-500))_0%,rgb(var(--th-navy-900))_70%)] text-gold-200">
      <span aria-hidden className="font-display text-7xl">
        {card.display_name.slice(0, 1).toUpperCase() || "?"}
      </span>
      <span className="pb-24 text-sm text-white/75">{card.photos_hidden ? t("match.card.photoOnRequest") : t("me.card.noPhoto")}</span>
    </div>
  );
}

export function VerifiedBadge() {
  const { t } = useI18n();
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-gold-200 px-2.5 py-1 text-xs font-semibold text-navy-900 shadow-sm">
      <Icon name="shield" className="h-3.5 w-3.5" />
      {t("me.card.verified")}
    </span>
  );
}

export function ProfilePhotoCard({ card, href, actions }: { card: MemberCard; href: string; actions?: ReactNode }) {
  const { t } = useI18n();
  const show = useDisplayValue();
  const height = useHeight();
  const verified = card.verified?.identity ?? card.reasons?.includes("identity_verified") ?? false;
  const otherReasons = (card.reasons ?? []).filter((r) => r !== "identity_verified");
  const place = [card.city, card.current_country?.name].filter(Boolean).join(", ");
  const facts = [
    card.height_cm ? height(card.height_cm, false) : null,
    card.marital_status ? show("marital_status", card.marital_status) : null,
    card.education_level ? show("education_level", card.education_level) : null,
    card.occupation || null,
    card.religion?.name ?? null,
    card.community?.name ?? null,
  ].filter(Boolean);
  const compat = card.compatibility;
  return (
    <article className="group flex flex-col overflow-hidden rounded-[1.75rem] bg-surface shadow-[0_10px_30px_-12px_rgb(7_42_99/0.35)] ring-1 ring-line/60 transition-transform duration-300 hover:-translate-y-1">
      <div className="relative aspect-[4/5] overflow-hidden">
        <Photo card={card} className="transition-transform duration-500 group-hover:scale-[1.03]" />
        <div className="absolute inset-x-3 top-3 flex flex-wrap items-start justify-between gap-2">
          <div className="flex flex-wrap gap-1.5">
            {verified && <VerifiedBadge />}
            {card.shortlisted && (
              <span className="inline-flex items-center gap-1 rounded-full bg-white/90 px-2.5 py-1 text-xs font-semibold text-navy-900 shadow-sm">
                <Icon name="star" className="h-3.5 w-3.5" />
                {t("family.card.shortlisted")}
              </span>
            )}
          </div>
          {place && (
            <span className="inline-flex max-w-[60%] items-center gap-1 truncate rounded-full border border-white/25 bg-black/30 px-2.5 py-1 text-xs font-medium text-white backdrop-blur-md">
              <Icon name="pin" className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{place}</span>
            </span>
          )}
        </div>
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-navy-900/95 via-navy-900/55 to-transparent px-4 pb-4 pt-20 text-white">
          <div className="flex items-end justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-2xl font-bold leading-tight tracking-tight">
                <Link
                  href={href}
                  className="text-white no-underline after:absolute after:inset-0 hover:no-underline focus-visible:outline-none focus-visible:after:rounded-[1.75rem] focus-visible:after:ring-4 focus-visible:after:ring-inset focus-visible:after:ring-gold-200"
                >
                  {card.display_name}
                  {card.age ? <span className="font-normal text-white/85"> {card.age}</span> : null}
                </Link>
              </h3>
              {facts.length > 0 && <p className="mt-1 line-clamp-2 text-sm text-white/85">{facts.join(" · ")}</p>}
              <p className="mt-1 text-xs tracking-wide text-white/70">{t("match.card.id", { code: card.profile_code })}</p>
            </div>
            <span aria-hidden className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-gold-200 text-navy-900 shadow-lg transition-transform group-hover:rotate-45">
              <Icon name="arrow" className="h-5 w-5" />
            </span>
          </div>
          {(compat?.considered || otherReasons.length > 0) && (
            <div className="mt-3 flex flex-wrap gap-1.5">
              {compat && compat.considered > 0 && (
                <span className="rounded-full bg-gold-200/95 px-2.5 py-1 text-xs font-semibold text-navy-900">{t("me.card.matches", { matched: compat.matched, considered: compat.considered })}</span>
              )}
              {otherReasons.map((r) => (
                <span key={r} className="rounded-full border border-white/25 bg-white/15 px-2.5 py-1 text-xs font-medium text-white backdrop-blur-md">
                  {t(`me.card.reason.${r}`)}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>
      {(actions || card.latest_interest_status) && (
        <div className="relative z-10 flex flex-wrap items-center gap-2 px-4 py-3">
          {card.latest_interest_status && <StatusBadge status={card.latest_interest_status} />}
          {actions}
        </div>
      )}
    </article>
  );
}

/** Responsive grid for photo cards: one column on phones, up to three on desktop. */
export function PhotoCardGrid({ children }: { children: ReactNode }) {
  return <div className="grid gap-6 sm:grid-cols-2 xl:grid-cols-3">{children}</div>;
}

/** Horizontal, swipeable row of photo cards (home page). Scrolls with snap; keyboard users tab
 * through the cards' links. */
export function PhotoCardRail({ children, label }: { children: ReactNode; label: string }) {
  return (
    <div role="region" aria-label={label} className="-mx-4 overflow-x-auto px-4 pb-2 [scrollbar-width:thin] sm:mx-0 sm:px-0">
      <div className="flex snap-x snap-mandatory gap-4 [&>*]:w-[78%] [&>*]:shrink-0 [&>*]:snap-start sm:[&>*]:w-[46%] xl:[&>*]:w-[31%]">{children}</div>
    </div>
  );
}

/** Round avatar with the name under it, like a stories row (recently viewed). */
export function MemberAvatar({ card, href }: { card: MemberCard; href: string }) {
  return (
    <Link href={href} className="flex w-20 shrink-0 flex-col items-center gap-1.5 text-center no-underline hover:no-underline">
      <span className="rounded-full bg-gradient-to-tr from-gold-600 via-gold-200 to-blue-500 p-[2.5px]">
        <span className="relative block h-16 w-16 overflow-hidden rounded-full border-2 border-surface bg-navy-900">
          {card.primary_photo_id ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={`/api/backend/photos/${card.primary_photo_id}`} alt="" loading="lazy" className="h-full w-full object-cover" />
          ) : (
            <span aria-hidden className="flex h-full w-full items-center justify-center font-display text-2xl text-gold-200">
              {card.display_name.slice(0, 1).toUpperCase() || "?"}
            </span>
          )}
        </span>
      </span>
      <span className="w-full truncate text-xs font-medium text-fg">{card.display_name}</span>
    </Link>
  );
}
