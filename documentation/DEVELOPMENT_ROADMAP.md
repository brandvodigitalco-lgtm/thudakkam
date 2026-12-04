# THUDAKKAM — Development Roadmap

> Status: **Draft for approval** · Phases follow the Master Prompt; exit criteria merge PDF §16 release gates.
> **2026-12-04:** a parallel security track (S0–S2) and per-phase security gates are proposed in §6, pending approval ([SECURITY_BACKLOG](SECURITY_BACKLOG.md)).
> Durations are indicative for a small team (2 backend, 2 frontend/web, 1 Flutter, 1 QA, part-time design/DevOps). They are not commitments.

## 1. Phase overview

| Phase | Name | Indicative duration | Key deliverables | Exit criteria |
|---|---|---|---|---|
| 0 | Analysis & planning | 1 week | PROJECT_PLAN, SYSTEM_ARCHITECTURE, DATABASE_SCHEMA, API_SPECIFICATION, DEVELOPMENT_ROADMAP, SECURITY | **Product owner approves docs + Phase 1 decisions** |
| 1 | Foundation | 3–4 weeks | Repo structure, Docker, Django core, auth/OTP/JWT/MFA, roles, audit, consent ledger, reference data, i18n, design system, admin v1, Flutter + web shells, CI | Register/login/OTP/MFA work end-to-end on web & API; admin can manage users/roles; EN/ML switch works; CI green |
| 2 | Candidate system | 5–6 weeks | Profiles & sections, photos, ID verification, admin queues, privacy, discovery, recommendations, interests, shortlists | Candidate can register → complete → submit → be approved → search → shortlist → send/receive interests (PDF MVP checklist items 1, 5) |
| 3 | Guardian system | 2–3 weeks | Invitations, OTP, scopes, assistance, suggestions, revocation | Parent invites; candidate must accept; candidate can revoke with immediate effect (MVP item 2) |
| 4 | Broker system | 5–6 weeks | Onboarding, verification, approval, plan gate, clients, consent, matchmaking, follow-ups, calendar, staff, reports | Broker registers → verified → subscribed → invites client; client unsearchable until consent + verification (MVP items 3, 4) |
| 5 | Matching & communication | 3–4 weeks | Mutual acceptance, realtime chat, notifications, contact sharing, block/report | Chat inaccessible before mutual acceptance and after block/revocation (MVP item 6); admin handles reports with reason codes (item 7) |
| 6 | Billing & payments | 3–4 weeks | Plans, checkout, webhooks, invoices, refunds, entitlements | Payment webhooks reconciled; entitlements only after verified webhook (item 8) |
| 7 | Production readiness | 3–4 weeks | Security audit, load tests, IaC, backups, monitoring, store releases, docs; security launch gate S2 (§6) | Load/security testing passed, restore drill done, runbooks, app-store approval (item 9); all P0 security tasks done and tested; external assessment with no open critical or high findings |

Phases 1–6 together form the MVP (PDF §16 phases 1–2). Phase 7 ends at production launch.

## 2. Phase 1 — detailed implementation plan

> Superseded in detail by [PHASE_1_IMPLEMENTATION_PLAN.md](PHASE_1_IMPLEMENTATION_PLAN.md), which incorporates the approved decisions. The outline below is kept for overview.

**Goal:** a runnable, secure foundation that every later phase builds on.

### 2.1 Backend
1. Django project in `backend/` with split settings (`dev`, `test`, `staging`, `prod`) driven by environment variables; PostgreSQL via `DATABASE_URL`; Redis; Celery app + beat; Channels ASGI app (consumer stubs come in Phase 5).
2. `core`: `BaseModel` (UUID, timestamps), response envelope renderer, exception handler with stable error codes, pagination classes, `AuditLog` + `audit()` service, `ConsentRecord` (append-only), reference data models + fixtures (EN/ML), `CMSPage`, `TranslationString`, `PlatformSetting`, health endpoints.
3. `authentication`: custom `User` (phone login), `Role`, `UserRole`, `OTPVerification`, `DeviceToken`, `MFADevice`; services for OTP issue/verify with throttles; endpoints from API_SPECIFICATION §2.1; SimpleJWT with rotation + blacklist; Argon2; lockout; TOTP MFA enforced for privileged roles.
4. `notifications`: `Notification`, `NotificationPreference`, provider interfaces (SMS, email, push) with console/no-op dev implementations; Celery delivery task.
5. Empty app packages (models deferred to their phases) for `candidates`, `guardians`, `brokers`, `matchmaking`, `messaging`, `verification`, `subscriptions`, `payments`, `moderation` so URLs/settings are stable.
6. Admin API v1: users list/detail, suspend/reactivate, role grant/revoke, audit-log search, reference-data CRUD, translations, settings — all MFA-gated and audited.
7. drf-spectacular schema + Swagger UI.
8. Seed command: synthetic users for every role (dev only, refuses to run when `ENVIRONMENT=production`).

### 2.2 Web
1. `web/` npm workspaces; `web/shared`: Tailwind preset with design tokens, components (Button, Input, OTPInput, Select, FormField, Card, Modal, Toast, Badge, Skeleton, EmptyState, ErrorState, DataTable), i18n dictionaries (`en.json`, `ml.json`), typed API client, auth BFF helpers.
2. `public_website`: home, how it works, for families, for brokers, pricing (from `/plans/`), help/legal from CMS — EN/ML.
3. `individual_portal`: language select, register (mobile OTP → details incl. mandatory email → 18+), login (mobile number or email + password, then mobile OTP — D-16 final), forgot password (SMS + email codes), account settings, workspace switcher (candidate / guardian). Later-phase pages are **not shown** in navigation until built (no fake buttons).
4. `broker_dashboard`: register/login shell and "application status" page (full features Phase 4).
5. `admin_dashboard`: login + MFA enrolment/verification, dashboard (user counts), users, roles, audit logs, reference data, translations, settings.

### 2.3 Mobile
Flutter project: theme from tokens, EN/ML ARB localisation, splash, language selection, register/OTP/login/forgot-password flows against the API, secure token storage, bottom-navigation shell (tabs appear as their phases land). FCM wiring with a placeholder Firebase config excluded from git.

### 2.4 Infrastructure & tooling
`docker-compose.yml` (postgres, redis, backend, celery worker, celery beat, mailpit for email preview, four web apps), `infrastructure/docker/*.Dockerfile`, `.env.example`, GitHub Actions CI (backend lint + tests with Postgres service, web lint/type-check/build, Flutter analyze/test when the runner has Flutter), README with setup instructions.

### 2.5 Phase 1 tests
- Unit: OTP hashing/expiry/attempts, password policy, role checks, audit immutability, consent immutability.
- API: register/login/refresh-rotation/reuse-detection/logout, MFA-required for admin APIs, throttling, envelope format, EN/ML error messages.
- Permission: URL-pattern audit test (every view declares permissions); non-admin → admin APIs 403.
- Web: component tests (Vitest + Testing Library), i18n key parity check, Playwright smoke test for register/login.
- Mobile: widget tests for auth screens (run where Flutter is available).

### 2.6 Phase 1 decisions needed
D-1, D-14, D-15, D-16 — **approved 2026-12-01** (see PRODUCT_DECISIONS.md). Still pending: approval A-1 of the `core/`, `web/shared/` and `.github/` additions.

## 2a. Phase 2 — detailed implementation plan

See [PHASE_2_IMPLEMENTATION_PLAN.md](PHASE_2_IMPLEMENTATION_PLAN.md): inspection results, decisions P2D-1 … P2D-18, backlog P2-01 … P2-18 and milestones M2.1 … M2.8 (proposed 2026-12-04).

## 3. Milestones

| Milestone | After phase | Demo |
|---|---|---|
| M1 Foundation | 1 | Register, OTP, login, MFA admin, language switch |
| M2 Candidate alpha | 2 | Profile → approval → search → interests |
| M3 Family & brokers | 3–4 | Guardian and broker consent flows |
| M4 MVP feature-complete | 5–6 | Mutual match chat, payments in sandbox |
| M5 Launch candidate | 7 | Staging sign-off, store builds, security report |

## 4. Definition of done (every backlog item)

Code + migrations reviewed; service-layer tests and API/permission tests passing; EN and ML strings present; OpenAPI updated; audit events for privileged actions; no secrets; docs updated; application runnable via `docker compose up`.

## 5. Proposed configurable defaults (pending product approval)

| Setting | Default |
|---|---|
| Interest expiry | 30 days |
| Free tier interests per day | 5 sent; unlimited received |
| Premium interests per day | 30 |
| Messages rate limit | 30 / minute / user |
| Broker search | 200 profile views / day (Starter), 1,000 (Professional/Agency) |
| Guardian / broker invitation expiry | 7 days |
| Profile re-review on edit | Changes to photos, name, about, DOB trigger re-review |
| Verification validity | 2 years |

## 6. Security track (proposed 2026-12-04, pending approval)

Security work runs alongside the feature phases. The rule is: **a critical control is never postponed because its feature comes later.** If a later feature needs a control, the control is built first.

### 6.1 Track milestones

| Milestone | When | Contents | Needs approval of |
|---|---|---|---|
| **S0: code and CI** | During Phase 2 | Log redaction (SEC-04.04); per-group throttles (SEC-07.05); secret scanning (SEC-07.12); database TLS settings, separate migration role, DB-level append-only grants tested locally (SEC-03.02–.04); migration safety check (SEC-03.09); client-IP mode (SEC-01.13); field classification registry (SEC-04.01); out-of-band security notifications (SEC-05.03); JWT key (SEC-05.07); PR checklist, settings guard, OpenAPI diff, Actions pinning (SEC-07.01, .08, .09, .16); local port binding (SEC-02.12) | This backlog only — no paid services |
| **S1: staging environment** | Before anyone outside the team uses any environment | AWS staging account and network (SEC-02.*); Cloudflare staging configuration (SEC-01.*); RDS, Redis and S3 with encryption and roles; IaC; container, IaC and DAST scanning; central logging and first alerts | SD-1 to SD-7, SD-13, SD-15 (paid services) |
| **S2: launch gate** | Phase 7 | Production build-out; all P0 tasks done and tested; restore drill (SEC-03.07); tabletop exercises (SEC-10.04); regulatory readiness (SEC-10.08); external penetration test (SEC-07.17) | SD-10 and production go-live |

### 6.2 Security gates per feature phase

| Phase | Security tasks that must be done and tested before the phase is complete |
|---|---|
| 2 Candidate | SEC-03.12 actor-aware selectors; SEC-04.02 serializer allow-lists; SEC-04.03 key ring; SEC-04.06 signed URLs; SEC-04.07 access logging; SEC-05.02 suspicious sign-in; SEC-05.05 admin hardening; SEC-07.02 IDOR matrix (candidate objects); SEC-07.14 photo pipeline; SEC-09.01–.05 identity documents; SEC-08.01 delegation **design and data model** |
| 3 Guardian | SEC-08.01 merged before the first guardian endpoint; SEC-08.02 revocation; SEC-08.06 activity log; SEC-08.07 candidate-only actions; SEC-04.10 consent propagation |
| 4 Broker | SEC-08.03 disclosure limits; SEC-08.04 anti-scraping; SEC-08.05 staff scoping; SEC-08.08 suspension effects |
| 5 Matching & chat | SEC-07.15 WebSocket security; SEC-01.12 WebSockets through the edge (if staging exists); SEC-04.08 export and SEC-04.09 deletion complete across all data |
| 6 Billing | SEC-06.01–.14 |
| 7 Production | Everything still open at P0, plus milestone S2 |

### 6.3 Reporting

Each phase report adds a security section: tasks completed (with test IDs), tasks deferred (with the reason and approval), new findings, and accepted risks.

