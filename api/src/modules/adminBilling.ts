/**
 * Admin billing API (port of backend/subscriptions/admin_api.py and backend/payments/admin_api.py).
 *
 * - `plans.manage`: plans for both audiences. Prices are never edited in place, so past orders
 *   keep the price they were charged.
 * - `subscriptions.view` / `subscriptions.adjust`: members' plans, and manual adjustments with a
 *   written reason (audited; the member is notified; no money moves).
 * - `payments.view` / `payments.refund`: orders, provider events (type, outcome, time — never
 *   bodies) and refunds. A refund needs a fresh authenticator code, a reason and an
 *   Idempotency-Key, and completes only from the provider's signed webhook.
 * Finance staff see members' names and roles only, never phone numbers or email addresses.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";

import { route } from "../app.js";
import { verifyMfa } from "../auth/mfa.js";
import { requireAdmin } from "../auth/permissions.js";
import { roleCodes } from "../auth/users.js";
import { audit } from "../core/audit.js";
import { AppError, conflict, notFound, ValidationError, type FieldErrors } from "../core/errors.js";
import { paginate } from "../core/pagination.js";
import { getSetting } from "../core/settings.js";
import { isUuid } from "../core/validate.js";
import { one, pool, query, transaction, type Db } from "../db/pool.js";
import { toCents } from "../payments/money.js";
import { expireStaleOrders, ORDER_SELECT, requestRefund, type OrderRow } from "../payments/services.js";
import { planData, subscriptionDataById, subscriptionsData } from "../subscriptions/data.js";
import { effectivePlan, summary, type Audience } from "../subscriptions/entitlements.js";
import { adminAdjust, currentSubscription, scheduledSubscription, sync, type AdjustAction } from "../subscriptions/services.js";

const PLAN = "subscriptions.plan";
const PRICE = "subscriptions.planprice";
const USER = "authentication.user";
const isUniqueViolation = (error: unknown) => (error as { code?: string }).code === "23505";

const LIMITS: Record<string, Audience> = {
  max_clients: "broker",
  daily_profile_views: "broker",
  monthly_suggestions: "broker",
  daily_interests: "individual",
  max_shortlist: "individual",
};
const LIMIT_FIELDS = Object.keys(LIMITS);

// ------------------------------------------------------------------ input checks (DRF-style messages)

type Fields = Record<string, unknown>;

function bodyOf(request: FastifyRequest): Fields {
  const body = request.body;
  if (body !== undefined && body !== null && (typeof body !== "object" || Array.isArray(body))) {
    throw new ValidationError({ non_field_errors: ["Invalid data. Expected a dictionary, but got list."] });
  }
  return (body ?? {}) as Fields;
}

class Checker {
  readonly out: Fields = {};
  readonly errors: FieldErrors = {};
  constructor(private readonly input: Fields) {}
  private has(name: string) {
    return Object.prototype.hasOwnProperty.call(this.input, name);
  }
  private fail(name: string, message: string) {
    this.errors[name] = [message];
  }
  text(name: string, opts: { max: number; min?: number; required?: boolean; blank?: boolean; pattern?: RegExp; patternMessage?: string }) {
    if (!this.has(name) || this.input[name] === undefined) {
      if (opts.required) this.fail(name, "This field is required.");
      return;
    }
    const value = this.input[name];
    if (value === null) return this.fail(name, "This field may not be null.");
    if (typeof value !== "string" && typeof value !== "number") return this.fail(name, "Not a valid string.");
    const text = String(value).trim();
    if (!text && !opts.blank) return this.fail(name, "This field may not be blank.");
    if (text.length > opts.max) return this.fail(name, `Ensure this field has no more than ${opts.max} characters.`);
    if (opts.min !== undefined && text.length < opts.min) return this.fail(name, `Ensure this field has at least ${opts.min} characters.`);
    if (opts.pattern && !opts.pattern.test(text)) return this.fail(name, opts.patternMessage ?? "This value does not match the required pattern.");
    this.out[name] = text;
  }
  int(name: string, opts: { min: number; max: number; required?: boolean; nullable?: boolean }) {
    if (!this.has(name) || this.input[name] === undefined) {
      if (opts.required) this.fail(name, "This field is required.");
      return;
    }
    const value = this.input[name];
    if (value === null || value === "") {
      if (opts.nullable) this.out[name] = null;
      else this.fail(name, value === null ? "This field may not be null." : "A valid integer is required.");
      return;
    }
    const n = typeof value === "number" ? value : typeof value === "string" && /^\s*-?\d+\s*$/.test(value) ? Number(value) : NaN;
    if (typeof value === "boolean" || !Number.isInteger(n)) return this.fail(name, "A valid integer is required.");
    if (n < opts.min) return this.fail(name, `Ensure this value is greater than or equal to ${opts.min}.`);
    if (n > opts.max) return this.fail(name, `Ensure this value is less than or equal to ${opts.max}.`);
    this.out[name] = n;
  }
  bool(name: string, fallback?: boolean) {
    if (!this.has(name) || this.input[name] === undefined) {
      if (fallback !== undefined) this.out[name] = fallback;
      return;
    }
    const value = this.input[name];
    if ([true, "true", "True", 1, "1"].includes(value as never)) this.out[name] = true;
    else if ([false, "false", "False", 0, "0"].includes(value as never)) this.out[name] = false;
    else this.fail(name, "Must be a valid boolean.");
  }
  choice(name: string, choices: readonly string[], fallback?: string) {
    if (!this.has(name) || this.input[name] === undefined || this.input[name] === "") {
      if (fallback !== undefined) this.out[name] = fallback;
      else this.fail(name, "This field is required.");
      return;
    }
    const value = this.input[name];
    if (typeof value !== "string" || !choices.includes(value)) return this.fail(name, `"${String(value)}" is not a valid choice.`);
    this.out[name] = value;
  }
  uuid(name: string, required = false) {
    if (!this.has(name) || this.input[name] === undefined || this.input[name] === null) {
      if (required) this.fail(name, "This field is required.");
      return;
    }
    const value = this.input[name];
    if (typeof value !== "string" || !isUuid(value)) return this.fail(name, "Must be a valid UUID.");
    this.out[name] = value.toLowerCase();
  }
  /** DRF DecimalField(max_digits=12, decimal_places=2, min_value). Returns the value as text. */
  decimal(name: string, minCents: number) {
    if (!this.has(name) || this.input[name] === undefined) return this.fail(name, "This field is required.");
    const raw = String(this.input[name] ?? "").trim();
    const match = /^-?(\d+)(?:\.(\d+))?$/.exec(raw);
    if (!match) return this.fail(name, "A valid number is required.");
    if ((match[2] ?? "").length > 2) return this.fail(name, "Ensure that there are no more than 2 decimal places.");
    if (match[1]!.replace(/^0+/, "").length > 10) return this.fail(name, "Ensure that there are no more than 10 digits before the decimal point.");
    const cents = toCents(raw)!;
    if (cents < minCents) return this.fail(name, `Ensure this value is greater than or equal to ${minCents % 100 ? (minCents / 100).toFixed(2) : minCents / 100}.`);
    this.out[name] = raw;
  }
  done(): Fields {
    if (Object.keys(this.errors).length) throw new ValidationError(this.errors);
    return this.out;
  }
}

// ------------------------------------------------------------------ plans

interface PlanRow {
  id: string;
  code: string;
  audience: Audience;
  is_free: boolean;
  is_active: boolean;
  is_archived: boolean;
  advanced_search: boolean;
  [limit: string]: unknown;
}

async function planById(db: Db, id: string, lock = false): Promise<PlanRow> {
  if (!isUuid(id)) throw notFound();
  const plan = await one<PlanRow>(db, `SELECT * FROM plans WHERE id = $1${lock ? " FOR UPDATE" : ""}`, [id]);
  if (!plan) throw notFound();
  return plan;
}

const planAudit = (plan: PlanRow) =>
  Object.fromEntries(["code", "audience", "is_active", "is_archived", "is_free", ...LIMIT_FIELDS, "advanced_search"].map((k) => [k, plan[k]]));

function planWriteFields(c: Checker): void {
  c.text("name_ml", { max: 120, blank: true });
  c.text("description_en", { max: 300, blank: true });
  c.text("description_ml", { max: 500, blank: true });
  c.bool("is_active");
  c.int("sort_order", { min: 0, max: 1000 });
  for (const code of LIMIT_FIELDS) c.int(code, { min: 0, max: 100000, nullable: true });
  c.bool("advanced_search");
}

/** A limit that does not belong to the plan's audience cannot be set. */
function checkAudienceFields(values: Fields, audience: Audience): void {
  const wrong = [...LIMIT_FIELDS.filter((k) => LIMITS[k] !== audience), ...(audience === "individual" ? [] : ["advanced_search"])].filter(
    (k) => k in values && values[k] !== null && values[k] !== true,
  );
  if (wrong.length) throw new ValidationError(Object.fromEntries(wrong.map((k) => [k, ["Not a feature of this plan type."]])));
}

async function activePriceCount(db: Db, planId: string): Promise<number> {
  return (await one<{ n: number }>(db, "SELECT count(*)::int AS n FROM plan_prices WHERE plan_id = $1 AND is_active", [planId]))!.n;
}

// ------------------------------------------------------------------ members and orders

async function memberRef(userId: string) {
  const user = (await one<{ id: string; full_name: string }>(pool, "SELECT id, full_name FROM users WHERE id = $1", [userId]))!;
  return { id: user.id, full_name: user.full_name, roles: [...(await roleCodes(pool, userId))].sort() };
}

async function adminOrderRow(o: OrderRow) {
  const extra = (await one<{ full_name: string; sub_status: string; invoice_number: string | null }>(
    pool,
    `SELECT u.full_name, s.status AS sub_status, i.number AS invoice_number
       FROM payment_orders o JOIN users u ON u.id = o.user_id JOIN subscriptions s ON s.id = o.subscription_id LEFT JOIN invoices i ON i.order_id = o.id
      WHERE o.id = $1`,
    [o.id],
  ))!;
  return {
    id: o.id,
    user: { id: o.user_id, full_name: extra.full_name },
    plan: { code: o.plan_code, name_en: o.plan_name_en, audience: o.plan_audience },
    kind: o.kind,
    status: o.status,
    amount: o.amount,
    subtotal: o.subtotal,
    tax_amount: o.tax_amount,
    currency: o.currency,
    refunded_amount: o.refunded_amount,
    provider: o.provider,
    provider_order_id: o.provider_order_id,
    failure_code: o.failure_code,
    review_reason: o.review_reason,
    subscription_status: extra.sub_status,
    invoice_number: extra.invoice_number,
    created_at: o.created_at,
    expires_at: o.expires_at,
    paid_at: o.paid_at,
  };
}

async function orderDetail(orderId: string) {
  const o = await one<OrderRow>(pool, `${ORDER_SELECT} WHERE o.id = $1`, [orderId]);
  if (!o) throw notFound();
  const events = await query(pool, "SELECT event_type, outcome, created_at AS received_at FROM payment_events WHERE order_id = $1 ORDER BY created_at, id", [orderId]);
  const refunds = await query(
    pool,
    `SELECT r.id, r.amount::text AS amount, r.currency, r.status, r.reason_code, r.reason_text, u.full_name AS requested_by, r.provider_refund_id,
            r.failure_code, r.created_at, r.processed_at
       FROM refunds r JOIN users u ON u.id = r.requested_by_id WHERE r.order_id = $1 ORDER BY r.created_at DESC, r.id`,
    [orderId],
  );
  const refundable = ["paid", "partially_refunded", "review"].includes(o.status) ? ((toCents(o.amount)! - toCents(o.refunded_amount)!) / 100).toFixed(2) : "0";
  return { ...(await adminOrderRow(o)), events, refunds, refundable };
}

const audienceOf = (roles: Set<string>): Audience => (roles.has("broker_owner") ? "broker" : "individual");

// ------------------------------------------------------------------ routes

export function registerAdminBilling(app: FastifyInstance): void {
  // ---- plans

  route(app, "GET", "admin/plans/", "required", async (request) => {
    await requireAdmin(request.user, "plans.manage");
    const p = request.query as Record<string, string | undefined>;
    const where = ["true"];
    const params: unknown[] = [];
    if (p.audience) {
      params.push(p.audience);
      where.push(`audience = $${params.length}`);
    }
    if (p.archived !== "true") where.push("NOT is_archived");
    const rows = await query<{ id: string }>(pool, `SELECT id FROM plans WHERE ${where.join(" AND ")} ORDER BY audience, sort_order, code`, params);
    return { data: await Promise.all(rows.map((r) => planData(r.id, true))) };
  });

  route(app, "POST", "admin/plans/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "plans.manage");
    const c = new Checker(bodyOf(request));
    c.text("code", { max: 40, required: true, pattern: /^[-a-zA-Z0-9_]+$/, patternMessage: "Enter a valid “slug” consisting of letters, numbers, underscores or hyphens." });
    c.choice("audience", ["broker", "individual"], "broker");
    c.text("name_en", { max: 80, required: true });
    c.bool("is_free", false);
    planWriteFields(c);
    const v = c.done();
    checkAudienceFields(v, v.audience as Audience);
    if (v.is_active && !v.is_free) throw new AppError("Add an active price before activating a paid plan.", "price_required");
    try {
      const id = await transaction(async (db) => {
        const defaults: Fields = { name_ml: "", description_en: "", description_ml: "", is_active: false, sort_order: 0, advanced_search: true, is_archived: false };
        const row = { ...defaults, ...v };
        const names = Object.keys(row);
        const created = (await one<{ id: string }>(
          db,
          `INSERT INTO plans (id, created_at, updated_at, ${names.join(", ")}) VALUES (gen_random_uuid(), now(), now(), ${names.map((_, i) => `$${i + 1}`).join(", ")}) RETURNING id`,
          names.map((n) => row[n]),
        ))!.id;
        const plan = await planById(db, created);
        await audit(db, "admin.plan.created", { actorId: admin.user.id, actorRole: "admin", targetType: PLAN, targetId: created, after: planAudit(plan) }, request);
        return created;
      });
      return { data: await planData(id, true), status: 201 };
    } catch (error) {
      if (isUniqueViolation(error)) throw conflict("A plan with this code already exists, or another free plan is active.", "plan_conflict");
      throw error;
    }
  });

  route(app, "GET", "admin/plans/:id/", "required", async (request) => {
    await requireAdmin(request.user, "plans.manage");
    const plan = await planById(pool, (request.params as { id: string }).id);
    const data = await planData(plan.id, true);
    data.current_subscribers = (await one<{ n: number }>(pool, "SELECT count(*)::int AS n FROM subscriptions WHERE plan_id = $1 AND status IN ('active', 'past_due')", [plan.id]))!.n;
    return { data };
  });

  route(app, "PATCH", "admin/plans/:id/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "plans.manage");
    const plan = await planById(pool, (request.params as { id: string }).id);
    if (plan.is_archived) throw new AppError("An archived plan cannot be changed.", "plan_archived");
    const c = new Checker(bodyOf(request));
    c.text("name_en", { max: 80 });
    planWriteFields(c);
    const v = c.done();
    checkAudienceFields(v, plan.audience);
    const after = { ...plan, ...v } as PlanRow;
    if (after.is_active && !after.is_free && !(await activePriceCount(pool, plan.id))) throw new AppError("Add an active price before activating a paid plan.", "price_required");
    try {
      await transaction(async (db) => {
        const names = Object.keys(v);
        if (names.length) await query(db, `UPDATE plans SET ${names.map((n, i) => `${n} = $${i + 2}`).join(", ")}, updated_at = now() WHERE id = $1`, [plan.id, ...names.map((n) => v[n])]);
        await audit(db, "admin.plan.updated", { actorId: admin.user.id, actorRole: "admin", targetType: PLAN, targetId: plan.id, before: planAudit(plan), after: planAudit(await planById(db, plan.id)) }, request);
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw conflict("Only one free plan can be active.", "plan_conflict");
      throw error;
    }
    return { data: await planData(plan.id, true) };
  });

  /** Retire a plan: never sold again; current subscribers keep it until their paid period ends. */
  route(app, "POST", "admin/plans/:id/archive/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "plans.manage");
    const id = (request.params as { id: string }).id;
    await transaction(async (db) => {
      const plan = await planById(db, id, true);
      if (plan.is_free && plan.is_active) throw new AppError("Activate another free plan before archiving this one.", "free_plan_in_use");
      await query(db, "UPDATE plans SET is_active = false, is_archived = true, updated_at = now() WHERE id = $1", [plan.id]);
      await query(db, "UPDATE plan_prices SET is_active = false, updated_at = now() WHERE plan_id = $1 AND is_active", [plan.id]);
      await audit(db, "admin.plan.archived", { actorId: admin.user.id, actorRole: "admin", targetType: PLAN, targetId: plan.id, before: planAudit(plan), after: planAudit(await planById(db, plan.id)) }, request);
    });
    return { data: await planData(id.toLowerCase(), true) };
  });

  /** Adding a price for an existing period/currency/market deactivates the previous one. */
  route(app, "POST", "admin/plans/:id/prices/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "plans.manage");
    const plan = await planById(pool, (request.params as { id: string }).id);
    if (plan.is_free) throw new AppError("A free plan has no price.", "free_plan");
    if (plan.is_archived) throw new AppError("An archived plan cannot be changed.", "plan_archived");
    const c = new Checker(bodyOf(request));
    c.int("period_months", { min: 1, max: 36, required: true });
    c.decimal("amount", 100);
    c.text("currency", { max: 3, required: true, pattern: /^[A-Z]{3}$/ });
    c.text("market", { max: 2, required: true, pattern: /^[A-Z]{2}$/ });
    c.bool("is_active", true);
    c.bool("is_placeholder", false);
    const v = c.done();
    if (!(await getSetting("billing.enabled_currencies")).includes(v.currency as string)) {
      throw new ValidationError({ currency: ["This currency is not enabled (billing.enabled_currencies)."] });
    }
    await transaction(async (db) => {
      if (v.is_active) {
        await query(db, "UPDATE plan_prices SET is_active = false, updated_at = now() WHERE plan_id = $1 AND period_months = $2 AND currency = $3 AND market = $4 AND is_active", [
          plan.id,
          v.period_months,
          v.currency,
          v.market,
        ]);
      }
      const price = (await one<{ id: string; amount: string }>(
        db,
        `INSERT INTO plan_prices (id, created_at, updated_at, period_months, amount, currency, market, is_active, plan_id, is_placeholder)
         VALUES (gen_random_uuid(), now(), now(), $1, $2, $3, $4, $5, $6, $7) RETURNING id, amount::text AS amount`,
        [v.period_months, v.amount, v.currency, v.market, v.is_active, plan.id, v.is_placeholder],
      ))!;
      await audit(
        db,
        "admin.plan.price_added",
        {
          actorId: admin.user.id,
          actorRole: "admin",
          targetType: PRICE,
          targetId: price.id,
          after: { plan: plan.code, amount: price.amount, currency: v.currency, period_months: v.period_months, market: v.market, is_placeholder: v.is_placeholder },
        },
        request,
      );
    });
    return { data: await planData(plan.id, true), status: 201 };
  });

  route(app, "POST", "admin/plans/:id/prices/:price_id/deactivate/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "plans.manage");
    const plan = await planById(pool, (request.params as { id: string }).id);
    const priceId = (request.params as { price_id: string }).price_id;
    if (!isUuid(priceId)) throw notFound();
    const price = await one<{ id: string }>(pool, "SELECT id FROM plan_prices WHERE id = $1 AND plan_id = $2", [priceId, plan.id]);
    if (!price) throw notFound();
    await transaction(async (db) => {
      await query(db, "UPDATE plan_prices SET is_active = false, updated_at = now() WHERE id = $1", [price.id]);
      if (plan.is_active && !plan.is_free && !(await activePriceCount(db, plan.id))) {
        await query(db, "UPDATE plans SET is_active = false, updated_at = now() WHERE id = $1", [plan.id]);
      }
      await audit(db, "admin.plan.price_deactivated", { actorId: admin.user.id, actorRole: "admin", targetType: PRICE, targetId: price.id }, request);
    });
    return { data: await planData(plan.id, true) };
  });

  // ---- subscriptions

  route(app, "GET", "admin/subscriptions/", "required", async (request) => {
    await requireAdmin(request.user, "subscriptions.view");
    await sync();
    const p = request.query as Record<string, string | undefined>;
    const where: string[] = [];
    const params: unknown[] = [];
    const add = (sql: string, value: unknown) => {
      params.push(value);
      where.push(sql.replace("?", `$${params.length}`));
    };
    if (p.status) add("s.status = ?", p.status);
    else where.push("s.status <> 'pending'");
    if (p.plan) add("pl.code = ?", p.plan);
    if (p.audience) add("pl.audience = ?", p.audience);
    if (p.source) add("s.source = ?", p.source);
    const q = (p.q ?? "").trim().slice(0, 100);
    if (q) {
      params.push(q);
      const n = params.length;
      const like = `'%' || replace(replace(replace($${n}, '\\', '\\\\'), '%', '\\%'), '_', '\\_') || '%'`;
      where.push(isUuid(q) ? `(u.full_name ILIKE ${like} OR s.user_id = $${n}::uuid)` : `u.full_name ILIKE ${like}`);
    }
    const clause = where.join(" AND ");
    const from = "FROM subscriptions s JOIN plans pl ON pl.id = s.plan_id JOIN users u ON u.id = s.user_id";
    return paginate(
      request,
      async () => (await one<{ n: number }>(pool, `SELECT count(*)::int AS n ${from} WHERE ${clause}`, params))!.n,
      async (limit, offset) => {
        const rows = await query<{ id: string; user_id: string; audience: string; created_at: Date }>(
          pool,
          `SELECT s.id, s.user_id, pl.audience, s.created_at ${from} WHERE ${clause} ORDER BY s.created_at DESC, s.id LIMIT ${limit} OFFSET ${offset}`,
          params,
        );
        const data = await subscriptionsData(rows.map((r) => r.id));
        return Promise.all(rows.map(async (r, i) => ({ ...data[i], user: await memberRef(r.user_id), audience: r.audience, created_at: r.created_at })));
      },
    );
  });

  route(app, "GET", "admin/billing/members/:user_id/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "subscriptions.view");
    const userId = (request.params as { user_id: string }).user_id;
    if (!isUuid(userId)) throw notFound();
    const user = await one<{ id: string }>(pool, "SELECT id FROM users WHERE id = $1", [userId]);
    if (!user) throw notFound();
    const audience = audienceOf(await roleCodes(pool, user.id));
    const plan = await effectivePlan(user.id, audience);
    const current = await currentSubscription(user.id);
    const sub = current && current.plan_audience === audience ? current : null;
    await audit(pool, "admin.billing.viewed", { actorId: admin.user.id, actorRole: "admin", targetType: USER, targetId: user.id }, request);
    const subIds = (await query<{ id: string }>(pool, "SELECT id FROM subscriptions WHERE user_id = $1 ORDER BY created_at DESC, id LIMIT 20", [user.id])).map((r) => r.id);
    const orders = await query<OrderRow>(pool, `${ORDER_SELECT} WHERE o.user_id = $1 ORDER BY o.created_at DESC, o.id LIMIT 20`, [user.id]);
    return {
      data: {
        user: await memberRef(user.id),
        audience,
        plan: plan ? await planData(plan.id) : null,
        subscription: await subscriptionDataById(sub?.id),
        scheduled: await subscriptionDataById((await scheduledSubscription(user.id))?.id),
        entitlements: await summary(user.id, audience, plan),
        subscriptions: await subscriptionsData(subIds),
        orders: await Promise.all(orders.map(adminOrderRow)),
      },
    };
  });

  route(app, "POST", "admin/billing/members/:user_id/adjust/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "subscriptions.adjust");
    const userId = (request.params as { user_id: string }).user_id;
    if (!isUuid(userId)) throw notFound();
    const roles = await roleCodes(pool, userId);
    if (!(await one(pool, "SELECT 1 FROM users WHERE id = $1", [userId])) || !(roles.has("candidate") || roles.has("broker_owner"))) throw notFound();
    const c = new Checker(bodyOf(request));
    c.choice("action", ["extend", "end_now", "grant", "cancel_at_period_end", "resume"]);
    c.text("reason", { min: 10, max: 500, required: true });
    c.int("days", { min: 1, max: 365 });
    c.uuid("plan_id");
    c.int("months", { min: 1, max: 36 });
    const v = c.done();
    if (v.action === "extend" && !v.days) throw new ValidationError({ days: ["Required to extend."] });
    if (v.action === "grant" && !(v.plan_id && v.months)) throw new ValidationError({ plan_id: ["A plan and a number of months are required."] });
    let plan: PlanRow | null = null;
    if (v.action === "grant") {
      plan = (await one<PlanRow>(pool, "SELECT * FROM plans WHERE id = $1", [v.plan_id])) ?? null;
      if (!plan || plan.audience !== audienceOf(roles)) throw new AppError("Choose a plan for this type of account.", "invalid_plan");
    }
    const subId = await adminAdjust(
      userId,
      v.action as AdjustAction,
      { actorId: admin.user.id, reason: v.reason as string, days: (v.days as number) ?? 0, plan, months: (v.months as number) ?? 0 },
      request,
    );
    return { data: await subscriptionDataById(subId), message: "The subscription was updated." };
  });

  // ---- payments

  route(app, "GET", "admin/payments/", "required", async (request) => {
    await requireAdmin(request.user, "payments.view");
    await expireStaleOrders();
    const p = request.query as Record<string, string | undefined>;
    const where = ["true"];
    const params: unknown[] = [];
    const add = (sql: string, value: unknown) => {
      params.push(value);
      where.push(sql.replaceAll("?", `$${params.length}`));
    };
    if (p.status === "attention") where.push("o.status IN ('failed', 'review')");
    else if (p.status) add("o.status = ?", p.status);
    if (p.provider) add("o.provider = ?", p.provider);
    if (p.audience) add("pl.audience = ?", p.audience);
    const q = (p.q ?? "").trim().slice(0, 100);
    if (q) {
      params.push(q);
      const n = params.length;
      const like = `'%' || replace(replace(replace($${n}, '\\', '\\\\'), '%', '\\%'), '_', '\\_') || '%'`;
      const byId = isUuid(q) ? ` OR o.id = $${n}::uuid OR o.user_id = $${n}::uuid` : "";
      where.push(`(u.full_name ILIKE ${like} OR o.provider_order_id = $${n} OR EXISTS (SELECT 1 FROM invoices i WHERE i.order_id = o.id AND i.number = $${n})${byId})`);
    }
    const clause = where.join(" AND ");
    const from = "FROM payment_orders o JOIN plan_prices pp ON pp.id = o.price_id JOIN plans pl ON pl.id = pp.plan_id JOIN users u ON u.id = o.user_id";
    return paginate(
      request,
      async () => (await one<{ n: number }>(pool, `SELECT count(*)::int AS n ${from} WHERE ${clause}`, params))!.n,
      async (limit, offset) => {
        const ids = (await query<{ id: string }>(pool, `SELECT o.id ${from} WHERE ${clause} ORDER BY o.created_at DESC, o.id LIMIT ${limit} OFFSET ${offset}`, params)).map((r) => r.id);
        const rows = ids.length ? await query<OrderRow>(pool, `${ORDER_SELECT} WHERE o.id = ANY($1::uuid[])`, [ids]) : [];
        const byId = new Map(rows.map((r) => [r.id, r]));
        return Promise.all(ids.map((id) => adminOrderRow(byId.get(id)!)));
      },
    );
  });

  route(app, "GET", "admin/payments/:id/", "required", async (request) => {
    await requireAdmin(request.user, "payments.view");
    const id = (request.params as { id: string }).id;
    if (!isUuid(id)) throw notFound();
    return { data: await orderDetail(id.toLowerCase()) };
  });

  route(app, "POST", "admin/payments/:id/refund/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "payments.refund");
    const id = (request.params as { id: string }).id;
    if (!isUuid(id)) throw notFound();
    const orderId = id.toLowerCase();
    const c = new Checker(bodyOf(request));
    c.decimal("amount", 1);
    c.choice("reason_code", ["duplicate_payment", "service_issue", "goodwill", "paid_after_close", "amount_mismatch", "other"]);
    c.text("reason_text", { min: 10, max: 500, required: true });
    c.text("mfa_code", { max: 6, required: true, pattern: /^\d{6}$/ });
    const v = c.done();
    const key = String(request.headers["idempotency-key"] ?? "").trim();
    if (!key || key.length > 64 || !/^[A-Za-z0-9-]+$/.test(key)) throw new AppError("An Idempotency-Key header is required.", "idempotency_key_required");
    const existing = await one<{ order_id: string }>(pool, "SELECT order_id FROM refunds WHERE idempotency_key = $1 AND order_id = $2", [key, orderId]);
    // A retried request: nothing new happens, so no new code is needed.
    if (existing) return { data: await orderDetail(existing.order_id) };
    // Fresh step-up: a current authenticator code, not only the MFA done at sign-in.
    await verifyMfa(admin.user.id, v.mfa_code as string);
    const { refundId, replayed } = await requestRefund(
      orderId,
      { actorId: admin.user.id, amount: v.amount as string, reasonCode: v.reason_code as string, reasonText: v.reason_text as string, idempotencyKey: key },
      request,
    );
    const refund = (await one<{ order_id: string }>(pool, "SELECT order_id FROM refunds WHERE id = $1", [refundId]))!;
    return {
      data: await orderDetail(refund.order_id),
      message: "The refund was sent to the payment provider. It completes when the provider confirms it.",
      status: replayed ? 200 : 201,
    };
  });
}
