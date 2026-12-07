"use client";

/* Photo-first member card for discovery grids. It shows only what the backend returned for this
 * viewer: the photo appears only when the member's photo privacy allows it, and the verified
 * badge only when the backend itself says so (the "identity_verified" recommendation reason).
 * Member cards never carry contact details or verification documents. */

import { Badge, useI18n } from "@thudakkam/shared/components";
import Link from "next/link";
import type { ReactNode } from "react";

import { StatusBadge, useDisplayValue } from "./common";
import type { MemberCard } from "./types";

export function ProfilePhotoCard({ card, href, actions }: { card: MemberCard; href: string; actions?: ReactNode }) {
  const { t } = useI18n();
  const show = useDisplayValue();
  const verified = card.reasons?.includes("identity_verified") ?? false;
  const otherReasons = (card.reasons ?? []).filter((r) => r !== "identity_verified");
  const place = [card.city, card.current_country?.name].filter(Boolean).join(", ");
  const facts = [
    card.height_cm ? `${card.height_cm} cm` : null,
    card.marital_status ? show("marital_status", card.marital_status) : null,
    card.education_level ? show("education_level", card.education_level) : null,
    card.occupation || null,
    card.religion?.name ?? null,
    card.community?.name ?? null,
    card.mother_tongue?.name ?? null,
  ].filter(Boolean);
  const compat = card.compatibility;
  return (
    <article className="flex flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-sm transition-shadow hover:shadow-md">
      <div className="relative aspect-[4/5] bg-gradient-to-br from-navy-900 to-blue-700">
        {card.primary_photo_id ? (
          // Streamed through the BFF after a per-request authorisation check on the backend.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={`/api/backend/photos/${card.primary_photo_id}`} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" />
        ) : (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-gold-200">
            <span aria-hidden className="font-serif text-6xl">
              {card.display_name.slice(0, 1).toUpperCase() || "?"}
            </span>
            <span className="text-sm text-white/80">{t("me.card.noPhoto")}</span>
          </div>
        )}
        <div className="absolute left-3 right-3 top-3 flex flex-wrap justify-between gap-2">
          {verified ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-gold-400 px-2.5 py-0.5 text-sm font-semibold text-navy-900 shadow">
              <svg aria-hidden viewBox="0 0 20 20" className="h-4 w-4" fill="currentColor">
                <path d="M10 1.5 3 4.5v5c0 4.2 2.9 7.9 7 9 4.1-1.1 7-4.8 7-9v-5l-7-3Zm-1.2 12.1L5.6 10.4l1.2-1.2 2 2 4.4-4.4 1.2 1.2-5.6 5.6Z" />
              </svg>
              {t("me.card.verified")}
            </span>
          ) : (
            <span />
          )}
          {card.shortlisted && (
            <span className="rounded-full bg-white/90 px-2.5 py-0.5 text-sm font-medium text-navy-900 shadow">{t("family.card.shortlisted")}</span>
          )}
        </div>
        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/40 to-transparent px-4 pb-3 pt-12 text-white">
          <h3 className="text-lg font-semibold leading-tight">
            <Link href={href} className="text-white hover:underline after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-4 focus-visible:after:ring-inset focus-visible:after:ring-gold-400">
              {card.display_name}
              {card.age ? <span className="font-normal">, {card.age}</span> : null}
            </Link>
          </h3>
          {place && <p className="text-sm text-white/85">{place}</p>}
        </div>
      </div>
      <div className="flex flex-1 flex-col gap-3 p-4">
        <p className="text-xs text-muted">{card.profile_code}</p>
        {facts.length > 0 && <p className="text-sm">{facts.join(" · ")}</p>}
        {compat && compat.considered > 0 && (
          <p className="text-sm font-medium text-navy-900 dark:text-gold-200">{t("me.card.matches", { matched: compat.matched, considered: compat.considered })}</p>
        )}
        {(otherReasons.length > 0 || card.latest_interest_status) && (
          <div className="flex flex-wrap gap-2">
            {otherReasons.map((r) => (
              <Badge key={r} tone="info">
                {t(`me.card.reason.${r}`)}
              </Badge>
            ))}
            {card.latest_interest_status && <StatusBadge status={card.latest_interest_status} />}
          </div>
        )}
        {actions && <div className="relative z-10 mt-auto flex flex-wrap gap-2 border-t border-line pt-3">{actions}</div>}
      </div>
    </article>
  );
}

/** Responsive grid for photo cards: one column on phones, up to three on desktop. */
export function PhotoCardGrid({ children }: { children: ReactNode }) {
  return <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">{children}</div>;
}
