/**
 * Plan entitlements (port of backend/subscriptions/entitlements.py). Entitlements come only from
 * the server: the effective plan is the user's current subscription for that audience, else the
 * free plan. A NULL limit means "no limit". Plans never widen privacy, only counts and filters.
 * Due lifecycle transitions are applied (sync) before the plan is read, and a subscription
 * whose paid period has ended never counts, even between syncs: never more access.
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
  const { sync } = await import("./services.js");
  await sync(userId);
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

const FEATURE_LIST: { code: keyof Plan; audience: Audience; kind: "limit" | "flag"; window: string }[] = [
  { code: "max_clients", audience: "broker", kind: "limit", window: "total" },
  { code: "daily_profile_views", audience: "broker", kind: "limit", window: "day" },
  { code: "monthly_suggestions", audience: "broker", kind: "limit", window: "month" },
  { code: "daily_interests", audience: "individual", kind: "limit", window: "day" },
  { code: "max_shortlist", audience: "individual", kind: "limit", window: "total" },
  { code: "advanced_search", audience: "individual", kind: "flag", window: "" },
];

async function usageFor(userId: string, audience: Audience): Promise<Record<string, number>> {
  if (audience === "broker") {
    const { usage } = await import("../brokers/services.js");
    const u = await usage(userId);
    return { max_clients: u.active_clients + u.pending_invitations, daily_profile_views: u.profile_views_today, monthly_suggestions: u.suggestions_this_month };
  }
  const profile = await one<{ id: string }>(pool, "SELECT id FROM candidate_profiles WHERE owner_user_id = $1", [userId]);
  if (!profile) return { daily_interests: 0, max_shortlist: 0 };
  const shortlist = (await one<{ n: number }>(pool, "SELECT count(*)::int AS n FROM shortlists WHERE owner_profile_id = $1", [profile.id]))!.n;
  return { daily_interests: await interestsSentLastDay(profile.id), max_shortlist: shortlist };
}

/** What the plan gives and how much is used: the same numbers the checks use. */
export async function summary(userId: string, audience: Audience, plan: Plan | null): Promise<Record<string, unknown>[]> {
  const used = plan ? await usageFor(userId, audience) : {};
  return FEATURE_LIST.filter((f) => f.audience === audience).map((f) =>
    f.kind === "flag"
      ? { code: f.code, kind: "flag", included: Boolean(plan && plan[f.code]) }
      : { code: f.code, kind: "limit", window: f.window, limit: plan ? plan[f.code] : 0, used: used[f.code] ?? 0 },
  );
}
