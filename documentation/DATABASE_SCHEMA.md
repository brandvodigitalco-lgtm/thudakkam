# THUDAKKAM — Database Schema (PostgreSQL)

> Status: **Draft for approval** · Source: PDF §10 + Master Prompt table list.
> Tables marked ★ are additions not in the master prompt list, needed to implement specified behaviour (approval requested).

## 1. Conventions

- **Primary keys:** `uuid` (v4, generated in app) for every table. Internal-only high-volume tables (`messages`, `profile_views`, `audit_logs`) also use UUID for uniformity and safe exposure.
- **Timestamps:** `created_at`, `updated_at` as `timestamptz`, stored in UTC.
- **Status fields:** `varchar` with Django `TextChoices` + DB `CHECK` constraint; transitions enforced in service layer (see §5).
- **Soft delete:** `deleted_at timestamptz NULL` where retention policy requires; a separate audited purge job hard-deletes after the retention period.
- **Phone/email:** phone stored normalised E.164; email lower-cased; unique partial indexes ignore soft-deleted rows.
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
| phone | varchar(20) | E.164, unique (partial, not deleted) |
| phone_verified_at | timestamptz NULL | |
| email | varchar(254) NULL | unique when not null (lower) |
| email_verified_at | timestamptz NULL | |
| password | varchar(128) | Argon2 hash (Django) ; unusable if OTP-only (D-16) |
| full_name | varchar(150) | account holder's name |
| preferred_language | varchar(5) | `en` / `ml` |
| status | varchar(20) | `active`, `suspended`, `deactivated`, `deleted` |
| is_adult_confirmed_at | timestamptz | 18+ attestation |
| terms_version_accepted | varchar(20) | |
| last_login_at, last_login_ip | | |
| failed_login_count, locked_until | int, timestamptz NULL | brute-force protection |
| deleted_at | timestamptz NULL | |

Indexes: `phone` unique partial; `email` unique partial; `status`.

**roles** — `code` varchar unique (`candidate`, `guardian`, `broker_owner`, `broker_staff`, `moderator`, `verification_officer`, `finance_admin`, `support_admin`, `super_admin`), `name_en`, `name_ml`, `is_privileged bool` (privileged ⇒ MFA required).

**user_roles** — `user_id` FK, `role_id` FK, `granted_by` FK users NULL, `granted_at`, `revoked_at NULL`. Unique `(user_id, role_id)` where `revoked_at IS NULL`.

**otp_verifications** — `phone`, `user_id` FK NULL, `purpose` (`register`, `login`, `password_reset`, `phone_change`, `guardian_invite`, `broker_invite`), `code_hash` (HMAC-SHA256 with server secret), `expires_at` (≤5 min), `attempts` int (max 5), `consumed_at NULL`, `ip`, `device_fingerprint`. Index `(phone, purpose, created_at desc)`.

**device_tokens** — `user_id` FK, `platform` (`android`, `ios`, `web`), `token` unique, `app_version`, `last_seen_at`, `revoked_at NULL`.

**mfa_devices** ★ — `user_id` FK, `type` (`totp`), `secret_encrypted` (app-level encryption, KMS key), `confirmed_at`, `last_used_at`. Needed for admin MFA.

Token blacklist tables come from SimpleJWT (`token_blacklist_outstandingtoken`, `token_blacklist_blacklistedtoken`) for refresh rotation.

### 3.2 Reference data, consent, audit, CMS — `core` ★ (proposed app)

**countries** — `iso2` unique, `name_en`, `name_ml`, `dial_code`, `is_active`.
**locations** — `country_id` FK, `parent_id` FK self NULL (state → district → city), `type`, `name_en`, `name_ml`, `is_active`. Index `(country_id, parent_id)`.
**languages** — `code` unique, `name_en`, `name_ml`.
**religions** — `code` unique, `name_en`, `name_ml`, `sort_order`, `is_active`.
**communities** — `religion_id` FK NULL, `code`, `name_en`, `name_ml`, `is_active`. Unique `(religion_id, code)`.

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
| gender | varchar(20) | eligibility rules pending D-10 |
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

**personal_details** (1:1) — `height_cm`, `weight_kg NULL`, `body_type NULL`, `complexion NULL` (optional; flagged sensitive), `diet` (`veg`, `non_veg`, `eggetarian`, `vegan`), `smoking`, `drinking`, `disability_status NULL` (optional, private by default), `mother_tongue_id` FK languages, `languages_spoken` M2M languages, `religion_id` FK NULL, `community_id` FK NULL, `nationality_country_id` FK, `current_country_id` FK, `current_location_id` FK, `native_location_id` FK NULL, `residency_status NULL`, `field_visibility` jsonb (per-field `members`/`after_interest`/`after_mutual`/`private`).

**education_details** (1:N) — `level` (`high_school`…`doctorate`), `field_of_study`, `institution`, `year_completed NULL`, `is_highest bool`.

**employment_details** (1:N) — `occupation`, `employer_type` (`private`, `government`, `business`, `self_employed`, `not_working`), `employer_name NULL` (private by default), `annual_income_range NULL` + `income_currency`, `work_country_id` FK, `is_current bool`.

**family_details** (1:1) — `family_type`, `family_values`, `father_occupation`, `mother_occupation`, `siblings` jsonb (counts married/unmarried), `family_location_id` FK NULL, `about_family` text.

**partner_preferences** (1:1) — `age_min`, `age_max` (≥18), `height_min_cm`, `height_max_cm`, `marital_statuses` jsonb, `countries` M2M, `locations` M2M, `education_levels` jsonb, `occupations` jsonb, `languages` M2M, `diet` jsonb, `religions` M2M (optional), `communities` M2M (optional), `must_have` jsonb (which of these are **hard filters** vs ranking signals), `about_partner` text.

**horoscope_details** ★ (1:1, pending D-3) — `star_nakshatra`, `rashi`, `dosham`, `birth_time NULL`, `birth_place NULL`, `horoscope_visibility`. Filter-only, private by default.

**profile_photos** — `candidate_profile_id` FK, `storage_key` (private bucket), `thumbnail_key`, `content_type`, `size_bytes`, `width`, `height`, `sha256`, `is_primary bool`, `visibility` (`members`, `after_interest`, `after_mutual`), `moderation_status` (`pending`, `approved`, `rejected`), `scan_status` (`pending`, `clean`, `infected`, `error`), `sort_order`. Partial unique: one `is_primary` per profile.

### 3.4 Media & verification — `verification`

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

**guardian_invitations** — `candidate_profile_id` FK (the draft), `invited_by_user_id` FK, `invitee_phone`, `token_hash`, `expires_at`, `status` (`pending`, `accepted`, `rejected`, `expired`, `cancelled`), `responded_at`.

**candidate_guardians** — `candidate_profile_id` FK, `guardian_user_id` FK, `relationship` (`father`, `mother`, `sibling`, `relative`, `other`), `status` (`pending_candidate`, `active`, `revoked`, `expired`), `granted_at`, `revoked_at`, `revoked_by`, `expires_at NULL`. Unique active `(candidate_profile_id, guardian_user_id)`.

**guardian_permissions** — `candidate_guardian_id` FK, `scope` (see §4), `fields` jsonb NULL (for `edit_profile_fields`), `granted_at`, `revoked_at NULL`. Unique active `(candidate_guardian_id, scope)`.

### 3.6 Broker — `brokers`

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

**conversations** — `match_connection_id` FK unique, `status` (`active`, `locked`), `last_message_at`.
**conversation_participants** — `conversation_id`, `profile_id`, `last_read_at`, `muted bool`. Unique pair.
**messages** — `conversation_id`, `sender_profile_id`, `body` text (max 2,000 chars, sanitised), `type` (`text`, `system`), `created_at`, `deleted_at`. Index `(conversation_id, created_at)`. (Media messages: post-MVP.)
**contact_sharing_permissions** — `conversation_id`, `profile_id` (who shares), `shares` jsonb (`phone`, `email`), `granted_at`, `revoked_at`. Contact revealed only when **both** participants have an active grant (D-11).

### 3.9 Billing — `subscriptions`, `payments`

**subscription_plans** — `code` unique, `audience` (`individual`, `broker`), `name_en`, `name_ml`, `description_en/ml`, `price` numeric(12,2), `currency` (ISO 4217), `billing_interval` (`month`, `quarter`, `year`), `trial_days`, `is_active`, `sort_order`, `provider_price_ids` jsonb. Seed: `individual_free` 0 AED, `individual_premium` 29, `broker_starter` 49, `broker_professional` 99, `broker_agency` 249 (illustrative, admin-editable).

**subscription_features** — `plan_id` FK, `feature_code` (`max_active_clients`, `max_staff`, `interests_per_day`, `advanced_filters`, `profile_highlight`…), `limit_value int NULL` (NULL = unlimited), `enabled bool`. Unique `(plan_id, feature_code)`.

**subscriptions** — `subscriber_type` (`user`, `broker`), `user_id` FK NULL, `broker_id` FK NULL (CHECK exactly one), `plan_id` FK, `status` (`pending`, `active`, `past_due`, `cancelled`, `expired`, `refunded`), `current_period_start`, `current_period_end`, `cancel_at_period_end bool`, `provider`, `provider_subscription_id`, `scheduled_plan_id` NULL (downgrade at period end). Partial unique: one `active`/`past_due` subscription per subscriber.

**usage_counters** ★ — `subscription_id` FK, `feature_code`, `period_start`, `used int`. Unique `(subscription_id, feature_code, period_start)`. Needed for usage limits.

**payment_transactions** — `subscription_id` FK, `payer_user_id` FK, `provider`, `provider_payment_id` unique per provider, `amount`, `currency`, `status` (`pending`, `succeeded`, `failed`, `refunded`, `partially_refunded`, `disputed`), `failure_code`, `raw_status`, `paid_at`.

**invoices** — `invoice_number` unique (sequential per year, e.g. `TDK-2026-000123`), `transaction_id` FK unique, `billed_to` jsonb (name, address snapshot), `subtotal`, `tax_rate`, `tax_amount`, `total`, `currency`, `pdf_storage_key`, `issued_at`.

**refunds** — `transaction_id` FK, `amount`, `reason_code`, `reason_text`, `requested_by`, `approved_by`, `status` (`requested`, `approved`, `processing`, `succeeded`, `failed`, `rejected`), `provider_refund_id`.

**webhook_events** (immutable) — `provider`, `event_id`, `event_type`, `signature_valid bool`, `payload` jsonb, `received_at`, `processed_at NULL`, `processing_error NULL`, `attempts`. Unique `(provider, event_id)` ⇒ idempotency.

### 3.10 Trust & operations — `notifications`, `moderation`

**notifications** — `user_id`, `type`, `title_key`, `body_key`, `params` jsonb, `data` jsonb (deep link), `channels_sent` jsonb, `read_at NULL`. Rendered in the user's language from template keys. Index `(user_id, read_at, created_at desc)`.

**notification_preferences** — `user_id`, `type`, `push bool`, `email bool`, `sms bool`, `in_app bool` (always true for security notices). Unique `(user_id, type)`.

**user_reports** — `reporter_user_id`, `target_type` (`profile`, `message`, `broker`, `photo`), `target_id`, `reason_code` (`fake`, `harassment`, `inappropriate`, `scam`, `underage`, `other`), `details`, `status` (`open`, `triaged`, `actioned`, `dismissed`), `moderation_case_id` FK NULL.

**moderation_cases** — `subject_type`, `subject_id`, `severity` (`low`, `medium`, `high`, `critical`), `status` (`open`, `in_review`, `escalated`, `actioned`, `closed`, `appealed`), `assigned_to` FK NULL, `sla_due_at`, `queue` (`profile_review`, `photo_review`, `trust_safety`, `broker_review`).

**moderation_decisions** ★ (immutable) — `case_id` FK NULL, `target_type`, `target_id`, `decided_by`, `action` (`approve`, `reject`, `request_info`, `suspend`, `reactivate`, `escalate`, `warn`, `no_action`), `reason_code`, `reason_text`, `decided_at`. Required so every admin decision has a reason and history (separate from the generic audit log, queryable for appeals).

## 4. Permission scopes (guardian & broker)

| Scope code | Guardian default | Broker default | Notes |
|---|---|---|---|
| `view_profile` | after authorisation | after consent | |
| `edit_profile_fields` | selected fields; candidate reviews changes | selected fields | `fields` list required |
| `manage_photos` | off | off | |
| `search_shortlist` | optional | optional | |
| `suggest_match` | optional | n/a (suggestions are core broker flow) | candidate approves before interest |
| `send_interest_on_behalf` | optional, candidate confirmation recommended | off | |
| `view_interest_status` | optional | status metadata only | |
| `coordinate_introduction` | optional | optional | |
| `read_private_chat` | **never available** | **never available** | master prompt: no private chat access for brokers; guardian off by default — plan disables entirely |
| `view_identity_documents` | **never available** | **never available** | |
| `share_contact_details` | **candidate only** | **candidate only** | |
| `submit_identity` / `delete_account` / final consent | **candidate only** | **candidate only** | |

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
| profile_code, display name, age, height, marital status, city/country, education level, occupation, mother tongue, religion/community (if user chooses), primary photo (if `members`) | additional photos (`after_interest`), family details, income range | photos marked `after_mutual`, chat | phone, email, exact DOB, employer name (unless chosen), identity documents, verification evidence, internal IDs, storage keys |

## 7. Migrations policy

- Django migrations only; each phase's migrations reviewed for locking impact before production.
- Destructive changes use expand → migrate data → contract across releases; never drop columns in the same release that stops writing them.
- Data migrations are reversible or have a documented backup/restore step.
