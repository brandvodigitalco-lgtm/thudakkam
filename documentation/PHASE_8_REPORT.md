# THUDAKKAM — Phase 8 Report: QA, Security Testing and Launch Readiness

Date: 2026-12-05 · Branch `claude/gracious-cannon-097swg`

> **Verdict: not launch-ready.** Phases 1–7 work end to end on a local stack with synthetic data, and the defects found in this audit are fixed and covered by tests. Production cannot start yet, by design. It has no SMS or payment adapter, no cloud environment, no monitoring and no legal review (§8). Nothing in this report was run against staging or production, because neither exists.

All testing used the local development container and synthetic data: `seed_dev_data` accounts, `example.test` addresses and unassigned `+91 90000 0000x` numbers. No paid service was bought. Nothing was deployed, and no DNS or infrastructure was changed.

## 1. How the audit was done

Earlier reports and prompts were not treated as proof. For each requirement the audit checked three things:

1. the code path exists;
2. a backend test exercises the rule;
3. where there is a screen, a browser test drives it.

Every suite was re-run on a fresh, synthetically seeded database. The audit also added:

- **route sweeps.** Every one of the 222 URL patterns was called as an anonymous user, as a member of the wrong role, and as an admin without MFA.
- **tamper probes.** Mass-assignment, self-interest, oversized and junk parameters.
- **query-count measurements** for list endpoints.
- **a log scan** for personal data.
- **a migration round-trip**: migrate to zero and back.
- **a backup-and-restore drill.**
- **a local load test.**
- **a browser check** of keyboard use, accessibility basics and 390 px layouts.

Status meanings:
- **Verified**: built, with passing tests in this phase.
- **Partially verified**: works, but part is unbuilt or untested here.
- **Missing**: not built.
- **Blocked**: needs a product decision, an external service, credentials or infrastructure.

## 2. Verified status of Phases 1–7

### 2.1 MVP acceptance checklist (PRD §16)

| Requirement | Status | Evidence / gap |
|---|---|---|
| Candidate registers, verifies mobile, creates profile, submits for review, manages privacy | **Verified** (web) · **Partially verified** (mobile) | `test_registration`, `test_login`, `test_phase2_candidate`; E2E `web_smoke`, `candidate_flow`. The Flutter app has sign-in, registration and account screens only (39 widget tests). It has no profile screens and has never been tried on a physical device |
| Parent invites candidate; candidate must accept and can revoke | **Verified** | `test_guardians`, `test_guardian_security` (revocation applies on the next request); E2E `family_flow`. Guardian-created private drafts are **Blocked** (D-5) |
| Broker registers, submits verification, is approved, subscribes, invites a client | **Partially verified** | Registration, approval, client invitation and consent scopes: `test_brokers`, `test_broker_security`, E2E `broker_flow`. Subscribing works with the **sandbox** provider only (B-2). Broker document verification is **Blocked** (D-4) |
| Broker client not published or searchable until consent and verification | **Verified** | Brokers cannot create clients. They invite existing candidates, whose profiles appear only after admin approval (`test_discovery_requires_approved_profile`, `test_unapproved_and_hidden_profiles_cannot_be_opened_by_id`). Broker access starts with zero scopes |
| Search, shortlist, send/receive interests, mutual acceptance | **Verified** | `test_candidates_matchmaking`, `test_phase2_candidate`, E2E `candidate_flow`. The new discovery prefilter returns the same set as the old full scan across three seeded random populations (`test_phase8_performance`) |
| Chat inaccessible before mutual acceptance and after block or revocation | **Verified** | `test_phase7_messaging`: before acceptance; block; suspended member; ended connection; guardian, broker and admin all refused. E2E `messaging_flow` |
| Admin reviews profiles, brokers and reports with reason codes and audit logs | **Verified** | `test_admin_review`, `test_moderation_support`, `test_admin_roles`; E2E `admin_flow` |
| Payments activate entitlements only after verified webhook processing | **Verified with the sandbox provider** · live **Blocked** (B-2) | `test_checkout_amount_comes_from_server_and_activation_only_from_webhook`, `test_webhook_signature_timestamp_duplicate_and_replay`, `test_paid_plan_activates_only_from_verified_matching_webhook`; E2E `billing_flow` |
| Data export | **Verified** (built in Phase 8) | Previously **Missing**. `test_phase8_data_export` (5 tests); E2E `privacy_flow` |
| Data deletion | **Partially verified** | Request, cancel and admin workflow: `test_deletion_request_flow`, `test_member_cancels_deletion_request`. The purge after the grace period is **Blocked** (D-12; irreversible) |
| Backup and restore | **Partially verified** | Local `pg_dump`/`pg_restore` drill only (§5.5). No cloud backups exist (B-4) |
| Monitoring | **Missing** | Health endpoints and JSON logs exist. There are no alarms, dashboards or error tracker (OD-5, B-4) |
| Incident-response process tested | **Missing** | INCIDENT_RESPONSE_PLAN is a draft. No exercise has been held |

### 2.2 Security and privacy controls (PRD §14)

| Control | Status | Evidence / gap |
|---|---|---|
| Password hashing, OTP protections, session expiry, refresh rotation, admin MFA | **Verified** | `test_otp`, `test_login`, `test_sessions`, `test_mfa`; admin without MFA refused on every admin route (route sweep) |
| RBAC, object-level and field-level checks, deny by default | **Verified** | `test_permissions_audit` (every route declares permissions); Phase 8 sweeps: anonymous allow-list, candidate→admin/guardian/broker, guardian/broker→candidate/admin, admin without MFA |
| TLS in transit, encryption at rest, managed keys, rotation | **Partially verified** | Field encryption (Fernet) for identity documents, MFA secrets and messages is tested. TLS, RDS/S3 encryption and KMS are **Blocked** (no infrastructure) |
| File security | **Partially verified** | Private storage settings, type and size checks, EXIF stripping, 300 s signed URLs. Malware scanning is **Blocked** (SD-9). Access logs need S3 (B-4) |
| Chat security | **Verified** | Gating, block, report, per-minute limit (`test_rate_limit_per_minute`). Automated abuse detection is not built. Support has no route to read messages (`test_admin_has_no_message_route`) |
| Broker privacy | **Verified** | Consent scopes, immediate revocation, daily view cap, no export, no chat access (`test_broker_security`, `test_broker_with_paid_plan_and_scopes_cannot_reach_conversations`) |
| Admin security | **Partially verified** | Least-privilege roles, MFA, audit logs and step-up for refunds are tested. Two-person approval for privileged actions (SD-14) and periodic access review are **Missing** |
| Input validation, CSRF/XSS, secure headers, dependency scanning, penetration testing | **Partially verified** | Validation, CSRF on the web BFF, and XSS-safe message rendering (E2E) are tested. pip-audit and npm audit are clean and run in CI. Backend HSTS is set in prod settings. The web apps send no HSTS (expected at the edge) and their CSP allows `unsafe-inline`. **No penetration test** has been done |
| Backups, restore tests, monitoring, IR, DR | **Partially verified** | See §2.1 |
| Notices, access/correction/deletion, retention, consent history, export | **Partially verified** | Consent ledger, correction (profile editing), deletion request and export are built. The retention schedule is **Blocked** (D-12). Privacy notice wording needs counsel (§7) |

### 2.3 Other Phase 1–7 scope

| Area | Status | Notes |
|---|---|---|
| English/Malayalam | **Partially verified** | Key and placeholder parity checked for backend, web and mobile. Malayalam strings are drafts and need native review |
| Notifications: in-app and email | **Verified** (console/Mailpit) | `test_phase7_notifications`; SES not provisioned |
| Notifications: SMS and push | **Blocked** | B-1, B-3 |
| Realtime chat | **Partially verified** | 15 s polling works. WebSockets are not built (P7D-4) |
| Contact sharing | **Blocked** | D-11 |
| Broker relationship types, follow-ups, calendar, staff, public profile, compare | **Missing** / **Blocked** | B-04 (D-7), B-07 partial, B-08, B-09; see PHASE_4_REPORT §8 |
| Per-photo visibility, "what others see" preview, extra horoscope fields | **Missing** | PHASE_1_2_AUDIT |
| Refund dual control above a threshold | **Blocked** | SD-14 |
| Analytics and KPI dashboards (PRD §15) | **Partially verified** | Admin dashboard counts only. No KPI pipeline |
| Mobile app beyond authentication | **Missing** | Phases 2–7 screens; members use the web portal |
| Accessibility | **Partially verified** | Basic automated checks (§5.4) and brand contrast check. No WCAG 2.2 AA review or screen-reader testing |

## 3. Defects found and fixed in Phase 8

Severity: **Critical** = data exposure or production outage; **High** = security weakness or likely outage; **Medium** = degraded behaviour or hardening gap; **Low** = hygiene.

| ID | Severity | Area | Defect | Steps to reproduce (before the fix) | Fix and test |
|---|---|---|---|---|---|
| P8-D1 | High | Auth / privacy | **Account-enumeration oracle in password reset**: a cooldown, limit or provider error showed up only for real accounts | `POST /api/v1/auth/password/reset/request/` twice for a real email → the second answer differs (cooldown); for an unknown email both answers are identical | Every case returns the same `{}` answer. The reason is kept in the audit log (`auth.password_reset_not_sent`). `test_phase8_security` reset-enumeration tests |
| P8-D2 | High | Reliability | **OTP provider outage returned 500** and left a live, undelivered code | Make the SMS/email provider raise, then `POST /auth/send-otp` → 500 with stack trace | 503 `otp_delivery_failed`; code withdrawn; log line has channel and error class only. Test: OTP outage |
| P8-D3 | High | Configuration | **Production settings accepted unsafe configuration**: a console/locmem email backend, a weak `OTP_HMAC_KEY`, an invalid `FIELD_ENCRYPTION_KEY`, an empty `REDIS_URL` (silent fallback to per-process memory, so rate limits are counted per instance), and an SMS provider with no adapter | `python -c "import config.settings.prod"` with these values → starts | `prod.py` refuses each one with a clear message. Parametrised subprocess tests, one per guard |
| P8-D4 | High | Reliability / performance | **Database connection exhaustion under ASGI**. `CONN_MAX_AGE=60` kept one connection per Daphne worker thread | Run the backend, then `local_load_test.py --workers 16 --requests 600` → 36 × 500 `OperationalError: remaining connection slots are reserved`, `/readyz` 503 × 4, 37 idle connections | `CONN_MAX_AGE=0` by default; psycopg pool in production (`DB_POOL_MAX_SIZE`, default 20). After the fix: 0 errors, 1 connection left; with a pool of 10, connections held at 10 (§5.6). `test_database_pool_settings`, pool guard test |
| P8-D5 | Medium | Performance | **Unbounded discovery query**: every search loaded every approved profile and filtered in Python | Seed N profiles, call `/candidate/search/`: rows read grow with N | SQL prefilter for every hard filter, both directions; `satisfies()` still decides. Seeded-random consistency test (3 seeds, mutation-checked) |
| P8-D6 | Medium | Performance | **N+1 queries in member lists**: search, interests, connections, conversations, shortlist, notifications | Count queries for 3 vs 12 items → grows per item | Page-level preloading. Queries now constant: search 19, interests 13, connections 12, conversations 13, shortlist 12, notifications 6, whatever the page size. `test_phase8_performance` |
| P8-D7 | Medium | Privacy | **Self-service data export missing** (PRD §14 "data export"; MVP checklist) | No route or screen | Built: step-up OTP, own data only, 3 per day, audited, EN/ML on portal, guardian and broker accounts. Backend and E2E tests |
| P8-D8 | Medium | Reliability | **Temporary suspensions only ended when the member signed in**. No scheduled job ran `lift_expired_moderation_actions` | Suspend for 1 day, wait past the end, do not sign in → still `suspended` in admin | Celery beat runs `moderation.tasks.lift_expired_actions` every 15 min. `test_scheduled_job_ends_expired_suspensions_without_a_sign_in` |
| P8-D9 | Low | API hygiene | `/healthz` and `/readyz` accepted POST/PUT/PATCH/DELETE | `curl -X DELETE /healthz` → 200 | GET/HEAD only (`@require_safe`). Test |
| P8-D10 | Low | Code safety | Bandit B613: literal bidirectional-control characters in the message-filter regex | `bandit -r backend` → B613 | Escaped code points; bandit clean |
| P8-D11 | Low | Supply chain | Development npm advisories: cross-spawn (ReDoS), minimatch | `npm audit` → 1 critical, 1 low (dev only) | Lockfile bumped to fixed versions only. `npm audit` → 0 |
| P8-D12 | Low | Deployment | Web Docker image shipped development dependencies and the build cache | Build image → `node_modules` 506 MB | `npm prune --omit=dev` and cache removed after build → 340 MB; pruned copy served the pages locally |
| P8-D13 | Low | Test coverage | Delegation entry point (`authorize` dispatch) had no test for unknown kinds | — | `test_delegation_entry_point_dispatches_and_refuses_unknown_kinds` |

The audit confirmed these were **not** defects:
- **Mass assignment**: `PATCH /candidate/profile` with `status`/`owner` and `PATCH /auth/me` with `is_staff`/roles/phone were ignored.
- **Bad input**: an interest to yourself or from an unapproved profile gave 404; invalid privacy values, an oversized "about" text and junk search parameters gave 400.
- **Route sweep**: no route answered a wrong role with data.
- **Log scan**: about 1,150 records, no phone numbers, emails, codes, tokens or message text.

## 4. Security and privacy findings documented, not fixed

These need a decision, an external service or infrastructure. None is claimed as active.

| ID | Finding | Risk | Required action |
|---|---|---|---|
| F-1 | No SMS adapter | Production cannot send OTPs, so nobody can sign in. Prod settings refuse to start | OD-1: choose provider; build adapter, DLT templates, tests |
| F-2 | No payment adapter | Paid plans cannot be bought | OD-2 / D-2: provider and prices; adapter with signed-webhook verification |
| F-3 | Web apps send no HSTS | Downgrade on first visit if the edge is misconfigured | Set HSTS at Cloudflare (DEPLOYMENT_RUNBOOK §11) and verify with `curl -I` |
| F-4 | CSP allows `'unsafe-inline'` scripts on the web apps (Next.js inline runtime) | Weaker XSS defence in depth; React escaping and E2E XSS tests are the main defence today | Nonce-based CSP via Next.js middleware; test every page |
| F-5 | No malware scanning of uploads | Malicious files stored (served only as re-encoded images; identity documents kept private) | SD-9: choose scanner (e.g. S3 + ClamAV/GuardDuty); quarantine flow |
| F-6 | No monitoring, alerting or error tracking | Outages and attacks go unnoticed | OD-5 + B-4: CloudWatch alarms per runbook §8; error tracker with scrubbing |
| F-7 | No penetration test | Unknown weaknesses | Commission an external test on staging before launch |
| F-8 | Retention not enforced (D-12): messages, identity documents, moderation evidence, deleted accounts are kept | Over-retention; legal exposure | Owner + counsel set periods; then enable purge jobs (irreversible: approval and backup first) |
| F-9 | Two-person approval for privileged actions and periodic access review not built | Insider misuse | SD-14 decision; build approval flow |
| F-10 | No cloud infrastructure: TLS, at-rest encryption, WAF, network isolation, backups | All edge and infrastructure controls absent | OD-4: approve AWS/Cloudflare spend; provision per CLOUD_INFRASTRUCTURE |
| F-11 | Next.js 15.5 (16 upgrade deferred since Phase 1) | Security fixes for the 15.x line will end at some point | Plan the upgrade before launch |

## 5. Tests and checks actually run

### 5.1 Static and unit checks (final run)

| Check | Command | Result |
|---|---|---|
| Backend tests | `cd backend && python -m pytest ../tests/backend` | **1114 passed** (baseline at start of Phase 8: 1071) |
| Python lint / format | `ruff check .` · `ruff format --check backend tests` | clean |
| Migrations | `python manage.py makemigrations --check --dry-run` | no changes |
| Security lint | `bandit -r backend -x */migrations/*,*/tests/* -ll` | 0 medium/high (B613 fixed) |
| Python dependencies | `pip-audit -r backend/requirements/prod.txt` | no known vulnerabilities (includes new `psycopg-pool`) |
| npm dependencies | `npm audit` (`web/`) | 0 vulnerabilities (was 1 critical + 1 low, dev only) |
| Web | `npm run typecheck`, `npm run lint`, `npm run test`, `npm run build` | pass; 35 tests; 4 apps built |
| i18n parity | `python scripts/check_i18n.py` | pass |
| CI (5 jobs: backend, web, mobile, i18n/brand, Docker Compose) | GitHub Actions | green on `914d28f`; final commit below |

### 5.2 Browser end-to-end (fresh synthetic database, production builds of the 4 web apps)

| Flow | Checks | Result |
|---|---|---|
| web_smoke | 24 | pass |
| candidate_flow | 45 | pass |
| family_flow | 28 | pass |
| broker_flow | 29 | pass |
| admin_flow | 36 | pass |
| billing_flow (sandbox provider) | 48 | pass |
| messaging_flow | 32 | pass |
| privacy_flow (new) | 32 | pass |

**Failures on the way.** The first E2E run failed for environment reasons, not product defects:
- The web apps' default `localhost` backend URL resolved to `::1`, while the backend listened on IPv4 only.
- Stale `next-server` processes from an earlier build served old chunks, which returned 400.

Both are now documented in DEVELOPMENT_SETUP and TESTING. The re-run passed.

### 5.3 Security tests added (`test_phase8_security.py`, `test_phase8_data_export.py`)

- Anonymous route allow-list.
- Cross-role denial across all four workspaces.
- Admin without MFA.
- Production settings guards, one subprocess per unsafe value, plus pool settings.
- The SMS allow-list matches the implemented adapters.
- Health methods; readiness degrades when the cache is down.
- OTP outage → 503.
- Reset-enumeration equivalence.
- The JSON log formatter drops `extra`.
- Delegation dispatch.
- Data export:
  - requires authentication and step-up;
  - contains the user's own data only, with no secrets or hashes;
  - has a daily limit;
  - works for guardian accounts;
  - shows the Malayalam message.

### 5.4 Accessibility and responsive checks (`privacy_flow`)

Keyboard-only sign-in passed. On the login, account and public pages:
- every control has an accessible name;
- every image has `alt`;
- there is one `<h1>`;
- `<html lang>` is set (`ml` on Malayalam pages).

There is no horizontal scroll at 390 px on 5 public/login pages and 7 portal pages. These checks are basic and are **not** a WCAG audit.

### 5.5 Database checks

- **Migration round-trip.** All 62 migrations applied on a scratch database, every project app rolled back to zero, then re-applied. Pass; the scratch database was dropped.
- **Backup and restore drill.** `pg_dump -Fc` → `pg_restore` into a new database:
  - user and profile counts matched (12 users, 4 profiles);
  - `audit_logs` showed 28 vs 27, because the source was in use during the dump;
  - `migrate --check` was clean;
  - seed passwords and encrypted MFA secrets were readable.

  The drill database was dropped. This proves the procedure, not cloud backups.

### 5.6 Local load test (`tests/load/local_load_test.py`, 16 workers)

| Run | Settings | Requests | Errors | p50 / p95 / p99 | Notes |
|---|---|---|---|---|---|
| A | old default `CONN_MAX_AGE=60` | 600 | **36 × 500**, readyz 503 × 4 | — | defect P8-D4 |
| A2 | `CONN_MAX_AGE=0` | 600 | 0 | 314 / 469 / 512 ms | 155 × 429 from throttles (expected); 54.5 req/s |
| B | pool max 10, throttles raised locally | 2,000 | 0 | 320 / 460 / 517 ms | 0 non-200; 49 req/s; 10 connections |

These numbers come from one development container running Django's development Daphne server. They are not a production capacity estimate. No load test was run anywhere else.

## 6. Provisional choices made in Phase 8 (need product-owner confirmation — P8D)

| # | Choice | Why |
|---|---|---|
| P8D-1 | Data export is one JSON document returned to the signed-in user after a step-up OTP. It is limited to 3 per day (platform setting `account.data_exports_per_day`, 1–20) and audited. No server-side archive or link | Smallest design that meets "data export" without storing another copy of personal data |
| P8D-2 | Export **excludes**: messages other members sent; reports about the user and moderation evidence; staff notes; identity document files; IP addresses; other members' personal data; hashes, secrets and encrypted values. Verification **status** is included | Other members' data and investigation material should not be released without review (OD-6) |
| P8D-3 | Production refuses to start without a real SMS adapter and Redis | Fail closed rather than run without OTP delivery or shared rate limits |
| P8D-4 | Password-reset requests answer identically for unknown accounts, cooldowns, limits and provider outages | Prevents account enumeration. Cost: a real user in a cooldown is not told so |
| P8D-5 | Expired temporary suspensions are lifted every 15 minutes by the scheduler | They previously ended only at sign-in |

## 7. Legal, privacy and retention questions for the owner and qualified counsel

This report is not legal advice. No compliance claim is made.

1. **Applicable law.** Which regimes apply, and to which users and operations:
   - India DPDP Act 2023 and its rules;
   - UAE PDPL;
   - GDPR, for EU-resident diaspora users.

   Consent wording, notices, a grievance officer or DPO, and breach-notification timelines depend on the answer.
2. **Export scope (OD-6).** Must the access/portability right include messages the member *received*, reports about them, or moderation decisions? What format and turnaround are required?
3. **Retention (D-12).** How long to keep each of these after closure or after the purpose ends:
   - chat messages;
   - identity documents;
   - moderation evidence;
   - payment and invoice records (tax law);
   - audit logs;
   - deleted accounts.
4. **Sensitive data.** Religion, community and horoscope fields may be sensitive or special-category data in some regimes. Confirm the lawful basis, the explicit-consent wording and that the fields stay optional.
5. **Age assurance.** The platform is 18+. Is self-declaration with date of birth enough, or is verification required per market?
6. **Cross-border transfer.** Hosting region (`ap-south-1` is proposed) versus UAE and EU users; whether transfer mechanisms are needed.
7. **Brokers.** The contractual and processor/controller status of marriage brokers accessing candidate data under consent.
8. **Payments and consumer law.** Refund and cancellation terms, auto-renewal notices, and invoice and tax requirements per country.
9. **App stores.** Apple/Google policies for dating/matrimony apps, account deletion inside the app, and in-app purchase rules for subscriptions.

## 8. Deployment readiness and blockers

DEPLOYMENT_RUNBOOK.md (new in this phase) covers:
- environments and the full environment-variable table, including the new `DB_POOL_*` settings;
- the pre-deploy checklist, deploy order and rollback plan;
- health checks and smoke tests;
- monitoring to build;
- the load-test policy;
- backup and restore;
- the edge and provider configuration.

**It has never been executed**, because no environment exists.

| Blocker | Owner decision |
|---|---|
| B-1 No SMS adapter (prod refuses to start) | **OD-1** SMS provider (and DLT registration for India) |
| B-2 No payment adapter; prices not set | **OD-2** payment provider; D-2 prices |
| B-3 No push provider | **OD-3** push (FCM/APNs) |
| B-4 No cloud environment (AWS, Cloudflare, SES, S3, RDS, Redis) | **OD-4** approve paid cloud services |
| Monitoring and error tracking | **OD-5** error tracker (e.g. Sentry) and alert routing |
| B-5 Legal review | **OD-6** export scope; counsel review of §7 |
| Retention, malware scanning, dual control, verification provider, contact sharing | D-12, SD-9, SD-14, D-4, D-11 |

Before launch, each of these must also be closed with evidence:
- a staging deployment that follows the runbook;
- a smoke test there;
- a restore drill from cloud backups;
- alarms firing in a test;
- an external penetration test;
- native Malayalam review;
- a WCAG review;
- mobile screens for Phases 2–7, or a decision to launch web-only.

## 9. Exact commands

Run from the repository root unless noted. Use a local database seeded with synthetic data only.

```bash
cd backend && python -m pytest ../tests/backend
```

```bash
ruff check . && ruff format --check backend tests
```

```bash
cd backend && python manage.py makemigrations --check --dry-run
```

```bash
bandit -q -r backend -x backend/.venv,*/migrations/*,*/tests/* -ll
```

```bash
pip-audit -r backend/requirements/prod.txt
```

```bash
cd web && npm audit && npm run typecheck && npm run lint && npm run test && npm run build
```

```bash
python scripts/check_i18n.py
```

```bash
cd backend && DEV_SEED_PASSWORD='choose-a-synthetic-password' python manage.py seed_dev_data
```

Start each web app with the backend address on IPv4:

```bash
BACKEND_URL=http://127.0.0.1:8000 NODE_ENV=production COOKIE_SECURE=false npx next start -p 3001
```

Browser flows, in order, on one freshly seeded database (each is `node tests/e2e/<flow>.js`): `web_smoke`, `candidate_flow`, `family_flow`, `broker_flow`, `admin_flow`, `billing_flow`, `messaging_flow`, `privacy_flow`.

```bash
DEV_SEED_PASSWORD='choose-a-synthetic-password' node tests/e2e/privacy_flow.js
```

Local load test (refuses non-local hosts):

```bash
DEV_SEED_PASSWORD='choose-a-synthetic-password' python3 tests/load/local_load_test.py --workers 16 --requests 2000 --out load.json
```

Production-settings guard check. It is expected to refuse to start: with development values it names the first unsafe setting, and with otherwise safe production values it reports that no SMS adapter is implemented.

```bash
cd backend && DJANGO_SETTINGS_MODULE=config.settings.prod python -c "import django; django.setup()"
```
