# THUDAKKAM — Master Project Brief

> **Compiled:** 2026-12-07 · **Owner:** Brandvo Digital Co. · **Repository:** `brandvodigitalco-lgtm/thudakkam` (default branch `claude/gracious-cannon-097swg`; there is no `main`)
> **Purpose:** one place that collects everything established about THUDAKKAM so development can continue without losing context. It summarises and links to the detailed documents in [`documentation/`](documentation/README.md); it does not replace them.

## How to read this brief

### Where this information came from

Everything below was taken from sources that could actually be read on 2026-12-07:

1. The repository at commit `7c7bddc` (code, `README.md`, all 29 files in `documentation/`, brand assets, brand tokens, CI).
2. Open pull request #12 (frontend increment and `documentation/FRONTEND_AUDIT.md`, not yet merged).
3. This Claude project's threads and memory (backend audit follow-ups, weekly health check, frontend kickoff).

**Not available:** the earlier conversation in which much of the research, planning and decision-making happened, and its uploaded files (including the Arike app ZIP files, screenshots and research documents). This project cannot see that conversation. Anything that existed only there is marked **Not Yet Specified** below and listed in §12.3 for re-upload. Nothing in this brief was invented to fill those gaps.

### Status labels

| Label | Meaning |
|---|---|
| ✅ **Confirmed** | A product-owner decision recorded in [PRODUCT_DECISIONS.md](documentation/PRODUCT_DECISIONS.md) (binding), or a rule the owner gave directly |
| 💡 **Proposed** | Written in a plan or recommended by an earlier session, not approved by the owner |
| 🟢 **Completed** | Built, with passing automated tests as evidence |
| 🟡 **In progress** | Built but not merged, or partly built |
| ⏳ **Pending Decision** | Discussed but not finalised by the owner |
| ❔ **Not Yet Specified** | No information in any readable source |
| ⚠️ **Conflict** | Sources disagree; recorded in §18.3 and not resolved here |

---

## 1. Project Overview

| Item | Value | Status | Source |
|---|---|---|---|
| Name | **THUDAKKAM** (Malayalam: തുടക്കം, "beginning"); written *Thudakkam* in the logo's English wordmark | ✅ | README, brand/README |
| Tagline | *A New Beginning. A Perfect Companion.* · ML: ഒരു പുതിയ തുടക്കം. ഒരു പൂർണ്ണ ജീവിതപങ്കാളി. | ✅ (in brand tokens) | `web/shared/brand/tokens.json` |
| Company | Brandvo Digital Co. | ✅ | README |
| What it is | A consent-led, adult-only (18+) matrimony platform in English and Malayalam | ✅ | README, PROJECT_PLAN §2 |
| Markets | Kerala first, with the UAE/GCC and the worldwide Malayali diaspora later. **Launch: India only, INR, +91 numbers (D-1)** | ✅ | PRODUCT_DECISIONS D-1 |
| Workspaces | Candidates · Parents/guardians · Marriage brokers · Platform administrators · Public visitors | ✅ | PROJECT_PLAN §2 |
| Core rule | No private conversation or contact exchange until **both** candidates have independently accepted an interest; contact sharing is a further, separate opt-in | ✅ (specification) · contact sharing ⏳ D-11 | PROJECT_PLAN §2 |
| Primary specification | *THUDAKKAM Full Product and System Design Report v1.0* (23 Nov 2026) plus the *Master Project Development Prompt* | Referenced; **files not in the repo** (§12.3) | README, PROJECT_PLAN |
| Current state | Phases 1–8 built and audited; backend audit done; **not launch-ready** (§11) | 🟢 / 🟡 | PHASE_8_REPORT, BACKEND_AUDIT |

## 2. Vision and Objectives

**Recorded in the repository:**

- A safe, consent-first way for Malayali families and individuals to find a life partner, where the candidate stays in control of their own profile, decisions and data even when parents or brokers help. ✅ (README; PROJECT_PLAN §2; guardian and broker rules in §5)
- Bilingual by design (English and Malayalam) across web and mobile. ✅
- Inclusive across religions, communities and genders: cultural fields are optional and never decide eligibility (§5.3). ✅
- Built to expand from India to the UAE/GCC and other markets by configuration, not database changes. ✅ D-1
- Explainable matching: ranking signals stay explainable and scores are never presented as predicting marriage success. ✅ D-10

**Not Yet Specified:** a written vision statement, mission, measurable business objectives (user targets, revenue targets, launch date), and success metrics beyond the proposed technical targets (100k registered users, 10k daily active users at launch — 💡 SYSTEM_ARCHITECTURE §9). The PRD §15 KPIs are referenced in the docs but the PRD itself is not in the repo.

## 3. Target Audience

| Segment | Description | Status |
|---|---|---|
| Candidates | Adults (18+) seeking marriage, primarily from Kerala; later Malayalis in the UAE/GCC and worldwide | ✅ |
| Parents / guardians | Family members who help a candidate, only with the candidate's acceptance and within scopes the candidate grants; revocable at any time | ✅ |
| Marriage brokers | Professional matchmakers and agencies (Starter / Professional / Agency plans proposed) who work for consenting clients | ✅ (role) · plans ⏳ D-2 |
| Administrators | Super Admin, Moderator, Verification Officer, Finance Admin, Support Admin | ✅ |
| Public visitors | People browsing the public website (home, how it works, families, brokers, pricing, help) | ✅ |

**Not Yet Specified:** demographic personas, age bands, religion/community mix, urban/rural split, NRI share, or user research findings.

## 4. Market Research and Competitor Analysis

❔ **Not Yet Specified in any readable source.**

The repository and this project contain **no** competitor research: no notes on other matrimony apps, their features, strengths, weaknesses, pricing, or the opportunity for THUDAKKAM. The only market observations in the repo are:

- Horoscope, jathakam, nakshatra and sub-caste fields are "widely expected in Kerala matrimony" (PROJECT_PLAN G-1), which led to D-3.
- Photo privacy (blur / visible after interest / after mutual acceptance) is described as "a common user expectation" (PROJECT_PLAN G-2). 💡 Per-photo visibility is proposed, not built.
- Malayalam users may type in Manglish or Malayalam script (PROJECT_PLAN G-9). 💡 Free-text transliterated search was deferred.
- App-store rules may require in-app purchase for digital subscriptions bought inside apps (PROJECT_PLAN G-3) — part of ⏳ D-6.

**Action for the owner:** re-upload the competitor research from the earlier conversation, including the **Arike** app analysis and ZIP files (§12.3). It will then be written into this section.

## 5. Product Requirements

### 5.1 Confirmed product decisions (binding)

Full wording: [PRODUCT_DECISIONS.md](documentation/PRODUCT_DECISIONS.md).

| ID | Decision | Date |
|---|---|---|
| D-1 | India first; INR; +91 mobile numbers only at launch (configurable `allowed_phone_regions`); prices stored with currency and market; AED plans disabled until UAE launch; invoices with generic tax fields (GST now, VAT later); expand to UAE/GCC without major schema changes | 2026-12-01, final 2026-12-04 |
| D-3 | Horoscope, nakshatra, rashi and sub-community are **optional**; never affect completeness, submission or approval; available as optional filters; blank profiles stay discoverable (`include_unspecified` on by default); users control visibility; no porutham/horoscope compatibility | 2026-12-04 |
| D-10 | Matching is preference-driven and **mutual**; **no fixed gender pairing**; a candidate must choose whom they are seeking before appearing in discovery (not needed for approval); admins configure ranking only and cannot override eligibility; preferences editable any time | 2026-12-04 |
| D-14 | Brand = **royal blue/navy and gold from the supplied logo** (purple dropped); all brand elements configurable from one token/asset source | rev. 2026-12-04 |
| D-15 | Email **and** mobile mandatory and unique for every account (email case-insensitive); mobile OTP activates the account; email OTP can be switched on later by configuration | 2026-12-04 |
| D-16 | **Password + mobile OTP on every sign-in** (identifier: mobile or email); no password-only or OTP-only login; administrators also use an authenticator app (TOTP); secure hashing, OTP expiry, rate limits, recovery | corrected 2026-12-04 |
| A-1 | Structure additions approved: `backend/core/`, `web/shared/`, `.github/workflows/`, extra tables | 2026-12-04 |
| A-2 | Phase order changed: admin and platform management built as Phase 5; matching and communication moved after it | 2026-12-05 |

### 5.2 Non-negotiable product rules (from the specification and owner prompts)

- Adults only (18+), with an 18+ attestation at registration. ✅
- No chat or contact exchange before mutual acceptance; chat is closed after a block, revocation, suspension or ended connection. ✅ (verified, `test_phase7_messaging`)
- Candidate decisions and consent stay under the candidate's control; guardians, brokers and subscription status never bypass candidate permissions. ✅ (owner's frontend kickoff prompt, 2026-12-07)
- No unapproved profiles, private fields, identity documents or contact details are exposed; no private data in URLs, browser logs or analytics. ✅ (same prompt)
- No placeholder UI is presented as working; features that are not built show no buttons. ✅ (PROJECT_PLAN §10)

### 5.3 Inclusivity across castes, religions and genders

| Rule | Status | Source |
|---|---|---|
| Religion, community, sub-community, nakshatra, rashi and horoscope are **never required** — not for registration, completeness, approval or matching | ✅ D-3 | PHASE_2_IMPLEMENTATION_PLAN; PHASE_1_2_AUDIT |
| These filters are hard only when the searcher marks them "must have"; profiles that left a field blank are **included by default** | ✅ D-3 | PHASE_1_2_AUDIT |
| A blank cultural field is neutral in ranking, never a penalty; it only counts if the viewer set a preference | ✅ | SYSTEM_ARCHITECTURE §13 |
| **No fixed gender pairing**; eligibility comes from each person's own `seeking_genders` and preferences, both ways | ✅ D-10 | PRODUCT_DECISIONS |
| Users control visibility of cultural fields (default `members`; birth time/place `private`) | ✅ D-3 · per-field horoscope visibility ❔ not built | DATABASE_SCHEMA §6 |
| Reference data in English and Malayalam: 11 religions, 29 communities, sub-communities (admin-editable), 27 nakshatras, 12 rashis | 🟢 | PHASE_2_IMPLEMENTATION_PLAN |
| Religion, community and horoscope may be sensitive data under some laws: legal basis and consent wording need counsel | ⏳ | PHASE_8_REPORT §7.4 |

### 5.4 Proposed configurable defaults (not approved)

💡 From DEVELOPMENT_ROADMAP §5 and the phase reports: interest expiry 30 days; free tier 5 interests/day sent; premium 30/day; messages 30/minute, 500/day, 2,000 characters; broker search 200 (Starter) / 1,000 (Professional/Agency) profile views per day; guardian and broker invitation expiry 7 days; re-review when photos, name, about or date of birth change; verification valid 2 years. All are platform settings an admin can change.

## 6. Features and Functionalities

Status as of 2026-12-07 (backend: BACKEND_AUDIT; web: FRONTEND_AUDIT in PR #12; mobile: PHASE_8_REPORT).

| Area | Feature | Backend | Web | Mobile |
|---|---|---|---|---|
| Registration and sign-in | Mobile OTP + mandatory email + password; sign-in with password + OTP every time; recovery with SMS **and** email codes; device sessions; admin TOTP | 🟢 | 🟢 | 🟢 (auth and account screens only) |
| Candidate profile | Sections, photos (validation, EXIF removal, private storage, signed URLs), privacy (hide, photo/cultural/family/contact visibility), submission and admin approval | 🟢 | 🟢 | ❔ not built |
| | Profile pause / resume | 🟢 | 🟡 PR #12 | — |
| | Per-photo visibility; "what others see" preview; per-field horoscope visibility | ❔ missing | — | — |
| Identity verification | Manual review, encrypted private storage | 🟢 | 🟢 | — |
| | Verification provider, liveness/selfie, accepted documents, expiry | ⏳ D-4 | — | — |
| Discovery | Mutual eligibility, search, filters (age, religion → community → sub-community, nakshatra, rashi, mother tongue, country, marital status, education, city), pagination, shortlist | 🟢 | 🟢 | — |
| | Recommendations (reasons, no score), compatibility explanation, compare (up to 3), recently viewed (private) | 🟢 | ❔ no screens yet | — |
| | "Who viewed me"; recommendation feedback ("not interested") | ❔ missing (needs disclosure decision) | — | — |
| Interests and connections | Send, receive, accept, decline, withdraw, expire; mutual acceptance → connection | 🟢 | 🟢 | — |
| | End a connection without blocking | 🟢 | ❔ no screen yet | — |
| Messaging | Text chat only after mutual acceptance; block and report; 15-second polling | 🟢 | 🟢 | — |
| | Real-time WebSocket chat; media in messages | 💡 not built (P7D-4, P7D-9) | — | — |
| | Contact sharing | ⏳ D-11 | — | — |
| Guardians | Registration, invitation of an existing candidate, candidate acceptance, 10 permission scopes, suggestions, revocation with immediate effect | 🟢 | 🟢 | ❔ |
| | Guardian-created private draft profiles | ⏳ D-5 | — | — |
| Brokers | Registration, admin approval, client invitation with candidate consent (zero scopes until granted, 6 scopes), private suggestions → client approval → interest, daily view cap, no export, plan limits | 🟢 | 🟢 | — (brokers use web only) |
| | Document verification | ⏳ D-4 | | |
| | Exclusivity / relationship types / client transfer; broker reviews | ⏳ D-7, D-13 | | |
| | Follow-ups, calendar, notes; staff accounts; public profile and analytics; compare; velocity alerts | ❔ missing (backlog B-07, B-08, B-09) | | |
| Admin | Roles (27 permission codes), dashboard metrics, profile and photo approval, verification queue, reports and moderation, warnings/restrictions/suspensions, support cases, settings with history and undo, maintenance mode, feature flags, notification templates, announcements | 🟢 | 🟢 | — |
| | Appeals, privileged access review, duplicate-profile hints | 🟢 | Member appeals 🟡 PR #12; admin queue ❔ no screen | — |
| | Two-person approval for sensitive actions | ⏳ SD-14 | | |
| Billing | Admin-configurable plans for members and brokers, entitlements, checkout with server-side amounts, signed webhooks, lifecycle, numbered invoices with tax fields, admin refunds | 🟢 (sandbox only) | 🟢 (sandbox) | — |
| | Real payment provider and real prices | ⏳ D-6, D-2 | | |
| Notifications | In-app and email (console/Mailpit), categories and preferences, delivery tracking | 🟢 | 🟢 | — |
| | SMS and push delivery | ⏳ OD-1, OD-3 | | |
| Privacy | Data export (JSON, step-up OTP, 3/day), deletion request and cancel | 🟢 | 🟢 | — |
| | Purge after deletion; retention jobs | ⏳ D-12 (purge code exists, off) | | |
| Localisation | English and Malayalam in backend, web and mobile with parity checks | 🟢 · Malayalam needs native review | 🟢 | 🟢 |

## 7. User Journeys and User Flows

Detailed server-side workflows: [SYSTEM_ARCHITECTURE §5](documentation/SYSTEM_ARCHITECTURE.md); end-to-end browser scripts in `tests/e2e/` (`candidate_flow`, `family_flow`, `broker_flow`, `admin_flow`, `messaging_flow`, `billing_flow`, `privacy_flow`, `appeals_flow`).

1. **Candidate registration and sign-in** 🟢 — choose language → mobile number → OTP → name, mandatory email, password, account type, 18+ and terms → account created. Sign-in: mobile or email + password → OTP to the registered mobile → signed in. Forgot password: SMS code + email code + new password; all devices signed out.
2. **Profile to discovery** 🟢 — fill profile sections (cultural fields optional) → add photos → submit → admin approves, asks for changes or rejects (with reason) → set whom you are seeking → appear in discovery for people whose preferences you meet and who meet yours.
3. **Interest to conversation** 🟢 — search or browse → open a profile → send interest → the other candidate accepts → connection and conversation open → either can end the connection, block or report.
4. **Guardian assistance** 🟢 — guardian registers → invites the candidate's existing account → candidate signs in and accepts, choosing scopes → guardian helps within scopes (suggest, shortlist, edit allowed sections) → candidate approves any interest → candidate can revoke immediately.
5. **Broker** 🟢 (sandbox billing) — broker registers → admin approves → broker picks a plan → invites an existing candidate → candidate grants scopes → broker searches within both sides' preferences → sends private suggestions → candidate approves → interest is sent.
6. **Admin moderation** 🟢 — review queues (profiles, photos, verification, brokers, reports) → decide with reason codes → audit log → member can appeal within 30 days (decided by someone else).
7. **Subscription** 🟢 (sandbox) — view plans → checkout (server-computed amount) → provider webhook verified → plan active → invoice.

**Not Yet Specified:** wireframes, screen-by-screen UX flows, onboarding copy, or flows from the earlier conversation's screenshots (§12.3).

## 8. UI/UX and Branding Guidelines

Details: [documentation/brand/README.md](documentation/brand/README.md), [SYSTEM_ARCHITECTURE §7](documentation/SYSTEM_ARCHITECTURE.md), tokens in `web/shared/brand/tokens.json`.

### 8.1 Logo ✅

Supplied by the owner on 2026-12-04 (`documentation/brand/thudakkam-logo-primary.pdf`, plus SVG and 1024 px PNG). A stacked lockup: monogram, Malayalam wordmark തുടക്കം, English wordmark *Thudakkam* in italic serif, and **MATRIMONY** in spaced gold capitals, separated by gold rules and a heart.

Variants still needed from a designer (placeholders were derived): horizontal lockup, monogram-only mark for icons (16–48 px), reversed (gold/white on navy), single-colour (navy, white). ⏳

**Not Yet Specified:** other logo concepts or naming alternatives that may have been discussed in the earlier conversation.

### 8.2 Colour palette ✅ (D-14 revised)

| Token | Hex | Use |
|---|---|---|
| navy-900 | `#072A63` | Headers, primary hover, all text (13.8:1 on white) |
| blue-700 | `#124E8B` | Primary buttons, links (8.4:1) |
| blue-500 | `#3876A9` | Body text/links (4.9:1), focus ring |
| gold-200 | `#EED790` | Decoration on light; text on navy (9.7:1); dark-mode primary |
| gold-400 | `#D4A853` | Flat gold equivalent |
| gold-600 | `#BD862A` | Accent; **large text and icons only** (3.2:1 on white) |
| Logo gradients | `#3876A9 → #072A63` (blue), `#EED790 → #BD862A` (gold) | |
| Neutrals/status | ink `#17213A`, muted `#56607A`, border `#D5DCE7`, canvas `#F6F8FB`, success `#1D7344`, warning `#8A5700`, danger `#B42318` | |

Light and dark themes are defined. Deep purple (the original provisional identity from the PDF) is **superseded** and must not be used.

### 8.3 Typography ✅ (as built)

Sans: Noto Sans + Noto Sans Malayalam. Display: Noto Serif + Noto Serif Malayalam. Minimum body size 16 px. Radii 6/10/16 px; touch targets ≥ 44 px.

### 8.4 UX requirements ✅ (owner prompts)

Mobile, tablet and desktop layouts; English and Malayalam throughout; loading, empty, validation, success, failure and retry states; keyboard navigation, visible focus, accessible labels, semantic controls; WCAG contrast checked automatically in CI (`generate_brand_tokens.py --check`). A full WCAG 2.2 AA review and native Malayalam review are still to do.

### 8.5 Single source of truth ✅

Edit `web/shared/brand/tokens.json`, then run `python scripts/generate_brand_tokens.py` to regenerate `web/shared/styles/tokens.css` and `mobile_app/lib/app/theme/brand_tokens.g.dart`. Runtime items (email logo URL, support contact, social links) live in `platform_settings.brand`.

**Not Yet Specified:** visual references, mood boards, or UI screenshots from the earlier conversation (including any Arike screens) — §12.3.

## 9. Technical Architecture

Details: [SYSTEM_ARCHITECTURE.md](documentation/SYSTEM_ARCHITECTURE.md), [API_SPECIFICATION.md](documentation/API_SPECIFICATION.md), [CLOUD_INFRASTRUCTURE.md](documentation/CLOUD_INFRASTRUCTURE.md).

| Layer | Choice (as built) | Status |
|---|---|---|
| Backend | Python, **Django 5.2 + Django REST Framework**, modular monolith with domain apps (`authentication`, `core`, `candidates`, `guardians`, `brokers`, `matchmaking`, `messaging`, `verification`, `subscriptions`, `payments`, `moderation`, `notifications`, `support`) | 🟢 |
| API | REST under `/api/v1/`, `{success, data, error}` envelope, stable error codes, OpenAPI via drf-spectacular | 🟢 |
| Database | **PostgreSQL 16**, all changes via Django migrations | 🟢 |
| Jobs and cache | **Redis 7 + Celery** (worker and beat) | 🟢 |
| Web | **Next.js 15 + React 19 + TypeScript + Tailwind**, npm workspaces: `public_website` (3000), `individual_portal` (3001, candidates + guardians), `broker_dashboard` (3002), `admin_dashboard` (3003), `shared` (design system, i18n, API client, BFF) | 🟢 |
| Web auth | Backend-for-frontend: tokens in **HttpOnly cookies**, CSRF double-submit + Origin check, per-app allow-lists; nothing sensitive in browser storage | 🟢 |
| Mobile | **Flutter 3.50** (Dart 3.14), Riverpod, go_router, dio; candidates and guardians only; tokens in Keychain/Keystore | 🟢 (auth only) |
| Auth | Argon2id passwords; 6-digit HMAC-hashed OTP, 5-min expiry, 5 attempts; JWT access 10 min / refresh 14 days with rotation and reuse detection; TOTP for admins | 🟢 |
| Storage | Local private storage in development; **AWS S3** planned | 💡 |
| Hosting | 💡 AWS `ap-south-1` (Mumbai) with backups in `ap-south-2`; Cloudflare edge (SD-1); Terraform/OpenTofu (SD-3) | ⏳ D-8, OD-4 |
| SMS | Provider interface + console provider for development; production refuses to start without a real adapter | ⏳ OD-1 (candidates: MSG91, Gupshup, Kaleyra, Twilio India; DLT registration required) |
| Email | Mailpit locally | ⏳ (AWS SES, SendGrid, Postmark suggested) |
| Push | Not built | ⏳ OD-3 (Firebase Cloud Messaging specified) |
| Payments | Provider-neutral interface + sandbox adapter | ⏳ D-6 (Razorpay, Cashfree, PayU, Stripe India suggested; app-store billing question) |
| CI | GitHub Actions: i18n parity + brand tokens, backend (lint, migrations, tests), web, mobile, Docker stack; Dependabot | 🟢 |
| Local dev | `docker compose up` (Postgres, Redis, Mailpit, backend, Celery; `--profile web` adds the four web apps) | 🟢 |

## 10. Database and Data Models

Details: [DATABASE_SCHEMA.md](documentation/DATABASE_SCHEMA.md) (ERD, tables per domain, permission scopes, status models, field visibility, migrations policy), [DATABASE_SECURITY.md](documentation/DATABASE_SECURITY.md).

- UUID primary keys, timestamps, UTC storage; India display time zone `Asia/Kolkata`. 🟢
- Users: phone (E.164) and email both `NOT NULL` and unique (email case-insensitive). 🟢
- Money as `numeric(12,2)` + `currency`; plans and prices carry `market` and `is_active`; invoices carry `tax_type`, `tax_rate`, `tax_amount`, seller/buyer tax numbers. 🟢
- Append-only `audit_logs` and `consent_records`. 🟢
- Cultural data: `horoscope_details` (all nullable), `nakshatras`, `rashis`, `sub_communities` (EN/ML labels). 🟢
- Guardian and broker access via explicit permission scopes recorded in the consent ledger. 🟢
- Field encryption (Fernet) for identity documents, MFA secrets and messages. 🟢
- Backend audit tables: `recently_viewed_profiles`, `moderation_appeals`. 🟢
- 34 project migrations across 13 apps (BACKEND_AUDIT); all 64 migrations, including Django's and libraries', apply cleanly on a fresh database (weekly check 2026-12-07). 🟢
- ⏳ D-9: which fields are searchable vs visible only after interest or mutual acceptance (plan default in DATABASE_SCHEMA §6).

## 11. Existing Code and Implementation Status

### 11.1 Repository layout

```
mobile_app/        Flutter app (candidates, guardians)
web/               Next.js workspaces: public_website, individual_portal, broker_dashboard, admin_dashboard, shared
backend/           Django project and domain apps
infrastructure/    Dockerfiles
scripts/           check_i18n.py, generate_brand_tokens.py
tests/             backend (pytest), e2e (Playwright scripts), load
documentation/     plans, decisions, phase reports, audits, brand assets
.github/           CI and Dependabot
.claude/, .agents/ Dart/Flutter agent skills
```

### 11.2 Phase history

| Phase | Content | Status | Report |
|---|---|---|---|
| 0 | Analysis and planning | 🟢 | PROJECT_PLAN |
| 1 | Foundation: auth, roles, audit, reference data, CMS, translations, settings, four web apps, Flutter shell, CI | 🟢 | PHASE_1_REPORT |
| 2 | Candidate system | 🟢 (web) | PHASE_1_2_AUDIT |
| 3 | Guardian system | 🟢 | PHASE_3_REPORT |
| 4 | Broker system | 🟢 (partial scope) | PHASE_4_REPORT |
| 5 | Admin and platform management | 🟢 | PHASE_5_REPORT |
| 6 | Subscriptions and payments (sandbox) | 🟢 | PHASE_6_REPORT |
| 7 | Notifications and messaging | 🟢 | PHASE_7_REPORT |
| 8 | QA, security testing, launch readiness | 🟢 audit done; not launch-ready | PHASE_8_REPORT |
| — | Backend audit (9 features added) | 🟢 2026-12-05 | BACKEND_AUDIT |
| — | Frontend increment 1 (pause/resume, restrictions, appeals; frontend audit) | 🟡 PR #12 open | FRONTEND_AUDIT (in PR) |

### 11.3 Test evidence

- Backend: **1171 tests passing** on `7c7bddc` (2026-12-06; confirmed again by the weekly health check on 2026-12-07). ruff, bandit and pip-audit clean.
- Web: 47 unit/component tests (shared package) with PR #12; typecheck, lint and build pass for all four apps.
- Mobile: 39 widget tests; never run on a physical device.
- How to run backend tests correctly: see the `.env` trap in §17.3.

### 11.4 Open pull requests (2026-12-07)

PR #12 (frontend increment) and Dependabot PRs #1–#11, including major bumps that need care: Django 5.2 → 6.1 (#1), Python 3.12 → 3.15 image (#2), Node 22 → 26 image (#3), `@testing-library/jest-dom` 6 → 8 (#8), `@types/node` 22 → 26 (#10).

## 12. Uploaded Files and Reference Assets

### 12.1 Files present and inspected

| File | Contents |
|---|---|
| `documentation/brand/thudakkam-logo-primary.pdf` / `.svg` / `-1024.png` | Owner-supplied primary logo (2026-12-04) |
| `mobile_app/assets/brand/logo-stacked.png`, `mark.png` | Derived app logo and mark |
| `web/shared/brand/tokens.json` | Brand tokens (§8) |
| `documentation/*.md` (29 files) | Plans, decisions, architecture, schema, API, security, phase reports, audits — indexed in [documentation/README.md](documentation/README.md) |

### 12.2 Referenced but not in the repository

| Item | Referenced in | Needed for |
|---|---|---|
| *THUDAKKAM Full Product and System Design Report v1.0* (PDF, 23 Nov 2026) | README, PROJECT_PLAN, many reports ("PRD", "PDF §…") | Original requirements, KPIs (§15), pricing graphic, roadmap graphic |
| *Master Project Development Prompt* | PROJECT_PLAN, DEVELOPMENT_ROADMAP | Original phase plan and rules (e.g. "rule 9", "rule 18" cited in docs) |
| Per-phase owner prompts (Phase 5, Phase 6 …) | Phase reports | Exact scope wording |

### 12.3 From the earlier conversation — not accessible, please re-upload

These were mentioned by the owner but **could not be inspected**. Nothing about their contents is recorded here.

1. **Arike app ZIP files** (all of them) — design and/or code reference.
2. **Screenshots** shared in the earlier conversation (app references, UI ideas).
3. **Research documents** on existing matrimony apps (competitor analysis).
4. Any **logo concepts or naming alternatives** discussed before the final logo.
5. Any **business model, marketing or launch strategy** notes.
6. The **PRD PDF** and **Master Prompt** listed in §12.2, if they were shared there.

Suggested place for re-uploaded files: `documentation/references/` (see its [README](documentation/references/README.md)). Large binaries such as ZIPs may be better kept outside git and summarised in a markdown file instead.

## 13. Business Model and Monetization

| Item | Status | Details |
|---|---|---|
| Model | ✅ (as built) | Freemium for members (Free + Premium) and subscription plans for brokers, all admin-configurable |
| Member plans | 🟢 seeded | `individual_free` active (current limits); `individual_premium` **inactive with no price** (30 interests/day placeholder) |
| Broker plans | 💡 | Starter / Professional / Agency; client limits 20 / 100 / 500 and 5 staff for Agency (PDF §13 body) — ⚠️ conflicts with the PDF cover graphic (50 / 200 / unlimited) |
| Illustrative prices | 💡 seed only | Individual Premium ₹299/month, ₹799/3 months, ₹1,499/year; broker ₹1,999–₹9,999/month (PDF cover graphic). AED prices in PDF §13 kept as future inactive plans |
| Final prices, limits, trials, Premium at MVP | ⏳ D-2 | |
| Payment provider and app-store billing | ⏳ D-6 | |
| Provisional billing rules | 💡 P6D-1 … P6D-14 | No auto-renew (reminder 7 days before end); plan change at period end, no proration; grace period 0 days; refunds only by an admin with reason + fresh authenticator code |
| Tax | ✅ structure | GST now, VAT later via generic tax fields |

**Not Yet Specified:** revenue targets, unit economics, broker acquisition model, any other revenue streams (ads, featured profiles, offline services).

## 14. Marketing and Launch Strategy

| Item | Status |
|---|---|
| Launch market India, INR, +91; UAE/GCC later | ✅ D-1 |
| Phased launch gates (staging, smoke test, restore drill, alarms, pen test, Malayalam review, WCAG review, mobile screens **or a decision to launch web-only**) | 💡 PHASE_8_REPORT §8 |
| India SMS: TRAI DLT registration of entity, sender ID and templates must start early (calendar time) | ✅ dependency noted (D-1) |
| App store listing, store signing, final bundle ID (`app.thudakkam.thudakkam` is a placeholder) | ⏳ |
| Marketing channels, brand campaigns, community/broker partnerships, launch date, budget | ❔ Not Yet Specified |

## 15. Security, Privacy, and User Safety

Details: [SECURITY.md](documentation/SECURITY.md), [SECURITY_ARCHITECTURE.md](documentation/SECURITY_ARCHITECTURE.md), [SECURITY_BACKLOG.md](documentation/SECURITY_BACKLOG.md) (121 tasks, SD-1…SD-16), [PRIVACY_AND_DATA_PROTECTION.md](documentation/PRIVACY_AND_DATA_PROTECTION.md), [PAYMENT_SECURITY.md](documentation/PAYMENT_SECURITY.md), [INCIDENT_RESPONSE_PLAN.md](documentation/INCIDENT_RESPONSE_PLAN.md), [SECURITY_TEST_PLAN.md](documentation/SECURITY_TEST_PLAN.md).

**In place and tested 🟢:** password hashing, OTP protections, session rotation, admin MFA; RBAC with every route declaring permissions; IDOR sweeps; guardian/broker consent scopes with immediate revocation; brokers never reach conversations; moderators cannot read message text; field encryption; EXIF stripping and 300-second signed URLs; XSS-safe message rendering; CSRF on the BFF; audit logs with IP, user agent and request id; data export; deletion request.

**Known gaps (PHASE_8_REPORT §4):** no SMS or payment adapter; no HSTS on web apps (to set at the edge); CSP allows `unsafe-inline`; no malware scanning (SD-9); no monitoring or error tracking; no penetration test; retention not enforced (D-12); no two-person approval (SD-14); no cloud infrastructure; Next.js 16 upgrade deferred.

**Security track** 💡 S0 (code/CI) → S1 (staging) → S2 (launch gate) — proposed 2026-12-04, awaiting approval.

**Legal questions for counsel** ⏳ (PHASE_8_REPORT §7): which laws apply (India DPDP Act, UAE PDPL, GDPR for EU diaspora); export scope (OD-6); retention periods; sensitive data (religion, community, horoscope); age assurance; cross-border transfer; broker controller/processor status; refund and auto-renewal terms; app-store rules.

## 16. Completed Work

- 🟢 Phases 0–8 as listed in §11.2, with reports in `documentation/`.
- 🟢 Backend audit (2026-12-05): pause/resume, end connection, compatibility, recently viewed, compare, recommendations, appeals, access review, duplicate hints; 1171 tests passing.
- 🟢 Ranked backend follow-up list (2026-12-06): Claude Doc "Backend audit follow-ups" — https://claude.ai/artifact/SwVCxX7kM9ByeR4i14aAfJ
- 🟢 Weekly backend health check, Mondays 9 AM Dubai (first run 2026-12-07: all 1171 tests pass).
- 🟢 Brand identity applied across web and mobile from one token file.

## 17. Pending Work

### 17.1 In progress
- 🟡 PR #12: profile pause/resume, restrictions and appeals screens (portal and broker), `FRONTEND_AUDIT.md`. Awaiting review/merge.

### 17.2 Ready to build (no decision needed)
From BACKEND_AUDIT §5, FRONTEND_AUDIT §4 and the follow-up list:
1. Suspended members can't appeal in-app → single-use appeal link with the suspension notice (proposed, awaiting owner's go).
2. Data export omits the member's own appeals and actions taken on their account (proposed, awaiting go).
3. BACKEND_AUDIT §6 test command fails if `.env` is sourced (sets `DJANGO_SETTINGS_MODULE=config.settings.dev`; 46 tests fail) — fix the documented command.
4. Build the remaining retention purge jobs, off by default, so D-12 only fills in periods.
5. Web screens for recommendations, compatibility, compare, recently viewed, end connection; admin appeals queue, access review, duplicate hints.
6. Broker follow-ups/calendar/notes (B-07), staff accounts (B-08), public profile/analytics (B-09), velocity alerts.
7. Verification expiry; per-field horoscope visibility and profile preview; per-photo visibility; photo duplicate matching; recommendation feedback.
8. Mobile screens for Phases 2–7 (or a decision to launch web-only).
9. Nonce-based CSP; Next.js 16 upgrade; Dependabot major bumps.
10. Component tests per web module (only the shared package has unit tests).

### 17.3 Known technical traps
- Repository default branch is `claude/gracious-cannon-097swg`; PRs target it.
- Backend tests: run like CI with only `DATABASE_URL` and `DJANGO_SETTINGS_MODULE=config.settings.test`, then `python -m pytest --create-db` from the repo root. Needs GNU gettext (`msgfmt`).
- `.env.example` cannot be `source`d as is (inline comments, `<` characters).
- Flutter is not installed in the cloud container; mobile checks run in CI.

## 18. Open Questions and Pending Decisions

### 18.1 Product decisions ⏳

| ID | Question |
|---|---|
| D-2 | Final prices, limits, trial period; does Individual Premium ship at MVP? |
| D-4 | Identity documents accepted per country; selfie/liveness; verification provider (Aadhaar use legally restricted) |
| D-5 | Parent-created profiles: candidate acceptance first, or private draft first? (also broker-created drafts) |
| D-6 | Payment provider(s) and app-store billing strategy |
| D-7 | Broker exclusivity, contract duration, client transfer |
| D-8 | Hosting region / data residency (recommended `ap-south-1`) |
| D-9 | Searchable vs after-interest vs after-mutual fields |
| D-11 | Contact sharing conditions (plan default: mutual acceptance + both opt in) |
| D-12 | Retention periods (ID evidence, chat, moderation, deleted accounts, invoices, audit logs) |
| D-13 | Broker reviews at launch |
| SD-12 | Lost-mobile recovery (support-assisted number change with identity re-check, 24-hour delay) |
| — | "Who viewed me" disclosure; moderators reading reported messages (P7D-6) |
| — | Launch web-only, or wait for mobile screens? |
| — | Final mobile bundle/application ID |

### 18.2 Operational and provisional choices ⏳

- **OD-1** SMS provider + DLT · **OD-2** payment provider · **OD-3** push · **OD-4** paid cloud services (AWS, Cloudflare) · **OD-5** monitoring/error tracking · **OD-6** export scope and legal review.
- **SD-1 … SD-16** security and infrastructure decisions (SECURITY_BACKLOG §4).
- Provisional choices awaiting confirmation: **BAD-1…9** (BACKEND_AUDIT §4), **P8D-1…5** (PHASE_8_REPORT §6), **P7D-1…9** (PHASE_7_REPORT §4), **P6D-1…14** (PHASE_6_REPORT), **P5D-1…15**, **P4D-1…16**, **P3D-1…14** (respective reports), **P2D-1…18** (PHASE_2_IMPLEMENTATION_PLAN).
- Approval of the security backlog and track S0–S2 (proposed 2026-12-04).
- Approval of the proposed defaults in §5.4.

### 18.3 Conflicts found (not resolved)

| # | Conflict | Sources |
|---|---|---|
| ⚠️ C-1 | Broker client limits: 50 / 200 / unlimited (PDF cover graphic) vs 20 / 100 / 500 (PDF §13). Plan follows §13 | PROJECT_PLAN I-2 |
| ⚠️ C-2 | Phase numbering: DEVELOPMENT_ROADMAP still shows Phase 5 = matching/communication and Phase 7 = production readiness; actual: Phase 5 = admin, 6 = billing, 7 = notifications/messaging, 8 = QA. PROJECT_PLAN §9 still says Phase 5B "not started" although Phase 7 built messaging | DEVELOPMENT_ROADMAP, PROJECT_PLAN, phase reports |
| ⚠️ C-3 | `mobile_app/README.md` says sign-in is "mobile OTP, plus password when the account has one" — contradicts D-16 (password always required). The app's registration does collect a password; the README wording looks outdated, login behaviour should be checked | mobile_app/README, D-16 |
| ⚠️ C-4 | Default branch has no `main`, but CI's push trigger lists `main` and the weekly health-check prompt says "pull main" | CI, project routine |
| ⚠️ C-5 | Real-time chat: plan specified WebSockets (Channels); built with 15-second polling (P7D-4) | DEVELOPMENT_ROADMAP, PHASE_7_REPORT |
| ⚠️ C-6 | README "Project status" section still describes Phase 1 and says profiles, matching, chat etc. "start in Phase 2 and later" | README |
| ⚠️ C-7 | Requested `docs/` + `assets/` structure vs the repo's existing `documentation/` folder. This brief keeps `documentation/` and maps the names in [documentation/README.md](documentation/README.md) | owner request 2026-12-07 |
| ⚠️ C-8 | Original identity was deep purple + gold (PDF, D-14 original); superseded by blue + gold (D-14 revised). Recorded as resolved by the owner | PRODUCT_DECISIONS |

## 19. Important Instructions and Preferences

Given by the owner (project rules, prompts and decision log):

1. **No deploys or production changes.** No paid service is purchased or enabled without approval.
2. **Synthetic test data only**; never load real personal data locally.
3. **Keep tests and CI green**; never claim a check passed unless it was run.
4. **Never commit secrets** or `.env`.
5. All database changes through **Django migrations**.
6. **Product decisions are the owner's**: follow PRODUCT_DECISIONS; do not reopen approved decisions; flag conflicts once.
7. **Reuse the existing stack**; do not create a parallel frontend or replace working features; no mock data presented as real; mark unavailable modules as blocked.
8. **No placeholder UI presented as working**; no feature from the specification removed without approval.
9. Work in **small, testable increments**; each increment reports screens, endpoints, files changed, checks run and blockers.
10. Record audit results in `documentation/`.
11. Owner time zone: **Asia/Dubai**.
12. This organisation task: **do not redesign, change the architecture or add features without approval**; distinguish confirmed / proposed / done / in progress / pending; document conflicts instead of choosing.

## 20. Next Development Steps

A prioritized roadmap built only from existing plans. **Not started** — waiting for the owner.

| Priority | Step | Depends on |
|---|---|---|
| 1 | Re-upload the missing materials (§12.3) so §4, §8 and §13–14 can be completed | Owner |
| 2 | Review and merge PR #12; merge or close Dependabot PRs (majors need testing) | Owner review |
| 3 | Decide the launch blockers: OD-1 SMS (start DLT now — it takes calendar time), OD-4 cloud, D-6/OD-2 payments, D-2 prices, D-8 region | Owner |
| 4 | Confirm or change the provisional choices (BAD, P8D, P7D, P6D …) and the security track S0–S2 | Owner |
| 5 | Backend fixes needing no decision: suspended-member appeal link, export completeness, test-command fix, remaining purge jobs (off) | Owner's go on the follow-up list |
| 6 | Web screens for verified endpoints with no UI (recommendations, compatibility, compare, recently viewed, end connection, admin appeals, access review, duplicate hints) | — |
| 7 | Security track S0 items (code/CI only, no paid services) | Approval of SECURITY_BACKLOG |
| 8 | Decide web-only launch vs mobile; if mobile, build Phase 2–7 Flutter screens | Owner |
| 9 | After OD-1/OD-2/OD-4: SMS and payment adapters, staging per the runbook, monitoring, restore drill, pen test (S1, S2) | Decisions in step 3 |
| 10 | Legal review (PHASE_8_REPORT §7), native Malayalam review, WCAG 2.2 AA review | Counsel, reviewers |
| 11 | Broker backlog (B-07, B-08, B-09) and decision-blocked features (D-5, D-7, D-11, D-13) | Decisions |
