# THUDAKKAM — Phase 2 Implementation Plan: Individual Matrimony Application

> Status: **Proposed for product-owner approval (2026-12-04).** Development starts with P2-01 after approval.
> Sources: Phase 2 development prompt (2026-12-04), requirements PDF, [PRODUCT_DECISIONS](PRODUCT_DECISIONS.md), [DATABASE_SCHEMA](DATABASE_SCHEMA.md), [API_SPECIFICATION](API_SPECIFICATION.md), [SECURITY_BACKLOG](SECURITY_BACKLOG.md), [DEVELOPMENT_ROADMAP](DEVELOPMENT_ROADMAP.md) §6.
> Scope boundary: no broker system (Phase 4), no guardian delegation (Phase 3), no chat (Phase 5), no payments or premium entitlements (Phase 6).

## 1. Inspection results (verified 2026-12-04, not taken from documents)

### 1.1 What works today

| Area | Verified how | Result |
|---|---|---|
| Backend test suite | `pytest tests/backend` | **302 passed** |
| Web BFF tests | `npm test` (workspaces) | **22 passed** |
| Flutter tests | `flutter test` | **39 passed** |
| Migrations | `showmigrations`, `makemigrations --check` | All applied; **no missing migrations** |
| Web build | `npm run build` (4 apps) | Builds |
| End-to-end | Full stack + `tests/e2e/web_smoke.js` | Every check passed: register (OTP + password), sign-in (password + OTP), email sign-in, wrong-password handling, change password, forgot password, admin MFA, suspend/audit, Malayalam, 390-px layout. An immediate second run was throttled by the auth rate limit (expected protection) |
| Authentication policy (D-15, D-16) | Code + tests | Registration needs full name, email, +91 mobile, password + confirmation, mobile OTP. Every sign-in needs identifier + password + mobile OTP. No OTP-only or password-free path. Admins add TOTP |
| Authorisation foundation | `test_permissions_audit.py`, `test_mfa.py` | Every route declares permissions; admin APIs need MFA |
| Audit and consent | `core.AuditLog`, `core.ConsentRecord` | Insert-only at the application level |
| Reference data | Database counts | 245 countries, 36 Indian states, **14 districts (Kerala only), no cities**, 15 languages, 11 religions, 29 communities, **0 sub-communities**, 27 nakshatras, 12 rashis |
| Notifications | `notifications.services.notify` | In-app records + Celery delivery; email via the configured backend (Mailpit/console in development); push not configured (no FCM project) |

**Conclusion:** the Phase 1 authentication and authorisation that Phase 2 depends on is functional. No change to the approved authentication scope is needed.

### 1.2 What does not exist yet (documented but not built)

| Missing | Notes |
|---|---|
| **All Phase 2 domain models** | The `candidates`, `matchmaking`, `verification` and `moderation` apps exist but are empty (no models, no migrations, no endpoints) |
| Reference lists for professions and education | The schema uses an `occupation` text field and an education `level` enum. Filterable search needs standard lists (§3, P2D-9) |
| City data; districts outside Kerala | Step 1 asks for district and city (P2D-8) |
| Image processing library | Pillow is not installed. It is needed to validate, re-encode and strip EXIF from photos |
| Private media handling in development | No private file storage or signed-URL view; production expects S3 (not provisioned) |
| Malware scanning | Interface not built; scanner choice is SD-9 |
| Admin moderation queue (API + admin dashboard) | Not built |
| Individual portal pages beyond auth and account | Not built (the portal shows no Phase 2 navigation yet, by design) |
| Flutter screens beyond auth and account | Not built |
| Phase 2 security gates (ROADMAP §6.2) and S0 code items | Not built. They need approval of the security design (P2D-2) |

### 1.3 Conflicts and items needing your decision

These are listed in §2. The most important:

1. **Branding:** the Phase 2 prompt says "Deep Purple + Gold". The approved decision D-14 (revised 2026-12-04) is **blue + gold from the supplied logo**. Until you confirm, I will keep blue + gold from the shared brand tokens. Switching later is a token change, not a redesign.
2. **Security design:** the security backlog (2026-12-04) has not been approved yet. Phase 2 needs several of its no-cost code items.

## 2. Decisions requested

Each item has a recommendation. Reply **"approve recommended defaults"** or amend individual items. Nothing below changes an approved decision unless you say so.

| ID | Decision | Recommendation |
|---|---|---|
| **P2D-1** | Brand palette for Phase 2 screens | Keep the approved **blue + gold** (D-14 revised). If you now want deep purple + gold, I'll record it as a D-14 revision and regenerate the tokens |
| **P2D-2** | Approve the no-cost security work Phase 2 depends on (S0 + Phase 2 gates in ROADMAP §6.2) | Approve: log redaction, per-group throttles, field classification registry, actor-aware selectors, serializer allow-lists, encryption key ring, signed URLs, access logging, suspicious sign-in alerts, admin step-up, photo pipeline, IDOR tests, secret scanning in CI. No paid service is involved |
| **P2D-3** | Field visibility defaults and privacy options (D-9) | See §4.4. Members see a limited card; family details and extra photos after an interest; contact details never in Phase 2 except to a mutual connection **and** only if the owner opts in (D-11 plan default) |
| **P2D-4** | Who can browse discovery | Only users whose **own profile is approved** can search or see recommendations. This stops unverified accounts from scraping profiles. Users with draft profiles see a "complete your profile" prompt instead |
| **P2D-5** | Re-review after editing an approved profile | Changes to display name, date of birth, gender or "about" text send the profile back to `in_review` and hide it from discovery until re-approved. Other edits apply immediately. New photos go through photo moderation individually without hiding the profile (ROADMAP §5 default) |
| **P2D-6** | Interest limits and expiry (no premium tiers until Phase 6) | One platform-wide setting: **10 interests per day** per user, expiry after **30 days**, both admin-editable. Premium limits come with Phase 6 (D-2) |
| **P2D-7** | "Who viewed my profile" | Phase 2 builds the user's own **recently viewed** list. The **viewers** list is shown only for viewers who allowed it (setting "Let people see that I viewed them", default **off**). Monetising it waits for Phase 6 |
| **P2D-8** | Location fields | Country (India first) → state (required, from reference data) → district (required where the state has districts in reference data; Kerala today) → city (free text, required). Admins can add districts and cities through the existing reference editor. For residents outside India: country + state/region free text + city |
| **P2D-9** | Profession and education lists | Add an admin-editable **`occupations`** reference table (EN/ML, ~45 seeded categories, grouped) and keep education **levels** as a fixed list (high school … doctorate) plus free-text field of study and institution. Annual income as optional INR ranges |
| **P2D-10** | Gender options and looking-for (D-10) | Admin-configurable list in platform settings, seeded with **Woman** and **Man**. `seeking_genders` is a multi-select from the same list. No fixed pairing anywhere in code |
| **P2D-11** | Identity verification in Phase 2 (D-4 is open) | Build the approved **manual officer review** (no external provider): candidate uploads a document from a configurable list; officer-only 60-s access; purge 90 days after decision (D-12 default). Proposed accepted documents for India: passport, driving licence, voter ID, PAN card. Aadhaar only after legal review. ID verification gives a "verified" badge but is **not required for profile approval** |
| **P2D-12** | Photo rules | Up to **6 photos** per profile; JPEG, PNG or WebP up to 8 MB; re-encoded to JPEG with EXIF and GPS removed. The mobile app converts HEIC to JPEG before upload, so the server does not need HEIC support (a small deviation from SECURITY §2, which listed HEIC). Every photo needs moderator approval before anyone else sees it. A primary photo is **not** required for submission |
| **P2D-13** | Malware scanning in development and staging (SD-9 remains open for production) | Build the scanner interface with a free **ClamAV** adapter (optional docker-compose service). Development and test may run without a scanner; production refuses to start without one |
| **P2D-14** | Blocking in Phase 2 | Build block/unblock now: the prompt forbids interests to blocked users, so blocking must exist. Reporting stays in Phase 5 |
| **P2D-15** | Accepting an interest | Creates a mutual connection. **No conversation or chat** is created until Phase 5 (chat is never enabled before mutual acceptance) |
| **P2D-16** | Display name shown to other members | First name + initial of the last name, generated from the full name. The user can edit it within limits. The full name is visible only to the user, moderators, and (later) mutual connections if D-11 allows |
| **P2D-17** | Pending items from Phase 1 | (a) Confirm the recovery design (SMS code + email code). (b) The lost-mobile process (SD-12) can stay out of Phase 2 unless you want it now |
| **P2D-18** | Account deletion and data export | Build profile **pause/resume** and **profile delete** (hidden at once, purged after 30 days, D-12 default) in Phase 2. Full account deletion and data export finish in Phase 5, when chat data exists (SEC-04.08/.09 schedule) |

## 3. Phase 2 architecture (within the approved design)

### 3.1 Apps and layering

Each domain app follows the existing internal layout (SYSTEM_ARCHITECTURE §3): `models.py`, `services.py` (all state changes), `selectors.py` (all user-facing reads, actor-aware), `serializers.py` (explicit fields per audience), `views.py` / `urls.py`, `permissions.py`, `tasks.py`, `admin_api.py`.

| App | Phase 2 contents |
|---|---|
| `core` | `Occupation` reference ★, gender options setting, field-classification registry (SEC-04.01), throttle groups (SEC-07.05), log redaction filter (SEC-04.04), key-ring encryption (SEC-04.03), private-media signing |
| `candidates` | Profile and sections, photos, privacy settings, lifecycle service, completeness |
| `moderation` | `ModerationDecision` ★ (immutable), profile and photo queues |
| `verification` | Manual identity verification (if P2D-11 is approved) |
| `matchmaking` | Eligibility engine, discovery, search, interests, connections, shortlists, profile views, blocks, ranking weights |
| `notifications` | New templates (EN/ML) for profile and interest events |

### 3.2 Profile lifecycle (enforced only in `candidates.services`)

```mermaid
stateDiagram-v2
  [*] --> draft: create profile
  draft --> submitted: submit (completeness rules met)
  submitted --> in_review: moderator opens / claims
  in_review --> approved: approve
  in_review --> changes_required: request changes (reason)
  in_review --> rejected: reject (reason)
  changes_required --> submitted: resubmit
  approved --> in_review: material edit (P2D-5)
  approved --> paused: user pauses
  paused --> approved: user resumes
  draft --> deleted
  submitted --> deleted
  changes_required --> deleted
  approved --> deleted
  paused --> deleted
  rejected --> deleted
```

- Every transition is a service function. It validates the source state, writes `status_reason_*`, an audit entry (and a `ModerationDecision` for moderator actions), and sends a notification.
- An invalid transition returns `400 invalid_transition`.
- Account suspension (Phase 1) hides the profile everywhere, whatever its status.

### 3.3 Completeness and submission rules

- **Required to submit:**
  - Step 1: display name, date of birth (age ≥ 18), gender, marital status, height, mother tongue, country, state, district (where applicable), city.
  - Step 2: highest education level and employment status.
  - Step 3: family type.
  - Step 7: confirmation.
- **Never required (D-3):** religion, community, sub-community, rashi, nakshatra and horoscope; annual income; siblings; additional preferences; photos (P2D-12). Looking-for (`seeking_genders`) is not required for approval but is required to **appear** in discovery (D-10).
- Completeness percentage counts only fields that are not optional (D-3). A test proves that a profile with every optional field blank can be submitted, approved and discovered.

### 3.4 Eligibility engine (D-10)

`matchmaking.eligibility.eligible_profiles_for(viewer)` returns a queryset. It is used by recommendations, search, profile view and interest send, so no path can bypass it.

1. **Base:**
   - Candidate profile `approved` and not hidden, paused or deleted.
   - Owner account active.
   - Not the viewer.
   - No block in either direction.
   - Candidate has `seeking_genders` set.
2. **Viewer's preferences accept the candidate:**
   - Always hard when set: `seeking_genders`, age range, marital statuses, locations.
   - Hard only if listed in `must_have`: height, education levels, occupations, mother tongue, religions, communities, sub-communities, nakshatras, rashis.
   - A blank candidate field passes an optional cultural filter when that filter's `include_unspecified` is true, which is the default (D-3).
3. **Candidate's preferences accept the viewer:** the same rules in reverse, evaluated in SQL against the viewer's own values.
4. **Search filters** narrow the eligible set further. They can never widen it.
5. **Ranking:** admin-configurable weights (`ranking_weights`) order the eligible set only, using soft preference matches, recency, completeness and verification. A test proves that changing the weights never changes the eligible set.

### 3.5 Privacy and field-level authorisation

The serializer for another person's profile is built from the relationship between viewer and profile, combined with the owner's privacy settings:

| Relationship | Examples |
|---|---|
| none / not eligible | `404` |
| eligible member | Card or detail at member level |
| interest sent or received | Adds the `after_interest` fields |
| mutual connection | Adds the `after_mutual` fields, and contact details only if the owner opted in |

Fields not allowed for the viewer are **absent** from the response (not nulled out). Hiding them in the frontend is not relied on.

### 3.6 Photos and private media

1. Upload (multipart, ≤ 8 MB).
2. Magic-byte check (JPEG/PNG/WebP), then Pillow verification and decompression-bomb limits.
3. Re-encode to JPEG (max 2048 px) plus a 400-px thumbnail; EXIF and GPS removed.
4. Random storage key in **private** storage, then malware scan (P2D-13).
5. `moderation_status=pending`.
6. **URLs:**
   - In development, private files are served only through a signed, 5-minute, `no-store` backend URL.
   - In production, the same interface uses S3 pre-signed URLs (once the bucket is approved).
   - URLs are issued only after the viewer passes the photo-visibility check.

## 4. Phase 2 backlog

Priorities: **P0** = needed for the Phase 2 exit criteria; **P1** = in Phase 2 scope but not exit-blocking; **P2** = nice to have, may move.

Each task lists description, priority, dependencies, database changes, API changes, frontend changes (W = web individual portal, A = admin dashboard, M = Flutter), acceptance criteria and tests. SEC references point to SECURITY_BACKLOG tasks delivered inside the task.

### P2-01 — Individual profile workflow
- **Description:** The profile container and its workflow: create one profile per user (`created_via=self`), a seven-step wizard with save-per-step, a review step, status display, and resuming where the user left off.
- **Priority:** P0 · **Depends on:** Phase 1 auth; P2D-1, P2D-2, P2D-16
- **Database:**
  - `candidate_profiles` (schema §3.3) with `profile_code` (non-sequential, e.g. `TDK` + 7 random characters), `completeness_pct`, status fields, and a CHECK on status values.
  - `core.Occupation` ★ and seed; gender options setting.
  - Field-classification registry entries for every new field (SEC-04.01).
- **API:** `POST /profiles/` (create own draft; 409 if one exists); `GET /profiles/me/` (full own profile, status, completeness, missing-step list, per-step validity); `PATCH /profiles/{id}/` (owner only); `GET /reference/occupations/`, `GET /reference/profile-options/` (genders, marital statuses, education levels, income ranges, family types; localised).
- **Frontend:**
  - W: "My profile" area with stepper, autosave per step, resume, status banner and review page; navigation entries appear only now that the feature works.
  - M: the same stepper.
- **Acceptance:** a newly registered user can create a draft, leave, sign in again and continue at the first incomplete step; the status is always visible; another user cannot read or edit it.
- **Tests:** service and API tests (create, duplicate 409, owner-only update); IDOR tests (other user → 404 on read and write); classification registry test; W component tests and E2E "create draft"; M widget tests.

### P2-02 — Personal information (Step 1)
- **Description:** Full name (from the account; display name generated), date of birth, gender, marital status, height, mother tongue, country, state, district, city.
- **Priority:** P0 · **Depends on:** P2-01; P2D-8, P2D-10, P2D-16
- **Database:** `personal_details` (1:1) with `height_cm`, `mother_tongue_id`, `current_country_id`, `state_id`, `district_id` NULL, `city_name`; plus the schema's other optional columns (diet, etc.). DB CHECK: height 120–230 cm.
- **API:** `PUT /profiles/{id}/personal/`; validation: age ≥ 18 computed server-side (exact DOB stored, never shown to others); location consistency (district belongs to state, state to country); gender in the configured list.
- **Frontend:** W/M Step 1 form with dependent location pickers, height picker (cm, with ft/in display), accessible labels and errors in EN/ML.
- **Acceptance:** under-18 DOB rejected with a clear message; a mismatched district/state is rejected; saving updates completeness.
- **Tests:** validation unit tests (age boundary on the 18th birthday, leap day); location consistency; exact DOB absent from every non-owner serializer (ST-DATA-01).

### P2-03 — Education and profession (Step 2)
- **Description:** Highest education level, education details, profession, employment status, employer, optional annual income.
- **Priority:** P0 · **Depends on:** P2-01; P2D-9
- **Database:**
  - `education_details` (1:N, one `is_highest`; partial unique constraint).
  - `employment_details` (1:N, one `is_current`) with `occupation_id`, `employment_status` (`employed`, `self_employed`, `business`, `not_working`, `student`), `employer_type`, `employer_name` NULL (private by default), `annual_income_range` NULL, `income_currency` (INR).
- **API:** `GET/POST /profiles/{id}/education/`, `PATCH/DELETE …/{eid}/`; the same under `/employment/`.
- **Frontend:** W/M Step 2 with add/edit/remove entries.
- **Acceptance:** only one highest-education and one current-employment entry; income optional and hidden from others by default.
- **Tests:** constraint tests; employer name and income absent for members by default.

### P2-04 — Family information (Step 3)
- **Description:** Family background (text), family type, family values, family location, optional siblings.
- **Priority:** P0 · **Depends on:** P2-01
- **Database:** `family_details` (1:1): `family_type`, `family_values`, `about_family` (family background), `family_country_id` / `family_state_id` / `family_district_id` / `family_city_name` (all NULL), `siblings` jsonb (counts), `father_occupation` / `mother_occupation` NULL.
- **API:** `PUT /profiles/{id}/family/`
- **Frontend:** W/M Step 3.
- **Acceptance:** family details visible to others only according to the family-visibility setting.
- **Tests:** visibility tests per setting.

### P2-05 — Partner preferences (Step 4)
- **Description:** Age range, location, education, profession, marital status, other optional preferences, looking-for; a must-have toggle per optional preference.
- **Priority:** P0 · **Depends on:** P2-01; P2D-10
- **Database:** `partner_preferences` (1:1) per schema §3.3. jsonb arrays for code lists; M2M tables for countries, states and districts, occupations, languages, religions, communities, sub-communities, nakshatras and rashis; `must_have`; `include_unspecified`. DB CHECKs: `18 ≤ age_min ≤ age_max`.
- **API:** `PUT /profiles/{id}/preferences/`; it can be updated at any time and does not trigger re-review.
- **Frontend:** W/M Step 4 with a clear "looking for" selector, an explanation that it is needed to appear in discovery, and must-have switches.
- **Acceptance:** a profile without `seeking_genders` can be approved but never appears in discovery; saving changes discovery immediately.
- **Tests:** validation; eligibility tests (P2-12).

### P2-06 — Optional cultural information (Step 5)
- **Description:** Religion, community, sub-community (or free text), rashi, nakshatra, horoscope details. Everything is optional.
- **Priority:** P0 · **Depends on:** P2-01
- **Database:** cultural columns on `personal_details` (all NULL); `horoscope_details` (1:1, optional row, all columns NULL); `field_visibility` keys for horoscope fields with the D-3 defaults.
- **API:** `PUT /profiles/{id}/horoscope/`, `DELETE /profiles/{id}/horoscope/`; cultural fields in `/personal/`; community must belong to the religion, and sub-community to the community.
- **Frontend:** W/M Step 5, clearly marked "optional", with a "skip this step" action and a clear button.
- **Acceptance:** skipping the step never blocks submission, approval or discovery; blank values pass optional filters with `include_unspecified` (D-3).
- **Tests:** an all-blank cultural profile is submitted, approved and discovered; migration has no NOT NULL on these columns (a test inspects the model fields).

### P2-07 — Photograph management (Step 6)
- **Description:** Upload a profile photo and additional photos, reorder, delete, set primary, per-photo visibility.
- **Priority:** P0 · **Depends on:** P2-01; P2D-12, P2D-13; SEC-07.14, SEC-04.06
- **Database:** `profile_photos` per schema (`storage_key`, `thumbnail_key`, `sha256`, `width`, `height`, `is_primary` partial unique, `visibility`, `moderation_status`, `scan_status`, `sort_order`).
- **API:** `GET/POST /profiles/{id}/photos/` (multipart); `PATCH/DELETE /profiles/{id}/photos/{pid}/`; `POST /profiles/{id}/photos/reorder/`; signed media URLs in responses only (never storage keys).
- **Frontend:**
  - W: upload with preview and progress, drag-to-reorder (plus keyboard-accessible up/down), visibility menu, delete confirmation, moderation badges.
  - M: picker (camera/gallery, JPEG output), the same management actions.
- **Acceptance:** wrong type, oversized or corrupt files are rejected with clear messages; EXIF/GPS is stripped (verified on the stored file); pending or rejected photos are never visible to others; URLs expire.
- **Tests:** ST-IDV-03 style tests for files (polyglot, oversized, bad magic bytes); EXIF test; URL expiry and authorisation; storage keys absent from all responses; photo IDOR (another user cannot list, modify or delete).

### P2-08 — Profile approval workflow
- **Description:** Submission, moderator queue, review, decisions (approve, request changes, reject), status display, re-review on material edits (P2D-5), photo moderation, and optional manual identity verification (P2D-11).
- **Priority:** P0 (verification part P1, subject to D-4) · **Depends on:** P2-01 to P2-07; P2D-5, P2D-11
- **Database:**
  - `moderation_decisions` ★ (immutable).
  - Verification (if approved): `verification_records`, `verification_documents`, `verification_assignments` ★ (DATABASE_SCHEMA §9), with a separate private storage location and encrypted document numbers.
- **API:**
  - `POST /profiles/{id}/submit/`, `POST /profiles/{id}/pause/`, `/resume/`, `DELETE /profiles/{id}/` (P2D-18).
  - Admin: `GET /admin/profiles/queue/`, `GET /admin/profiles/{id}/` (no identity documents), `POST /admin/profiles/{id}/claim/`, `POST /admin/profiles/{id}/decision/` (reason required for changes or rejection), `POST /admin/photos/{id}/decision/`.
  - Verification endpoints per API §2.4 and §2.15 (officer-only, step-up).
- **Frontend:**
  - W/M status banner with reason and "fix and resubmit".
  - A: profile queue with filters, review screen (sections, photos, history), decision dialog with reason codes, photo moderation grid, verification queue (if approved).
- **Acceptance:** only `approved` profiles appear anywhere outside the owner's and moderators' views; every decision has a reason and an audit and moderation record; the user is notified of each decision.
- **Tests:** transition matrix (every allowed and forbidden transition); moderator-only permission tests; MFA required; reasons required; re-review triggers; unapproved, rejected and suspended profiles absent from discovery, search, profile view and interests.

### P2-09 — Profile privacy
- **Description:** User-controlled visibility: who can see the profile, photos, cultural information, family information and contact information, and who can send interests.
- **Priority:** P0 · **Depends on:** P2-02 to P2-07; P2D-3; SEC-04.02, SEC-03.12
- **Database:** `profile_privacy_settings` ★ (1:1):
  - `profile_visibility` (`members`, `hidden`)
  - `photo_visibility` (`members`, `after_interest`, `after_mutual`) as the default for new photos (per-photo override kept)
  - `cultural_visibility` (`members`, `after_interest`, `after_mutual`, `only_me`)
  - `family_visibility` (same options)
  - `contact_visibility` (`nobody`, `mutual_connections`; default `nobody`)
  - `interest_permission` (`all_eligible`, `verified_only`, `nobody`)
  - `show_my_visits` (default false, P2D-7)
  - Horoscope per-field `field_visibility` kept (D-3).
  - Changes are recorded in the consent ledger (`grantee_type=platform`, scopes = settings).
- **API:** `GET/PATCH /profiles/{id}/privacy/` (owner only). Enforcement is in serializers and selectors (§3.5), not in the client.
- **Frontend:** W/M privacy page in plain language, with a preview of "what other members see".
- **Acceptance:** each setting changes what the API returns to a second test user immediately; hidden profiles are excluded from discovery; contact details are never returned in Phase 2 except to a mutual connection when the owner opted in.
- **Tests:** a matrix of setting × relationship (none, eligible, interest, mutual, blocked) asserting the response keys; unauthorised contact access tests.

### P2-10 — Candidate discovery
- **Description:** Recommended profiles (ranked, mutually eligible), newly approved profiles, profile detail view (records a view), "why you see this" explanation, not-interested feedback.
- **Priority:** P0 (feedback P1) · **Depends on:** P2-12, P2-09; P2D-4
- **Database:** `ranking_weights` ★ (versioned, admin-editable); `match_feedback` ★ (hide / not interested). No score cache in Phase 2 (eligibility and ranking computed in SQL); add `match_scores` only if load tests need it.
- **API:** `GET /matches/recommended/`, `GET /matches/new/`, `GET /profiles/{code}/` (visibility-filtered; 404 if not eligible), `GET /profiles/{code}/compatibility/` (which of each side's preferences match; no prediction), `POST /matches/feedback/`. Admin: `GET/POST /admin/ranking-weights/` (super admin; audited; cannot change eligibility).
- **Frontend:** W/M discovery home with cards, pagination or infinite scroll, profile detail page, empty states ("complete your profile", "set looking-for", "no matches yet").
- **Acceptance:** a viewer only ever sees mutually eligible, approved profiles; hidden-by-feedback profiles disappear; admin weights reorder results without changing membership.
- **Tests:** eligibility bypass tests (direct profile-code access to an ineligible profile → 404); weights invariance test; pagination caps.

### P2-11 — Search and filters
- **Description:** Advanced search with age, location, education, profession, marital status, height, mother tongue and optional religion, community, sub-community, nakshatra and rashi filters (with "include profiles that didn't say"); saved filter state in the client; profile-code lookup.
- **Priority:** P0 · **Depends on:** P2-12
- **Database:** indexes on searched columns (partial on approved profiles); `(gender, date_of_birth)`; location FKs.
- **API:** `GET /search/profiles/` (basic), `POST /search/advanced/`. Every filter is validated by a serializer, ordering comes from an allow-list, results are intersected with eligibility, page size is capped. Rate limit: `profile_search` group (SEC-07.05).
- **Frontend:** W filter panel (sheet on mobile widths), chips, clear-all, results; M filter screen.
- **Acceptance:** filters only narrow the eligible set; optional cultural filters include blanks unless the user unticks "include unspecified".
- **Tests:** filter correctness; injection and fuzz tests on parameters (ST-DB-06); throttle test.

### P2-12 — Matching eligibility
- **Description:** The D-10 engine (§3.4), shared by every discovery, search, profile view and interest path.
- **Priority:** P0 · **Depends on:** P2-02 to P2-06
- **Database:** none beyond the profile tables; supporting indexes.
- **API:** internal service; exposed only through discovery, search and interest validation.
- **Frontend:** none (explanations shown in P2-10).
- **Acceptance:** both sides' hard preferences are honoured; no fixed gender pairing; a blank optional field passes when `include_unspecified` is true; a missing `seeking_genders` excludes the profile from discovery but not from approval.
- **Tests:** an exhaustive parametrised matrix (age bounds, gender sets including asymmetric preferences, marital status, location, must-have toggles, blank cultural fields with and without `include_unspecified`); a property test that `A sees B ⇔ B sees A` when neither applies extra search filters; tests that no code path filters on gender alone.

### P2-13 — Interest management
- **Description:** Send, receive, accept, decline, withdraw, expire; sent and received lists; mutual connections; block and unblock (P2D-14).
- **Priority:** P0 · **Depends on:** P2-12, P2-09; P2D-6, P2D-14, P2D-15
- **Database:** `interest_requests` (status `pending` per the prompt, mapped from the schema's `sent`: the stored value will be `pending`, and DATABASE_SCHEMA will be updated); partial unique index on one pending interest per ordered pair; CHECK from ≠ to; `match_connections` ★; `blocked_users`. Celery beat job to expire interests.
- **API:** `POST /interests/`, `GET /interests/sent/`, `/interests/received/?status=`, `GET /interests/{id}/`, `POST /interests/{id}/respond/`, `/withdraw/`, `GET /connections/`, `GET/POST /blocks/`, `DELETE /blocks/{id}/`. Each send re-checks:
  - not own profile, and not a duplicate;
  - the recipient's `interest_permission`;
  - neither side blocked, suspended, unapproved or ineligible;
  - daily limit.
- **Frontend:** W/M "Send interest" with an optional short message; interests inbox with sent and received tabs; accept and decline; withdraw; connections list; block from the profile page.
- **Acceptance:** every forbidden case returns a stable error code; a duplicate pending interest returns 409; accepting creates exactly one connection; an interest pending in both directions is resolved by accepting (no duplicate connection); a block withdraws pending interests and ends the connection.
- **Tests:** state-transition tests; concurrency test (simultaneous accept and withdraw; row locking); "unauthorised interest manipulation" tests (non-recipient accepts, non-sender withdraws, accept after expiry); daily limit; expiry job with frozen time.

### P2-14 — Shortlist and profile views
- **Description:** Add or remove from shortlist, view the shortlist, recently viewed profiles, profile view history with privacy (P2D-7).
- **Priority:** P0 (viewers list P1) · **Depends on:** P2-10; P2D-7
- **Database:** `shortlists` (unique pair); `profile_views` (deduplicated per viewer, profile and day; retained 90 days; purge job).
- **API:** `GET/POST /shortlists/`, `DELETE /shortlists/{id}/`; `GET /profile-views/recent/`; `GET /profile-views/viewers/` (only viewers with `show_my_visits=true` who are still eligible).
- **Frontend:** W/M shortlist page, heart or bookmark action on cards, recently viewed list, viewers list.
- **Acceptance:** shortlisted or viewed profiles that become ineligible, hidden or blocked disappear from the lists; no other user (and no future broker or guardian) can read someone's view history.
- **Tests:** IDOR on shortlist entries; viewers privacy; purge job.

### P2-15 — Notifications
- **Description:** In-app (and email, through the existing backend) notifications for: profile submitted, approved, changes requested, rejected, verification needs more information, interest received, accepted, declined, expiring. Also a notification centre with read/unread state.
- **Priority:** P0 · **Depends on:** P2-08, P2-13
- **Database:** none (existing `notifications` and `notification_preferences`).
- **API:** existing notification endpoints, plus new templates (EN/ML). Push stays off until FCM is approved (Phase 1 open item).
- **Frontend:** W/M notification bell with unread count, list, mark-read, deep links.
- **Acceptance:** each event creates exactly one notification in the user's language.
- **Tests:** one test per event; i18n parity.

### P2-16 — Security testing and Phase 2 security gates
- **Description:** Deliver and test the security controls Phase 2 depends on (P2D-2): SEC-04.04 log redaction, SEC-07.05 throttle groups, SEC-04.01 classification, SEC-03.12 selectors, SEC-04.02 serializers, SEC-04.03 key ring, SEC-04.06 signed URLs, SEC-04.07 access logging, SEC-05.02 suspicious sign-in, SEC-05.03 out-of-band notifications, SEC-05.05 admin step-up, SEC-07.02 IDOR matrix, SEC-07.03 mass assignment, SEC-07.12 secret scanning, SEC-07.14 photo pipeline, SEC-09.* (if P2D-11 is approved).
- **Priority:** P0 · **Depends on:** each feature task
- **Database:** `known_devices` ★ and `user_sessions` columns (DATABASE_SCHEMA §9).
- **API:** `step_up_required` for sensitive actions; throttle responses with `Retry-After`.
- **Frontend:** W/M handle `429` and `step_up_required` gracefully.
- **Acceptance:** every test listed below passes in CI.
- **Tests (the prompt's required list):**
  - unauthorised profile access;
  - IDOR (profiles, sections, photos, interests, shortlists, views, connections, blocks, verification);
  - profile photo exposure (pending, rejected or restricted photos; expired URLs; storage keys);
  - unauthorised contact access;
  - unauthorised profile modification (other user, mass assignment of status, verification or owner fields);
  - matching eligibility bypass (direct code access, search filter tampering, interest to ineligible);
  - unauthorised interest manipulation;
  - log redaction;
  - throttles.

### P2-17 — English and Malayalam localisation
- **Description:** Every new string in EN and ML across the backend (`.po`, notification templates, reference data names), web JSON and mobile ARB; localised reference lists; Malayalam digits and dates handled through Intl.
- **Priority:** P0 · **Depends on:** all UI tasks
- **Database:** `name_ml` on `Occupation` (other reference tables already have it).
- **API:** `Accept-Language` respected (existing).
- **Frontend:** W/M strings; long Malayalam strings checked for layout.
- **Acceptance:** `scripts/check_i18n.py` passes; E2E runs key flows in Malayalam.
- **Tests:** parity script; E2E Malayalam pass; screenshots at 390 px, 768 px and 1280 px.
- **Note:** Malayalam text is machine-assisted and needs **native-speaker review** before launch (Phase 1 open item 6).

### P2-18 — Mobile application integration
- **Description:** Flutter screens for P2-01 to P2-15 using the existing layers (repositories → view models → screens), Riverpod and go_router, with tabs added only as features land.
- **Priority:** P0 · **Depends on:** the matching backend tasks
- **Database / API:** none beyond the above.
- **Frontend:** M bottom navigation: Discover, Search, Interests, Shortlist, Profile; profile wizard; photo picker (JPEG output); privacy; notifications.
- **Acceptance:** the same flows as web work against the real API, fake backend in tests.
- **Tests:** widget tests per screen and view model; repository tests with the fake backend; physical-device testing remains an open item (no devices in this environment).

## 5. Milestones (each one runnable, tested, committed and reported)

| # | Milestone | Tasks | Demo at the end |
|---|---|---|---|
| M2.1 | Profile core | P2-01 to P2-06, reference data, S0 basics (redaction, throttle groups, classification) | Register → create profile → complete steps 1–5 → review page (web + mobile) |
| M2.2 | Photos | P2-07, private media, scanner interface | Upload, reorder, delete, visibility; EXIF stripped |
| M2.3 | Approval | P2-08 (+ admin dashboard queue), P2-15 (profile events) | Submit → moderator approves / requests changes → user notified |
| M2.4 | Privacy | P2-09 | Second user sees exactly what settings allow |
| M2.5 | Discovery | P2-12, P2-10, P2-11 | Mutually eligible recommendations and search |
| M2.6 | Interests and lists | P2-13, P2-14, P2-15 (interest events) | Send → accept → connection; shortlist; recently viewed; block |
| M2.7 | Verification (if P2D-11 approved), mobile completion | P2-08 verification part, P2-18 | Officer reviews a synthetic document |
| M2.8 | Hardening and report | P2-16 full suite, P2-17 review, E2E extension, docs, PHASE_2_REPORT | All exit criteria demonstrated |

After each milestone: tests green (backend, web, mobile), migrations applied on a fresh database and on the existing development database, E2E updated, documentation updated, commit pushed, and a short completion report.

## 6. Exit criteria → evidence

| # | Criterion (Phase 2 prompt) | Evidence |
|---|---|---|
| 1 | New user can register and authenticate | Existing Phase 1 tests + E2E (kept green) |
| 2 | Create and update profile | P2-01 to P2-06 tests + E2E |
| 3 | Upload and manage photos securely | P2-07 tests + security tests |
| 4 | Submit profile for approval | P2-08 tests + E2E |
| 5 | Admin approval controls visibility | P2-08 visibility tests |
| 6 | Search eligible profiles | P2-11 tests + E2E |
| 7 | Matching respects both sides' preferences | P2-12 matrix and property tests |
| 8 | Send and receive interests | P2-13 tests + E2E |
| 9 | Accept or decline interests | P2-13 tests + E2E |
| 10 | Manage shortlists | P2-14 tests + E2E |
| 11 | Privacy enforced by backend | P2-09 matrix tests |
| 12 | English and Malayalam throughout | P2-17 parity + E2E in ML |
| 13 | Automated tests pass | CI (all 5 jobs) |
| 14 | Security tests pass | P2-16 suite |
| 15 | Migrations run successfully | CI `migrate` on a fresh DB + `makemigrations --check`; applied to the dev DB with existing data |
| 16 | Phase 1 still works | Phase 1 suites + E2E unchanged and green |

## 7. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Two-way eligibility queries get slow as data grows | Indexed columns, partial indexes on approved profiles, query-plan checks in tests; a score cache only if needed (R-02 load tests) |
| Phase 2 is large (5–6 weeks in the roadmap) | Eight milestones, each shippable; review after each |
| Malayalam quality | Native-speaker review before launch |
| Location data gaps outside Kerala | Free-text city, admin-editable districts (P2D-8) |
| Production storage and scanning need paid AWS services | The development implementation sits behind interfaces; production configuration waits for SD-1 to SD-9 approval |
| Legal texts not ready | Not a Phase 2 blocker; required before real users (Phase 1 open item 3) |
