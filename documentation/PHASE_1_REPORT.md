# THUDAKKAM — Phase 1 Completion Report (Foundation)

> Date: 2026-12-04 · Branch: `claude/gracious-cannon-097swg` · Plan: [PHASE_1_IMPLEMENTATION_PLAN.md](PHASE_1_IMPLEMENTATION_PLAN.md)
> Decisions applied: D-1, D-3, D-10, D-14 (revised: blue + gold), D-15, D-16, A-1 ([PRODUCT_DECISIONS.md](PRODUCT_DECISIONS.md)).

## 1. Summary

Phase 1 delivered the foundation the plan described: a runnable, tested platform where people can register and sign in with a mobile OTP and a mandatory email address, administrators can manage users with MFA and a full audit trail, and every screen works in English and Malayalam. This works across the API, four web apps and the Flutter app.

No profile, matching, interest, chat, delegation, verification or payment feature was started. The apps contain no buttons or menu items for them: where a later feature is mentioned, it is plain text that says it is coming.

## 2. What was developed

### Backend (Django 5.2 + DRF, PostgreSQL 16, Redis, Celery)

- **Core:** response envelope and stable error codes, request IDs, structured logging, health checks (`/healthz`, `/readyz`), trusted-proxy client IPs (`NUM_PROXIES`), platform settings with defaults, insert-only audit log and consent ledger, reference data (countries, Indian locations, languages, religions, communities and the optional D-3 lists: sub-communities, nakshatras, rashis), versioned CMS pages, admin-managed translations, OpenAPI schema and Swagger UI.
- **Authentication (D-15, D-16):** +91 phone validation with a configurable allowed-regions list (ready for UAE/GCC), OTP (HMAC-hashed, 5-minute expiry, attempt and send limits, resend cool-down), registration with a verification token, mandatory unique email, 18+ and terms consent records, OTP sign-in on every login, optional password as an extra factor (disabled / optional / required-for-roles), lockout, JWT with rotation and reuse detection, one session record per sign-in with device names, logout / logout-all / per-device sign-out, OTP step-up for password and email changes.
- **Roles and MFA:** candidate, guardian, broker owner/staff and the five privileged roles; TOTP MFA required for privileged roles before any admin call, with 8 one-time recovery codes; every endpoint declares its permissions, which a test enforces.
- **Admin API:** dashboard counts; user search with masked contact details; an audited detail view; suspend/reactivate with reason (suspension ends all sessions at once); role grant/revoke; audit-log search; reference-data, translation and CMS management; platform settings.
- **Notifications foundation:** notification records and preferences, email on commit, templates in both languages, SMS/push provider interfaces (console SMS only for development; push is a no-op until FCM is approved).
- **Localisation:** all API messages and validation errors in English and Malayalam, chosen by `Accept-Language` or the user's preference.
- **Commands:** `seed_reference_data` (idempotent), `seed_dev_data` (synthetic users for every role; refuses outside development/test), `create_super_admin` (no default credentials).

### Web (Next.js 15, React 19, TypeScript, Tailwind; npm workspaces)

- **`web/shared`:** design system generated from brand tokens, layout shells, form primitives (labelled fields, OTP input, busy buttons, banners), EN/ML dictionaries with locale-prefixed routes, API client, and the BFF (server-side auth, HttpOnly cookies, CSRF, proxy allow-lists, workspace checks).
- **Public website (3000):** home page, legal/help pages from the CMS, language switch.
- **Individual portal (3001):** candidate/guardian registration and sign-in, account page (details, language, password factor, email change, signed-in devices).
- **Broker dashboard (3002):** broker registration and sign-in, a dashboard stating that agency verification and candidate management open in a later release (Phase 4).
- **Admin dashboard (3003):** OTP + authenticator sign-in and enrolment with recovery codes, dashboard, users (list, audited detail, suspend/reactivate, roles), audit log, reference data, translations, CMS, platform settings.

### Mobile (Flutter 3.50, Riverpod, go_router, dio)

First-launch language choice, welcome, registration (OTP → details with 18+ and terms consent), sign-in (OTP plus password when set), and an account screen (details, language, devices, sign out of one or all devices) for candidates and guardians. Tokens are kept in the Keystore/Keychain with single-flight refresh. Broker and admin accounts are refused and pointed to the right website.

### Brand and design system (D-14 revised)

One source file, `web/shared/brand/tokens.json` (navy/blue/gold from the logo). A generator writes CSS variables and the Flutter theme and checks WCAG AA contrast pairs. Logo assets are shared by the web apps and the mobile app.

### Tooling and documentation

GitHub Actions CI (five jobs, §5), Dependabot, `.dockerignore`, a Playwright smoke test of the four web apps, and updated README, DEVELOPMENT_SETUP, TESTING, API_SPECIFICATION, SECURITY and SYSTEM_ARCHITECTURE documents.

## 3. Files created and modified

374 files changed between the start of Phase 1 and this report (about 30,700 lines added). Nothing was deleted from the planned structure.

| Area | Added | Main locations |
|---|---|---|
| Backend | 111 | `backend/config/` (settings per environment, URLs, ASGI, Celery), `backend/core/`, `backend/authentication/`, `backend/notifications/`, `backend/locale/ml/`, empty domain apps for later phases |
| Backend tests | 16 | `tests/backend/` (13 test modules + fixtures) |
| Web | 129 | `web/shared/` (components, server/BFF, i18n, brand, styles, tests); one folder per app with `app/[locale]/…` pages, `bff.config.ts`, `middleware.ts` |
| Mobile | 99 | `mobile_app/lib/` (app, data, domain, ui, l10n), `mobile_app/test/`, Android/iOS config |
| Infrastructure | 3 | `docker-compose.yml`, `infrastructure/docker/backend.Dockerfile`, `web.Dockerfile`, `.dockerignore` |
| Scripts | 2 | `scripts/check_i18n.py`, `scripts/generate_brand_tokens.py` |
| CI | 2 | `.github/workflows/ci.yml`, `.github/dependabot.yml` |
| End-to-end | 1 | `tests/e2e/web_smoke.js` |
| Documentation | 3 new, 4 updated | `PHASE_1_REPORT.md`, `DEVELOPMENT_SETUP.md`, `TESTING.md`; updated `README.md`, `API_SPECIFICATION.md`, `SECURITY.md`, `SYSTEM_ARCHITECTURE.md`, `.env.example` |

Commits, one or more per plan step: `ba64bde` (steps 1–2), `219c066` (3–4), `7054c40` (5–7), `3faceb7` (8–9), `78bb29a` (10), and `b3a59e5`…`56444e6` plus this report (11).

## 4. Database migrations

All changes are Django migrations; no manual schema changes. Every migration only creates tables, constraints and seed rows. None of them drop or rewrite data.

| Migration | Contents |
|---|---|
| `authentication/0001_initial`, `0002_initial` | `users` (UUID PK, unique phone and case-insensitive unique email, status, preferred language, consent timestamps, lockout fields), `roles`, `user_roles`, `otp_verifications`, `user_sessions`, `device_tokens`, `mfa_devices` (TOTP secret encrypted; recovery codes stored as hashes) |
| `authentication/0003_seed_roles` | Data migration: the role list (reversible) |
| `core/0001_initial` | Reference tables (countries, locations, languages, religions, communities, sub-communities, nakshatras, rashis), `consent_records`, `audit_logs`, `cms_pages` (unique slug + locale + version), `translation_strings`, `platform_settings` |
| `core/0002_consent_audit_occurred_at_default` | Database default for `occurred_at` on the two ledgers |
| `notifications/0001_initial` | `notifications`, `notification_preferences` |
| SimpleJWT `token_blacklist` | Outstanding/blacklisted refresh tokens (third-party migrations) |

Reference data is loaded by `seed_reference_data`, not by migrations, so it can be refreshed. `makemigrations --check` is clean and runs in CI.

## 5. How to run

```bash
cp .env.example .env
```

Fill in the four secrets as the file explains. Then:

```bash
docker compose --profile web up -d
```

```bash
docker compose exec backend python manage.py seed_dev_data
```

Then open http://localhost:3001 (portal), http://localhost:3003 (admin) and the other apps. OTP codes appear in `docker compose logs -f backend`. Running without Docker, the mobile app and all test commands are in [DEVELOPMENT_SETUP.md](DEVELOPMENT_SETUP.md) and [TESTING.md](TESTING.md).

## 6. Test results

| Suite | Result |
|---|---|
| Backend — pytest on PostgreSQL 16 | **268 passed** |
| Web — Vitest (`web/shared`) | **18 passed**; typecheck, lint and production build of all four apps pass |
| Mobile — flutter_test | **33 passed**; `flutter analyze`: no issues; formatting clean |
| Web end-to-end (Playwright, real backend, 4 apps) | **18/18 checks passed**: register → account, HttpOnly/SameSite=Strict cookies, no token in the page, details update, sign out/in, Malayalam, broker refused by the portal and accepted by the broker dashboard, admin OTP + authenticator enrolment and recovery codes, suspend (and the suspended user's session ends), audit entry, public site at 390 px with no horizontal scroll, no page errors |
| Mobile end-to-end (Flutter web build against the real backend) | **10/10 checks passed** — manual run; covers the same register / sign-in / account / Malayalam / device flows (not in CI, because it needs a browser rendering setup specific to this machine) |
| Static checks | ruff lint and format, migrations check, `compilemessages`, EN/ML parity (backend, web, mobile), brand tokens up to date with contrast checks — all pass |
| Dependency audit | `pip-audit` (backend production requirements): no known vulnerabilities. `npm audit --omit=dev`: 0 vulnerabilities. One dev-only finding accepted with a review date (§7) |
| GitHub Actions | **All five jobs green** on commit `56444e6`: i18n/brand, backend, web, mobile, and the Docker Compose stack (all images built, stack started from `.env.example`, backend and four apps healthy, synthetic users seeded) |

### Acceptance criteria (plan §6)

| # | Criterion | Status |
|---|---|---|
| 1 | `docker compose up` from a clean checkout with `.env.example` → `.env` | **Met**, verified in CI by the `docker-stack` job on every push. Verifying it surfaced a port bug: the portal, broker and admin apps were unreachable in Docker. It is now fixed |
| 2 | Register with +91, OTP and unique email on web and Flutter; sign in with mobile + OTP | Met (web E2E, Flutter widget tests and Flutter web run against the real backend). Not yet tried on a physical Android/iOS device |
| 3 | Super admin: OTP + TOTP, view users, suspend/reactivate with reason, grant/revoke roles, actions in the audit log | Met (API tests + web E2E) |
| 4 | Malayalam translates every Phase 1 screen, label, validation and system message | Met technically: parity enforced in CI. **Malayalam wording is a draft pending native-speaker review** |
| 5 | A colour change in `tokens.json` propagates to all web apps and the Flutter theme | Met (single generator, `--check` in CI) |
| 6 | CI green; no secrets in the repository | **Met.** No secrets in the repository; throwaway test keys exist only in test settings and are generated per CI run |

## 7. Remaining issues

### Needs a product-owner decision

1. **Forgot password.** Not built. Resetting a password with only a phone OTP would let anyone holding the phone bypass the second factor that the user chose. Options: reset needs phone OTP **and** an emailed link; or support-assisted reset. *Recommendation: phone OTP plus email link.*
2. **Terms of Use and Privacy Policy text.** Registration asks users to accept version `2026-12-01`, but no legal text has been written; the public legal pages show "not available yet" until a support admin publishes them through the CMS. Legal must supply both texts (EN and ML) before any real user registers.
3. **Mobile application ID.** `app.thudakkam.thudakkam` is a placeholder; store listings need the final Android application ID / iOS bundle ID.
4. **Push notifications (FCM).** Needs a Firebase project — an external integration that requires your approval (rule 18). The backend stores device tokens already; nothing is sent.

### Technical follow-ups

1. **`NUM_PROXIES` in production** must equal the real number of proxy hops (load balancer + BFF) — set and verified at deployment (Phase 7). See SECURITY §6.5.
2. **Dev-only `cross-spawn` advisory** (via ESLint; Windows-only): upgrade after 2026-12-12, when the fixed release has been out for two weeks.
3. **Next.js 16** upgrade deferred; Next 15.5 receives security fixes. Plan it before launch.
4. **Nonce-based CSP** (remove `'unsafe-inline'` scripts), **database-level immutability** for audit/consent tables, container image scanning, smaller web images (Next.js standalone output) — Phase 7 hardening.
5. **Real SMS provider** needs TRAI DLT registration; start the paperwork early because it can take weeks.
6. **Native-speaker review** of all Malayalam strings (backend `.po`, web JSON, mobile ARB).
7. **Physical-device testing** of the Flutter app on Android and iOS (needs a machine with the SDKs and devices or emulators).
8. **Legal review** of consent texts, retention periods and the DPDP Act obligations before launch (SECURITY.md note).

## 8. Recommendation for Phase 2

Proceed with **Phase 2 — Candidate system** as planned in the roadmap, after:

1. Your decision on forgot-password (decision item 1). It can be built in Phase 2 alongside profile work.
2. Starting the DLT registration and the Terms/Privacy drafting in parallel; neither blocks Phase 2 development.

Phase 2 scope (roadmap): candidate profiles and sections (preferences with `seeking_genders` and must-haves per D-10; optional horoscope/community fields per D-3), photos (validation, EXIF stripping, private storage), privacy settings, ID verification, admin moderation queues, discovery and mutually-eligible recommendations, shortlists and interests. Exit criterion: a candidate can register → complete → submit → be approved → search → shortlist → send/receive interests.

Because Phase 2 is large (5–6 weeks in the roadmap), I recommend delivering it in two reviewable halves:

- **2a:** profiles, photos, privacy, completeness, submission and the moderation queue.
- **2b:** ID verification, discovery, recommendations, shortlists and interests.

Two points will come to you for approval during Phase 2:

- Photos and ID documents need private storage. Development uses local storage; creating AWS S3 buckets is an external resource.
- An ID-verification provider would be a paid integration (not yet chosen; see PROJECT_PLAN integrations). Until it is chosen, verification can be built as a manual officer review.
