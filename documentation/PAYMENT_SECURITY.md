# THUDAKKAM — Payment Security

> Status: **Design proposed for product-owner review (2026-12-04); partly implemented in Phase 6 (2026-12-05) with a sandbox provider only.** No live provider is selected (D-6 / SD-8). Built and tested: server-side orders (§5, with Idempotency-Key, expiry and rate limit), signed and time-limited webhooks with replay protection (§6 steps 1–3, 6–7; processed inline, not in Celery), the `review` state on any mismatch, the entitlement state machine (§7, with `scheduled`; no client endpoint activates anything), refunds with permission, fresh TOTP step-up, reason, idempotency and webhook completion (§8, **without** SD-14 dual control), data minimisation in the schema (§10) and immutable numbered invoices with owner-only access (§10). Not built: the authoritative provider status query (§6 step 5 — needs a live adapter), hosted checkout and its CSP (§4), reconciliation (§9), fraud alerts (§11), app-store billing (§13), Secrets Manager wiring (§14). Per-control status: SEC-06 in [SECURITY_BACKLOG](SECURITY_BACKLOG.md); as built: [PHASE_6_REPORT](PHASE_6_REPORT.md), API_SPECIFICATION §2.12a. Payment flow diagram: SECURITY_ARCHITECTURE §4.
> Launch currency is **INR** (D-1). The design is **AED-ready**, with AED prices disabled until the UAE launch.
> Not legal or compliance advice. The PCI DSS scope, RBI requirements (payment aggregator rules, recurring-payment e-mandates), GST invoicing and app-store billing rules must be confirmed with the chosen provider, the acquirer and qualified advisers.

## 1. Non-negotiable rules

1. THUDAKKAM never receives, stores, processes or logs full card numbers, CVV or CVC, card expiry, UPI PINs or netbanking credentials.
2. The client never decides the amount or currency; the server derives them from the price table.
3. **A frontend redirect, return URL or client message never activates a subscription.** Activation happens only on the server, after a verified provider webhook **and** an authoritative status check with the provider API.
4. Every webhook is signature-verified and idempotent.
5. Refunds need explicit permission, step-up authentication, a reason and an audit record.
6. Payment secrets live in the secrets manager, with test and live keys separated by environment.

## 2. Responsibilities: provider vs THUDAKKAM

| Area | Payment provider | THUDAKKAM |
|---|---|---|
| Card and UPI data capture, storage, tokenisation | **Yes** (hosted checkout or SDK; their PCI DSS Level 1 environment) | Never touches it |
| PCI DSS compliance of the payment page | **Yes** | Keep our own scope minimal (hosted checkout); complete the self-assessment the acquirer requires; protect the page that launches checkout (CSP, integrity) |
| 3-D Secure, additional factor of authentication, RBI e-mandate flows | **Yes** | Use the provider's supported flows; never build our own |
| Fraud screening of the transaction (card network level) | **Yes** (provider risk engine) | Account-level abuse monitoring (§11) |
| Webhook signing | **Yes** (signs events) | Verify signatures; idempotency; replay protection |
| Order amount, currency, plan, user binding | — | **Yes** (server-side, §5) |
| Entitlement activation | — | **Yes** (only after verification, §6–§7) |
| Refund execution | **Yes** (moves money) | **Yes**: decides, authorises and audits refunds (§8) |
| Settlement and reports | **Yes** | Daily reconciliation (§9) |
| Invoices, GST | Provider may offer tooling | **Yes**: numbered, immutable invoices (§10) |
| Secrets (API keys, webhook secrets) | Issues them | Stores and rotates them securely (§14) |
| Data residency of payment data in India (RBI) | **Yes** for their systems | Choose a compliant provider; keep our payment records in India (SD-5) |
| Disputes and chargebacks | Provides the process | Responds with evidence; monitors rates |

## 3. Provider selection criteria (SEC-06.01)

Score each candidate (e.g. Razorpay, Cashfree, PayU, Stripe India; later Telr, Network International or Checkout.com for the UAE) on:

| # | Criterion |
|---|---|
| 1 | Current PCI DSS Level 1 attestation of compliance |
| 2 | Hosted checkout page or embedded iframe / mobile SDK, so card data never touches our servers |
| 3 | HMAC-signed webhooks with documented verification, event IDs and retries |
| 4 | API to fetch authoritative payment and order status |
| 5 | Idempotency support on order creation and refunds |
| 6 | RBI payment-aggregator authorisation; RBI data-storage compliance |
| 7 | UPI, cards, netbanking, wallets; recurring payments (e-mandate) if subscriptions auto-renew |
| 8 | Refund API with partial refunds; dispute and chargeback tooling |
| 9 | Settlement and report APIs for reconciliation |
| 10 | Separate test and live environments; restricted API key scopes; dashboard 2FA and roles |
| 11 | AED support or a clear path to a UAE provider through the same abstraction |
| 12 | Data processing terms acceptable under DPDP |

## 4. Hosted checkout (SEC-06.02)

- **Web:** redirect to, or embed, the provider's hosted checkout. No THUDAKKAM-rendered card or UPI fields.
- **Mobile:** the provider's official SDK, which uses its own secure UI.
- The checkout-launch page has a strict CSP: `script-src` and `frame-src` list only the provider's documented domains. No third-party scripts appear on that page.
- Target the lightest PCI self-assessment scope available for fully outsourced card entry. The exact SAQ type is confirmed with the provider and acquirer.

## 5. Order creation (SEC-06.03)

1. The client sends `POST /api/v1/checkout/ {plan_price_id, coupon_code?}`. It never sends an amount.
2. The server loads the plan price (`subscription_plans`: exact `numeric` price, currency, active flag, market). It rejects inactive or disabled-currency prices (AED until enabled).
3. The server applies coupon rules on the server.
4. The server creates the provider order with our order ID as the receipt or reference and an idempotency key.
5. The server stores a `checkout_orders` row (proposed table, DATABASE_SCHEMA §9): user, plan, expected amount and currency, provider order ID, idempotency key, `status=pending`, created time and expiry.
6. The server returns only what the client needs to open checkout: the provider order ID and a public key ID. No secrets.

The checkout throttle allows 5 orders per 10 minutes per user and one pending order per price (CLOUD_INFRASTRUCTURE §5).

## 6. Webhooks and authoritative verification (SEC-06.04, SEC-06.05)

Endpoint: `POST /api/v1/webhooks/payments/{provider}/`. No user authentication is required, because the signature is the authentication.

1. Read the **raw** request body (before JSON parsing).
2. Verify the signature with HMAC and the webhook secret, using a **constant-time** comparison. Check the timestamp tolerance where the provider sends one. Failure → `400`, nothing processed, metric incremented (alert A-07).
3. Insert into `webhook_events` (existing design, unique `(provider, event_id)`). If the event ID already exists → `200`, ignored as a replay.
4. Return `200` quickly. Processing happens in a Celery task inside a database transaction.
5. In processing, **fetch the payment or order from the provider API** and require:
   - status is captured or paid;
   - amount and currency equal the stored expectation;
   - the provider order ID maps to our order, and our order belongs to the expected user;
   - the order is still `pending`, and not expired or cancelled.
6. If everything matches, activate the entitlement, create the invoice and write an audit entry, all in one transaction. If anything differs, set the order to `review`, do not activate, and alert (A-08).
7. Unknown event types are recorded and ignored.

The same verification pattern applies to identity-verification provider callbacks (`/webhooks/verification/{provider}/`).

Cloudflare skips challenges on webhook paths but keeps them rate-limited (CLOUD_INFRASTRUCTURE §4.3 C-4). The provider's published IP ranges may be allow-listed as an extra layer, never instead of signature verification.

## 7. Entitlement state machine (SEC-06.06)

```mermaid
stateDiagram-v2
  [*] --> pending: order created (server)
  pending --> active: verified webhook + authoritative status
  pending --> failed: provider failure event
  pending --> expired: no payment before order expiry
  pending --> review: amount/currency/user mismatch
  active --> past_due: renewal payment failed
  past_due --> active: verified renewal payment
  past_due --> expired: grace period ends
  active --> cancelled: user cancels (access until period end)
  active --> refunded: refund completed (verified refund webhook)
  review --> active: finance resolves with authoritative evidence (audited)
  review --> failed
```

- `failed`, `expired` (unpaid) and `review` apply to the checkout order (`checkout_orders.status`). The other states are subscription states (`subscriptions.status`, DATABASE_SCHEMA §3.9).
- The return URL page only shows "We are confirming your payment" and polls `GET /api/v1/orders/{id}/` (owner-only).
- There is **no** client-callable endpoint that activates, extends or upgrades a subscription.
- Usage counters and feature checks read the entitlement on the server for every request (P-05).

## 8. Refunds (SEC-06.07, SD-14)

| Control | Detail |
|---|---|
| Who | `finance_admin` permission only. Support and moderators cannot refund |
| Authentication | Password + OTP + TOTP session, plus a **fresh TOTP step-up** for each refund |
| Reason | Required reason code + note |
| Dual control | A second finance admin approves refunds above the threshold set by the product owner (SD-14) |
| Idempotency | One refund request per (payment, idempotency key); duplicate clicks do not double-refund |
| State | Updated only by the verified refund webhook |
| Audit | Actor, approver, amount, reason, provider refund ID |
| Monitoring | Refund spike alert (A-09) |

## 9. Reconciliation (SEC-06.08)

A daily Celery job:

1. Pulls the provider's payments and settlements for the previous day (and refunds and disputes).
2. Compares them with `checkout_orders`, `payment_transactions`, subscriptions and invoices.
3. Reports:
   - payments with no local order or no activation (missed webhook);
   - activations with no captured payment;
   - amount or currency mismatches;
   - refunds not reflected locally.
4. Alerts finance and security on any mismatch (A-08). A weekly summary is sent even when there is none.

## 10. Payment data minimisation and invoices (SEC-06.09, SEC-06.14)

| Stored | Not stored, ever |
|---|---|
| Provider order, payment and refund IDs | Full card number (PAN) |
| Amount (exact decimal), currency, status, timestamps | CVV / CVC |
| Method type (card, UPI, netbanking, wallet) | Card expiry |
| Card network and last 4 digits, **only** if the provider returns them | UPI PIN, netbanking credentials |
| Invoice number, GST fields, billing name and state as required for tax | Unredacted raw provider payloads (proposed: keep an allow-listed, redacted copy plus a hash; DATABASE_SCHEMA §9) |

- Logs never include payment payloads; the redaction filter (SEC-04.04) covers card-like numbers as a backstop.
- **Invoices:** UUID in URLs; visible to the owner and finance only (IDOR tests); immutable once issued; corrections by credit note. They are retained for the period required by tax law (PRIVACY_AND_DATA_PROTECTION §6), and survive account deletion in minimised form.

## 11. Fraud and abuse monitoring (SEC-06.10)

Alerts on:

- failed-payment velocity per user and per IP (card testing);
- many distinct payment methods on one account;
- repeated checkout creation without payment;
- refund ratio, dispute or chargeback spikes;
- payments from accounts created minutes earlier, combined with other risk signals.

Action thresholds are set with the provider's risk team. Accounts are not suspended automatically without human review.

## 12. Multi-currency readiness (SEC-06.11)

- Every price, order, invoice and refund carries `currency` (ISO 4217) and an exact amount: PostgreSQL `numeric` as in DATABASE_SCHEMA §3.9, converted to integer minor units only at the provider boundary. No floating-point money anywhere.
- Plans have price rows per market. AED rows exist but are disabled (D-1); checkout rejects disabled currencies.
- The provider is routed per currency or market through the provider abstraction (INR → Indian provider; AED → UAE provider later).
- Tax logic is per market (GST now; UAE VAT later).

## 13. App-store billing (SEC-06.12, D-6)

If Apple or Google policy requires in-app purchase for digital subscriptions sold inside the mobile app:

- Verify receipts and transactions **server-side**: App Store Server API, Google Play Developer API.
- Process store server notifications (App Store Server Notifications, Google Real-time Developer Notifications) idempotently.
- Map store products to the same entitlement state machine (§7).
- Never trust the device's claim of purchase.
- Keep the store credentials (keys, service account) in Secrets Manager.

## 14. Payment secrets (SEC-06.13)

- Provider API keys and webhook secrets live in AWS Secrets Manager, per environment. **Live keys exist only in production**; staging and development use test or sandbox keys.
- Rotation runbook: create the new secret → deploy → verify webhooks → revoke the old key.
- Provider dashboard accounts use 2FA and least-privilege roles; reviewed quarterly (SEC-10.06).

## 15. Payment security tests

ST-PAY-01 to ST-PAY-12 in SECURITY_TEST_PLAN §3.8.
