# THUDAKKAM — Security & Privacy Design

> Status: **Draft for approval** · Source: PDF §14 + Master Prompt security requirements.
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
| Authentication factors (D-16) | Mobile OTP required on every login; optional password (Argon2, min length 10, common-password/similarity validators) is an additional factor only; privileged roles add TOTP |
| Brute force | Per-account failed-attempt counter with progressive lockout; per-IP throttles; generic error messages |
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
| CSRF | Cookie-authenticated web calls use CSRF tokens + `SameSite=Strict`; bearer-token mobile calls are not cookie-based |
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
| Dependency security | Pinned dependencies, `pip-audit` / `npm audit`, Dependabot, container image scanning |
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
