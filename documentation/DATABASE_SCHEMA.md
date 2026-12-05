# THUDAKKAM — Database Schema (PostgreSQL)

> Status: **Updated for approved decisions D-1, D-3, D-10, D-15, D-16 (2026-12-01)** · Source: PDF §10 + Master Prompt table list + [PRODUCT_DECISIONS.md](PRODUCT_DECISIONS.md).
> Tables marked ★ are additions not in the master prompt list, needed to implement specified behaviour (approval requested).
> **2026-12-04:** security additions are proposed in §9 (pending approval; see [DATABASE_SECURITY](DATABASE_SECURITY.md) and [SECURITY_BACKLOG](SECURITY_BACKLOG.md)). No migration has been written for them.

## 1. Conventions

- **Primary keys:** `uuid` (v4, generated in app) for every table. Internal-only high-volume tables (`messages`, `profile_views`, `audit_logs`) also use UUID for uniformity and safe exposure.
- **Timestamps:** `created_at`, `updated_at` as `timestamptz`, stored in UTC.
- **Status fields:** `varchar` with Django `TextChoices` + DB `CHECK` constraint; transitions enforced in service layer (see §5).
- **Soft delete:** `deleted_at timestamptz NULL` where retention policy requires; a separate audited purge job hard-deletes after the retention period.
- **Phone/email (D-1, D-15):** both mandatory for every account. Phone stored normalised E.164 and validated against `platform_settings.auth.allowed_phone_regions` (`["IN"]` at launch, so +91 only); email validated and stored lower-cased. Both unique among non-purged accounts.
- **Money (D-1):** always `amount numeric(12,2)` + `currency char(3)` (ISO 4217); never a bare number. Launch currency INR; other currencies need no schema change.
- **Optional profile data (D-3):** every religion, community, sub-community and horoscope column is `NULL`-able, has no default value that implies a choice, and is excluded from submission validation, completeness scoring and approval rules (see §8).
- **Public identifiers:** candidate profiles expose a non-sequential `profile_code` (e.g. `TDK7Q4M2X`); internal UUIDs of users, storage keys, phone numbers and emails are never in public profile APIs.
- **Immutable tables:** `consent_records`, `audit_logs`, `webhook_events`, `moderation_decisions` — insert-only (enforced in model `save()`/`delete()` and by revoking UPDATE/DELETE from the app DB role in production).
- **Owner app** shown per table (Django app).

## 2. Entity-relationship overview

### 2.1 Identity, candidate and delegated access
```mermaid
erDiagram
  users ||--o{ user_roles : has
  roles ||--o{ user_roles : grants
  users ||--o{ otp_verifications : requests
  users ||--o{ device_tokens : registers
  users ||--o{ mfa_devices : has
  users ||--o| candidate_profiles : owns
  candidate_profiles ||--|| personal_details : has
  candidate_profiles ||--o{ education_details : has
  candidate_profiles ||--o{ employment_details : has
  candidate_profiles ||--|| family_details : has
  candidate_profiles ||--|| partner_preferences : has
  candidate_profiles ||--o| horoscope_details : "has (D-3)"
  candidate_profiles ||--o{ profile_photos : has
  candidate_profiles ||--o{ verification_records : has
  verification_records ||--o{ verification_documents : contains
  candidate_profiles ||--o{ candidate_guardians : "delegates to"
  users ||--o{ candidate_guardians : "is guardian"
  candidate_guardians ||--o{ guardian_permissions : scopes
  guardian_invitations }o--|| candidate_profiles : for
  candidate_profiles ||--o{ consent_records : records
```

### 2.2 Brokers
```mermaid
erDiagram
  brokers ||--o{ broker_staff : employs
  users ||--o{ broker_staff : "is staff"
  users ||--o| brokers : owns
  brokers ||--o{ broker_service_areas : serves
  brokers ||--o{ broker_clients : manages
  candidate_profiles ||--o{ broker_clients : "is client"
  broker_clients ||--o{ broker_client_permissions : scopes
  broker_clients ||--o{ broker_invitations : invites
  broker_clients ||--o{ broker_match_suggestions : receives
  broker_clients ||--o{ broker_followups : has
  broker_clients ||--o{ broker_appointments : has
  broker_clients ||--o{ broker_notes : has
  brokers ||--o{ broker_activity_logs : logs
  brokers ||--o{ verification_records : verifies
```

### 2.3 Matching, chat, billing, trust
```mermaid
erDiagram
  candidate_profiles ||--o{ interest_requests : sends
  candidate_profiles ||--o{ interest_requests : receives
  interest_requests ||--o| match_connections : "creates on accept"
  match_connections ||--|| conversations : opens
  conversations ||--o{ conversation_participants : has
  conversations ||--o{ messages : contains
  conversations ||--o{ contact_sharing_permissions : has
  candidate_profiles ||--o{ shortlists : saves
  candidate_profiles ||--o{ profile_views : views
  candidate_profiles ||--o{ blocked_users : blocks
  candidate_profiles ||--o{ match_scores : scored
  subscription_plans ||--o{ subscription_features : defines
  subscription_plans ||--o{ subscriptions : "subscribed via"
  subscriptions ||--o{ payment_transactions : paid_by
  subscriptions ||--o{ usage_counters : meters
  payment_transactions ||--o| invoices : produces
  payment_transactions ||--o{ refunds : refunded_by
  users ||--o{ notifications : receives
  users ||--o{ user_reports : files
  user_reports }o--o| moderation_cases : grouped_into
  moderation_cases ||--o{ moderation_decisions : decided_by
```

## 3. Tables by domain

Types: `uuid`, `text`, `varchar(n)`, `int`, `numeric(12,2)`, `bool`, `date`, `timestamptz`, `jsonb`. FK = foreign key. All tables have `id uuid PK`, `created_at`, `updated_at` unless noted.

### 3.1 Identity & access — `authentication`

**users**
| Column | Type | Notes |
|---|---|---|
| phone | varchar(20) NOT NULL | E.164; +91 at launch (D-1); unique (partial, not purged) |
| phone_verified_at | timestamptz NOT NULL | set at account creation — accounts exist only after mobile OTP (D-15) |
| email | varchar(254) NOT NULL | mandatory (D-15); lower-cased; unique index on `lower(email)` (partial, not purged) |
| email_verified_at | timestamptz NULL | populated when email OTP is enabled later (D-15) |
| password | varchar(128) NOT NULL | Argon2id hash. **Mandatory (D-16, final):** set at registration; every sign-in needs this password **and** a mobile OTP. Accounts created before 2026-12-04 in development without a password cannot sign in until they use account recovery |
| country_of_residence_id | FK countries NULL | market/currency defaults |
| full_name | varchar(150) | account holder's name |
| preferred_language | varchar(5) | `en` / `ml` |
| status | varchar(20) | `active`, `suspended`, `deactivated`, `deleted` |
| is_adult_confirmed_at | timestamptz | 18+ attestation |
| terms_version_accepted | varchar(20) | |
| last_login_at, last_login_ip | | |
| failed_login_count, locked_until | int, timestamptz NULL | brute-force protection: wrong passwords and wrong sign-in codes both count; lockout length from `auth.lockout_minutes` |
| deleted_at | timestamptz NULL | |

Indexes: `phone` unique partial; `email` unique partial; `status`.

**roles** — `code` varchar unique (`candidate`, `guardian`, `broker_owner`, `broker_staff`, `moderator`, `verification_officer`, `finance_admin`, `support_admin`, `super_admin`), `name_en`, `name_ml`, `is_privileged bool` (privileged ⇒ MFA required).

**user_roles** — `user_id` FK, `role_id` FK, `granted_by` FK users NULL, `granted_at`, `revoked_at NULL`. Unique `(user_id, role_id)` where `revoked_at IS NULL`.

**otp_verifications** — `channel` (`sms`; `email` used for account recovery now and for email verification when enabled, D-15), `destination` (E.164 phone or lower-cased email), `user_id` FK NULL, `purpose` (`register`, `login`, `step_up`, `password_reset` implemented; `phone_change`, `email_verify`, `guardian_invite`, `broker_invite` later), `code_hash` (HMAC-SHA256 with server secret), `expires_at` (5 min), `attempts` int (max 5), `consumed_at NULL`, `resend_available_at`, `ip`, `device_fingerprint`. Index `(destination, purpose, created_at desc)`. Every sign-in consumes a `login` OTP, which the server issues only after a correct password (D-16). Account recovery consumes one `password_reset` OTP per channel (SMS **and** email). Migration `authentication/0004` added `password_reset`.

**device_tokens** — `user_id` FK, `platform` (`android`, `ios`, `web`), `token` unique, `app_version`, `last_seen_at`, `revoked_at NULL`.

**mfa_devices** ★ — `user_id` FK, `type` (`totp`), `secret_encrypted` (app-level encryption, KMS key), `confirmed_at`, `last_used_at`. Needed for admin MFA.

Token blacklist tables come from SimpleJWT (`token_blacklist_outstandingtoken`, `token_blacklist_blacklistedtoken`) for refresh rotation.

### 3.2 Reference data, consent, audit, CMS — `core` ★ (proposed app)

**countries** — `iso2` unique, `name_en`, `name_ml`, `dial_code`, `default_currency` char(3), `is_active`. Seeded with all countries; India first in ordering for launch (D-1).
**locations** — `country_id` FK, `parent_id` FK self NULL (state → district → city), `type`, `name_en`, `name_ml`, `is_active`. Index `(country_id, parent_id)`.
**languages** — `code` unique, `name_en`, `name_ml`.
**religions** — `code` unique, `name_en`, `name_ml`, `sort_order`, `is_active`.
**communities** — `religion_id` FK NULL, `code`, `name_en`, `name_ml`, `is_active`. Unique `(religion_id, code)`.
**sub_communities** (D-3) — `community_id` FK, `code`, `name_en`, `name_ml`, `is_active`, `sort_order`. Unique `(community_id, code)`. Admin-editable.
**nakshatras** (D-3) — `code` unique, `number` (1–27), `name_en`, `name_ml`. Seeded with the 27 stars.
**rashis** (D-3) — `code` unique, `number` (1–12), `name_en`, `name_ml`. Seeded with the 12 signs.

**consent_records** (immutable)
| Column | Type | Notes |
|---|---|---|
| candidate_profile_id | FK | whose data |
| actor_user_id | FK users | who performed the action (usually the candidate) |
| grantee_type | varchar | `guardian`, `broker`, `platform`, `contact_share` |
| grantee_id | uuid | candidate_guardians.id / broker_clients.id / conversation id |
| action | varchar | `granted`, `modified`, `revoked`, `expired`, `declined` |
| scopes | jsonb | list of scope codes after the change |
| policy_version | varchar(20) | consent text version shown |
| ip, user_agent | | where lawful |
| occurred_at | timestamptz | |

Index `(candidate_profile_id, occurred_at)`, `(grantee_type, grantee_id)`.

**audit_logs** (immutable) — `actor_user_id` FK NULL (system), `actor_role`, `action` (e.g. `profile.approve`), `target_type`, `target_id`, `reason_code`, `reason_text`, `before` jsonb (redacted), `after` jsonb (redacted), `ip`, `user_agent`, `request_id`, `occurred_at`. Indexes `(target_type, target_id)`, `(actor_user_id, occurred_at)`, `(action, occurred_at)`.

**cms_pages** ★ — `slug`, `locale`, `title`, `body` (sanitised rich text), `status` (`draft`,`published`), `version`, `published_at`. Unique `(slug, locale, version)`.
**translation_strings** ★ — `namespace`, `key`, `value_en`, `value_ml`, `updated_by`. Unique `(namespace, key)`.
**platform_settings** ★ — `key` unique, `value` jsonb, `description`, `updated_by`. (Interest expiry days, rate limits, retention days, ranking toggles…)

### 3.3 Candidate — `candidates`

**candidate_profiles**
| Column | Type | Notes |
|---|---|---|
| owner_user_id | FK users NULL, unique | NULL ⇒ unclaimed draft (guardian/broker-created), never discoverable |
| created_by_user_id | FK users | |
| created_via | varchar | `self`, `guardian`, `broker` |
| profile_code | varchar(12) unique | public identifier |
| display_name | varchar(100) | e.g. first name + initial |
| gender | varchar(20) | self-described from configurable list; **no hardcoded pairing** — matching uses `partner_preferences.seeking_genders` (D-10) |
| date_of_birth | date | must be ≥ 18 years; validated in service and DB check on submit |
| marital_status | varchar | `never_married`, `divorced`, `widowed`, `awaiting_divorce`, `annulled` |
| about | text | moderated |
| status | varchar | `draft`, `submitted`, `in_review`, `changes_required`, `approved`, `rejected`, `paused`, `deleted` |
| status_reason_code / status_reason_text | | from admin decision |
| visibility | varchar | `members`, `premium_only`, `hidden` |
| completeness_pct | smallint | recalculated by service |
| verification_level | varchar | `none`, `phone`, `id_verified` |
| last_active_at | timestamptz | |
| submitted_at, approved_at, deleted_at | timestamptz NULL | |

Indexes: `(status, visibility)` partial where approved; `(gender, date_of_birth)`; `last_active_at`.

**personal_details** (1:1) — `height_cm`, `weight_kg NULL`, `body_type NULL`, `complexion NULL` (optional; flagged sensitive), `diet` (`veg`, `non_veg`, `eggetarian`, `vegan`), `smoking`, `drinking`, `disability_status NULL` (optional, private by default), `mother_tongue_id` FK languages, `languages_spoken` M2M languages, `religion_id` FK **NULL**, `community_id` FK **NULL**, `sub_community_id` FK **NULL** (D-3), `sub_community_other` varchar(100) **NULL** (D-3), `nationality_country_id` FK, `current_country_id` FK, `current_location_id` FK, `native_location_id` FK NULL, `residency_status NULL`, `field_visibility` jsonb (per-field `members`/`after_interest`/`after_mutual`/`private`).

**education_details** (1:N) — `level` (`high_school`…`doctorate`), `field_of_study`, `institution`, `year_completed NULL`, `is_highest bool`.

**employment_details** (1:N) — `occupation`, `employer_type` (`private`, `government`, `business`, `self_employed`, `not_working`), `employer_name NULL` (private by default), `annual_income_range NULL` + `income_currency`, `work_country_id` FK, `is_current bool`.

**family_details** (1:1) — `family_type`, `family_values`, `father_occupation`, `mother_occupation`, `siblings` jsonb (counts married/unmarried), `family_location_id` FK NULL, `about_family` text.

**partner_preferences** (1:1, D-10) — every column nullable/empty = "no preference".
| Column | Notes |
|---|---|
| `seeking_genders` jsonb | explicit "looking for" selection; required before the profile appears in discovery/recommendations (not for approval) |
| `age_min`, `age_max` | both ≥ 18, `age_min ≤ age_max` (CHECK) |
| `height_min_cm`, `height_max_cm` | |
| `marital_statuses` jsonb | |
| `countries`, `locations` M2M | |
| `education_levels`, `occupations`, `diet` jsonb | |
| `languages` M2M | |
| `religions`, `communities`, `sub_communities` M2M | optional (D-3) |
| `nakshatras`, `rashis` M2M | optional (D-3) |
| `must_have` jsonb | list of preference keys treated as **hard filters**. Age, `seeking_genders`, marital status and location are hard whenever set; others only if listed |
| `include_unspecified` jsonb | per optional filter, whether profiles that left that field blank are still included; default **true** for religion/community/sub-community/horoscope filters (D-3) |
| `about_partner` text | |
| `updated_at` | change invalidates cached `match_scores` |

**horoscope_details** ★ (1:1, D-3 approved) — the row itself is optional; **every column is NULL-able**: `nakshatra_id` FK nakshatras, `rashi_id` FK rashis, `dosham_status` (`yes`, `no`, `partial`, `dont_know`), `dosham_notes` varchar(200), `birth_time` time, `birth_place` varchar(120), `horoscope_document_key` (private photo/PDF of horoscope, optional). Visibility per field through `personal_details.field_visibility` keys `nakshatra`, `rashi`, `dosham`, `birth_time`, `birth_place`, `horoscope_document` (defaults: `members`, `members`, `after_interest`, `private`, `private`, `after_mutual`). Used only as optional filters/soft ranking signals — no compatibility calculation.

**profile_photos** — `candidate_profile_id` FK, `storage_key` (private bucket), `thumbnail_key`, `content_type`, `size_bytes`, `width`, `height`, `sha256`, `is_primary bool`, `visibility` (`members`, `after_interest`, `after_mutual`), `moderation_status` (`pending`, `approved`, `rejected`), `scan_status` (`pending`, `clean`, `infected`, `error`), `sort_order`. Partial unique: one `is_primary` per profile.

### 3.4 Media & verification — `verification`

> **As built in Phase 5:** the identity verification tables are `verification_cases` and `verification_documents`, described in §10. The design below is the original plan; the parts not built (broker business verification, providers, expiry) wait for D-4.

**verification_records**
| Column | Type | Notes |
|---|---|---|
| subject_type | varchar | `candidate`, `broker` |
| candidate_profile_id | FK NULL | exactly one of candidate/broker set (CHECK) |
| broker_id | FK NULL | |
| verification_type | varchar | `identity`, `business` |
| status | varchar | `not_started`, `draft`, `submitted`, `in_review`, `more_info_required`, `approved`, `rejected`, `expired`, `reverification_required` |
| provider | varchar | `manual` or provider code |
| provider_reference | varchar NULL | |
| assigned_to_user_id | FK NULL | verification officer |
| decision_reason_code / text | | |
| decided_at, expires_at | timestamptz NULL | |

**verification_documents** — `verification_record_id` FK, `document_type` (`passport`, `national_id`, `emirates_id`, `driving_licence`, `selfie`, `trade_licence`, `business_registration`, `other`), `storage_key` (identity-docs bucket), `sha256`, `content_type`, `size_bytes`, `scan_status`, `purge_after` (retention), `purged_at NULL`. **Never exposed to brokers/guardians**; access only by assigned verification officer via 60-second signed URL, each access audit-logged.

### 3.5 Guardian — `guardians`

> **As built (Phase 3, 2026-12-04, migration `guardians.0001_initial`).** Supersedes the earlier draft of this section. Provisional values are listed in [PHASE_3_REPORT.md](PHASE_3_REPORT.md) §5 (P3D).

**guardian_profiles** — `user_id` 1:1, `city`, `country_id` FK NULL, `about`. Created on first use of the guardian workspace.

**guardian_invitations** — `guardian_id` FK users, `channel` (`phone`, `email`), `contact_hash` (HMAC-SHA256 with a key derived from `SECRET_KEY`; the raw number or email is **never stored**), `contact_masked`, `relationship_type`, `message` (≤300), `token_hash` (SHA-256 of a 256-bit random token; rotated on resend), `status` (`pending`, `accepted`, `rejected`, `cancelled`, `expired`), `expires_at`, `last_sent_at`, `resend_count`, `responded_at`, `responded_by_id` FK NULL. Partial unique: one pending invitation per `(guardian, contact_hash)`.

**candidate_guardians** — `candidate_profile_id` FK, `guardian_id` FK users, `invitation_id` FK NULL, `relationship_type` (`father`, `mother`, `legal_guardian`, `other`), `status` (`active`, `revoked` = ended by the candidate, `left` = ended by the guardian), `linked_at`, `ended_at`, `ended_by_id`. Partial unique: one active link per `(candidate_profile, guardian)`. A new invitation creates a new row; ended rows are kept for history.

**guardian_permissions** — one row per grant: `relationship_id` FK, `scope` (§4), `fields` jsonb (section list, `edit_profile` only), `granted_by_id`, `granted_at`, `revoked_at NULL`, `revoked_by_id`. Partial unique: one unrevoked row per `(relationship, scope)`. A change of sections revokes the old row and inserts a new one, so the table is the permission history.

**profile_change_suggestions** — `relationship_id`, `candidate_profile_id`, `suggested_by_id`, `area` (`profile`, `preferences`), `changes` jsonb, `note`, `base_version`, `status` (`pending`, `accepted`, `rejected`, `withdrawn`, `conflict`), `decided_at`.

**guardian_match_suggestions** — `relationship_id`, `candidate_profile_id`, `suggested_profile_id`, `suggested_by_id`, `note`, `status` (`pending`, `approved`, `dismissed`, `withdrawn`, `unavailable`), `interest_id` FK NULL (set on approval), `decided_at`. Partial unique pending `(candidate_profile, suggested_profile)`.

**family_notes** — `candidate_profile_id`, `author_id`, `about_profile_id` NULL, `body` (≤1000).

**guardian_activity** (immutable, `ImmutableModel`) — `relationship_id`, `candidate_profile_id`, `actor_id`, `action`, `target_type`, `target_id`, `details` jsonb. Shown to the candidate (SEC-08.06).

Consent: accepting an invitation writes a `consent_records` row with scopes `["relationship"]` (no data access); every grant, change and revocation writes another row (`grantee_type=guardian`).

**Related minimum-Phase-2 tables (as built):** `candidate_profiles` (sections stored as columns — P3D-6 — plus `version` for optimistic locking), `partner_preferences` (+7 M2M link tables: countries, religions, communities, sub-communities, mother tongues, nakshatras, rashis — the last two added by `candidates/0004`, additive), `profile_privacy_settings`, `profile_photos` (`uploaded_by_id`, `moderation_status`, one main photo per profile), `profile_changes` (immutable history of every field change with `actor_role` and `suggestion_id`), and in `matchmaking`: `interest_requests` (statuses incl. `awaiting_candidate` and `discarded` for guardian-prepared interests; `source`, `initiated_by_id`, `approved_by_id`; partial unique open pair), `match_connections` (ordered pair), `shortlists` (`added_by_id`), `blocked_users`.

### 3.6 Broker — `brokers`

> **As built (Phase 4, 2026-12-05, migration `brokers.0001_initial`).** The tables below the line ("Original design") are kept for the parts not built yet: staff (B-08), follow-ups, appointments and notes (B-07), relationship types and exclusivity (B-04, waiting for D-7), public profile (B-09). Provisional values are in [PHASE_4_REPORT.md](PHASE_4_REPORT.md) §5 (P4D).

**broker_profiles** — `user_id` 1:1 (the `broker_owner` account; registration, password and mobile OTP are the existing D-16 flow), `business_name` (optional), `service_areas` jsonb (place names, max 10), `languages` M2M `core.Language`, `office_address`, `about`, `status` (`pending`, `approved`, `rejected`, `suspended`, `deactivated`), `submitted_at`, `decided_at`, `decided_by_id`, `decision_reason` (shown to the broker; never candidate data). Index `(status, submitted_at)` for the review queue. Only `approved` brokers can use any broker feature; the check runs on every request.

**broker_invitations** — `broker_id` FK users, `client_label` (the broker's own name for the client), `channel` (`phone`, `email`), `contact_hash` (HMAC, same key as guardian invitations; the raw contact is **never stored**), `contact_masked`, `token_hash` (SHA-256 of a 256-bit token, rotated on resend), `message`, `status` (`pending`, `accepted`, `declined`, `expired`, `revoked`), `expires_at`, `last_sent_at`, `resend_count`, `responded_at`, `responded_by_id`. Partial unique: one pending invitation per `(broker, contact_hash)`.

**broker_clients** — `candidate_profile_id` FK, `broker_id` FK users, `invitation_id` 1:1 NULL, `client_label`, `status` (`active`, `revoked` = ended by the candidate, `ended` = ended by the broker, `closed` = ended by an admin), `linked_at`, `ended_at`, `ended_by_id`. Partial unique: one active link per `(candidate_profile, broker)`. Index `(broker, status)`.

**broker_permissions** — one row per grant: `client_id` FK, `scope` (§4), `fields` jsonb (sections, `edit_profile` only), `granted_at`, `granted_by_id`, `revoked_at NULL`, `revoked_by_id`. Partial unique: one unrevoked row per `(client, scope)`; the table is the grant history.

**broker_match_suggestions** — `client_id`, `candidate_profile_id`, `suggested_profile_id`, `broker_id`, `note`, `status` (`saved` = private to the broker, `shared`, `approved`, `dismissed`, `removed`, `unavailable`), `shared_at`, `decided_at`, `interest_id` FK NULL. Partial unique: one open (`saved`/`shared`) suggestion per `(client, suggested_profile)`.

**broker_profile_views** — `broker_id`, `profile_id`, `viewed_on` date. Unique `(broker, profile, viewed_on)`; counts distinct profiles per day for the plan's anti-scraping cap (SEC-08.04).

**broker_activity** (immutable) — `candidate_profile_id`, `client_id`, `actor_id`, `action` (`profile.edited`, `match.saved`, `match.shared`, `match.removed`, `interest.submitted`), `target_type`, `target_id`, `details` jsonb (field names or profile codes only). Shown to the candidate and to investigating admins.

**broker_reports** — `reporter_id`, `broker_id`, `client_id` NULL, `reason` (`misrepresentation`, `harassment`, `privacy`, `payment_demand`, `unauthorised_action`, `other`), `details`, `status` (`open`, `reviewing`, `actioned`, `dismissed`), `admin_note`, `resolved_by_id`, `resolved_at`. A candidate can report only a broker who invited or was linked to them.

Consent: accepting an invitation writes a `consent_records` row (`grantee_type=broker`, scopes `["relationship"]`); every grant, change and revocation writes another row. Changes to `candidate_profiles` by a broker are recorded in `profile_changes` with `actor_role = broker`; interests a broker submits have `interest_requests.source = broker_submitted` and the broker as `initiated_by_id` (migrations `candidates.0002`, `matchmaking.0002`).

#### Original design (not built yet)

**brokers** — `owner_user_id` FK unique, `business_name`, `slug` unique, `contact_person`, `business_phone`, `business_email`, `office_address`, `office_location_id` FK, `website`, `social_links` jsonb, `experience_years`, `languages` M2M, `communities_served` M2M (optional), `bio` text, `status` (`draft`, `submitted`, `in_review`, `approved`, `rejected`, `suspended`), `status_reason_*`, `approved_at`, `is_public_profile bool`.

**broker_staff** — `broker_id` FK, `user_id` FK, `role` (`manager`, `matchmaker`, `assistant`), `permissions` jsonb, `status` (`invited`, `active`, `disabled`), `assigned_client_scope` (`all`, `assigned_only`). Unique `(broker_id, user_id)`.

**broker_service_areas** — `broker_id` FK, `country_id` FK, `location_id` FK NULL.

**broker_clients** — `broker_id` FK, `candidate_profile_id` FK, `relationship_type` (`exclusive`, `non_exclusive`, `referral`), `status` (`invited`, `pending_candidate`, `active`, `revoked`, `expired`, `archived`), `assigned_staff_id` FK NULL, `starts_at`, `expires_at NULL`, `consented_at NULL`, `revoked_at NULL`. Partial unique: one active `exclusive` relationship per candidate (CHECK via partial unique index on `candidate_profile_id` where `relationship_type='exclusive' AND status='active'`).

**broker_client_permissions** — `broker_client_id` FK, `scope`, `fields` jsonb NULL, `granted_at`, `revoked_at NULL`.

**broker_invitations** — `broker_client_id` FK, `invitee_phone`, `token_hash`, `expires_at`, `status`, `responded_at`.

**broker_match_suggestions** — `broker_id` FK, `broker_client_id` FK, `suggested_profile_id` FK candidate_profiles, `message`, `status` (`suggested`, `viewed`, `client_accepted`, `client_declined`, `interest_sent`, `mutual`, `expired`), `interest_request_id` FK NULL. Unique open `(broker_client_id, suggested_profile_id)`.

**broker_followups** — `broker_id`, `broker_client_id`, `assigned_to` FK broker_staff NULL, `due_at`, `title`, `status` (`open`, `done`, `cancelled`), `completed_at`.

**broker_appointments** — `broker_id`, `broker_client_id`, `starts_at`, `ends_at`, `location_text`, `mode` (`in_person`, `phone`, `video`), `status`, `notes`.

**broker_notes** — `broker_id`, `broker_client_id`, `author_user_id`, `body` (broker-private; never shown to candidate or other brokers).

**broker_activity_logs** — `broker_id`, `actor_user_id`, `action`, `target_type`, `target_id`, `metadata` jsonb, `occurred_at`. Feeds broker activity screen and abuse detection (search velocity).

### 3.7 Matchmaking — `matchmaking`

**interest_requests** — `from_profile_id` FK, `to_profile_id` FK, `initiated_by_user_id` FK (candidate, or guardian with scope), `source` (`direct`, `recommendation`, `guardian_suggestion`, `broker_suggestion`), `message` NULL, `status` (`sent`, `accepted`, `declined`, `withdrawn`, `expired`), `responded_at`, `expires_at`. Partial unique: one open interest per ordered pair where `status='sent'`. CHECK `from_profile_id <> to_profile_id`.

**match_connections** ★ — `profile_a_id`, `profile_b_id` (stored ordered: a < b), `interest_request_id` FK unique, `status` (`active`, `blocked`, `ended`), `ended_by` NULL, `ended_at`. Unique `(profile_a_id, profile_b_id)` where active. Required: the master prompt says "create a mutual connection"; PDF Appendix A defines its status model.

**shortlists** — `owner_profile_id`, `profile_id`, `added_by_user_id` (candidate or guardian), `note`. Unique `(owner_profile_id, profile_id)`.

**profile_views** — `viewer_profile_id`, `viewed_profile_id`, `viewed_at`. Index `(viewer_profile_id, viewed_at desc)` for "recently viewed"; retained 90 days.

**match_scores** — `profile_id`, `candidate_id`, `score` numeric(5,2), `reasons` jsonb (explanation keys), `weights_version`, `computed_at`. Unique `(profile_id, candidate_id)`. Cache table, recomputed by Celery.

**blocked_users** — `blocker_profile_id`, `blocked_profile_id`, `reason NULL`. Unique pair. Checked symmetrically.

**match_feedback** ★ — `profile_id`, `target_profile_id`, `feedback` (`not_interested`, `good_match`, `hide`), feeds ranking.

**ranking_weights** ★ — `version`, `weights` jsonb, `is_active`, `created_by`. Admin-configurable; satisfies "configurable ranking weights".

### 3.8 Chat — `messaging`

> **As built (Phase 7, 2026-12-05, migration `messaging.0001_initial`).**
>
> **conversations** — `connection_id` FK → `match_connections`, **unique**, `ON DELETE PROTECT`; `status` (`active`, `locked`), `last_message_at NULL`, `locked_at NULL`. Created when an interest is accepted; locked (never deleted) on block, suspension or an ended connection.
>
> **conversation_participants** — `conversation_id`, `profile_id` → `candidate_profiles`, `last_read_at NULL`. Unique `(conversation_id, profile_id)`. No `muted` column yet.
>
> **messages** — `conversation_id`, `sender_profile_id`, `body_encrypted` (Fernet with `FIELD_ENCRYPTION_KEY`; plain text is never stored), `client_id uuid NULL` (unique per sender when set; makes a retried send idempotent), `created_at`. Index `message_history_idx (conversation_id, created_at)`. Text only: no `type`, no media, no `deleted_at` — deletion and retention wait for D-12.
>
> **contact_sharing_permissions** — not built (D-11 open).

**conversations** — `match_connection_id` FK unique, `status` (`active`, `locked`), `last_message_at`.
**conversation_participants** — `conversation_id`, `profile_id`, `last_read_at`, `muted bool`. Unique pair.
**messages** — `conversation_id`, `sender_profile_id`, `body` text (max 2,000 chars, sanitised), `type` (`text`, `system`), `created_at`, `deleted_at`. Index `(conversation_id, created_at)`. (Media messages: post-MVP.)
**contact_sharing_permissions** — `conversation_id`, `profile_id` (who shares), `shares` jsonb (`phone`, `email`), `granted_at`, `revoked_at`. Contact revealed only when **both** participants have an active grant (D-11).

### 3.9 Billing — `subscriptions`, `payments`

> **As built (Phase 4, 2026-12-05, migrations `subscriptions.0001`, `subscriptions.0002_seed_broker_plans`, `payments.0001`).** A smaller, provider-neutral version of the design below, enough for broker plans. Invoices, refunds, tax and individual plans remain Phase 6.
>
> **plans** — `code` unique, `audience` (`broker`, `individual`), `name_en/ml`, `description_en/ml`, `is_free`, `is_active`, `sort_order`, limits `max_clients`, `daily_profile_views`, `monthly_suggestions` (NULL = unlimited). Partial unique: one active free plan per audience.
>
> **plan_prices** — `plan_id`, `period_months` (1–36), `amount` (> 0, CHECK), `currency`, `market`, `is_active`. Partial unique: one active price per `(plan, period, currency, market)`. Prices are never edited: a new price deactivates the previous one.
>
> **subscriptions** — `user_id`, `plan_id`, `price_id` NULL, `status` (`pending`, `active`, `cancelled`, `expired`, `failed`), `started_at`, `current_period_end`, `cancel_at_period_end`, `ended_at`, `end_reason`. Partial unique: one `active` subscription per user. Expiry is applied when read; with no active paid subscription the free plan applies.
>
> **payment_orders** — `user_id`, `subscription_id`, `price_id`, `amount`, `currency`, `status` (`created`, `pending`, `paid`, `failed`, `cancelled`), `provider`, `provider_order_id` unique, `failure_code`, `paid_at`.
>
> **payment_events** — `provider`, `event_id`, `event_type`, `order_id` NULL, `body_sha256`, `outcome` (`activated`, `failed`, `amount_mismatch`, `duplicate`, …). Unique `(provider, event_id)` ⇒ idempotent webhooks. The body itself is not stored.
>
> Seed (`0002`, reversible): `broker_free` **active** (2 clients, 50 profile views a day, 20 suggestions a month — provisional, P4D-2); `broker_starter` (20 clients), `broker_professional` (100), `broker_agency` (500) **inactive with no prices** until D-2 and D-6 are decided.

> **As built (Phase 6, 2026-12-05, migrations `subscriptions.0003_phase6_billing`, `subscriptions.0004_seed_individual_plans`, `payments.0002_phase6_billing`, `authentication.0007_billing_permissions`; all reversible and tested by migrate → reverse → re-apply).** Extends the Phase 4 tables; no table was dropped.
>
> **plans** + `is_archived` (archived plans are never sold or re-activated), individual limits `daily_interests`, `max_shortlist` (NULL = unlimited) and the flag `advanced_search`. Features are read through `subscriptions/entitlements.py` (one registry for both audiences).
>
> **plan_prices** + `is_placeholder` (development prices; sold only through the sandbox provider and labelled "Test price" to members).
>
> **subscriptions** — `status` adds `scheduled`, `past_due`, `refunded`; new `source` (`payment`, `admin_grant`), `scheduled_for`, `grace_until`, `renewal_reminder_sent_at`. Partial uniques: one current subscription (`active` or `past_due`) per user and one `scheduled` per user.
>
> **payment_orders** — `status` adds `expired`, `review`, `partially_refunded`, `refunded`; new `kind` (`new`, `renewal`, `change`), `subtotal`, `tax_amount`, `tax_mode`, `tax_rate_bp` (snapshot of the setting at checkout), `provider_payment_id`, `idempotency_key` (unique per user when set), `expires_at` (indexed), `review_reason`, `refunded_amount` (CHECK ≤ `amount`). Existing rows were back-filled with `subtotal = amount`.
>
> **invoices** (new, immutable model) — `number` unique (`{prefix}-{FY}-{000001}`, e.g. `TDK-2026-27-000001`), `order_id` one-to-one, `user_id`, `issued_at`, plan snapshot (`plan_code`, `plan_name_en/ml`, `period_months`, `period_start/end`), `currency`, `subtotal`, `tax_mode`, `tax_label`, `tax_rate_bp`, `tax_amount`, `total`, `billed_to` (member name only), `seller` (name, address, tax id from settings), `provider`, `provider_reference`. Issued only when a verified payment activates a plan.
>
> **invoice_counters** (new) — `series` unique (prefix + financial year), `last_number`; incremented under `SELECT … FOR UPDATE`, so numbers have no gaps or duplicates.
>
> **refunds** (new) — `order_id`, `amount` (> 0), `currency`, `status` (`processing`, `succeeded`, `failed`), `reason_code`, `reason_text`, `requested_by`, `idempotency_key` unique, `provider_refund_id` unique, `failure_code`, `processed_at`. Partial unique: one `processing` refund per order.
>
> Seed `0004` (reversible; the reverse refuses if subscriptions use the plans): `individual_free` **active** — `daily_interests` copied from the existing `interests.daily_limit` setting (else 10), shortlist unlimited, advanced search on, so member behaviour does not change; `individual_premium` **inactive, no price** (provisional 30 interests a day) until D-2. Development prices are added only by `seed_dev_data` and are flagged `is_placeholder`.

#### Original design

**subscription_plans** — `code`, `market` char(2) (ISO country, `IN` at launch), `audience` (`individual`, `broker`), `name_en`, `name_ml`, `description_en/ml`, `price` numeric(12,2), `currency` char(3), `billing_interval` (`month`, `quarter`, `year`), `interval_count`, `trial_days`, `tax_inclusive` bool, `is_active`, `sort_order`, `provider_price_ids` jsonb. Unique `(code, market, billing_interval, interval_count)`. **D-1 (final):** INR / `IN` plans are active at launch; AED / `AE` plans may exist but keep `is_active = false`, and checkout refuses inactive plans, until the UAE launch is enabled (Phase 6).
Seed (illustrative, admin-editable, final prices = D-2):
| Code | Market | Price | Notes |
|---|---|---|---|
| individual_free | IN | ₹0 | |
| individual_premium | IN | ₹299 / 1 month · ₹799 / 3 months · ₹1,499 / 12 months | PDF cover graphic |
| broker_starter | IN | ₹1,999 / month | client limit per §13 (20) |
| broker_professional | IN | ₹4,999 / month | 100 clients |
| broker_agency | IN | ₹9,999 / month | 500 clients, 5 staff |
| individual_premium, broker_* | AE | AED 29 / 49 / 99 / 249 | seeded **inactive** for future UAE launch |

**subscription_features** — `plan_id` FK, `feature_code` (`max_active_clients`, `max_staff`, `interests_per_day`, `advanced_filters`, `profile_highlight`…), `limit_value int NULL` (NULL = unlimited), `enabled bool`. Unique `(plan_id, feature_code)`.

**subscriptions** — `subscriber_type` (`user`, `broker`), `user_id` FK NULL, `broker_id` FK NULL (CHECK exactly one), `plan_id` FK, `status` (`pending`, `active`, `past_due`, `cancelled`, `expired`, `refunded`), `current_period_start`, `current_period_end`, `cancel_at_period_end bool`, `provider`, `provider_subscription_id`, `scheduled_plan_id` NULL (downgrade at period end). Partial unique: one `active`/`past_due` subscription per subscriber.

**usage_counters** ★ — `subscription_id` FK, `feature_code`, `period_start`, `used int`. Unique `(subscription_id, feature_code, period_start)`. Needed for usage limits.

**payment_transactions** — `subscription_id` FK, `payer_user_id` FK, `provider`, `provider_payment_id` unique per provider, `amount`, `currency`, `status` (`pending`, `succeeded`, `failed`, `refunded`, `partially_refunded`, `disputed`), `failure_code`, `raw_status`, `paid_at`.

**invoices** — `invoice_number` unique (sequential per financial year, e.g. `TDK-2026-27-000123`), `transaction_id` FK unique, `billed_to` jsonb (name, email, address, state snapshot), `seller_tax_registration` (GSTIN at launch), `buyer_tax_registration NULL`, `place_of_supply NULL`, `tax_type` (`gst` now; `vat` later), `tax_breakdown` jsonb (e.g. CGST/SGST or IGST lines), `subtotal`, `tax_amount`, `total`, `currency`, `pdf_storage_key`, `issued_at`. Generic tax fields avoid schema changes for UAE VAT (D-1).

**refunds** — `transaction_id` FK, `amount`, `reason_code`, `reason_text`, `requested_by`, `approved_by`, `status` (`requested`, `approved`, `processing`, `succeeded`, `failed`, `rejected`), `provider_refund_id`.

**webhook_events** (immutable) — `provider`, `event_id`, `event_type`, `signature_valid bool`, `payload` jsonb, `received_at`, `processed_at NULL`, `processing_error NULL`, `attempts`. Unique `(provider, event_id)` ⇒ idempotency.

### 3.10 Trust & operations — `notifications`, `moderation`

> **Notifications as built (Phase 7, 2026-12-05, migration `notifications.0003_phase7_categories_delivery`).**
>
> **notifications** — adds `category` (one of 11, derived from `type`), `dedupe_key NULL` with unique constraint `uniq_notification_dedupe (user_id, dedupe_key)`, `show_in_app bool` (false when the member switched the in-app channel off for that category), index `notif_inbox_idx (user_id, show_in_app, created_at desc)`. `channels_sent`, `failed_channels` and `last_error_code` remain as a summary of the attempts below.
>
> **notification_preferences** — column `type` renamed to `category`; unique `(user_id, category)`. Locked channels of essential categories are enforced in code, not stored.
>
> **notification_delivery_attempts** ★ — `notification_id`, `channel` (`email`, `sms`, `push`), `provider`, `status` (`sending`, `sent`, `delivered`, `simulated`, `skipped`, `failed`), `error_code` (reason or exception class; never content or contact details), `provider_ref`, `attempt`, `finished_at`. Partial unique constraint `one_send_per_channel (notification_id, channel)` where status is `sending`, `sent`, `delivered` or `simulated`, so a retry cannot send twice. Index `delivery_stats_idx (created_at, channel, status)`.
>
> **announcements** — adds `status` (`scheduled`, `published`, `cancelled`), `publish_at NULL`, `published_at NULL`, index `announcement_due_idx (status, publish_at)`. Recipients get a normal notification with `dedupe_key = "announcement:<id>"`, so a repeated publish creates no duplicates.
>
> Retention of notifications, delivery attempts and messages is D-12 (open).

> **As built in Phase 5:** reports and moderation use `reports` and `moderation_actions`, support uses `support_cases` and `support_messages` (§10). `moderation_cases`, `moderation_decisions` and appeals below are the original plan and are not built.

**notifications** — `user_id`, `type`, `title_key`, `body_key`, `params` jsonb, `data` jsonb (deep link), `channels_sent` jsonb, `read_at NULL`. Rendered in the user's language from template keys. Index `(user_id, read_at, created_at desc)`.

**notification_preferences** — `user_id`, `type`, `push bool`, `email bool`, `sms bool`, `in_app bool` (always true for security notices). Unique `(user_id, type)`.

**user_reports** — `reporter_user_id`, `target_type` (`profile`, `message`, `broker`, `photo`), `target_id`, `reason_code` (`fake`, `harassment`, `inappropriate`, `scam`, `underage`, `other`), `details`, `status` (`open`, `triaged`, `actioned`, `dismissed`), `moderation_case_id` FK NULL.

**moderation_cases** — `subject_type`, `subject_id`, `severity` (`low`, `medium`, `high`, `critical`), `status` (`open`, `in_review`, `escalated`, `actioned`, `closed`, `appealed`), `assigned_to` FK NULL, `sla_due_at`, `queue` (`profile_review`, `photo_review`, `trust_safety`, `broker_review`).

**moderation_decisions** ★ (immutable) — `case_id` FK NULL, `target_type`, `target_id`, `decided_by`, `action` (`approve`, `reject`, `request_info`, `suspend`, `reactivate`, `escalate`, `warn`, `no_action`), `reason_code`, `reason_text`, `decided_at`. Required so every admin decision has a reason and history (separate from the generic audit log, queryable for appeals).

## 4. Permission scopes (guardian & broker)

> **Guardian scopes as built (Phase 3).** Accepting an invitation grants **none** of them; the candidate grants each one, per guardian. Broker scopes (Phase 4) are listed after this table and reuse the same delegation check, plus a sixth condition: the broker profile must be approved.

| Scope code | Allows (guardian) | Requires | Notes |
|---|---|---|---|
| `view_profile` | Read the full profile and all photos (incl. pending) | — | Never credentials, contact details or privacy settings |
| `edit_profile` | Edit the sections listed in `fields` (any of personal, religion, location, education_career, about, family, horoscope) | `view_profile` | Identity (name, gender, DOB, marital status) is never directly editable — suggestions only (P3D-4) |
| `manage_photos` | Upload photos (pending moderation); delete own uploads | `view_profile` | |
| `manage_preferences` | Edit partner preferences | — | |
| `search_matches` | Search as the candidate within the candidate's preferences and mutual eligibility | — | Can never widen the candidate's preferences |
| `manage_shortlist` | Add to / remove from the shared shortlist | `search_matches` | |
| `suggest_matches` | Suggest profiles; candidate approves (→ interest from the candidate) or dismisses | `search_matches` | |
| `send_interest` | **Prepare** an interest that waits for candidate approval | `search_matches` | P3D-3: nothing is sent until the candidate approves |
| `view_interest_status` | Status metadata of interests | — | No conversations, no contact details, no accept/decline |
| `coordinate_family` | Read/write shared family notes | — | |

**Broker scopes as built (Phase 4).** Accepting a broker invitation also grants none; the default is least privilege.

| Scope code | Allows (broker) | Requires | Notes |
|---|---|---|---|
| `view_profile` | Read the profile (no photos) | — | Never credentials, privacy settings or conversations |
| `edit_profile` | Edit the sections listed in `fields` | `view_profile` | Identity sections are candidate-only (`candidate_only`) |
| `view_contact_details` | See the candidate's mobile number and email | `view_profile` | Separate grant from viewing the profile |
| `suggest_matches` | Search as the candidate (both sides' preferences and privacy), save and share suggestions | — | Searches count towards the plan's daily view cap |
| `send_interest` | Submit an interest on the candidate's behalf, marked `broker_submitted` | `suggest_matches` | The recipient still accepts or declines; chat needs mutual acceptance |
| `view_interest_status` | Status metadata of the candidate's interests | — | No conversations, contact details or accept/decline |

Candidate-only (no scope exists, so no grant can enable them): accept/decline interests, privacy settings, consent decisions, credentials and sign-in settings, verification, account deletion, contact sharing, private conversations, identity documents.

## 5. Status models and allowed transitions

| Object | Transitions (enforced in services) |
|---|---|
| Candidate profile | draft→submitted; submitted→in_review; in_review→approved / changes_required / rejected; changes_required→submitted; approved→paused / in_review (on material edit) ; paused→approved; any→deleted |
| Verification | not_started→draft→submitted→in_review→approved / rejected / more_info_required; more_info_required→submitted; approved→expired / reverification_required →submitted |
| Broker | draft→submitted→in_review→approved / rejected; approved↔suspended; rejected→submitted (resubmission) |
| Broker-client | invited→pending_candidate→active; active→revoked / expired / archived; pending_candidate→archived (declined) |
| Guardian link | pending_candidate→active→revoked / expired |
| Interest | sent→accepted / declined / withdrawn / expired |
| Match connection | active→blocked / ended |
| Subscription | pending→active→past_due→active / cancelled / expired; active→cancelled / refunded |
| Moderation case | open→in_review→actioned / escalated / closed; actioned→appealed→in_review |

## 6. Field visibility defaults (proposed, D-9)

| Visible to logged-in members (search results) | After interest sent/received | After mutual acceptance | Never public |
|---|---|---|---|
| profile_code, display name, age, height, marital status, city/country, education level, occupation, mother tongue, religion/community/sub-community and nakshatra/rashi (**only if filled in and visibility allows**, D-3), primary photo (if `members`) | additional photos (`after_interest`), family details, income range | photos marked `after_mutual`, chat | phone, email, exact DOB, birth time/place (unless user chooses), employer name (unless chosen), identity documents, verification evidence, internal IDs, storage keys |

## 7. Migrations policy

- Django migrations only; each phase's migrations reviewed for locking impact before production.
- Destructive changes use expand → migrate data → contract across releases; never drop columns in the same release that stops writing them.
- Data migrations are reversible or have a documented backup/restore step.
- **Proposed security additions (SEC-03.03, SEC-03.04, SEC-03.09; DATABASE_SECURITY §4, §5, §8):**
  - Migrations run as a separate owner role in a one-off task; the application role cannot run DDL.
  - An idempotent grants script runs after each migration and revokes `UPDATE`, `DELETE` and `TRUNCATE` on `audit_logs` and `consent_records` from the application role.
  - CI fails on unmarked destructive operations.
  - Production deploys take a snapshot before migrating.

## 8. Optional-field and matching rules (D-3, D-10)

1. **Nullable by design:** `personal_details.religion_id`, `community_id`, `sub_community_id`, `sub_community_other`, the whole `horoscope_details` row and each of its columns, and every `partner_preferences` column are NULL-able. Migrations must never add a `NOT NULL` constraint or a non-null default to these.
2. **Never required:** registration, profile submission (`candidates.services.submit_profile`), completeness scoring and admin approval ignore these fields. A test enforces that a profile with all of them blank can be submitted and approved.
3. **Visibility:** each optional field has a key in `field_visibility`; the user can set it to `private` at any time.
4. **Mutual eligibility (D-10):** for viewer A and candidate B, B is eligible for A iff `hard(A.preferences) ⊨ B` **and** `hard(B.preferences) ⊨ A`. A blank field on the candidate satisfies a hard preference on that field only when the preference's `include_unspecified` is true.
5. **No platform override:** `ranking_weights` and `platform_settings.matching.*` change ordering, recommendation volume and freshness only; they can never widen or narrow a user's hard eligibility.
6. **No hardcoded pairing:** no code path derives eligibility from `gender` alone; only from `seeking_genders` on both sides.

## 9. Security additions (proposed 2026-12-04, pending approval)

These support the security backlog. They follow the conventions in §1. Each one lands with the phase that needs it, through a reviewed migration. None changes an approved product rule.

| Table / change | Purpose | Columns (summary) | Phase | Task |
|---|---|---|---|---|
| **known_devices** ★ | Suspicious sign-in detection | `user_id` FK, `fingerprint_hash` (keyed HMAC of the device fingerprint), `first_seen_at`, `last_seen_at`, `last_country` char(2), `last_ip_network` (e.g. /24 prefix, not the full IP), `user_agent_family`. Unique `(user_id, fingerprint_hash)` | 2 | SEC-05.02 |
| **user_sessions** (change) | Flag new-device sessions in the session list | add `is_new_device` bool, `country` char(2) NULL | 2 | SEC-05.02 |
| **checkout_orders** ★ | Server-side order with the expected amount, created before checkout | `user_id` / `broker_id` (CHECK exactly one), `plan_id` FK, `expected_amount` numeric(12,2), `currency` char(3), `provider`, `provider_order_id` unique per provider, `idempotency_key` unique, `status` (`pending`, `paid`, `failed`, `expired`, `review`), `expires_at`, `transaction_id` FK NULL | 6 | SEC-06.03, SEC-06.05 |
| **webhook_events** (change) | Keep idempotency without storing unneeded personal data | replace `payload` jsonb with `payload_redacted` jsonb (allow-listed fields only) and `payload_sha256`. **This changes the approved design and needs approval** | 6 | SEC-06.09 |
| **refunds** (change) | Dual control above a threshold (SD-14) | add `second_approved_by` FK NULL, `idempotency_key` unique | 6 | SEC-06.07 |
| **verification_documents** (change) | Encrypted document numbers, duplicate detection without decrypting | add `document_number_encrypted` text NULL (key ring), `document_number_hash` (keyed HMAC, indexed), `quarantined_at` NULL. `storage_key` stays excluded from every serializer except the officer endpoint | 2 | SEC-04.03, SEC-09.04 |
| **verification_assignments** ★ | Officer-only, assignment-based document access | `verification_record_id` FK, `officer_user_id` FK, `assigned_by`, `assigned_at`, `released_at` NULL. Partial unique: one active assignment per record | 2 | SEC-09.03 |
| **data_export_requests** ★ | Subject-access exports | `user_id` FK, `status` (`queued`, `building`, `ready`, `expired`, `failed`), `requested_at`, `ready_at`, `storage_key` (exports bucket), `expires_at`, `downloaded_at` NULL | 2 / 5 | SEC-04.08 |
| **account_deletions** ★ | Deletion workflow, and re-applying deletions after a backup restore | `user_ref` (keyed hash of the user ID, kept after purge), `requested_at`, `scheduled_purge_at`, `purged_at` NULL, `legal_hold` bool | 2 | SEC-04.09, DATABASE_SECURITY §6.2 |
| **legal_holds** ★ | Pause purges for a specific subject | `subject_type`, `subject_id`, `reason`, `placed_by`, `placed_at`, `released_by` NULL, `released_at` NULL | 2 | SEC-03.10 |
| **contact_disclosures** ★ | Candidate's explicit disclosure of contact details to a mutual connection or broker (five-condition check, item 5) | `candidate_profile_id` FK, `disclosed_to_type` (`connection`, `broker`), `disclosed_to_id`, `fields` jsonb (`phone`, `email`), `granted_at`, `revoked_at` NULL. Also recorded in the consent ledger | 4 / 5 | SEC-08.03, D-11 |
| Database roles and grants (not tables) | Separate owner, app, purge and readonly roles; append-only audit at DB level | See DATABASE_SECURITY §4–§5 | S0 / S1 | SEC-03.03, SEC-03.04 |
| Field classification (code registry, not a table) | Every field has a data class | See PRIVACY_AND_DATA_PROTECTION §3 | S0 | SEC-04.01 |

Existing designs already cover the following, so they are not duplicated:

- Delegation revocation: `revoked_at` on `guardian_permissions`, `broker_client_permissions` and `user_roles`, plus `status` on `candidate_guardians` and `broker_clients`.
- Webhook idempotency: unique `(provider, event_id)`.
- Document purge: `verification_documents.purge_after` and `purged_at`.
- Immutable moderation decisions.

## 10. Phase 5 tables (as built, 2026-12-05)

All are created by migrations. ★ marks tables whose rows cannot be updated or deleted (`ImmutableModel`).

| Table | App / migration | Purpose and key columns |
|---|---|---|
| `role_permissions` | authentication 0005 | `role_id` FK, `permission` (a code from `admin_permissions.CATALOGUE`). Unique `(role, permission)`. Seeded with the default matrix (P5D-1); the seed is reversible |
| `account_deletion_requests` | authentication 0006 | `user_id`, `reason`, `status` (`pending`, `completed`, `declined`, `cancelled`), `decided_by`, `decided_at`, `decision_note`, `purge_after` (not yet used: D-12). One pending request per user (partial unique constraint) |
| `profile_reviews` | candidates 0003 | `profile_id`, `reviewer_id`, `decision` (`approve`, `request_changes`, `reject`), `reason`, `profile_version`. Index on `(profile, created_at desc)` |
| `platform_setting_changes` ★ | core 0004 | `key`, `before`, `after` (jsonb), `changed_by`, `reason_code`, `reason_text`, `rollback_of` (id of the change it undid, NULL) |
| `announcements` | notifications 0002 | `audience` (`all`, `candidates`, `guardians`, `brokers`), `title_en/ml`, `body_en/ml`, `created_by`, `recipients` |
| `notifications` (new columns) | notifications 0002 | `failed_channels` jsonb, `last_error_code` |
| `verification_cases` | verification 0001 | `user_id`, `document_type`, `status` (`pending`, `approved`, `rejected`, `resubmission_required`, `withdrawn`), `submitted_at`, `assigned_to`, `assigned_at`, `decided_by`, `decided_at`, `decision_reason`, `documents_purged_at`, `version` |
| `verification_documents` | verification 0001 | `case_id`, `side` (`front`, `back`), `file` (private `identity_documents` storage, Fernet-encrypted bytes), `content_type`, `size_bytes`, `sha256`. Never serialised to members, guardians or brokers |
| `reports` | moderation 0001 | `reporter_id`, `target_user_id`, `target_kind` (`profile`, `account`), `target_profile_id` NULL, `category`, `description`, `content_ref`, `status` (`open`, `under_review`, `resolved`, `dismissed`), `assigned_to`, `resolved_by`, `resolved_at`, `resolution_note` (staff only), `malicious` |
| `moderation_actions` | moderation 0001 | `target_user_id`, `report_id` NULL, `action` (`warning`, `restrict_interests`, `hide_from_discovery`, `temporary_suspension`, `suspension`), `reason`, `created_by`, `ends_at`, `lifted_at`, `lifted_by`, `lift_reason` |
| `support_cases` | support 0001 | `requester_id`, `category`, `subject`, `description`, `reference`, `status` (`open`, `in_progress`, `waiting_on_user`, `resolved`, `closed`), `priority` (`low`, `normal`, `high`, `urgent`), `assigned_to`, `resolved_at` |
| `support_messages` ★ | support 0001 | `case_id`, `author_id`, `from_staff`, `is_internal` (never shown to the member), `body` |

Retention for `verification_documents` and for accounts with status `deleted` waits for D-12 (PHASE_5_REPORT P5D-4, P5D-9).


## 11. Backend audit tables (as built, 2026-12-05)

Both migrations are additive and reversible (`matchmaking/0003_recently_viewed`, `moderation/0002_appeals`); verified by migrating to zero and back on a scratch database.

Recommendations (`GET /candidate/recommendations/`) add no table: ranking is computed on read from existing tables, and its weights are platform settings.

| Table | Purpose | Key constraints |
|---|---|---|
| `recently_viewed_profiles` | the viewer's own recently viewed list (viewer profile, viewed profile, `last_viewed_at`) | unique (viewer, profile); viewer ≠ profile; index (viewer, −last_viewed_at); cascades with either profile |
| `moderation_appeals` | appeals against a moderation action or a profile rejection: appellant, kind, action or profile, statement, status `open`/`upheld`/`overturned`, decider, decision time and reason | one appeal per moderation action; one open profile-rejection appeal per profile; kind must match its target |

`candidate_profiles.status` already allowed `paused`; nothing set it until the pause endpoint (no schema change).
