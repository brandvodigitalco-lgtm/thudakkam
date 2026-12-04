# THUDAKKAM — Security Test Plan

> Status: **Proposed for product-owner review (2026-12-04).** Tests marked **Exists** are automated today and pass in CI (backend 302, web BFF 22, Flutter 39 tests; E2E smoke). Everything else is planned and linked to a task in [SECURITY_BACKLOG](SECURITY_BACKLOG.md).

## 1. Purpose

This plan defines the security tests that prove each control works and keep it working. It also defines how tests trace to requirements and tasks (SECURITY_BACKLOG §6).

## 2. Rules

1. **Synthetic data only.** Test fixtures, seed data, staging and penetration tests use generated people and documents (rule 10). No production personal data is ever copied into a test environment.
2. **No destructive security testing against production.** Fuzzing, scanning, load and DoS-style tests, WAF bypass attempts and exploit attempts run against local, CI or staging only. Production checks are limited to passive, read-only verification (headers, TLS, DNS, origin lock), done with written approval.
3. **Third-party rules.** Testing that targets Cloudflare, AWS or provider sandboxes follows each vendor's published testing policy. A penetration test needs written rules of engagement signed by the product owner.
4. **Every security fix gets a regression test** that fails before the fix and passes after it. The test ID is added to this plan and the backlog task.
5. **Security tests run in CI** where they can (unit, API, BFF, scanners). Staging-only tests run before each release candidate and after edge or network changes.
6. **A control counts as implemented only when its tests pass** in the environment where it applies (SECURITY_BACKLOG §1).

## 3. Test catalogue

Columns: test ID · what it proves · level (U = unit, A = API/integration, B = BFF, E = E2E, S = staging, X = external) · task · status.

### 3.1 Edge (Cloudflare)

| ID | Test | Level | Task | Status |
|---|---|---|---|---|
| ST-EDGE-01 | Public hostnames resolve to Cloudflare; a direct request to the ALB or origin from a non-Cloudflare address fails; no DNS-only record exposes an origin | S | SEC-01.01, .03 | Planned |
| ST-EDGE-02 | HTTP → HTTPS redirect; TLS 1.0/1.1 refused; Full (strict) certificate validation; HSTS present once | S | SEC-01.02 | Planned |
| ST-EDGE-03 | Sample OWASP payloads (SQLi, XSS, traversal) blocked by managed rules; each custom rule has positive and negative cases; E2E passes with rules in block mode | S | SEC-01.04, .05 | Planned |
| ST-EDGE-04 | Each rate-limit group returns 429 above its threshold; a parallel realistic-traffic replay from one IP is not blocked; API paths never receive a JS challenge | S | SEC-01.06 | Planned |
| ST-EDGE-05 | Security headers on every hostname and response type (CSP, nosniff, frame-ancestors, Referrer-Policy, Permissions-Policy, HSTS); no conflicting duplicates | S / U | SEC-01.10, SEC-07.13 | Partial — origin header tests exist in `test_core_api.py` |
| ST-EDGE-06 | Crawl of staging: `cf-cache-status` is never `HIT` on API, BFF, WebSocket or authenticated routes, or on any response with `Set-Cookie` | S | SEC-01.11 | Planned |
| ST-EDGE-07 | Admin hostname requires Cloudflare Access; `/api/v1/admin/*` is blocked on other hostnames | S | SEC-01.05, .15 | Planned |
| ST-EDGE-08 | `CF-Connecting-IP` mode: spoofed `X-Forwarded-For` / `CF-Connecting-IP` from a non-Cloudflare source cannot change the IP used for throttles and audit; unit tests for each `CLIENT_IP_SOURCE` mode | U / S | SEC-01.13 | Partial — `NUM_PROXIES` hop trust tested in `test_core_api.py` |
| ST-EDGE-09 | Turnstile: missing or invalid token rejected server-side on web register, login and reset; mobile flows unaffected | B / A | SEC-01.07 | Planned |

### 3.2 Network and cloud

| ID | Test | Level | Task | Status |
|---|---|---|---|---|
| ST-NET-01 | RDS and ElastiCache are not publicly accessible (IaC policy + external port check from the internet fails) | S / IaC | SEC-02.03, .04, SEC-03.01 | Planned |
| ST-NET-02 | All buckets: Block Public Access on; anonymous GET denied; non-TLS denied; only listed roles can read; identity-document bucket readable by the verification role only | S / IaC | SEC-02.07, SEC-09.01 | Planned |
| ST-NET-03 | No security group allows `0.0.0.0/0` inbound (except the documented ALB-from-Cloudflare list) or port 22; ECS Exec disabled in production | IaC | SEC-02.04, .05 | Planned |
| ST-NET-04 | Staging credentials and tokens cannot read or modify production resources (AWS, Cloudflare, Secrets Manager) | S | SEC-02.09, SEC-01.16, SEC-06.13 | Planned |
| ST-NET-05 | An app task cannot connect out on non-HTTPS ports; AWS API calls use VPC endpoints | S | SEC-02.06 | Planned |
| ST-NET-06 | SCP denial verified (e.g. disallowed region); CloudTrail event lands in the archive; archive delete attempt fails; no IAM user access keys | S | SEC-02.01, .02, .10 | Planned |
| ST-NET-07 | Local compose: Postgres and Redis not reachable from another host | U (manual) | SEC-02.12 | Planned |

### 3.3 Database

| ID | Test | Level | Task | Status |
|---|---|---|---|---|
| ST-DB-01 | Production settings refuse to start without `sslmode=verify-full`; a server with `force_ssl` rejects a plaintext connection | U / S | SEC-03.02 | Planned |
| ST-DB-02 | App role cannot run DDL; app role cannot `UPDATE`, `DELETE` or `TRUNCATE` `audit_logs` / `consent_records` (local PostgreSQL with roles); `migrate` refuses to run as the app role | A | SEC-03.03, .04 | Planned (app-level immutability **Exists**: `test_immutability.py`) |
| ST-DB-03 | Restore drill: point-in-time restore succeeds in an isolated environment; RPO and RTO measured and recorded | S | SEC-03.06, .07 | Planned |
| ST-DB-04 | Instance, snapshots and backup copies are encrypted with the expected KMS keys | IaC / S | SEC-03.01, .06 | Planned |
| ST-DB-05 | CI migration safety check fails on an unmarked destructive operation; `makemigrations --check` passes | CI | SEC-03.09 | Planned |
| ST-DB-06 | Lint fails on string-formatted SQL; fuzzed search and filter parameters cause no errors or data leaks | CI / A | SEC-03.11 | Partial — ruff `S608` exists |
| ST-DB-07 | pgaudit records DDL and owner/break-glass sessions; app-role DML bind values are not logged | S | SEC-03.08 | Planned |
| ST-DB-08 | `statement_timeout` cancels a long query for the app role | A | SEC-03.05 | Planned |

### 3.4 Data protection and privacy

| ID | Test | Level | Task | Status |
|---|---|---|---|---|
| ST-DATA-01 | Forbidden fields absent from every public, list and audience serializer response (phone, email, exact DOB, storage keys, document data); no serializer uses `__all__` | A | SEC-04.02 | Partial — admin list masking tested in `test_admin_api.py` |
| ST-DATA-02 | Log redaction: a request containing a password, OTP, token, cookie, card number and document number produces redacted log output; E2E log capture contains no seed passwords or OTPs (outside the dev console provider); cache keys contain no personal data | U / E | SEC-04.04, SEC-10.01, SEC-03.14 | Planned |
| ST-DATA-03 | Error tracker payloads are scrubbed (no personal data, tokens or bodies) | U | SEC-04.04, SEC-10.05 | Planned |
| ST-DATA-04 | Signed URLs expire (photos 5 min, documents 60 s) and are issued only after authorisation | A | SEC-04.06 | Planned |
| ST-DATA-05 | Export contains only the requester's data, requires a step-up, link expires, request is audited | A | SEC-04.08 | Planned |
| ST-DATA-06 | Frozen-time tests: deletion hides immediately and purges on schedule across DB rows, S3 objects and caches; each retention job purges its class; legal hold pauses purges | A | SEC-03.10, SEC-04.09 | Planned |
| ST-DATA-07 | Consent withdrawal takes effect on the next request (guardian, broker, contact sharing) | A | SEC-04.10 | Planned |
| ST-DATA-08 | Analytics event schema rejects C2–C5 fields | U | SEC-04.05 | Planned |
| ST-DATA-09 | Each sensitive read creates exactly one audit entry with actor, role, target, reason and request ID | A | SEC-04.07, SEC-03.12 | Partial — admin user detail audit exists |
| ST-DATA-10 | Every model field is classified (registry test) | U | SEC-04.01 | Planned |
| ST-DATA-11 | Key-ring rotation: values encrypted with an old key decrypt; the rotation command re-encrypts; a retired key no longer decrypts | U | SEC-04.03 | Planned (single-key TOTP secret encryption exists, without a dedicated test) |
| ST-DATA-12 | CI fails if a known advertising or tracking SDK appears in web or mobile dependencies | CI | SEC-04.11 | Planned |

### 3.5 Authentication

| ID | Test | Level | Task | Status |
|---|---|---|---|---|
| ST-AUTH-01 | Sign-in requires the correct password **and** the mobile OTP; no token is issued after the password alone | A / B / E | SEC-05.01 | **Exists** — `test_login.py`, `bff.test.ts`, `web_smoke.js` |
| ST-AUTH-02 | No OTP-only or password-free route: `send-otp` refuses `login`; the BFF forces registration purpose | A / B | SEC-05.01 | **Exists** — `test_login.py`, `bff.test.ts` |
| ST-AUTH-03 | Repeated wrong passwords or codes lock the account temporarily; generic errors for unknown accounts | A | SEC-05.01 | **Exists** — `test_login.py` |
| ST-AUTH-04 | OTP hashing, expiry, attempt limit, single use, per-phone and per-IP limits, resend cool-down | U / A | SEC-05.01 | **Exists** — `test_otp.py` |
| ST-AUTH-05 | Refresh rotation; reuse of a rotated token revokes the session; logout, logout-all, per-device revoke | A | SEC-05.01 | **Exists** — `test_sessions.py` |
| ST-AUTH-06 | Privileged roles must complete TOTP before any admin API call; recovery codes are single-use | A | SEC-05.01, SEC-01.15 | **Exists** — `test_mfa.py` |
| ST-AUTH-07 | Password change (current password + step-up) and recovery (SMS + email codes) sign out other or all devices | A / E | SEC-05.01 | **Exists** — `test_account_security.py`, `web_smoke.js` |
| ST-AUTH-08 | A new-device or new-country sign-in triggers an out-of-band notification and session flag; a known device does not | A | SEC-05.02 | Planned |
| ST-AUTH-09 | Password change, reset, email change (old and new address), MFA reset and new device queue email **and** SMS notifications | A | SEC-05.03 | Planned (gap: no test asserts the password-change notification today) |
| ST-AUTH-10 | One IP failing across many accounts is throttled; other users unaffected; leaked-credential header honoured only through Cloudflare | A / S | SEC-05.04, SEC-01.08 | Planned |
| ST-AUTH-11 | Admin idle timeout ends the session; absolute admin lifetime enforced | A | SEC-05.01, SEC-05.05 | Partial — idle timeout tested in `test_sessions.py` |
| ST-AUTH-12 | Registration duplicate-number and duplicate-email responses reveal no other account detail and are rate-limited | A | SEC-04.12 | Planned |
| ST-AUTH-13 | High-risk admin actions without a fresh step-up return `step_up_required` | A | SEC-05.05 | Planned |
| ST-AUTH-14 | Lost-mobile recovery flow (after SD-12 approval) | A | SEC-05.06 | Planned |
| ST-AUTH-15 | JWT key rotation overlap window | U | SEC-05.07 | Planned |

### 3.6 API and application

| ID | Test | Level | Task | Status |
|---|---|---|---|---|
| ST-API-01 | Every URL pattern declares permissions (meta-test) | A | SEC-07.04 | **Exists** — `test_permissions_audit.py` |
| ST-API-02 | Cross-account IDOR matrix (§4) for profiles, photos, documents, interests, conversations, messages, notifications, invoices, payments, subscriptions, broker clients, guardian links; foreign objects → 404 | A | SEC-07.02, SEC-03.12, SEC-06.14 | Planned (per phase) |
| ST-API-03 | Mass assignment: protected fields (status, role, verification flags, `is_staff`, owner, price) cannot be set; unknown fields rejected | A / B | SEC-07.03 | Partial — BFF `pick()` allow-list tests |
| ST-API-04 | Each throttle group returns 429 + `Retry-After` above its rate without affecting other groups; pagination caps; body and upload size limits; business-flow caps | A | SEC-07.05, .06 | Partial — OTP send limit and resend cool-down 429s tested in `test_otp.py`, `test_login.py` |
| ST-API-05 | Non-admin roles receive 403 on admin APIs | A | SEC-07.04 | **Exists** — `test_admin_api.py`, `test_mfa.py` |
| ST-API-06 | No code path fetches a user-supplied URL (lint); provider clients use fixed hosts | CI | SEC-07.07 | Planned |
| ST-API-07 | Production settings guard refuses unsafe settings; API docs and Django admin disabled; OpenAPI schema diff check | U / CI | SEC-07.08, .09 | Partial — `prod.py` guard exists |
| ST-API-08 | Malformed, slow or failing provider responses are handled (timeouts, no crash, no data corruption) | U | SEC-07.10 | Planned |
| ST-API-09 | BFF: CSRF double-submit, Origin check, path allow-list, workspace check, HttpOnly cookies, field filtering | B | SEC-07.11 | **Exists** — `web/shared/test/bff.test.ts` |
| ST-API-10 | WebSocket: no ticket → refused; ticket single-use; no mutual acceptance → refused; block or revoke closes the socket; per-connection limits | A | SEC-07.15, SEC-01.12 | Planned (Phase 5) |

### 3.7 Delegation (guardian and broker)

| ID | Test | Level | Task | Status |
|---|---|---|---|---|
| ST-DLG-01 | Five-condition check: each failing condition (inactive, no permission, out of scope, revoked or expired, disclosure not permitted) denies; meta-test that every delegate route calls `authorize_delegate` | U / A | SEC-08.01 | Planned |
| ST-DLG-02 | A delegate request immediately after revocation fails; WebSocket subscription dropped | A | SEC-08.02, SEC-04.10 | Planned |
| ST-DLG-03 | Broker responses never contain conversations, messages or contact details without explicit disclosure | A | SEC-08.03 | Planned |
| ST-DLG-04 | Broker staff cannot reach unassigned clients | A | SEC-08.05 | Planned |
| ST-DLG-05 | No broker export endpoint; pagination and daily view caps enforced; velocity alert fires | A | SEC-08.04, SEC-04.08 | Planned |
| ST-DLG-06 | Every delegate action appears in the candidate's activity list | A | SEC-08.06 | Planned |
| ST-DLG-07 | Candidate-only actions return 403 for guardians and brokers | A | SEC-08.07 | Planned |
| ST-DLG-08 | Suspended or unverified broker and staff lose access immediately | A | SEC-08.08 | Planned |

### 3.8 Payments

| ID | Test | Level | Task | Status |
|---|---|---|---|---|
| ST-PAY-01 | No THUDAKKAM page or screen renders card or UPI inputs; checkout-page CSP allows only provider domains | E / U | SEC-06.02 | Planned |
| ST-PAY-02 | Checkout ignores any client-sent amount or currency; disabled-currency prices rejected | A | SEC-06.03 | Planned |
| ST-PAY-03 | Unsigned, wrongly signed or stale webhooks → 400 and no effect | A | SEC-06.04, SEC-09.06 | Planned |
| ST-PAY-04 | A replayed webhook (same event ID) is processed once | A | SEC-06.04 | Planned |
| ST-PAY-05 | Provider status not paid → no activation | A | SEC-06.05 | Planned |
| ST-PAY-06 | Amount, currency, order or user mismatch → no activation, order in `review`, alert raised | A | SEC-06.05 | Planned |
| ST-PAY-07 | Hitting the success return URL without a verified webhook leaves the subscription `pending`; no activation endpoint exists (URL meta-test) | A / E | SEC-06.06 | Planned |
| ST-PAY-08 | Refund: 403 for non-finance roles; step-up required; dual approval above threshold; duplicate request not sent twice | A | SEC-06.07 | Planned |
| ST-PAY-09 | Reconciliation reports seeded mismatches (missing webhook, amount mismatch, orphan entitlement) | A | SEC-06.08 | Planned |
| ST-PAY-10 | Database schema and log scans after a sandbox payment run find no card numbers, CVV or raw payloads | A / S | SEC-06.09 | Planned |
| ST-PAY-11 | AED price cannot be purchased while disabled; money handled as exact decimals, never floats | A | SEC-06.11 | Planned |
| ST-PAY-12 | Forged or replayed app-store receipts rejected (if in-app purchase is adopted) | A | SEC-06.12 | Planned |

### 3.9 Identity documents

| ID | Test | Level | Task | Status |
|---|---|---|---|---|
| ST-IDV-01 | Only the assigned verification officer with TOTP step-up can obtain a document URL; every other role (broker, guardian, moderator, other admins, owner after submission) is denied | A | SEC-09.03, SEC-09.01 | Planned |
| ST-IDV-02 | The document URL expires after 60 s, carries `no-store`, and its issuance is audited | A / S | SEC-09.03 | Planned |
| ST-IDV-03 | Wrong type (by magic bytes), polyglot files and oversized files rejected | A | SEC-09.02, SEC-07.14 | Planned |
| ST-IDV-04 | EICAR test file quarantined, never promoted to the clean prefix; user told to retry | A / S | SEC-09.02, SEC-07.14 | Planned |
| ST-IDV-05 | No serializer outside the officer endpoint contains storage keys, URLs or full document numbers | A | SEC-09.04 | Planned |
| ST-IDV-06 | Frozen-time purge deletes all object versions after the retention period and writes a deletion audit record | A | SEC-09.05 | Planned |

### 3.10 Monitoring and incident response

| ID | Test | Level | Task | Status |
|---|---|---|---|---|
| ST-MON-01 | Each alert in SECURITY_ARCHITECTURE §7.2 fires once from synthetic events in staging and links to its playbook | S | SEC-10.02, SEC-01.14, SEC-02.11, SEC-03.13, SEC-09.07 | Planned |
| ST-MON-02 | SMS daily ceiling and spend alerts fire using the sandbox provider | S | SEC-05.08 | Planned |
| ST-MON-03 | Payment fraud alerts fire from synthetic events | S | SEC-06.10 | Planned |
| ST-MON-04 | Log access restricted to security and operations roles | S | SEC-10.01 | Planned |
| ST-IR-01 | Tabletop exercise per playbook (breach, account takeover, payment fraud, document exposure, DB compromise, DDoS, cloud compromise, secret leak) with actions recorded | Exercise | SEC-10.04, SEC-01.09, SEC-10.08 | Planned |
| ST-IR-02 | Test page acknowledged within the target time | S | SEC-10.03 | Planned |

### 3.11 Scanning and assurance

| ID | Test | Level | Task | Status |
|---|---|---|---|---|
| ST-SCAN-01 | Secret scanning on every push and a one-time history scan; a planted fake secret fails CI | CI | SEC-07.12, SEC-02.08 | Planned |
| ST-SCAN-02 | Container image scan fails on high or critical vulnerabilities with a fix available | CI | SEC-07.12, SEC-02.13 | Planned |
| ST-SCAN-03 | IaC scan (Terraform: public resources, open security groups, unencrypted storage) | CI | SEC-07.12, SEC-01.17, SEC-02.03 | Planned |
| ST-SCAN-04 | OWASP ZAP baseline scan against staging; findings triaged | S | SEC-07.12 | Planned |
| ST-SCAN-05 | Dependency audit (`pip-audit`, `npm audit --omit=dev --audit-level=high`); unpinned GitHub Actions lint | CI | SEC-07.16 | Partial — dependency audits **exist** in CI |
| ST-SCAN-06 | External penetration test and re-test of fixes | X | SEC-07.17 | Planned |

## 4. IDOR / authorisation matrix template

For each object type, every actor below is tested for list, read, create, update, delete and special actions. The expected result is written in each cell: ✓ allowed, 404 hidden, 403 forbidden, or *fields* (a reduced field set).

| Actor ↓ / Object → | Profile | Photos | ID docs | Interests | Conversation | Messages | Invoices | Payments | Broker clients |
|---|---|---|---|---|---|---|---|---|---|
| Owner | | | | | | | | | |
| Other candidate (no relation) | | | | | | | | | |
| Mutual connection | | | | | | | | | |
| Blocked user | | | | | | | | | |
| Guardian, with scope | | | | | | | | | |
| Guardian, without scope / revoked | | | | | | | | | |
| Broker, with consent | | | | | | | | | |
| Broker, without consent / revoked / suspended | | | | | | | | | |
| Broker staff, unassigned | | | | | | | | | |
| Moderator | | | | | | | | | |
| Verification officer, assigned / unassigned | | | | | | | | | |
| Finance admin | | | | | | | | | |
| Super admin without reason | | | | | | | | | |

Each feature phase fills in its columns. The matrix lives as parametrised tests in `tests/backend/security/`.

## 5. Tooling

| Purpose | Tool | Where |
|---|---|---|
| Backend unit, API and security tests | pytest + Django test client | CI (`backend` job), local |
| BFF tests | Vitest | CI (`web` job) |
| E2E | Playwright (`tests/e2e/web_smoke.js`) | Local and staging |
| Mobile | `flutter test` | CI (`mobile` job) |
| Static analysis | ruff (incl. `S` bandit rules), ESLint, `dart analyze` | CI |
| Dependencies | `pip-audit`, `npm audit`, Dependabot | CI (exists) |
| Secrets | gitleaks (proposed) | CI |
| Containers and IaC | Trivy and/or Checkov (proposed) | CI |
| DAST | OWASP ZAP baseline (proposed) | Staging |
| Edge checks | Scripted `curl` / TLS checks (proposed) | Staging, passive production checks |

## 6. Environments

| Environment | Allowed tests |
|---|---|
| Local / CI | All automated tests, fuzzing, scanners (synthetic data) |
| Staging | Above plus DAST, edge tests, rate-limit tests, alert simulations, the penetration test (synthetic data, approved schedule) |
| Production | Passive verification only (headers, TLS, DNS, origin-lock check, configuration review) with written approval. **No destructive or load testing** |

## 7. Regression policy

- Every vulnerability fix lands with a test named after the finding (e.g. `test_sec_finding_2027_001_*`), referenced in this plan.
- A failing security test blocks the merge. It is never skipped or quarantined to get a green build.

## 8. External assessment (SEC-07.17)

- **Scope:** the four web apps, the REST and WebSocket API, the mobile apps (Android and iOS builds), and the AWS and Cloudflare configuration review in staging.
- **Method:** grey-box with role-based accounts for every actor in §4.
- **Rules of engagement:** dates, source addresses, contacts, prohibited actions (no social engineering of staff without separate approval; no production testing), data handling, and report format.
- **Exit:** no open critical or high findings at launch, or written risk acceptance by the product owner; re-test report attached.
- Passing an assessment shows that tested controls worked at that time. It is not a certification that the platform is secure or compliant.

## 9. Schedule

| When | Tests |
|---|---|
| Every push / PR | Unit, API, BFF, mobile, scanners (once added), migration checks |
| Each feature phase | That phase's IDOR matrix columns, delegation, payments or document tests |
| S1 staging build | Edge, network, database, alert tests |
| Each release candidate | E2E, ZAP baseline, edge regression |
| Phase 7 | Restore drill, tabletop exercises, external penetration test |
| Quarterly after launch | Restore drill, access review, alert re-test |
