"use client";

/* Photo-first member cards for discovery. They show only what the backend returned for this
 * viewer: the photo appears only when the member's photo privacy allows it, and the verified
 * badge only when the backend says the identity document was checked (card.verified.identity).
 * Member cards never carry contact details or verification documents. */

import { Icon, useI18n } from "@thudakkam/shared/components";
import Link from "next/link";
import type { ReactNode } from "react";

import { FactLines } from "./common";
import type { MemberCard } from "./types";

function Photo({ card, className }: { card: MemberCard; className?: string }) {
  const { t } = useI18n();
  return card.primary_photo_id ? (
    // Streamed through the BFF after a per-request authorisation check on the backend.
    // eslint-disable-next-line @next/next/no-img-element
    <img src={`/api/backend/photos/${card.primary_photo_id}`} alt="" loading="lazy" className={`absolute inset-0 h-full w-full object-cover object-[50%_20%] ${className ?? ""}`} />
  ) : (
    <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[radial-gradient(circle_at_30%_20%,rgb(var(--th-blue-500))_0%,rgb(var(--th-navy-900))_70%)] text-gold-200">
      <span aria-hidden className="font-display text-7xl">
        {card.display_name.slice(0, 1).toUpperCase() || "?"}
      </span>
      <span className="text-sm text-white/75">{card.photos_hidden ? t("match.card.photoOnRequest") : t("me.card.noPhoto")}</span>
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

/** Photo on top with nothing over the face; name and facts below it, in the same place on every
 * card, so people can be compared at a glance. `corner` sits on the photo (the shortlist star). */
export function ProfilePhotoCard({ card, href, corner, note, actions }: { card: MemberCard; href: string; corner?: ReactNode; note?: ReactNode; actions?: ReactNode }) {
  const { t } = useI18n();
  const verified = card.verified?.identity ?? card.reasons?.includes("identity_verified") ?? false;
  // The badge and the photo already say these two.
  const reasons = (card.reasons ?? []).filter((r) => r !== "identity_verified" && r !== "has_photo");
  const compat = card.compatibility;
  const photos = card.photo_ids?.length ?? 0;
  return (
    <article className="group relative flex flex-col overflow-hidden rounded-3xl border border-line/70 bg-surface shadow-[0_10px_30px_-16px_rgb(7_42_99/0.35)] transition-shadow hover:shadow-[0_16px_36px_-14px_rgb(7_42_99/0.45)]">
      <div className="relative aspect-square sm:aspect-[6/7] overflow-hidden">
        <Photo card={card} />
        {verified && (
          <div className="absolute left-3 top-3">
            <VerifiedBadge />
          </div>
        )}
        {photos > 1 && (
          <span className="absolute bottom-3 right-3 inline-flex items-center gap-1 rounded-full bg-black/55 px-2.5 py-1 text-xs font-semibold text-white">
            <Icon name="image" className="h-3.5 w-3.5" />
            {photos}
          </span>
        )}
      </div>
      {corner && <div className="absolute right-3 top-3 z-10">{corner}</div>}
      <div className="flex flex-1 flex-col gap-2.5 p-4">
        <div>
          <h3 className="text-xl font-bold leading-tight tracking-tight">
            <Link
              href={href}
              className="text-fg no-underline after:absolute after:inset-0 hover:no-underline focus-visible:outline-none focus-visible:after:rounded-3xl focus-visible:after:ring-4 focus-visible:after:ring-inset focus-visible:after:ring-blue-500"
            >
              {card.display_name}
              {card.age ? <span className="font-normal text-muted">, {card.age}</span> : null}
            </Link>
          </h3>
          <p className="text-xs text-muted">{t("match.card.id", { code: card.profile_code })}</p>
        </div>
        <FactLines card={card} />
        {compat && compat.considered > 0 && (
          <p className="inline-flex items-center gap-2 self-start rounded-full bg-gold-50 px-3 py-1 text-xs font-semibold text-navy-900 ring-1 ring-gold-200">
            <Icon name="heart" className="h-3.5 w-3.5 shrink-0" />
            {t("me.card.matches", { matched: compat.matched, considered: compat.considered })}
          </p>
        )}
        {reasons.length > 0 && (
          <ul className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted">
            {reasons.map((r) => (
              <li key={r} className="inline-flex items-center gap-1">
                <Icon name="check" className="h-3.5 w-3.5" />
                <span>{t(`me.card.reason.${r}`)}</span>
              </li>
            ))}
          </ul>
        )}
        {note}
        {actions && <div className="relative z-10 mt-auto pt-1.5">{actions}</div>}
      </div>
    </article>
  );
}

/** Photo cards fill the width they are given: one across on phones, three on a desktop. */
export function PhotoCardGrid({ children }: { children: ReactNode }) {
  return <div className="grid gap-5 [grid-template-columns:repeat(auto-fill,minmax(min(100%,15.5rem),1fr))]">{children}</div>;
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
