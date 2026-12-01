# THUDAKKAM — API Specification

> Status: **Draft for approval** · Source: PDF §11 + Master Prompt.
> This is the contract outline. The generated OpenAPI 3 document (drf-spectacular) becomes the source of truth once implemented, served at `/api/v1/schema/` with Swagger UI at `/api/v1/docs/` (disabled or auth-protected in production).

## 1. Conventions

| Topic | Rule |
|---|---|
| Base path | `/api/v1/` — breaking changes go to `/api/v2/` |
| Format | JSON, UTF-8. File uploads `multipart/form-data`. |
| Auth | `Authorization: Bearer <access JWT>`. Access token 10 min; refresh token 14 days, **rotated on every refresh**, old token blacklisted; reuse of a blacklisted refresh token revokes the whole session family. |
| Web clients | Tokens stored in `HttpOnly; Secure; SameSite=Strict` cookies via a Next.js server route (BFF); CSRF token required for cookie-authenticated state-changing requests. Mobile stores tokens in Keychain/Keystore. |
| Language | `Accept-Language: en` or `ml`; messages and validation errors returned in that language. |
| Identifiers | UUIDs in paths; candidate profiles in public contexts use `profile_code`. |
| Pagination | Cursor pagination for feeds/chat (`?cursor=`), page pagination for admin tables (`?page=&page_size=`, max 100). |
| Filtering / search / sort | Query params, e.g. `?status=approved&search=…&ordering=-created_at`. Only whitelisted fields. |
| Idempotency | `Idempotency-Key` header supported on `POST /checkout/`, `POST /interests/`, `POST /refunds/`. |
| Rate limits | Per user + IP; `429` with `Retry-After`. |
| Timestamps | ISO-8601 UTC. |
| Money | `{ "amount": "29.00", "currency": "AED" }` (string decimal). |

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
| 400 | `validation_error`, `invalid_transition`, `otp_invalid`, `otp_expired` |
| 401 | `not_authenticated`, `token_expired`, `token_invalid`, `mfa_required` |
| 403 | `permission_denied`, `consent_required`, `consent_revoked`, `not_mutual_match`, `blocked`, `entitlement_required`, `account_suspended` |
| 404 | `not_found` (also returned instead of 403 where existence itself is private — prevents IDOR enumeration) |
| 409 | `conflict`, `duplicate_interest`, `exclusive_relationship_exists` |
| 413 / 415 | `file_too_large`, `unsupported_file_type` |
| 422 | `limit_reached` (plan usage) |
| 429 | `rate_limited`, `otp_rate_limited` |

## 2. Endpoints

Legend — **Auth**: `public`, `user` (any authenticated), or role codes. Every protected endpoint additionally applies object-level and field-level checks described in SECURITY.md.

### 2.1 Authentication — `authentication`
| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/auth/send-otp/` | public | Send OTP for `register` / `login` / `password_reset` / `phone_change` (rate-limited per phone, IP, device) |
| POST | `/auth/verify-otp/` | public | Verify OTP → short-lived `verification_token` |
| POST | `/auth/register/` | public | Create account with `verification_token`, name, password, language, 18+ attestation, terms version, account type (`candidate`, `guardian`, `broker`) |
| POST | `/auth/login/` | public | Phone + password → tokens (or `mfa_required` challenge) |
| POST | `/auth/login/otp/` | public | Phone + OTP login (if D-16 allows) |
| POST | `/auth/mfa/verify/` | public (challenge) | TOTP code → tokens |
| POST | `/auth/mfa/setup/` · `/auth/mfa/confirm/` | user | Enrol TOTP (mandatory for privileged roles) |
| POST | `/auth/refresh/` | public (refresh token) | Rotate refresh token |
| POST | `/auth/logout/` | user | Blacklist refresh token |
| POST | `/auth/logout-all/` | user | Revoke all sessions |
| POST | `/auth/password/reset/` | public | Reset with `verification_token` |
| POST | `/auth/password/change/` | user | Change password (re-auth) |
| GET | `/auth/me/` | user | Account, roles, workspaces, language |
| PATCH | `/auth/me/` | user | Update name, email, language |
| GET | `/auth/sessions/` | user | Active sessions/devices |
| POST | `/devices/` · DELETE `/devices/{id}/` | user | Register / remove push token |

### 2.2 Reference data & CMS — `core`
| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/reference/countries/` `/reference/locations/?country=&parent=` `/reference/languages/` `/reference/religions/` `/reference/communities/?religion=` | public | Localised option lists |
| GET | `/cms/pages/{slug}/` | public | Published CMS page in requested locale |
| GET | `/i18n/{namespace}/` | public | Admin-managed translation strings |

### 2.3 Candidate profiles — `candidates`
| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/profiles/` | candidate | Create own profile (draft) |
| GET | `/profiles/me/` | candidate | Own full profile incl. status & completeness |
| GET | `/profiles/{id}/` | user | View profile — owner: full; guardian/broker: scoped; other members: visibility-filtered (records profile view) |
| PATCH | `/profiles/{id}/` | owner / scoped delegate | Update core fields |
| PUT | `/profiles/{id}/personal/` `/family/` `/preferences/` `/horoscope/` | owner / scoped delegate | Update 1:1 sections |
| GET/POST | `/profiles/{id}/education/` · PATCH/DELETE `/profiles/{id}/education/{eid}/` | owner / scoped delegate | Education entries |
| GET/POST | `/profiles/{id}/employment/` · PATCH/DELETE `…/{eid}/` | owner / scoped delegate | Employment entries |
| POST | `/profiles/{id}/submit/` | owner (or broker with scope after consent) | Submit for review |
| PATCH | `/profiles/{id}/visibility/` | owner | Visibility, field visibility |
| POST | `/profiles/{id}/pause/` · `/resume/` | owner | Pause / resume |
| GET/POST | `/profiles/{id}/photos/` | owner / `manage_photos` | List / upload (validated, scanned) |
| PATCH/DELETE | `/profiles/{id}/photos/{pid}/` | owner / `manage_photos` | Set primary, visibility, order, delete |
| POST | `/account/export/` | user | Request data export (async, emailed link) |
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
| GET | `/matches/recommended/` | candidate (approved) | Ranked recommendations with `reasons[]` explanation |
| GET | `/matches/new/` | candidate | Newly approved profiles meeting hard filters |
| GET | `/search/profiles/` | candidate / guardian (scope) | Basic search |
| POST | `/search/advanced/` | candidate / guardian (scope) | Advanced filters (premium filters gated by entitlement) |
| GET/POST | `/shortlists/` · DELETE `/shortlists/{id}/` | candidate / guardian (scope) | Shortlist |
| GET | `/profile-views/recent/` | candidate | Recently viewed |
| GET | `/profile-views/viewers/` | candidate (premium, if enabled) | Who viewed me |
| POST | `/matches/feedback/` | candidate | `not_interested` / `good_match` / `hide` |
| GET | `/profiles/{id}/compatibility/` | candidate | Explanation of matching preferences (no success prediction) |

### 2.6 Interests & connections — `matchmaking`
| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/interests/` | candidate / guardian (`send_interest_on_behalf`) | Send interest |
| GET | `/interests/received/` `/interests/sent/` `?status=` | candidate / guardian (`view_interest_status`) | Lists |
| GET | `/interests/{id}/` | participant | Detail |
| POST | `/interests/{id}/respond/` | recipient candidate only | `{ "action": "accept" \| "decline" }` → on accept creates connection + conversation |
| POST | `/interests/{id}/withdraw/` | sender | Withdraw |
| GET | `/connections/` | candidate | Mutual connections |
| POST | `/connections/{id}/end/` | participant | End connection (locks chat) |
| GET/POST | `/blocks/` · DELETE `/blocks/{id}/` | candidate | Block / unblock |

### 2.7 Guardians — `guardians`
| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/guardians/candidates/` | guardian | Create private candidate draft (minimum details) |
| POST | `/guardians/invitations/` | guardian | Invite candidate by phone |
| GET | `/guardians/invitations/{token}/` | public (token) | Invitation preview after OTP |
| POST | `/guardians/invitations/{id}/accept/` | candidate (OTP-verified) | Accept with chosen scopes (consent record) |
| POST | `/guardians/invitations/{id}/reject/` | candidate | Reject |
| GET | `/guardians/candidates/` | guardian | Candidates I can assist + my scopes |
| GET | `/profiles/me/guardians/` | candidate | My guardians |
| PATCH | `/guardians/permissions/{link_id}/` | candidate | Change scopes (consent record) |
| POST | `/guardians/permissions/{link_id}/revoke/` | candidate | Revoke immediately |
| POST | `/guardians/suggestions/` | guardian (`suggest_match`) | Suggest a match to candidate |
| POST | `/guardians/suggestions/{id}/respond/` | candidate | Approve (→ interest) / decline |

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

### 2.12 Subscriptions & payments — `subscriptions`, `payments`
| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/plans/?audience=` | public | Plan comparison (localised) |
| GET | `/subscriptions/me/` | user / broker_owner | Current subscription, entitlements, usage |
| POST | `/checkout/` | user / broker_owner | Create checkout session (plan, provider) — returns provider URL/client secret; **does not activate** |
| POST | `/subscriptions/change-plan/` | subscriber | Upgrade (immediate, prorated per provider) / downgrade (end of period) |
| POST | `/subscriptions/cancel/` | subscriber | Cancel at period end |
| POST | `/subscriptions/resume/` | subscriber | Undo cancellation |
| GET | `/payments/history/` | subscriber | Transactions |
| GET | `/invoices/` · `/invoices/{id}/download/` | subscriber | Invoices (signed URL) |
| POST | `/webhooks/payments/{provider}/` | provider (signature verified) | Payment events → idempotent processing |

### 2.13 Notifications — `notifications`
| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/notifications/` | user | Inbox |
| PATCH | `/notifications/{id}/read/` · POST `/notifications/read-all/` | user | Mark read |
| GET/PATCH | `/notification-preferences/` | user | Channel preferences |

### 2.14 Reports — `moderation`
| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/reports/` | user | Report profile / message / photo / broker |
| GET | `/reports/mine/` | user | My reports and outcomes |
| POST | `/appeals/` | user | Appeal a decision on own account/profile |

### 2.15 Admin — `/api/v1/admin/…` (`moderation` + owning apps)
All require a privileged role **and** completed MFA (`amr` claim). Every mutating call requires `reason_code` (and `reason_text` for reject/suspend/refund) and writes `audit_logs` + `moderation_decisions` where applicable.

| Method | Path | Roles | Purpose |
|---|---|---|---|
| GET | `/admin/dashboard/` | all admin | KPIs |
| GET | `/admin/users/` · GET/PATCH `/admin/users/{id}/` | support_admin, super_admin | Search users, view, notes |
| POST | `/admin/users/{id}/suspend/` · `/reactivate/` | moderator, super_admin | Suspend / reactivate |
| POST/DELETE | `/admin/users/{id}/roles/` | super_admin | Grant / revoke roles |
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
| GET/POST/PATCH | `/admin/cms/pages/` | support_admin, super_admin | CMS |
| GET/POST/PATCH | `/admin/reference/{type}/` | super_admin | Countries, locations, languages, religions, communities |
| GET/PATCH | `/admin/translations/` | support_admin, super_admin | EN/ML strings |
| POST | `/admin/notifications/broadcast/` | super_admin | Announcement (audited) |
| GET | `/admin/analytics/{report}/` | super_admin, finance_admin (revenue) | Funnel, retention, matches, broker activity, revenue, moderation |
| GET | `/admin/audit-logs/` | super_admin | Audit log search |
| GET/PATCH | `/admin/settings/` | super_admin | Platform settings, ranking weights |

### 2.16 Health
`GET /healthz` (liveness) · `GET /readyz` (DB + Redis) — outside `/api/v1/`, no auth, no data.

## 3. Critical server-side invariants (from PDF §11)

1. Chat creation and **every** message send/read validate: active match connection, both accounts active, no block in either direction, conversation not locked.
2. Broker APIs validate: broker `approved` + active subscription, active broker-client relationship, scope + field permission, candidate visibility — on every request.
3. Payment activation only from a verified, idempotently processed provider webhook — never from a client redirect.
4. OTP: short-lived, hashed at rest, single-use, attempt-limited, rate-limited by phone, IP and device.
5. Admin endpoints: dedicated permissions, MFA, reason codes for sensitive decisions, immutable audit records.
6. Serializers whitelist output fields; sensitive fields (phone, email, DOB, documents, storage keys) are never included by default.
