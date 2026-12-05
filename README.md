# THUDAKKAM — Matrimony Platform

*A New Beginning. A Perfect Companion.* · by Brandvo Digital Co.

THUDAKKAM is a consent-led, adult-only (18+) matrimony platform for Kerala, the UAE/GCC and the worldwide diaspora, in English and Malayalam. It has four workspaces: candidates, parents/guardians, marriage brokers and platform administrators.

## Project status

**Phases 1–7 are built and Phase 8 (QA and launch readiness) has audited them** — see [documentation/PHASE_8_REPORT.md](documentation/PHASE_8_REPORT.md); the backend audit that followed is in [documentation/BACKEND_AUDIT.md](documentation/BACKEND_AUDIT.md). The platform is **not launch-ready**: there is no SMS or payment provider adapter, no cloud environment, no monitoring, and legal review has not been done (DEPLOYMENT_RUNBOOK §1). Earlier phase reports: PHASE_1_REPORT … PHASE_7_REPORT in `documentation/`.

The paragraphs below describe Phase 1 as delivered.

Working today: registration with a mobile OTP, a mandatory email and a mandatory password; sign-in with the mobile number or email + password **and** a mobile OTP every time (D-15, D-16); account recovery with an SMS code and an email code; authenticator-app MFA for administrators; device sessions, roles, audit logs, admin user management, reference data, CMS pages, admin-managed translations and platform settings. These are available through the API, the four web apps and the Flutter app (candidates and guardians).

Profiles, matching, interests, chat, guardian/broker delegation, verification and payments start in Phase 2 and later ([DEVELOPMENT_ROADMAP.md](documentation/DEVELOPMENT_ROADMAP.md)). The apps do not show buttons for features that are not built yet.

**Security expansion (proposed 2026-12-04, awaiting approval):** a security gap analysis and backlog covering the Cloudflare edge, AWS network, database, data protection, payments, delegation, identity documents and incident response — see [SECURITY_BACKLOG.md](documentation/SECURITY_BACKLOG.md). No infrastructure has been created and no paid service purchased. Controls listed there are not in place until their tests pass.

## Quick start (local, synthetic data only)

```bash
cp .env.example .env        # then fill in the secrets as the file explains
```

```bash
docker compose up -d                  # Postgres, Redis, Mailpit, backend, Celery
```

```bash
docker compose --profile web up -d    # plus the four web apps
```

```bash
docker compose exec -e DEV_SEED_PASSWORD='choose-a-synthetic-password' backend python manage.py seed_dev_data   # synthetic users for every role
```

| Service | URL |
|---|---|
| Public website | http://localhost:3000 |
| Candidate & guardian portal | http://localhost:3001 |
| Broker dashboard | http://localhost:3002 |
| Admin dashboard | http://localhost:3003 |
| API docs (dev only) | http://localhost:8000/api/v1/docs/ |
| Mailpit (caught email) | http://localhost:8025 |

Sign in with a seeded mobile number or email (see DEVELOPMENT_SETUP §4.2) and that password. In development the OTP code is returned as `dev_code` in the API response (see the browser's network panel); codes are never written to the log. Emailed recovery codes appear in Mailpit. The console SMS provider refuses to run outside development and test.

To run each part without Docker, or to run the mobile app, see [documentation/DEVELOPMENT_SETUP.md](documentation/DEVELOPMENT_SETUP.md). For tests, see [documentation/TESTING.md](documentation/TESTING.md).

## Stack

Flutter 3.50 (mobile) · Next.js 15 + React 19 + TypeScript + Tailwind (web) · Django 5.2 + DRF (backend) · PostgreSQL 16 · Redis 7 + Celery · AWS S3 (later phases) · Docker · GitHub Actions.

## Repository structure

```
mobile_app/        Flutter app for candidates and guardians
web/               npm workspaces: public_website, individual_portal, broker_dashboard,
                   admin_dashboard and shared (design system, BFF auth, API client)
backend/           Django project: config, core, authentication, notifications and the
                   domain apps (candidates, guardians, brokers, matchmaking, messaging,
                   verification, subscriptions, payments, moderation — filled in later phases)
infrastructure/    docker (Dockerfiles); aws and deployment come in Phase 7
scripts/           check_i18n.py, generate_brand_tokens.py
tests/backend/     backend test suite (pytest)
documentation/     planning, design and phase reports
.github/           CI workflow and Dependabot
```

## Documentation

| Document | Contents |
|---|---|
| [PHASE_8_REPORT.md](documentation/PHASE_8_REPORT.md) | **QA, security and launch-readiness audit of Phases 1–7: verified status, defects, checks run, blockers** |
| [BACKEND_AUDIT.md](documentation/BACKEND_AUDIT.md) | Backend audit against Phases 1–8: status per area with test evidence, features built in the audit, provisional choices, blockers, commands |
| [DEPLOYMENT_RUNBOOK.md](documentation/DEPLOYMENT_RUNBOOK.md) | Launch blockers, environment variables, deploy order, rollback, health checks, load-test policy (never executed on cloud) |
| [PHASE_1_REPORT.md](documentation/PHASE_1_REPORT.md) | What Phase 1 delivered, test results, open issues |
| [PRODUCT_DECISIONS.md](documentation/PRODUCT_DECISIONS.md) | Product-owner decision log (binding) |
| [DEVELOPMENT_SETUP.md](documentation/DEVELOPMENT_SETUP.md) | Run the backend, web apps and mobile app locally |
| [TESTING.md](documentation/TESTING.md) | Test suites, CI, synthetic data rules |
| [SYSTEM_ARCHITECTURE.md](documentation/SYSTEM_ARCHITECTURE.md) | Architecture, stack, web BFF, mobile client, i18n, design system |
| [API_SPECIFICATION.md](documentation/API_SPECIFICATION.md) | `/api/v1/` conventions and endpoints (implemented and planned) |
| [DATABASE_SCHEMA.md](documentation/DATABASE_SCHEMA.md) | ERD, tables, permission scopes, status models |
| [SECURITY.md](documentation/SECURITY.md) | Security controls, threat review, privacy, dependency policy |
| [SECURITY_BACKLOG.md](documentation/SECURITY_BACKLOG.md) | Security gap analysis, decisions needed (SD-1…SD-16), 121-task security backlog, traceability (proposed) |
| [SECURITY_ARCHITECTURE.md](documentation/SECURITY_ARCHITECTURE.md) | Layers of defence, security, data-flow, payment and network diagrams, delegation check, OWASP mapping, alerts |
| [CLOUD_INFRASTRUCTURE.md](documentation/CLOUD_INFRASTRUCTURE.md) | Cloudflare plan (manual vs IaC), rate limits, AWS accounts, network, storage, secrets |
| [DATABASE_SECURITY.md](documentation/DATABASE_SECURITY.md) | Encryption, TLS, roles and grants, backups, restore drills, audit logging, migration safety |
| [PAYMENT_SECURITY.md](documentation/PAYMENT_SECURITY.md) | Hosted checkout, webhooks, entitlement rules, refunds, reconciliation, provider responsibilities |
| [PRIVACY_AND_DATA_PROTECTION.md](documentation/PRIVACY_AND_DATA_PROTECTION.md) | Data classes, classification register, retention, logs, data rights |
| [SECURITY_TEST_PLAN.md](documentation/SECURITY_TEST_PLAN.md) | Security test catalogue, IDOR matrix, tooling, rules (synthetic data, no destructive production tests) |
| [INCIDENT_RESPONSE_PLAN.md](documentation/INCIDENT_RESPONSE_PLAN.md) | Severity, roles, playbooks, regulatory notification (draft) |
| [DEVELOPMENT_ROADMAP.md](documentation/DEVELOPMENT_ROADMAP.md) | Phases 0–7 and milestones |
| [PROJECT_PLAN.md](documentation/PROJECT_PLAN.md) | Requirements analysis, gaps, open decisions, backlog |
| [PHASE_1_IMPLEMENTATION_PLAN.md](documentation/PHASE_1_IMPLEMENTATION_PLAN.md) | The approved Phase 1 plan |
| [PHASE_2_IMPLEMENTATION_PLAN.md](documentation/PHASE_2_IMPLEMENTATION_PLAN.md) | Phase 2 inspection, decisions, backlog P2-01…P2-18, milestones (proposed) |

The product specification is the *THUDAKKAM Full Product and System Design Report v1.0* (23 November 2026). The brand uses the blue-and-gold logo palette (D-14, revised).

## Ground rules

- Never commit secrets or `.env`. Use synthetic test data only; never load production personal data locally.
- Database changes go through Django migrations.
- Product decisions are the product owner's; see the decision log before changing behaviour.
