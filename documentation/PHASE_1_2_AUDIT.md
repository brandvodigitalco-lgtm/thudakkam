# Phase 1 and Phase 2 — audit, build and test (2026-12-05)

This report answers the product owner's "Phase 1 & Phase 2: Audit, Build, and Test" request. Each requirement was checked against the code and the tests, not against earlier plans. The missing work was then built and tested. Phase 3 and later work was not extended.

Status values:

- ✅ **Implemented and verified**: the code exists and an automated test exercises it.
- 🟡 **Partially implemented**: it works, but part of the requirement or the detailed plan is not built.
- ❌ **Missing**.
- ⛔ **Blocked**: it needs an external service, credentials, infrastructure access or an open product decision.

## 1. What the audit found before this work

| Area | Finding |
|---|---|
| Backend (auth, profiles, preferences, privacy, eligibility, search, interests, shortlist, blocks) | Largely complete and tested (888 tests). |
| Sub-community and rashi preferences and search filters | **Missing**: the profile had the fields, but partner preferences and search did not. |
| Candidate web pages | **Missing**: the portal could show only the profile *status* (and told candidates to edit in the mobile app). There was no web profile editor, photo, preference or privacy page, and no discovery, member profile, shortlist or connections page. The account page still said the profile builder would "open in the next release". |
| Mobile Phase 2 screens | **Missing**: the Flutter app has onboarding, sign-in and account only. |
| Tests | No tests for approval without "looking for", member-profile IDOR, field-level privacy for rashi/sub-community, decline/withdraw rules, shortlist ownership, or Phase 2 Malayalam errors. No end-to-end test of the candidate journey. |

## 2. Fixed during this work

1. **Sub-community and rashi.** Both are now partner preferences and search filters. They are included in the mutual eligibility check and in the cultural block of member cards. Migration `candidates/0004`, additive only.
2. **Bug found by a new test.** Sub-community and rashi preferences were accepted by the API but silently not saved: they were missing from the backend's allow-list (`PREFERENCE_FIELDS`). Fixed.
3. **Candidate self-service portal (EN/ML).** New pages: profile editor, photos, partner preferences, privacy, discovery, member profile, shortlist and connections (§4).
4. **Own-profile API.** Now returns `editable_sections`, `missing_for_submission` and `looking_for_set`, so the editor can show what is missing and why discovery is closed.
5. **Accessibility bug (shared, affects the guardian and broker editors too).** Reference dropdowns in the profile editor (country, religion, community, nakshatra…) were not linked to their labels, so screen readers did not announce them. Fixed by forwarding `id` and `aria-*` in `RefSelect`.
6. **Misleading labels.** The six fields required before submission were labelled "(optional)". They are no longer.
7. **Outdated notices removed.** "Edit in the mobile app" and "opens in the next release".
8. **Tests added.** 12 backend tests (`tests/backend/test_phase2_candidate.py`) and a 45-check end-to-end candidate journey (`tests/e2e/candidate_flow.js`).

## 3. Status table — Phase 1 (foundation)

| Requirement | Status | Evidence |
|---|---|---|
| Separate development, test, staging and production configuration | ✅ | `backend/config/settings/{base,dev,test,staging,prod}.py`; tests run on `test` settings |
| `.env.example` with placeholders only; no secrets in the repository | ✅ | `.env.example` (placeholders; CI builds the stack from it with generated throwaway secrets); `.env` is git-ignored. 🟡 No automated secret scanner runs in CI |
| Database schema with migrations that apply to clean and existing databases, without data loss | ✅ | CI applies all migrations to a clean database. The dev database was migrated in place to `candidates/0004` with no data change. `makemigrations --check` is clean |
| Registration: email + mobile + password, mandatory mobile OTP | ✅ | `test_registration.py`, `web_smoke.js`, `candidate_flow.js` |
| Every login: password + mobile OTP; admins also authenticator (TOTP) | ✅ | `test_login.py`, `test_mfa.py`, all E2E scripts |
| Password hashing; OTP hashed, expiring, attempt-limited, single-use | ✅ | `test_otp.py`, `test_account_security.py` |
| Sessions, logout, sign out of other devices, password recovery | ✅ | `test_sessions.py`, `web_smoke.js` (reset signs out other devices) |
| Rate limiting | ✅ | DRF throttles (`anon`, `user`, `auth` scope); OTP throttles; interest daily limit. 🟡 No dedicated search throttle group (search uses the general per-user limit) |
| Backend role-based access control | ✅ | `test_permissions_audit.py`, `test_admin_roles.py`, role tests in `test_phase2_candidate.py` |
| No passwords, OTPs, MFA secrets or tokens in logs or responses | ✅ | Audit redaction (`core/audit.py`); OTP `dev_code` only with the console SMS provider in development; tests in `test_otp.py` and `test_admin_review.py` |
| Input validation, IDOR and privilege-escalation protection, mass assignment | ✅ | Serializer allow-lists; own-profile routes take no id; `test_*_security.py`; new IDOR and mass-assignment tests |
| Audit logging | ✅ | `core.audit`, immutable models (`test_immutability.py`) |
| Private file storage (photos, identity documents) | ✅ | Files served only through authorised views; storage keys never returned (`test_admin_review.py`) |
| Cloudflare/WAF, firewall, managed database, backups, encryption at rest, monitoring, payment provider | ⛔ | Documented boundaries only (`CLOUD_INFRASTRUCTURE.md`, `DATABASE_SECURITY.md`, `PAYMENT_SECURITY.md`, `SECURITY_BACKLOG.md`). **None of these is configured or verified**: they need infrastructure access and provider accounts |
| EN/ML localisation and language switching | ✅ | `scripts/check_i18n.py` (parity), Malayalam backend messages, ML checks in every E2E script |
| Shared UI components, responsive layouts, loading/empty/error/success states | ✅ | `web/shared/components`; `QueryView` handles loading, empty and error states; toasts show success; 390 px checks in E2E |
| Mobile app foundation (Flutter) | ✅ | Onboarding, sign-in with password + OTP, account; widget tests in CI |

## 4. Status table — Phase 2 (candidate system)

| Requirement | Status | Evidence / notes |
|---|---|---|
| Registration → profile onboarding, save, edit, resume | ✅ Web · ❌ Mobile | `/candidate/profile`: section-by-section editor; each save is immediate, so the candidate resumes where they stopped. `candidate_flow.js`. The detailed plan's seven-step wizard was replaced by one page of sections (same fields, same rules) |
| Profile completion and missing-field guidance | ✅ | Completion bar, `missing_for_submission`, submit disabled until the basics are filled |
| Optional fields not mandatory | ✅ | Only display name, gender, date of birth, marital status, country and city are required to submit. Cultural, horoscope and family fields are optional and labelled so |
| Approval status separate from identity verification | ✅ | Separate pages and statuses; `test_admin_review.py` |
| Unapproved profiles excluded from discovery and profile view | ✅ | `test_unapproved_and_hidden_profiles_cannot_be_opened_by_id`; E2E "discovery closed before approval" |
| Own-profile access only | ✅ | No id in own-profile routes; other roles get 403; mass-assignment test |
| Photos: upload, main photo, delete, moderation | ✅ Web · ❌ Mobile | `/candidate/photos`; EXIF stripped by re-encoding. 🟡 Per-photo visibility and reordering from the detailed plan are not built (one photo-visibility setting covers all photos). ⛔ Malware scanning not configured |
| Privacy controls (profile, photos, cultural, family, contact, interests) | ✅ | `/candidate/privacy`; candidate-only; changes recorded in the consent ledger; field-level test for rashi, sub-community and family. 🟡 "What other members see" preview not built |
| Partner preferences with two-way matching | ✅ | `/candidate/preferences`; `eligibility.py`; `test_candidates_matchmaking.py` |
| "Looking for" required for discovery, not for approval | ✅ | `test_missing_looking_for_does_not_block_submission_or_approval_but_blocks_discovery`; warning on the profile, preferences and discovery pages |
| No fixed gender pairing | ✅ | Matching uses `seeking_genders` on both sides; any combination can be chosen |
| Optional religion, community, sub-community and cultural filters | ✅ | Hard only when listed as "must have"; blank values included by default (D-3); new tests |
| Optional horoscope (nakshatra, rashi) with candidate-controlled visibility | ✅ | Governed by `cultural_visibility`. 🟡 Per-field horoscope visibility and extra horoscope details (dosham, birth time) from the detailed plan are not built |
| Browse, search and filter | ✅ | `/candidate/discover` with age, religion → community → sub-community, nakshatra, rashi, mother tongue, country, marital status, education and city filters. 🟡 Ranked recommendations and "why you see this" (P2-10) not built: results are all mutually eligible members, filtered |
| View profiles according to privacy | ✅ | `/candidate/profiles/{id}`; the backend applies the privacy level; full name, phone, email and exact date of birth are never returned |
| Express interest, receive, accept, decline, withdraw | ✅ | Discovery, profile and interests pages; `test_decline_and_withdraw_rules`; E2E sends and the other member accepts |
| Duplicate and conflicting interests prevented | ✅ | Database constraint, 409 `interest_exists` / `interest_received`; E2E duplicate check |
| Shortlist add/remove | ✅ | `/candidate/shortlist`; owner-only (`test_shortlist_entries_belong_to_their_owner`) |
| Match/interest status and connections | ✅ | `/candidate/interests`, `/candidate/connections` |
| Manage visibility / block | ✅ | Hide profile (privacy), stop new interests, block from a member profile. 🟡 Self-service unblock and a blocked list not built (no API) |
| No contact details or private communication before mutual acceptance | ✅ | No contact field exists in any member response; connections show "chat is not available yet" (also after acceptance, until D-11/D-12 are decided); tests at API and E2E level |
| Profile views / recently viewed (P2-14), not-interested feedback | ❌ | Not built |
| Notifications for Phase 2 events | ✅ | Interest and moderation notifications (`test_notifications.py`) |
| EN/ML for every new page and message | ✅ | 1418 web strings in parity; Malayalam E2E checks; Malayalam API error test |
| Mobile (Flutter) Phase 2 screens (P2-18) | ❌ | Not built. The APIs are ready. Flutter is not installed in this environment, so mobile work cannot be run or verified here; CI runs the existing mobile tests |

## 5. Migrations

| Migration | Change | Status |
|---|---|---|
| `candidates/0004_preference_sub_communities_rashis` | Adds two many-to-many link tables (`partner_preferences.sub_communities`, `partner_preferences.rashis`). Additive: no column is dropped, altered or made NOT NULL, and no data is changed. Reversible by `migrate candidates 0003` (drops only the two new link tables) | Applied to the local development database; applied to a clean database by every test run and by CI |

## 6. Tests

| Suite | Result |
|---|---|
| Backend (pytest, PostgreSQL) | 900 passed (12 new) |
| Ruff lint and format, `makemigrations --check`, i18n parity | clean |
| Web typecheck, lint, unit tests (34), production builds of all four apps | clean |
| `web_smoke.js` | 23/23 |
| `family_flow.js` | 28/28 (the first attempt hit the real daily invitation limit after many runs that day; re-run with the limit raised in the local synthetic database, then restored to 10) |
| `broker_flow.js` | 29/29 |
| `admin_flow.js` | 36/36 |
| `candidate_flow.js` (new) | 45/45 |

## 7. Blockers and open decisions

- **Infrastructure (⛔).** Cloudflare/WAF, firewall rules, managed PostgreSQL with backups and encryption, monitoring and alerting, and production object storage. These need infrastructure access and provider accounts, and have not been configured or verified.
- **External services (⛔).** SMS provider (the console provider is used in development), email delivery in production, malware scanning for uploads, payment provider (D-6), identity-verification provider (D-4).
- **Open product decisions.**
  - D-4: identity documents.
  - D-9: which fields are searchable or visible at each stage. The as-built defaults are documented.
  - D-11: contact sharing. Never enabled.
  - D-12: chat and retention periods.
  - Provisional Phase 2 choices in `PHASE_2_IMPLEMENTATION_PLAN.md` (P2D-*) still await approval.
- **Mobile.** Phase 2 screens need a Flutter environment.

## 8. Acceptance criteria not yet met

1. Mobile Phase 2 screens (P2-18).
2. From the detailed Phase 2 plan:
   - ranked recommendations and "why you see this" (P2-10);
   - profile views and not-interested feedback (P2-14);
   - per-photo visibility and reordering (P2-07);
   - per-field horoscope visibility and extra horoscope details (P2-06/P2-09);
   - privacy preview (P2-09);
   - a self-service blocked list and unblock;
   - a dedicated search rate-limit group (P2-11).
3. All infrastructure and external-service controls in §7: implemented as boundaries and documented, **not active**.
