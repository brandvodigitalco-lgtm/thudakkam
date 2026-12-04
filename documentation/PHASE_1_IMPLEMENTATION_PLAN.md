# THUDAKKAM — Phase 1 Implementation Plan (Foundation)

> Status: **Approved; built; amended 2026-12-04 for the final decisions — amendment §0 is for your review** · Prepared 2026-12-01
> Incorporates approved decisions D-1, D-3, D-10, D-14, D-15, D-16 ([PRODUCT_DECISIONS.md](PRODUCT_DECISIONS.md)).
> A-1 (`backend/core/`, `web/shared/`, `.github/workflows/`) approved 2026-12-04. Brand palette: blue + gold from the logo (D-14 revised).

## 0. Amendment for the final decisions (2026-12-04) — for review

The plan below was approved and built. On 2026-12-04 you gave final clarifications (PRODUCT_DECISIONS.md). They change Phase 1 as follows; everything else stands.

| Decision | Change to Phase 1 | Status |
|---|---|---|
| **D-16 (corrected)** | Password **and** mobile OTP mandatory. Registration requires a password. Sign-in: mobile number or email + password, then a mobile OTP, every time. Admins add TOTP. Change password (current password + step-up), change email (current password + step-up), account recovery (SMS code + email code). `password_mode` settings removed by migration. | **Done** — backend, web (3 apps) and Flutter; tests pass |
| **D-15** | Email and mobile mandatory and unique (email case-insensitive); mobile OTP activates; email OTP switchable later. | Already built; email channel now also used for recovery |
| **D-1** | +91 only via `allowed_phone_regions`; plans carry currency + market; INR active, AED disabled; generic tax fields. | Phone part built; plans and invoices are Phase 6 (schema documented) |
| **D-3** | Horoscope / nakshatra / rashi / sub-community optional, never affect completeness, submission or approval; optional filters; blanks discoverable by default; user-controlled visibility. | Reference lists built; profile fields are Phase 2 (schema documented) |
| **D-10** | No fixed gender pairing; mutual required preferences; `seeking_genders` needed for discovery, not approval; admins tune ranking only. | Phase 2 (schema and matching model documented) |
| **D-14** | Blue + gold from the logo (your answer: keep blue + gold). | Already built |

**For your review:** (1) the recovery design (two codes, SMS + email) and (2) the proposal to handle a *lost mobile number* through a support-assisted change in Phase 2 — see PHASE_1_REPORT §7.

## 1. Goal

A runnable, tested foundation that every later phase builds on: repository and Docker setup, Django backend core, password + mobile-OTP authentication with mandatory email and account recovery, roles and admin MFA, audit and consent infrastructure, reference data (including the optional D-3 lists), English/Malayalam support, the configurable brand/design system, the first version of the admin dashboard, the app shells for web and mobile, and CI.

**Not in Phase 1:** candidate profiles, photos, verification, discovery, interests, guardians, brokers, chat, payments. Their Django apps are created empty so URLs and settings are stable, but **no navigation item or button for them is shown** in any frontend until they are built (master-prompt rule 3).

## 2. Deliverables

| # | Deliverable | Verifiable outcome |
|---|---|---|
| 1 | Repository structure + `docker-compose.yml` + `.env.example` | `docker compose up` starts Postgres, Redis, backend, Celery worker, Celery beat, Mailpit and the four web apps |
| 2 | Django backend foundation | Health checks pass; OpenAPI at `/api/v1/docs/` |
| 3 | Authentication (D-15, D-16 final) | Register with +91 mobile OTP, mandatory unique email and a **mandatory password**; sign in with mobile number or email + password **and** a mobile OTP every time; account recovery (SMS code + email code); JWT rotation; sessions |
| 4 | Roles, RBAC, admin MFA | 9 roles seeded; admin APIs refuse access without role **and** TOTP |
| 5 | Audit log + consent ledger | Insert-only; privileged actions produce audit rows |
| 6 | Reference data (EN/ML) | Countries, Indian states/districts (Kerala first), languages, religions, communities, sub-communities, nakshatras, rashis — all optional for users |
| 7 | Localisation | API messages, web and mobile UI in English and Malayalam; CI key-parity check |
| 8 | Brand/design system (D-14) | One token file drives web (Tailwind) and mobile (Flutter theme) |
| 9 | Admin dashboard v1 | Login (password + OTP + TOTP), forgot password, dashboard counts, users, roles, audit logs, reference data, translations, settings |
| 10 | Individual portal v1 | Language select, register (with password), login (password + OTP), forgot password, account settings (change password, change email), session management |
| 11 | Broker dashboard v1 | Broker account registration/login and a status page explaining that broker onboarding opens in Phase 4 (informational, no fake actions) |
| 12 | Public website v1 | Home, how it works, for families, for brokers, help/legal pages from CMS, in EN/ML (pricing page deferred to Phase 6 when plans are live) |
| 13 | Flutter app v1 | Splash, language selection, register (with password), login (password + OTP), forgot password, account screen; widget tests |
| 14 | CI | Backend lint + tests (Postgres service), web lint/type-check/test/build, i18n parity, Flutter analyze/test job |
| 15 | Documentation | README (setup, run, test), `documentation/DEVELOPMENT_SETUP.md`, `documentation/TESTING.md`, Phase 1 report |

## 3. Work breakdown (implementation order)

Each step ends with tests passing and the application runnable.

### Step 1 — Repository & infrastructure skeleton
- Folder structure per SYSTEM_ARCHITECTURE §3.
- `infrastructure/docker/backend.Dockerfile` (Python 3.12 slim, non-root user), `infrastructure/docker/web.Dockerfile` (multi-stage Node build, `APP` build arg).
- `docker-compose.yml`: `postgres:16`, `redis:7`, `backend` (Daphne/Uvicorn ASGI), `worker`, `beat`, `mailpit`, `public_website`, `individual_portal`, `broker_dashboard`, `admin_dashboard`.
- `.env.example` with every variable and safe placeholders; `.gitignore` covering `.env`, Firebase config files, build output.
- `.github/workflows/ci.yml`.

### Step 2 — Django project & `core`
- `backend/config/settings/{base,dev,test,staging,prod}.py`; env-driven (`DATABASE_URL`, `REDIS_URL`, `SECRET_KEY`, `OTP_HMAC_KEY`, `JWT_SIGNING_KEY`, `ALLOWED_HOSTS`, `CORS_ALLOWED_ORIGINS`, storage settings…). Production settings refuse to start with missing secrets or `DEBUG=True`.
- Security middleware/headers: HSTS, CSP, secure cookies, CORS allow-list.
- `core`: `BaseModel` (UUID PK, timestamps), `ImmutableModel` (blocks update/delete), response envelope renderer, exception handler with stable error codes, pagination classes, `audit()` service + `AuditLog`, `ConsentRecord`, `PlatformSetting` with typed accessor and defaults, `CMSPage`, `TranslationString`, reference data models, health endpoints `/healthz` and `/readyz`, request-ID logging middleware, structured JSON logging.
- drf-spectacular with Swagger UI (auth-protected outside dev).
- Celery app with Redis broker; Channels ASGI with Redis channel layer (no consumers yet).

### Step 3 — Authentication
- `User` model per DATABASE_SCHEMA §3.1 (`phone` and `email` NOT NULL and unique; **password mandatory**, Argon2id).
- Phone validation via `phonenumbers` restricted to `auth.allowed_phone_regions` (`["IN"]`).
- `OTPVerification` with `channel` (`sms`, `email`), hashed codes, expiry, attempts, resend cool-down; Redis-backed send throttles per phone / IP / device.
- SMS provider interface + `ConsoleSMSProvider` (dev/test only — refuses to load in production); email provider via Django email backend (Mailpit in dev).
- Endpoints (API_SPECIFICATION §2.1): `auth/config`, `send-otp` (register, step-up), `verify-otp`, `register` (password required), `login` (identifier + password → OTP challenge), `login/resend`, `login/verify`, `mfa/setup`, `mfa/confirm`, `mfa/verify`, `refresh`, `logout`, `logout-all`, `me` (GET/PATCH), `sessions`, `password` (change), `password/reset/request`, `password/reset`, `email/change`, `devices`.
- SimpleJWT with refresh rotation + blacklist; refresh-token family reuse detection; access token claims: `roles`, `amr` (`otp`, `pwd`, `totp`), `sid` (session id).
- Sign-in is password first, then an OTP to the registered mobile against a signed, 10-minute challenge (`auth.login_challenge_ttl_seconds`). The earlier `password_mode` setting is retired (migration `core/0003`).
- Account recovery: SMS code **and** email code + new password; signs out every device.
- Account lockout after repeated failed OTP/password attempts.
- 18+ attestation and terms version stored at registration.

### Step 4 — Roles, RBAC, MFA
- `Role`, `UserRole` + seed: `candidate`, `guardian`, `broker_owner`, `broker_staff`, `moderator`, `verification_officer`, `finance_admin`, `support_admin`, `super_admin` (privileged = the five admin roles).
- DRF permission classes: `HasRole(...)`, `IsPrivilegedWithMFA`, plus a base requiring every view to declare permissions.
- `MFADevice` (TOTP via `pyotp`, encrypted secret, hashed recovery codes); MFA mandatory for privileged roles (enrol at first admin login).
- Management command `create_super_admin` (interactive, prompts for phone/email; no default credentials).

### Step 5 — Admin API v1 (all audited, MFA-gated)
- `admin/dashboard` (user counts by role/status, registrations last 7/30 days).
- `admin/users` list/search/filter/detail; `suspend` / `reactivate` (reason required); role grant/revoke (super_admin only).
- `admin/audit-logs` search.
- `admin/reference/{type}` CRUD (countries, locations, languages, religions, communities, sub-communities, nakshatras, rashis).
- `admin/translations` list/update; `admin/cms/pages` CRUD; `admin/settings` get/update (validated keys only).

### Step 6 — Notifications foundation
- `Notification`, `NotificationPreference`, `DeviceToken` registration; provider interfaces (SMS, email, push) with dev implementations; Celery delivery task with retries; EN/ML templates (registration welcome, security alerts: new login, password changed, email changed).

### Step 7 — Localisation
- Django `LocaleMiddleware`; `locale/ml/LC_MESSAGES/django.po` for every backend message and validation error used in Phase 1.
- Shared web dictionaries `web/shared/i18n/{en,ml}.json`; Flutter `lib/l10n/app_{en,ml}.arb`.
- Script `scripts/check-i18n-parity` (web + mobile + backend PO completeness) run in CI.
- Fonts: Noto Sans Malayalam alongside the Latin typeface.
- Malayalam text is drafted by the development team; **native-speaker review is required before launch** (tracked as a Phase 7 task).

### Step 8 — Brand & design system (D-14)
- `web/shared/brand/tokens.json`, provisional logo assets (wordmark + mark, light/dark), favicon/app-icon sources.
- `scripts/generate-brand-tokens` → `web/shared/styles/tokens.css` and `mobile_app/lib/app/theme/brand_tokens.g.dart`.
- Shared Tailwind preset; components: Button, IconButton, Input, PhoneInput (+91 fixed at launch), OTPInput, Select, Checkbox, FormField, Card, StatCard, Modal, Toast, Badge, Avatar, Skeleton, EmptyState, ErrorState, DataTable, Pagination, LanguageSwitcher, AppShell (sidebar/top-bar variants).
- Accessibility: WCAG AA contrast check on tokens, keyboard navigation, focus rings, ARIA labels, 16 px minimum body text, 44 px touch targets.

### Step 9 — Web apps
- `web/` npm workspaces; Next.js App Router + TypeScript + Tailwind in each app; locale-prefixed routes (`/en`, `/ml`).
- Auth via a Next.js server-side route handler (BFF) that stores tokens in `HttpOnly`, `Secure`, `SameSite=Strict` cookies; CSRF protection on state-changing BFF calls.
- **admin_dashboard:** login (mobile or email + password → OTP → TOTP enrol/verify), forgot password, dashboard, users (list, detail, suspend/reactivate with reason, roles), audit logs, reference data editor, translations editor, CMS pages, settings.
- **individual_portal:** language selection, register (phone → OTP → name, email, account type candidate/guardian, language, 18+, terms), login (mobile or email + password → OTP), forgot password, account settings (name, language, change email with password + step-up, change password with current password + step-up), active sessions with revoke, logout.
- **broker_dashboard:** register (account type broker, with password) / login (password + OTP) / forgot password; status page.
- **public_website:** marketing pages + CMS-backed help/legal pages.

### Step 10 — Flutter app
- Project in `mobile_app/` following the layered architecture (UI → view models → repositories → services).
- go_router; Riverpod; dio API client with token refresh interceptor; `flutter_secure_storage` for tokens.
- Screens: splash, language selection, welcome, register (phone, OTP, details + password), login (mobile or email + password, then OTP), forgot password (SMS code + email code + new password), account. The bottom-navigation shell is added in Phase 2 when Home/Discover/Interests/Messages/Profile have real content.
- FCM wiring with config files excluded from git (documented setup steps).
- Widget tests for each auth screen.

### Step 11 — Seed data & documentation
- `seed_reference_data` (idempotent; real reference lists only).
- `seed_dev_data` (synthetic users for every role; refuses to run unless `ENVIRONMENT` is `development` or `test`).
- README run instructions; DEVELOPMENT_SETUP.md; TESTING.md; Phase 1 report.

## 4. Database migrations in Phase 1

| App | Migration contents |
|---|---|
| `core` | `countries`, `locations`, `languages`, `religions`, `communities`, `sub_communities`, `nakshatras`, `rashis`, `consent_records`, `audit_logs`, `cms_pages`, `translation_strings`, `platform_settings`; data migration for default `platform_settings` |
| `authentication` | `users`, `roles`, `user_roles`, `otp_verifications`, `device_tokens`, `mfa_devices`; data migration seeding roles; SimpleJWT `token_blacklist` tables |
| `notifications` | `notifications`, `notification_preferences` |
| Other apps | No migrations (empty apps) |

`consent_records` is created now (ledger infrastructure) though first written in Phase 3. Reference data is loaded by command, not migration, so it can be refreshed.

## 5. Phase 1 platform settings (defaults)

| Key | Default |
|---|---|
| `auth.allowed_phone_regions` | `["IN"]` |
| `auth.login_challenge_ttl_seconds` | `600` (password accepted → OTP must be entered within 10 min) |
| `auth.lockout_minutes` | `15` (wrong passwords and wrong codes both count) |
| `auth.require_email_verification` | `false` (email OTP ready, off) |
| `auth.otp_ttl_seconds` / `otp_max_attempts` / `otp_resend_cooldown_seconds` | `300` / `5` / `30` |
| `auth.otp_send_limit_per_phone` | `3 per 10 min`, `10 per day` |
| `auth.otp_send_limit_per_ip` | `10 per hour` |
| `auth.access_token_minutes` / `refresh_token_days` | `10` / `14` |
| `auth.admin_idle_timeout_minutes` | `30` |
| `i18n.default_language` | `"en"` |
| `brand.support_email`, `brand.logo_url` | placeholders |

## 6. Tests and acceptance criteria

### Automated tests (pytest + pytest-django; Vitest + Testing Library; Playwright; Flutter test)

| Area | Key cases |
|---|---|
| Phone/email validation | +91 accepted; non-IN number rejected (`phone_region_not_supported`); email required; duplicate email (case-insensitive) → `409 email_taken`; duplicate phone → `409 phone_taken` |
| OTP | Hashed at rest; expires after 5 min; single-use; 5 wrong attempts locks; resend cool-down; per-phone and per-IP throttles; console provider unavailable in production settings |
| Registration | Cannot register without verified OTP token; 18+ attestation required; account active with `phone_verified_at` set |
| Login (D-16 final) | Mobile number or email + password, then mobile OTP; neither alone signs in; login OTPs cannot be requested directly; generic error for unknown account / wrong password with no SMS sent; challenge dies on password change; lockout for wrong passwords and wrong codes; suspended accounts refused |
| Account security | Change password needs current password + step-up and signs out other devices; email change needs current password; recovery needs SMS **and** email codes, signs out everywhere, looks identical for unknown accounts |
| Tokens | Refresh rotation; reusing an old refresh token revokes the session family; logout blacklists; logout-all revokes every session |
| MFA | Admin endpoints return `401 mfa_required` without TOTP; after TOTP succeed; non-admin roles get `403` |
| RBAC audit | Test enumerates all URL patterns and fails if a view lacks explicit permission classes |
| Audit | Suspend/reactivate/role changes/settings changes create audit rows with reason; audit rows cannot be updated or deleted |
| Consent ledger | Insert-only enforced |
| Envelope & i18n | Success/error envelope shape; `Accept-Language: ml` returns Malayalam messages |
| Optional fields (D-3) | Reference endpoints serve nakshatra/rashi/sub-community lists; schema check that the corresponding future profile columns are nullable is added in Phase 2 |
| Web | Component tests for design-system components; i18n parity; Playwright: register → login → logout on individual portal; admin login with TOTP |
| Mobile | Widget tests for language selection, sign-in (password → OTP, wrong credentials, expired challenge), forgot password, registration form validation including password rules |

### Phase 1 acceptance criteria
1. `docker compose up` brings the stack up from a clean checkout using only `.env.example` copied to `.env`.
2. A new user can register with a +91 mobile number, OTP and a unique email on the individual portal (web) and the Flutter app (on a Flutter-capable machine), then sign in with mobile number or email + password and a mobile OTP; a forgotten password can be reset with an SMS code and an email code.
3. A super admin can log in with OTP + TOTP, view users, suspend/reactivate with a reason, grant/revoke roles, and see each action in the audit log.
4. Switching to Malayalam translates every Phase 1 screen, form label, validation message and system message.
5. Changing a colour in `tokens.json` and regenerating changes it across all web apps and the Flutter theme.
6. CI is green; no secrets in the repository.

## 7. Dependencies and prerequisites

| Item | Needed for | Status |
|---|---|---|
| Flutter SDK (stable) | Building/testing the mobile app | **Not available in the cloud dev container.** Tests run in CI (Flutter action) or on a developer machine |
| Firebase project (dev) | Push notifications wiring | Needed by end of Phase 1 for FCM test; not required for other Phase 1 work |
| Indian SMS provider + **DLT registration** | Real OTP delivery | Not required for Phase 1 (console provider). Start registration now — it gates staging/real-device testing |
| Email provider | Real email delivery | Not required for Phase 1 (Mailpit) |
| AWS account / region (D-8) | Staging deployment | Not required for Phase 1 (local Docker) |
| Final Malayalam review | Launch | Phase 7 |

No paid third-party service is enabled in Phase 1.

## 8. Python and JavaScript dependencies (planned)

Backend: Django 5.2 LTS, djangorestframework, djangorestframework-simplejwt, drf-spectacular, django-cors-headers, channels, channels-redis, daphne, celery, redis, dj-database-url, psycopg, django-storages + boto3 (configured, used from Phase 2), phonenumbers, pyotp, argon2-cffi, pytest, pytest-django, ruff.
Web: next, react, typescript, tailwindcss, next-intl, zod, vitest, @testing-library/react, playwright, eslint.
Mobile: go_router, flutter_riverpod, dio, flutter_secure_storage, intl, flutter_localizations, firebase_core, firebase_messaging.

## 9. Indicative effort

3–4 weeks for the team described in DEVELOPMENT_ROADMAP. In this Claude Code workflow, Phase 1 will be delivered as a sequence of reviewable commits, one per step in §3, each leaving the application runnable.

## 10. Risks specific to Phase 1

| Risk | Mitigation |
|---|---|
| Flutter cannot be built in the cloud container | CI job with Flutter; code follows installed Flutter agent skills; widget tests run in CI |
| Malayalam translation quality | Mark strings as draft; native review gate before launch |
| DLT registration delay blocks real OTP testing | Start registration in parallel; console/test provider until approved |
| Scope creep into Phase 2 features | Empty apps only; no navigation for unbuilt features |

## 11. If approval A-1 is declined

- Without `backend/core/`: shared models move into `authentication` (audit, settings, CMS, translations) and a new `reference` module inside `candidates` — workable but couples unrelated concerns.
- Without `web/shared/`: each web app carries its own copy of tokens, components and dictionaries, synchronised by script — higher maintenance and drift risk for D-14.
- Without `.github/workflows/`: CI must be configured elsewhere before Phase 1 can be considered complete.

## 12. Phase 1 completion report (to be delivered)

What was built · files created/modified · migrations · how to run · test results · remaining issues · recommendation for Phase 2.
