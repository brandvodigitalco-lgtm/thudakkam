/**
 * Plans, checkout, signed payment webhooks, subscription lifecycle, invoices, refunds and admin
 * billing. Ported from tests/backend/test_phase6_billing.py (same scenarios and error codes).
 * Payments use the sandbox provider with a test-only secret; all data is synthetic. The test
 * database is shared with other files, so every count is scoped to this test's own rows and the
 * seeded plans are put back as they were.
 */
import { createHmac, randomUUID } from "node:crypto";

import { Secret, TOTP } from "otpauth";
import { afterAll, beforeEach, describe, expect, it, onTestFinished } from "vitest";

import { config } from "../config.js";
import { fernetEncrypt } from "../core/fernet.js";
import { pool } from "../db/pool.js";
import { everyMinute } from "../jobs.js";
import { computeTax, sellablePrices } from "../payments/services.js";
import { createServer } from "../routes.js";
import { sync } from "../subscriptions/services.js";
import { createUser, makeCandidate, resetState, setSetting, tokensFor } from "./helpers.js";

const app = createServer();
afterAll(async () => {
  await app.close();
  await pool.end();
});
beforeEach(resetState);

const BILL = "billing/";
const ADMIN = "admin/";
const SECRET = "test-sandbox-webhook-secret";
type Method = "GET" | "POST" | "PATCH" | "DELETE";
const call = (method: Method, url: string, token: string | null, payload?: unknown, headers: Record<string, string> = {}) =>
  app.inject({ method, url: `/api/v1/${url}`, payload: payload as object, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers } });

const planIdOf = async (code: string) => (await pool.query("SELECT id FROM plans WHERE code = $1", [code])).rows[0].id as string;

async function addPrice(planId: string, amount: string, months = 1, placeholder = false): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `INSERT INTO plan_prices (id, created_at, updated_at, period_months, amount, currency, market, is_active, plan_id, is_placeholder)
     VALUES ($1, now(), now(), $2, $3, 'INR', 'IN', true, $4, $5)`,
    [id, months, amount, planId, placeholder],
  );
  return id;
}

/** Activates the seeded premium plan with a test price; puts it back afterwards. */
async function premium(amount = "499.00", months = 1, opts: { placeholder?: boolean; dailyInterests?: number } = {}) {
  const planId = await planIdOf("individual_premium");
  const before = (await pool.query("SELECT is_active, is_archived, daily_interests FROM plans WHERE id = $1", [planId])).rows[0];
  onTestFinished(async () => {
    await pool.query("UPDATE plan_prices SET is_active = false WHERE plan_id = $1", [planId]);
    await pool.query("UPDATE plans SET is_active = $2, is_archived = $3, daily_interests = $4 WHERE id = $1", [planId, before.is_active, before.is_archived, before.daily_interests]);
  });
  const priceId = await addPrice(planId, amount, months, opts.placeholder ?? false);
  await pool.query("UPDATE plans SET is_active = true, daily_interests = $2 WHERE id = $1", [planId, opts.dailyInterests ?? 30]);
  return { planId, priceId };
}

/** A second paid individual plan, unique to this test and archived afterwards. */
async function secondPlan(amount = "999.00") {
  const planId = randomUUID();
  const code = `individual_plus_${planId.slice(0, 6)}`;
  await pool.query(
    `INSERT INTO plans (id, created_at, updated_at, code, audience, name_en, name_ml, description_en, description_ml, is_free, is_active, sort_order,
       max_clients, daily_profile_views, monthly_suggestions, advanced_search, daily_interests, is_archived, max_shortlist)
     VALUES ($1, now(), now(), $2, 'individual', 'Plus', '', '', '', false, true, 5, NULL, NULL, NULL, true, 60, false, NULL)`,
    [planId, code],
  );
  onTestFinished(async () => {
    await pool.query("UPDATE plan_prices SET is_active = false WHERE plan_id = $1", [planId]);
    await pool.query("UPDATE plans SET is_active = false, is_archived = true WHERE id = $1", [planId]);
  });
  return { planId, code, priceId: await addPrice(planId, amount) };
}

async function brokerPrice() {
  const planId = await planIdOf("broker_starter");
  const before = (await pool.query("SELECT is_active FROM plans WHERE id = $1", [planId])).rows[0];
  onTestFinished(async () => {
    await pool.query("UPDATE plan_prices SET is_active = false WHERE plan_id = $1", [planId]);
    await pool.query("UPDATE plans SET is_active = $2 WHERE id = $1", [planId, before.is_active]);
  });
  const priceId = await addPrice(planId, "1499.00");
  await pool.query("UPDATE plans SET is_active = true WHERE id = $1", [planId]);
  return { planId, priceId };
}

async function makeBroker(status = "approved") {
  const user = await createUser({ roles: ["broker_owner"] });
  await pool.query(
    `INSERT INTO broker_profiles (id, created_at, updated_at, business_name, service_areas, office_address, about, status, submitted_at, decided_at, decision_reason, decided_by_id, user_id)
     VALUES ($1, now(), now(), 'Synthetic Brokers', '[]', '', '', $2, now(), NULL, '', NULL, $3)`,
    [randomUUID(), status, user.id],
  );
  return { ...user, token: (await tokensFor(user.id)).access };
}

async function admin(role: string, name = "Synthetic Admin") {
  const user = await createUser({ roles: [role] });
  await pool.query("UPDATE users SET full_name = $2 WHERE id = $1", [user.id, name]);
  return { ...user, token: (await tokensFor(user.id, ["pwd", "otp", "mfa", "totp"])).access };
}

/** A finance admin with a confirmed authenticator, so refunds can ask for a fresh code. */
async function finance(role = "finance_admin") {
  const a = await admin(role);
  const secret = new Secret({ size: 20 }).base32;
  await pool.query(
    `INSERT INTO mfa_devices (id, created_at, updated_at, type, secret_encrypted, confirmed_at, last_used_at, last_used_timecode, recovery_code_hashes, user_id)
     VALUES ($1, now(), now(), 'totp', $2, now(), NULL, NULL, '[]', $3)`,
    [randomUUID(), fernetEncrypt(config.fieldEncryptionKey, secret), a.id],
  );
  const totp = new TOTP({ secret: Secret.fromBase32(secret) });
  const code = (offset = 0) => totp.generate({ timestamp: (Math.floor(Date.now() / 30_000) + offset) * 30_000 });
  return { ...a, code };
}

async function buy(token: string, priceId: string, key?: string, expectStatus = 201) {
  const r = await call("POST", `${BILL}checkout/`, token, { price_id: priceId }, key ? { "idempotency-key": key } : {});
  expect(r.statusCode, r.body).toBe(expectStatus);
  return r.json().data as Record<string, any>;
}

function sandboxPost(payload: Record<string, unknown>, opts: { secret?: string; timestamp?: number } = {}) {
  const body = JSON.stringify(payload);
  const stamp = String(opts.timestamp ?? Math.floor(Date.now() / 1000));
  const sig = createHmac("sha256", opts.secret ?? SECRET).update(`${stamp}.`).update(body).digest("hex");
  return app.inject({
    method: "POST",
    url: "/api/v1/payments/webhooks/sandbox/",
    payload: body,
    headers: { "content-type": "application/json", "x-sandbox-signature": sig, "x-sandbox-timestamp": stamp },
  });
}

const captured = (providerOrderId: string, amount: string, kind = "payment.captured", currency = "INR") => ({
  id: `evt_${randomUUID().replace(/-/g, "")}`,
  type: kind,
  order_id: providerOrderId,
  amount,
  currency,
});

const orderRow = async (id: string) => (await pool.query("SELECT * FROM payment_orders WHERE id = $1", [id])).rows[0];

async function pay(orderId: string, opts: { amount?: string; kind?: string; currency?: string; extra?: Record<string, unknown> } = {}) {
  const order = await orderRow(orderId);
  const r = await sandboxPost({ ...captured(order.provider_order_id, opts.amount ?? order.amount, opts.kind, opts.currency), ...(opts.extra ?? {}) });
  return r;
}

async function activate(token: string, priceId: string) {
  const order = await buy(token, priceId);
  expect((await pay(order.id)).statusCode).toBe(200);
  return order;
}

const overview = async (token: string) => (await call("GET", BILL, token)).json().data;
const planCode = async (token: string) => (await overview(token)).plan.code as string;
const subs = async (userId: string, where = "") => (await pool.query(`SELECT s.*, p.code AS plan_code FROM subscriptions s JOIN plans p ON p.id = s.plan_id WHERE s.user_id = $1 ${where}`, [userId])).rows;
const notifications = async (userId: string, type: string) => Number((await pool.query("SELECT count(*) FROM notifications WHERE user_id = $1 AND type = $2", [userId, type])).rows[0].count);

describe("plans", () => {
  it("seeded individual plans keep the current behaviour", async () => {
    const { rows } = await pool.query("SELECT code, is_active, is_free, daily_interests, max_shortlist FROM plans WHERE code IN ('individual_free', 'individual_premium') ORDER BY code");
    expect(rows[0]).toMatchObject({ code: "individual_free", is_active: true, is_free: true, daily_interests: 10, max_shortlist: null });
    expect(rows[1]).toMatchObject({ code: "individual_premium", is_active: false });
    const prices = await pool.query("SELECT count(*)::int AS n FROM plan_prices WHERE plan_id = $1 AND is_active", [await planIdOf("individual_premium")]);
    expect(prices.rows[0].n).toBe(0); // no invented price (D-2)
  });

  it("an admin creates an individual plan and its limits are validated", async () => {
    const fin = await admin("finance_admin");
    const code = `individual_gold_${randomUUID().slice(0, 6)}`;
    onTestFinished(async () => {
      await pool.query("UPDATE plans SET is_active = false, is_archived = true WHERE code = $1", [code]);
    });
    const r = await call("POST", `${ADMIN}plans/`, fin.token, { code, audience: "individual", name_en: "Gold", daily_interests: 50 });
    expect(r.statusCode, r.body).toBe(201);
    const plan = r.json().data;
    expect(plan.audience).toBe("individual");
    expect(plan.daily_interests).toBe(50);
    expect(new Set(plan.features.map((f: { code: string }) => f.code))).toEqual(new Set(["daily_interests", "max_shortlist", "advanced_search"]));
    expect((await call("PATCH", `${ADMIN}plans/${plan.id}/`, fin.token, { max_clients: 5 })).statusCode).toBe(400);
    expect((await call("PATCH", `${ADMIN}plans/${plan.id}/`, fin.token, { is_active: true })).json().error.code).toBe("price_required");
    expect((await call("POST", `${ADMIN}plans/${plan.id}/prices/`, fin.token, { period_months: 1, amount: "10.00", currency: "USD", market: "IN" })).statusCode).toBe(400);
    const priced = await call("POST", `${ADMIN}plans/${plan.id}/prices/`, fin.token, { period_months: 12, amount: "10.00", currency: "INR", market: "IN", is_placeholder: true });
    expect(priced.statusCode, priced.body).toBe(201);
    expect(priced.json().data.prices[0].is_placeholder).toBe(true);
    const audit = await pool.query("SELECT count(*)::int AS n FROM audit_logs WHERE action = 'admin.plan.price_added' AND actor_id = $1", [fin.id]);
    expect(audit.rows[0].n).toBe(1);
  });

  it("an archived plan is retired and cannot be sold or reactivated", async () => {
    const fin = await admin("finance_admin");
    const { planId, priceId } = await premium();
    expect((await call("POST", `${ADMIN}plans/${planId}/archive/`, fin.token)).statusCode).toBe(200);
    const plan = (await pool.query("SELECT is_archived, is_active FROM plans WHERE id = $1", [planId])).rows[0];
    expect(plan).toEqual({ is_archived: true, is_active: false });
    expect((await pool.query("SELECT is_active FROM plan_prices WHERE id = $1", [priceId])).rows[0].is_active).toBe(false);
    expect((await call("PATCH", `${ADMIN}plans/${planId}/`, fin.token, { is_active: true })).json().error.code).toBe("plan_archived");
    const listed = (await call("GET", `${ADMIN}plans/`, fin.token)).json().data;
    expect(listed.some((p: { code: string }) => p.code === "individual_premium")).toBe(false);
    const member = await makeCandidate();
    expect((await call("POST", `${BILL}checkout/`, member.token, { price_id: priceId })).statusCode).toBe(404);
    const free = await planIdOf("individual_free");
    expect((await call("POST", `${ADMIN}plans/${free}/archive/`, fin.token)).json().error.code).toBe("free_plan_in_use");
  });

  it("plan admin needs the permission and authenticator sign-in", async () => {
    expect((await call("GET", `${ADMIN}plans/`, (await admin("moderator")).token)).statusCode).toBe(403);
    const fin = await createUser({ roles: ["finance_admin"] });
    expect((await call("GET", `${ADMIN}plans/`, (await tokensFor(fin.id)).access)).statusCode).toBe(401);
    expect((await call("GET", `${ADMIN}plans/`, (await makeCandidate()).token)).statusCode).toBe(403);
  });
});

describe("overview", () => {
  it("shows the plan, usage, terms and offers", async () => {
    const { priceId } = await premium();
    const c = await makeCandidate();
    const data = await overview(c.token);
    expect(data.audience).toBe("individual");
    expect(data.plan.code).toBe("individual_free");
    expect(data.subscription).toBeNull();
    expect(data.payments_available).toBe(true);
    const ents = Object.fromEntries(data.entitlements.map((e: { code: string }) => [e.code, e]));
    expect(ents.daily_interests).toEqual({ code: "daily_interests", kind: "limit", window: "day", limit: 10, used: 0 });
    expect(ents.advanced_search.included).toBe(true);
    const offered = Object.fromEntries(data.available_plans.map((p: { code: string }) => [p.code, p]));
    expect(offered.individual_premium.prices[0].id).toBe(priceId);
    expect(offered.individual_premium.change).toEqual({ kind: "new", starts: "now" });
    expect(data.terms).toMatchObject({ auto_renew: false, cancellation: "end_of_period", grace_period_days: 0, plan_change_timing: "end_of_period" });
  });

  it("is refused to guardians and admins", async () => {
    const guardian = await createUser({ roles: ["guardian"] });
    expect((await call("GET", BILL, (await tokensFor(guardian.id)).access)).statusCode).toBe(403);
    expect((await call("GET", BILL, (await admin("finance_admin")).token)).statusCode).toBe(403);
  });
});

describe("checkout", () => {
  it("takes the amount from the server and activates only from a verified webhook", async () => {
    const { priceId } = await premium("499.00");
    const c = await makeCandidate();
    const r = await call("POST", `${BILL}checkout/`, c.token, { price_id: priceId, amount: "1.00", status: "paid" });
    expect(r.statusCode, r.body).toBe(201);
    const order = r.json().data;
    expect(order.amount).toBe("499.00");
    expect(order.status).toBe("pending");
    expect(order.checkout.sandbox).toBe(true);
    expect(await planCode(c.token)).toBe("individual_free");
    expect((await overview(c.token)).pending_checkout.id).toBe(order.id);
    // No client confirmation route.
    expect((await call("POST", `${BILL}orders/${order.id}/`, c.token, { status: "paid" })).statusCode).toBe(405);
    expect((await pay(order.id)).statusCode).toBe(200);
    const data = await overview(c.token);
    expect(data.plan.code).toBe("individual_premium");
    expect(data.subscription.status).toBe("active");
    expect(data.entitlements.find((e: { code: string }) => e.code === "daily_interests").limit).toBe(30);
  });

  it("replays the same order for the same Idempotency-Key", async () => {
    const { priceId } = await premium();
    const plus = await secondPlan();
    const c = await makeCandidate();
    const first = await buy(c.token, priceId, "key-123");
    const again = await buy(c.token, priceId, "key-123", 200);
    expect(again.id).toBe(first.id);
    expect((await pool.query("SELECT count(*)::int AS n FROM payment_orders WHERE user_id = $1", [c.user.id])).rows[0].n).toBe(1);
    const reused = await call("POST", `${BILL}checkout/`, c.token, { price_id: plus.priceId }, { "idempotency-key": "key-123" });
    expect(reused.statusCode).toBe(409);
    expect(reused.json().error.code).toBe("idempotency_key_reused");
    const bad = await call("POST", `${BILL}checkout/`, c.token, { price_id: priceId }, { "idempotency-key": "bad key!" });
    expect(bad.json().error.code).toBe("invalid_idempotency_key");
  });

  it("a new checkout supersedes an earlier unpaid one, whose late payment goes to review", async () => {
    const { priceId } = await premium();
    const c = await makeCandidate();
    const first = await buy(c.token, priceId);
    const second = await buy(c.token, priceId);
    expect((await orderRow(first.id)).status).toBe("cancelled");
    await pay(first.id);
    expect((await orderRow(first.id)).status).toBe("review");
    expect(await planCode(c.token)).toBe("individual_free");
    await pay(second.id);
    expect(await planCode(c.token)).toBe("individual_premium");
  });

  it("is rate limited", async () => {
    const { priceId } = await premium();
    const c = await makeCandidate();
    for (let i = 0; i < 5; i += 1) await buy(c.token, priceId);
    const r = await call("POST", `${BILL}checkout/`, c.token, { price_id: priceId });
    expect(r.statusCode).toBe(429);
    expect(r.json().error.code).toBe("checkout_rate_limited");
  });

  it("refuses prices that are not for sale to this member", async () => {
    const { priceId } = await premium();
    const broker = await brokerPrice();
    const c = await makeCandidate();
    expect((await call("POST", `${BILL}checkout/`, c.token, { price_id: broker.priceId })).statusCode).toBe(404);
    await setSetting("billing.enabled_currencies", ["USD"]);
    expect((await call("POST", `${BILL}checkout/`, c.token, { price_id: priceId })).statusCode).toBe(404);
    await pool.query("DELETE FROM platform_settings WHERE key = 'billing.enabled_currencies'");
    await pool.query("UPDATE plan_prices SET is_active = false WHERE id = $1", [priceId]);
    const { clearSettingsCache } = await import("../core/settings.js");
    clearSettingsCache();
    expect((await call("POST", `${BILL}checkout/`, c.token, { price_id: priceId })).statusCode).toBe(404);
  });

  it("is refused when no payment provider is configured, and placeholder prices need the sandbox", async () => {
    const { planId, priceId } = await premium("499.00", 1, { placeholder: true });
    expect((await sellablePrices(planId)).some((p) => p.id === priceId)).toBe(true);
    const saved = config.payments.provider;
    onTestFinished(() => {
      config.payments.provider = saved;
    });
    config.payments.provider = "";
    expect((await sellablePrices(planId)).some((p) => p.id === priceId)).toBe(false);
    await pool.query("UPDATE plan_prices SET is_placeholder = false WHERE id = $1", [priceId]);
    const c = await makeCandidate();
    const r = await call("POST", `${BILL}checkout/`, c.token, { price_id: priceId });
    expect(r.statusCode).toBe(503);
    expect(r.json().error.code).toBe("payment_provider_not_configured");
    expect((await overview(c.token)).payments_available).toBe(false);
    expect((await pool.query("SELECT count(*)::int AS n FROM payment_orders WHERE user_id = $1", [c.user.id])).rows[0].n).toBe(0);
  });

  it("splits tax by the configured mode without assuming a treatment", async () => {
    expect((await computeTax("1000.00")).tax_amount).toBe("0.00");
    await setSetting("billing.tax_mode", "exclusive");
    await setSetting("billing.tax_rate_bp", 1800);
    expect(await computeTax("1000.00")).toMatchObject({ subtotal: "1000.00", tax_amount: "180.00", amount: "1180.00" });
    await pool.query("DELETE FROM platform_settings WHERE key = 'billing.tax_mode'");
    await setSetting("billing.tax_mode", "inclusive");
    expect(await computeTax("1180.00")).toMatchObject({ amount: "1180.00", tax_amount: "180.00" });
  });

  it("charges exclusive tax and shows it on the invoice", async () => {
    await setSetting("billing.tax_mode", "exclusive");
    await setSetting("billing.tax_rate_bp", 1800);
    await setSetting("billing.tax_label", "GST");
    const { priceId } = await premium("100.00");
    const c = await makeCandidate();
    const order = await buy(c.token, priceId);
    expect(order).toMatchObject({ amount: "118.00", subtotal: "100.00", tax_amount: "18.00" });
    await pay(order.id);
    const inv = (await pool.query("SELECT total, tax_label, tax_rate_bp FROM invoices WHERE order_id = $1", [order.id])).rows[0];
    expect(inv).toEqual({ total: "118.00", tax_label: "GST", tax_rate_bp: 1800 });
  });
});

describe("webhooks", () => {
  it("checks the signature and timestamp, ignores duplicates and unknown orders", async () => {
    const { priceId } = await premium();
    const c = await makeCandidate();
    const order = await buy(c.token, priceId);
    const po = await orderRow(order.id);
    const event = captured(po.provider_order_id, "499.00");
    const wrong = await sandboxPost(event, { secret: "wrong-secret" });
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json().error.code).toBe("invalid_signature");
    const noStamp = await app.inject({ method: "POST", url: "/api/v1/payments/webhooks/sandbox/", payload: "{}", headers: { "content-type": "application/json", "x-sandbox-signature": "00" } });
    expect(noStamp.statusCode).toBe(400);
    const stale = await sandboxPost(event, { timestamp: Math.floor(Date.now() / 1000) - 3600 });
    expect(stale.statusCode).toBe(400);
    expect(stale.json().error.code).toBe("stale_webhook");
    const events = async () => Number((await pool.query("SELECT count(*) FROM payment_events WHERE event_id = $1", [event.id])).rows[0].count);
    expect(await events()).toBe(0);
    expect((await sandboxPost(event)).statusCode).toBe(200);
    expect((await sandboxPost(event)).statusCode).toBe(200);
    expect(await events()).toBe(1);
    // A new event for an already paid order changes nothing.
    expect((await pay(order.id)).statusCode).toBe(200);
    expect((await subs(c.user.id, "AND s.status = 'active'")).length).toBe(1);
    expect(Number((await pool.query("SELECT count(*) FROM invoices WHERE user_id = $1", [c.user.id])).rows[0].count)).toBe(1);
    expect((await app.inject({ method: "POST", url: "/api/v1/payments/webhooks/razorpay/", payload: "{}", headers: { "content-type": "application/json" } })).statusCode).toBe(404);
    const unknown = captured(`sbx_unknown_${randomUUID().slice(0, 8)}`, "1.00");
    expect((await sandboxPost(unknown)).statusCode).toBe(200);
    const recorded = (await pool.query("SELECT outcome, order_id FROM payment_events WHERE event_id = $1", [unknown.id])).rows[0];
    expect(recorded).toEqual({ outcome: "unknown_order", order_id: null });
  });

  it("sends an amount or currency mismatch to review", async () => {
    const { priceId } = await premium("499.00");
    const c = await makeCandidate();
    const order = await buy(c.token, priceId);
    await pay(order.id, { currency: "USD" });
    const po = await orderRow(order.id);
    expect(po.status).toBe("review");
    expect(po.review_reason).toBe("amount_mismatch");
    expect(await planCode(c.token)).toBe("individual_free");
  });
});

describe("payment outcomes", () => {
  it("a successful payment issues a numbered invoice and notifies the member", async () => {
    await setSetting("billing.seller_name", "Synthetic Seller Pvt Ltd");
    const { priceId } = await premium("499.00", 12);
    const c = await makeCandidate();
    const order = await buy(c.token, priceId);
    await pay(order.id, { extra: { payment_id: "pay_synthetic_1" } });
    const po = await orderRow(order.id);
    expect(po.status).toBe("paid");
    expect(po.provider_payment_id).toBe("pay_synthetic_1");
    const inv = (await pool.query("SELECT * FROM invoices WHERE order_id = $1", [order.id])).rows[0];
    expect(inv.number).toMatch(/^TDK-\d{4}(-\d{2})?-\d{6}$/);
    expect(inv.billed_to).toEqual({ name: "Asha Test" });
    expect(inv.seller.name).toBe("Synthetic Seller Pvt Ltd");
    expect(inv.tax_mode).toBe("none");
    expect(inv.tax_amount).toBe("0.00");
    expect(inv.total).toBe("499.00");
    const sub = (await subs(c.user.id, "AND s.status = 'active'"))[0];
    expect(inv.period_end.getTime()).toBe(sub.current_period_end.getTime());
    expect(await notifications(c.user.id, "payment.succeeded")).toBe(1);
    // Numbers are sequential with no gaps.
    const other = await makeCandidate({ name: "Bina Test" });
    await pay((await buy(other.token, priceId)).id);
    const next = (await pool.query("SELECT number FROM invoices WHERE user_id = $1", [other.user.id])).rows[0].number as string;
    const seq = (n: string) => Number(n.slice(-6));
    expect(seq(next)).toBe(seq(inv.number) + 1);
    expect(next.slice(0, -6)).toBe(inv.number.slice(0, -6));
  });

  it("a failed payment keeps the free plan and allows a retry", async () => {
    const { priceId } = await premium();
    const c = await makeCandidate();
    const order = await buy(c.token, priceId);
    await pay(order.id, { kind: "payment.failed" });
    const data = (await call("GET", `${BILL}orders/${order.id}/`, c.token)).json().data;
    expect(data.status).toBe("failed");
    expect(data.subscription_status).toBe("failed");
    expect(await planCode(c.token)).toBe("individual_free");
    expect(await notifications(c.user.id, "payment.failed")).toBe(1);
    await activate(c.token, priceId);
    expect(await planCode(c.token)).toBe("individual_premium");
  });

  it("the member or the provider can cancel a pending checkout", async () => {
    const { priceId } = await premium();
    const c = await makeCandidate();
    const order = await buy(c.token, priceId);
    const r = await call("POST", `${BILL}orders/${order.id}/cancel/`, c.token);
    expect(r.statusCode).toBe(200);
    expect(r.json().data.status).toBe("cancelled");
    expect((await call("POST", `${BILL}orders/${order.id}/cancel/`, c.token)).json().error.code).toBe("invalid_state");
    const second = await buy(c.token, priceId);
    await pay(second.id, { kind: "payment.cancelled" });
    expect((await orderRow(second.id)).status).toBe("cancelled");
    expect(await planCode(c.token)).toBe("individual_free");
  });

  it("an unpaid order expires and a late payment goes to review", async () => {
    const { priceId } = await premium();
    const c = await makeCandidate();
    const order = await buy(c.token, priceId);
    await pool.query("UPDATE payment_orders SET expires_at = now() - interval '1 minute' WHERE id = $1", [order.id]);
    expect((await everyMinute()).orders_expired).toBeGreaterThanOrEqual(1);
    const po = await orderRow(order.id);
    expect(po.status).toBe("expired");
    expect((await pool.query("SELECT status FROM subscriptions WHERE id = $1", [po.subscription_id])).rows[0].status).toBe("cancelled");
    await pay(order.id);
    const late = await orderRow(order.id);
    expect(late.status).toBe("review");
    expect(late.review_reason).toBe("paid_after_expired");
    expect(await planCode(c.token)).toBe("individual_free");
  });
});

describe("subscription lifecycle", () => {
  it("a renewal extends from the current period end", async () => {
    const { priceId } = await premium();
    const c = await makeCandidate();
    await activate(c.token, priceId);
    const end1 = (await subs(c.user.id, "AND s.status = 'active'"))[0].current_period_end as Date;
    const order = await activate(c.token, priceId);
    expect((await orderRow(order.id)).kind).toBe("renewal");
    const active = await subs(c.user.id, "AND s.status = 'active'");
    expect(active.length).toBe(1);
    expect(active[0].current_period_end.getTime()).toBeGreaterThan(end1.getTime() + 27 * 86_400_000);
  });

  it("a plan change at the period end is scheduled, then starts", async () => {
    const { priceId } = await premium();
    const plus = await secondPlan();
    const c = await makeCandidate();
    await activate(c.token, priceId);
    const current = (await subs(c.user.id, "AND s.status = 'active'"))[0];
    const offered = Object.fromEntries((await overview(c.token)).available_plans.map((p: { code: string }) => [p.code, p]));
    expect(offered[plus.code].change.starts).toBe("after_current");
    const order = await buy(c.token, plus.priceId);
    expect((await pay(order.id)).statusCode).toBe(200);
    let data = await overview(c.token);
    expect(data.plan.code).toBe("individual_premium"); // paid time is not lost
    expect(data.scheduled.plan_code).toBe(plus.code);
    expect(new Date(data.scheduled.scheduled_for).getTime()).toBe(current.current_period_end.getTime());
    expect(data.subscription.cancel_at_period_end).toBe(true);
    expect((await call("POST", `${BILL}checkout/`, c.token, { price_id: priceId })).json().error.code).toBe("plan_change_scheduled");
    expect((await call("DELETE", `${BILL}cancel/`, c.token)).json().error.code).toBe("plan_change_scheduled");
    await pool.query("UPDATE subscriptions SET current_period_end = now() - interval '1 second' WHERE id = $1", [current.id]);
    data = await overview(c.token);
    expect(data.plan.code).toBe(plus.code);
    expect(data.scheduled).toBeNull();
    expect((await pool.query("SELECT status FROM subscriptions WHERE id = $1", [current.id])).rows[0].status).toBe("cancelled");
  });

  it("an immediate plan change replaces the current plan", async () => {
    await setSetting("billing.plan_change_timing", "immediate");
    const { priceId } = await premium();
    const plus = await secondPlan();
    const c = await makeCandidate();
    await activate(c.token, priceId);
    const offered = Object.fromEntries((await overview(c.token)).available_plans.map((p: { code: string }) => [p.code, p]));
    expect(offered[plus.code].change.starts).toBe("now");
    expect(offered[plus.code].change.forfeits_until).toBeTruthy();
    await activate(c.token, plus.priceId);
    expect(await planCode(c.token)).toBe(plus.code);
    expect((await subs(c.user.id, "AND p.code = 'individual_premium'"))[0].end_reason).toBe("replaced");
  });

  it("cancel at period end, resume, then expiry takes the plan away", async () => {
    const { priceId } = await premium();
    const c = await makeCandidate();
    await activate(c.token, priceId);
    expect((await call("POST", `${BILL}cancel/`, c.token)).json().data.cancel_at_period_end).toBe(true);
    expect(await planCode(c.token)).toBe("individual_premium"); // until period end
    expect((await call("DELETE", `${BILL}cancel/`, c.token)).json().data.cancel_at_period_end).toBe(false);
    await call("POST", `${BILL}cancel/`, c.token);
    await pool.query("UPDATE subscriptions SET current_period_end = now() - interval '1 second' WHERE user_id = $1 AND status = 'active'", [c.user.id]);
    const data = await overview(c.token);
    expect(data.plan.code).toBe("individual_free");
    expect(data.subscription).toBeNull();
    expect((await subs(c.user.id, "AND p.code = 'individual_premium'"))[0].status).toBe("cancelled");
    expect(await notifications(c.user.id, "subscription.ended")).toBe(1);
    expect(data.entitlements.find((e: { code: string }) => e.code === "daily_interests").limit).toBe(10);
  });

  it("a grace period keeps access, then expires", async () => {
    await setSetting("billing.grace_period_days", 3);
    const { priceId } = await premium();
    const c = await makeCandidate();
    await activate(c.token, priceId);
    await pool.query("UPDATE subscriptions SET current_period_end = now() - interval '1 day' WHERE user_id = $1 AND status = 'active'", [c.user.id]);
    let data = await overview(c.token);
    expect(data.plan.code).toBe("individual_premium");
    expect(data.subscription.status).toBe("past_due");
    expect(data.subscription.grace_until).toBeTruthy();
    expect(await notifications(c.user.id, "subscription.past_due")).toBe(1);
    // A renewal during grace starts now.
    await activate(c.token, priceId);
    const sub = (await subs(c.user.id, "AND s.status = 'active'"))[0];
    expect(sub.current_period_end.getTime()).toBeGreaterThan(Date.now() + 27 * 86_400_000);
    await pool.query("UPDATE subscriptions SET current_period_end = now() - interval '5 days' WHERE id = $1", [sub.id]);
    await sync();
    const ended = (await pool.query("SELECT status, end_reason FROM subscriptions WHERE id = $1", [sub.id])).rows[0];
    expect(ended).toEqual({ status: "expired", end_reason: "grace_period_ended" });
    data = await overview(c.token);
    expect(data.plan.code).toBe("individual_free");
  });

  it("there is no grace period by default and a failed renewal does not extend", async () => {
    const { priceId } = await premium();
    const c = await makeCandidate();
    await activate(c.token, priceId);
    const renewal = await buy(c.token, priceId);
    await pay(renewal.id, { kind: "payment.failed" });
    await pool.query("UPDATE subscriptions SET current_period_end = now() - interval '1 second' WHERE user_id = $1 AND status = 'active'", [c.user.id]);
    expect(await planCode(c.token)).toBe("individual_free");
    expect((await subs(c.user.id, "AND p.code = 'individual_premium' AND s.status = 'expired'")).length).toBe(1);
  });

  it("sends the renewal reminder once", async () => {
    const { priceId } = await premium();
    const c = await makeCandidate();
    await activate(c.token, priceId);
    await pool.query("UPDATE subscriptions SET current_period_end = now() + interval '3 days' WHERE user_id = $1 AND status = 'active'", [c.user.id]);
    expect((await everyMinute()).reminders_sent).toBeGreaterThanOrEqual(1);
    await everyMinute();
    expect(await notifications(c.user.id, "subscription.expiring")).toBe(1);
  });
});

describe("brokers", () => {
  it("broker owners use the same billing with usage and terms", async () => {
    const { priceId } = await brokerPrice();
    const broker = await makeBroker();
    const data = (await call("GET", "brokers/subscription/", broker.token)).json().data;
    expect(data.audience).toBe("broker");
    expect(data.terms.auto_renew).toBe(false);
    expect(new Set(data.entitlements.map((e: { code: string }) => e.code))).toEqual(new Set(["max_clients", "daily_profile_views", "monthly_suggestions"]));
    expect(data.usage.active_clients).toBe(0);
    expect(await planCode(broker.token)).toBe("broker_free");
    await activate(broker.token, priceId);
    expect((await call("GET", "brokers/subscription/", broker.token)).json().data.plan.code).toBe("broker_starter");
    const ind = await premium();
    expect((await call("POST", `${BILL}checkout/`, broker.token, { price_id: ind.priceId })).statusCode).toBe(404);
    // Expiry falls back to the free broker limits.
    await pool.query("UPDATE subscriptions SET current_period_end = now() - interval '1 second' WHERE user_id = $1 AND status = 'active'", [broker.id]);
    const ents = (await call("GET", "brokers/subscription/", broker.token)).json().data.entitlements;
    expect(ents.find((e: { code: string }) => e.code === "max_clients").limit).toBe(2);
  });

  it("an unapproved broker cannot check out", async () => {
    const { priceId } = await brokerPrice();
    const broker = await makeBroker("pending");
    const r = await call("POST", `${BILL}checkout/`, broker.token, { price_id: priceId });
    expect(r.statusCode).toBe(403);
    expect(r.json().error.code).toBe("broker_not_approved");
  });
});

describe("privacy", () => {
  it("members see only their own orders and invoices", async () => {
    const { priceId } = await premium();
    const a = await makeCandidate({ name: "Asha Test" });
    const b = await makeCandidate({ name: "Bina Test" });
    const order = await activate(a.token, priceId);
    const inv = (await pool.query("SELECT id, number FROM invoices WHERE order_id = $1", [order.id])).rows[0];
    expect((await call("GET", `${BILL}orders/${order.id}/`, b.token)).statusCode).toBe(404);
    expect((await call("POST", `${BILL}orders/${order.id}/cancel/`, b.token)).statusCode).toBe(404);
    expect((await call("GET", `${BILL}invoices/${inv.id}/`, b.token)).statusCode).toBe(404);
    expect((await call("GET", `${BILL}invoices/${inv.id}/download/`, b.token)).statusCode).toBe(404);
    expect((await call("GET", `${BILL}payments/`, b.token)).json().data).toEqual([]);
    expect((await call("GET", `${BILL}invoices/`, b.token)).json().data).toEqual([]);
    const broker = await makeBroker();
    expect((await call("GET", `brokers/subscription/orders/${order.id}/`, broker.token)).statusCode).toBe(404);
    expect((await call("GET", `${BILL}payments/`, a.token)).json().data[0].invoice_id).toBe(inv.id);
    expect((await call("GET", `${BILL}invoices/${inv.id}/`, a.token)).json().data.number).toBe(inv.number);
    const dl = await call("GET", `${BILL}invoices/${inv.id}/download/`, a.token);
    expect(dl.statusCode).toBe(200);
    expect(String(dl.headers["content-disposition"])).toMatch(/^attachment;/);
    expect(dl.body).toContain(inv.number);
    expect(dl.body).not.toContain(a.user.phone);
    expect(dl.body).not.toContain("<script");
  });

  it("invoices and the audit trail cannot be changed", async () => {
    const { priceId } = await premium();
    const c = await makeCandidate();
    const order = await activate(c.token, priceId);
    await expect(pool.query("UPDATE invoices SET total = 1 WHERE order_id = $1", [order.id])).rejects.toThrow(/immutable/);
    await expect(pool.query("UPDATE audit_logs SET reason_text = 'x' WHERE actor_id = $1", [c.user.id])).rejects.toThrow(/immutable/);
  });
});

describe("admin billing", () => {
  it("a finance admin lists and filters payments and subscriptions", async () => {
    const { priceId } = await premium();
    const name = `Findme${randomUUID().slice(0, 6)} Test`;
    const c = await makeCandidate({ name });
    await activate(c.token, priceId);
    const failed = await buy(c.token, priceId);
    await pay(failed.id, { kind: "payment.failed" });
    const fin = await admin("finance_admin");
    const attention = (await call("GET", `${ADMIN}payments/?status=attention&q=${encodeURIComponent(name.split(" ")[0]!)}`, fin.token)).json().data;
    expect(attention.map((r: { id: string }) => r.id)).toEqual([failed.id]);
    const rows = (await call("GET", `${ADMIN}payments/?q=${encodeURIComponent(name.split(" ")[0]!)}`, fin.token)).json().data;
    expect(rows.length).toBe(2);
    expect(JSON.stringify(rows)).not.toContain(c.user.phone);
    expect(JSON.stringify(rows)).not.toContain('"phone"');
    const inv = (await pool.query("SELECT number FROM invoices WHERE user_id = $1", [c.user.id])).rows[0];
    expect((await call("GET", `${ADMIN}payments/?q=${inv.number}`, fin.token)).json().data[0].invoice_number).toBe(inv.number);
    const detail = (await call("GET", `${ADMIN}payments/${failed.id}/`, fin.token)).json().data;
    expect(detail.events[0].event_type).toBe("payment.failed");
    const subRows = (await call("GET", `${ADMIN}subscriptions/?status=active&audience=individual&q=${encodeURIComponent(name.split(" ")[0]!)}`, fin.token)).json().data;
    expect(subRows[0].user.full_name).toBe(name);
    expect(JSON.stringify(subRows[0].user)).not.toContain("email");
    const member = (await call("GET", `${ADMIN}billing/members/${c.user.id}/`, fin.token)).json().data;
    expect(member.plan.code).toBe("individual_premium");
    expect(member.orders.length).toBe(2);
    const support = await admin("support_admin");
    expect((await call("GET", `${ADMIN}payments/`, support.token)).statusCode).toBe(403);
    expect((await call("GET", `${ADMIN}subscriptions/`, support.token)).statusCode).toBe(403);
  });

  it("adjustments need the permission and a reason, and are audited", async () => {
    const { planId } = await premium();
    const c = await makeCandidate();
    const fin = await admin("finance_admin");
    const url = `${ADMIN}billing/members/${c.user.id}/adjust/`;
    expect((await call("POST", url, fin.token, { action: "grant", plan_id: planId, months: 1 })).statusCode).toBe(400);
    const r = await call("POST", url, fin.token, { action: "grant", plan_id: planId, months: 2, reason: "Goodwill after a support case" });
    expect(r.statusCode, r.body).toBe(200);
    expect(r.json().data.source).toBe("admin_grant");
    expect(await planCode(c.token)).toBe("individual_premium");
    const end = (await subs(c.user.id, "AND s.status = 'active'"))[0].current_period_end as Date;
    await call("POST", url, fin.token, { action: "extend", days: 10, reason: "Service outage compensation" });
    const extended = (await subs(c.user.id, "AND s.status = 'active'"))[0].current_period_end as Date;
    expect(extended.getTime()).toBe(end.getTime() + 10 * 86_400_000);
    const log = (await pool.query("SELECT actor_id, reason_text FROM audit_logs WHERE action = 'subscription.admin_extend' AND actor_id = $1", [fin.id])).rows[0];
    expect(log.reason_text).toBe("Service outage compensation");
    expect(await notifications(c.user.id, "subscription.adjusted")).toBe(2);
    await call("POST", url, fin.token, { action: "end_now", reason: "Requested by the member" });
    expect(await planCode(c.token)).toBe("individual_free");
    const wrong = await call("POST", url, fin.token, { action: "grant", plan_id: await planIdOf("broker_starter"), months: 1, reason: "Wrong plan type" });
    expect(wrong.json().error.code).toBe("invalid_plan");
    const mod = await admin("moderator");
    expect((await call("POST", url, mod.token, { action: "end_now", reason: "Not allowed for me" })).statusCode).toBe(403);
  });

  it("a refund needs a fresh authenticator code and completes only from the webhook", async () => {
    const { priceId } = await premium("499.00");
    const c = await makeCandidate();
    const order = await activate(c.token, priceId);
    const fin = await finance();
    const url = `${ADMIN}payments/${order.id}/refund/`;
    const body = { amount: "499.00", reason_code: "service_issue", reason_text: "Member could not use the service" };
    const refunds = async () => (await pool.query("SELECT * FROM refunds WHERE order_id = $1", [order.id])).rows;
    expect((await call("POST", url, fin.token, { ...body, mfa_code: fin.code() })).json().error.code).toBe("idempotency_key_required");
    const wrong = await call("POST", url, fin.token, { ...body, mfa_code: "000000" }, { "idempotency-key": "rf-1" });
    expect(wrong.json().error.code).toBe("mfa_code_invalid");
    expect(await refunds()).toEqual([]);
    const tooMuch = await call("POST", url, fin.token, { ...body, amount: "500.00", mfa_code: fin.code() }, { "idempotency-key": "rf-2" });
    expect(tooMuch.json().error.code).toBe("invalid_refund_amount");
    const ok = await call("POST", url, fin.token, { ...body, mfa_code: fin.code(1) }, { "idempotency-key": "rf-3" });
    expect(ok.statusCode, ok.body).toBe(201);
    const [refund] = await refunds();
    expect(refund.status).toBe("processing");
    expect(refund.requested_by_id).toBe(fin.id);
    expect((await orderRow(order.id)).status).toBe("paid");
    expect(await planCode(c.token)).toBe("individual_premium");
    const again = await call("POST", url, fin.token, { ...body, mfa_code: fin.code(-1) }, { "idempotency-key": "rf-3" });
    expect(again.statusCode, again.body).toBe(200);
    expect((await refunds()).length).toBe(1);
    const po = await orderRow(order.id);
    await sandboxPost({ ...captured(po.provider_order_id, "499.00", "refund.processed"), refund_id: refund.provider_refund_id });
    const after = await orderRow(order.id);
    expect(after.status).toBe("refunded");
    expect(after.refunded_amount).toBe("499.00");
    expect(await planCode(c.token)).toBe("individual_free");
    expect((await subs(c.user.id, "AND p.code = 'individual_premium'"))[0].status).toBe("refunded");
    expect(await notifications(c.user.id, "payment.refunded")).toBe(1);
    const audited = await pool.query("SELECT count(*)::int AS n FROM audit_logs WHERE action = 'payment.refund_requested' AND actor_id = $1", [fin.id]);
    expect(audited.rows[0].n).toBe(1);
    expect((await call("GET", `${BILL}invoices/`, c.token)).json().data[0].refunded_amount).toBe("499.00");
  });

  it("a partial refund keeps access, and payments.view alone cannot refund", async () => {
    const { priceId } = await premium("499.00");
    const c = await makeCandidate();
    const order = await activate(c.token, priceId);
    const fin = await finance();
    const url = `${ADMIN}payments/${order.id}/refund/`;
    const r = await call("POST", url, fin.token, { amount: "100.00", reason_code: "goodwill", reason_text: "Partial goodwill refund", mfa_code: fin.code() }, { "idempotency-key": "rp-1" });
    expect(r.statusCode, r.body).toBe(201);
    const refund = (await pool.query("SELECT provider_refund_id FROM refunds WHERE order_id = $1", [order.id])).rows[0];
    const po = await orderRow(order.id);
    await sandboxPost({ ...captured(po.provider_order_id, "100.00", "refund.processed"), refund_id: refund.provider_refund_id });
    const after = await orderRow(order.id);
    expect(after.status).toBe("partially_refunded");
    expect(after.refunded_amount).toBe("100.00");
    expect(await planCode(c.token)).toBe("individual_premium");
    // A role with payments.view only (granted for this test) cannot refund.
    const role = (await pool.query("SELECT id FROM roles WHERE code = 'support_admin'")).rows[0].id;
    const added = await pool.query(
      `INSERT INTO role_permissions (id, created_at, updated_at, permission, role_id) SELECT $1, now(), now(), 'payments.view', $2
        WHERE NOT EXISTS (SELECT 1 FROM role_permissions WHERE role_id = $2 AND permission = 'payments.view') RETURNING id`,
      [randomUUID(), role],
    );
    onTestFinished(async () => {
      if (added.rows[0]) await pool.query("DELETE FROM role_permissions WHERE id = $1", [added.rows[0].id]);
    });
    const support = await finance("support_admin");
    expect((await call("GET", `${ADMIN}payments/${order.id}/`, support.token)).statusCode).toBe(200);
    const refused = await call("POST", url, support.token, { amount: "1.00", reason_code: "goodwill", reason_text: "Should not be allowed", mfa_code: support.code() }, { "idempotency-key": "rp-2" });
    expect(refused.statusCode).toBe(403);
  });

  it("a refund is refused without a configured provider and does not leak", async () => {
    const fin = await finance();
    const saved = config.payments.provider;
    onTestFinished(() => {
      config.payments.provider = saved;
    });
    config.payments.provider = "";
    const r = await call(
      "POST",
      `${ADMIN}payments/00000000-0000-0000-0000-000000000000/refund/`,
      fin.token,
      { amount: "1.00", reason_code: "other", reason_text: "Synthetic check only", mfa_code: fin.code() },
      { "idempotency-key": "rn-1" },
    );
    expect([404, 503]).toContain(r.statusCode);
  });
});

describe("localisation", () => {
  it("checkout messages and the receipt follow the language", async () => {
    const { priceId } = await premium();
    const c = await makeCandidate();
    const r = await call("POST", `${BILL}checkout/`, c.token, { price_id: priceId }, { "accept-language": "ml" });
    expect(r.statusCode).toBe(201);
    expect(r.json().message).not.toBe("Complete the payment on the provider page. Your plan starts once the payment is confirmed.");
    await pay(r.json().data.id);
    const inv = (await pool.query("SELECT id FROM invoices WHERE order_id = $1", [r.json().data.id])).rows[0];
    const html = (await call("GET", `${BILL}invoices/${inv.id}/download/?lang=ml`, c.token)).body;
    expect(html).toContain('lang="ml"');
    expect(html).not.toContain("Payment receipt");
  });
});
