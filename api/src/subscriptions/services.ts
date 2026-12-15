/**
 * Subscription lifecycle (port of backend/subscriptions/services.py).
 *
 * - The effective plan is the user's current subscription (active, or past_due inside a grace
 *   period) when its plan is for the requested audience; otherwise the audience's free plan.
 * - `sync` applies due transitions on read and from the billing cron job, so a lapsed paid plan
 *   stops giving access on the very next request even if the job has not run.
 * - A subscription becomes active only through `activatePaid` (after a verified, amount-matched
 *   provider event) or an audited admin grant. Never from a client.
 * - Grace period and plan-change timing are platform settings. There is no proration.
 */
import type { FastifyRequest } from "fastify";

import { audit } from "../core/audit.js";
import { AppError, conflict } from "../core/errors.js";
import { getSetting } from "../core/settings.js";
import { one, pool, query, transaction, type Db } from "../db/pool.js";
import { notify } from "../notifications/notify.js";
import type { Audience } from "./entitlements.js";

export const SUB = "subscriptions.subscription";
export const CURRENT = ["active", "past_due"];

export interface SubRow {
  id: string;
  user_id: string;
  plan_id: string;
  price_id: string | null;
  status: string;
  source: string;
  started_at: Date | null;
  current_period_end: Date | null;
  scheduled_for: Date | null;
  grace_until: Date | null;
  cancel_at_period_end: boolean;
  plan_code: string;
  plan_name_en: string;
  plan_audience: Audience;
  plan_is_free: boolean;
  plan_is_archived: boolean;
  period_months: number | null;
}

export const SUB_SELECT = `SELECT s.id, s.user_id, s.plan_id, s.price_id, s.status, s.source, s.started_at, s.current_period_end, s.scheduled_for, s.grace_until,
       s.cancel_at_period_end, pl.code AS plan_code, pl.name_en AS plan_name_en, pl.audience AS plan_audience, pl.is_free AS plan_is_free,
       pl.is_archived AS plan_is_archived, pp.period_months
  FROM subscriptions s JOIN plans pl ON pl.id = s.plan_id LEFT JOIN plan_prices pp ON pp.id = s.price_id`;

/** Calendar months later, clamped to the month's last day (UTC, like the Django version). */
export function addMonths(date: Date, months: number): Date {
  const monthIndex = date.getUTCMonth() + months;
  const year = date.getUTCFullYear() + Math.floor(monthIndex / 12);
  const month = ((monthIndex % 12) + 12) % 12;
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return new Date(Date.UTC(year, month, Math.min(date.getUTCDate(), lastDay), date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds(), date.getUTCMilliseconds()));
}

const DAY = 86_400_000;
/** A date as YYYY-MM-DD in India time (the display time zone). */
export function localDate(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

export const billingPath = (audience: string) => (audience === "broker" ? "/dashboard/plan" : "/candidate/subscription");

async function notifySub(db: Db, sub: Pick<SubRow, "user_id" | "plan_name_en" | "plan_audience">, kind: string, params: Record<string, unknown> = {}): Promise<void> {
  await notify(db, sub.user_id, `subscription.${kind}`, `subscription.${kind}.title`, `subscription.${kind}.body`, {
    params: { plan: sub.plan_name_en, ...params },
    data: { path: billingPath(sub.plan_audience) },
  });
}

async function endSub(db: Db, sub: SubRow, status: string, reason: string, at: Date | null, actorId: string | null = null, request: FastifyRequest | null = null): Promise<void> {
  await query(db, "UPDATE subscriptions SET status = $2, ended_at = $3, end_reason = $4, updated_at = now() WHERE id = $1", [sub.id, status, at ?? new Date(), reason]);
  await audit(db, "subscription.ended", { actorId, targetType: SUB, targetId: sub.id, after: { status, plan: sub.plan_code, reason } }, request);
}

// ------------------------------------------------------------------ lifecycle sync

async function isDue(userId: string | null, now: Date): Promise<boolean> {
  const scope = userId ? "AND s.user_id = $2" : "";
  const params = userId ? [now, userId] : [now];
  const row = await one<{ due: boolean }>(
    pool,
    `SELECT EXISTS (
       SELECT 1 FROM subscriptions s WHERE (
            (s.status = 'active' AND s.current_period_end IS NOT NULL AND s.current_period_end <= $1)
         OR (s.status = 'past_due' AND s.grace_until <= $1)
         OR (s.status = 'scheduled' AND s.scheduled_for <= $1)
         OR (s.status = 'scheduled' AND NOT EXISTS (SELECT 1 FROM subscriptions c WHERE c.user_id = s.user_id AND c.status IN ('active', 'past_due')))
       ) ${scope}) AS due`,
    params,
  );
  return Boolean(row?.due);
}

/**
 * Apply due transitions: period end → past_due/expired/cancelled, grace end → expired, scheduled
 * change → active. Idempotent and safe to run concurrently (row locks; Postgres re-checks the
 * WHERE clause after waiting for a lock).
 */
export async function sync(userId: string | null = null, now = new Date()): Promise<number> {
  if (!(await isDue(userId, now))) return 0;
  const graceDays = await getSetting("billing.grace_period_days");
  const scope = userId ? "AND s.user_id = $2" : "";
  const params = userId ? [now, userId] : [now];
  return transaction(async (db) => {
    let changed = 0;
    const ending = await query<SubRow>(db, `${SUB_SELECT} WHERE s.status = 'active' AND s.current_period_end IS NOT NULL AND s.current_period_end <= $1 ${scope} ORDER BY s.id FOR UPDATE OF s`, params);
    for (const sub of ending) {
      const successor = await one(db, "SELECT 1 FROM subscriptions WHERE user_id = $1 AND status = 'scheduled'", [sub.user_id]);
      if (sub.cancel_at_period_end || successor) {
        await endSub(db, sub, "cancelled", "cancelled_at_period_end", sub.current_period_end);
        if (!successor) await notifySub(db, sub, "ended");
      } else if (graceDays && sub.source === "payment") {
        const graceUntil = new Date(sub.current_period_end!.getTime() + graceDays * DAY);
        await query(db, "UPDATE subscriptions SET status = 'past_due', grace_until = $2, updated_at = now() WHERE id = $1", [sub.id, graceUntil]);
        await audit(db, "subscription.past_due", { targetType: SUB, targetId: sub.id, after: { grace_until: graceUntil.toISOString() } });
        await notifySub(db, sub, "past_due", { date: localDate(graceUntil) });
      } else {
        await endSub(db, sub, "expired", "period_ended", sub.current_period_end);
        await notifySub(db, sub, "ended");
      }
      changed += 1;
    }
    for (const sub of await query<SubRow>(db, `${SUB_SELECT} WHERE s.status = 'past_due' AND s.grace_until <= $1 ${scope} ORDER BY s.id FOR UPDATE OF s`, params)) {
      await endSub(db, sub, "expired", "grace_period_ended", sub.grace_until);
      await notifySub(db, sub, "ended");
      changed += 1;
    }
    for (const sub of await query<SubRow>(db, `${SUB_SELECT} WHERE s.status = 'scheduled' ${userId ? "AND s.user_id = $1" : ""} ORDER BY s.id FOR UPDATE OF s`, userId ? [userId] : [])) {
      const running = await one(db, "SELECT 1 FROM subscriptions WHERE user_id = $1 AND status IN ('active', 'past_due')", [sub.user_id]);
      if (running) continue; // the current plan is still running (e.g. extended by an admin)
      // Starts at the scheduled time, or now if the current plan ended early.
      const start = sub.scheduled_for && sub.scheduled_for < now ? sub.scheduled_for : now;
      const end = addMonths(start, sub.period_months ?? 1);
      await query(db, "UPDATE subscriptions SET status = 'active', started_at = $2, current_period_end = $3, updated_at = now() WHERE id = $1", [sub.id, start, end]);
      await audit(db, "subscription.activated", { targetType: SUB, targetId: sub.id, after: { plan: sub.plan_code, scheduled: true } });
      changed += 1;
    }
    return changed;
  });
}

// ------------------------------------------------------------------ reads

export async function currentSubscription(userId: string, db: Db = pool): Promise<SubRow | null> {
  if (db === pool) await sync(userId);
  return (await one<SubRow>(db, `${SUB_SELECT} WHERE s.user_id = $1 AND s.status IN ('active', 'past_due') LIMIT 1`, [userId])) ?? null;
}

export async function scheduledSubscription(userId: string): Promise<SubRow | null> {
  return (await one<SubRow>(pool, `${SUB_SELECT} WHERE s.user_id = $1 AND s.status = 'scheduled' LIMIT 1`, [userId])) ?? null;
}

// ------------------------------------------------------------------ member actions

/** Stop the paid plan at the end of the period. Paid time is not refunded automatically. */
export async function cancelAtPeriodEnd(userId: string, request: FastifyRequest): Promise<string> {
  return transaction(async (db) => {
    const sub = await one<SubRow>(db, `${SUB_SELECT} WHERE s.user_id = $1 AND s.status IN ('active', 'past_due') LIMIT 1 FOR UPDATE OF s`, [userId]);
    if (!sub || !sub.current_period_end) throw new AppError("There is no paid plan to cancel.", "nothing_to_cancel");
    if (!sub.cancel_at_period_end) {
      await query(db, "UPDATE subscriptions SET cancel_at_period_end = true, updated_at = now() WHERE id = $1", [sub.id]);
      await audit(db, "subscription.cancel_requested", { actorId: userId, targetType: SUB, targetId: sub.id }, request);
    }
    return sub.id;
  });
}

export async function resume(userId: string, request: FastifyRequest): Promise<string> {
  return transaction(async (db) => {
    const sub = await one<SubRow>(db, `${SUB_SELECT} WHERE s.user_id = $1 AND s.status = 'active' LIMIT 1 FOR UPDATE OF s`, [userId]);
    if (!sub || !sub.cancel_at_period_end) throw new AppError("There is no cancellation to undo.", "nothing_to_resume");
    if (await one(db, "SELECT 1 FROM subscriptions WHERE user_id = $1 AND status = 'scheduled'", [userId])) {
      throw conflict("A plan change is scheduled to start when this plan ends.", "plan_change_scheduled");
    }
    await query(db, "UPDATE subscriptions SET cancel_at_period_end = false, updated_at = now() WHERE id = $1", [sub.id]);
    await audit(db, "subscription.cancel_undone", { actorId: userId, targetType: SUB, targetId: sub.id }, request);
    return sub.id;
  });
}

/** What buying `plan` would be for this user: new, renewal or change. Throws when not allowed now. */
export async function checkoutKind(userId: string, plan: { id: string; audience: string }): Promise<"new" | "renewal" | "change"> {
  const current = await currentSubscription(userId);
  if (current && current.plan_audience !== plan.audience) throw conflict("Your account already has a plan of another type.", "other_audience_subscription");
  if (await one(pool, "SELECT 1 FROM subscriptions WHERE user_id = $1 AND status = 'scheduled'", [userId])) {
    throw conflict("A plan change is already scheduled. You can buy again after it starts.", "plan_change_scheduled");
  }
  if (!current) return "new";
  return current.plan_id === plan.id ? "renewal" : "change";
}

/** What happens on purchase, shown to the member before checkout. */
export async function changeTerms(userId: string, planId: string): Promise<Record<string, unknown>> {
  const sub = await one<SubRow>(pool, `${SUB_SELECT} WHERE s.user_id = $1 AND s.status IN ('active', 'past_due') LIMIT 1`, [userId]);
  const timing = await getSetting("billing.plan_change_timing");
  if (!sub || !sub.current_period_end) return { kind: "new", starts: "now" };
  if (sub.plan_id === planId) return { kind: "renewal", starts: "after_current", current_period_end: sub.current_period_end };
  if (timing === "end_of_period" && sub.current_period_end > new Date()) return { kind: "change", starts: "after_current", current_period_end: sub.current_period_end };
  return { kind: "change", starts: "now", forfeits_until: sub.current_period_end };
}

// ------------------------------------------------------------------ activation (payments only)

/**
 * Called only after a verified, amount-matched provider event, inside its transaction.
 * Renewing the same plan extends from the end of the current period. Changing plan follows
 * `billing.plan_change_timing`: end_of_period schedules the new plan; immediate replaces now.
 */
export async function activatePaid(db: Db, subscriptionId: string, now = new Date()): Promise<SubRow> {
  const sub = (await one<SubRow>(db, `${SUB_SELECT} WHERE s.id = $1 FOR UPDATE OF s`, [subscriptionId]))!;
  if (sub.status !== "pending") return sub;
  const current = await one<SubRow>(db, `${SUB_SELECT} WHERE s.user_id = $1 AND s.status IN ('active', 'past_due') AND s.id <> $2 LIMIT 1 FOR UPDATE OF s`, [sub.user_id, sub.id]);
  let start = now;
  if (current) {
    const liveEnd = current.current_period_end && current.current_period_end > now ? current.current_period_end : null;
    if (current.plan_id === sub.plan_id) {
      start = liveEnd ?? now;
      await endSub(db, current, "cancelled", "renewed", now);
    } else if (liveEnd && (await getSetting("billing.plan_change_timing")) === "end_of_period") {
      await query(db, "UPDATE subscriptions SET status = 'scheduled', scheduled_for = $2, updated_at = now() WHERE id = $1", [sub.id, liveEnd]);
      await query(db, "UPDATE subscriptions SET cancel_at_period_end = true, updated_at = now() WHERE id = $1", [current.id]);
      await audit(db, "subscription.scheduled", { targetType: SUB, targetId: sub.id, after: { plan: sub.plan_code, starts: liveEnd.toISOString() } });
      await notifySub(db, sub, "scheduled", { date: localDate(liveEnd) });
      return (await one<SubRow>(db, `${SUB_SELECT} WHERE s.id = $1`, [sub.id]))!;
    } else {
      await endSub(db, current, "cancelled", "replaced", now);
    }
  }
  const end = addMonths(start, sub.period_months ?? 1);
  await query(db, "UPDATE subscriptions SET status = 'active', started_at = $2, current_period_end = $3, updated_at = now() WHERE id = $1", [sub.id, now, end]);
  await audit(db, "subscription.activated", { targetType: SUB, targetId: sub.id, after: { plan: sub.plan_code, until: end.toISOString() } });
  return (await one<SubRow>(db, `${SUB_SELECT} WHERE s.id = $1`, [sub.id]))!;
}

/** A fully refunded payment ends the subscription it paid for (when billing.refund_revokes_access). */
export async function endForRefund(db: Db, subscriptionId: string): Promise<void> {
  const sub = (await one<SubRow>(db, `${SUB_SELECT} WHERE s.id = $1 FOR UPDATE OF s`, [subscriptionId]))!;
  if ([...CURRENT, "scheduled"].includes(sub.status)) {
    await endSub(db, sub, "refunded", "refunded", null);
    await notifySub(db, sub, "ended");
  }
}

// ------------------------------------------------------------------ admin adjustments

export type AdjustAction = "extend" | "end_now" | "grant" | "cancel_at_period_end" | "resume";

/** Manual adjustment by a finance admin: needs a reason, is audited and notifies the member. No money moves. */
export async function adminAdjust(
  userId: string,
  action: AdjustAction,
  opts: { actorId: string; reason: string; days?: number; plan?: { id: string; code: string; audience: string; is_free: boolean; is_archived: boolean } | null; months?: number },
  request: FastifyRequest,
): Promise<string> {
  await sync(userId);
  return transaction(async (db) => {
    const current = await one<SubRow>(db, `${SUB_SELECT} WHERE s.user_id = $1 AND s.status IN ('active', 'past_due') LIMIT 1 FOR UPDATE OF s`, [userId]);
    const before = current
      ? { plan: current.plan_code, status: current.status, current_period_end: current.current_period_end?.toISOString() ?? null, cancel_at_period_end: current.cancel_at_period_end }
      : null;
    let subId: string;
    if (action === "grant") {
      const plan = opts.plan;
      if (!plan || plan.is_free || plan.is_archived) throw new AppError("Choose a paid plan to grant.", "invalid_plan");
      if (current && current.plan_audience !== plan.audience) throw conflict("This account has a plan of another type.", "other_audience_subscription");
      if (current) await endSub(db, current, "cancelled", "replaced_by_admin", null, opts.actorId, request);
      const now = new Date();
      const row = await one<{ id: string }>(
        db,
        `INSERT INTO subscriptions (id, created_at, updated_at, status, source, started_at, current_period_end, scheduled_for, grace_until,
           cancel_at_period_end, renewal_reminder_sent_at, ended_at, end_reason, plan_id, price_id, user_id)
         VALUES (gen_random_uuid(), now(), now(), 'active', 'admin_grant', $1, $2, NULL, NULL, false, NULL, NULL, '', $3, NULL, $4) RETURNING id`,
        [now, addMonths(now, opts.months ?? 1), plan.id, userId],
      );
      subId = row!.id;
    } else {
      if (!current || !current.current_period_end) throw new AppError("This account has no paid plan to adjust.", "nothing_to_adjust");
      subId = current.id;
      if (action === "extend") {
        const end = new Date(current.current_period_end.getTime() + (opts.days ?? 0) * DAY);
        const reactivate = current.status === "past_due" && end > new Date();
        await query(
          db,
          `UPDATE subscriptions SET current_period_end = $2${reactivate ? ", status = 'active', grace_until = NULL" : ""}, updated_at = now() WHERE id = $1`,
          [current.id, end],
        );
      } else if (action === "end_now") {
        await endSub(db, current, "cancelled", "ended_by_admin", null, opts.actorId, request);
      } else {
        await query(db, "UPDATE subscriptions SET cancel_at_period_end = $2, updated_at = now() WHERE id = $1", [current.id, action === "cancel_at_period_end"]);
      }
    }
    const sub = (await one<SubRow>(db, `${SUB_SELECT} WHERE s.id = $1`, [subId]))!;
    await audit(
      db,
      `subscription.admin_${action}`,
      {
        actorId: opts.actorId,
        targetType: SUB,
        targetId: sub.id,
        before,
        after: {
          plan: sub.plan_code,
          status: sub.status,
          current_period_end: sub.current_period_end?.toISOString() ?? null,
          cancel_at_period_end: sub.cancel_at_period_end,
          days: opts.days || null,
          months: opts.months || null,
        },
        reasonCode: "admin_adjustment",
        reasonText: opts.reason,
      },
      request,
    );
    await notifySub(db, sub, "adjusted");
    return sub.id;
  });
}

// ------------------------------------------------------------------ reminders

/**
 * One reminder per paid period, `billing.renewal_reminder_days` before it ends. Plans do not
 * renew automatically, so this is how a member learns their plan is ending.
 */
export async function sendRenewalReminders(now = new Date()): Promise<number> {
  const days = await getSetting("billing.renewal_reminder_days");
  if (!days) return 0;
  const due = await query<SubRow>(
    pool,
    `${SUB_SELECT} WHERE s.status = 'active' AND s.source = 'payment' AND NOT s.cancel_at_period_end AND s.renewal_reminder_sent_at IS NULL
        AND s.current_period_end > $1 AND s.current_period_end <= $2`,
    [now, new Date(now.getTime() + days * DAY)],
  );
  let sent = 0;
  for (const sub of due) {
    const claimed = await transaction(async (db) => {
      const row = await one(db, "UPDATE subscriptions SET renewal_reminder_sent_at = $2 WHERE id = $1 AND renewal_reminder_sent_at IS NULL RETURNING id", [sub.id, now]);
      if (row) await notifySub(db, sub, "expiring", { date: localDate(sub.current_period_end!) });
      return Boolean(row);
    });
    if (claimed) sent += 1;
  }
  return sent;
}
