// End-to-end test of Phase 6 billing on the member portal (port 3001) and the admin dashboard
// (port 3003). Synthetic data only: the seed candidate Asha (candidate.three@example.test) buys
// the seeded individual plan at its PLACEHOLDER price through the sandbox provider. No real
// payment provider, no real money.
//
// The backend must run with PAYMENT_PROVIDER=sandbox, PAYMENTS_ALLOW_SANDBOX=true and a
// PAYMENT_SANDBOX_SECRET generated for the run (never committed); pass the same secret to this
// script. The script plays the provider: it signs webhooks exactly like the sandbox adapter.
//
// plans page → confirm → order page waiting → forged webhook refused → browser cannot mark the
// order paid → signed webhook → active + receipt → receipt download → another member cannot
// read the order → admin payments, events, refund with a fresh authenticator code → refund
// webhook → admin adjustment with reason → Malayalam → 390px.
const { chromium } = require("playwright");
const { fillSignInId } = require("./signin");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");

const OUT = process.env.E2E_OUT || path.join(os.tmpdir(), "thudakkam-e2e");
fs.mkdirSync(OUT, { recursive: true });
const PORTAL = process.env.PORTAL_URL || "http://localhost:3001";
const ADMIN = process.env.ADMIN_URL || "http://localhost:3003";
const API = process.env.API_URL || "http://127.0.0.1:8000";
const SEED_PASSWORD = process.env.DEV_SEED_PASSWORD;
const SANDBOX_SECRET = process.env.PAYMENT_SANDBOX_SECRET;
if (!SEED_PASSWORD) throw new Error("Set DEV_SEED_PASSWORD to the password used for seed_dev_data.");
if (!SANDBOX_SECRET) throw new Error("Set PAYMENT_SANDBOX_SECRET to the secret the backend was started with.");
const SECRET_FILE = path.join(OUT, "admin-secret.txt");
if (!fs.existsSync(SECRET_FILE)) throw new Error("Run web_smoke.js first: it enrols the admin authenticator.");
const ADMIN_TOTP = fs.readFileSync(SECRET_FILE, "utf8").trim();

const results = [];
const check = (name, ok, extra = "") => results.push(`${ok ? "PASS" : "FAIL"} ${name} ${extra}`);
const visible = (locator, timeout = 10000) => locator.first().waitFor({ timeout }).then(() => true, () => false);
const shot = (page, name) => page.screenshot({ path: path.join(OUT, `billing-${name}.png`), fullPage: true });
const settle = (page) => page.waitForLoadState("networkidle").catch(() => undefined);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function totpAt(secret, counter) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const c of secret.replace(/=+$/, "")) bits += alphabet.indexOf(c).toString(2).padStart(5, "0");
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac("sha1", key).update(buf).digest();
  const o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1e6).padStart(6, "0");
}
const nowCounter = () => Math.floor(Date.now() / 30000);
let lastCounter = 0;
/** A code the backend has not seen yet (it refuses a time step it already accepted). */
async function freshCode() {
  while (nowCounter() + 1 <= lastCounter) await sleep(1000);
  lastCounter = nowCounter() + 1;
  return totpAt(ADMIN_TOTP, lastCounter);
}

async function signIn(page, base, identifier, landing) {
  await page.goto(`${base}/en/login`);
  await fillSignInId(page, identifier);
  await page.getByLabel("Password", { exact: true }).fill(SEED_PASSWORD);
  const [resp] = await Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/auth/login") && r.request().method() === "POST"),
    page.getByRole("button", { name: "Continue" }).click(),
  ]);
  const code = (await resp.json()).data?.dev_code;
  if (!code) throw new Error("no dev_code");
  await page.getByLabel("Verification code").fill(code);
  await page.getByRole("button", { name: "Sign in" }).click();
  if (landing) await page.waitForURL(landing, { timeout: 15000 }).catch((e) => { throw new Error(`${identifier} did not land on ${landing}: now ${page.url()}`); });
}

/** A call through the app's own BFF from inside the signed-in page (same cookies and CSRF token). */
function bff(page, method, apiPath, body, headers = {}) {
  return page.evaluate(
    async ({ method, apiPath, body, headers }) => {
      const name = document.querySelector('meta[name="csrf-cookie"]')?.content ?? "th-csrf";
      const csrf = document.cookie.split("; ").find((c) => c.startsWith(`${name}=`))?.split("=")[1] ?? "";
      const res = await fetch(`/api/backend/${apiPath}`, {
        method,
        headers: { Accept: "application/json", "Content-Type": "application/json", "x-csrf-token": decodeURIComponent(csrf), ...headers },
        body: body ? JSON.stringify(body) : undefined,
      });
      return { status: res.status, json: await res.json().catch(() => null), headers: Object.fromEntries(res.headers.entries()) };
    },
    { method, apiPath, body, headers },
  );
}

/** Plays the payment provider: a webhook signed like the sandbox adapter. */
async function webhook(payload, { secret = SANDBOX_SECRET, stamp = Math.floor(Date.now() / 1000) } = {}) {
  const body = JSON.stringify(payload);
  const sig = crypto.createHmac("sha256", secret).update(`${stamp}.${body}`).digest("hex");
  const res = await fetch(`${API}/api/v1/payments/webhooks/sandbox/`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Sandbox-Signature": sig, "X-Sandbox-Timestamp": String(stamp) },
    body,
  });
  return res.status;
}

(async () => {
  const browser = await chromium.launch();
  const ctx = () => browser.newContext({ viewport: { width: 1280, height: 900 } });
  const asha = await (await ctx()).newPage();
  const anu = await (await ctx()).newPage();
  const adm = await (await ctx()).newPage();
  const errors = [];
  for (const p of [asha, adm]) p.on("pageerror", (e) => errors.push(e.message));
  const BASE = `${PORTAL}/en/candidate/subscription`;

  try {
    await signIn(adm, ADMIN, "superadmin@example.test");
    await adm.getByLabel("Authenticator code").fill(await freshCode());
    await adm.getByRole("button", { name: "Verify" }).click();
    await adm.waitForURL((u) => u.pathname === "/en/dashboard", { timeout: 15000 }).catch(() => { throw new Error(`admin did not reach dashboard: ${adm.url()}`); });
    await signIn(asha, PORTAL, "candidate.three@example.test", /\/(en\/)?(account|candidate\/profile)/);
    await signIn(anu, PORTAL, "candidate.one@example.test", /\/(en\/)?(account|candidate\/profile)/);
    check("admin (with authenticator) and two candidates signed in", true);

    // ---- tidy up: an open checkout from an earlier run would be replaced anyway; cancel it
    const before = await bff(asha, "GET", "billing/");
    if (before.json?.data?.pending_checkout) await bff(asha, "POST", `billing/orders/${before.json.data.pending_checkout.id}/cancel/`, {});
    const startedOn = before.json?.data?.plan?.code;

    // ---- 1. plans page: current plan, usage, the paid plan at a marked test price
    await asha.goto(BASE);
    check("subscription page loads", await visible(asha.getByRole("heading", { name: "Your plan", level: 1 })));
    check("usage of the current plan is shown", await visible(asha.getByText(/^Usage on /)));
    check("interest limit is listed as a plan feature", await visible(asha.getByText("Interests you can send")));
    check("development price is marked as a test price", await visible(asha.getByText("Test price")));
    check("payment note says the plan starts only after provider confirmation", await visible(asha.getByText(/A paid plan starts only after the payment provider confirms/)));
    await shot(asha, "01-plans");

    // ---- 2. confirm: price, terms, then checkout
    await asha.getByRole("button", { name: /^(Choose|Renew): / }).first().click();
    const dialog = asha.getByRole("dialog");
    check("confirmation shows the terms before paying", await visible(dialog.getByText(/does not renew automatically/)));
    check("confirmation shows the checkout expiry", await visible(dialog.getByText(/The checkout expires if it is not paid within/)));
    check("confirmation warns about the test price", await visible(dialog.getByText(/development test price/)));
    await shot(asha, "02-confirm");
    await dialog.getByRole("button", { name: "Continue to payment" }).click();
    await asha.waitForURL(/\/candidate\/subscription\/orders\/[0-9a-f-]{36}$/, { timeout: 15000 });
    const orderId = asha.url().split("/").pop();
    check("order page waits for the provider", await visible(asha.getByText("Waiting for confirmation")));
    check("sandbox order is labelled test mode", await visible(asha.getByText("Test mode")));
    await shot(asha, "03-waiting");

    const order = (await bff(asha, "GET", `billing/orders/${orderId}/`)).json.data;
    check("server set the order amount", order.status === "pending" && Number(order.amount) > 0, `${order.status} ${order.amount}`);
    const providerOrderId = `sbx_${orderId.replace(/-/g, "")}`;
    const event = (type, extra = {}) => ({ id: `evt_${crypto.randomBytes(8).toString("hex")}`, type, order_id: providerOrderId, amount: order.amount, currency: order.currency, ...extra });

    // ---- 3. nothing the browser or a forger sends can mark it paid
    const forged = await webhook(event("payment.captured"), { secret: "not-the-secret" });
    check("webhook with a wrong signature is refused", forged === 400 || forged === 401 || forged === 403, `status=${forged}`);
    const stale = await webhook(event("payment.captured"), { stamp: Math.floor(Date.now() / 1000) - 3600 });
    check("webhook with an old timestamp is refused", stale >= 400 && stale < 500, `status=${stale}`);
    const browserClaim = await bff(asha, "PATCH", `billing/orders/${orderId}/`, { status: "paid" });
    check("browser cannot change the order status", browserClaim.status === 405 || browserClaim.status === 403, `status=${browserClaim.status}`);
    const still = (await bff(asha, "GET", `billing/orders/${orderId}/`)).json.data;
    check("order is still pending after refused attempts", still.status === "pending", still.status);

    // ---- 4. another member cannot read this order (IDOR)
    const idor = await bff(anu, "GET", `billing/orders/${orderId}/`);
    check("another member cannot read the order", idor.status === 404, `status=${idor.status}`);

    // ---- 5. the signed provider event activates the plan; the open page notices by polling
    const captured = event("payment.captured", { payment_id: `sbx_pay_${crypto.randomBytes(6).toString("hex")}` });
    check("signed webhook accepted", (await webhook(captured)) === 200);
    check("duplicate delivery of the same event is harmless", (await webhook(captured)) === 200);
    check("order page shows the payment confirmed", await visible(asha.getByText("Payment confirmed"), 20000));
    await shot(asha, "04-paid");
    await asha.getByRole("link", { name: "View receipt" }).click();
    await asha.waitForURL(/\/invoices\/[0-9a-f-]{36}$/, { timeout: 15000 });
    const invoiceId = asha.url().split("/").pop();
    check("receipt shows a number from the configured series", await visible(asha.getByText(/Receipt TDK-\d{4}-\d{2}-\d{6}/)));
    check("receipt is marked as a sandbox test", await visible(asha.getByText(/Test receipt from the development sandbox/)));
    await shot(asha, "05-receipt");
    const download = await asha.evaluate(async (url) => {
      const r = await fetch(url);
      return { status: r.status, disposition: r.headers.get("content-disposition") ?? "", type: r.headers.get("content-type") ?? "", text: await r.text() };
    }, `/api/backend/billing/invoices/${invoiceId}/download/?lang=en`);
    check("receipt downloads as a file", download.status === 200 && /attachment/.test(download.disposition) && /text\/html/.test(download.type), `${download.status} ${download.disposition}`);
    check("downloaded receipt has the number", /TDK-\d{4}-\d{2}-\d{6}/.test(download.text));
    const idorInvoice = await bff(anu, "GET", `billing/invoices/${invoiceId}/`);
    check("another member cannot read the receipt", idorInvoice.status === 404, `status=${idorInvoice.status}`);

    await asha.goto(BASE);
    const overview = (await bff(asha, "GET", "billing/")).json.data;
    check(
      "plan is active after the provider confirmed",
      ["active", "scheduled"].includes(overview.subscription?.status) || overview.scheduled !== null,
      `${startedOn} → ${overview.plan?.code} ${overview.subscription?.status}`,
    );
    check("current plan card shows the status", await visible(asha.getByText("Active")));
    await asha.goto(`${BASE}/payments`);
    check("payment history lists the payment", await visible(asha.getByText("Paid")));

    // ---- 6. admin: payments, provider events (no bodies), refund with a fresh code
    await adm.goto(`${ADMIN}/en/payments`);
    check("admin payments list loads", await visible(adm.getByRole("heading", { name: "Payments", level: 1 })));
    check("admin sees the member's payment", await visible(adm.getByText("Asha Candidate")));
    await shot(adm, "06-admin-payments");
    await adm.goto(`${ADMIN}/en/payments/${orderId}`);
    check("admin sees provider events", await visible(adm.getByText("payment.captured")));
    check("admin sees the refund form", await visible(adm.getByLabel("Authenticator code")));
    const wrong = await bff(adm, "POST", `admin/payments/${orderId}/refund/`, { amount: "0.50", reason_code: "goodwill", reason_text: "E2E refund with a wrong code", mfa_code: "000000" }, { "Idempotency-Key": crypto.randomUUID() });
    check("refund without a valid authenticator code is refused", wrong.status === 400 || wrong.status === 403, `status=${wrong.status}`);
    await adm.getByLabel("Refund amount").fill("0.50");
    await adm.getByLabel("Explanation").fill("E2E partial refund (synthetic)");
    await adm.getByLabel("Authenticator code").fill(await freshCode());
    const [refundResp] = await Promise.all([
      adm.waitForResponse((r) => r.url().includes(`/admin/payments/${orderId}/refund`) && r.request().method() === "POST"),
      adm.getByRole("button", { name: "Send refund" }).click(),
    ]);
    const refundBody = await refundResp.json();
    check("refund sent to the provider", refundResp.status() === 201, `status=${refundResp.status()}`);
    check("admin sees the refund processing", await visible(adm.getByText(/A refund is being processed/)));
    const refund = refundBody.data.refunds.find((r) => r.status === "processing");
    check("refund webhook accepted", (await webhook(event("refund.processed", { amount: refund.amount, refund_id: refund.provider_refund_id }))) === 200);
    await adm.reload();
    check("order shows the partial refund", await visible(adm.getByText("Partly refunded")));
    await shot(adm, "07-admin-refund");
    await asha.goto(`${BASE}/orders/${orderId}`);
    check("member sees the refunded amount", await visible(asha.getByText(/has been refunded/)));

    // ---- 7. admin adjustment needs a reason and is audited
    await adm.goto(`${ADMIN}/en/subscriptions`);
    check("admin subscriptions list loads", await visible(adm.getByRole("heading", { name: "Subscriptions", level: 1 })));
    const userId = (await bff(adm, "GET", `admin/payments/${orderId}/`)).json.data.user.id;
    await adm.goto(`${ADMIN}/en/subscriptions/${userId}`);
    check("member billing page loads", await visible(adm.getByText("Adjust subscription")));
    await adm.getByLabel("Days").fill("3");
    await adm.getByLabel("Reason", { exact: true }).fill("E2E goodwill extension (synthetic)");
    const [adjResp] = await Promise.all([
      adm.waitForResponse((r) => r.url().includes("/adjust") && r.request().method() === "POST"),
      adm.getByRole("button", { name: "Apply" }).click(),
    ]);
    check("adjustment applied", adjResp.status() === 200, `status=${adjResp.status()}`);
    const audit = await bff(adm, "GET", "admin/audit-logs/?action=subscription.admin_extend");
    check("adjustment is in the audit log", audit.status === 200 && JSON.stringify(audit.json).includes("E2E goodwill extension"), `status=${audit.status}`);
    await shot(adm, "08-admin-member");

    // ---- 8. Malayalam and small screens
    await asha.goto(`${PORTAL}/ml/candidate/subscription`);
    await settle(asha);
    check("Malayalam subscription page", await visible(asha.getByRole("heading", { name: "നിങ്ങളുടെ പ്ലാൻ", level: 1 })));
    await shot(asha, "09-ml");
    await asha.setViewportSize({ width: 390, height: 844 });
    for (const p of ["", "/payments", `/orders/${orderId}`, `/invoices/${invoiceId}`]) {
      await asha.goto(`${BASE}${p}`);
      await settle(asha);
      const overflow = await asha.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      check(`no horizontal scroll at 390px on subscription${p || "/"}`, overflow <= 1, `overflow=${overflow}`);
    }
    await shot(asha, "10-mobile");
    check("no page errors", errors.length === 0, errors.slice(0, 3).join(" | "));
  } catch (error) {
    check("unexpected error", false, String(error).split("\n")[0]);
    await shot(asha, "zz-member-error").catch(() => undefined);
    await shot(adm, "zz-admin-error").catch(() => undefined);
  } finally {
    await browser.close();
  }
  console.log(results.join("\n"));
  const failed = results.filter((r) => r.startsWith("FAIL")).length;
  const passed = results.filter((r) => r.startsWith("PASS")).length;
  console.log(`\n${passed}/${passed + failed} passed`);
  process.exit(failed ? 1 : 0);
})();
