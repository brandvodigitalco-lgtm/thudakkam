"use client";

import {
  Badge,
  EmptyState,
  ErrorState,
  Icon,
  LoadingBlock,
  Pagination,
  api,
  useApiQuery,
  useErrorMessage,
  useI18n,
  useToast,
} from "@thudakkam/shared/components";
import Link from "next/link";
import { type ReactNode, useEffect, useState } from "react";

import { feetInches } from "./fields";
import type { MemberCard, ProfileChange, Ref } from "./types";

export function fmtDate(iso: string | null | undefined, locale: string): string {
  if (!iso) return "—";
  try {
    return new Intl.DateTimeFormat(locale === "ml" ? "ml-IN" : "en-IN", { dateStyle: "medium" }).format(new Date(iso));
  } catch {
    return iso.slice(0, 10);
  }
}

/** Heights read as people say them here: 5 ft 7 in (170 cm). */
export function useHeight() {
  const { t } = useI18n();
  return (cm: number, withCm = true): string => {
    const text = t("profile.height", feetInches(cm));
    return withCm ? `${text} (${cm} cm)` : text;
  };
}

/** Render a profile value (reference, choice code or plain value) for display. */
export function useDisplayValue() {
  const { t, locale } = useI18n();
  const height = useHeight();
  return (field: string, value: unknown): string => {
    if (value === null || value === undefined || value === "") return "—";
    if (typeof value === "object" && value !== null && "name" in value) return String((value as Ref).name);
    if (Array.isArray(value)) return value.length ? value.map((v) => (typeof v === "object" && v && "name" in v ? (v as Ref).name : typeof v === "string" && t(`profile.opt.${v}`) !== `profile.opt.${v}` ? t(`profile.opt.${v}`) : String(v))).join(", ") : "—";
    // Plain dates (no time) are read as UTC, so nobody sees the day before.
    if (field === "date_of_birth" && typeof value === "string")
      return new Intl.DateTimeFormat(locale === "ml" ? "ml-IN" : "en-IN", { dateStyle: "long", timeZone: "UTC" }).format(new Date(value));
    if (typeof value === "string") {
      const key = `profile.opt.${value}`;
      const label = t(key);
      if (label !== key) return label;
    }
    if (["height_cm", "height_min_cm", "height_max_cm"].includes(field)) return height(Number(value));
    return String(value);
  };
}

const TONES: Record<string, "neutral" | "success" | "warning" | "danger" | "info" | "gold"> = {
  pending: "warning",
  awaiting_candidate: "warning",
  sent: "info",
  received: "gold",
  submitted: "info",
  approved: "success",
  accepted: "success",
  active: "success",
  rejected: "danger",
  declined: "neutral",
  dismissed: "neutral",
  withdrawn: "neutral",
  cancelled: "neutral",
  expired: "neutral",
  discarded: "neutral",
  revoked: "danger",
  left: "neutral",
  conflict: "danger",
  unavailable: "neutral",
  saved: "info",
  shared: "gold",
  removed: "neutral",
  ended: "neutral",
  closed: "neutral",
  failed: "danger",
  draft: "neutral",
  changes_required: "warning",
};

export function StatusBadge({ status }: { status: string }) {
  const { t } = useI18n();
  return <Badge tone={TONES[status] ?? "neutral"}>{t(`family.status.${status}`)}</Badge>;
}

/** Loading / error / empty wrapper for a query. */
export function QueryView<T>({
  query,
  empty,
  emptyMedia,
  children,
}: {
  query: { data?: T; error?: unknown; loading: boolean; reload: () => void };
  empty?: (data: T) => boolean;
  emptyMedia?: ReactNode;
  children: (data: T) => ReactNode;
}) {
  const errorMessage = useErrorMessage();
  if (query.loading && query.data === undefined) return <LoadingBlock />;
  if (query.error) return <ErrorState message={errorMessage(query.error)} onRetry={query.reload} />;
  if (query.data === undefined) return null;
  if (empty?.(query.data)) return <EmptyState media={emptyMedia} />;
  return <>{children(query.data)}</>;
}

/** Reference options (unpaginated, localised by the backend). */
export function useRefList(kind: string | undefined) {
  const query = useApiQuery<Ref[]>(kind ? `/api/backend/reference/${kind}` : null);
  return query.data ?? [];
}

export function PhotoThumb({ photoId, name, size = "md" }: { photoId: string | null; name: string; size?: "md" | "lg" | "tall" }) {
  const box = size === "lg" ? "h-28 w-28" : size === "tall" ? "h-36 w-28" : "h-16 w-16";
  if (!photoId) {
    return (
      <span aria-hidden className={`inline-flex ${box} shrink-0 items-center justify-center rounded-2xl bg-gold-50 text-xl font-semibold text-maroon-900 ring-1 ring-gold-200`}>
        {name.slice(0, 1).toUpperCase() || "?"}
      </span>
    );
  }
  // Streamed through the BFF after a per-request authorisation check on the backend.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={`/api/backend/photos/${photoId}`} alt="" className={`${box} shrink-0 rounded-2xl object-cover object-[50%_20%]`} />;
}

/** What people look for first, always in the same order and place: about them, work, where they
 * live. Only fields the backend returned for this viewer (privacy already applied there). */
export function FactLines({ card, full = false }: { card: MemberCard; full?: boolean }) {
  const show = useDisplayValue();
  const height = useHeight();
  const community = [card.religion?.name, card.community?.name, full ? card.sub_community?.name : null].filter(Boolean).join(", ");
  const lines: [string, string][] = (
    [
      ["user", [card.height_cm ? height(card.height_cm, false) : null, card.marital_status ? show("marital_status", card.marital_status) : null].filter(Boolean).join(" · ")],
      ["flower", [community, full ? card.nakshatra?.name : null, full ? card.mother_tongue?.name : null].filter(Boolean).join(" · ")],
      ["cap", card.education_level ? show("education_level", card.education_level) : ""],
      ["briefcase", card.occupation || ""],
      ["pin", [card.city, card.current_country?.name].filter(Boolean).join(", ")],
    ] as [string, string][]
  ).filter(([, text]) => text);
  return (
    <ul className="space-y-1.5 text-sm text-fg">
      {lines.map(([icon, text]) => (
        <li key={icon} className="flex items-start gap-2">
          <Icon name={icon} className="mt-0.5 h-4 w-4 shrink-0 text-rose-700 dark:text-gold-200" />
          <span className="min-w-0">{text}</span>
        </li>
      ))}
    </ul>
  );
}

/** Member card for lists: a real-sized photo, then the facts, then what you can do. */
export function MemberCardView({ card, href, status, actions, footer }: { card: MemberCard; href?: string; status?: ReactNode; actions?: ReactNode; footer?: ReactNode }) {
  const { t } = useI18n();
  const name = (
    <>
      {card.display_name}
      {card.age ? <span className="font-normal text-muted">, {card.age}</span> : null}
    </>
  );
  return (
    <article className="flex flex-col rounded-3xl border border-line/70 bg-surface p-4 shadow-sm">
      <div className="flex flex-1 gap-4">
        <PhotoThumb photoId={card.primary_photo_id} name={card.display_name} size="tall" />
        <div className="min-w-0 flex-1 space-y-2">
          <div>
            <h3 className="text-lg font-bold leading-tight">{href ? <Link href={href} className="text-fg no-underline hover:underline">{name}</Link> : name}</h3>
            <p className="text-xs text-muted">{card.profile_code}</p>
          </div>
          <FactLines card={card} />
          <div className="flex flex-wrap gap-1.5">
            {card.verified?.identity && <Badge tone="success">{t("me.card.verified")}</Badge>}
            {card.shortlisted && <Badge tone="gold">{t("family.card.shortlisted")}</Badge>}
            {!status && card.latest_interest_status && <StatusBadge status={card.latest_interest_status} />}
            {status}
          </div>
        </div>
      </div>
      {actions && <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-3">{actions}</div>}
      {footer}
    </article>
  );
}

/** Paginated list helper for envelope + meta endpoints. */
export function usePaged<T>(base: string | null) {
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [base]);
  const sep = base?.includes("?") ? "&" : "?";
  const query = useApiQuery<T[]>(base ? `${base}${sep}page=${page}` : null);
  const pager = query.meta ? <Pagination page={query.meta.page} totalPages={query.meta.total_pages} onChange={setPage} /> : null;
  return { query, pager };
}

/** Run a mutation with toast feedback; returns true on success. */
export function useMutation() {
  const { locale, t } = useI18n();
  const toast = useToast();
  const errorMessage = useErrorMessage();
  const [busy, setBusy] = useState<string | null>(null);
  async function run(key: string, path: string, method: "POST" | "PUT" | "PATCH" | "DELETE", body?: unknown, success?: string | null) {
    setBusy(key);
    try {
      const result = await api(path, { method, body, locale });
      // null: the page itself shows that it worked, for example by moving on.
      if (success !== null) toast(success ?? (result.message || t("family.done")));
      return result;
    } catch (error) {
      toast(errorMessage(error), "danger");
      return null;
    } finally {
      setBusy(null);
    }
  }
  return { run, busy };
}

export function ChangeHistory({ endpoint }: { endpoint: string }) {
  const { t, locale } = useI18n();
  const show = useDisplayValue();
  const { query, pager } = usePaged<ProfileChange>(endpoint);
  return (
    <div className="space-y-4">
      <QueryView query={query} empty={(d) => d.length === 0}>
        {(rows) => (
          <ol className="space-y-3">
            {rows.map((c) => (
              <li key={c.id} className="rounded-md border border-line bg-surface p-3">
                <p className="font-medium">
                  {t(`profile.field.${c.field}`)}{" "}
                  <span className="text-sm font-normal text-muted">
                    · {t("family.history.by", { name: c.changed_by })} ({t(`roles.${c.actor_role}`)}) · {fmtDate(c.created_at, locale)}
                  </span>
                </p>
                {c.area !== "photos" && (
                  <p className="text-sm text-muted">
                    {show(c.field, c.old_value)} → <span className="text-fg">{show(c.field, c.new_value)}</span>
                  </p>
                )}
                {c.via_suggestion && <Badge tone="info">{t("family.history.viaSuggestion")}</Badge>}
              </li>
            ))}
          </ol>
        )}
      </QueryView>
      {pager}
    </div>
  );
}

export function BackLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="inline-flex min-h-touch items-center text-link">
      ← {children}
    </Link>
  );
}
