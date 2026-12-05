# THUDAKKAM — Phase 6 Report: Subscriptions, Payments and Premium Features

> Date: 2026-12-05 · Branch `claude/gracious-cannon-097swg`
> Scope: the product owner's Phase 6 prompt (plans, entitlements, payments, lifecycle, invoices, admin tools, broker plans, EN/ML interface, tests).
> Synthetic data only. **No real payment provider and no real prices**: D-2 (prices, limits) and D-6 (payment provider) are still open. Development prices are seeded only by `seed_dev_data` and are flagged and shown as placeholders ("Test price").

## 1. Summary

Phase 4 had a small billing boundary for brokers only: broker plans, a pending-order checkout refused as "not configured", and activation from a signed sandbox webhook. Phase 6 extends that same code into one billing system for members and brokers. Nothing was duplicated: the broker routes now call the shared billing API, and plan administration moved into the shared admin module.

| Layer | Delivered |
|---|---|
| Backend | <ul><li>Central entitlement service used by interests, shortlist, search and broker tools.</li><li>Individual plans (Free active, Premium inactive with no price).</li><li>Checkout with server-side amount and tax, idempotency keys, expiry, rate limit.</li><li>Webhooks: signature, timestamp tolerance, duplicate and replay protection, mismatch → review.</li><li>Lifecycle: renewal, scheduled or immediate plan change, cancel/resume, grace period (off by default), expiry, refunds, admin adjustments.</li><li>Immutable numbered invoices with configurable tax and seller details; printable EN/ML download.</li><li>Billing job every 15 minutes (Celery beat) and a management command.</li><li>4 migrations, 3 new tables, 16 billing settings, 3 new admin permissions, 17 new routes (§4).</li></ul> |
| Web: portal | `/candidate/subscription` with plans, usage, confirmation, order status, payment history, receipts; nav item "Subscription" |
| Web: broker dashboard | `/dashboard/plan` now uses the same billing pages (old page removed) |
| Web: admin dashboard | Plans (both audiences, archive, placeholder prices), Subscriptions (+ member billing and adjustments), Payments (+ detail, provider events, refunds with a fresh authenticator code) |
| Tests | <ul><li>995 backend tests; 47 new in `test_phase6_billing.py`.</li><li>35 web unit tests (1 new).</li><li>New 48-check browser end-to-end test against the sandbox provider.</li></ul> |

## 2. Implemented in this phase vs already existing

| Area | Already existed (Phase 4/5) | Added or changed in Phase 6 |
|---|---|---|
| Plans | `plans`, `plan_prices`; broker plans; admin create/edit/price for brokers | Individual audience; limits `daily_interests`, `max_shortlist`, flag `advanced_search`; archive; placeholder prices; admin for both audiences; per-plan subscriber count |
| Entitlements | Broker limits checked in `subscriptions.services.check_limit` | `subscriptions/entitlements.py` registry for both audiences; interest limit (falls back to the existing `interests.daily_limit` setting when no plan exists), shortlist cap, advanced search filters (community, sub-community, nakshatra, rashi); usage summary for the UI |
| Checkout | Price id only; pending order; refused with no provider | Idempotency-Key; one open order per member; order expiry; 5 per 10 minutes; tax computed from settings; enabled currency and market checks; placeholder prices only with the sandbox; plan-change and renewal kinds |
| Webhooks | Signature, amount/currency match, unique `(provider, event_id)` | Timestamp tolerance (300 s); payment/refund event types; `review` state for mismatch, unconfirmed or late payments; `confirm_payment` hook before activation |
| Lifecycle | pending/active/cancelled/expired/failed; cancel at period end | `scheduled`, `past_due`, `refunded`; renewal from period end; plan change at period end (default) or immediately; grace period; reminders; billing job |
| Invoices | — | Immutable `Invoice`, gap-free numbering per series and financial year, tax and seller snapshot, EN/ML printable download |
| Refunds | — | `Refund` model, provider `refund()` call, fresh MFA step-up, reason, idempotency, completion only from the refund webhook, partial refunds |
| Admin | Plans page (brokers), `payments.view` permission existed in the catalogue | Subscriptions and payments pages, member billing, adjustments with reason and audit, refunds; permissions `subscriptions.view`, `subscriptions.adjust`, `payments.refund` |
| Broker | Plan page, usage card, checkout via sandbox | Same billing pages and API as members; paid plans still grant no candidate data (test) |
| Notifications | Templates registry | `payment.succeeded/failed/refunded`, `subscription.scheduled/expiring/past_due/ended/adjusted` (EN/ML) |

## 3. Provisional choices (need product-owner confirmation)

None of these is a business decision taken on the owner's behalf: each is a configurable default chosen so that nothing is invented. Every one can be changed in Platform settings by a super admin or by editing plans.

| ID | Choice | Where to change |
|---|---|---|
| P6D-1 | **No auto-renew.** A plan ends at the end of its period; the member renews by paying again; a reminder is sent 7 days before the end. Recurring mandates need the live provider (D-6) | `billing.renewal_reminder_days` |
| P6D-2 | **Plan change at the end of the current period** by default; "immediate" replaces the current plan and the remaining time is forfeited. **No proration** and no credit: the prompt says not to invent prorating rules | `billing.plan_change_timing` |
| P6D-3 | **Grace period 0 days.** With a value > 0, a paid plan keeps its features (`past_due`) for that many days after the period ends | `billing.grace_period_days` |
| P6D-4 | **Tax mode "none".** Documents are titled "Receipt", not "Tax invoice"; seller name, address and tax id are blank. Inclusive and exclusive modes with a label and rate exist but no tax treatment is assumed | `billing.tax_mode`, `tax_label`, `tax_rate_bp`, `seller_*` |
| P6D-5 | **No refund policy is automated.** Refunds are made only by an admin with `payments.refund`, a reason and a fresh authenticator code; members are told to contact support. A full refund ends the plan; a partial refund keeps it | `billing.refund_revokes_access` |
| P6D-6 | Refund **dual control above a threshold (SD-14) is not built**: open decision | — |
| P6D-7 | `individual_free`: interests per day copied from the existing `interests.daily_limit` setting, shortlist unlimited, advanced search included — so **current member behaviour does not change**. From now on the Free plan's limit governs: changing the old `interests.daily_limit` setting has no effect while an individual plan exists (it remains only as the fallback) | Admin → Plans |
| P6D-8 | `individual_premium` is **inactive with no price**; its 30 interests a day is a placeholder | Admin → Plans |
| P6D-9 | Order expiry 30 minutes; 5 checkouts per 10 minutes; a new checkout cancels the member's older unpaid one | `billing.order_expiry_minutes`, `billing.checkout_attempts_per_10min` |
| P6D-10 | A payment that arrives for a cancelled, expired or failed order is **not** activated: the order goes to `review` for finance (refund reason "Paid after the order closed") | — |
| P6D-11 | Invoice numbers `TDK-2026-27-000001` (prefix, Indian financial year from April, 6-digit sequence) | `billing.invoice_prefix`, `billing.financial_year_start_month` |
| P6D-12 | Billing is offered to **candidates and broker owners** only. Guardians, and guardians paying for a candidate, are not covered — the prompt and PDF do not say who pays for a family-managed profile | — |
| P6D-13 | Admin adjustments (grant, extend, end now, cancel at period end, resume) move no money and need a reason (≥ 10 characters); the member is notified | — |
| P6D-14 | Billing settings are **super-admin only** (finance admins manage plans, payments and refunds but not tax or numbering) | `SUPER_ADMIN_ONLY_PREFIXES` |

## 4. Files and migrations

**Migrations** (all reversible; each was applied, reversed and re-applied on the development database):

| Migration | What |
|---|---|
| `subscriptions/0003_phase6_billing` | Plan, price and subscription fields and constraints (§ DATABASE_SCHEMA 3.9 "As built (Phase 6)") |
| `subscriptions/0004_seed_individual_plans` | `individual_free` (active) and `individual_premium` (inactive, no price); the reverse refuses if subscriptions use them |
| `payments/0002_phase6_billing` | Order fields, `invoices`, `invoice_counters`, `refunds`; back-fills `subtotal = amount` |
| `authentication/0007_billing_permissions` | Grants `payments.refund`, `subscriptions.view`, `subscriptions.adjust` to `finance_admin` |

**New backend files:** `subscriptions/entitlements.py`, `billing_api.py`, `admin_api.py`, `serializers.py`, `urls.py`, `tasks.py`, `management/commands/run_billing_jobs.py`; `payments/invoices.py`, `admin_api.py`, `templates/payments/invoice.html`, `management/commands/sandbox_event.py`.

**Changed backend files:** `subscriptions/models.py`, `services.py`; `payments/models.py`, `services.py`, `providers/__init__.py`; `brokers/views.py`, `serializers.py`, `admin_api.py` (plan views moved out); `matchmaking/services.py`, `views.py`; `guardians/views.py`; `core/platform_settings.py`, `admin_urls.py`, `management/commands/seed_dev_data.py`; `authentication/admin_permissions.py`; `notifications/templates_registry.py`; `config/urls.py`, `settings/base.py` (Celery beat); `locale/ml/LC_MESSAGES/django.po`.

**Routes (17 new).** Member: `billing/`, `billing/checkout/`, `billing/orders/{id}/`, `…/cancel/`, `billing/cancel/`, `billing/payments/`, `billing/subscriptions/`, `billing/invoices/`, `billing/invoices/{id}/`, `…/download/`. Admin: `plans/{id}/archive/`, `subscriptions/`, `billing/members/{id}/`, `…/adjust/`, `payments/`, `payments/{id}/`, `payments/{id}/refund/`. Webhook events: `refund.processed`, `refund.failed`, `payment.cancelled` added to the existing webhook route. Full table: API_SPECIFICATION §2.12a.

**Web:** `web/shared/components/billing/` (`billing.tsx`, `types.ts`, `index.ts`; export `@thudakkam/shared/billing`); portal pages under `app/[locale]/candidate/subscription/` (overview, `orders/[id]`, `payments`, `invoices`, `invoices/[id]`); broker pages under `app/[locale]/dashboard/plan/` (same five); admin `components/billing.tsx` and pages `plans`, `subscriptions`, `subscriptions/[userId]`, `payments`, `payments/[id]`; BFF: `Idempotency-Key` forwarding, query strings and receipt download for streamed responses, allow-lists; `DataTable` wrapper made a positioning context (a visually hidden header caused 14 px of horizontal scroll at 390 px); 208 EN + 208 ML strings (`billing.*`, `admin.billing.*`); unused `broker.plan.*` strings removed.

**Tests:** `tests/backend/test_phase6_billing.py` (new), `phase4_helpers.py` and `test_broker_security.py` (timestamped sandbox signature; mismatch now goes to `review`); `web/shared/test/app-configs.test.ts`; `tests/e2e/billing_flow.js` (new).

**Docs:** this report; API_SPECIFICATION §2.12a; DATABASE_SCHEMA §3.9; SYSTEM_ARCHITECTURE §14.5; PRODUCT_DECISIONS D-2, D-6; SECURITY_BACKLOG SEC-06; PAYMENT_SECURITY status; TESTING; `.env.example`.

## 5. Security and consent

- **Never trusting the browser.** No member route changes an order or subscription. Activation, renewal, plan change and refund completion happen only in `payments.services` after a signed, fresh, first-time provider event whose amount and currency match the server's order. Tested in the backend and end to end (forged signature 400, old timestamp 400, browser `PATCH` 405).
- **Brokers.** A paid broker plan raises limits only. `test_paid_broker_plan_never_grants_private_candidate_data` checks that contact details and private fields still need the candidate's own grant; chat remains disabled everywhere.
- **Isolation.** Orders and invoices are addressed by UUID and return 404 to anyone but the owner (backend tests and E2E).
- **Admin.** Every billing admin route needs the admin role, MFA in the session and the specific permission; refunds additionally need a fresh authenticator code; adjustments need a reason. All are audited.
- **Data minimisation.** No card, UPI or bank fields exist. Provider events keep only id, type, outcome and a SHA-256 of the body. Invoices keep the member's name only.
- **Secrets.** No secret is in the repository. The sandbox secret comes from the environment and the E2E run generated its own.

## 6. Blockers and required configuration

| Item | Needed from | Effect until then |
|---|---|---|
| **D-2** final prices, limits, trials, whether Premium ships | Product owner | Premium and paid broker plans stay inactive; members see "Payments are not available yet" in environments without the sandbox |
| **D-6** live payment provider (and app-store billing for mobile) | Product owner; then provider account, keys and webhook secret in the secrets manager (approval needed: paid third-party service) | Checkout and refunds refused as "not configured". A live adapter must implement `confirm_payment` with a real status query (SEC-06.05), hosted checkout (SEC-06.02) and redacted event storage |
| **SD-14** refund dual-control threshold | Product owner | Single finance admin with a fresh authenticator code can refund |
| Tax treatment (GST registration, place of supply, invoice wording) | Product owner + tax adviser | `tax_mode = none`; documents are receipts |
| Reconciliation (SEC-06.08) | Live provider's settlement API | Not built; finance reviews the "Needs attention" filter |
| Celery beat in deployed environments | Infrastructure (Phase 7) | Due transitions still apply when billing data is read, but reminders and order expiry need the job |
| Mobile billing screens | D-6 (app-store rules) | Flutter app has no billing screens in this phase |

## 7. Checks run

All on 2026-12-05 in the development container, against PostgreSQL 16 and Redis.

| Check | Command | Result |
|---|---|---|
| Backend tests | `python -m pytest` | **995 passed** (47 new in `test_phase6_billing.py`) |
| Migrations | `makemigrations --check --dry-run` | No changes detected |
| Migration reversibility | `migrate` → reverse to the previous migration of each app → `migrate` (development database) | Applied, reversed and re-applied cleanly |
| Translations | `compilemessages`; `python scripts/check_i18n.py` | Compiled; parity OK (470 backend, 1611 web strings) |
| Python lint and format | `ruff check .`; `ruff format --check backend tests scripts` | All checks passed; 191 files formatted |
| Brand tokens | `scripts/generate_brand_tokens.py --check` | OK |
| Web types | `npm run typecheck` (`web/`) | No errors (all five workspaces) |
| Web lint | `npm run lint` (`web/`) | No errors or warnings |
| Web unit tests | `npm run test` (`web/`) | 35 passed |
| Web production builds | `npx next build` in each of the four apps | All compiled |
| E2E: billing (sandbox) | `node tests/e2e/billing_flow.js` | **48/48** (twice) |
| E2E: admin | `admin_flow.js` | 36/36 |
| E2E: smoke | `web_smoke.js` | 23/23 |
| E2E: candidate journey | `candidate_flow.js` | 45/45 |
| E2E: guardian ⇄ candidate | `family_flow.js` | 28/28 * |
| E2E: broker ⇄ candidate | `broker_flow.js` | 29/29 * |

\* The first run of these two hit real daily limits (guardian invitations; the seeded candidate had already sent 10 interests that day in earlier runs) — the same limits as before Phase 6, now read from the Free plan. They passed after the limits were raised in the **local** development database for the run and restored afterwards (TESTING §5d). `broker_flow.js` was updated for two Phase 6 changes: placeholder prices may be offered but each must be labelled "Test price", and the admin Plans page now opens on member plans.

**Not run:** `pip-audit` and `npm audit` (network-dependent; run in CI), Flutter checks (the mobile app was not changed), any test against a live payment provider (none exists, D-6).

## 8. How to run locally

```bash
# 1. backend (from backend/), with a locally generated sandbox secret — never commit it
export PAYMENT_SANDBOX_SECRET=$(openssl rand -hex 32)
export PAYMENT_PROVIDER=sandbox PAYMENTS_ALLOW_SANDBOX=true
python manage.py migrate
DEV_SEED_PASSWORD='choose-a-synthetic-password' python manage.py seed_dev_data   # adds placeholder prices
python manage.py runserver 127.0.0.1:8000
```

```bash
# 2. web apps (from web/): build, then start portal 3001, broker 3002, admin 3003
npm run build
```

3. Sign in to the portal as `candidate.three@example.test`, open **Subscription**, choose the plan marked "Test price" and confirm. The order page waits for the provider.

```bash
# 4. play the provider (from backend/): sends a signed payment.captured for that order
python manage.py sandbox_event <order-id> --type payment.captured
```

5. The order page shows "Payment confirmed" and the receipt. In the admin dashboard (finance or super admin, with the authenticator) open **Payments** to see it and try a refund; `sandbox_event <order-id> --type refund.processed` completes it.
6. Billing jobs run every 15 minutes with Celery beat, or once with `python manage.py run_billing_jobs`.
