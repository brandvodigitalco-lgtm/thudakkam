# THUDAKKAM — System Architecture

> Status: **Updated for approved decisions D-1, D-3, D-10, D-14, D-15, D-16 (2026-12-01)** · Source: PDF §9 + Master Prompt + [PRODUCT_DECISIONS.md](PRODUCT_DECISIONS.md).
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
    CF[CDN + WAF]
    LB[Load balancer / HTTPS]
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
| Mobile | Flutter 3.x, Dart, layered architecture (UI / logic / data), Riverpod (state), go_router, dio, flutter_localizations (ARB files EN/ML), flutter_secure_storage, firebase_messaging | Shared codebase for Android/iOS; Flutter agent skills in `.agents/skills/` guide conventions |
| Web | Next.js (App Router), React, TypeScript, Tailwind CSS, next-intl (EN/ML) | 4 apps + `web/shared` package via npm workspaces |
| Backend | Python 3.12+, Django 5.2 LTS, Django REST Framework, drf-spectacular (OpenAPI 3), SimpleJWT, Django Channels | |
| Realtime | Django Channels + Redis channel layer, served by Daphne/Uvicorn (ASGI) | |
| Database | PostgreSQL 16 | UUID PKs, constraints, partial indexes, `pg_trgm` for name/search |
| Cache / queue | Redis 7 + Celery 5 | OTP throttles, rate limits, cache, jobs, scheduled tasks |
| Files | AWS S3 via django-storages; two private buckets | Short-lived pre-signed URLs only |
| Notifications | FCM (push), email provider, SMS provider | Provider interfaces, swappable |
| Payments | Provider-agnostic adapter + webhook processor | Provider not yet selected (D-6) |
| Infra | Docker, Docker Compose (local), AWS (ECS Fargate or equivalent, RDS, ElastiCache, S3, CloudFront, WAF, Secrets Manager, KMS), Terraform | Recommended region `ap-south-1` Mumbai for the India launch; final D-8 |
| CI/CD | GitHub Actions | Test → build images → deploy staging → manual approval → production |

## 3. Repository structure

Requested structure, with the **proposed additions marked ★** (see PROJECT_PLAN §6 — need approval).

```
thudakkam/
├── mobile_app/                      Flutter application
│   ├── lib/
│   │   ├── app/                     router, theme (brand_tokens.g.dart generated from web/shared/brand), DI
│   │   ├── core/                    api client, auth/token storage, errors
│   │   ├── l10n/                    app_en.arb, app_ml.arb
│   │   ├── features/                auth, onboarding, profile, discover,
│   │   │                            interests, messages, guardian, settings
│   │   └── shared/widgets/          design-system widgets
│   └── test/
│
├── web/
│   ├── package.json                 npm workspaces root
│   ├── shared/ ★                    design system, Tailwind preset, i18n, API client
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
│   ├── authentication/              users, roles, OTP, JWT, MFA, devices, optional password factor
│   ├── candidates/                  profile + sections, photos, privacy, completeness
│   ├── guardians/                   invitations, guardian links, permission scopes
│   ├── brokers/                     brokers, staff, clients, client permissions,
│   │                                invitations, suggestions, follow-ups, appointments,
│   │                                notes, activity logs, reports
│   ├── matchmaking/                 search, recommendations, scores, shortlists, views,
│   │                                interests, match connections, blocks, feedback
│   ├── messaging/                   conversations, messages, contact sharing, WS consumers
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
│   └── e2e/                         Playwright tests for web apps
├── .github/workflows/ ★             CI/CD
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
  API->>DB: BEGIN; lock interest row; re-check both active, no block either way, still pending
  API->>DB: interest.status=accepted; create match_connections(active); create conversation + 2 participants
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
| Web | next-intl with `en.json` / `ml.json` in `web/shared/i18n`; locale-prefixed routes (`/en/…`, `/ml/…`); Malayalam-capable font (Noto Sans Malayalam / Manjari) |
| Mobile | `flutter_localizations` + ARB files; language picker on first launch and in settings |
| Notifications | Templates per locale, rendered in the recipient's preferred language |
| QA | CI check fails if a key exists in `en` but not `ml` |

## 7. Design system (logo palette, D-14 revised 2026-12-04)

All values below live in **one file**, `web/shared/brand/tokens.json`, together with logo assets in `web/shared/brand/assets/`. A generator script writes them to CSS variables (consumed by the shared Tailwind preset in all four web apps) and to `mobile_app/lib/app/theme/brand_tokens.g.dart`. No component hard-codes a colour, font or logo path, so the final brand identity can replace the provisional one globally by editing tokens/assets and rebuilding. Runtime brand data used in emails and notifications (logo URL, support contacts) is in `platform_settings.brand`.

| Token | Value |
|---|---|
| Primary | Navy `#072A63` (text, headers), brand blue `#124E8B` (buttons, links), light blue `#3876A9` — from the logo |
| Accent | Gold `#EED790 → #BD862A` gradient; `#BD862A` for large text/icons only |
| Surface | Ivory `#FBF8F3`, white |
| Text | `#1F1A24` primary, `#5B5563` secondary |
| States | Success `#2E7D5B`, warning `#B7791F`, danger `#B42318`, info `#2F6FB0` |
| Type | Latin: Inter / Plus Jakarta Sans; Malayalam: Noto Sans Malayalam; min body 16px (older users) |
| Radius / spacing | 8 / 12 / 16 px radius; 4-px spacing scale |
| Accessibility | WCAG 2.1 AA contrast, 44 px touch targets, visible focus, screen-reader labels, dark mode supported |

Components: Button (primary/secondary/ghost/danger, loading), Input/Select/OTP input/Date, Form field with error text, Card (profile card, stat card), Modal/Sheet, Toast, Tabs, Badge (status/verification), Avatar with photo-privacy blur, Skeleton loaders, Empty state, Error state, Pagination, Data table (admin/broker).

## 8. Environments

| Env | Data | Integrations | Notes |
|---|---|---|---|
| Local / development | Synthetic seed data only | Console SMS/email, sandbox payment, local file storage | `docker compose up` |
| Staging | Synthetic | Provider sandboxes, test FCM project | Production-like config; deployed on merge to `main` |
| Production | Real | Live providers | Restricted secrets (Secrets Manager), private subnets, encryption, WAF, backups, monitoring; deploy by manual approval |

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

## 12. Authentication model (D-15, D-16)

```mermaid
sequenceDiagram
  participant U as User
  participant API
  U->>API: POST /auth/send-otp {phone +91…, purpose: register}
  API-->>U: OTP via SMS (5 min, rate-limited)
  U->>API: POST /auth/verify-otp → verification_token
  U->>API: POST /auth/register {verification_token, name, email (mandatory, unique), account_type, language, 18+, terms}
  API-->>U: account active (phone verified), tokens issued
  Note over U,API: Every later login
  U->>API: POST /auth/send-otp {purpose: login}
  U->>API: POST /auth/login {phone, otp [, password if user/role requires]}
  API-->>U: access + refresh (or mfa_required for privileged roles → TOTP)
```

- OTP is required on **every** login. Password, when `password_mode` enables it, is an additional factor checked after a valid OTP; it never replaces OTP.
- Privileged admin roles add TOTP MFA on top of OTP.
- Email OTP (`channel=email`) is implemented behind a setting so it can be enabled later without migrations.

## 13. Matching model (D-3, D-10)

1. **Eligibility (hard, two-way):** candidate B is eligible for viewer A only if B meets all of A's hard preferences and A meets all of B's. `seeking_genders`, age range, marital status and location are hard when set; any other preference is hard only if the user marks it must-have. No gender pairing is hard-coded.
2. **Visibility & safety filter:** approved, not paused/hidden, not blocked either way, not already connected or declined recently.
3. **Ranking (soft):** configurable weights (`ranking_weights`) over preference matches, profile completeness, verification, recent activity and user feedback. Optional fields (religion, community, sub-community, nakshatra, rashi) contribute only if the viewer set a preference for them; a blank field on a candidate is neutral, never a penalty.
4. **Explanation:** each recommendation returns `reasons[]` (e.g. "Matches your age and location preferences", "Both speak Malayalam") — never a claim of compatibility or marriage success.
5. **Admin limits:** admins tune weights, daily recommendation counts and freshness; they cannot change who is eligible for a given user.
