# THUDAKKAM — Testing

> **Synthetic data only (rule 10).** Tests, fixtures, seeds and screenshots use made-up names, `example.test` email addresses and unassigned `+91 90000 0000x` numbers. Never copy production personal data into a test, a fixture or a local database.

Every suite below runs in CI ([.github/workflows/ci.yml](../.github/workflows/ci.yml)) on each push and pull request, except the browser end-to-end test, which needs the full stack running.

## 1. Summary

| Suite | Command (from) | Tests at end of Phase 8 |
|---|---|---|
| Backend (pytest, PostgreSQL) | `python -m pytest` (repository root) | 1171 |
| Web shared package (Vitest) | `npm run test` (`web/`) | 35 (47 after the frontend increment of 2026-12-07) |
| Mobile (flutter_test) | `flutter test` (`mobile_app/`) | 39 |
| Web end-to-end (Playwright) | `node tests/e2e/web_smoke.js` (repository root) | 24 checks |
| Guardian ⇄ candidate end-to-end (Playwright) | `node tests/e2e/family_flow.js` (repository root) | 28 checks |
| Broker ⇄ candidate end-to-end (Playwright) | `node tests/e2e/broker_flow.js` (repository root) | 29 checks |
| Admin and platform end-to-end (Playwright) | `node tests/e2e/admin_flow.js` (repository root) | 36 checks |
| Candidate journey end-to-end (Playwright) | `node tests/e2e/candidate_flow.js` (repository root) | 45 checks |
| Billing end-to-end, sandbox provider (Playwright) | `node tests/e2e/billing_flow.js` (repository root) | 48 checks |
| Messaging and notifications end-to-end (Playwright) | `node tests/e2e/messaging_flow.js` (repository root) | 32 checks |
| Data export, accessibility basics, 390 px layouts (Playwright) | `node tests/e2e/privacy_flow.js` (repository root) | 32 checks |
| Profile pause/resume and appeals end-to-end (Playwright) | `node tests/e2e/appeals_flow.js` (repository root; run with the backend's environment so it can add a synthetic warning) | 13 checks |
| Public homepage and quick search end-to-end (Playwright) | `node tests/e2e/home_flow.js` (repository root) | 16 checks |
| Signed appeal link for suspended members end-to-end (Playwright) | `node tests/e2e/appeal_link_flow.js` (repository root; needs the backend appeal-link routes from PR 14 and the backend's environment) | 10 checks |
| Guided onboarding for a new candidate end-to-end (Playwright) | `node tests/e2e/onboarding_flow.js` (repository root) | 24 checks |
| Photo-first Discover (recommendations, search, recently viewed) end-to-end (Playwright) | `node tests/e2e/discover_flow.js` (repository root; seeded candidate, DEV_SEED_PASSWORD) | 13 checks |
| Local load test (standard library; local hosts only) | `python3 tests/load/local_load_test.py` (repository root) | pass/fail on error rate and p95 |

Static checks, also in CI:

| Check | Command |
|---|---|
| Python lint and formatting | `ruff check .` and `ruff format --check backend tests scripts` |
| Missing migrations | `cd backend && python manage.py makemigrations --check --dry-run` |
| Translations compile | `cd backend && python manage.py compilemessages` |
| EN/ML key and placeholder parity (backend, web, mobile) | `python scripts/check_i18n.py` |
| Brand tokens up to date + WCAG contrast | `python scripts/generate_brand_tokens.py --check` |
| Web types, lint, production build | `npm run typecheck`, `npm run lint`, `npm run build` (`web/`) |
| Dart formatting and analysis | `dart format --output=none --set-exit-if-changed lib test`, `flutter analyze` (`mobile_app/`) |
| Known-vulnerable dependencies | `pip-audit -r backend/requirements/prod.txt`; `npm audit --omit=dev --audit-level=high` (`web/`) |

## 2. Backend

Requirements: PostgreSQL 16 reachable at `DATABASE_URL` (default `postgres://thudakkam:thudakkam@localhost:5432/thudakkam`) and the dev requirements installed. Redis is not needed: the test settings use an in-memory cache, run Celery tasks inline, and supply throwaway keys, so no `.env` is required.

```bash
python -m pytest
```

`pytest.ini` sets `config.settings.test` and `--reuse-db`. Add `--create-db` after a migration change. `-q` is already in `addopts`; pass `-v` for test names.

| File | What it covers |
|---|---|
| `test_otp.py` | OTP generation, HMAC storage, expiry, attempt limits, per-phone and per-IP send limits, resend cool-down |
| `test_phone.py` | Phone normalisation and the allowed-regions setting (`+91` at launch) |
| `test_registration.py` | Verification token flow, mandatory unique email, 18+ and terms consent, account types, consent records |
| `test_login.py` | Two-step sign-in (mobile number or email + password, then OTP); neither factor alone signs in; login OTPs cannot be requested directly; generic `credentials_invalid` with no SMS for unknown accounts, wrong passwords and accounts without a password; challenge dies on password change; resend; lockout for wrong passwords and wrong codes; inactive accounts; public config |
| `test_mfa.py` | TOTP enrolment and verification, recovery codes, MFA required before any admin call |
| `test_sessions.py` | Refresh rotation, reuse detection revoking the session, logout, logout-all, per-device revoke, device labels |
| `test_account_security.py` | Change password (current password + step-up, other devices signed out, weak passwords refused, cannot be removed); email change with current password; recovery with SMS **and** email codes, identical responses for unknown accounts, no codes for suspended accounts, all sessions signed out |
| `test_permissions_audit.py` | Every URL pattern declares permissions; role × endpoint matrix; audit entries for privileged actions |
| `test_admin_api.py` | User list/detail (masked contact details, view audit), suspend/reactivate, role grants, settings, CMS, translations, reference data |
| `test_core_api.py` | Health checks, envelope format and security headers, request IDs, localised errors and OTP SMS (EN/ML), reference data, CMS fallback, trusted proxy hops for client IPs |
| `test_immutability.py` | Audit and consent records cannot be updated or deleted |
| `test_notifications.py` | Notification records, email on commit (recorded as `simulated` with the local email backend; push without a device `skipped`), email preferences by category, OTP templates in both languages, console SMS provider refused in staging/production |
| `test_brokers.py` (Phase 4) | Broker registration and sign-in, application and admin decisions (approve, reject with reason, suspend, reinstate, deactivate), invitations (phone/email, expiry, decline, withdraw, resend, daily limit, delivery failure saved and resendable), zero scopes on acceptance, scope dependencies, section-limited editing, separate contact grant, revocation on the next request, candidate ends the link, client list, discovery within both candidates' preferences, suggestions (save, share, approve, dismiss, remove), broker-submitted interests only with `send_interest`, only the recipient accepts, interest status needs its own grant, reports, admin activity view, EN/ML errors |
| `test_broker_security.py` (Phase 4) | Free plan and usage, client capacity (active clients + pending invitations), daily view cap, monthly suggestion cap, checkout refused with no provider, checkout only for active priced plans, activation only from a verified amount-matched idempotent webhook, failed/expired/cancelled payments fall back to Free, renewal, cross-broker isolation (404), non-brokers refused, admin tools need MFA and role, finance admin manages plans without hard-coded prices |
| `test_phase6_billing.py` (Phase 6) | Plans for both audiences (create, validate limits, archive, MFA and permission), member overview and terms, checkout (server amount and tax, idempotency key, one open order, rate limit, unavailable or disabled-currency prices, no provider, placeholder prices only in the sandbox), tax modes none/inclusive/exclusive, webhooks (bad signature, stale timestamp, duplicate, replay, unknown order, amount/currency mismatch → review), success → invoice number and notification, failure and retry, cancel, expiry and late payment → review, renewal from period end, scheduled and immediate plan changes, cancel/resume/expiry, grace period, renewal reminders, billing job command, entitlements (interest limit, platform-setting fallback, shortlist, advanced search), broker billing (shared API, unapproved broker, paid plan grants no candidate data, expiry fallback), order and invoice IDOR, invoice immutability, admin lists and filters, adjustments with reason and audit, refunds (fresh MFA, idempotency, webhook completion, partial refund, `payments.view` cannot refund, no provider), billing settings validation, Malayalam texts |
| `test_phase7_notifications.py` (Phase 7) | Category of every notification type, essential categories lock in-app and email, preferences API (read, update, unknown category or channel, non-boolean, locked channel refused), preferences are per member, in-app off hides from the centre and its unread count while security notices still arrive, dedupe key (same event twice → one notification), retried task never sends a channel twice, provider failure recorded with the error class only and retried, push to a registered device recorded as simulated (never delivered), SMS gated by the platform switch, email off platform-wide not attempted, unsafe deep links dropped, SMS log without the text, centre isolation (another member's notification → 404), category filter, pagination and unread count, Malayalam rendering, sign-in required, announcements (preview stores nothing, opt-out excluded, schedule, publish due, cancel only while scheduled, validation of time and audience), admin statistics without personal data, admin permission and MFA |
| `test_phase7_messaging.py` (Phase 7) | No conversation before mutual acceptance; acceptance opens one for both; outsiders get 404 for read and send by id; extra body fields cannot redirect a message; block (conversation route and profile route) locks for both and hides history; suspended member blocked and the other side locked; ended connection locks; feature switch; guardian with every scope and broker with a paid plan and scopes cannot reach conversations; guardians and brokers cannot accept interests; admins have no message route; authorised delegates get a mutual-match notice without details; validation (empty, too long, control and bidirectional characters) and encrypted storage; idempotent send by `client_id`; per-minute rate limit; history pagination and read status; message notification without content and coalesced; report through moderation without message text; interest events notify once |
| `test_management_commands.py` | `seed_reference_data`, `seed_dev_data` (passwords from `--password` / `DEV_SEED_PASSWORD` / random; refuses outside development/test), `create_super_admin` (password from prompt or named env var, policy checked, duplicates refused) |

Fixtures live in `tests/backend/conftest.py`; they build users with synthetic phone numbers and read OTP codes from the console SMS provider rather than the database.

## 3. Web

```bash
cd web && npm ci && npm run test
```

Tests are in `web/shared/test/`:

| File | What it covers |
|---|---|
| `app-configs.test.ts` | Per-app proxy allow-lists: the broker app cannot reach candidate, guardian or admin routes; the portal cannot reach broker routes; the admin app reaches broker tools only through `admin/` with MFA |
| `bff.test.ts` | BFF auth handler and proxy: tokens only in HttpOnly cookies, CSRF double-submit and Origin check, allowed account types, workspace refusal, MFA only in the admin app, proxy allow-list and traversal rejection, refresh once on 401 |
| `config.test.ts` | JWT expiry handling and refresh timing, Indian phone normalisation, locale path switching |
| `components.test.tsx` | Design-system components: label/hint/error wiring, busy buttons, OTP input |
| `i18n.test.ts` | English/Malayalam key parity, placeholder interpolation and fallback |
| `quick-search.test.ts` | Sign-in redirect keeps the query in `next=`; Discover reads only known filter keys from a link, trimmed and length-capped |
| `appeals.test.tsx` | Profile pause/resume (confirmation, CSRF header, invalid state, Malayalam), appeal form validation and backend/network errors, restrictions and appeal history with empty and retry states |

## 4. Mobile

```bash
cd mobile_app && flutter pub get && flutter test
```

The tests run the real `ApiClient`, repositories, view models and router against an in-memory fake backend (`test/support/fake_backend.dart`), so no server is needed.

| File | What it covers |
|---|---|
| `unit/phone_and_router_test.dart` | Indian phone parsing/formatting; route guards (`redirectFor`) |
| `unit/api_client_test.dart` | Envelope parsing, error mapping, single-flight token refresh, session expiry |
| `unit/auth_repository_test.dart` | Register with password, two-step sign-in (challenge, verify, resend), generic credential errors, broker/admin refusal, password reset requests, sign-out always clears tokens |
| `widget/app_flows_test.dart` | Full screens: language choice, password + OTP sign-in, required fields, wrong credentials, expired challenge, forgot password, registration with password rules and consent, restore, device revoke (with a screen-reader check), details save in Malayalam, offline retry |

## 5. Web end-to-end smoke test

`tests/e2e/web_smoke.js` drives all four web apps in Chromium against a running local stack. It registers a throwaway guardian with a password, updates details, checks that a wrong password is refused without sending a code, signs in with email + password + OTP, changes the password, resets it through "Forgot your password?" (SMS and email codes) and checks every device was signed out, signs in with the new password, switches to Malayalam, checks a broker is refused by the portal but accepted by the broker dashboard, signs in as the synthetic super admin with authenticator enrolment, suspends the test account (and checks its session ends), reads the audit log, and checks the public site at phone width.

Prerequisites:

1. Backend with `ENVIRONMENT=development`, `SMS_PROVIDER=console` (OTP responses then include `dev_code` / `dev_codes`; they never do in any other environment) and `NUM_PROXIES=1`.
2. `python manage.py seed_dev_data` has been run with `DEV_SEED_PASSWORD` set, and the **same** `DEV_SEED_PASSWORD` is set when running the script.
3. The per-number OTP limit allows the run: one test account receives five codes within ten minutes (register, sign-in, step-up, recovery, sign-in). In your **local development database only**, raise `auth.otp_send_limit_per_phone_10min` (for example to 20) in the admin dashboard's platform settings, or clear the cache between runs.
4. The four apps on ports 3000–3003 (development mode, or a production build with `COOKIE_SECURE=false`).
5. Playwright with Chromium installed (`npm i -g playwright` and `npx playwright install chromium`, or an existing installation).

```bash
DEV_SEED_PASSWORD='choose-a-synthetic-password' node tests/e2e/web_smoke.js
```

Set `PUBLIC_URL`, `PORTAL_URL`, `BROKER_URL` or `ADMIN_URL` to test other addresses. Screenshots and the synthetic admin's authenticator secret are written to `E2E_OUT` (default: a `thudakkam-e2e` folder in the system temp directory). Keep that folder between runs: once the admin has enrolled, the test needs the saved secret. The script exits non-zero if any check fails.

If a run fails with `otp_rate_limited`, the per-phone send limit was reached by earlier runs — that is the limiter working. Clear the local cache as described in [DEVELOPMENT_SETUP.md](DEVELOPMENT_SETUP.md#6-troubleshooting).

## 5a. Guardian ⇄ candidate end-to-end test (Phase 3)

`tests/e2e/family_flow.js` runs the consent flow in two browser sessions on the portal: guardian invites → candidate accepts (zero permissions) → tabs locked → candidate grants scopes (dependencies auto-ticked, one section excluded) → guardian edits a granted section, cannot edit identity (UI and API) and sends a suggestion → candidate accepts it → history → discovery, shortlist, match suggestion, prepared interest → candidate approves → guardian sees status only → Malayalam → no horizontal scroll at 390 px → candidate ends the link → the guardian's next request is refused.

Prerequisites are those of §5, plus `seed_dev_data` run after the Phase 3 migrations (it creates two approved synthetic profiles). The script tidies up its own earlier runs, so it can be repeated. The auth endpoints allow 20 requests per minute per IP (`THROTTLE_AUTH`), so leave about a minute between back-to-back E2E runs; a `429` on `login/verify` means the limiter is working. Each run also uses one sign-in OTP per seed user against the per-phone limits (3 per 10 minutes, 10 per day); `no dev_code` means that limit was reached — clear the local cache as in DEVELOPMENT_SETUP §6.

```bash
DEV_SEED_PASSWORD='choose-a-synthetic-password' node tests/e2e/family_flow.js
```

## 5b. Broker ⇄ candidate end-to-end test (Phase 4)

`tests/e2e/broker_flow.js` uses the broker dashboard (port 3002), the portal (3001) and the admin dashboard (3003): the synthetic broker invites the synthetic candidate by phone → the candidate accepts with zero permissions → the broker's client tabs are locked → the candidate grants `view_profile`, `suggest_matches` and `view_interest_status` → the broker views the profile with no edit controls → discovery shows no interest button (no `send_interest`) → the broker saves and shares a suggestion → the candidate approves it, which sends the interest from the candidate → the activity log records it → the broker sees the interest status only → the plan page shows usage on Free, and any price offered is a seed placeholder labelled "Test price" → Malayalam → no horizontal scroll at 390 px → the candidate removes the broker → the broker's next request is refused → the admin opens the broker detail and the plans page (skipped, and reported as SKIP, if `E2E_OUT/admin-secret.txt` from the smoke test is missing).

Prerequisites are those of §5a, plus `seed_dev_data` run after the Phase 4 migrations (it creates an approved synthetic broker for `+91 90000 00004`). The script tidies up its own earlier runs.

```bash
DEV_SEED_PASSWORD='choose-a-synthetic-password' node tests/e2e/broker_flow.js
```

## 5c. Admin and platform end-to-end test (Phase 5)

`tests/e2e/admin_flow.js` uses the admin dashboard (port 3003) and the portal (3001). It needs the admin authenticator that `web_smoke.js` enrols (`E2E_OUT/admin-secret.txt`) and `seed_dev_data` run after the Phase 5 migrations, which creates a synthetic candidate with a submitted profile (`+91 90000 00010`).

The flow, in order:

1. The admin signs in with the authenticator and sees the dashboard queues.
2. The candidate sees their profile status, uploads a generated synthetic image as an identity document, opens a support request and files a report.
3. Documents are hidden until the admin takes the verification case. The admin takes it, the document streams, and the admin asks for a new upload; the candidate sees the request.
4. The admin takes the report, applies a warning, resolves the report, then lifts the warning.
5. The admin adds an internal note and a reply; the member sees the reply but not the note.
6. The admin turns maintenance mode on in the settings page. Member API calls answer 503 and the banner shows. The admin undoes the change from the history, and members are back.
7. The admin asks for changes to the submitted profile; that candidate sees the reason and resubmits.
8. The roles page renders.
9. The Malayalam dashboard renders.
10. There is no horizontal scroll at 390 px on the reports, verification and support pages.

**Limits during the run.** Daily limits for verification, support and reports are real. The script raises them through the admin API for its run and restores them at the end. It also closes reports left open by earlier runs.

**Email.** Without the docker-compose mail catcher (Mailpit), start the backend with `EMAIL_BACKEND=django.core.mail.backends.console.EmailBackend`. The smoke test's password reset sends an email code.

**TOTP codes.** An authenticator code is accepted once. Wait 30 seconds between scripts that sign in as the admin.

```bash
DEV_SEED_PASSWORD='choose-a-synthetic-password' node tests/e2e/admin_flow.js
```

## 5d. Candidate journey end-to-end test (Phase 1 and 2)

`tests/e2e/candidate_flow.js` uses the portal (port 3001) and the admin dashboard (3003). Like `admin_flow.js` it needs the admin authenticator from `web_smoke.js` (`E2E_OUT/admin-secret.txt`). It registers a new synthetic candidate on every run and uses the seeded candidate `+91 90000 00002` (shown to other members as "Arjun C.").

The flow, in order:

1. Register with password + mobile OTP.
2. The profile page shows a draft, the missing fields and the "looking for" warning; submit is disabled.
3. Fill the basic details and location section by section; submit is enabled; cultural fields are not required.
4. Choose "looking for" in partner preferences (sub-community and rashi are offered).
5. Set horoscope/community visibility to "only me"; the setting survives a reload; contact visibility defaults to "nobody".
6. Upload a synthetic PNG; it waits for moderation.
7. Submit. Discovery is closed and the search API refuses until approval.
8. A moderator approves the profile through the admin dashboard's API, signed in with the authenticator.
9. Discovery opens; the city filter finds the seeded member. The member profile shows no phone, email or full name.
10. Send an interest; a duplicate is refused with 409; there is no connection yet.
11. The other member accepts in their own session.
12. The connection appears with a "Send a message" link (Phase 7: messaging opens after mutual acceptance) and without contact details, in the page and in the API.
13. An unknown profile id returns 404; shortlist add and remove.
14. Malayalam discovery and privacy pages; no horizontal scroll at 390 px on four pages; no page errors.

```bash
DEV_SEED_PASSWORD='choose-a-synthetic-password' node tests/e2e/candidate_flow.js
```

**Daily limits.** Invitations, interests and similar actions have real daily limits. Many runs on the same day can hit them (HTTP 429). Raise the limit in the local development database or wait a day. Never change limits on a shared or production database for a test.

## 5e. Billing end-to-end test (Phase 6, sandbox provider)

`tests/e2e/billing_flow.js` uses the portal (3001) and the admin dashboard (3003) with the **sandbox** payment provider — no real provider, no real money. It needs the admin authenticator from `web_smoke.js`, `seed_dev_data` (which adds the placeholder prices) and a backend started with a sandbox secret generated for the run. The script plays the provider by signing webhooks with the same secret; the secret is never committed.

```bash
export PAYMENT_SANDBOX_SECRET=$(openssl rand -hex 32)
cd backend && PAYMENT_PROVIDER=sandbox PAYMENTS_ALLOW_SANDBOX=true python manage.py runserver 127.0.0.1:8000
# in another shell, same PAYMENT_SANDBOX_SECRET:
DEV_SEED_PASSWORD='choose-a-synthetic-password' node tests/e2e/billing_flow.js
```

The flow, in order:

1. The seeded candidate (`+91 90000 00010`) opens Subscription: current plan, usage, the paid plan with its "Test price" label.
2. The confirmation shows price, period, features, start date, no auto-renew, cancellation, refunds and the checkout expiry; checkout opens the order page, which waits for the provider.
3. A webhook with a wrong signature and one with an old timestamp are refused; the browser cannot change the order (405); the order stays pending.
4. Another member gets 404 for the order.
5. The script sends a signed `payment.captured` (twice — the duplicate is harmless). The open order page notices by polling and shows "Payment confirmed"; the receipt has a `TDK-…` number, a sandbox notice and downloads as a file; another member gets 404 for it.
6. The plan is active; payment history lists the payment.
7. The admin sees the payment and its provider events; a refund with a wrong authenticator code is refused; a partial refund with a fresh code is sent, completes from the signed `refund.processed` webhook, and the member sees the refunded amount.
8. The admin extends the member's plan with a reason; the audit log records it.
9. Malayalam subscription page; no horizontal scroll at 390 px on four billing pages; no page errors.

Repeated runs renew the same member's plan; that is expected.

## 5f. Messaging and notifications end-to-end test (Phase 7)

`tests/e2e/messaging_flow.js` uses the portal (3001) and the admin dashboard (3003). It needs the admin authenticator from `web_smoke.js` and the seeded candidates Anu (`candidate.one@example.test`) and Arjun (`candidate.two@example.test`) and the seeded guardian. It needs an open interest from Anu to Arjun, which `candidate_flow.js` or `broker_flow.js` leaves behind on a fresh seed; on later runs the existing conversation is reused.

The flow, in order:

1. Both candidates sign in. No conversation exists before the interest is accepted.
2. Arjun accepts Anu's interest; the connection offers "Send a message"; the conversation page opens with the privacy reminder.
3. Arjun sends a message; it is shown as sent. Anu's notification centre lists a message notification that does not contain the text. Her settings show security email locked and SMS not available.
4. Anu sees the conversation with an unread badge, reads it and replies with an `<img onerror>` payload, which is shown as text and creates no image element.
5. Arjun sees the reply; his own message shows "Read".
6. An unknown conversation id is refused. The guardian can neither read nor send in the conversation.
7. Malayalam messages page; no horizontal scroll at 390 px.
8. The admin Delivery section shows providers and statistics and no message text. An announcement is previewed in both languages, scheduled and cancelled.

Run the backend with the console email backend when Mailpit is not running (`EMAIL_BACKEND=django.core.mail.backends.console.EmailBackend`).

**Order.** On one database, run the flows in this order: `web_smoke`, `candidate_flow`, `family_flow`, `broker_flow`, `admin_flow`, `billing_flow`, `messaging_flow`, `privacy_flow`. `messaging_flow` connects Anu and Arjun, so a later `broker_flow` on the same data fails with `409 already_connected` when it suggests Arjun; use a freshly seeded database to repeat the whole set. A fresh database also has the default OTP limits (3 per phone per 10 minutes); for back-to-back runs raise `auth.otp_send_limit_per_phone_10min` and `auth.otp_send_limit_per_ip_hour` in that local database only. Phase 7 ran all seven flows this way: 24, 45, 28, 29, 36, 48 and 32 checks, all passed. Phase 8 ran all eight on a freshly seeded database: the same counts plus 32 for `privacy_flow`, all passed.

Start the web apps with `BACKEND_URL=http://127.0.0.1:8000`: on some machines `localhost` resolves to `::1` first while the backend listens on IPv4 only, and every BFF call then fails.

```bash
DEV_SEED_PASSWORD='choose-a-synthetic-password' node tests/e2e/messaging_flow.js
```

## 5g. Data export, accessibility and responsive layout test (Phase 8)

`tests/e2e/privacy_flow.js` runs after `messaging_flow.js` (Anu needs a conversation with Arjun). It checks:

1. **Keyboard-only sign-in** on the portal: Tab order from identifier to password, Enter submits both steps.
2. **Accessibility basics** that need no extra library, on the login, account and public pages: every visible form control and link has an accessible name, every image has `alt`, exactly one visible `<h1>`, and `<html lang>` is set. This is not a WCAG audit: colour contrast is checked separately for the brand tokens (`generate_brand_tokens.py --check`), and screen-reader and full WCAG 2.2 AA review have not been done.
3. **Data export**: step-up code → JSON file `thudakkam-my-data-YYYY-MM-DD.json` downloaded. It contains Anu's account, profile and her own messages, and none of Arjun's messages, other members' contact details, hashes, secrets, encrypted values or tokens.
4. **Malayalam** account page with the export card and `<html lang="ml">`.
5. **No horizontal scrolling at 390 px** on the public site (EN, ML), the three login pages and seven portal pages.

```bash
DEV_SEED_PASSWORD='choose-a-synthetic-password' node tests/e2e/privacy_flow.js
```

## 5h. Local load test (Phase 8)

`tests/load/local_load_test.py` (standard library only) signs in one seed candidate and sends a fixed mix of anonymous and signed-in **read** requests with N workers. It refuses any host other than `localhost`, `127.0.0.1` or `::1`; staging load tests need a written plan and the owner's approval, and production is never load-tested (DEPLOYMENT_RUNBOOK §9, which also lists the Phase 8 results).

```bash
DEV_SEED_PASSWORD='choose-a-synthetic-password' python3 tests/load/local_load_test.py --workers 16 --requests 2000 --out load.json
```

With the default throttles many signed-in requests return 429 (expected). To measure latency, start the local backend with `THROTTLE_USER=100000/min THROTTLE_ANON=100000/min`; never change throttles anywhere else.

## 6. Writing new tests

- Test the server-side rule, not only the screen: permissions, consent and state changes are enforced in backend services, and every new endpoint must declare its permissions (the URL-pattern audit fails otherwise).
- For anything private, assert what must *not* be returned (forbidden keys, other users' objects → 404).
- Add Malayalam strings with the English ones and run `scripts/check_i18n.py`.
- Keep the application runnable: CI must be green before a phase step is called done.
