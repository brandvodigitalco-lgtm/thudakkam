# THUDAKKAM — System Architecture

> Status: **Updated for approved decisions D-1, D-3, D-10, D-14, D-15, D-16 (2026-12-01) and A-1; Phase 1 as built (2026-12-04)** · Source: PDF §9 + Master Prompt + [PRODUCT_DECISIONS.md](PRODUCT_DECISIONS.md).
> **2026-12-04:** security architecture expansion proposed (pending approval). Summary of changes in §15; detail in [SECURITY_ARCHITECTURE](SECURITY_ARCHITECTURE.md) and [CLOUD_INFRASTRUCTURE](CLOUD_INFRASTRUCTURE.md).
> All diagrams are conceptual (PDF Appendix C).

## 1. Architecture style

A **modular monolith**: one Django backend with strict domain boundaries (one Django app per domain), plus background workers. This is simpler to build and operate than microservices and leaves room to split high-load domains (chat, search, notifications) later (PDF §9).

```mermaid
flowchart LR
  subgraph Clients
    M[Flutter app<br/>Android / iOS]
    PW[public_website]
    IP[individual_portal<br/>candidate + guardian]
    BD[broker_dashboard]
    AD[admin_dashboard]
  end

  subgraph Edge
    CF[Cloudflare edge — proposed, SD-1<br/>DNS, TLS, WAF, DDoS,<br/>rate limits, bots, Access for admin]
    LB[AWS ALB / HTTPS<br/>accepts Cloudflare only]
  end

  subgraph Backend["Django backend (modular monolith)"]
    API[REST API /api/v1<br/>DRF + OpenAPI]
    WS[WebSocket /ws<br/>Django Channels]
    SVC[Domain services]
  end

  subgraph Workers
    CW[Celery workers]
    CB[Celery beat<br/>scheduled jobs]
  end

  subgraph Data
    PG[(PostgreSQL)]
    RD[(Redis<br/>cache, queues,<br/>channel layer, rate limits)]
    S3P[(S3 profile-media<br/>private, signed URLs)]
    S3D[(S3 identity-docs<br/>private, KMS, access-logged)]
  end

  subgraph External
    SMS[SMS / WhatsApp OTP]
    EM[Email]
    FCM[Firebase Cloud Messaging]
    PAY[Payment provider]
    IDV[ID verification provider]
    AV[Malware scanner]
  end

  M & PW & IP & BD & AD --> CF --> LB
  LB --> API & WS
  API & WS --> SVC
  SVC --> PG & RD & S3P & S3D
  SVC -- enqueue --> RD --> CW
  CB --> RD
  CW --> SMS & EM & FCM & AV & IDV & PG
  PAY -- signed webhook --> API
  SVC --> PAY
```

## 2. Technology stack

| Layer | Choice | Notes |
|---|---|---|
| Mobile | Flutter 3.50 (Dart 3.14), Material via the `material_ui` package, layered architecture (UI / data / domain), Riverpod 3 (view models), go_router, dio, flutter_localizations + ARB files (EN/ML), flutter_secure_storage, shared_preferences, url_launcher; firebase_messaging planned | Shared codebase for Android/iOS (§14.2); Flutter agent skills in `.agents/skills/` guide conventions |
| Web | Next.js 15 (App Router), React 19, TypeScript 5.9, Tailwind CSS 3.4, small in-house i18n module (EN/ML JSON dictionaries), Vitest | 4 apps + `web/shared` package via npm workspaces; server-side BFF auth (§14.1) |
| Backend | Python 3.12+, Django 5.2 LTS, Django REST Framework, drf-spectacular (OpenAPI 3), SimpleJWT, Django Channels | |
| Realtime | Django Channels + Redis channel layer, served by Daphne/Uvicorn (ASGI) | |
| Database | PostgreSQL 16 | UUID PKs, constraints, partial indexes, `pg_trgm` for name/search |
| Cache / queue | Redis 7 + Celery 5 | OTP throttles, rate limits, cache, jobs, scheduled tasks |
| Files | AWS S3 via django-storages; two private buckets | Short-lived pre-signed URLs only |
| Notifications | FCM (push), email provider, SMS provider | Provider interfaces, swappable |
| Payments | Provider-agnostic adapter + webhook processor | Provider not yet selected (D-6) |
| Infra | Docker, Docker Compose (local), AWS (ECS Fargate or equivalent, RDS, ElastiCache, S3, CloudFront, WAF, Secrets Manager, KMS), Terraform | Recommended region `ap-south-1` Mumbai for the India launch; final D-8 |
| CI/CD | GitHub Actions | Phase 1: lint, tests, builds and dependency audits on every push/PR (`.github/workflows/ci.yml`). Phase 7: build images → deploy staging → manual approval → production |

## 3. Repository structure

Requested structure; the additions marked ★ were approved as A-1. Folders for later phases exist as empty Django apps or are created when their phase starts.

```
thudakkam/
├── mobile_app/                      Flutter application
│   ├── lib/
│   │   ├── app/                     config, providers (DI), router, theme
│   │   │                            (brand_tokens.g.dart generated from web/shared/brand)
│   │   ├── data/services/           ApiClient (dio), TokenStore, LanguageStore
│   │   ├── data/repositories/       AuthRepository (later: profiles, matches, chat…)
│   │   ├── domain/                  models, phone helpers
│   │   ├── l10n/                    app_en.arb, app_ml.arb
│   │   └── ui/                      core/ (shared widgets) and features/ (onboarding, auth,
│   │                                account; later profile, discover, interests, messages…)
│   └── test/                        unit/, widget/, support/fake_backend.dart
│
├── web/
│   ├── package.json                 npm workspaces root
│   ├── shared/ ★                    design system components, Tailwind preset, i18n,
│   │   │                            API client, BFF server code (server/), tests
│   │   └── brand/                   tokens.json + logo assets — single brand source (D-14)
│   ├── public_website/              marketing site, pricing, help, legal pages (CMS)
│   ├── individual_portal/           candidate + guardian workspaces
│   ├── broker_dashboard/            broker + staff workspace
│   └── admin_dashboard/             admin portal (desktop-first)
│
├── backend/
│   ├── manage.py
│   ├── requirements/                base.txt, dev.txt, prod.txt
│   ├── config/                      settings/{base,dev,test,staging,prod}.py, urls, asgi, wsgi, celery
│   ├── core/ ★                      base models, envelope, errors, permissions base,
│   │                                audit log, consent ledger, reference data, CMS,
│   │                                translations, platform settings
│   ├── authentication/              users, roles, passwords + OTP sign-in, recovery, JWT, MFA, devices
│   ├── candidates/                  profile + sections, photos, privacy, completeness
│   ├── guardians/                   invitations, guardian links, permission scopes
│   ├── brokers/                     brokers, staff, clients, client permissions,
│   │                                invitations, suggestions, follow-ups, appointments,
│   │                                notes, activity logs, reports
│   ├── matchmaking/                 search, recommendations, scores, shortlists, views,
│   │                                interests, match connections, blocks, feedback
│   ├── messaging/                   conversations, messages (Phase 7; contact sharing and WS consumers not built)
│   ├── verification/                verification records + documents, provider adapter
│   ├── subscriptions/               plans, features, subscriptions, entitlements, usage
│   ├── payments/                    transactions, invoices, refunds, webhooks, providers
│   ├── notifications/               notifications, preferences, templates, channels
│   └── moderation/                  reports, cases, decisions, admin queues, analytics
│
├── infrastructure/
│   ├── docker/                      backend.Dockerfile, web.Dockerfile, nginx/
│   ├── aws/                         Terraform modules + environment stacks
│   └── deployment/                  deploy scripts, runbooks, backup/restore docs
│
├── documentation/                   this documentation set
├── tests/                           cross-app integration, API, permission, security tests
│   ├── backend/                     pytest (unit tests also live beside each app)
│   └── e2e/                         Playwright smoke test for the web apps
├── scripts/                         check_i18n.py, generate_brand_tokens.py
├── .github/ ★                       workflows/ci.yml, dependabot.yml
├── docker-compose.yml
├── README.md
└── .env.example
```

### Backend app internal layout (every domain app)

```
<app>/
├── models.py          data + DB constraints only
├── services.py        business rules & state transitions (the ONLY place that mutates state)
├── selectors.py       read queries with visibility/permission filtering
├── permissions.py     DRF permission classes (role + object + field level)
├── serializers.py     input validation / output shaping (no sensitive fields by default)
├── views.py           thin HTTP layer → services/selectors
├── urls.py
├── tasks.py           Celery tasks
├── admin.py           Django admin (internal break-glass only; staff use admin_dashboard)
└── migrations/
```

**Rule:** views never change state directly. Every state change goes through a service function that (1) validates the transition, (2) checks permissions/consent, (3) writes inside a DB transaction, (4) writes an audit/consent event, (5) enqueues notifications after commit.

## 4. Domain boundaries and dependencies

```mermaid
flowchart TD
  core --> authentication
  authentication --> candidates
  core --> candidates
  candidates --> verification
  candidates --> guardians
  candidates --> brokers
  subscriptions --> brokers
  candidates --> matchmaking
  guardians --> matchmaking
  brokers --> matchmaking
  matchmaking --> messaging
  subscriptions --> payments
  notifications
  moderation
```

Arrows mean "is depended on by". `notifications` and `moderation` are consumed by most apps via service calls. Cross-app calls go through the other app's `services.py`/`selectors.py`, never its models directly from views.

## 5. Key workflows (server-side)

### 5.1 Interest → mutual acceptance → chat
```mermaid
sequenceDiagram
  participant A as Candidate A
  participant API
  participant DB
  participant B as Candidate B
  A->>API: POST /interests {to_profile}
  API->>DB: check A approved+active, B visible, not blocked, entitlement/rate limit, no open duplicate
  API->>DB: insert interest_requests(status=sent)
  API-->>B: notification (after commit)
  B->>API: POST /interests/{id}/respond {action: accept}
  API->>DB: BEGIN, lock interest row, re-check both active, no block either way, still pending
  API->>DB: interest.status=accepted, create match_connections(active), create conversation + 2 participants
  API->>DB: COMMIT
  API-->>A: notification "mutual match"
  Note over API,DB: Messaging endpoints and WS connect re-check connection.status=active and no block on EVERY call
```

### 5.2 Delegated access (guardian / broker)
Every guardian/broker request passes: authenticated → has role → **active relationship** with candidate → relationship not revoked/expired → **scope** permits action → **field-level** filter on read and write. Revocation flips relationship status and appends a consent event; the next request fails immediately (no cached grants beyond a 60s maximum, invalidated on revocation).

### 5.3 Payment activation
Checkout creates a `pending` subscription and transaction → user pays at provider → provider sends **signed webhook** → signature verified → `webhook_events` insert with unique `(provider, event_id)` (duplicate = no-op) → transaction marked succeeded → subscription `active`, entitlements granted → invoice generated. Client-side redirects only display status; they never activate anything. A nightly reconciliation job compares provider records with local state.

## 6. Localisation (English / Malayalam)

| Layer | Approach |
|---|---|
| Backend | Django i18n (`gettext`) for API messages and validation errors, selected via `Accept-Language` or user `preferred_language`. Reference data (incl. nakshatras, rashis, sub-communities) has `name_en` / `name_ml`. Admin-editable strings in `translation_strings` (CMS, notification templates, SMS templates — DLT-registered text for India). Locales `en-IN`, `ml-IN`; display time zone `Asia/Kolkata`; storage UTC. |
| Web | `en.json` / `ml.json` dictionaries with a typed lookup in `web/shared/i18n` (no third-party i18n library needed yet); locale-prefixed routes (`/en/…`, `/ml/…`); Malayalam-capable font stack (Noto Sans Malayalam) |
| Mobile | `flutter_localizations` + ARB files; language picker on first launch and in settings |
| Notifications | Templates per locale, rendered in the recipient's preferred language |
| QA | `scripts/check_i18n.py` (in CI) fails if a key or placeholder exists in one language but not the other — backend `.po`, web JSON and mobile ARB. Malayalam texts are drafts until a native speaker reviews them |

## 7. Design system (logo palette, D-14 revised 2026-12-04)

All values below live in **one file**, `web/shared/brand/tokens.json`, together with logo assets in `web/shared/brand/`. A generator script writes them to CSS variables (consumed by the shared Tailwind preset in all four web apps) and to `mobile_app/lib/app/theme/brand_tokens.g.dart`. No component hard-codes a colour, font or logo path, so the final brand identity can replace the provisional one globally by editing tokens/assets and rebuilding. Runtime brand data used in emails and notifications (logo URL, support contacts) is in `platform_settings.brand`.

| Token | Value |
|---|---|
| Primary | Navy `#072A63` (text, headers), brand blue `#124E8B` (buttons, links), light blue `#3876A9` — from the logo |
| Accent | Gold `#EED790 → #BD862A` gradient; `#BD862A` for large text/icons only |
| Surface | Ivory `#FBF8F3`, white |
| Text | `#1F1A24` primary, `#5B5563` secondary |
| States | Success `#2E7D5B`, warning `#B7791F`, danger `#B42318`, info `#2F6FB0` |
| Type | Noto Sans / Noto Sans Malayalam (body), Noto Serif / Noto Serif Malayalam (display); min body 16px (older users) |
| Radius / spacing | 6 / 10 / 16 px radius and pill; 4-px spacing scale |
| Accessibility | WCAG 2.1 AA contrast, 44 px touch targets, visible focus, screen-reader labels, dark mode supported |

Components: Button (primary/secondary/ghost/danger, loading), Input/Select/OTP input/Date, Form field with error text, Card (profile card, stat card), Modal/Sheet, Toast, Tabs, Badge (status/verification), Avatar with photo-privacy blur, Skeleton loaders, Empty state, Error state, Pagination, Data table (admin/broker).

## 8. Environments

| Env | Data | Integrations | Notes |
|---|---|---|---|
| Local / development | Synthetic seed data only | Console SMS/email, sandbox payment, local file storage | `docker compose up` |
| Staging | Synthetic | Provider sandboxes, test FCM project | Production-like config; deployed on merge to `main` |
| Production | Real | Live providers | Restricted secrets (Secrets Manager), private subnets, encryption, Cloudflare edge (proposed, SD-1), backups, monitoring; deploy by manual approval |

Proposed (2026-12-04): staging and production in **separate AWS accounts** with separate Cloudflare configurations, KMS keys, buckets and secrets. Staging sits behind Cloudflare Access and uses synthetic data only (CLOUD_INFRASTRUCTURE §2, §7).

Configuration is 12-factor via environment variables; `.env.example` documents every variable with safe placeholders.

## 9. Non-functional targets (proposed — PDF does not specify)

| Area | Target |
|---|---|
| Launch scale | 100k registered users, 10k DAU, 500 concurrent WebSocket connections; design to scale ×10 horizontally |
| API latency | p95 < 300 ms for reads, < 500 ms for search |
| Availability | 99.5% at launch, 99.9% target post-launch |
| Chat delivery | < 1 s p95 in-region |
| Backups | RDS automated daily + PITR (7–35 days); S3 versioning; RPO ≤ 15 min, RTO ≤ 4 h; quarterly restore drill |
| Search | PostgreSQL indexed filters + `pg_trgm` at launch; move to OpenSearch if p95 target is missed |

## 10. Observability

Structured JSON logs (request ID, user ID hash, no PII/message bodies), error tracking (Sentry or equivalent), metrics (request rate/latency/errors, queue depth, webhook failures, OTP send failures), health endpoints (`/healthz`, `/readyz`), alerting on SLO breaches.

Proposed security monitoring: a redaction filter on all logs (SEC-04.04), the security alert catalogue (SECURITY_ARCHITECTURE §7.2), CloudTrail, GuardDuty and Security Hub, Cloudflare security events, and the incident response plan (INCIDENT_RESPONSE_PLAN).

## 11. Market, currency and regional configuration (D-1)

India is the launch market; expansion to UAE/GCC and other markets must not need major schema changes. Everything market-specific is data or configuration:

| Concern | Mechanism | India (launch) | Later markets |
|---|---|---|---|
| Phone numbers | E.164 storage; `phonenumbers` validation against `platform_settings.auth.allowed_phone_regions` | `["IN"]` (+91) | add `AE`, `SA`, … |
| SMS provider | Provider interface chosen per destination country (`notifications.providers.sms_router`) | Indian DLT-registered provider | GCC/global provider |
| Currency & prices | `subscription_plans.market` + `currency`; money always amount+currency | INR plans | AED plans (already seeded inactive) |
| Tax | Generic invoice tax fields (`tax_type`, `tax_breakdown`) | GST (CGST/SGST/IGST) | VAT |
| Payments | Provider adapter per market | Indian provider (D-6) | regional provider |
| Locations | `countries` → `locations` hierarchy | Indian states/districts, Kerala first | add per country |
| Formatting | Locale-aware number/currency/date formatting in web and mobile | `en-IN`, `ml-IN`, ₹ | per locale |
| Legal | Market-specific terms/privacy CMS pages (`cms_pages.slug + locale`) and consent `policy_version` | DPDP-aligned notices | per jurisdiction |

## 12. Authentication model (D-15, D-16 — final 2026-12-04)

Every account has a **password** and a verified **mobile number**. Every sign-in needs **both**: the password, then a code sent to the registered mobile. Administrators add an authenticator-app code.

```mermaid
sequenceDiagram
  participant U as User
  participant API
  Note over U,API: Registration
  U->>API: POST /auth/send-otp {phone +91…, purpose: register}
  API-->>U: OTP via SMS (5 min, rate-limited)
  U->>API: POST /auth/verify-otp → verification_token
  U->>API: POST /auth/register {verification_token, name, email, password, account_type, language, 18+, terms}
  API-->>U: account active (phone verified), tokens issued
  Note over U,API: Every sign-in
  U->>API: POST /auth/login {identifier: mobile or email, password}
  API->>API: password checked first (generic error if wrong, no SMS)
  API-->>U: OTP via SMS to the registered mobile + signed challenge
  U->>API: POST /auth/login/verify {challenge, code}
  API-->>U: access + refresh (privileged roles: mfa challenge → TOTP → tokens)
```

- **Password first, then OTP.** The SMS is sent only after a correct password, so nobody can make the platform text a number by knowing it. The challenge is signed (`django.core.signing`, salt `thudakkam.auth.login`), lasts 10 minutes (`auth.login_challenge_ttl_seconds`) and includes a fingerprint of the current password hash, so it stops working if the password changes.
- **No single-factor route.** `send-otp` refuses `purpose: login`; `/auth/login/verify/` needs a valid challenge, which only a correct password produces. Session records store `amr = ["otp", "pwd"]` (plus `"totp"` for admins).
- **Generic errors.** Unknown identifier, wrong password and an account without a password return the same `credentials_invalid`. Wrong passwords and wrong codes both count towards a temporary lockout (`auth.lockout_minutes`).
- **Passwords.** Argon2id (`PASSWORD_HASHERS[0]`), Django validators: minimum length 10 (exposed as `password_min_length` in `/auth/config/`), user-attribute similarity, common passwords, all-numeric. Changing a password needs the current password and a step-up OTP and signs out other devices.
- **Account recovery.** `/auth/password/reset/request/` sends one code by SMS **and** one by email (`otp_verifications.channel = email`); `/auth/password/reset/` needs both codes and a new password, then signs out every device. The request response is identical whether or not an account exists.
- **Clients.** Web apps run the flow through their BFF, keeping the sign-in challenge in an HttpOnly cookie (§14.1). The Flutter app keeps it in memory only (§14.2). Admin accounts cannot sign in to the mobile app (no TOTP there).
- **Email OTP** for email verification can be switched on later with `auth.require_email_verification` (D-15); the email channel is already in use for recovery.

## 13. Matching model (D-3, D-10)

1. **Eligibility (hard, two-way):** candidate B is eligible for viewer A only if B meets all of A's hard preferences and A meets all of B's. `seeking_genders`, age range, marital status and location are hard when set; any other preference is hard only if the user marks it must-have. No gender pairing is hard-coded.
2. **Visibility & safety filter:** approved, not paused/hidden, not blocked either way, not already connected or declined recently.
3. **Ranking (soft):** configurable weights (`ranking_weights`) over preference matches, profile completeness, verification, recent activity and user feedback. Optional fields (religion, community, sub-community, nakshatra, rashi) contribute only if the viewer set a preference for them; a blank field on a candidate is neutral, never a penalty.
4. **Explanation:** each recommendation returns `reasons[]` (e.g. "Matches your age and location preferences", "Both speak Malayalam") — never a claim of compatibility or marriage success.
5. **Admin limits:** admins tune weights, daily recommendation counts and freshness; they cannot change who is eligible for a given user.

## 14. Client architecture (as built in Phase 1)

### 14.1 Web apps and the BFF

```mermaid
flowchart LR
  B[Browser] -- "same-origin fetch\nHttpOnly cookies + CSRF header" --> N[Next.js app server\nBFF routes /api/auth, /api/backend]
  N -- "Bearer access token\nUser-Agent, Accept-Language,\nX-Forwarded-For, X-Request-ID" --> D[Django /api/v1]
```

- Pages are React server and client components. Client components call only their own app's `/api/…` routes through `web/shared/lib/api.ts`, which adds the CSRF header and unwraps the response envelope.
- The BFF (`web/shared/server/`) holds tokens in HttpOnly cookies, refreshes the access token shortly before expiry or once on a `401`, forwards only allow-listed backend paths, and enforces the app's workspaces. Middleware redirects signed-out users away from protected pages. Details: API_SPECIFICATION §1.1 and SECURITY §6.2.
- Each app is configured in one place (`BffConfig`: workspaces, account types it may register, MFA support, proxy allow-list, protected pages).
- Sign-in (§12) runs through BFF actions `login` → `login-verify` (with `login-resend`); the backend's sign-in challenge is stored in a 10-minute HttpOnly cookie (`…-login`) and cleared on success or expiry. `send-otp` through the BFF is registration-only. All three signed-in apps have a `/forgot-password` page (`password-reset-request`, `password-reset`).
- Shared UI primitives (buttons, fields, OTP input, banners, layout shells) live in `web/shared/components` and read only brand tokens.

### 14.2 Mobile app

- **Layers.** UI (screens + Riverpod `Notifier` view models) → data (repositories → services) → domain models. Screens never call dio directly.
- **Session.** `SessionController` restores the session at launch (`GET /auth/me/`). A network failure keeps the stored tokens and shows a retry instead of signing the user out. `ApiClient` refreshes the access token once on a `401` behind a single-flight lock; if refresh fails, tokens are cleared and the app returns to the welcome screen with an explanation.
- **Navigation.** go_router with redirects computed by a pure function of session state and language choice (`redirectFor`), unit-tested.
- **Sign-in and recovery.** Login screen: mobile number or email + password → code step (the server's challenge is held in the view model's memory only, never persisted) → account. Registration asks for a password and confirmation. A forgot-password screen asks for the SMS code, the email code and a new password. Changing the password or email is done on the web portal.
- **Workspaces.** The app serves candidates and guardians. Broker and admin accounts are refused after sign-in (their new session is revoked) and directed to the right website.
- **Configuration.** Build-time `--dart-define` values (API, public site, portal and broker URLs). Release builds refuse a non-https API URL.
- **Not yet included.** Push notifications (FCM needs a Firebase project — an external integration requiring approval), store signing and final bundle IDs.

### 14.3 Phase 4 additions (as built, 2026-12-05)

- **Backend apps.** `brokers` (profiles, application status, invitations, client links, permissions, suggestions, profile-view log, activity, reports; `access.authorize` re-reads the link, the grant and the broker's approved status from the database on every request), `subscriptions` (plans, prices, subscriptions, usage limits; Free is the fallback plan) and `payments` (orders, provider events). Broker staff, follow-ups, appointments and notes listed in §3 are **not built** (PROJECT_PLAN B-07, B-08).
- **Payment boundary.** `payments.providers.PaymentProvider` has two methods: `create_checkout(order)` and `parse_webhook(body, headers)`. `PAYMENT_PROVIDER=""` gives `NotConfiguredProvider`, so checkout returns 503 `payment_provider_not_configured`. `sandbox` is an HMAC-signed simulator for development and tests only; production settings refuse it. A subscription becomes active only in `payments.services` after a verified event whose amount and currency match the server-side order. `payment_events` is unique on `(provider, event_id)`. The real provider is D-6.
- **Shared web profile module.** `@thudakkam/shared/profile` (`web/shared/components/profile/`) moved out of the portal so the broker dashboard can reuse it: member cards, profile sections, section forms, search filters, status badges, notifications list, paging hooks.
- **BFF allow-lists.** Broker dashboard: `brokers/`, `reference/`, `notifications/` and the auth routes only. Portal: no `brokers/` routes; candidate broker routes are under `candidate/brokers/`. Admin: broker and plan tools only through `admin/` (MFA required). `web/shared/test/app-configs.test.ts` enforces this.
- **Admin access areas.** `brokers` (verification officer, support admin, finance admin read), broker decisions (verification officer, support admin), broker reports (support admin), plans (finance admin).

### 14.4 Phase 5 additions (as built, 2026-12-05)

- **Admin permissions.** `authentication/admin_permissions.py` holds the permission catalogue (27 codes). `role_permissions` maps admin roles to codes and is edited by super admins. `HasAdminPermission(*codes)` (DRF permission class) checks the privileged role, the MFA claim and the permission on every request, with no cache across requests. `roles.manage` and `permissions.manage` are locked to `super_admin`. `/auth/me` returns `admin_permissions` so the admin app can hide what the admin cannot use; the server is still the only enforcement point.
- **New backend apps.**
  - `verification`: cases, documents, private storage, Fernet encryption, assignment-gated streaming.
  - `moderation`: reports, moderation actions; restrictions are enforced in the interest and search services.
  - `support`: cases and immutable messages with internal notes.
- **Platform switches.**
  - `core.middleware.MaintenanceModeMiddleware` answers member API calls with 503 while `platform.maintenance_mode` is on. Sign-in, admin, reference data, CMS, i18n and payment webhooks are exempt.
  - `core/features.py` turns registration, discovery, interests and invitations off with `503 feature_disabled`.
  - Every settings write records a `platform_setting_changes` row (immutable), and undo writes a new change that points to the one it reversed.
- **Notifications.** Admin template overrides are stored as platform translations and checked for matching placeholders. Delivery failures are stored on the notification and never counted as sent. Announcements create in-app notifications in bulk.
- **Identity document storage.** The `identity_documents` storage alias is:
  - development: a folder outside `MEDIA_ROOT`;
  - tests: a temporary folder;
  - production: S3 bucket `AWS_IDENTITY_DOCS_BUCKET`.

  Files are encrypted by the application before storage, so the storage holds ciphertext only.
- **Scheduled work.** Celery beat is not configured yet. These two management commands must be scheduled when it is:
  - `lift_expired_moderation_actions` (temporary suspensions also end at the member's next sign-in);
  - `purge_verification_documents` (a no-op while the retention setting is 0, D-12).
- **Web.**
  - The admin app gained the operations pages listed in PHASE_5_REPORT §3; access to each is decided by `components/access.ts` from `admin_permissions`.
  - The shared `safety` module (`web/shared/components/profile/safety.tsx`) gives the portal and the broker dashboard reports, support, deletion requests and the maintenance banner.
  - BFF changes:
    - uploads are allowed only on `candidate/verification/` (limit 20 MB for two images);
    - admin binary streams are allowed only for photo files and verification documents;
    - the portal and broker dashboard proxy `reports/`, `support/` and `account/`.
- **Phase order.** Admin and platform management was built as Phase 5 at the product owner's request. Matching and communication is Phase 5B (PROJECT_PLAN §9).

### 14.5 Phase 6 additions (as built, 2026-12-05)

- **One billing system for both audiences.** The Phase 4 `subscriptions` and `payments` apps were extended rather than duplicated. Members (`candidate` → individual plans) and brokers (`broker_owner` → broker plans) use the same API (`/api/v1/billing/`, `subscriptions/billing_api.py`); the old `brokers/subscription/…` routes are thin wrappers around it. Plan admin moved from `brokers/admin_api.py` to `subscriptions/admin_api.py` and covers both audiences.
- **Entitlement service.** `subscriptions/entitlements.py` is the single registry of plan features (limits with a window — day, month, total — and on/off flags) and the only place features are checked: `check_limit`, `require_feature`, `daily_interest_limit`, `check_shortlist_capacity`, `check_search_filters`. Matchmaking, guardian search and broker tools call it on the server; the UI only displays the `entitlements` list it returns.
- **Lifecycle.** `subscriptions/services.sync()` applies due transitions (period end → cancelled, past_due during a grace period, or expired; scheduled plan → active). It runs when billing data is read and every 15 minutes from Celery beat (`subscriptions.tasks.billing_jobs`, also `manage.py run_billing_jobs`), which also expires unpaid orders and sends renewal reminders. No auto-renew: renewals are new member-initiated payments that extend from the current period end.
- **Payment provider interface.** `PaymentProvider`: `create_checkout`, `describe_checkout`, `parse_webhook`, `confirm_payment`, `refund`. `NotConfiguredProvider` refuses all of them; `SandboxProvider` (dev/test only) signs `"{ts}." + body` with HMAC-SHA256 and a 300 s tolerance. A live adapter (D-6) plugs in here and must query the provider in `confirm_payment`.
- **Money paths.** `payments/services.py`: `start_checkout` (server price, tax from settings, Idempotency-Key, one open order, rate limit), `process_webhook` → order `paid` → `activate_paid` + `invoices.issue` in one transaction, or `review` on any mismatch; `request_refund` (provider call, refund completes only from the refund webhook). `payments/invoices.py` numbers invoices from a row-locked counter per series and financial year; `Invoice` is immutable.
- **Settings.** `billing.*` platform settings (currencies, market, order expiry, checkout rate, grace days, change timing, reminder days, refund revokes access, tax mode/label/rate, invoice prefix, financial-year start, seller details) are super-admin-only and validated.
- **Admin.** Permissions `subscriptions.view`, `subscriptions.adjust`, `payments.refund` join `plans.manage` and `payments.view`. Refunds need a fresh authenticator code each time; adjustments need a reason and are audited.
- **Web.** `@thudakkam/shared/billing` (`web/shared/components/billing/`) is the one member billing UI, mounted at `/candidate/subscription` (portal) and `/dashboard/plan` (broker). The BFF forwards an `Idempotency-Key` header and streams receipt downloads (`binaryPaths`). Admin pages: Plans, Subscriptions (+ member billing), Payments (+ detail and refund).

### 14.6 Phase 7 additions (as built, 2026-12-05)

- **Notification pipeline.** Every event calls `notifications.services.notify(user, type, …, dedupe_key=)`. It stores one `Notification` (unique per user and dedupe key, so retries and repeated events create nothing new), works out its **category** (`notifications/categories.py`) and whether it shows in-app, and enqueues `deliver_notification` after the transaction commits. The task claims each channel by inserting a `DeliveryAttempt` in `sending`; a partial unique constraint (`one_send_per_channel`) makes a second claim fail, so a retried task never sends twice. The outcome is `sent` (accepted by the provider), `simulated` (development adapter), `skipped` (preference off, no device, no address) or `failed` (exception class only). `delivered` is reserved for provider confirmations, which need a live provider. Provider errors retry up to 5 times with backoff.
- **Preferences.** Per member, per category, per channel, read and enforced on the server only. Essential categories (security, account, moderation, billing, support) lock in-app and email on. A channel is offered only if its platform switch is on and a provider is configured (`notifications.email_enabled`, `sms_enabled`, `push_enabled`; `EMAIL_BACKEND`, `SMS_PROVIDER`, `PUSH_PROVIDER`). OTP delivery stays separate from this pipeline.
- **Announcements.** `notifications/announcements.py` resolves the audience from active roles, excludes members who switched announcements off in-app, and bulk-creates notifications with `dedupe_key = "announcement:<id>"`. Scheduled announcements are published by Celery beat every 60 s (`publish_due_announcements`).
- **Messaging.** `messaging/services.py` owns the rule "private communication only after mutual interest acceptance":
  - accepting an interest opens the conversation in the same transaction;
  - `eligible()` re-checks the connection, both accounts and blocks on every request;
  - blocking locks the conversation.
  Message text is encrypted with the shared Fernet helper (`core/crypto.py`). Reports go through `moderation.create_report` with a `conversation:<id>` reference only. The mutual-acceptance chain is `matchmaking → messaging`; `messaging` does not import billing, so no plan can open a conversation.
- **Realtime.** Not built. The portal polls the open conversation every 15 s while the tab is visible. The Channels/WebSocket design in §2 stays the target; routing WebSockets through the web apps' server layer is a deployment decision (PHASE_7_REPORT P7D-4).
- **Web.** `Notifications` and `NotificationSettings` in `@thudakkam/shared/profile` serve candidates, guardians and brokers with role-specific category lists. Messaging pages are in `web/individual_portal/components/candidate/messages.tsx`. Admin: announcement scheduling with mandatory preview, and a Delivery section.

### 14.7 Phase 8 changes (as built, 2026-12-05)

Recorded under rule 13. Details and evidence: [PHASE_8_REPORT](PHASE_8_REPORT.md).

- **Database connections.** Persistent connections (`CONN_MAX_AGE`) are off by default. Under Daphne/ASGI each synchronous view runs on a worker thread that kept its own connection, which exhausted PostgreSQL in the local load test (P8-D4). Production uses a psycopg connection pool per process (`DB_POOL_MAX_SIZE`, default 20; `DB_POOL_MIN_SIZE`, `DB_POOL_TIMEOUT`), which needs `psycopg[pool]`. Size the pool so that *processes × max size* stays below the database's connection limit.
- **List rendering.** `core.pagination.paginate(..., render_page=)` lets a list view load the related data for one page at once. Member cards (`candidates.serializers.preload_member_cards`), relationship flags (`matchmaking.services.Relations`), conversation summaries (`messaging.services.list_summaries`) and notification template overrides are loaded per page, so every member list runs a fixed number of queries whatever the page size (`test_phase8_performance.py`).
- **Discovery.** `matchmaking.eligibility` applies every hard filter that can be written in SQL, in both directions, before the exact Python check `satisfies()`, which still decides. A search no longer loads every approved profile.
- **Production start-up guards.** `config/settings/prod.py` also refuses local email backends, weak OTP or encryption keys, an empty `REDIS_URL`, a pool size below 1 and any SMS provider without a real adapter (none exists yet, so production cannot start until OD-1 is decided and built).
- **Failure behaviour.** An OTP provider failure answers 503 `otp_delivery_failed` and withdraws the unsent code. Password-reset requests answer the same way for every account state. Health endpoints accept GET and HEAD only.
- **Data export.** `authentication/data_export.py` builds one JSON document of the signed-in user's own data after a step-up OTP (`POST /api/v1/auth/account/export/`, 3 per day). The design for large exports (encrypted archive, 24-hour link) is unchanged and not built.
- **Scheduled jobs.** Celery beat also runs `moderation.tasks.lift_expired_actions` every 15 minutes, so temporary suspensions end on time for members who do not sign in.
- **Web image.** The web Docker image prunes development dependencies and the Next.js build cache after building.

### 14.8 Backend audit changes (as built, 2026-12-05)

Recorded under rule 13. Details, evidence and provisional choices: [BACKEND_AUDIT](BACKEND_AUDIT.md).

- **Recommendations** (`matchmaking/recommendations.py`). Ranking sits strictly after `eligible_profiles_for`, so it can only reorder profiles that mutual eligibility, privacy, blocks and moderation already allow. Admin settings (`recommendations.*`) change weights, minimum completeness, freshness and daily count only (D-10). Responses carry reason codes, not scores.
- **Compatibility explanation** (`matchmaking/compatibility.py`) works on the viewer's preferences and the privacy-filtered card, so it cannot reveal a hidden field or the other member's preferences.
- **Profile pause** adds the paused state to discovery gating (`ensure_can_discover` → `profile_paused`).
- **Recently viewed** adds table `recently_viewed_profiles`; reads are re-filtered through eligibility.
- **Appeals** (`moderation/appeals.py`, table `moderation_appeals`) enforce independent review in the service layer; permissions follow the appeal kind (`moderation.act` or `profiles.review`).
- **Access review** (`authentication/access_review.py`) is read-only over roles, MFA and sessions; recording a review only writes an audit entry.
- **Duplicate hints** (`candidates/duplicates.py`) are computed on read for reviewers; nothing is stored or merged.

## 15. Security architecture changes (proposed 2026-12-04, pending approval)

Recorded under rule 13. Full design: [SECURITY_ARCHITECTURE](SECURITY_ARCHITECTURE.md), [CLOUD_INFRASTRUCTURE](CLOUD_INFRASTRUCTURE.md), [DATABASE_SECURITY](DATABASE_SECURITY.md), [PAYMENT_SECURITY](PAYMENT_SECURITY.md), [PRIVACY_AND_DATA_PROTECTION](PRIVACY_AND_DATA_PROTECTION.md). Backlog: [SECURITY_BACKLOG](SECURITY_BACKLOG.md).

| # | Change | Replaces / extends | Decision |
|---|---|---|---|
| AC-1 | **Cloudflare** becomes the public edge: DNS, TLS, WAF (managed + OWASP), DDoS, per-group rate limits, bot signals, Turnstile on web auth forms, Access for the admin hostname | Replaces "CDN + WAF" (CloudFront + AWS WAF in R-03) | SD-1 |
| AC-2 | The origin accepts Cloudflare only: ALB security group with a Cloudflare prefix list + Authenticated Origin Pulls (mTLS), or Cloudflare Tunnel | New | SD-2 |
| AC-3 | Client IP from `CF-Connecting-IP`, trusted only behind the locked origin (`CLIENT_IP_SOURCE` setting) | Extends `NUM_PROXIES` logic (SECURITY §6.5.1) | — |
| AC-4 | AWS Organizations: separate management, security/log-archive, staging and production accounts; SCP guardrails; Identity Center; GitHub OIDC deploys | New | SD-4 |
| AC-5 | Three-tier VPC: public (ALB, NAT), private app (ECS), isolated data (RDS, Redis); least-privilege security groups; no SSH; VPC endpoints; egress via NAT only | Details the existing "private subnets" statement | SD-15 for egress depth |
| AC-6 | Separate database roles (owner for migrations, app, purge, readonly, break-glass); DB-level append-only audit and consent tables; TLS `verify-full`; pgaudit | One `DATABASE_URL` today | — |
| AC-7 | Application-level encryption key ring (`MultiFernet`) with rotation for TOTP secrets, document numbers and provider payloads | Single Fernet key today | — |
| AC-8 | Separate private buckets with separate KMS keys for media, quarantine, identity documents and exports | Two buckets in §1 | SD-9 (malware scanning) |
| AC-9 | One delegation authorisation service (`core.delegation.authorize_delegate`) with the five-condition check, used by all guardian and broker endpoints | Principle in SECURITY §2; now a single mandatory component | — |
| AC-10 | Payments: server-created `checkout_orders`, verified webhooks **plus** an authoritative provider status check before entitlement; daily reconciliation | Extends §5.3 | SD-8 / D-6 |
| AC-11 | Terraform/OpenTofu IaC for AWS and Cloudflare under `infrastructure/terraform/`, with plan-in-PR and approval-gated apply | Empty `infrastructure/aws`, `infrastructure/deployment` | SD-3 |
| AC-12 | Security monitoring: alert catalogue, central redacted logs, CloudTrail Object-Lock archive, GuardDuty and Security Hub, on-call, incident playbooks | Extends §10 | SD-6, SD-7 |

Until these are approved and implemented, the system runs as described in §1–§14, with the controls listed in SECURITY §6.

