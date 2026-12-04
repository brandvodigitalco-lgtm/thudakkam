# THUDAKKAM — Development Roadmap

> Status: **Draft for approval** · Phases follow the Master Prompt; exit criteria merge PDF §16 release gates.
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
| 7 | Production readiness | 3–4 weeks | Security audit, load tests, IaC, backups, monitoring, store releases, docs | Load/security testing passed, restore drill done, runbooks, app-store approval (item 9) |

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
