/**
 * Output shapes for plans and subscriptions (port of plan_data / subscription_data in
 * backend/subscriptions/serializers.py). Billing actions come with the billing port.
 */
import { one, pool, query } from "../db/pool.js";
import type { Audience } from "./entitlements.js";

const FEATURES: { code: string; audience: Audience; kind: "limit" | "flag"; window?: string }[] = [
  { code: "max_clients", audience: "broker", kind: "limit", window: "total" },
  { code: "daily_profile_views", audience: "broker", kind: "limit", window: "day" },
  { code: "monthly_suggestions", audience: "broker", kind: "limit", window: "month" },
  { code: "daily_interests", audience: "individual", kind: "limit", window: "day" },
  { code: "max_shortlist", audience: "individual", kind: "limit", window: "total" },
  { code: "advanced_search", audience: "individual", kind: "flag" },
];

export interface PriceRow {
  id: string;
  period_months: number;
  amount: string;
  currency: string;
  market: string;
  is_active: boolean;
  is_placeholder: boolean;
}

const priceData = (p: PriceRow) => ({
  id: p.id,
  period_months: p.period_months,
  amount: String(p.amount),
  currency: p.currency,
  market: p.market,
  is_active: p.is_active,
  is_placeholder: p.is_placeholder,
});

/** A plan with its prices: active ones (default), all of them, or the given list. */
export async function planData(planId: string, allPrices = false, given?: PriceRow[]): Promise<Record<string, unknown>> {
  const plan = (await one<Record<string, unknown>>(pool, "SELECT * FROM plans WHERE id = $1", [planId]))!;
  const prices =
    given ??
    (await query<PriceRow>(
      pool,
      `SELECT id, period_months, amount::text AS amount, currency, market, is_active, is_placeholder FROM plan_prices WHERE plan_id = $1${allPrices ? "" : " AND is_active"} ORDER BY period_months, id`,
      [planId],
    ));
  const features = FEATURES.filter((f) => f.audience === plan.audience);
  const data: Record<string, unknown> = {
    id: plan.id,
    code: plan.code,
    audience: plan.audience,
    name_en: plan.name_en,
    name_ml: plan.name_ml,
    description_en: plan.description_en,
    description_ml: plan.description_ml,
    is_free: plan.is_free,
    is_active: plan.is_active,
    is_archived: plan.is_archived,
    sort_order: plan.sort_order,
    features: features.map((f) => ({ code: f.code, kind: f.kind, window: f.window ?? "", value: plan[f.code] })),
    prices: prices.map(priceData),
  };
  for (const f of features) data[f.code] = plan[f.code];
  return data;
}

const SUBSCRIPTION_SELECT = `SELECT s.id, pl.code AS plan_code, pl.name_en, pl.name_ml, s.status, s.source, s.started_at, s.current_period_end, s.scheduled_for, s.grace_until,
            s.cancel_at_period_end, s.price_id, s.ended_at, s.end_reason
       FROM subscriptions s JOIN plans pl ON pl.id = s.plan_id`;

type SubscriptionRow = Record<string, unknown> & { price_id: string | null };

async function subscriptionData(sub: SubscriptionRow): Promise<Record<string, unknown>> {
  const price = sub.price_id
    ? await one<PriceRow>(pool, "SELECT id, period_months, amount::text AS amount, currency, market, is_active, is_placeholder FROM plan_prices WHERE id = $1", [sub.price_id])
    : undefined;
  return {
    id: sub.id,
    plan_code: sub.plan_code,
    plan: { code: sub.plan_code, name_en: sub.name_en, name_ml: sub.name_ml },
    status: sub.status,
    source: sub.source,
    started_at: sub.started_at,
    current_period_end: sub.current_period_end,
    scheduled_for: sub.scheduled_for,
    grace_until: sub.grace_until,
    cancel_at_period_end: sub.cancel_at_period_end,
    price: price ? priceData(price) : null,
    ended_at: sub.ended_at,
    end_reason: sub.end_reason,
  };
}

/** The user's current (active or past-due) subscription for the audience, or null. */
export async function currentSubscriptionData(userId: string, audience: Audience): Promise<Record<string, unknown> | null> {
  const sub = await one<SubscriptionRow>(
    pool,
    `${SUBSCRIPTION_SELECT}
      WHERE s.user_id = $1 AND pl.audience = $2 AND s.status IN ('active', 'past_due')
      ORDER BY s.created_at DESC LIMIT 1`,
    [userId, audience],
  );
  return sub ? subscriptionData(sub) : null;
}

/** The user's most recent subscriptions of any status, newest first. */
export async function recentSubscriptionsData(userId: string, limit = 10): Promise<Record<string, unknown>[]> {
  const rows = await query<SubscriptionRow>(pool, `${SUBSCRIPTION_SELECT} WHERE s.user_id = $1 ORDER BY s.created_at DESC, s.id LIMIT ${Number(limit)}`, [userId]);
  return Promise.all(rows.map(subscriptionData));
}

export async function subscriptionDataById(id: string | null | undefined): Promise<Record<string, unknown> | null> {
  if (!id) return null;
  const sub = await one<SubscriptionRow>(pool, `${SUBSCRIPTION_SELECT} WHERE s.id = $1`, [id]);
  return sub ? subscriptionData(sub) : null;
}

/** Rendered subscriptions for a page of ids, in the given order. */
export async function subscriptionsData(ids: string[]): Promise<Record<string, unknown>[]> {
  if (!ids.length) return [];
  const rows = await query<SubscriptionRow>(pool, `${SUBSCRIPTION_SELECT} WHERE s.id = ANY($1::uuid[])`, [ids]);
  const byId = new Map(rows.map((r) => [r.id as string, r]));
  return Promise.all(ids.map((id) => subscriptionData(byId.get(id)!)));
}
