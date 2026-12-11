# THUDAKKAM — Deployment Runbook, Checklist and Rollback Plan

> **2026-12-11, decision A-3:** production runs on Hostinger (web apps on Unlimited, API on a
> KVM 1 VPS) with Supabase Free for the database and file storage, not AWS. The step-by-step
> setup is [HOSTING_GUIDE.md](HOSTING_GUIDE.md). Where this runbook names AWS services (RDS,
> ElastiCache, Secrets Manager, S3 task roles, ALB), read the Hostinger/Supabase equivalent from
> that guide; the checklists, rollback plan and launch blockers here still apply.

Status: **written in Phase 8; never executed against staging or production.** No staging or
production environment exists yet, `infrastructure/aws` and `infrastructure/deployment` are empty,
and nothing in this document has been verified on cloud infrastructure. Items marked
**[verified locally]** were run in the development container on synthetic data; everything else is
a procedure to follow and verify when the environment is built.

Related: CLOUD_INFRASTRUCTURE.md (Cloudflare, AWS, network, secrets), DATABASE_SECURITY.md
(database, backups), INCIDENT_RESPONSE_PLAN.md, PAYMENT_SECURITY.md, PRIVACY_AND_DATA_PROTECTION.md,
PHASE_8_REPORT.md (launch blockers and owner decisions).

## 1. Launch blockers (production cannot start or must not open yet)

| # | Blocker | Effect today | Needs |
|---|---|---|---|
| B-1 | No real SMS adapter (`notifications/providers.py` has only `console`) | `config.settings.prod` refuses to start: "No SMS adapter is implemented" | Owner chooses provider (OD-1); adapter + DLT templates + tests |
| B-2 | No real payment adapter (`payments/providers` has only `sandbox`) | Checkout shows "Online payment is not available yet"; paid plans cannot be bought | Owner chooses provider and prices (D-2, OD-2); adapter + webhook verification tests |
| B-3 | No push provider (`PUSH_PROVIDER=noop`) | No mobile push; in-app and email/SMS notifications only | Owner decision (OD-3); FCM/APNs credentials |
| B-4 | No cloud environment (AWS/Cloudflare not provisioned) | Nothing to deploy to | Owner approval for paid services (OD-4) |
| B-5 | Legal review not done (privacy notice, retention, terms, age assurance) | — | Qualified counsel (PHASE_8_REPORT §7) |

## 2. Environments and settings modules

| Environment | `DJANGO_SETTINGS_MODULE` | Data | Providers |
|---|---|---|---|
| development | `config.settings.dev` | synthetic (`seed_dev_data`) | console SMS, console/Mailpit email, sandbox payments |
| test / CI | `config.settings.test` | synthetic, created per test | in-memory email, sandbox payments |
| staging | `config.settings.staging` (= prod rules) | **synthetic only** | real providers in their test/sandbox mode *through a real adapter*; the in-repo sandbox payment provider and console SMS are refused |
| production | `config.settings.prod` | real | real providers |

`config/settings/prod.py` refuses to start when any of these is true **[verified locally:
tests/backend/test_phase8_security.py runs every guard]**: `DJANGO_DEBUG=true`; weak/missing
`DJANGO_SECRET_KEY`; empty or `*` `DJANGO_ALLOWED_HOSTS`; console SMS; console/locmem/file/dummy email
backend; weak `OTP_HMAC_KEY`; invalid `FIELD_ENCRYPTION_KEY`; missing `REDIS_URL`;
`DB_POOL_MAX_SIZE` below 1; sandbox payments; an SMS provider without an adapter. It turns on a
psycopg connection pool per process (default 20) with `CONN_MAX_AGE=0`. It also forces HTTPS redirect, HSTS (1 year, subdomains,
preload), secure session/CSRF cookies, private S3 storage with 300 s signed photo URLs, and keeps
API docs and Django admin off unless explicitly enabled.

## 3. Environment variables

Secrets come from AWS Secrets Manager (CLOUD_INFRASTRUCTURE §10) and are injected at container
start. **Never** in the repository, image, build args, `NEXT_PUBLIC_*` variables, or CI logs.

### Backend (Django, Celery worker, Celery beat — same image)

| Variable | Secret | Production value |
|---|---|---|
| `DJANGO_SETTINGS_MODULE` | no | `config.settings.prod` (or `.staging`) |
| `ENVIRONMENT` | no | `production` / `staging` |
| `DJANGO_SECRET_KEY` | **yes** | ≥ 50 random characters, unique per environment |
| `JWT_SIGNING_KEY` | **yes** | random, unique per environment; rotating it signs everyone out |
| `OTP_HMAC_KEY` | **yes** | ≥ 32 random characters; rotating it invalidates outstanding codes only |
| `FIELD_ENCRYPTION_KEY` | **yes** | Fernet key. **Losing it makes identity documents, MFA secrets and messages unreadable; back it up separately from database backups** |
| `DJANGO_ALLOWED_HOSTS` | no | API host names only |
| `CSRF_TRUSTED_ORIGINS`, `CORS_ALLOWED_ORIGINS` | no | the four web origins (`https://…`) |
| `DATABASE_URL` | **yes** | RDS PostgreSQL 16, TLS required (`?sslmode=require`) |
| `DB_POOL_MAX_SIZE` | no | `20` in production (psycopg connection pool per process; must be ≥ 1). Size it so *processes × max size* stays below the database's `max_connections` minus the reserved slots |
| `DB_POOL_MIN_SIZE`, `DB_POOL_TIMEOUT` | no | `2`, `10` seconds (a request waits this long for a free connection, then fails) |
| `DB_CONN_MAX_AGE` | no | `0`, and ignored when the pool is on. Do **not** raise it under Daphne/ASGI: each worker thread keeps its own connection, which exhausted the database in the Phase 8 load test (P8-D4) |
| `REDIS_URL` | **yes** (if auth) | ElastiCache Redis with TLS (`rediss://`); required |
| `CELERY_BROKER_URL` | **yes** (if auth) | defaults to `REDIS_URL` |
| `EMAIL_BACKEND`, `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_USE_TLS`, `EMAIL_HOST_USER`, `EMAIL_HOST_PASSWORD`, `DEFAULT_FROM_EMAIL` | password is | SES SMTP (or chosen provider), TLS on |
| `SMS_PROVIDER` | no | the implemented adapter name (B-1) |
| `PUSH_PROVIDER` | no | `noop` until B-3 |
| `PAYMENT_PROVIDER` | no | empty until B-2; never `sandbox` |
| `PAYMENT_SANDBOX_SECRET`, `PAYMENTS_ALLOW_SANDBOX` | — | unset / `false` |
| `AWS_REGION`, `AWS_PROFILE_MEDIA_BUCKET`, `AWS_IDENTITY_DOCS_BUCKET` | no | private buckets; credentials from the task role, never keys |
| `NUM_PROXIES` | no | number of trusted proxies (Cloudflare + ALB = 2) so client IPs and rate limits are right |
| `SECURE_SSL_REDIRECT` | no | `true` (ALB health checks use `/healthz` over HTTP on the private network only if TLS terminates at the ALB — then set per CLOUD_INFRASTRUCTURE §3.3) |
| `THROTTLE_ANON`, `THROTTLE_AUTH`, `THROTTLE_USER` | no | start with defaults; tune after load tests |
| `JWT_ACCESS_MINUTES`, `JWT_REFRESH_DAYS` | no | `10`, `14` |
| `LOG_LEVEL` | no | `INFO` |
| `PORTAL_URL` | no | public portal origin (links in emails) |
| `API_DOCS_PUBLIC`, `ENABLE_DJANGO_ADMIN`, `DJANGO_DEBUG` | no | `false` |
| `CELERY_TASK_ALWAYS_EAGER` | no | unset |

### Web apps (one image per app)

| Variable | Value |
|---|---|
| `NODE_ENV` | `production` (enables `Secure` cookies) |
| `BACKEND_URL` | internal API URL (server-side only; never sent to browsers) |
| `PORT` | container port |
| `COOKIE_SECURE` | **unset** (setting `false` removes `Secure` — local HTTP testing only) |
| `PORTAL_URL`, `BROKER_URL`, `PUBLIC_SITE_URL` | public origins for cross-app links |

No `NEXT_PUBLIC_*` variable exists; Phase 8 scanned 184 built client assets and found no secret
values **[verified locally]**.

## 4. Pre-deployment checklist (every release)

1. CI green on the commit: backend lint/migrations/tests, web typecheck/lint/tests/build, i18n
   parity, Flutter analyze/tests, Docker Compose stack.
2. `pip-audit -r backend/requirements/prod.txt` and `npm audit --omit=dev` show no unresolved
   high/critical advisory (CI runs both).
3. `python manage.py makemigrations --check --dry-run` → "No changes detected".
4. Review new migrations for locks and reversibility (DATABASE_SECURITY; long `ALTER`s on large
   tables need an expand/contract plan).
5. Images built once, tagged with the commit SHA, scanned (ECR scan), and the same digest promoted
   staging → production.
6. Staging deployed with the same digest and synthetic data; run the E2E flows in `tests/e2e`
   against staging URLs (they accept `PORTAL_URL`, `BROKER_URL`, `ADMIN_URL`, `PUBLIC_URL`).
   **Do not run `seed_dev_data` in staging or production** — it refuses outside development/test.
7. Confirm a fresh automated snapshot exists (or take a manual snapshot) immediately before any
   migration that changes or removes columns.
8. Change ticket approved per CLOUD_INFRASTRUCTURE §12 (two people for production).

## 5. Deployment order

1. **Snapshot** the database (manual RDS snapshot named `pre-<sha>`).
2. **Run migrations** as a one-off task with the new image:
   `python manage.py migrate --noinput` (forward-compatible migrations only: the old code must keep
   working against the new schema while tasks roll).
3. **Roll the backend** service (rolling update, min healthy 100 %). New tasks must pass
   `/readyz` before receiving traffic.
4. **Roll Celery worker and beat** (beat: exactly one task).
5. **Roll the web apps** (public, portal, broker, admin).
6. **Smoke test** (§7). Watch error rate and latency for 30 minutes (§8).

## 6. Rollback plan

| Situation | Action |
|---|---|
| New tasks fail health checks | ECS keeps the old tasks (deployment circuit breaker with rollback on). Investigate; nothing to undo. |
| Bad code, schema compatible | Redeploy the previous image digest (backend, worker, beat, web). |
| Bad migration, reversible | Redeploy previous image, then `python manage.py migrate <app> <previous_migration>` as a one-off task. All 32 project migrations reverse cleanly on an empty database **[verified locally: migrate → all apps to zero → migrate]**; reversal on populated data is not tested and can drop data in removed columns. |
| Data loss or corruption | Stop writes (maintenance mode: admin platform setting), restore the `pre-<sha>` snapshot or point-in-time to a **new** instance, verify (§10), switch `DATABASE_URL`, re-apply the deletion log (DATABASE_SECURITY §6.2). |
| Web-only problem | Redeploy the previous web image; the BFF has no state. |
| Leaked secret | INCIDENT_RESPONSE_PLAN; rotate (`JWT_SIGNING_KEY` signs everyone out; `FIELD_ENCRYPTION_KEY` needs a re-encryption migration — never just replace it). |

## 7. Health checks and smoke test

- `GET /healthz` — liveness, no dependencies, GET/HEAD only. Use for container liveness.
- `GET /readyz` — database and cache; `503 {"status":"degraded","checks":{...}}` when either fails;
  no hostnames or errors in the body. Use for load-balancer readiness.
  **[verified locally: tests/backend/test_phase8_security.py]**
- Smoke after deploy: public home EN/ML loads; portal sign-in page loads; `/api/v1/auth/config/`
  returns 200; an admin signs in with password + OTP + authenticator; `/readyz` 200 from every
  task. Do not create test accounts in production.

## 8. Logging, monitoring and alerting (to build — none exists yet)

- Application logs are one JSON object per line (`ts`, `level`, `logger`, `msg`, `request_id`,
  `exc`); `extra` fields are dropped so personal data passed that way never reaches the log
  **[verified locally: test_json_log_formatter_drops_extra_fields, and a scan of ~1,150 log records
  from the test suite found no phone numbers, emails, OTPs, tokens or message text]**. Ship stdout
  to CloudWatch Logs; retention 30 days (application), per PRIVACY §6 for audit.
- Alarms (CloudWatch → on-call): 5xx rate > 1 % for 5 min; p95 latency > 1 s for 10 min; `/readyz`
  failures; RDS CPU > 80 %, free storage < 20 %, connections > 80 %; Redis memory > 80 %; Celery
  queue depth and task failures; OTP delivery failures (`otp delivery failed` log line); payment
  webhook signature failures; admin sign-in from a new country.
- Error tracking (e.g. Sentry) is **not integrated**: owner decision (OD-5). If added, scrub request
  bodies, headers and cookies.

## 9. Load testing policy

`tests/load/local_load_test.py` targets a local stack only and refuses any other host. A load test
against staging needs a written plan (scenarios, peak rate, duration, abort criteria, who watches,
Cloudflare/WAF rules temporarily scoped for the test source) and the owner's approval. **Never load
test production.**

Local results (Phase 8, Daphne dev server, synthetic seed data, 16 concurrent workers, read-only
route mix; numbers describe one container and are **not** a capacity estimate for production)
**[verified locally]**:

| Run | Settings | Result |
|---|---|---|
| A | `CONN_MAX_AGE=60` (old default), default throttles, 600 requests | **36 × 500** `OperationalError: remaining connection slots are reserved`; `/readyz` 503 × 4; 37 idle connections left (defect P8-D4) |
| A2 | `CONN_MAX_AGE=0` (new default), default throttles, 600 requests | 0 errors; 155 × 429 from the throttles; p50 314 ms, p95 469 ms; 1 connection left |
| B | pool `DB_POOL_MAX_SIZE=10`, throttles raised, 2,000 requests | 0 errors, 0 non-200; 49 req/s; p50 320 ms, p95 460 ms, p99 517 ms; connections held at 10 |

The script exits 1 when more than 1 % of requests fail or p95 exceeds 1 s.

## 10. Backups and restore

Design: DATABASE_SECURITY §6 (automated backups + PITR, AWS Backup with vault lock, quarterly restore
drills in an isolated account). Locally, a `pg_dump -Fc` / `pg_restore` drill of the synthetic E2E
database restored all rows, reported no unapplied migrations, and seed passwords and encrypted MFA
secrets were readable with the same keys **[verified locally]**. The drill proves the procedure,
not the cloud backup configuration, which does not exist yet.

Restore verification steps: `python manage.py migrate --check`; row counts of `users`,
`candidate_profiles`, `audit_logs`, `payment_orders` against the source; decrypt one MFA secret and
one message with the environment's `FIELD_ENCRYPTION_KEY`; `/readyz` 200; re-apply deletions.

## 11. Edge, network and provider configuration (to do when provisioned)

| Area | Required configuration | Status |
|---|---|---|
| Cloudflare DNS/TLS | Full (strict), TLS 1.2+, HSTS at the edge for the web apps (the apps do not send HSTS themselves), origin certificates, authenticated origin pulls | Not provisioned |
| Cloudflare WAF | Managed rulesets, custom rules and rate limits per CLOUD_INFRASTRUCTURE §4–5; Access in front of the admin dashboard | Not provisioned |
| Firewall / security groups | ALB only from Cloudflare ranges; tasks only from ALB; RDS/Redis only from tasks | Not provisioned |
| Database | RDS PostgreSQL 16, KMS, TLS required, no public access, PITR 35 days | Not provisioned |
| Storage | Two private S3 buckets (profile media; identity documents with their own KMS key), Block Public Access, versioning, lifecycle | Not provisioned |
| Email | SES domain verification, SPF/DKIM/DMARC, production access | Not provisioned |
| SMS | Provider account, DLT entity and templates (India) | Blocked (B-1) |
| Payments | Provider account, webhook URL + secret, live keys in Secrets Manager | Blocked (B-2) |
| Push | FCM/APNs | Blocked (B-3) |

## 12. Never in production

- `DJANGO_DEBUG=true`, `API_DOCS_PUBLIC=true`, `ENABLE_DJANGO_ADMIN=true` (unless approved and
  behind Cloudflare Access), `COOKIE_SECURE=false`, `CELERY_TASK_ALWAYS_EAGER`.
- `seed_dev_data`, synthetic accounts, placeholder prices (`is_placeholder` prices are refused by
  checkout unless the sandbox provider is in use, and sandbox is refused by prod settings).
- `dev_code` / `dev_codes` in responses (only returned when `ENVIRONMENT=development` and the console
  SMS provider is used; both are impossible under prod settings).
- Real personal data in development, test or staging.
