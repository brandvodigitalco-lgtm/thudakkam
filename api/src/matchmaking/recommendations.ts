/**
 * Recommended profiles (port of backend/matchmaking/recommendations.py; PRD §12, D-10).
 * Candidates come only from `eligibleProfilesFor` (mutual eligibility, privacy, blocks,
 * moderation); admins configure only the ranking. Results carry reasons, never a numeric score.
 */
import type { Language } from "../core/i18n.js";
import { getSetting } from "../core/settings.js";
import { pool, query } from "../db/pool.js";
import { cardsWithFlags } from "./cards.js";
import { explain } from "./compatibility.js";
import { eligibleProfilesFor, ensureCanDiscover, type Subject } from "./eligibility.js";

const SIGNALS = ["preferences", "completeness", "verified", "activity", "photo"] as const;
const REASON_FOR = {
  preferences: "matches_your_preferences",
  verified: "identity_verified",
  activity: "recently_active",
  completeness: "complete_profile",
  photo: "has_photo",
} as const;

export async function excludedIds(viewerId: string): Promise<Set<string>> {
  const rows = await query<{ a: string; b: string }>(
    pool,
    `SELECT from_profile_id AS a, to_profile_id AS b FROM interest_requests WHERE from_profile_id = $1 OR to_profile_id = $1
     UNION ALL SELECT profile_a_id, profile_b_id FROM match_connections WHERE profile_a_id = $1 OR profile_b_id = $1
     UNION ALL SELECT profile_id, profile_id FROM shortlists WHERE owner_profile_id = $1`,
    [viewerId],
  );
  const ids = new Set(rows.flatMap((r) => [r.a, r.b]));
  ids.delete(viewerId);
  return ids;
}

export async function recommend(viewer: Subject, lang: Language): Promise<Record<string, unknown>[]> {
  const prefs = await ensureCanDiscover(viewer);
  const minComplete = await getSetting("recommendations.min_completeness");
  const excluded = await excludedIds(viewer.id);
  const candidates = (await eligibleProfilesFor(viewer, (sql) => sql.and(`p.completeness_pct >= ${sql.param(minComplete)}`))).filter((p) => !excluded.has(p.id));
  if (!candidates.length) return [];

  const weights = Object.fromEntries(await Promise.all(SIGNALS.map(async (s) => [s, await getSetting(`recommendations.weight_${s}`)]))) as Record<(typeof SIGNALS)[number], number>;
  const freshAfter = Date.now() - (await getSetting("recommendations.freshness_days")) * 86_400_000;
  const owners = candidates.map((p) => p.owner_user_id).filter(Boolean) as string[];
  const verified = new Set(
    (await query<{ user_id: string }>(pool, "SELECT DISTINCT user_id FROM verification_cases WHERE user_id = ANY($1::uuid[]) AND status = 'approved'", [owners])).map((r) => r.user_id),
  );
  const photos = new Set(
    (
      await query<{ profile_id: string }>(pool, "SELECT profile_id FROM profile_photos WHERE profile_id = ANY($1::uuid[]) AND moderation_status = 'approved' AND is_primary", [
        candidates.map((p) => p.id),
      ])
    ).map((r) => r.profile_id),
  );
  const cards = await cardsWithFlags(viewer.id, candidates.map((p) => p.id), lang);

  const scored = candidates.map((profile, index) => {
    const card = cards[index]!;
    const compat = explain(prefs, card);
    const soft = compat.criteria.filter((c) => !c.hard && (c.status === "match" || c.status === "no_match"));
    const values = {
      preferences: soft.length ? soft.filter((c) => c.status === "match").length / soft.length : 0.5,
      completeness: (profile.completeness_pct ?? 0) / 100,
      verified: profile.owner_user_id && verified.has(profile.owner_user_id) ? 1 : 0,
      activity: profile.last_login && profile.last_login.getTime() >= freshAfter ? 1 : 0,
      photo: photos.has(profile.id) ? 1 : 0,
    };
    const score = SIGNALS.reduce((sum, s) => sum + weights[s] * values[s], 0);
    const reasons = SIGNALS.filter(
      (s) => weights[s] > 0 && (s === "preferences" || s === "completeness" ? values[s] >= 0.8 : values[s] === 1) && (s !== "preferences" || soft.length > 0),
    )
      // Never say "has a photo" when this viewer can't see it.
      .filter((s) => s !== "photo" || Boolean(card.primary_photo_id))
      .map((s) => REASON_FOR[s]);
    card.compatibility = compat;
    card.reasons = reasons;
    return { score, at: (profile.approved_at ?? profile.created_at).getTime(), id: profile.id, card };
  });
  scored.sort((x, y) => y.score - x.score || y.at - x.at || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
  return scored.slice(0, await getSetting("recommendations.daily_count")).map((s) => s.card);
}
