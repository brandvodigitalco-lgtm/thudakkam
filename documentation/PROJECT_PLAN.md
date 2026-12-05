# THUDAKKAM — Project Plan (Phase 0)

> Owner: Brandvo Digital Co. · Status: **Phase 0 complete — decisions D-1, D-3, D-10, D-14, D-15, D-16 approved 2026-12-01** · Updated: 2026-12-01
> Primary specification: *THUDAKKAM Full Product and System Design Report v1.0* (23 Nov 2026) plus the Master Project Development Prompt.
> Binding decisions: [PRODUCT_DECISIONS.md](PRODUCT_DECISIONS.md) (overrides any default below).

Companion documents:
[PRODUCT_DECISIONS.md](PRODUCT_DECISIONS.md) ·
[PHASE_1_IMPLEMENTATION_PLAN.md](PHASE_1_IMPLEMENTATION_PLAN.md) ·
[SYSTEM_ARCHITECTURE.md](SYSTEM_ARCHITECTURE.md) ·
[DATABASE_SCHEMA.md](DATABASE_SCHEMA.md) ·
[API_SPECIFICATION.md](API_SPECIFICATION.md) ·
[DEVELOPMENT_ROADMAP.md](DEVELOPMENT_ROADMAP.md) ·
[SECURITY.md](SECURITY.md) ·
[SECURITY_BACKLOG.md](SECURITY_BACKLOG.md) (security, infrastructure and data-protection expansion, proposed 2026-12-04)

---

## 1. Current state of the repository

| Item | Finding |
|---|---|
| Source code | **None.** The repository contained only `.git` when Phase 0 started. |
| Frameworks / dependencies | None installed in the repo. |
| Existing data | None. |
| Conclusion | Greenfield build. Every requirement in the PDF and master prompt is a gap. No migration or compatibility constraints. |

Toolchain available in the cloud development container: Python 3.13, Node 22 / npm 10, Docker CLI, PostgreSQL client, Redis server. **Flutter SDK is not installed** — mobile code can be written here but must be built and tested on a machine (or CI runner) with Flutter installed.

## 2. Requirements summary

THUDAKKAM is an adult-only (18+), consent-led matrimony platform for Kerala, the UAE/GCC and the worldwide diaspora, in English and Malayalam. **Launch market: India (INR, +91 mobile numbers)** with UAE/GCC and international markets supported later by configuration (D-1).

**Core product rule:** no private conversation or contact exchange until both candidates have independently accepted an interest, and contact sharing is a further separate opt-in.

| Workspace | Users | Delivery surface |
|---|---|---|
| Individual / Candidate | Candidates | Flutter app (Android/iOS) + `web/individual_portal` |
| Parent / Guardian | Parents, guardians | Flutter app + `web/individual_portal` (separate role workspace) |
| Marriage Broker | Brokers, broker staff, agencies | `web/broker_dashboard` |
| Admin | Super Admin, Moderator, Verification Officer, Finance Admin, Support Admin | `web/admin_dashboard` (desktop-first) |
| Public | Visitors | `web/public_website` |

One shared Django backend and PostgreSQL database serve every surface.

## 3. Requirements-to-component traceability

| Requirement area (PDF section) | Backend app | Frontends | Roadmap phase |
|---|---|---|---|
| Auth, OTP, password, JWT, roles, MFA (§2, §14) | `authentication` | all | 1 |
| Language support, translations, CMS, reference data (§1, §6) | `core` *(proposed, see §6)* | all | 1 |
| Audit logs (§6, §14) | `core` | admin | 1 |
| Candidate profile & sections, photos, privacy (§3) | `candidates` | mobile, individual | 2 |
| Identity verification (§6) | `verification` | mobile, individual, broker, admin | 2 |
| Admin approval queues (§6) | `moderation` | admin | 1–2 |
| Discovery, search, shortlist, recently viewed, recommendations (§12) | `matchmaking` | mobile, individual, broker | 2 |
| Interests & mutual acceptance (§7A) | `matchmaking` | mobile, individual | 2 / 5 |
| Guardian invitation, permissions, revocation (§4) | `guardians` | mobile, individual | 3 |
| Consent ledger (§4, §5, §10) | `core` | all | 1 (model) / 3–4 (use) |
| Broker onboarding, clients, consent, suggestions, ops, staff, reports (§5) | `brokers` | broker, admin | 4 |
| Chat, contact sharing, realtime (§7A, §11) | `messaging` | mobile, individual | 5 |
| Notifications: in-app, push, email, SMS (§9) | `notifications` | all | 1 (infra) / 5 |
| Reports, blocks, moderation cases (§7C) | `moderation`, `matchmaking` | all | 5 |
| Plans, entitlements, usage limits (§13) | `subscriptions` | individual, broker, admin | 6 |
| Checkout, webhooks, invoices, refunds (§7D, §13) | `payments` | individual, broker, admin | 6 |
| Analytics & KPIs (§15) | `moderation` (admin analytics) | admin, broker | 4 / 7 |
| Security, privacy, compliance (§14) | cross-cutting | all | every phase, audit in 7 |
| Deployment, backups, monitoring (§9) | `infrastructure/` | — | 1 (local) / 7 (prod) |

## 4. Inconsistencies found in the PDF

These need a ruling; the plan follows the **body text** of the report until told otherwise.

| # | Inconsistency | Plan default |
|---|---|---|
| I-1 | Cover graphic prices in INR (₹299/mo; broker ₹1,999–₹9,999); §13 prices in AED. | **Resolved by D-1:** INR is primary. Cover-graphic INR figures used as illustrative seed values; AED §13 figures kept as future inactive international plans. Final prices: D-2. |
| I-2 | Broker client limits differ: graphic 50 / 200 / unlimited vs §13 20 / 100 / 500. | §13: 20 / 100 / 500, 5 staff for Agency. Admin-editable. |
| I-3 | Cover graphic API paths (`/api/auth/register`, `/api/profile/me`) and table names differ from §10–§11. | §10–§11 are authoritative; base path `/api/v1/`. |
| I-4 | Graphic mentions "ID proof & selfie"; body does not mention selfie/liveness. | Model supports a `selfie` document type; requiring it is a decision (D-4). |
| I-5 | Graphic roadmap puts mobile apps in Phase 3; §16 implies mobile from MVP. | Master prompt phases are authoritative (see roadmap). |
| I-6 | Master prompt adds **Support Admin** role and **password authentication**; PDF lists neither explicitly. | Support Admin included. Password handling **resolved by D-16 (corrected 2026-12-04):** password and mobile OTP are both mandatory on every sign-in. |

## 5. Gaps in the specification (items not covered by the PDF)

| # | Gap | Why it matters | Proposed handling |
|---|---|---|---|
| G-1 | **Horoscope / jathakam / nakshatra / sub-caste** fields | Widely expected in Kerala matrimony; affects schema, filters, ranking. | **Resolved by D-3:** optional, nullable fields from launch; optional filters; user-controlled visibility; never required for registration, approval or matching. |
| G-2 | **Photo privacy** (blur / visible after interest / visible after mutual) | Common user expectation; affects media API. | Per-photo visibility setting: `members`, `after_interest`, `after_mutual`. |
| G-3 | **App-store billing** for in-app digital subscriptions | Apple/Google rules may require in-app purchase for premium bought inside apps (15–30% fee). | Payment provider abstraction with `app_store` / `play_store` providers. **Decision D-6.** |
| G-4 | Non-functional targets | Needed for capacity and search design. | Proposed defaults in SYSTEM_ARCHITECTURE §9. |
| G-5 | Concrete limits (free-tier quotas, interest expiry, rate limits, retention) | Required for implementation. | Configurable `platform_settings`; proposed defaults in DEVELOPMENT_ROADMAP §5. |
| G-6 | Account recovery when phone number changes | Phone is the primary identity and OTP is mandatory for login (D-16). | Support-assisted recovery using the mandatory verified email plus ID re-check. |
| G-7 | Data residency (India DPDP, UAE PDPL) | May constrain hosting region. | India launch ⇒ DPDP applies; recommended default AWS `ap-south-1` (Mumbai). Final: **D-8**. |
| G-8 | Matching eligibility policy (e.g. gender rules) | Directly affects hard filters. | **Resolved by D-10:** preference-driven, two-way eligibility; explicit `seeking_genders` preference; no hardcoded pairing. |
| G-11 | **India SMS DLT registration** (raised by D-1) | TRAI rules require DLT registration of entity, sender ID and OTP templates before OTP SMS can be delivered commercially in India. | Start registration with the chosen SMS provider before staging; console provider used until then. |
| G-9 | Malayalam search / transliteration | Users may type Manglish or Malayalam script. | Store canonical English values for reference data with Malayalam labels; free-text search phase 7. |
| G-10 | Where the guardian workspace lives on web | Not in the requested folder structure. | Inside `web/individual_portal` as a role-switched workspace. |

## 6. Proposed additions to the requested folder structure

These architecture changes were **approved on 2026-12-04 (A-1)**:

1. **`backend/core/`** — shared foundation not owned by any single domain: abstract base models (UUID, timestamps), standard response envelope and error handling, audit logging, the immutable consent ledger, reference data (countries, locations, languages, religions, communities), CMS pages, translation strings and platform settings. Without it these would be duplicated or placed arbitrarily in a domain app.
2. **`web/shared/`** — shared TypeScript package (design-system components, Tailwind preset, i18n dictionaries, typed API client) used by all four Next.js apps, so the brand and translations stay consistent.
3. **`.github/workflows/`** — CI (tests, lint, builds). Deployment scripts stay in `infrastructure/deployment/`.
4. **Extra tables** beyond the list in the master prompt, needed to implement the specified behaviour: `match_connections`, `match_feedback`, `ranking_weights`, `usage_counters`, `mfa_devices`, `cms_pages`, `translation_strings`, `platform_settings`, `horoscope_details`, `nakshatras`, `rashis`, `sub_communities` (D-3), `moderation_decisions`. Rationale is in DATABASE_SCHEMA.md.

## 7. Business decisions

Full wording, implementation notes and consequences are in [PRODUCT_DECISIONS.md](PRODUCT_DECISIONS.md).

### 7.1 Approved (2026-12-01)

| # | Decision | Summary |
|---|---|---|
| D-1 | Launch market and currency | India first; INR; +91 validation; mobile OTP and email mandatory; UAE/GCC/international supported later by configuration, not schema changes |
| D-3 | Horoscope, nakshatra, sub-caste | Optional, nullable fields from launch; optional filters; user-controlled visibility; never required for registration, approval or matching |
| D-10 | Matching rules | Preference-driven, no hardcoded gender pairing; both candidates' hard preferences must be satisfied (mutual eligibility); preferences editable any time; admin settings cannot override user preferences or consent |
| D-14 | Brand | Blue + gold from the supplied logo (revised 2026-12-04; purple dropped); all brand elements configurable from one token/asset source |
| A-1 | Structure additions | `backend/core/`, `web/shared/`, `.github/workflows/` and extra tables approved 2026-12-04 |
| D-15 | Email | Mandatory and unique for every account; mobile also mandatory; mobile OTP before activation; ready for email OTP later |
| D-16 | Login | **Final (2026-12-04):** mandatory password + mandatory mobile OTP; sign in with mobile number or email + password, then OTP; admins add an authenticator app; secure hashing, OTP expiry, rate limiting, account recovery |

### 7.2 Open

| # | Decision | Options / notes | Needed by |
|---|---|---|---|
| D-2 | Final prices, limits, trial period, whether Individual Premium ships at MVP | INR seed values from PDF cover graphic are illustrative | Phase 6 |
| D-4 | Identity documents accepted in India; selfie/liveness required? | e.g. passport, PAN, driving licence, voter ID; Aadhaar use is legally restricted and should be avoided unless legally reviewed | Phase 2 |
| D-5 | Parent-created profiles: candidate acceptance before any data entry, or private draft first? | PDF §18 open question. Plan default: private, non-discoverable draft allowed | Phase 3 |
| D-6 | Payment provider(s) and app-store billing strategy | India: Razorpay, Cashfree, PayU, Stripe India; web checkout vs in-app purchase | Phase 6 |
| D-7 | Broker exclusivity rules, contract duration, client transfer policy | PDF §18 | Phase 4 |
| D-8 | Hosting region / data residency | Recommended: AWS ap-south-1 (Mumbai) given India launch; backup copies in ap-south-2 (SECURITY_BACKLOG SD-5) | Staging setup (Phase 1–2) |
| D-9 | Searchable fields vs fields visible only after interest / mutual acceptance | Plan default in DATABASE_SCHEMA §6 | Phase 2 |
| D-11 | Contact sharing: after mutual acceptance only, or also explicit introduction approval? | Plan default: mutual acceptance **and** both parties opt in | Phase 5 |
| D-12 | Retention periods (ID evidence, chat, moderation cases, deleted accounts) | Needs legal input (DPDP) | Phase 2 (ID), Phase 5 (chat) |
| D-13 | Broker reviews at launch and proof-of-service rules | PDF §18 | Phase 4 |

Security and infrastructure decisions SD-1 to SD-16 (Cloudflare plan, origin protection, IaC tool, AWS accounts, paid security services, monitoring, malware scanning, penetration test, admin gate, refund controls and others) are listed in [SECURITY_BACKLOG §4](SECURITY_BACKLOG.md#4-decisions-needed-from-the-product-owner). SD-5, SD-8, SD-11 and SD-12 restate D-8, D-6, D-12 and the pending lost-mobile process.

## 8. Third-party integrations and dependencies

**No paid integration will be enabled without your approval** (rule 18). Each is built behind a provider interface with a local/sandbox implementation, so development and tests never need real credentials.

| Integration | Purpose | Candidate providers (to evaluate, not selected) | Dev/test implementation |
|---|---|---|---|
| SMS OTP | OTP delivery (India first, D-1) | India: MSG91, Gupshup, Kaleyra, Twilio India — **TRAI DLT registration required** (entity, sender ID, templates). Later: Unifonic (GCC), Twilio (global). WhatsApp OTP optional | Console provider logs OTP to server log in dev only |
| Email | Transactional email (email mandatory, D-15) | AWS SES (ap-south-1), SendGrid, Postmark | Mailpit container in docker-compose |
| Push | Mobile notifications | Firebase Cloud Messaging (specified) | No-op provider |
| Payments | Checkout, recurring, refunds, GST invoices | India: Razorpay, Cashfree, PayU, Stripe India; later UAE: Telr, Network International, Checkout.com; Apple/Google IAP | `sandbox` provider with HMAC-signed fake webhooks |
| Identity verification | Document / liveness checks | India: IDfy, Signzy, HyperVerge; global: Onfido, Sumsub — subject to D-4 | Manual review only (admin queue) |
| Malware scanning | Uploaded files | ClamAV container or AWS GuardDuty Malware Protection for S3 | ClamAV in docker-compose (optional) / skip flag |
| Object storage | Photos, documents | AWS S3 (specified) | Local filesystem storage |
| Monitoring | Errors, metrics, logs | Sentry, CloudWatch, OpenTelemetry | Console logging |
| Edge security (proposed 2026-12-04, SD-1) | DNS, TLS, WAF, DDoS, rate limiting, bot protection, Access for admin | Cloudflare (paid plan to choose); replaces CloudFront + AWS WAF in R-03 | None (localhost) |
| Cloud security services (SD-6) | Threat detection, posture, audit | AWS GuardDuty, Security Hub, Config, CloudTrail organisation trail | None |
| Penetration test (SD-10) | Independent assessment before launch | External tester (e.g. CERT-In empanelled) | — |

## 9. Prioritised development backlog

Priority: **P0** = MVP-blocking, **P1** = MVP, **P2** = post-MVP. Each item maps to a roadmap phase.

### Phase 1 — Foundation
| ID | Item | P |
|---|---|---|
| F-01 | Repository structure, Docker Compose (Postgres, Redis, backend, worker, web apps), `.env.example` | P0 |
| F-02 | Django project, settings per environment, `core` base models, response envelope, error handler, OpenAPI (Swagger UI) | P0 |
| F-03 | Custom user model (phone E.164 **and** email, both mandatory & unique; +91 validation via configurable allowed regions), roles & user_roles, RBAC permission classes | P0 |
| F-04 | OTP send/verify: hashed, 5-min expiry, single-use, attempt limit, resend cool-down, rate limits per phone/IP/device; `channel` field ready for email OTP | P0 |
| F-05 | Registration (mobile OTP → name, mandatory email, account type, language, 18+ attestation, terms); **password + mobile OTP sign-in** (both always required; identifier is the mobile number or email); account recovery (SMS + email codes); JWT access/refresh with rotation, reuse detection, blacklist; logout / logout-all; session list | P0 |
| F-06 | Admin MFA (TOTP) enforced for privileged roles | P0 |
| F-07 | Audit log service + immutable `audit_logs` | P0 |
| F-08 | Consent ledger model (`consent_records`, append-only) | P0 |
| F-09 | Reference data models + seed (countries, Indian states/districts with Kerala first, languages, religions, communities, sub-communities, nakshatras, rashis) with EN/ML labels — all optional for users | P0 |
| F-10 | i18n: backend message translation (EN/ML), `translation_strings`, `Accept-Language` handling | P0 |
| F-11 | `web/shared` design system driven by `brand/tokens.json` (D-14): buttons, inputs, OTP input, cards, modal, toast, loading/empty/error states, EN/ML dictionaries | P0 |
| F-17 | Brand token generator: one token/asset source → Tailwind CSS variables + Flutter theme | P0 |
| F-12 | Admin dashboard v1: login + MFA, user management, role assignment, audit log viewer, reference data editor | P0 |
| F-13 | Notification service skeleton (in-app + provider interfaces, Celery tasks) | P1 |
| F-14 | CI pipeline: backend tests, lint, web type-check/build | P0 |
| F-15 | Flutter project skeleton: theme, EN/ML localisation, splash, language select, register/OTP/login | P1 |
| F-16 | Public website v1 (EN/ML) | P1 |

### Phase 2 — Candidate system

> Detailed Phase 2 backlog (P2-01 … P2-18, with database, API, frontend, acceptance and test requirements per task): [PHASE_2_IMPLEMENTATION_PLAN.md](PHASE_2_IMPLEMENTATION_PLAN.md) — proposed 2026-12-04, awaiting approval. Audited and completed for the web on 2026-12-05: [PHASE_1_2_AUDIT.md](PHASE_1_2_AUDIT.md) has the full status table.

| ID | Item | P | Status |
|---|---|---|---|
| C-01 | Candidate profile + section tables incl. optional horoscope / nakshatra / sub-community (D-3), completeness calculation that ignores optional religion/community/horoscope fields, status state machine | P0 | ✅ (sections stored as columns, P3D-6) |
| C-02 | Profile photos: upload validation, malware scan hook, private storage, signed URLs, per-photo visibility | P0 | ✅ Validation, EXIF removal, private storage, authorised streaming. ⏳ Per-photo visibility not built; ⛔ malware scanning not configured |
| C-03 | Identity verification submission, private documents bucket, status machine, re-verification/expiry | P0 | ✅ Manual review (Phase 5). ⏳ Provider (D-4), expiry and retention (D-12) |
| C-04 | Admin profile approval queue and verification queue with reason codes | P0 | ✅ |
| C-05 | Privacy settings: visibility, pause, hide, field visibility | P0 | ✅ Hide, photo/cultural/family/contact visibility, interest permission. ✅ Pause/resume (backend audit). ⏳ Per-field horoscope visibility, preview |
| C-06 | Discovery with **two-way preference eligibility** (D-10), advanced search incl. optional horoscope/sub-community filters with `include_unspecified`, pagination, shortlists, profile views / recently viewed | P0 | ✅ Eligibility, search and filters (incl. sub-community and rashi), pagination, shortlist. ✅ Recently viewed (own list), compatibility explanation and compare (backend audit). ⏳ "Who viewed me" not built |
| C-07 | Explainable recommendation engine: mutual hard-eligibility then configurable ranking weights (admin cannot override user preferences), feedback | P1 | ✅ Mutual eligibility then admin-weighted ranking with reasons, no score (backend audit, `GET /candidate/recommendations/`). ⏳ Feedback ("not interested") and screens not built |
| C-08 | Interests: send / receive / accept / decline / withdraw / expire, rate limits | P0 | ✅ |
| C-09 | Account deletion request (soft delete + purge workflow), data export | P1 | ✅ Deletion request (Phase 5). ⏳ Purge (D-12), data export |
| C-10 | Individual portal + mobile screens for all of the above | P0 | ✅ Portal. ⏳ Mobile screens not built |

### Phase 3 — Guardian system

> Built 2026-12-04 as P3-01 … P3-10 — see [PHASE_3_REPORT.md](PHASE_3_REPORT.md), including the provisional decisions P3D-1 … P3D-14 awaiting approval.

| ID | Item | P | Status |
|---|---|---|---|
| G-01 | Guardian registration/workspace, add candidate details (private draft) | P0 | ✅ Registration and workspace. ⏳ Private draft **not built** — waits for D-5 |
| G-02 | Candidate invitation (secure token + OTP), review, accept/reject | P0 | ✅ (candidate signs in with password + OTP; token or verified-contact match) |
| G-03 | Granular permission scopes + consent records, field-level enforcement | P0 | ✅ 10 scopes, section-level edit grants, consent ledger |
| G-04 | Guardian search/shortlist/suggest (candidate approval before interest) | P1 | ✅ |
| G-05 | Revocation with immediate effect; family coordination notes | P0 | ✅ |
| G-06 | Mobile (Flutter) guardian and candidate family screens | P1 | ⏳ Not started (APIs ready) |

### Phase 4 — Broker system
| ID | Item | P | Status |
|---|---|---|---|
| B-01 | Broker registration, business details, service areas, document verification, admin approval | P0 | ✅ Registration, details, service areas, admin approve/reject/suspend/reinstate/deactivate. ⏳ Document verification **not built** — waits for D-4 |
| B-02 | Broker subscription gate and client limits (entitlements) | P0 | ✅ Free plan, client/view/suggestion limits, checkout boundary, webhook-only activation. ⏳ Prices (D-2) and real provider (D-6) open |
| B-03 | Client draft → invitation → OTP → review → consent scopes → complete → submit | P0 | ✅ Invitation of an existing candidate account (sign-in with password + OTP), zero scopes on accept, 6 scopes. ⏳ Broker-created client drafts not built (same question as D-5) |
| B-04 | Relationship types (exclusive / non-exclusive / referral) and conflict checks | P0 | ⏳ Not built — waits for D-7. One active broker per candidate (P4D-1) |
| B-05 | Broker search (visibility-respecting, rate-limited, no export) and compare | P0 | ✅ Search as the client within both sides' preferences; daily view cap; no export. Compare not built |
| B-06 | Private suggestions → client approval → interest | P0 | ✅ |
| B-07 | Follow-ups, appointments/calendar, private notes, activity logs | P1 | ✅ Activity logs (broker and candidate views). ⏳ Follow-ups, calendar, notes not built |
| B-08 | Staff accounts and staff permissions (Agency) | P1 | ⏳ Not built (staff accounts are refused by broker routes) |
| B-09 | Public business profile, reports & analytics | P1 | ⏳ Not built (overview counts only) |
| B-10 | Admin broker management and broker-client oversight | P0 | ✅ List, detail, decisions with reasons, subscriptions, activity and audit, candidate reports, plan management |

Phase 4 provisional choices P4D-1 … P4D-16: [PHASE_4_REPORT.md](PHASE_4_REPORT.md) §5.

### Phase 5 — Admin and platform management (resequenced 2026-12-05)

The product owner's Phase 5 prompt asked for the admin and platform management system before matching and communication. Matching and communication (M-01 … M-05) becomes Phase 5B, before billing; later phase numbers are unchanged. Nothing in it was started.

| ID | Item | P | Status |
|---|---|---|---|
| A5-01 | Admin roles with least-privilege permissions, MFA and audit | P0 | ✅ Database role matrix, 27 permission codes, locked super-admin permissions |
| A5-02 | Dashboard with live metrics | P0 | ✅ |
| A5-03 | Profile and photo approval | P0 | ✅ Approve, ask for changes, reject; version-checked |
| A5-04 | Identity verification (private storage, manual review) | P0 | ✅ Manual review, encrypted private storage. ⏳ Provider (D-4), retention purge (D-12) |
| A5-05 | Reports and moderation | P0 | ✅ Reports, take/close, warnings, restrictions, suspensions, lift. ✅ Appeals for moderation actions and profile rejections (backend audit; suspended members cannot appeal in-app) |
| A5-06 | Account management (no impersonation, recovery, deletion requests) | P0 | ✅ ⏳ Data purge after deletion waits for D-12 |
| A5-07 | Platform configuration: settings, maintenance mode, feature switches, history and undo | P0 | ✅ |
| A5-08 | Support cases with internal notes | P0 | ✅ |
| A5-09 | Notification templates, announcements, honest delivery status | P1 | ✅ In-app announcements; email/SMS/push providers not configured |

Phase 5 provisional choices P5D-1 … P5D-15: [PHASE_5_REPORT.md](PHASE_5_REPORT.md) §4.

### Phase 5B — Matching and communication (moved after Phase 5; not started)
| ID | Item | P |
|---|---|---|
| M-01 | Mutual acceptance → `match_connections` + conversation (server-side transaction with all checks) | P0 |
| M-02 | Real-time chat (Channels/WebSocket) + REST fallback, read status | P0 |
| M-03 | Contact-sharing opt-in (both parties) | P0 |
| M-04 | Block (disables connection and chat), report → moderation case → decision → appeal | P0 |
| M-05 | Push/email/SMS notifications with preferences, EN/ML templates | P0 |

### Phase 6 — Billing and payments
| ID | Item | P |
|---|---|---|
| P-01 | Admin-configurable plans, features and limits; plan comparison | P0 |
| P-02 | Checkout via provider abstraction; signed webhooks; idempotency; reconciliation job | P0 |
| P-03 | Subscription lifecycle: activate, renew, past_due, cancel, upgrade/downgrade (proration rules) | P0 |
| P-04 | Invoices (numbered, tax fields), payment history, refunds with reason and audit | P0 |
| P-05 | Usage counters and entitlement enforcement | P0 |

### Phase 7 — Production readiness
| ID | Item | P |
|---|---|---|
| R-01 | Security review against SECURITY.md threat list; dependency and container scanning; external pentest | P0 |
| R-02 | Load testing to NFR targets; query/index tuning | P0 |
| R-03 | AWS infrastructure as code: VPC, RDS, ElastiCache, S3, ECS/Fargate, CloudFront, WAF, Secrets Manager. **Proposed 2026-12-04:** Cloudflare replaces CloudFront and AWS WAF as the edge, and Cloudflare is managed by the same IaC (SD-1, SD-3; SEC-01, SEC-02) | P0 |
| R-04 | Backups, restore drill, monitoring, alerting, incident runbooks | P0 |
| R-05 | Mobile release hardening, store submissions | P0 |
| R-06 | Analytics dashboards (§15 KPIs) | P1 |

### Security workstreams (proposed 2026-12-04)

The security backlog is kept in one place: [SECURITY_BACKLOG.md](SECURITY_BACKLOG.md). It holds 121 tasks in ten workstreams, each with priority, phase, dependencies, acceptance criteria, tests and traceability. It extends R-01 to R-04 and adds controls to Phases 2–6. Nothing above is removed.

| Workstream | Scope | Main phases |
|---|---|---|
| SEC-01 | Cloudflare perimeter: DNS, TLS, WAF, DDoS, per-group rate limits, bots, Access, origin protection | S1, 7 |
| SEC-02 | Network, firewall and cloud foundation: accounts, VPC, security groups, egress, secrets, audit | S1, 7 |
| SEC-03 | Database security: TLS, roles, grants, backups, restore drills, pgaudit, migration safety | S0, S1, 7 |
| SEC-04 | Data classification and protection: register, encryption, logs, export, deletion, consent | S0, 2–5 |
| SEC-05 | Authentication additions: suspicious sign-in, notifications, admin hardening | S0, 2 |
| SEC-06 | Payment security | 6 |
| SEC-07 | API and application security (OWASP API Top 10), CI scanning, penetration test | S0, 2–7 |
| SEC-08 | Guardian and broker access control (five-condition check) | 2–4 |
| SEC-09 | Identity verification documents | 2 |
| SEC-10 | Monitoring, alerting and incident response | S1, 7 |

Security priorities use their own scale (P0 = before any public launch, P1 = before the feature's release, P2 = hardening, P3 = future). See SECURITY_BACKLOG §1.

## 10. Working agreement

- Implementation proceeds phase by phase; each phase ends with a report (what was built, files, migrations, how to run, test results, remaining issues, next phase).
- The application stays runnable after every phase; all schema changes go through migrations.
- Synthetic data only; no secrets in the repository.
- No feature from the specification is removed without approval; no placeholder UI is presented as working.

**Phase 1 implementation started 2026-12-04** per [PHASE_1_IMPLEMENTATION_PLAN.md](PHASE_1_IMPLEMENTATION_PLAN.md).
