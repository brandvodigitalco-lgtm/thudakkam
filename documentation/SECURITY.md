# THUDAKKAM — Security & Privacy Design

> Status: **Draft for approval; Phase 1 controls implemented (2026-12-04, see §6)** · Source: PDF §14 + Master Prompt security requirements.
> **2026-12-04:** the security, infrastructure and data-protection expansion (gap analysis, 121-task backlog, Cloudflare and AWS design, payment, privacy, test and incident plans) is proposed in [SECURITY_BACKLOG.md](SECURITY_BACKLOG.md) and its linked documents. This file remains the record of **implemented** controls (§6).
> Not legal advice. A qualified legal review (UAE PDPL, India DPDP Act & Rules, GDPR where relevant, consumer protection, app-store policies, age assurance) is required before launch.

## 1. Principles

1. **Candidate owns their data.** Guardians and brokers act only through recorded, revocable, scoped consent.
2. **Deny by default.** Every endpoint declares required role(s); every object access is checked against ownership or an active delegation; every field is filtered by visibility rules.
3. **Server is the only authority.** Frontend visibility is cosmetic; all state transitions and checks are in backend services.
4. **Minimise and separate.** Collect only what matching, verification, safety and billing need. Identity documents live in a separate bucket, separate permission domain, separate retention.
5. **Everything privileged is audited.**
6. **Adult-only (18+)**, enforced at registration (attestation) and profile submission (date of birth), and through identity verification.
7. **Never sell or advertise with** identity documents, contact details or private candidate information.

## 2. Controls

| Area | Implementation |
|---|---|
| Authentication factors (D-16, final) | **Password and mobile OTP both required on every sign-in**: mobile number or email + password first, then a code sent to the registered mobile. No password-only or OTP-only route. Passwords: Argon2id, minimum 10 characters, similarity / common / numeric validators. Privileged roles add TOTP |
| Brute force | Per-account failed-attempt counter (wrong passwords and wrong codes) with temporary lockout; per-IP throttles; one generic `credentials_invalid` for unknown accounts and wrong passwords; the SMS is sent only after a correct password (no SMS bombing by number) |
| OTP | 6 digits, HMAC-hashed, 5-min expiry, max 5 attempts, single-use; limits: 3 sends / 10 min / phone, 10 / hour / IP, device-signal checks; OTP never logged outside dev console provider |
| Tokens | JWT access 10 min, refresh 14 days with rotation + blacklist; reuse detection revokes session family; `logout-all`; tokens carry `amr` (MFA) and role list; signing key from secrets manager |
| MFA | TOTP mandatory for all privileged roles before any admin API call; recovery codes hashed |
| Session management | Session list, device names, revoke per device; admin session idle timeout 30 min |
| RBAC | Roles table + DRF permission classes per endpoint |
| Object-level authorisation | Selectors scope querysets to what the caller may see (owner, active delegation, visibility, not blocked); unknown or forbidden objects → `404` to avoid enumeration |
| Field-level authorisation | Serializers build field sets from (caller relation × scope × field_visibility); write serializers reject fields outside the delegate's granted `fields` |
| Input validation | DRF serializers, strict types, length limits, enum checks; rich text sanitised (bleach) |
| SQL injection | Django ORM only; no raw SQL without parameter binding and review |
| XSS | React escaping by default; no `dangerouslySetInnerHTML` except sanitised CMS; strict Content-Security-Policy |
| CSRF | Cookie-authenticated web calls (to the BFF) use a double-submit token + `Origin` check + `SameSite=Strict`; the BFF calls the backend with bearer tokens, and mobile calls are bearer-only |
| HTTP headers | HSTS, CSP, `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, frame-ancestors none |
| CORS | Explicit allow-list of the four web origins per environment |
| File uploads | Size limits (photos 8 MB, docs 10 MB), MIME sniffing + extension allow-list (JPEG/PNG/WebP/HEIC; PDF for docs), image re-encoding to strip EXIF/GPS, malware scan before the file becomes visible, randomised storage keys |
| Private storage | Both buckets private with Block Public Access; pre-signed GET URLs — photos 5 min, identity docs 60 s and only to the assigned verification officer; every document URL issuance audited |
| Encryption | TLS 1.2+ everywhere; RDS, S3, ElastiCache encryption at rest (KMS); MFA secrets encrypted at app level |
| Secrets | Never in the repo; `.env` for local only; AWS Secrets Manager in staging/prod; rotation schedule |
| Rate limiting | DRF throttles backed by Redis (per user, per IP, per endpoint class: OTP, login, interests, messages, broker search) + WAF rate rules |
| Payment webhooks | Provider signature verification with constant-time compare; timestamp tolerance; unique `(provider, event_id)`; processing in a transaction; reconciliation job |
| Audit logging | `audit_logs` insert-only; actor, role, action, target, reason, redacted before/after, IP, request ID |
| Logging hygiene | No message bodies, OTPs, passwords, tokens, document data, or full phone/email in logs |
| Dependency security | Pinned dependencies and lockfiles; CI fails on known vulnerabilities in production dependencies (`pip-audit`, `npm audit --omit=dev --audit-level=high`); weekly Dependabot updates for pip, npm, pub, Actions and Docker; container image scanning in Phase 7 (policy in §6.4) |
| Backup & recovery | RDS PITR, S3 versioning, encrypted backups, quarterly restore drill, documented incident response |

## 3. Threat review checklist

Each item gets automated tests (`tests/backend/security/`) and is re-reviewed in Phase 7.

| Threat | Scenario | Mitigation | Test |
|---|---|---|---|
| Candidate data exposure | Search/profile API returns phone, email, exact DOB, employer, storage keys | Output whitelists; visibility tiers; no PII in list endpoints | Assert forbidden keys absent from every public serializer response |
| Broker privilege escalation | Broker reads a candidate who is not their client, or after revocation; staff exceeds role; broker exports directory | Selector scoping on active `broker_clients`; staff permission checks; pagination caps + velocity alerts; no export endpoint | Revoked broker gets 404; staff without permission gets 403; page size capped |
| Guardian permission abuse | Guardian edits non-granted fields, sends interest without scope, shares contact, deletes account | Scope + field checks; candidate-only actions hard-coded | Each candidate-only action returns 403 for guardian |
| Unauthorised chat access | Non-mutual user posts/reads messages; blocked user keeps chatting; WS connect with stolen ID | Connection + block checks on every REST/WS call; one-time WS tickets | Chat 403 before accept, after block, after end |
| ID document exposure | Documents via public URL, broker/moderator access, URL leakage | Separate bucket, officer-only 60-s URLs, audit, retention purge | Non-officer roles cannot obtain URLs |
| IDOR | Sequential/guessable IDs, accessing others' interests/invoices/notifications | UUIDs + ownership scoping, 404 on foreign objects | Cross-account access matrix tests |
| API authorisation failures | Missing permission class on new endpoint | Global default `IsAuthenticated` + explicit `permission_classes` required; CI test enumerates URL patterns and fails if any lacks declared permissions | URL-pattern permission audit test |
| Payment fraud | Client calls activation directly; replayed webhook | No activation endpoint; signature + idempotency | Replayed webhook processed once; unsigned rejected |
| Fake / underage profiles | Impersonation, minors | OTP, ID verification, 18+ checks, duplicate detection (phone, photo hash), reports | DOB < 18 rejected |
| Spam / harassment | Mass interests or messages | Daily interest caps, message rate limits, block/report, repeat-offender actions | Throttle tests |

## 4. Privacy rights and retention (defaults pending D-12)

| Data | Proposed retention |
|---|---|
| Active profile | While account active |
| Deleted account | Soft-deleted immediately (hidden), purged after 30 days, except records with legal retention |
| Identity documents | Purged 90 days after verification decision; decision metadata kept |
| Chat messages | Kept while connection exists; purged 180 days after connection ends or account deletion |
| Moderation evidence | 2 years after case closure |
| Payment records / invoices | As required by tax law (typically 5–7 years) |
| Audit logs | 2 years minimum |

Users can view/correct profile data, export their data, withdraw consents, pause, hide, block, report and delete their account.

## 5. Analytics privacy

Aggregated/pseudonymised analytics; no message contents or document values in events; restricted raw-event access; documented retention; no automated decisions with legal effect without human review.

## 6. Phase 1 implementation notes

### 6.1 Implemented controls

| Control | Where |
|---|---|
| Password **and** mobile OTP on every sign-in (D-16): password checked first, then an OTP to the registered mobile bound to a signed 10-minute challenge that dies if the password changes; `send-otp` refuses `login`; generic errors; temporary lockout after repeated wrong passwords or codes (`auth.lockout_minutes`) | `backend/authentication/services.py`, `test_login.py` |
| Password change needs the current password + step-up OTP and signs out other devices; email change needs the current password + step-up OTP; passwords cannot be removed | `services.change_password`, `test_account_security.py` |
| Account recovery needs a code sent by SMS **and** a code sent by email, then signs out every device; the request response is identical for unknown accounts; suspended accounts get no codes | `services.request_password_reset` / `reset_password`, `test_account_security.py` |
| OTP hashed with HMAC (`OTP_HMAC_KEY`), 5-min expiry, 5 attempts, single use, 3 sends / 10 min / phone, per-IP limit, 30-s resend cool-down | `backend/authentication/otp.py`, `test_otp.py` |
| JWT access 10 min / refresh 14 days with rotation and blacklist; one `UserSession` per sign-in; reuse of a rotated refresh token revokes that session; logout, logout-all, per-device revoke; suspension revokes every session immediately | `backend/authentication/tokens.py`, `test_sessions.py` |
| TOTP MFA required for all privileged roles before any admin API call (`amr` claim); 8 hashed one-time recovery codes; TOTP secret encrypted with `FIELD_ENCRYPTION_KEY` | `backend/authentication/mfa.py`, `permissions.py`, `test_mfa.py` |
| Every URL pattern must declare permissions — a test enumerates all routes and fails otherwise; role × endpoint matrix | `test_permissions_audit.py` |
| Audit log and consent records are insert-only in the application: model `save`/`delete` and queryset `update`/`delete` raise. Database-level enforcement is listed in §6.5 | `backend/core/models.py`, `test_immutability.py` |
| Admin user list masks phone and email; the full record is only on the detail endpoint, and each view is audited | `backend/authentication/admin_api.py` |
| Console SMS provider (writes OTPs to the log) and the `dev_code` echo work only when `ENVIRONMENT` is development/test; `seed_dev_data` refuses to run elsewhere | `backend/notifications/providers.py`, `backend/authentication/views.py` |
| No default credentials: the first super admin is created with `create_super_admin`; the password is typed twice at a prompt or read from a named environment variable (`--password-env`), never a command-line argument, and checked against the password policy. TOTP enrolment happens at first sign-in. `seed_dev_data` (development only) uses `DEV_SEED_PASSWORD` or prints a random password once | `create_super_admin.py`, `seed_dev_data.py`, `test_management_commands.py` |
| Release mobile builds refuse a non-https API URL; Android disables backups (`allowBackup=false`); cleartext only to the emulator host in debug builds | `mobile_app/lib/app/config.dart`, `android/app/src/` |

### 6.2 Web session design (BFF)

- Browsers never hold a token in JavaScript. Each Next.js app's server routes call the backend and store access/refresh tokens in `HttpOnly; Secure; SameSite=Strict` cookies, with the `__Host-` prefix in production (host-only, path `/`, cannot be set by a subdomain). The registration verification token and the MFA challenge token are also HttpOnly cookies.
- State-changing BFF requests need a double-submit CSRF token (constant-time compare) and an `Origin` matching the app's host.
- The authenticated proxy only forwards to a per-app allow-list of backend path prefixes and rejects traversal-looking segments; the admin API is reachable only through the admin dashboard.
- Each app accepts only its own workspaces. If, for example, a broker signs in on the candidate portal, the new session is revoked at once and the cookies are not set.
- Security headers on every page: CSP, `X-Frame-Options: DENY` and `frame-ancestors 'none'`, `nosniff`, `Referrer-Policy`, no `X-Powered-By`. **Known gap:** the CSP allows `'unsafe-inline'` scripts because Next.js injects inline bootstrap scripts; a nonce-based CSP is a Phase 7 hardening item.

### 6.3 Mobile token storage

Tokens are stored only in flutter_secure_storage — Android Keystore-backed encrypted storage, iOS Keychain with `first_unlock_this_device` (not synced to iCloud or restored to another device). They are never logged or written to shared preferences. The access token is refreshed once on a `401` behind a single-flight lock, because refresh tokens rotate and a parallel refresh with a used token would revoke the session. Sign-out always clears local tokens, even when offline.

### 6.4 Dependency audit policy and accepted risks

- CI fails on any known vulnerability of severity high or above in production dependencies (backend `prod.txt`, web dependencies excluding dev).
- Dev-only findings are reviewed when they appear and either fixed or recorded here with a reason and a review date.

| Finding | Status |
|---|---|
| PostCSS (bundled in Next.js) advisory | Fixed: npm override to 8.5.33 |
| Vite / Vitest dev-server advisories | Fixed: Vitest 4.1.12, Vite 7.3.8 |
| `cross-spawn` 7.0.6 (critical, via ESLint, dev-only) | **Accepted until 2026-12-12.** It affects Windows command-line argument handling only; it runs in lint tooling on developer machines and Linux CI, never in production. The fixed release (7.1.x) was published on 2026-11-28; we wait two weeks before adopting new releases of build tooling, then upgrade. |

### 6.5 Open items before production

1. **Client IPs behind proxies.** Rate limits and audit logs use `X-Forwarded-For`, trusting exactly `NUM_PROXIES` hops (`core/request_meta.client_ip`). The web BFF forwards the header it received. In production, the load balancer must overwrite or append the client address and `NUM_PROXIES` must equal the real number of hops in front of Django (load balancer + BFF), confirmed during Phase 7 deployment. A web app exposed directly to the internet without a proxy would let a client choose its own apparent IP for rate-limit purposes.
2. **Lost mobile number.** Self-service recovery needs the registered mobile (SMS code) and email (email code). A user who has lost the number itself needs a support-assisted number change with identity re-check — proposed for Phase 2, awaiting product-owner approval. The email recovery code is sent through the configured email backend; production email delivery (SES or similar) is a Phase 7 integration.
3. **Database-level immutability** for audit and consent tables (revoke `UPDATE`/`DELETE` from the application's database role, or triggers), **nonce-based CSP** (§6.2), **container image scanning**, **WAF rules** and **secrets in AWS Secrets Manager** are Phase 7 items.
4. **Real SMS provider** needs TRAI DLT registration of the sender ID and templates before Indian launch.
5. **Legal review** of the terms, privacy policy, consent texts and retention periods (see the note at the top of this document).

Each open item above now has a backlog task:

| Item | Task |
|---|---|
| 1 (client IP) | SEC-01.13 |
| 2 (lost mobile number) | SEC-05.06 / SD-12 |
| 3 (DB immutability) | SEC-03.04 |
| 3 (nonce CSP) | SEC-07.13 |
| 3 (container scanning) | SEC-07.12 |
| 3 (WAF) | SEC-01.04 / .05 |
| 3 (Secrets Manager) | SEC-02.08 |
| 4 (SMS / DLT) | SEC-05.08 |
| 5 (legal review) | SEC-10.08 and the PRIVACY_AND_DATA_PROTECTION note |
