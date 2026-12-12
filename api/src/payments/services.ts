/**
 * Checkout, webhook processing, order expiry and refunds (port of backend/payments/services.py).
 *
 * Paid features are activated only here, only from a verified provider event whose amount and
 * currency match the server-side order, and only after the provider confirms the payment. A
 * browser redirect or a client-submitted "payment successful" flag is never read.
 */
import { createHash, randomUUID } from "node:crypto";

import type { FastifyRequest } from "fastify";

import { audit } from "../core/audit.js";
import { AppError, conflict, notFound } from "../core/errors.js";
import { hit } from "../core/rateLimit.js";
import { getSetting } from "../core/settings.js";
import { one, pool, query, transaction, type Db } from "../db/pool.js";
import { notify } from "../notifications/notify.js";
import { activatePaid, billingPath, checkoutKind, endForRefund } from "../subscriptions/services.js";
import type { Audience } from "../subscriptions/entitlements.js";
import { issueInvoice } from "./invoices.js";
import { divHalfUp, fromCents, toCents } from "./money.js";
import { EVENT_TYPES, getProvider, isSandbox, NotConfiguredProvider, type PaymentProvider, type WebhookEvent } from "./providers.js";

export const ORDER = "payments.paymentorder";
export const OPEN_STATUSES = ["created", "pending"];
const isUniqueViolation = (error: unknown) => (error as { code?: string }).code === "23505";

// ------------------------------------------------------------------ helpers

export interface Tax {
  subtotal: string;
  tax_amount: string;
  amount: string;
  mode: string;
  rate_bp: number;
}

/** Split a price into subtotal + tax by the configured tax mode (default "none": no tax line). */
export async function computeTax(priceAmount: string): Promise<Tax> {
  const mode = await getSetting("billing.tax_mode");
  const rateBp = mode !== "none" ? await getSetting("billing.tax_rate_bp") : 0;
  const price = toCents(priceAmount)!;
  if (mode === "exclusive") {
    const tax = divHalfUp(price * rateBp, 10_000);
    return { subtotal: fromCents(price), tax_amount: fromCents(tax), amount: fromCents(price + tax), mode, rate_bp: rateBp };
  }
  if (mode === "inclusive") {
    const tax = divHalfUp(price * rateBp, 10_000 + rateBp);
    return { subtotal: fromCents(price - tax), tax_amount: fromCents(tax), amount: fromCents(price), mode, rate_bp: rateBp };
  }
  return { subtotal: fromCents(price), tax_amount: "0.00", amount: fromCents(price), mode: "none", rate_bp: 0 };
}

export interface PriceRow {
  id: string;
  plan_id: string;
  period_months: number;
  amount: string;
  currency: string;
  market: string;
  is_active: boolean;
  is_placeholder: boolean;
}

/**
 * Prices a member may buy now: active, in an enabled currency and the default market, and not a
 * development placeholder unless the sandbox provider is in use.
 */
export async function sellablePrices(planId: string): Promise<PriceRow[]> {
  return query<PriceRow>(
    pool,
    `SELECT id, plan_id, period_months, amount::text AS amount, currency, market, is_active, is_placeholder FROM plan_prices
      WHERE plan_id = $1 AND is_active AND currency = ANY($2::text[]) AND market = $3 ${isSandbox() ? "" : "AND NOT is_placeholder"}
      ORDER BY period_months, id`,
    [planId, await getSetting("billing.enabled_currencies"), await getSetting("billing.default_market")],
  );
}

export interface OrderRow {
  id: string;
  user_id: string;
  subscription_id: string;
  price_id: string;
  kind: string;
  status: string;
  amount: string;
  subtotal: string;
  tax_amount: string;
  tax_mode: string;
  tax_rate_bp: number;
  currency: string;
  provider: string;
  provider_order_id: string | null;
  provider_payment_id: string;
  idempotency_key: string;
  expires_at: Date | null;
  failure_code: string;
  review_reason: string;
  paid_at: Date | null;
  refunded_amount: string;
  created_at: Date;
  plan_code: string;
  plan_name_en: string;
  plan_name_ml: string;
  plan_audience: Audience;
  period_months: number;
}

export const ORDER_SELECT = `SELECT o.id, o.user_id, o.subscription_id, o.price_id, o.kind, o.status, o.amount::text AS amount, o.subtotal::text AS subtotal,
       o.tax_amount::text AS tax_amount, o.tax_mode, o.tax_rate_bp, o.currency, o.provider, o.provider_order_id, o.provider_payment_id, o.idempotency_key,
       o.expires_at, o.failure_code, o.review_reason, o.paid_at, o.refunded_amount::text AS refunded_amount, o.created_at,
       pl.code AS plan_code, pl.name_en AS plan_name_en, pl.name_ml AS plan_name_ml, pl.audience AS plan_audience, pp.period_months
  FROM payment_orders o JOIN plan_prices pp ON pp.id = o.price_id JOIN plans pl ON pl.id = pp.plan_id`;

async function notifyOrder(db: Db, order: OrderRow, kind: string, params: Record<string, unknown> = {}): Promise<void> {
  await notify(db, order.user_id, `payment.${kind}`, `payment.${kind}.title`, `payment.${kind}.body`, {
    params: { plan: order.plan_name_en, amount: order.amount, currency: order.currency, ...params },
    data: { path: billingPath(order.plan_audience), order_id: order.id },
  });
}

// ------------------------------------------------------------------ checkout

/**
 * Create a server-side order for a price. The amount comes from the database, never from the
 * client. Returns the order id and whether the request was a replay of an earlier one.
 */
export async function startCheckout(
  userId: string,
  priceId: string,
  audience: Audience,
  idempotencyKey: string,
  request: FastifyRequest,
): Promise<{ orderId: string; replayed: boolean }> {
  if (idempotencyKey) {
    const existing = await one<{ id: string; price_id: string }>(pool, "SELECT id, price_id FROM payment_orders WHERE user_id = $1 AND idempotency_key = $2", [userId, idempotencyKey]);
    if (existing) {
      if (existing.price_id !== priceId) throw conflict("This request key was already used for a different purchase.", "idempotency_key_reused");
      return { orderId: existing.id, replayed: true };
    }
  }
  const price = await one<PriceRow & { plan_code: string; audience: string }>(
    pool,
    `SELECT pp.id, pp.plan_id, pp.period_months, pp.amount::text AS amount, pp.currency, pp.market, pp.is_active, pp.is_placeholder, pl.code AS plan_code, pl.audience
       FROM plan_prices pp JOIN plans pl ON pl.id = pp.plan_id
      WHERE pp.id = $1 AND pl.is_active AND NOT pl.is_archived AND NOT pl.is_free AND pl.audience = $2`,
    [priceId, audience],
  );
  if (!price || !(await sellablePrices(price.plan_id)).some((p) => p.id === price.id)) throw new AppError("This plan is not available.", "plan_unavailable", 404);
  const provider = getProvider();
  if (provider instanceof NotConfiguredProvider) provider.createCheckout(); // throws 503 payment_provider_not_configured
  const kind = await checkoutKind(userId, { id: price.plan_id, audience: price.audience });
  await hit(`billing:checkout:${userId}`, await getSetting("billing.checkout_attempts_per_10min"), 600, {
    message: "Too many checkout attempts. Please wait a few minutes and try again.",
    code: "checkout_rate_limited",
  });
  const tax = await computeTax(price.amount);
  const expiryMinutes = await getSetting("billing.order_expiry_minutes");
  const orderId = randomUUID();
  await transaction(async (db) => {
    // Abandon earlier unfinished checkouts so only one can ever be activated.
    const stale = (await query<{ id: string }>(db, "SELECT id FROM subscriptions WHERE user_id = $1 AND status = 'pending' FOR UPDATE", [userId])).map((r) => r.id);
    if (stale.length) {
      await query(db, "UPDATE payment_orders SET status = 'cancelled', failure_code = 'superseded', updated_at = now() WHERE subscription_id = ANY($1::uuid[]) AND status IN ('created', 'pending')", [stale]);
      await query(db, "UPDATE subscriptions SET status = 'cancelled', end_reason = 'superseded', ended_at = now(), updated_at = now() WHERE id = ANY($1::uuid[])", [stale]);
    }
    const sub = (await one<{ id: string }>(
      db,
      `INSERT INTO subscriptions (id, created_at, updated_at, status, source, started_at, current_period_end, scheduled_for, grace_until,
         cancel_at_period_end, renewal_reminder_sent_at, ended_at, end_reason, plan_id, price_id, user_id)
       VALUES (gen_random_uuid(), now(), now(), 'pending', 'payment', NULL, NULL, NULL, NULL, false, NULL, NULL, '', $1, $2, $3) RETURNING id`,
      [price.plan_id, price.id, userId],
    ))!;
    try {
      await db.query("SAVEPOINT create_order");
      await query(
        db,
        `INSERT INTO payment_orders (id, created_at, updated_at, amount, currency, status, provider, provider_order_id, failure_code, paid_at, price_id,
           subscription_id, user_id, expires_at, idempotency_key, kind, provider_payment_id, refunded_amount, review_reason, subtotal, tax_amount, tax_mode, tax_rate_bp)
         VALUES ($1, now(), now(), $2, $3, 'created', $4, NULL, '', NULL, $5, $6, $7, now() + make_interval(mins => $8), $9, $10, '', 0, '', $11, $12, $13, $14)`,
        [orderId, tax.amount, price.currency, provider.name, price.id, sub.id, userId, expiryMinutes, idempotencyKey, kind, tax.subtotal, tax.tax_amount, tax.mode, tax.rate_bp],
      );
      await db.query("RELEASE SAVEPOINT create_order");
    } catch (error) {
      if (isUniqueViolation(error)) throw conflict("This purchase is already being processed.", "checkout_in_progress");
      throw error;
    }
    const checkout = provider.createCheckout({ id: orderId, provider_order_id: null });
    await query(db, "UPDATE payment_orders SET provider_order_id = $2, status = 'pending', updated_at = now() WHERE id = $1", [orderId, checkout.provider_order_id]);
    await audit(
      db,
      "payment.checkout_started",
      { actorId: userId, targetType: ORDER, targetId: orderId, after: { plan: price.plan_code, amount: tax.amount, currency: price.currency, kind } },
      request,
    );
  });
  return { orderId, replayed: false };
}

/** The member abandons an unpaid checkout. A payment that still arrives later goes to review. */
export async function cancelOrder(userId: string, orderId: string, request: FastifyRequest): Promise<void> {
  await transaction(async (db) => {
    const order = await one<{ status: string; subscription_id: string }>(db, "SELECT status, subscription_id FROM payment_orders WHERE id = $1 AND user_id = $2 FOR UPDATE", [orderId, userId]);
    if (!order) throw notFound();
    if (!OPEN_STATUSES.includes(order.status)) throw new AppError("This payment can no longer be cancelled.", "invalid_state");
    await query(db, "UPDATE payment_orders SET status = 'cancelled', failure_code = 'cancelled_by_member', updated_at = now() WHERE id = $1", [orderId]);
    await query(db, "UPDATE subscriptions SET status = 'cancelled', ended_at = now(), end_reason = 'checkout_cancelled', updated_at = now() WHERE id = $1 AND status = 'pending'", [order.subscription_id]);
    await audit(db, "payment.checkout_cancelled", { actorId: userId, targetType: ORDER, targetId: orderId }, request);
  });
}

export async function expireStaleOrders(userId: string | null = null, now = new Date()): Promise<number> {
  const ids = await query<{ id: string }>(
    pool,
    `SELECT id FROM payment_orders WHERE status IN ('created', 'pending') AND expires_at <= $1 ${userId ? "AND user_id = $2" : ""} ORDER BY expires_at LIMIT 500`,
    userId ? [now, userId] : [now],
  );
  let expired = 0;
  for (const { id } of ids) {
    const done = await transaction(async (db) => {
      const order = await one<{ subscription_id: string }>(db, "SELECT subscription_id FROM payment_orders WHERE id = $1 AND status IN ('created', 'pending') FOR UPDATE", [id]);
      if (!order) return false;
      await query(db, "UPDATE payment_orders SET status = 'expired', failure_code = 'checkout_expired', updated_at = now() WHERE id = $1", [id]);
      await query(db, "UPDATE subscriptions SET status = 'cancelled', ended_at = $2, end_reason = 'checkout_expired', updated_at = now() WHERE id = $1 AND status = 'pending'", [order.subscription_id, now]);
      await audit(db, "payment.checkout_expired", { targetType: ORDER, targetId: id });
      return true;
    });
    if (done) expired += 1;
  }
  return expired;
}

// ------------------------------------------------------------------ webhooks

/** Verify and apply a provider webhook. The answer never reveals whether an order exists. */
export async function processWebhook(providerName: string, body: Buffer, headers: Record<string, string | string[] | undefined>): Promise<string> {
  const provider = getProvider();
  if (provider.name !== providerName || provider instanceof NotConfiguredProvider) throw notFound();
  const event = provider.parseWebhook(body, headers); // verifies signature + timestamp or throws
  const digest = createHash("sha256").update(body).digest("hex");
  return transaction(async (db) => {
    const recordId = randomUUID();
    await db.query("SAVEPOINT record_event");
    try {
      await query(
        db,
        `INSERT INTO payment_events (id, created_at, updated_at, provider, event_id, event_type, body_sha256, outcome, order_id)
         VALUES ($1, now(), now(), $2, $3, $4, $5, 'received', NULL)`,
        [recordId, provider.name, event.event_id, event.event_type, digest],
      );
      await db.query("RELEASE SAVEPOINT record_event");
    } catch (error) {
      if (isUniqueViolation(error)) {
        await db.query("ROLLBACK TO SAVEPOINT record_event");
        return "duplicate";
      }
      throw error;
    }
    const order = await one<OrderRow>(db, `${ORDER_SELECT} WHERE o.provider = $1 AND o.provider_order_id = $2 FOR UPDATE OF o`, [provider.name, event.provider_order_id]);
    const outcome = event.event_type.startsWith("refund.") ? await applyRefundEvent(db, order ?? null, event) : await apply(db, provider, order ?? null, event);
    await query(db, "UPDATE payment_events SET order_id = $2, outcome = $3, updated_at = now() WHERE id = $1", [recordId, order?.id ?? null, outcome]);
    return outcome;
  });
}

async function toReview(db: Db, order: OrderRow, reason: string): Promise<string> {
  await query(db, "UPDATE payment_orders SET status = 'review', review_reason = $2, updated_at = now() WHERE id = $1", [order.id, reason]);
  await audit(db, "payment.review", { targetType: ORDER, targetId: order.id, after: { reason } });
  return "review";
}

async function apply(db: Db, provider: PaymentProvider, order: OrderRow | null, event: WebhookEvent): Promise<string> {
  if (!EVENT_TYPES.includes(event.event_type)) return "ignored_type";
  if (!order) return "unknown_order";
  if (event.event_type === "payment.captured") {
    if (["paid", "partially_refunded", "refunded"].includes(order.status)) return "already_paid";
    if (order.status === "review") return "ignored_review";
    const amount = toCents(event.amount);
    if (amount === null || amount !== toCents(order.amount) || event.currency.toUpperCase() !== order.currency) {
      await audit(db, "payment.amount_mismatch", { targetType: ORDER, targetId: order.id, after: { currency: event.currency.slice(0, 3) } });
      return toReview(db, order, "amount_mismatch");
    }
    // Money arrived for an order that was cancelled, expired or failed: never applied silently.
    if (!OPEN_STATUSES.includes(order.status)) return toReview(db, order, `paid_after_${order.status}`);
    if (!(await provider.confirmPayment(order, event))) return toReview(db, order, "not_confirmed");
    const now = new Date();
    await query(db, "UPDATE payment_orders SET status = 'paid', paid_at = $2, provider_payment_id = $3, updated_at = now() WHERE id = $1", [order.id, now, event.provider_payment_id]);
    const sub = await activatePaid(db, order.subscription_id, now);
    const number = await issueInvoice(db, { ...order, paid_at: now }, sub);
    await audit(db, "payment.paid", { targetType: ORDER, targetId: order.id, after: { invoice: number } });
    await notifyOrder(db, order, "succeeded", { number });
    return sub.status === "active" ? "activated" : "scheduled";
  }
  if (!OPEN_STATUSES.includes(order.status)) return `ignored_${order.status}`;
  const failed = event.event_type === "payment.failed";
  await query(db, "UPDATE payment_orders SET status = $2, failure_code = $3, updated_at = now() WHERE id = $1", [order.id, failed ? "failed" : "cancelled", failed ? "provider_failed" : "provider_cancelled"]);
  await query(db, "UPDATE subscriptions SET status = $2, ended_at = now(), end_reason = $3, updated_at = now() WHERE id = $1 AND status = 'pending'", [
    order.subscription_id,
    failed ? "failed" : "cancelled",
    failed ? "payment_failed" : "payment_cancelled",
  ]);
  await audit(db, failed ? "payment.failed" : "payment.cancelled", { targetType: ORDER, targetId: order.id });
  if (failed) await notifyOrder(db, order, "failed");
  return failed ? "failed" : "cancelled";
}

// ------------------------------------------------------------------ refunds

/**
 * Start a refund (finance admin, after a fresh authenticator code checked by the route). The
 * refund completes only when the provider's signed `refund.processed` event arrives.
 */
export async function requestRefund(
  orderId: string,
  opts: { actorId: string; amount: string; reasonCode: string; reasonText: string; idempotencyKey: string },
  request: FastifyRequest,
): Promise<{ refundId: string; replayed: boolean }> {
  const existing = await one<{ id: string; order_id: string }>(pool, "SELECT id, order_id FROM refunds WHERE idempotency_key = $1", [opts.idempotencyKey]);
  if (existing) {
    if (existing.order_id !== orderId) throw conflict("This request key was already used.", "idempotency_key_reused");
    return { refundId: existing.id, replayed: true };
  }
  const provider = getProvider();
  const refundId = randomUUID();
  await transaction(async (db) => {
    const order = await one<OrderRow>(db, `${ORDER_SELECT} WHERE o.id = $1 FOR UPDATE OF o`, [orderId]);
    if (!order) throw notFound();
    if (!["paid", "partially_refunded", "review"].includes(order.status)) throw new AppError("Only a paid order can be refunded.", "not_refundable");
    if (provider.name !== order.provider) throw new AppError("This order was paid with a different provider.", "provider_mismatch");
    if (await one(db, "SELECT 1 FROM refunds WHERE order_id = $1 AND status = 'processing'", [orderId])) {
      throw conflict("A refund for this order is already in progress.", "refund_in_progress");
    }
    const remaining = toCents(order.amount)! - toCents(order.refunded_amount)!;
    const amount = toCents(opts.amount);
    if (amount === null || amount <= 0 || amount > remaining) {
      throw new AppError("The refund amount must be more than zero and at most the amount not yet refunded.", "invalid_refund_amount", 400, { refundable: fromCents(remaining) });
    }
    try {
      await db.query("SAVEPOINT create_refund");
      await query(
        db,
        `INSERT INTO refunds (id, created_at, updated_at, amount, currency, status, reason_code, reason_text, idempotency_key, provider_refund_id, failure_code, processed_at, order_id, requested_by_id)
         VALUES ($1, now(), now(), $2, $3, 'processing', $4, $5, $6, NULL, '', NULL, $7, $8)`,
        [refundId, fromCents(amount), order.currency, opts.reasonCode, opts.reasonText, opts.idempotencyKey, orderId, opts.actorId],
      );
      await db.query("RELEASE SAVEPOINT create_refund");
    } catch (error) {
      if (isUniqueViolation(error)) throw conflict("A refund for this order is already in progress.", "refund_in_progress");
      throw error;
    }
    const providerRefundId = await provider.refund(order, { id: refundId }); // NotConfigured → 503, rolled back
    await query(db, "UPDATE refunds SET provider_refund_id = $2, updated_at = now() WHERE id = $1", [refundId, providerRefundId]);
    await audit(
      db,
      "payment.refund_requested",
      { actorId: opts.actorId, targetType: ORDER, targetId: orderId, reasonCode: opts.reasonCode, reasonText: opts.reasonText, after: { refund: refundId, amount: fromCents(amount), currency: order.currency } },
      request,
    );
  });
  return { refundId, replayed: false };
}

async function applyRefundEvent(db: Db, order: OrderRow | null, event: WebhookEvent): Promise<string> {
  if (!order) return "unknown_order";
  const refund = event.provider_refund_id
    ? await one<{ id: string; status: string; amount: string; currency: string }>(
        db,
        "SELECT id, status, amount::text AS amount, currency FROM refunds WHERE order_id = $1 AND provider_refund_id = $2 FOR UPDATE",
        [order.id, event.provider_refund_id],
      )
    : undefined;
  if (!refund) return "unknown_refund";
  if (refund.status !== "processing") return `ignored_${refund.status}`;
  if (event.event_type === "refund.failed") {
    await query(db, "UPDATE refunds SET status = 'failed', failure_code = 'provider_failed', processed_at = now(), updated_at = now() WHERE id = $1", [refund.id]);
    await audit(db, "payment.refund_failed", { targetType: ORDER, targetId: order.id, after: { refund: refund.id } });
    return "refund_failed";
  }
  const amount = toCents(event.amount);
  if (amount === null || amount !== toCents(refund.amount) || event.currency.toUpperCase() !== refund.currency) {
    await audit(db, "payment.refund_amount_mismatch", { targetType: ORDER, targetId: order.id, after: { refund: refund.id } });
    return "refund_amount_mismatch";
  }
  await query(db, "UPDATE refunds SET status = 'succeeded', processed_at = now(), updated_at = now() WHERE id = $1", [refund.id]);
  const refunded = toCents(order.refunded_amount)! + amount;
  const status = refunded >= toCents(order.amount)! ? "refunded" : "partially_refunded";
  await query(db, "UPDATE payment_orders SET refunded_amount = $2, status = $3, updated_at = now() WHERE id = $1", [order.id, fromCents(refunded), status]);
  if (status === "refunded" && (await getSetting("billing.refund_revokes_access"))) await endForRefund(db, order.subscription_id);
  await audit(db, "payment.refunded", { targetType: ORDER, targetId: order.id, after: { refund: refund.id, status } });
  await notifyOrder(db, order, "refunded", { refund_amount: refund.amount });
  return "refunded";
}
