/**
 * Plan entitlements (port of backend/subscriptions/entitlements.py). Entitlements come only from
 * the server: the effective plan is the user's current subscription for that audience, else the
 * free plan. A NULL limit means "no limit". Plans never widen privacy, only counts and filters.
 *
 * Until the billing port lands, a subscription whose paid period has ended counts as ended here
 * (Django's scheduled `sync` would have moved it to past_due or expired): never more access.
 */
import { AppError, forbidden } from "../core/errors.js";
import { getSetting } from "../core/settings.js";
import { one, pool } from "../db/pool.js";

export type Audience = "individual" | "broker";

export interface Plan {
  id: string;
  code: string;
  audience: Audience;
  is_free: boolean;
  max_clients: number | null;
  daily_profile_views: number | null;
  monthly_suggestions: number | null;
  daily_interests: number | null;
  max_shortlist: number | null;
  advanced_search: boolean;
}

export const ADVANCED_SEARCH_FILTERS = ["community", "sub_community", "nakshatra", "rashi"] as const;

const PLAN_COLUMNS = "pl.id, pl.code, pl.audience, pl.is_free, pl.max_clients, pl.daily_profile_views, pl.monthly_suggestions, pl.daily_interests, pl.max_shortlist, pl.advanced_search";

export async function freePlan(audience: Audience): Promise<Plan | null> {
  return (await one<Plan>(pool, `SELECT ${PLAN_COLUMNS} FROM plans pl WHERE pl.audience = $1 AND pl.is_free AND pl.is_active ORDER BY pl.sort_order LIMIT 1`, [audience])) ?? null;
}

export async function effectivePlan(userId: string, audience: Audience): Promise<Plan | null> {
  const current = await one<Plan>(
    pool,
    `SELECT ${PLAN_COLUMNS} FROM subscriptions s JOIN plans pl ON pl.id = s.plan_id
      WHERE s.user_id = $1 AND pl.audience = $2
        AND ((s.status = 'active' AND (s.current_period_end IS NULL OR s.current_period_end > now()))
          OR (s.status = 'past_due' AND s.grace_until > now()))
      ORDER BY s.created_at DESC LIMIT 1`,
    [userId, audience],
  );
  return current ?? (await freePlan(audience));
}

export async function planForProfile(ownerUserId: string | null): Promise<Plan | null> {
  return ownerUserId ? effectivePlan(ownerUserId, "individual") : freePlan("individual");
}

export function checkLimit(plan: Plan, code: "max_clients" | "daily_profile_views" | "monthly_suggestions" | "daily_interests" | "max_shortlist", used: number, adding = 1): void {
  const limit = plan[code];
  if (limit !== null && used + adding > limit) {
    throw new AppError("Your plan limit has been reached. Upgrade your plan or free up capacity.", "plan_limit_reached", 403, { limit: code, allowed: limit, used });
  }
}

export function requirePlanFeature(plan: Plan | null, code: "advanced_search"): void {
  if (!plan || !plan[code]) throw forbidden("This feature is not included in your plan.", "feature_not_in_plan");
}

/** Advanced search filters need the `advanced_search` feature (all filters open when no plans exist). */
export async function checkSearchFilters(ownerUserId: string | null, params: Record<string, unknown>): Promise<void> {
  if (!ADVANCED_SEARCH_FILTERS.some((key) => params[key])) return;
  const plan = await planForProfile(ownerUserId);
  if (!plan) return;
  if (!plan.advanced_search) {
    throw new AppError("This feature is not included in your plan.", "feature_not_in_plan", 403, { feature: "advanced_search" });
  }
}

export async function checkShortlistCapacity(profileId: string, ownerUserId: string | null): Promise<void> {
  const plan = await planForProfile(ownerUserId);
  if (!plan) return;
  const used = (await one<{ n: number }>(pool, "SELECT count(*)::int AS n FROM shortlists WHERE owner_profile_id = $1", [profileId]))!.n;
  checkLimit(plan, "max_shortlist", used);
}

export async function interestsSentLastDay(profileId: string): Promise<number> {
  return (await one<{ n: number }>(pool, "SELECT count(*)::int AS n FROM interest_requests WHERE from_profile_id = $1 AND sent_at >= now() - interval '1 day'", [profileId]))!.n;
}

/** Interests a candidate may send per day: their plan's limit, else the platform setting. */
export async function dailyInterestLimit(ownerUserId: string | null): Promise<number | null> {
  const plan = await planForProfile(ownerUserId);
  return plan ? plan.daily_interests : getSetting("interests.daily_limit");
}
