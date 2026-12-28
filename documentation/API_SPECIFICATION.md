# THUDAKKAM — API Specification

> Status: **Updated for approved decisions D-1, D-3, D-10, D-15, D-16 (2026-12-01); Phase 1 endpoints implemented (2026-12-04)** · Source: PDF §11 + Master Prompt + [PRODUCT_DECISIONS.md](PRODUCT_DECISIONS.md).
> **2026-12-04:** proposed security requirements for all endpoints are in §4 (pending approval; see [SECURITY_BACKLOG](SECURITY_BACKLOG.md)). Error codes marked † are proposed.
> This is the contract outline. For implemented endpoints the generated OpenAPI 3 document (drf-spectacular) is the source of truth: `/api/v1/schema/`, Swagger UI at `/api/v1/docs/`. Both are public only when `API_DOCS_PUBLIC=true` (development); otherwise only administrators who have completed MFA can open them.

## 1. Conventions

| Topic | Rule |
|---|---|
| Base path | `/api/v1/` — breaking changes go to `/api/v2/` |
| Format | JSON, UTF-8. File uploads `multipart/form-data`. |
| Auth | `Authorization: Bearer <access JWT>`. Access token 10 min; refresh token 14 days, **rotated on every refresh**, old token blacklisted; reuse of a blacklisted refresh token revokes the whole session family. |
| Web clients | Browsers never call the backend directly. Each Next.js app has server routes (the BFF, §1.1) that call the backend with bearer tokens and keep those tokens in `HttpOnly; Secure; SameSite=Strict` cookies. Mobile stores tokens in Keychain/Keystore. |
| Language | `Accept-Language: en` or `ml`; messages and validation errors returned in that language. |
| Identifiers | UUIDs in paths; candidate profiles in public contexts use `profile_code`. |
| Pagination | Cursor pagination for feeds/chat (`?cursor=`), page pagination for admin tables (`?page=&page_size=`, max 100). |
| Filtering / search / sort | Query params, e.g. `?status=approved&search=…&ordering=-created_at`. Only whitelisted fields. |
| Idempotency | `Idempotency-Key` header supported on `POST /checkout/`, `POST /interests/`, `POST /refunds/`. |
| Rate limits | Per user + IP; `429` with `Retry-After`. |
| Timestamps | ISO-8601 UTC. |
| Money | `{ "amount": "299.00", "currency": "INR" }` (string decimal; currency always explicit so other markets need no API change). |
| Phone numbers | Accepted as E.164 (`+919876543210`) or national format with `country` hint; only regions in `allowed_phone_regions` (`IN` at launch) are accepted — `400 phone_region_not_supported` otherwise. |

### Response envelope

Success:
```json
{
  "success": true,
  "message": "Profile retrieved successfully",
  "data": { "id": "uuid", "status": "approved" },
  "meta": { "page": 1, "page_size": 20, "total": 134, "next_cursor": null }
}
```

Error:
```json
{
  "success": false,
  "message": "Please correct the highlighted fields.",
  "error": {
    "code": "validation_error",
    "details": { "date_of_birth": ["You must be at least 18 years old."] }
  }
}
```

### Status codes and stable error codes

| HTTP | `error.code` examples |
|---|---|
| 400 | `validation_error`, `invalid_transition`, `otp_invalid`, `otp_expired`, `phone_region_not_supported`, `credentials_invalid`, `login_challenge_invalid`, `verification_token_invalid` |
| 401 | `not_authenticated`, `token_expired`, `token_invalid`, `mfa_required`, `session_expired`, `session_revoked` |
| 403 | `permission_denied`, `consent_required`, `consent_revoked`, `not_mutual_match`, `not_eligible`, `blocked`, `entitlement_required`, `account_suspended`, `step_up_required`†, `permission_missing`†, `action_out_of_scope`†, `delegation_revoked`†, `human_check_failed`† (Turnstile) |
| 404 | `not_found` (also returned instead of 403 where existence itself is private — prevents IDOR enumeration) |
| 409 | `conflict`, `email_taken`, `phone_taken`, `duplicate_interest`, `exclusive_relationship_exists` |
| 413 / 415 | `file_too_large`, `unsupported_file_type` |
| 422 | `limit_reached` (plan usage) |
| 429 | `rate_limited`, `otp_rate_limited`, `otp_resend_too_soon`, `account_locked` |

### 1.1 Web BFF (backend-for-frontend)

Each web app exposes a small same-origin API under `/api/` that the browser calls instead of the backend:

| BFF route | Purpose |
|---|---|
| `GET /api/auth/config`; `POST /api/auth/send-otp` (registration only), `/verify-otp`, `/register`, `/login`, `/login-resend`, `/login-verify`, `/password-reset-request`, `/password-reset`, `/mfa-setup`, `/mfa-confirm`, `/mfa-verify`, `/logout` | Auth flows. Tokens returned by the backend are stored in HttpOnly cookies and removed from the response body. The registration `verification_token`, the sign-in `challenge` and the admin MFA challenge are also kept in short-lived HttpOnly cookies, so the browser never sees them. |
| `GET/POST/PUT/PATCH/DELETE /api/backend/<path>` | Authenticated pass-through to `/api/v1/<path>`, limited to a per-app allow-list of path prefixes (for example the portal cannot reach `admin/`). The access token is attached server-side and refreshed once on a `401`. |
| `POST /api/backend/<upload path>` (multipart) | Phase 3: photo uploads are passed through unchanged **only** on paths in the app's `uploadPaths` (portal: `candidate/photos/`, `guardians/candidates/{id}/photos/`). Bodies over 10 MB are refused with `413` before the backend is contacted. CSRF rules apply. |
| `GET /api/backend/photos/{id}` (binary) | Phase 3: streams an image after the backend's per-request authorisation check; responses carry `Cache-Control: private` and `X-Content-Type-Options: nosniff`. Unauthorised photos return `404`. |

Rules enforced by the BFF on every state-changing request: a double-submit CSRF token (cookie `…-csrf` must equal header `x-csrf-token`, compared in constant time) and an `Origin` that matches the app's host. Each app accepts only its own workspaces (portal: candidate and guardian; broker dashboard: broker owners; admin dashboard: privileged roles with MFA). Phase 4 allow-lists: broker dashboard `brokers/`, `reference/`, `notifications/` and its auth routes; the portal reaches broker features only through `candidate/brokers/`; the admin app only through `admin/` (tested in `web/shared/test/app-configs.test.ts`). A user without a matching workspace has their new session revoked and sees an explanation. In production cookies use the `__Host-` prefix. The backend still applies every permission check; the BFF is an extra layer, not the authority.

The BFF forwards the browser's `User-Agent` (for device names), `Accept-Language`, `X-Request-ID` and `X-Forwarded-For`. The backend trusts `X-Forwarded-For` only for `NUM_PROXIES` hops.

## 2. Endpoints

Legend — **Auth**: `public`, `user` (any authenticated), or role codes. Every protected endpoint additionally applies object-level and field-level checks described in SECURITY.md.

**✅ = implemented in Phase 1.** Rows without the mark are the planned contract for later phases and may change when built.

### 2.1 Authentication — `authentication`
| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/auth/send-otp/` ✅ | public (`step_up`: user) | `{phone, purpose}` — purposes `register` and `step_up`. **Sign-in codes cannot be requested here** (`purpose: login` is refused); they are sent only by `/auth/login/` after a correct password (D-16). Rate-limited per phone and IP; 30-s resend cool-down. Returns `expires_in` and `resend_available_in` (seconds); in development with the console provider only, also `dev_code` |
| POST | `/auth/verify-otp/` ✅ | public | Verify a registration OTP → short-lived `verification_token` (15 min) |
| POST | `/auth/register/` ✅ | public | `{verification_token, full_name, email (required, unique, case-insensitive), password (required), account_type (candidate \| guardian \| broker_owner), preferred_language, is_adult_confirmed, terms_version [, device_name, platform (android \| ios \| web)]}` → account active (phone verified) + tokens; consent records for 18+ and terms. `400` with `details.password` when the password fails the policy; `409 email_taken` / `phone_taken` |
| POST | `/auth/login/` ✅ | public | **Sign-in step 1 (D-16):** `{identifier, password}` — `identifier` is the registered mobile number (E.164 or 10-digit Indian) or the email (any case). On success sends a code to the **registered mobile** and returns `{otp_required: true, challenge, phone_hint, expires_in, resend_available_in}` (+ `dev_code` in development). No tokens yet. Unknown identifier, wrong password or no password: `400 credentials_invalid` (same message, no SMS). `429 account_locked` after repeated failures; `403 account_suspended` for inactive accounts |
| POST | `/auth/login/resend/` ✅ | public (challenge) | `{challenge}` → sends a new sign-in code after the cool-down; same response as step 1 |
| POST | `/auth/login/verify/` ✅ | public (challenge) | **Sign-in step 2:** `{challenge, code [, device_name, platform]}` → `{tokens}`, or for privileged roles `{mfa_required \| mfa_setup_required, challenge}`. The challenge lasts `auth.login_challenge_ttl_seconds` (600 s) and stops working if the password changes: `400 login_challenge_invalid`. Wrong codes: `400 otp_invalid`, counted towards lockout |
| POST | `/auth/mfa/verify/` ✅ | public (challenge) | TOTP code or one recovery code → tokens |
| POST | `/auth/mfa/setup/` · `/auth/mfa/confirm/` ✅ | setup challenge | Enrol TOTP (mandatory for privileged roles at first sign-in); confirm returns tokens and 8 one-time recovery codes |
| POST | `/auth/refresh/` ✅ | public (refresh token) | Rotate refresh token; reuse of an old one revokes the session |
| POST | `/auth/logout/` ✅ | user | Blacklist refresh token, end this session |
| POST | `/auth/logout-all/` ✅ | user | Revoke all sessions |
| POST | `/auth/password/` ✅ | user (`step_up` OTP `code`) | Change password: `{code, current_password, new_password}` → `{other_sessions_signed_out}`. Signs out every other device. Passwords cannot be removed (`DELETE` → 405) |
| POST | `/auth/password/reset/request/` ✅ | public | **Account recovery step 1:** `{identifier}` → sends one code by SMS to the registered mobile **and** one by email. The response is identical whether or not an account matches (`dev_codes {sms, email}` in development only) |
| POST | `/auth/password/reset/` ✅ | public | **Step 2:** `{identifier, sms_code, email_code, new_password}` → password set, lockout cleared, **all** sessions signed out. Any wrong or missing code: `400 otp_invalid` |
| POST | `/auth/email/change/` ✅ | user (`step_up` OTP `code`) | `{email, code, current_password}` — change email (must stay unique) |
| GET | `/auth/config/` ✅ | public | Public auth settings: `allowed_phone_regions`, `password_required` (always `true`), `password_min_length`, `login_identifiers` (`phone`, `email`), `email_verification_enabled`, `otp_length`, `terms_version`, `languages` |
| GET | `/auth/me/` ✅ | user | Account, roles, workspaces, language, `has_password` (false only for development accounts created before passwords became mandatory) |
| PATCH | `/auth/me/` ✅ | user | Update name and preferred language (email changes use `/auth/email/change/`) |
| GET | `/auth/sessions/` ✅ | user | Active sessions with device label (from `device_name`, else derived from the User-Agent, e.g. "Chrome on Windows"), platform, last activity, `is_current` |
| DELETE | `/auth/sessions/{id}/` ✅ | user | Sign out one device |
| POST | `/devices/` · DELETE `/devices/{id}/` ✅ | user | Register / remove a push token (the push provider itself — FCM — is not connected yet) |

### 2.2 Reference data & CMS — `core`
| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | ✅ `/reference/countries/` `/reference/locations/?country=&parent=` `/reference/languages/` `/reference/religions/` `/reference/communities/?religion=` `/reference/sub-communities/?community=` `/reference/nakshatras/` `/reference/rashis/` | public | Localised option lists (religion/community/sub-community/horoscope lists are for **optional** fields, D-3) |
| GET | `/cms/pages/{slug}/` ✅ | public | Published CMS page in requested locale (falls back to English) |
| GET | `/i18n/{namespace}/` ✅ | public | Admin-managed translation strings |

### 2.3 Candidate profiles — `candidates`
| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/profiles/` | candidate | Create own profile (draft) |
| GET | `/profiles/me/` | candidate | Own full profile incl. status & completeness |
| GET | `/profiles/{id}/` | user | View profile — owner: full; guardian/broker: scoped; other members: visibility-filtered (records profile view) |
| PATCH | `/profiles/{id}/` | owner / scoped delegate | Update core fields |
| PUT | `/profiles/{id}/personal/` `/family/` `/preferences/` `/horoscope/` | owner / scoped delegate | Update 1:1 sections. All religion/community/sub-community/horoscope fields optional and nullable (D-3); `DELETE /profiles/{id}/horoscope/` clears them. `/preferences/` includes `seeking_genders`, `must_have`, `include_unspecified` (D-10) and can be updated any time |
| GET/POST | `/profiles/{id}/education/` · PATCH/DELETE `/profiles/{id}/education/{eid}/` | owner / scoped delegate | Education entries |
| GET/POST | `/profiles/{id}/employment/` · PATCH/DELETE `…/{eid}/` | owner / scoped delegate | Employment entries |
| POST | `/profiles/{id}/submit/` | owner (or broker with scope after consent) | Submit for review |
| PATCH | `/profiles/{id}/visibility/` | owner | Visibility, field visibility |
| POST | `/profiles/{id}/pause/` · `/resume/` | owner | Pause / resume |
| GET/POST | `/profiles/{id}/photos/` | owner / `manage_photos` | List / upload (validated, scanned) |
| PATCH/DELETE | `/profiles/{id}/photos/{pid}/` | owner / `manage_photos` | Set primary, visibility, order, delete |
| POST | `/account/export/` | user | Data export — **as built in Phase 8: synchronous JSON, see §2.13b** (the async emailed archive above is the earlier plan) |
| POST | `/account/delete/` | user (re-auth) | Request deletion (soft delete → purge) |

### 2.4 Verification — `verification`
| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/verification/me/` | candidate / broker_owner | Own verification status |
| POST | `/verification/` | candidate / broker_owner | Start verification record |
| POST | `/verification/{id}/documents/` | owner of record | Upload document (identity-docs bucket) |
| POST | `/verification/{id}/submit/` | owner of record | Submit for review |
| POST | `/webhooks/verification/{provider}/` | provider (signed) | Provider result callback |

### 2.5 Discovery — `matchmaking`
| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/matches/recommended/` | candidate (approved, `seeking_genders` set) | Ranked recommendations restricted to **mutually eligible** profiles (D-10), with `reasons[]` explanation |
| GET | `/matches/new/` | candidate | Newly approved profiles meeting hard filters |
| GET | `/search/profiles/` | candidate / guardian (scope) | Basic search |
| POST | `/search/advanced/` | candidate / guardian (scope) | Advanced filters incl. optional religion/community/sub-community/nakshatra/rashi with `include_unspecified` (D-3); results always intersected with mutual eligibility; premium filters gated by entitlement |
| GET/POST | `/shortlists/` · DELETE `/shortlists/{id}/` | candidate / guardian (scope) | Shortlist |
| GET | `/profile-views/recent/` | candidate | Recently viewed |
| GET | `/profile-views/viewers/` | candidate (premium, if enabled) | Who viewed me |
| POST | `/matches/feedback/` | candidate | `not_interested` / `good_match` / `hide` |
| GET | `/profiles/{id}/compatibility/` | candidate | Explanation of matching preferences (no success prediction) |

### 2.6 Interests & connections — `matchmaking`
| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/interests/` | candidate / guardian (`send_interest_on_behalf`) | Send interest — server re-checks mutual eligibility (`403 not_eligible`) |
| GET | `/interests/received/` `/interests/sent/` `?status=` | candidate / guardian (`view_interest_status`) | Lists |
| GET | `/interests/{id}/` | participant | Detail |
| POST | `/interests/{id}/respond/` | recipient candidate only | `{ "action": "accept" \| "decline" }` → on accept creates connection + conversation |
| POST | `/interests/{id}/withdraw/` | sender | Withdraw |
| GET | `/connections/` | candidate | Mutual connections |
| POST | `/connections/{id}/end/` | participant | End connection (locks chat) |
| GET/POST | `/blocks/` · DELETE `/blocks/{id}/` | candidate | Block / unblock |

### 2.7 Guardians — `guardians` ✅ (Phase 3, as built)

> Supersedes the earlier draft. All guardian routes need the `guardian` role and run the five-condition delegation check (`guardians.access.authorize`) on **every** request. A link that is not the caller's returns `404`. Missing scope: `403 permission_missing`. Section outside the grant: `403 action_out_of_scope`. Ended link or inactive candidate: `403 delegation_inactive`. `{rel}` is the guardian–candidate link id. Lists are paginated (`meta.page`, `meta.total_pages`). Scopes: DATABASE_SCHEMA §4.

**Guardian side — `/api/v1/guardians/`**

| Method | Path | Scope | Purpose |
|---|---|---|---|
| GET/PATCH | `me/` | — | Guardian details (city, country, about) |
| GET | `overview/` | — | Linked candidates, pending invitations, pending suggestions, unread count |
| GET/POST | `invitations/` | — | List / create (`channel` phone\|email, `contact`, `relationship_type`, `message`). Codes: `cannot_invite_self`, `invitation_pending`, `already_linked`, `invitation_limit` |
| GET | `invitations/{id}/` | — | Own invitation (masked contact only) |
| POST | `invitations/{id}/resend/` | — | Requires the contact again (`contact_mismatch`, `resend_cooldown`, `resend_limit`); rotates the token |
| POST | `invitations/{id}/cancel/` | — | Cancel pending |
| GET | `candidates/` `?include_ended=1` | — | Linked candidates with active scopes |
| GET | `candidates/{rel}/` | — | Overview; summaries included only for granted scopes |
| POST | `candidates/{rel}/leave/` | — | Guardian ends the link |
| GET · PATCH | `candidates/{rel}/profile/` | `view_profile` · `edit_profile` (+sections) | Profile incl. `editable_sections`; PATCH with `version` (`edit_conflict` on stale version); identity fields → `403 suggestion_only`; unknown fields → `403 field_not_editable` |
| GET · PATCH | `candidates/{rel}/preferences/` | `manage_preferences` | Partner preferences, with `version` |
| GET · POST | `candidates/{rel}/suggestions/` | profile: `view_profile`; preferences: `manage_preferences` | Profile change suggestions (`area`, `changes`, `note`) |
| POST | `candidates/{rel}/suggestions/{id}/withdraw/` | — (own) | Withdraw pending |
| GET · POST | `candidates/{rel}/photos/` | `view_profile`/`manage_photos` · `manage_photos` | List (with `uploaded_by_me`) / multipart upload (`image`) |
| DELETE | `candidates/{rel}/photos/{id}/` | `manage_photos` | Own uploads only (`not_uploader`) |
| GET | `candidates/{rel}/search/` | `search_matches` | Search as the candidate (mutual eligibility, candidate's preferences; filters only narrow) |
| GET | `candidates/{rel}/profiles/{id}/` | `search_matches` | Privacy-filtered member card |
| GET · POST | `candidates/{rel}/match-suggestions/` | `suggest_matches` | List / suggest (`profile_id`, `note`) |
| POST | `candidates/{rel}/match-suggestions/{id}/withdraw/` | `suggest_matches` | Withdraw pending |
| GET · POST | `candidates/{rel}/shortlist/` | `manage_shortlist` | Shared shortlist (shows who added) / add |
| DELETE | `candidates/{rel}/shortlist/{id}/` | `manage_shortlist` | Remove |
| GET · POST | `candidates/{rel}/interests/` | `view_interest_status` · `send_interest` | Status metadata only / prepare an interest (`awaiting_candidate`) |
| GET · POST | `candidates/{rel}/family-notes/` | `coordinate_family` | Family notes |
| GET | `notifications/` | — | Guardian notifications (`guardian.*`) |

**Candidate side — `/api/v1/candidate/family/`** (role `candidate`, own profile only)

| Method | Path | Purpose |
|---|---|---|
| GET | `invitations/` | Pending invitations addressed to the verified phone (or verified email) |
| POST | `invitations/resolve/` | Look up an invitation from a link token (`{token}`); every failure is `404 invitation_invalid` |
| POST | `invitations/{id}/accept/` · `/reject/` | Accept (link with **zero** scopes, consent record) or reject; `{token}` when opened from a link |
| GET | `guardians/` `?include_ended=1` | Guardians with active scopes |
| GET | `guardians/{rel}/` | One guardian with permission history |
| PUT | `guardians/{rel}/permissions/` | Replace this guardian's grants: `{grants:[{scope, fields}]}`; codes `invalid_scope`, `invalid_fields`, `scope_dependency`; returns `changes` (granted/modified/revoked) |
| DELETE | `guardians/{rel}/permissions/{scope}/` | Revoke one scope (dependants cascade) |
| POST | `guardians/{rel}/revoke/` | End the link immediately |
| GET | `activity/` `?relationship=` | Everything guardians did (immutable log) |
| GET | `suggestions/` `?status=` · POST `suggestions/{id}/accept\|reject/` | Profile change suggestions (`conflict` if the profile changed meanwhile) |
| GET | `match-suggestions/` · POST `match-suggestions/{id}/approve\|dismiss/` | Approve sends the interest **from the candidate** |
| GET/POST | `notes/` | Family notes |

**Minimum Phase 2 routes used by Phase 3 (as built, `/api/v1/`)** — they replace the planned paths in §2.3, §2.5 and §2.6 for now: `candidate/profile/` (GET/PATCH with `version`; the owner's response adds `editable_sections`, `missing_for_submission` and `looking_for_set`), `candidate/profile/submit/`, `candidate/profile/history/`, `candidate/preferences/`, `candidate/privacy/` (candidate only, consent-recorded), `candidate/photos/` (+ `{id}/`, `{id}/primary/`), `photos/{id}/` (authorised file), `candidate/search/` (filters: `age_min`, `age_max`, `religion`, `community`, `sub_community`, `mother_tongue`, `nakshatra`, `rashi`, `country`, `marital_status`, `education_level`, `city`; preferences take `sub_communities` and `rashis` too), `candidate/profiles/{id}/` (404 unless mutually eligible or already in an interest/connection), `candidate/interests/` `?box=received|sent|awaiting|all` (+ `{id}/accept|decline|withdraw|approve|discard/` — accept/decline recipient only), `candidate/connections/` (`chat_available: false` until Phase 5), `candidate/shortlist/`, `candidate/blocks/`, `notifications/` (+ `{id}/read/`, `read-all/`), `admin/profiles/…` and `admin/photos/…` (moderator + MFA).

### 2.7a Brokers, plans and payments ✅ (Phase 4, as built)

> Supersedes §2.8–§2.10 and the broker/plan rows of §2.12 and §2.15 for what exists today. The rest of those sections (staff, public profile, follow-ups, calendar, compare, introductions, invoices, refunds) is not built yet. All broker routes need the `broker_owner` role; every route except `me`, `me/submit`, `subscription`, `subscription/cancel` and `notifications` also needs an **approved** broker profile (`403 broker_not_approved`, re-checked on every request). Client routes add the five-condition delegation check and the scope shown (`404` for a link that is not the broker's own; `403 delegation_inactive` / `permission_missing` / `action_out_of_scope` / `candidate_only`).

| Method | Path (`/api/v1/…`) | Auth / scope | Purpose |
|---|---|---|---|
| GET · PATCH | `brokers/me/` | broker | Broker profile and business details (business name optional, service areas ≤10, languages, office address, about) |
| POST | `brokers/me/submit/` | broker (pending/rejected) | Submit for admin review (`application_incomplete` lists what is missing) |
| GET | `brokers/overview/` | approved | Active clients, pending invitations, suggestions awaiting a decision, interests needing attention and active matches (only for clients who granted `view_interest_status`), plan and usage |
| GET | `brokers/subscription/` | broker | Plan, subscription status, renewal date, usage vs limits, pending checkout, active plans with active prices |
| POST | `brokers/subscription/checkout/` | approved | Body `{price_id}`. Creates a pending order and subscription; returns provider checkout data. **Never activates** a plan. `503 payment_provider_not_configured` until D-6 |
| GET | `brokers/subscription/orders/{id}/` | order owner | Read-only order status for a return page |
| POST · DELETE | `brokers/subscription/cancel/` | broker | Cancel at period end · undo |
| GET · POST | `brokers/invitations/` | approved | List (`?status=`) · invite by phone or email (plan capacity = active clients + pending invitations; daily limit; duplicate and self checks). If the message cannot be sent the invitation is still saved and the message says so |
| POST | `brokers/invitations/{id}/resend/` · `…/revoke/` | approved | Resend (contact re-entered; cooldown and max resends) · withdraw |
| GET | `brokers/clients/` | approved | Own clients only (`?q=`, `?status=` default `active`, paginated); no export |
| GET | `brokers/clients/{id}/` | linked | Client summary, active grants, own recent actions; contact only with `view_contact_details` |
| POST | `brokers/clients/{id}/end/` | linked | Broker ends the link |
| GET · PATCH | `brokers/clients/{id}/profile/` | `view_profile` · `edit_profile` (sections) | Profile (no photos) with `editable_sections`; edits use the optimistic `version` |
| GET | `brokers/clients/{id}/search/` | `suggest_matches` + plan | Search as the client (Phase 2 mutual eligibility); counts towards the daily view cap |
| GET | `brokers/clients/{id}/profiles/{pid}/` | `suggest_matches` + plan | One eligible member card |
| GET · POST | `brokers/clients/{id}/suggestions/` | `suggest_matches` | List · save (private; monthly limit) |
| POST | `brokers/clients/{id}/suggestions/{sid}/share/` · `…/remove/` | `suggest_matches` | Share with the client · remove |
| GET · POST | `brokers/clients/{id}/interests/` | `view_interest_status` · `send_interest` | Status metadata only · submit an interest on the client's behalf (`source=broker_submitted`) |
| GET | `brokers/notifications/` | broker | Broker notifications |
| GET | `candidate/brokers/invitations/` | candidate | Pending invitations from approved brokers matching a verified contact |
| POST | `candidate/brokers/invitations/resolve/` | candidate | Body `{token}`; uniform `404` for every failure |
| POST | `candidate/brokers/invitations/{id}/accept/` · `…/decline/` | candidate | Accept (zero scopes; one active broker per candidate by default) · decline |
| GET | `candidate/brokers/` | candidate | Linked brokers (all statuses) with active grants |
| PUT | `candidate/brokers/{client_id}/permissions/` | candidate | Body `{grants:[{scope, fields}]}`; dependencies enforced |
| DELETE | `candidate/brokers/{client_id}/permissions/{scope}/` | candidate | Revoke one scope (dependants cascade) |
| POST | `candidate/brokers/{client_id}/revoke/` | candidate | End the link immediately |
| GET | `candidate/brokers/activity/` | candidate | Everything brokers did for the candidate |
| GET | `candidate/brokers/suggestions/` | candidate | Shared suggestions |
| POST | `candidate/brokers/suggestions/{id}/approve/` · `…/dismiss/` | candidate | Approve (the candidate sends the interest) · dismiss |
| POST | `candidate/brokers/report/{broker_user_id}/` | candidate | Report a broker who invited or was linked to them (5 a day) |
| POST | `payments/webhooks/{provider}/` | provider signature | Only path that activates a paid plan: verified signature, matching amount and currency, idempotent by `(provider, event_id)` |
| GET | `admin/brokers/` | verification_officer, support_admin, finance_admin + MFA | Queue/list (`?status=`, `?submitted=1`, `?search=`) |
| GET | `admin/brokers/{id}/` | same | Detail: business details, plan, subscriptions, usage, client counts by status, open reports (audited) |
| POST | `admin/brokers/{id}/decision/` | verification_officer, support_admin + MFA | `approve` · `reject` · `suspend` · `reinstate` · `deactivate` (reason required except approve/reinstate; deactivate closes every link and invitation) |
| GET | `admin/brokers/{id}/activity/` | same | Broker actions (profile codes only) or `?kind=audit` (audited) |
| GET · POST | `admin/brokers/reports/` · `admin/brokers/reports/{id}/` | support_admin + MFA | Broker reports · set status and internal note |
| GET · POST · PATCH | `admin/plans/` · `admin/plans/{id}/` | finance_admin + MFA | Plans and limits; a paid plan cannot be active without an active price (`price_required`) |
| POST | `admin/plans/{id}/prices/` · `…/prices/{price_id}/deactivate/` | finance_admin + MFA | Add a price (replaces the same period/market) · deactivate (a paid plan left without prices is deactivated) |

### 2.8 Brokers — `brokers`
| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/brokers/register/` | user | Create broker application (draft) |
| GET/PATCH | `/brokers/me/` | broker_owner | Business profile |
| PUT | `/brokers/me/service-areas/` | broker_owner | Service areas |
| POST | `/brokers/verification/` | broker_owner | Submit business verification (uses `verification` app) |
| GET | `/brokers/dashboard/` | broker_owner / staff | KPIs: clients, active, pending invitations, incomplete, verification, suggestions, mutual, follow-ups, usage |
| GET/POST | `/brokers/staff/` · PATCH/DELETE `/brokers/staff/{id}/` | broker_owner (Agency entitlement) | Staff management |
| GET | `/brokers/public/{slug}/` | public | Public business profile |
| GET | `/brokers/activity/` | broker_owner | Activity log |
| GET | `/brokers/reports/` | broker_owner | Pipeline, completeness, conversion, staff activity |

### 2.9 Broker clients — `brokers`
| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/brokers/clients/` | broker_owner / staff | Client directory (own clients only; no export) |
| POST | `/brokers/clients/` | broker_owner / staff | Create client draft (private; counts toward plan limit) |
| GET/PATCH | `/brokers/clients/{id}/` | broker (scoped) | Client detail / edit authorised fields |
| POST | `/brokers/clients/{id}/invite/` | broker | Send invitation |
| GET | `/broker-invitations/{token}/` | public (token) | Preview after OTP |
| POST | `/broker-invitations/{id}/accept/` | candidate | Accept relationship type + scopes (consent record) |
| POST | `/broker-invitations/{id}/reject/` | candidate | Reject (draft restricted/deleted per policy) |
| GET | `/profiles/me/brokers/` | candidate | My brokers |
| PATCH | `/broker-clients/{id}/permissions/` | candidate | Change scopes |
| POST | `/broker-clients/{id}/revoke/` | candidate | Revoke immediately |
| POST | `/brokers/clients/{id}/archive/` | broker | Archive |
| GET/POST | `/brokers/clients/{id}/notes/` | broker | Private notes |

### 2.10 Broker matchmaking & operations — `brokers`
| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/brokers/search/` | broker (approved, subscribed) | Search profiles visible under candidates' settings; rate-limited; result fields restricted |
| GET | `/brokers/compare/?ids=` | broker | Compare up to 4 profiles |
| POST | `/brokers/suggestions/` | broker | Private suggestion to own client |
| GET | `/brokers/suggestions/` | broker | Suggestion tracking (status metadata only) |
| GET | `/profiles/me/suggestions/` | candidate | Suggestions received from my brokers/guardians |
| POST | `/broker-suggestions/{id}/respond/` | candidate (client) | Approve (→ interest sent) / decline |
| GET | `/brokers/mutual-matches/` | broker | Mutual matches of own clients (no chat content) |
| GET/POST | `/brokers/followups/` · PATCH `/brokers/followups/{id}/` | broker | Follow-up reminders |
| GET/POST | `/brokers/appointments/` · PATCH `…/{id}/` | broker | Calendar |
| POST | `/brokers/introductions/{connection_id}/` | broker (`coordinate_introduction` from **both** candidates) | Record coordinated introduction |

### 2.11 Chat — `messaging`
| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/conversations/` | candidate | Conversation list |
| GET | `/conversations/{id}/messages/?cursor=` | participant of active connection | History |
| POST | `/conversations/{id}/messages/` | participant of active connection | Send (rate-limited) |
| POST | `/conversations/{id}/read/` | participant | Mark read |
| POST | `/contact-sharing/` | participant | `{conversation, shares:["phone"]}` opt-in |
| DELETE | `/contact-sharing/{id}/` | participant | Revoke |
| GET | `/conversations/{id}/contact/` | participant | Returns contact details only if **both** opted in |
| WS | `/ws/chat/{conversation_id}/?ticket=` | participant | Realtime; one-time ticket from `POST /ws/tickets/`; mutual + block re-checked on connect and each send |

### 2.11a Messaging ✅ (Phase 7, as built)

> Supersedes §2.11 for what exists today. All routes need the **candidate** role and the caller's own profile as a participant; anyone else gets `404`. A participant who is no longer eligible (connection not active, either account not active, a block in either direction, or `features.messaging_enabled` off) gets `403 conversation_unavailable` on every route, including history. Guardians, brokers and admins have no messaging routes. Contact sharing (D-11) and the WebSocket are not built.

| Method | Path (`/api/v1/…`) | Purpose |
|---|---|---|
| GET | `candidate/conversations/` | Eligible conversations: other member's card (after-mutual level), `last_message` (own conversation only, 120-character preview), `unread` count. Paginated |
| GET | `candidate/conversations/{id}/` | One conversation |
| GET | `candidate/conversations/{id}/messages/?before=<message id>` | History, newest first, 30 per page; `meta.has_more`, `meta.next_before`. Each item: `id`, `mine`, `body`, `created_at`, `read` (own messages only) |
| POST | `candidate/conversations/{id}/messages/` | Body `{body, client_id?}`. `201` new · `200` when the same `client_id` was already sent. Errors: `message_required`, `message_too_long` (`messaging.max_length`), `message_invalid` (control or bidirectional-override characters), `invalid_client_id`, `rate_limited` (per minute), `message_limit` (per day). Other body fields are ignored |
| POST | `candidate/conversations/{id}/read/` | Mark read; also marks the related message notifications read |
| POST | `candidate/conversations/{id}/report/` | `{category, description, block?}` → a moderation report on the other member with reference `conversation:<id>` (no message text); `block: true` also blocks |
| POST | `candidate/conversations/{id}/block/` | Block the other member (existing block service); locks the conversation for both |

`GET candidate/connections/` also returns `chat_available` and `conversation_id` per connection.

### 2.12a Billing ✅ (Phase 6, as built)

> Supersedes §2.12 and the Phase 4 broker subscription rows of §2.7a for what exists today. One member API serves both audiences: `broker_owner` → broker plans, `candidate` → individual plans; any other account gets `403 billing_not_available`. Brokers also need an approved profile to check out. Every response uses the standard envelope; errors carry a stable `code`. Activation, renewal, plan changes and refunds happen **only** from a verified provider webhook — no member route changes an order or subscription status.

| Method | Path (`/api/v1/…`) | Auth | Purpose |
|---|---|---|---|
| GET | `billing/` | member | Effective plan, current and scheduled subscription, open checkout, entitlements with usage, plans on sale (each with `change` terms: `new`/`renewal`/`change`, starts `now` or `after_current`), the enforced terms (no auto-renew, reminder days, grace days, change timing, tax mode and rate, order expiry) and `payments_available` |
| POST | `billing/checkout/` | member (approved broker) | Body `{price_id}`, header `Idempotency-Key` (optional, `[A-Za-z0-9-]{1,64}`). Server computes subtotal, tax and total; one open order per member (an older open order is cancelled); 5 a 10 min (`429 checkout_rate_limited`). `201` new · `200` replay of the same key. Refusals: `price_unavailable`, `payment_provider_not_configured` (503), `plan_change_scheduled`, `other_audience_subscription`, `invalid_idempotency_key` |
| GET | `billing/orders/{id}/` | order owner (`404` otherwise) | Order status for the waiting page; read-only (PATCH/PUT → 405) |
| POST | `billing/orders/{id}/cancel/` | order owner | Cancel an open checkout |
| POST · DELETE | `billing/cancel/` | member | Cancel at period end · undo (`plan_change_scheduled` while a change is scheduled) |
| GET | `billing/payments/` · `billing/subscriptions/` | member | Own payment and subscription history (paginated) |
| GET | `billing/invoices/` · `billing/invoices/{id}/` | owner (`404` otherwise) | Own receipts/invoices |
| GET | `billing/invoices/{id}/download/?lang=en\|ml` | owner | Printable HTML attachment (`Content-Security-Policy`, `nosniff`, `no-store`) |
| POST | `payments/webhooks/{provider}/` | provider signature | Sandbox: `X-Sandbox-Signature` = hex HMAC-SHA256 of `"{ts}." + body`, `X-Sandbox-Timestamp` within 300 s. Events `payment.captured`, `payment.failed`, `payment.cancelled`, `refund.processed`, `refund.failed`. Idempotent by `(provider, event_id)`; amount/currency mismatch, unconfirmed payment or payment on a closed order → order `review`, nothing activated |
| GET · POST | `admin/plans/?audience=&archived=true` | `plans.manage` + MFA | Plans of both audiences · create (inactive) |
| GET · PATCH | `admin/plans/{id}/` | `plans.manage` + MFA | Detail with current subscriber count · names, descriptions, limits, flags, active (a paid plan needs an active price) |
| POST | `admin/plans/{id}/archive/` | `plans.manage` + MFA | Retire a plan for good (not the active free plan) |
| POST | `admin/plans/{id}/prices/` · `…/prices/{price_id}/deactivate/` | `plans.manage` + MFA | Add a price (`is_placeholder` for development prices; currency must be enabled) · deactivate |
| GET | `admin/subscriptions/?status=&audience=&source=&q=` | `subscriptions.view` + MFA | All subscriptions |
| GET | `admin/billing/members/{user_id}/` | `subscriptions.view` + MFA | One member's plan, entitlements, subscriptions and orders |
| POST | `admin/billing/members/{user_id}/adjust/` | `subscriptions.adjust` + MFA | `{action: grant\|extend\|end_now\|cancel_at_period_end\|resume, reason (≥10), days?, plan_id?, months?}`; no money moves; audited as `subscription.admin_{action}`; member notified |
| GET | `admin/payments/?status=attention\|…&provider=&audience=&q=` | `payments.view` + MFA | Orders; `attention` = failed + review; `q` matches name, order id, provider order id, invoice number |
| GET | `admin/payments/{id}/` | `payments.view` + MFA | Order, provider events (type, outcome, time — never bodies), refunds, refundable amount |
| POST | `admin/payments/{id}/refund/` | `payments.refund` + MFA | `{amount, reason_code, reason_text, mfa_code}` + `Idempotency-Key` header (required). Fresh authenticator code each time; a retried key returns the same refund without a new code. Completes only from the refund webhook. Dual control (SD-14) not built |

### 2.12 Subscriptions & payments — `subscriptions`, `payments`

> **Original design** — see §2.12a for what is built.

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/plans/?audience=&market=` | public | Plan comparison (localised); `market` defaults to `IN` |
| GET | `/subscriptions/me/` | user / broker_owner | Current subscription, entitlements, usage |
| POST | `/checkout/` | user / broker_owner | Create checkout session — body `{plan_id, coupon_code?}` only; the **server** derives amount and currency from the plan and stores a `checkout_orders` row (DATABASE_SCHEMA §9); returns the provider order reference and public key ID; **does not activate** |
| GET | `/orders/{id}/` † | order owner | Order status for the return page (`pending`, `paid`, `failed`, `expired`, `review`); read-only; the redirect never activates anything (PAYMENT_SECURITY §7) |
| POST | `/subscriptions/change-plan/` | subscriber | Upgrade (immediate, prorated per provider) / downgrade (end of period) |
| POST | `/subscriptions/cancel/` | subscriber | Cancel at period end |
| POST | `/subscriptions/resume/` | subscriber | Undo cancellation |
| GET | `/payments/history/` | subscriber | Transactions |
| GET | `/invoices/` · `/invoices/{id}/download/` | subscriber | Invoices (signed URL) |
| POST | `/webhooks/payments/{provider}/` | provider (signature verified) | Payment events → idempotent processing; activation only after an authoritative status check with the provider (PAYMENT_SECURITY §6) |

### 2.13 Notifications — `notifications`
| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/notifications/` | user | Inbox |
| PATCH | `/notifications/{id}/read/` · POST `/notifications/read-all/` | user | Mark read |
| GET/PATCH | `/notification-preferences/` | user | Channel preferences |

### 2.13a Notifications ✅ (Phase 7, as built)

> Supersedes §2.13. Every route returns only the caller's own notifications; another member's id gives `404`. Titles and bodies are rendered on the server in the member's language and never contain message text, contact details or other private data. `data.path` is always a relative app path.

| Method | Path (`/api/v1/…`) | Auth | Purpose |
|---|---|---|---|
| GET | `notifications/?unread=1&category=` | member | In-app notifications, newest first, paginated; `meta.unread` |
| GET | `guardians/notifications/` · `brokers/notifications/` | guardian · broker | The same list limited to `guardian.*` or `broker.*` types plus the shared categories (security, account, moderation, billing, support, announcements); same filters |
| GET | `notifications/unread-count/` | member | `{unread}` |
| POST | `notifications/{id}/read/` · `notifications/read-all/` | member | Mark read |
| GET · PUT | `notifications/preferences/` | member | One row per category: `essential`, and per channel (`in_app`, `email`, `sms`, `push`) `enabled`, `locked`, `available`. PUT `{preferences: {category: {channel: bool}}}`; `400` for an unknown category or channel, a non-boolean, or switching off a locked channel |
| GET · POST | `admin/announcements/` | `notifications.manage` + MFA | List · create `{audience: all\|candidates\|guardians\|brokers, title_en, title_ml, body_en, body_ml, publish_at?}`. Without `publish_at` it is published at once; with it, scheduled (more than 1 minute ahead, at most 90 days) |
| POST | `admin/announcements/preview/` | `notifications.manage` + MFA | Same body; returns the EN and ML rendering and the recipient count; stores nothing |
| POST | `admin/announcements/{id}/cancel/` | `notifications.manage` + MFA | `{reason}`; `409` unless still scheduled |
| GET | `admin/notifications/stats/?days=1..90` | `notifications.manage` + MFA | Counts by channel and status and by category, `stuck_sending`, recent failures (time, channel, provider, error class — no member or content) |
| GET | `admin/notifications/providers/` | `notifications.manage` + MFA | Per channel: platform switch, configured provider, whether it is a development simulator |

### 2.13b Data export (Phase 8, as built)

`POST /api/v1/account/export/` — any signed-in user (candidate, guardian, broker, admin).

| | |
|---|---|
| Body | `{"code": "123456"}` — a step-up OTP requested with `POST /auth/send-otp/ {"purpose": "step_up"}` (sent to the registered mobile) |
| Limit | `account.data_exports_per_day` (platform setting, default 3, range 1–20) per account per day → `429 export_limit` |
| Errors | `400 otp_invalid` (wrong/expired code), `401` signed out, `429 export_limit` |
| Audit | `account.data_exported` (actor = target = the user) |
| Response | Envelope `data` = one JSON document, `format_version: 1`: `account` (details, roles, sessions without IP), `candidate` (profile, partner preferences, privacy, photos metadata, interests, connections, shortlist, blocked profiles, **messages the user sent**), guardian/broker links, `consent_history`, `billing` (subscriptions, orders, invoices), `notifications`, `notification_preferences`, `support_cases`, `reports_i_filed`, `identity_verification` (status only), `moderation_actions_on_my_account` (type and dates, never the internal reason or who acted), `my_appeals` (the member's statements and outcomes, never who decided), `not_included` |
| Never included | Messages other members sent; reports about the user, moderation evidence and staff notes; identity document files; other members' personal data; hashes, secrets, encrypted values, IP addresses (owner/counsel question OD-6) |

The web apps save the document as `thudakkam-my-data-YYYY-MM-DD.json` in the browser; nothing is stored on the server.

### 2.13c Backend audit additions (as built, 2026-12-05)

Details, rules and tests: [BACKEND_AUDIT.md](BACKEND_AUDIT.md) §3.

| Method & path | Who | Notes |
|---|---|---|
| `POST /candidate/profile/pause/` · `POST /candidate/profile/resume/` | candidate only | approved ⇄ paused; paused profiles leave discovery and cannot send or receive new interests; existing conversations continue. Errors `invalid_state`; discovery while paused → 409 `profile_paused` |
| `POST /candidate/connections/{id}/end/` | either member of the connection | ends without blocking; conversation locked; other member notified (no reason); outsiders 404 |
| `GET /candidate/profiles/{id}/` | candidate | now also returns `compatibility` `{criteria:[{key,status,hard}], matched, considered}` against the viewer's own preferences only; hidden fields are `not_shared` |
| `GET /candidate/recently-viewed/` · `DELETE` | candidate | own list, newest first, re-checked for eligibility on every read; never shown to the viewed member; capped by `discovery.recently_viewed_max` |
| `GET /candidate/compare/?ids=a,b[,c]` | candidate | 2–`discovery.compare_max` profiles the viewer may see; cards plus `compatibility`; any invisible id → 404 |
| `GET /account/restrictions/` | any signed-in member | own moderation actions in force (no internal reason), `can_appeal` |
| `GET/POST /account/appeals/` | any signed-in member | `{kind: moderation_action|profile_rejection, moderation_action_id?, statement}`; window `moderation.appeal_window_days`; one per decision. Errors `statement_too_short`, `already_appealed`, `appeal_window_closed`, `nothing_to_appeal` |
| `POST /appeal-link/check/` | public (signed link) | `{token}` → `{action, created_at, ends_at, appealed}` for the one suspension the token names. Suspended members cannot sign in; the link arrives with the suspension notice (`moderation.appeal_link`, emailed). Keeps answering with `appealed: true` after the appeal is sent (submitting again answers `already_appealed`); invalid once the appeal window closes or the action is lifted or ends. Error `appeal_link_invalid`. Throttle scope `auth` |
| `POST /appeal-link/` | public (signed link) | `{token, statement}` submits the one appeal against that suspension; same rules and errors as `POST /account/appeals/` plus `appeal_link_invalid`. The token never signs the member in |
| `GET /admin/appeals/?status=` · `GET /admin/appeals/{id}/` · `POST /admin/appeals/{id}/decision/` | `moderation.act` (action appeals) or `profiles.review` (rejection appeals) | `{decision: uphold|overturn, reason}`; the original decision-maker is refused (`independent_review_required`); overturn lifts the action or returns the profile to `changes_required` |
| `GET /admin/access-review/` · `POST` | `roles.manage` | privileged accounts with roles, grant history, MFA, last seen, flags `no_mfa`/`inactive`/`account_not_active`; POST records the review in the audit log and changes no access |
| `GET /admin/profiles/{id}/` | `profiles.review` | now includes `possible_duplicates` (same date of birth and gender, matching normalised name); a hint only |
| `GET /candidate/recommendations/` | candidate | up to `recommendations.daily_count` mutually eligible profiles, ranked by admin weights (D-10), excluding existing interests, connections and shortlist and profiles below `recommendations.min_completeness`; each card adds `reasons` (`matches_your_preferences`, `identity_verified`, `recently_active`, `complete_profile`, `has_photo`) and `compatibility`; no score. Paused viewer → 409 `profile_paused` |

### 2.14 Reports — `moderation`

> **As built in Phase 5:** `GET/POST /reports/` (§2.15a). Message and photo reports and appeals are not built (Phase 5B).
| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/reports/` | user | Report profile / message / photo / broker |
| GET | `/reports/mine/` | user | My reports and outcomes |
| POST | `/appeals/` | user | Appeal a decision on own account/profile |

### 2.15 Admin — `/api/v1/admin/…` (`moderation` + owning apps)

> **Phase 5 change:** admin access is now decided by **permissions**, not by fixed roles. The "Roles" column below is the original plan; the permission each built route needs is in §2.15a, and a super admin can change which roles hold which permissions. Routes marked ✅ in this table are built; the Phase 5 routes are listed in §2.15a.
All require a privileged role **and** completed MFA (`amr` claim). `super_admin` may call every admin endpoint. Every mutating call takes `reason_code` (required for suspend, reactivate and role changes; defaults to `admin_edit` for content edits) and optional `reason_text`, and writes `audit_logs` (+ `moderation_decisions` where applicable, from Phase 3). Opening a user's detail record is itself audited; the user list masks phone and email.

| Method | Path | Roles | Purpose |
|---|---|---|---|
| GET | `/admin/dashboard/` ✅ | all admin | KPIs (Phase 1: users by status and role, registrations in the last 7 and 30 days) |
| GET | `/admin/users/` · GET `/admin/users/{id}/` ✅ | support_admin, moderator, super_admin | Search and filter users (masked contact details); audited detail view. Admin notes (PATCH) later |
| POST | `/admin/users/{id}/suspend/` · `/reactivate/` ✅ | moderator, super_admin | Suspend (revokes all sessions immediately) / reactivate |
| POST · DELETE | `/admin/users/{id}/roles/` · `/admin/users/{id}/roles/{role}/` ✅ | super_admin | Grant / revoke roles |
| GET | `/admin/profiles/queue/` | moderator | Profile approval queue |
| GET | `/admin/profiles/{id}/` | moderator | Review view (no identity docs) |
| POST | `/admin/profiles/{id}/decision/` | moderator | `approve` / `reject` / `request_info` / `escalate` |
| POST | `/admin/photos/{id}/decision/` | moderator | Photo moderation |
| GET | `/admin/verification-queue/` | verification_officer | Verification queue |
| POST | `/admin/verification/{id}/assign/` | verification_officer | Claim case |
| GET | `/admin/verification/{id}/documents/{doc}/url/` | assigned verification_officer | 60-s signed URL (audit-logged) |
| POST | `/admin/verification/{id}/decision/` | verification_officer | Decide |
| GET | `/admin/brokers/applications/` · POST `/admin/brokers/{id}/decision/` | moderator, super_admin | Broker approval / suspension |
| GET | `/admin/brokers/{id}/staff/` | moderator, super_admin | Staff oversight |
| GET | `/admin/consents/?candidate=` | moderator, super_admin | Consent ledger (read-only) |
| GET | `/admin/guardians/` `/admin/broker-clients/` | moderator | Delegation oversight; POST `…/{id}/revoke/` for abuse |
| GET | `/admin/interests/metrics/` | moderator | Interest/match metrics (no chat content) |
| GET | `/admin/reports/` · GET/POST `/admin/cases/{id}/…` | moderator | Reports & cases: assign, decide, escalate, close |
| GET/POST/PATCH | `/admin/plans/` `/admin/plans/{id}/features/` | finance_admin, super_admin | Prices & limits |
| GET | `/admin/subscriptions/` `/admin/payments/` `/admin/invoices/` | finance_admin | Billing views |
| POST | `/admin/refunds/` · POST `/admin/refunds/{id}/decision/` | finance_admin | Refunds |
| POST | `/admin/payments/reconcile/` | finance_admin | Trigger reconciliation |
| GET/POST · POST | `/admin/cms/pages/` · `/admin/cms/pages/{id}/publish/` ✅ | support_admin, super_admin | CMS drafts and publishing (versioned) |
| GET/POST · PATCH | `/admin/reference/{type}/` · `/admin/reference/{type}/{id}/` ✅ | super_admin | Countries, locations, languages, religions, communities, sub-communities, nakshatras, rashis |
| GET/POST · PATCH | `/admin/translations/` · `/admin/translations/{id}/` ✅ | support_admin, super_admin | EN/ML strings |
| POST | `/admin/notifications/broadcast/` | super_admin | Announcement (audited) |
| GET | `/admin/analytics/{report}/` | super_admin, finance_admin (revenue) | Funnel, retention, matches, broker activity, revenue, moderation |
| GET | `/admin/audit-logs/` ✅ | super_admin | Audit log search and filters |
| GET/PATCH | `/admin/settings/` ✅ | super_admin | Platform settings (auth: allowed phone regions, password mode, email OTP; matching: ranking weights, recommendation volume/freshness — cannot alter individual eligibility, D-10) |

### 2.15a Phase 5 routes (as built, 2026-12-05)

Admin routes need an admin role, a completed MFA sign-in and the listed permission (`super_admin` holds all). Mutating admin routes need a reason where noted, are audited, and return 404 for unknown ids. Lists are paginated (`page`, `page_size` up to 100).

**Members** (candidates, guardians and brokers unless noted)

| Method | Path | Purpose |
|---|---|---|
| GET · POST | `/candidate/verification/` | Candidates only. Status and history; submit `document_type`, `front`, optional `back` (multipart, images only) |
| POST | `/candidate/verification/{id}/withdraw/` | Withdraw a pending case; files are deleted |
| GET · POST | `/reports/` | My reports (status only); report a profile (`profile_id`) or a linked account (`user_id`) with `category` and `description` |
| GET · POST | `/support/cases/` | My requests; open one (`category`, `subject`, `description`, optional `reference`) |
| GET | `/support/cases/{id}/` | One request with its non-internal messages |
| POST | `/support/cases/{id}/messages/` · `/support/cases/{id}/close/` | Reply · close |
| GET · POST · DELETE | `/account/deletion-request/` | Current request; request deletion (`current_password`, `reason`); cancel |
| POST | `/account/export/` | Phase 8 (§2.13b): self-service data export; any signed-in user |

**Admin**

| Method | Path | Permission | Purpose |
|---|---|---|---|
| GET | `/admin/dashboard/` | `dashboard.view` | Live figures; queues the admin may open; recent actions with `audit.view` |
| GET | `/admin/roles/` · PUT `/admin/roles/{code}/permissions/` | `permissions.manage` | Role matrix; replace one role's permissions (`permissions`, reason) |
| POST | `/admin/users/{id}/deactivate/` | `users.deactivate` | Deactivate with reason: sessions revoked, links ended |
| POST | `/admin/users/{id}/recovery/` | `users.recovery` | Send recovery codes to the member's own mobile and email; sessions revoked. No code is returned |
| GET | `/admin/users/{id}/history/` | `users.view` | Account history; sections follow the admin's permissions |
| GET | `/admin/deletion-requests/` · POST `/admin/deletion-requests/{id}/decision/` | `users.deletion` | List; `complete` or `decline` (with a note the member sees) |
| GET | `/admin/profiles/` · `/admin/profiles/{id}/` | `profiles.review` | Queue (filters: status, search); review view, audited |
| POST | `/admin/profiles/{id}/decision/` | `profiles.review` | `approve` / `request_changes` / `reject` with `reason` and `version` |
| GET | `/admin/photos/` · `/admin/photos/{id}/file/` · POST `/admin/photos/{id}/decision/` | `photos.review` | Photo queue; streamed image; approve / reject |
| GET | `/admin/verification/` · `/admin/verification/{id}/` | `verification.review` | Queue (status, assigned, document type, profile code); case detail |
| POST | `/admin/verification/{id}/assign/` | `verification.review` | Take or release (`release: true`) |
| GET | `/admin/verification/{id}/documents/{doc}/` | `verification.documents` + assigned | Decrypted image, `no-store`, audited |
| POST | `/admin/verification/{id}/decision/` | `verification.review` + assigned | `approve` / `request_resubmission` / `reject` with `reason` and `version` |
| GET | `/admin/reports/` · `/admin/reports/{id}/` | `reports.review` | Queue and detail (no contact details) |
| POST | `/admin/reports/{id}/take/` · `/admin/reports/{id}/close/` | `reports.review` | Take; close with `outcome` (`resolved`/`dismissed`), `note`, `malicious` |
| GET · POST | `/admin/moderation/actions/` | `reports.review` · `moderation.act` | Actions on a user (`?user=`); apply with `user_id`, `action`, `reason`, `days` (temporary suspension) and optional `report_id` |
| POST | `/admin/moderation/actions/{id}/lift/` | `moderation.act` | Lift with reason |
| GET | `/admin/support/` · `/admin/support/{id}/` | `support.view` | Queue and detail including internal notes |
| PATCH | `/admin/support/{id}/update/` | `support.manage` | `status`, `priority`, `assign_to_me`, `assignee_id`, `unassign` |
| POST | `/admin/support/{id}/messages/` | `support.manage` | Reply, or internal note with `internal: true` |
| GET · PATCH | `/admin/settings/` | `settings.manage` | Settings with type, default and group; change `values` with a reason. `auth.*` needs super admin |
| GET | `/admin/settings/history/` · POST `/admin/settings/history/{id}/rollback/` | `settings.manage` | Change history; undo the latest change to a key (`stale_change` otherwise) |
| GET | `/admin/notifications/templates/` · PUT `/admin/notifications/templates/{key}/` | `notifications.manage` | Template overrides (`value_en`, `value_ml`, `reason_text`, `reset`); placeholders must match; OTP and announcement templates locked |
| GET · POST | `/admin/announcements/` | `notifications.manage` | Past announcements; send one in-app to an audience in EN/ML |

Platform-wide responses: `503 maintenance` for member routes while maintenance mode is on (sign-in, admin, reference, CMS, i18n and payment webhooks are exempt); `503 feature_disabled` when a feature switch is off; `429 rate_limited` when a daily limit is reached.

### 2.16 Health
✅ `GET /healthz` (liveness) · `GET /readyz` (database + cache) — outside `/api/v1/`, no auth, no data.

## 3. Critical server-side invariants (from PDF §11)

1. Chat creation and **every** message send/read validate: active match connection, both accounts active, no block in either direction, conversation not locked.
2. Broker APIs validate: broker `approved` + active subscription, active broker-client relationship, scope + field permission, candidate visibility — on every request.
3. Payment activation only from a verified, idempotently processed provider webhook — never from a client redirect.
4. OTP: short-lived, hashed at rest, single-use, attempt-limited, rate-limited by phone, IP and device.
5. Admin endpoints: dedicated permissions, MFA, reason codes for sensitive decisions, immutable audit records.
6. Serializers whitelist output fields; sensitive fields (phone, email, DOB, documents, storage keys) are never included by default.

## 4. Security requirements for every endpoint (proposed 2026-12-04)

These requirements come from the security backlog (SEC-IDs in brackets). Where an item already exists it says so. Everything else is proposed and pending approval.

### 4.1 Authorisation and data exposure

1. **Object-level:** user-facing reads go through actor-aware selectors. Foreign or unknown objects return `404`. A cross-account test matrix covers each object type (SEC-03.12, SEC-07.02).
2. **Property-level:** serializers list fields explicitly (never `__all__`), with one serializer per audience: self, public/search, mutual connection, guardian scope, broker scope, staff with reason. Protected fields (status, role, verification flags, `is_staff`, owner, price) are read-only. Unknown write fields are rejected with `400` (SEC-04.02, SEC-07.03).
3. **Delegates:** every guardian and broker endpoint calls `authorize_delegate`, which checks the five conditions (SECURITY_ARCHITECTURE §5). Failures return `404` for objects or `403` with `permission_missing`, `action_out_of_scope` or `delegation_revoked` (SEC-08.01).
4. **Function-level:** every route declares its permissions; admin routes require completed MFA. This exists and is tested (SEC-07.04).
5. **Staff reads of private records** require a `reason` and are audited (SEC-04.07). The admin user detail is already audited.

### 4.2 Step-up authentication

These actions require a fresh step-up (`code` from a `step_up` OTP for users; a TOTP for staff). Without one they return `403 step_up_required` †:

| Actor | Actions |
|---|---|
| Users | Password change ✅; email change ✅; data export (`/account/export/`); account deletion; contact disclosure |
| Staff (SEC-05.05) | Role grant or revoke; MFA reset; identity-document URL (`/admin/verification/{id}/documents/{doc}/url/`); refunds; platform settings changes; admin data-export approval |

### 4.3 Rate limits

- Each endpoint group has its own backend throttle, keyed per account, phone or user and per IP: registration, login, OTP request, OTP verification, password reset, profile search, interests, messaging, uploads and checkout (SEC-07.05; values in CLOUD_INFRASTRUCTURE §5).
- A throttled request gets `429` with a `Retry-After` header and a stable code (`rate_limited`, `otp_rate_limited`, `otp_resend_too_soon`, `account_locked`).
- There is no blanket limit across all endpoints.
- Edge (Cloudflare) limits are an extra layer. API paths always get `429`, never a browser challenge, because a native client cannot solve one.

### 4.4 Web forms: human check

The web BFF routes for register, login and password reset accept a `turnstile_token`. The server verifies it; a missing or invalid token returns `403 human_check_failed` † (SEC-01.07). Mobile endpoints do not require it.

### 4.5 Sign-in security signals

- The session list (`/auth/sessions/` ✅) adds `is_new_device` and a coarse `country` † (SEC-05.02).
- A new-device sign-in sends an out-of-band notification (SEC-05.02, SEC-05.03).

### 4.6 Files and URLs

- Uploads are validated by magic bytes, size-limited and malware-scanned before they become visible (`413 file_too_large`, `415 unsupported_file_type`) (SEC-07.14, SEC-09.02).
- Signed URLs: photos expire in 5 minutes; identity documents in 60 seconds and are issued only to the assigned officer. Storage keys never appear in responses (SEC-04.06, SEC-09.03, SEC-09.04).

### 4.7 Webhooks

- Payment and verification webhooks verify the signature over the raw body with a constant-time comparison and are idempotent on `(provider, event_id)`.
- They take no user authentication and are never challenged by the edge (SEC-06.04, SEC-09.06).

### 4.8 Errors and logging

- Error messages are generic and never echo secrets or another person's data.
- Request and response bodies are never logged; the logging filter redacts passwords, OTP codes, tokens, cookies, card-like numbers and document numbers (SEC-04.04).

### 4.9 Client IP

Throttles and audit records use the client IP derived as described in CLOUD_INFRASTRUCTURE §3.4 (`CF-Connecting-IP` behind the locked origin). Clients cannot choose their apparent IP (SEC-01.13).

