/**
 * Member billing API (port of backend/subscriptions/billing_api.py, the broker subscription
 * views and backend/payments/views.py). Candidates buy individual plans and broker owners buy
 * broker plans. Every read is scoped to the signed-in member: other members' orders and
 * invoices answer 404. Nothing here can activate a plan: only a verified provider webhook can.
 */
import { Readable } from "node:stream";

import type { FastifyInstance, FastifyRequest } from "fastify";

import { route } from "../app.js";
import type { AuthUser } from "../core/request.js";
import { requireApprovedBroker, requireBrokerAccount } from "../brokers/access.js";
import { usage } from "../brokers/services.js";
import { AppError, forbidden, notFound, ValidationError } from "../core/errors.js";
import type { Language } from "../core/i18n.js";
import { paginate } from "../core/pagination.js";
import { getSetting } from "../core/settings.js";
import { isUuid } from "../core/validate.js";
import { one, pool, query } from "../db/pool.js";
import { INVOICE_SELECT, invoiceData, renderInvoiceHtml, type InvoiceRow } from "../payments/invoices.js";
import { getProvider, providerReady } from "../payments/providers.js";
import { cancelOrder, expireStaleOrders, OPEN_STATUSES, ORDER_SELECT, processWebhook, sellablePrices, startCheckout, type OrderRow } from "../payments/services.js";
import { planData, subscriptionDataById, subscriptionsData } from "../subscriptions/data.js";
import { effectivePlan, summary, type Audience } from "../subscriptions/entitlements.js";
import { cancelAtPeriodEnd, changeTerms, currentSubscription, resume, scheduledSubscription } from "../subscriptions/services.js";

const WEBHOOK_PREFIX = "/api/v1/payments/webhooks/";

function audienceFor(user: AuthUser): Audience {
  if (user.roles.has("broker_owner")) return "broker";
  if (user.roles.has("candidate")) return "individual";
  throw forbidden("Plans are available to candidates and broker accounts.", "billing_not_available");
}

function billingMember(request: FastifyRequest): AuthUser {
  const user = request.user;
  if (!user || !(user.roles.has("candidate") || user.roles.has("broker_owner"))) throw forbidden();
  return user;
}

export async function orderData(order: OrderRow, withCheckout = false): Promise<Record<string, unknown>> {
  const invoice = await one<{ id: string }>(pool, "SELECT id FROM invoices WHERE order_id = $1", [order.id]);
  const sub = (await one<{ status: string }>(pool, "SELECT status FROM subscriptions WHERE id = $1", [order.subscription_id]))!;
  const data: Record<string, unknown> = {
    id: order.id,
    order_id: order.id, // Phase 4 name
    status: order.status,
    kind: order.kind,
    plan: { code: order.plan_code, name_en: order.plan_name_en, name_ml: order.plan_name_ml },
    period_months: order.period_months,
    amount: order.amount,
    subtotal: order.subtotal,
    tax_amount: order.tax_amount,
    tax_mode: order.tax_mode,
    currency: order.currency,
    refunded_amount: order.refunded_amount,
    failure_code: order.failure_code,
    created_at: order.created_at,
    expires_at: order.expires_at,
    paid_at: order.paid_at,
    subscription_status: sub.status,
    invoice_id: invoice?.id ?? null,
    sandbox: order.provider === "sandbox",
  };
  if (withCheckout && OPEN_STATUSES.includes(order.status)) {
    try {
      data.checkout = getProvider(order.provider).describeCheckout(order);
    } catch {
      data.checkout = null;
    }
  }
  return data;
}

/** Shown before checkout: each entry reflects a platform setting, so the terms shown are enforced. */
async function terms() {
  const rateBp = await getSetting("billing.tax_rate_bp");
  return {
    auto_renew: false,
    renewal_reminder_days: await getSetting("billing.renewal_reminder_days"),
    grace_period_days: await getSetting("billing.grace_period_days"),
    plan_change_timing: await getSetting("billing.plan_change_timing"),
    cancellation: "end_of_period",
    refunds: "support",
    tax_mode: await getSetting("billing.tax_mode"),
    tax_label: await getSetting("billing.tax_label"),
    tax_rate_percent: Number.isInteger(rateBp / 100) ? `${rateBp / 100}.0` : String(rateBp / 100),
    order_expiry_minutes: await getSetting("billing.order_expiry_minutes"),
  };
}

export async function overview(userId: string, audience: Audience): Promise<Record<string, unknown>> {
  await expireStaleOrders(userId);
  const plan = await effectivePlan(userId, audience);
  const current = await currentSubscription(userId);
  const sub = current && current.plan_audience === audience ? current : null;
  const scheduled = await scheduledSubscription(userId);
  const pending = await one<OrderRow>(pool, `${ORDER_SELECT} WHERE o.user_id = $1 AND o.status IN ('created', 'pending') ORDER BY o.created_at DESC LIMIT 1`, [userId]);
  const plans = await query<{ id: string; is_free: boolean }>(pool, "SELECT id, is_free FROM plans WHERE audience = $1 AND is_active AND NOT is_archived ORDER BY sort_order, code", [audience]);
  const available: Record<string, unknown>[] = [];
  for (const p of plans) {
    const prices = p.is_free ? [] : await sellablePrices(p.id);
    if (!p.is_free && !prices.length) continue;
    const row = await planData(p.id, false, prices);
    row.change = p.is_free ? null : await changeTerms(userId, p.id);
    available.push(row);
  }
  return {
    audience,
    plan: plan ? await planData(plan.id) : null,
    subscription: await subscriptionDataById(sub?.id),
    scheduled: await subscriptionDataById(scheduled?.id),
    pending_checkout: pending ? await orderData(pending, true) : null,
    entitlements: await summary(userId, audience, plan),
    available_plans: available,
    terms: await terms(),
    payments_available: providerReady(),
  };
}

async function checkout(request: FastifyRequest, user: AuthUser, audience: Audience) {
  const body = (request.body && typeof request.body === "object" ? request.body : {}) as Record<string, unknown>;
  const priceId = body.price_id;
  if (priceId === undefined || priceId === null || priceId === "") throw new ValidationError({ price_id: ["This field is required."] });
  if (typeof priceId !== "string" || !isUuid(priceId)) throw new ValidationError({ price_id: ["Must be a valid UUID."] });
  const key = String(request.headers["idempotency-key"] ?? "").trim();
  if (key && (key.length > 64 || !/^[A-Za-z0-9-]+$/.test(key))) throw new AppError("The Idempotency-Key header is not valid.", "invalid_idempotency_key");
  const { orderId, replayed } = await startCheckout(user.id, priceId.toLowerCase(), audience, key, request);
  const order = (await one<OrderRow>(pool, `${ORDER_SELECT} WHERE o.id = $1`, [orderId]))!;
  return {
    data: await orderData(order, true),
    message: "Complete the payment on the provider page. Your plan starts once the payment is confirmed.",
    status: replayed ? 200 : 201,
  };
}

async function ownOrder(userId: string, request: FastifyRequest): Promise<OrderRow> {
  const id = (request.params as { order_id: string }).order_id;
  if (!isUuid(id)) throw notFound();
  await expireStaleOrders(userId);
  const order = await one<OrderRow>(pool, `${ORDER_SELECT} WHERE o.id = $1 AND o.user_id = $2`, [id, userId]);
  if (!order) throw notFound();
  return order;
}

async function ownInvoice(userId: string, request: FastifyRequest): Promise<InvoiceRow> {
  const id = (request.params as { invoice_id: string }).invoice_id;
  if (!isUuid(id)) throw notFound();
  const inv = await one<InvoiceRow>(pool, `${INVOICE_SELECT} WHERE i.id = $1 AND i.user_id = $2`, [id, userId]);
  if (!inv) throw notFound();
  return inv;
}

export function registerBilling(app: FastifyInstance): void {
  // Webhook signatures cover the exact bytes sent, so keep the raw body for these routes only.
  app.addHook("preParsing", async (request, _reply, payload) => {
    if (!request.url.startsWith(WEBHOOK_PREFIX)) return payload;
    const chunks: Buffer[] = [];
    for await (const chunk of payload) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string));
    const raw = Buffer.concat(chunks);
    (request as FastifyRequest & { rawBody?: Buffer }).rawBody = raw;
    return Readable.from([raw]);
  });

  route(
    app,
    "POST",
    "payments/webhooks/:provider/",
    "none",
    async (request) => {
      const provider = (request.params as { provider: string }).provider;
      const raw = (request as FastifyRequest & { rawBody?: Buffer }).rawBody ?? Buffer.alloc(0);
      await processWebhook(provider, raw, request.headers);
      return { data: { received: true } };
    },
    { unthrottled: true },
  );

  // ---- member billing (/billing/)

  route(app, "GET", "billing/", "required", async (request) => {
    const user = billingMember(request);
    return { data: await overview(user.id, audienceFor(user)) };
  });

  route(app, "POST", "billing/checkout/", "required", async (request) => {
    const user = billingMember(request);
    const audience = audienceFor(user);
    if (audience === "broker") await requireApprovedBroker(user);
    return checkout(request, user, audience);
  });

  route(app, "GET", "billing/orders/:order_id/", "required", async (request) => {
    const user = billingMember(request);
    return { data: await orderData(await ownOrder(user.id, request), true) };
  });

  route(app, "POST", "billing/orders/:order_id/cancel/", "required", async (request) => {
    const user = billingMember(request);
    const id = (request.params as { order_id: string }).order_id;
    if (!isUuid(id)) throw notFound();
    await cancelOrder(user.id, id.toLowerCase(), request);
    return { data: await orderData(await ownOrder(user.id, request)), message: "The payment was cancelled." };
  });

  route(app, "POST", "billing/cancel/", "required", async (request) => {
    const user = billingMember(request);
    const id = await cancelAtPeriodEnd(user.id, request);
    return { data: await subscriptionDataById(id), message: "Your plan will end at the end of the current period." };
  });

  route(app, "DELETE", "billing/cancel/", "required", async (request) => {
    const user = billingMember(request);
    const id = await resume(user.id, request);
    return { data: await subscriptionDataById(id), message: "Your plan will continue." };
  });

  route(app, "GET", "billing/payments/", "required", async (request) => {
    const user = billingMember(request);
    await expireStaleOrders(user.id);
    const status = (request.query as Record<string, string | undefined>).status;
    const params: unknown[] = [user.id];
    if (status) params.push(status);
    const clause = `o.user_id = $1${status ? " AND o.status = $2" : ""}`;
    return paginate(
      request,
      async () => (await one<{ n: number }>(pool, `SELECT count(*)::int AS n FROM payment_orders o WHERE ${clause}`, params))!.n,
      async (limit, offset) => {
        const rows = await query<OrderRow>(pool, `${ORDER_SELECT} WHERE ${clause} ORDER BY o.created_at DESC, o.id LIMIT ${limit} OFFSET ${offset}`, params);
        return Promise.all(rows.map((o) => orderData(o)));
      },
    );
  });

  route(app, "GET", "billing/subscriptions/", "required", async (request) => {
    const user = billingMember(request);
    return paginate(
      request,
      async () => (await one<{ n: number }>(pool, "SELECT count(*)::int AS n FROM subscriptions WHERE user_id = $1 AND status <> 'pending'", [user.id]))!.n,
      async (limit, offset) =>
        subscriptionsData(
          (await query<{ id: string }>(pool, `SELECT id FROM subscriptions WHERE user_id = $1 AND status <> 'pending' ORDER BY created_at DESC, id LIMIT ${limit} OFFSET ${offset}`, [user.id])).map((r) => r.id),
        ),
    );
  });

  route(app, "GET", "billing/invoices/", "required", async (request) => {
    const user = billingMember(request);
    return paginate(
      request,
      async () => (await one<{ n: number }>(pool, "SELECT count(*)::int AS n FROM invoices WHERE user_id = $1", [user.id]))!.n,
      async (limit, offset) => (await query<InvoiceRow>(pool, `${INVOICE_SELECT} WHERE i.user_id = $1 ORDER BY i.issued_at DESC, i.id LIMIT ${limit} OFFSET ${offset}`, [user.id])).map(invoiceData),
    );
  });

  route(app, "GET", "billing/invoices/:invoice_id/", "required", async (request) => {
    const user = billingMember(request);
    return { data: invoiceData(await ownInvoice(user.id, request)) };
  });

  /** A printable HTML receipt, served as an attachment (no PDF library is added). */
  route(app, "GET", "billing/invoices/:invoice_id/download/", "required", async (request, reply) => {
    const user = billingMember(request);
    const inv = await ownInvoice(user.id, request);
    const wanted = ((request.query as Record<string, string | undefined>).lang ?? request.lang).slice(0, 2);
    const lang: Language = wanted === "ml" ? "ml" : "en";
    reply
      .header("Content-Type", "text/html; charset=utf-8")
      .header("Content-Disposition", `attachment; filename="${inv.number}.html"`)
      .header("Cache-Control", "private, no-store")
      .header("X-Content-Type-Options", "nosniff")
      .header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'")
      .send(renderInvoiceHtml(inv, lang));
  });

  // ---- broker subscription (/brokers/subscription/): the same billing for broker owners

  route(app, "GET", "brokers/subscription/", "required", async (request) => {
    const user = await requireBrokerAccount(request.user);
    const data = await overview(user.id, "broker");
    data.usage = await usage(user.id);
    return { data };
  });

  route(app, "POST", "brokers/subscription/checkout/", "required", async (request) => {
    const user = await requireBrokerAccount(request.user);
    await requireApprovedBroker(user);
    return checkout(request, user, "broker");
  });

  route(app, "GET", "brokers/subscription/orders/:order_id/", "required", async (request) => {
    const user = await requireBrokerAccount(request.user);
    return { data: await orderData(await ownOrder(user.id, request), true) };
  });

  route(app, "POST", "brokers/subscription/cancel/", "required", async (request) => {
    const user = await requireBrokerAccount(request.user);
    const id = await cancelAtPeriodEnd(user.id, request);
    return { data: await subscriptionDataById(id), message: "Your plan will end at the end of the current period." };
  });

  route(app, "DELETE", "brokers/subscription/cancel/", "required", async (request) => {
    const user = await requireBrokerAccount(request.user);
    const id = await resume(user.id, request);
    return { data: await subscriptionDataById(id) };
  });
}
