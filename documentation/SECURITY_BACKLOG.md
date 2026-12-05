# THUDAKKAM — Security Backlog & Gap Analysis

> Status: **Proposed for product-owner review (2026-12-04). Nothing in this document has been purchased, provisioned or changed in any environment.**
> This document adds to the product requirements; it replaces none of them. It is the single list of security work. Design detail lives in the linked documents:
> [SECURITY_ARCHITECTURE](SECURITY_ARCHITECTURE.md) · [CLOUD_INFRASTRUCTURE](CLOUD_INFRASTRUCTURE.md) (includes the Cloudflare plan) · [DATABASE_SECURITY](DATABASE_SECURITY.md) · [PAYMENT_SECURITY](PAYMENT_SECURITY.md) · [PRIVACY_AND_DATA_PROTECTION](PRIVACY_AND_DATA_PROTECTION.md) · [SECURITY_TEST_PLAN](SECURITY_TEST_PLAN.md) · [INCIDENT_RESPONSE_PLAN](INCIDENT_RESPONSE_PLAN.md) · [SECURITY](SECURITY.md) (existing controls and threat review)
>
> Completing this backlog does not make the platform "fully secure" or "compliant". Those claims need an independent assessment (task SEC-07.17) and a legal review.

## 1. How to read this backlog

**Priorities**

| Priority | Meaning |
|---|---|
| **P0** | Required before any public launch, including a public beta or pilot with real users |
| **P1** | Required before the release of the feature it protects |
| **P2** | Hardening, to be done soon after launch |
| **P3** | Future enhancement |

These priorities are for security tasks only. PROJECT_PLAN §9 keeps its own P0–P2 scale for product backlog items.

**Phases** use the roadmap numbers (2–7). Security work that does not belong to one feature runs in a parallel security track, defined in DEVELOPMENT_ROADMAP §6:

| Track milestone | When | Contents |
|---|---|---|
| **S0: code and CI** | During Phase 2 | Code and CI controls that need no paid service or infrastructure |
| **S1: staging environment** | Before anyone outside the team uses any environment | AWS staging account, Cloudflare staging configuration, IaC, scanning. Needs approval of SD-1 to SD-7 because it creates paid resources |
| **S2: launch gate** | Phase 7 | Production build-out, independent assessment, drills |

A critical control is never postponed just because its feature comes in a later phase. If a later feature depends on it, the control is scheduled first. For example, the delegation checks (SEC-08.01) must be merged before the first guardian endpoint.

**Status values**

| Status | Meaning |
|---|---|
| **Implemented & tested (Phase 1)** | Code exists and automated tests prove it; the evidence is named |
| **Partial** | Some of the control exists; the gap is stated |
| **Not started** | Nothing exists yet |

Nothing is marked implemented on the strength of design alone.

**Task fields:** ID · title · priority · phase · complexity (S/M/L/XL) · responsible module · dependencies · status, then *What* (description), *Implement* (implementation requirements), *Accept* (acceptance criteria), *Tests* (IDs from SECURITY_TEST_PLAN) and *Docs* (documentation to update).

## 2. Inspection summary (2026-12-04)

What was inspected:

- **Documents:** the requirements PDF summary (PROJECT_PLAN), SECURITY, SYSTEM_ARCHITECTURE, DATABASE_SCHEMA, API_SPECIFICATION, PRODUCT_DECISIONS, ROADMAP and the Phase 1 report.
- **Backend:** settings (`backend/config/settings/{base,prod,test}.py`), `core/middleware.py`, `core/request_meta.py`, authentication services, views, JWT, OTP, MFA, crypto, notifications.
- **Web:** BFF (`web/shared/server/*`) and `web/shared/next-config.mjs`.
- **Infrastructure:** `docker-compose.yml`, `infrastructure/`, the Dockerfiles and `.github/workflows/`.
- **Tests:** `tests/backend`, `web/shared/test` and `tests/e2e`.

| Question | Finding |
|---|---|
| Is Cloudflare used? | **No.** Nothing references Cloudflare anywhere. The architecture showed a generic "CDN + WAF", and backlog item R-03 planned AWS CloudFront + AWS WAF. Adopting Cloudflare as the edge is an **architecture change**, recorded here and in SYSTEM_ARCHITECTURE §15. It is subject to approval of SD-1 |
| Is AWS used? | **Planned, not provisioned.** `infrastructure/aws/` and `infrastructure/deployment/` are empty. `prod.py` expects private S3 storage in `ap-south-1` (region D-8 is still open). No IaC exists |
| Is a firewall configured? | **No.** There are no security groups, NACLs or WAF rules. Local `docker-compose.yml` publishes Postgres (5432) and Redis (6379) on all host interfaces, and dev Redis has no password |
| Is a payment provider integrated? | **No.** D-6 is open, and the `payments` and `subscriptions` apps have no models |
| Existing controls | Strong authentication foundation from Phase 1 (SECURITY §6.1), all with automated tests. Production settings guard, security headers, BFF with HttpOnly cookies and CSRF, URL-permission audit test, app-level immutability for audit and consent records, `pip-audit` and `npm audit` in CI, ruff `S` (bandit) rules, non-root containers |

## 3. Gap analysis

| # | Area | Existing control (evidence) | Gap | Task(s) |
|---|---|---|---|---|
| G-1 | Edge / perimeter | None (generic "CDN + WAF" in the diagram; R-03 planned CloudFront/WAF) | No DNS, WAF, DDoS, bot or TLS-edge design or config | SEC-01.* |
| G-2 | Origin protection | None | Nothing stops direct-to-origin traffic that bypasses the edge | SEC-01.03, SEC-02.04 |
| G-3 | Rate limiting | DRF throttles: `anon` 60/min, `user` 240/min, `auth` 20/min (one scope for all auth views); OTP send limits per phone and IP in platform settings; account lockout | No separate limits for registration, login, OTP verify, password reset, search or uploads; no edge limits. (Interests and checkout have limits since Phases 2 and 6; messages since Phase 7: per minute and per day, admin settings) | SEC-01.06, SEC-07.05 |
| G-4 | Client IP trust | `client_ip()` trusts `NUM_PROXIES` hops of `X-Forwarded-For` (open item SECURITY §6.5.1) | Behind Cloudflare + ALB + BFF the hop count changes; `CF-Connecting-IP` is not used; spoofing is possible if the origin is reachable directly | SEC-01.13 |
| G-5 | Network | None | No VPC or subnet design, security groups, egress control, SSH policy or environment separation | SEC-02.* |
| G-6 | Cloud identity & audit | None | No account structure, SSO, CI deploy roles, CloudTrail or GuardDuty | SEC-02.01, .02, .10, .11 |
| G-7 | Secrets | `.env` for local only; prod settings refuse weak keys (`prod.py`); `.env` is git-ignored | No secrets manager, no rotation, no key ring for `FIELD_ENCRYPTION_KEY` (one Fernet key in `authentication/crypto.py`), no secret scanning in CI | SEC-02.08, SEC-04.03, SEC-07.12 |
| G-8 | Database transport | `DATABASES` from `dj_database_url`; no `sslmode` | No TLS enforcement or certificate verification | SEC-03.02 |
| G-9 | Database roles | One `DATABASE_URL` for migrations and the app | No separate migrator and app roles; no DB-level immutability for audit/consent (open item SECURITY §6.5.3) | SEC-03.03, SEC-03.04 |
| G-10 | Backups & restore | Targets in SYSTEM_ARCHITECTURE §9 (RPO ≤ 15 min, RTO ≤ 4 h). Phase 8: local `pg_dump`/`pg_restore` drill on synthetic data passed (DEPLOYMENT_RUNBOOK §10) | Nothing configured in the cloud; no cloud restore drill | SEC-03.06, SEC-03.07 |
| G-11 | DB audit & migration safety | Migrations policy (DATABASE_SCHEMA §7) | No pgaudit, no automated destructive-migration check, no pre-migration snapshot step | SEC-03.08, SEC-03.09 |
| G-12 | Log hygiene | JSON logs with request ID (`base.py` LOGGING); `extra` fields dropped by the formatter (Phase 8 test); OTPs never logged (Phase 7); Phase 8 scan of ~1,150 test-suite log records found no personal data | No redaction filter: an accidental `logger.info(request.data)` would log passwords or OTPs; no error-tracker scrubbing | SEC-04.04, SEC-10.01 |
| G-13 | Data classification | Principles in SECURITY §1, retention defaults in SECURITY §4 (pending D-12) | No field-level classification register; no automated check that new fields are classified | SEC-04.01 |
| G-14 | Field encryption | TOTP secrets encrypted (Fernet) | No key rotation; no plan for ID document numbers and provider payloads | SEC-04.03 |
| G-15 | Data rights | Consent ledger (immutable); session revoke; deletion request workflow (Phase 5); **self-service data export (Phase 8)** | Retention jobs off until D-12; export scope needs counsel review (OD-6) | SEC-04.08, SEC-04.09, SEC-03.10 |
| G-16 | Suspicious login | OTP rows store a device fingerprint; session list shows devices | No new-device or unusual-location detection, alert or notification | SEC-05.02 |
| G-17 | Security notifications | Password change, reset and email change call `notify()` in-app (`authentication/views.py`, `services.reset_password`) | Phase 7: security is an essential category, so in-app and email cannot be switched off and each email attempt is recorded (`sent`/`simulated`/`failed`). Still open: no live email provider or delivery confirmation; no test drives the password-change **view** end to end | SEC-05.03 |
| G-18 | Admin access | TOTP MFA, 30-min idle timeout (`authentication/jwt.py`), API docs and Django admin off in prod | No network-level gate on the admin dashboard, no absolute admin session lifetime, no step-up for high-risk admin actions | SEC-01.15, SEC-05.05 |
| G-19 | Payments | Design principles only (SECURITY §2, API spec invariants) | Everything: provider, hosted checkout, webhooks, reconciliation, refunds | SEC-06.* |
| G-20 | Object-level authorisation | Principles; URL-permission audit test (`test_permissions_audit.py`) | No domain objects yet; IDOR test matrix to be built with each phase | SEC-07.02, SEC-03.12 |
| G-21 | Delegation (guardian/broker) | Scopes designed (DATABASE_SCHEMA §4) | No single authorisation function enforcing the five conditions; revocation path not built | SEC-08.* |
| G-22 | Identity documents | Bucket and URL policy designed (SECURITY §2) | Upload pipeline, malware scan, officer assignment, retention purge not built | SEC-09.* |
| G-23 | CSP | Strict API CSP (`core/middleware.py`); web CSP with `'unsafe-inline'` scripts (known gap) | No nonce-based CSP | SEC-07.13 |
| G-24 | Supply chain & scanning | `pip-audit`, `npm audit`, Dependabot, ruff `S` | No secret scanning, container or IaC scanning, DAST, Actions pinned by SHA, or SBOM | SEC-07.12, SEC-07.16 |
| G-25 | Monitoring & IR | Health endpoints; structured logs | No alerting, paging, incident plan or regulatory notification procedure | SEC-10.*, INCIDENT_RESPONSE_PLAN |
| G-26 | Local dev exposure | Synthetic data only | Postgres and Redis ports bound to `0.0.0.0` in compose | SEC-02.12 |
| G-27 | Independent assurance | Planned in R-01 (external pentest) | Scope, vendor and timing not defined | SEC-07.17 |

## 4. Decisions needed from the product owner

Nothing below will be purchased, created or changed until it is approved (rules 12 and 18). Each decision gives a recommendation and its cost profile; prices must be confirmed with the vendor at purchase time.

| ID | Decision | Recommendation | Cost profile |
|---|---|---|---|
| **SD-1** | Use **Cloudflare** as the public edge (DNS, TLS, WAF, DDoS, rate limiting, bots), replacing CloudFront + AWS WAF in R-03 | Adopt Cloudflare, on a **paid plan that includes the managed WAF rulesets and enough rate-limiting rules**. Check the current plan matrix before buying: rule counts, rate-limit counting keys, log export and bot features differ by plan | Monthly subscription; tier to be chosen |
| **SD-2** | Origin protection method | **Option A (recommended):** AWS ALB that accepts traffic only from Cloudflare IP ranges (security group using a managed prefix list), plus Authenticated Origin Pulls (mTLS) verified at the ALB. **Option B:** Cloudflare Tunnel from private subnets, with no public ingress at all | A: ALB hourly charges. B: no ALB public ingress; runs `cloudflared` tasks |
| **SD-3** | Infrastructure-as-code tool | **Terraform/OpenTofu**, because one tool manages both AWS and Cloudflare (alternative: AWS CDK + a separate Cloudflare tool) | Free tooling; remote state in S3 with locking |
| **SD-4** | AWS account structure | AWS Organizations with separate **management**, **security/log-archive**, **staging** and **production** accounts (and optionally **dev**) | Accounts are free; services inside them are billed |
| **SD-5** | Region and residency (existing D-8) | Primary `ap-south-1` (Mumbai); backup copies in `ap-south-2` (Hyderabad), keeping data in India | Cross-region copy and storage |
| **SD-6** | AWS security services | GuardDuty (with S3 and RDS protection), Security Hub (foundational best-practices standard), AWS Config, IAM Access Analyzer, CloudTrail organisation trail. AWS Network Firewall only if SD-15 needs it | Usage-based monthly charges |
| **SD-7** | Monitoring, error tracking and paging | CloudWatch for logs, metrics and alarms. An error tracker with PII scrubbing and acceptable data residency (e.g. Sentry). A paging tool or SNS → SMS/email for on-call | Free tier to paid |
| **SD-8** | Payment provider (existing D-6) | Choose against the security criteria in PAYMENT_SECURITY §3 | Transaction fees |
| **SD-9** | Malware scanning for uploads | GuardDuty Malware Protection for S3 (managed) **or** a self-hosted ClamAV worker | Per-GB scanned, or compute + maintenance |
| **SD-10** | Independent penetration test before launch | An external tester (CERT-In empanelled auditors are a sensible shortlist for India) covering web, API, mobile and cloud configuration | One-off engagement |
| **SD-11** | Retention periods (existing D-12) | Defaults proposed in PRIVACY_AND_DATA_PROTECTION §6 | — |
| **SD-12** | Lost-mobile recovery (pending since D-16) | Support-assisted number change with identity re-check, audited, with a 24-hour delay and notification to the registered email | — |
| **SD-13** | Admin dashboard network gate | Cloudflare Access (Zero Trust) in front of the admin hostname, **in addition to** password + OTP + TOTP | Free tier may suffice for a small team; confirm seat limits |
| **SD-14** | Refund controls | Finance-admin role + TOTP step-up + reason for every refund; a second approver above a threshold you set | — |
| **SD-15** | Outbound (egress) filtering depth | Start with security-group egress limited to HTTPS through NAT, plus VPC endpoints for AWS services. Add a domain allow-list (AWS Network Firewall) later only if justified | Network Firewall is a significant fixed monthly cost |
| **SD-16** | Breached-password screening | Check new passwords against a breached-password corpus using k-anonymity (Have I Been Pwned range API) or an offline list | Free API or offline list; an external call |

## 5. Backlog

### SEC-01 — Cloudflare perimeter
Design: CLOUD_INFRASTRUCTURE §3–§5. Cloudflare is a first layer only. Backend authentication, authorisation, throttling and validation stay mandatory and are tested without Cloudflare in front.

#### SEC-01.01 Cloudflare account, zone, proxied DNS, DNSSEC and CAA
`P0` · Phase S1 · Complexity M · Module `infrastructure/cloudflare` · Depends SD-1 · Status Not started
- **What:** Put the THUDAKKAM domain on Cloudflare with every public web/API hostname proxied (orange-cloud).
- **Implement:**
  - *Manual:* create the account (owner + one backup admin, both with hardware-key or TOTP 2FA), buy the plan, change nameservers at the registrar.
  - *IaC:* DNS records, DNSSEC, CAA records limiting certificate issuers. Origin hostnames are never published as DNS-only records.
- **Accept:** every public hostname resolves to Cloudflare; DNSSEC validates; no DNS-only record points at an origin.
- **Tests:** ST-EDGE-01 · **Docs:** CLOUD_INFRASTRUCTURE §3

#### SEC-01.02 TLS and HTTPS policy
`P0` · Phase S1 · Complexity S · Module `infrastructure/cloudflare` · Depends SEC-01.01 · Status Not started
- **What:** End-to-end encrypted, verified TLS.
- **Implement:**
  - SSL mode **Full (strict)**; minimum TLS 1.2; TLS 1.3 on; Always Use HTTPS; automatic HTTPS rewrites.
  - HSTS stays owned by the origin (Django already sends one year with preload); the edge must not send a conflicting value.
  - Origin certificate from ACM on the ALB (option A) or Cloudflare Origin CA.
- **Accept:** HTTP redirects to HTTPS; TLS 1.0/1.1 handshakes fail; the edge→origin hop validates the certificate.
- **Tests:** ST-EDGE-02 · **Docs:** CLOUD_INFRASTRUCTURE §3.2

#### SEC-01.03 Origin protection
`P0` · Phase S1 · Complexity M · Module `infrastructure/aws`, `infrastructure/cloudflare` · Depends SD-2, SEC-02.04 · Status Not started
- **What:** The origin accepts traffic only from Cloudflare.
- **Implement:**
  - *Option A:* ALB security group allows 443 only from a managed prefix list of Cloudflare ranges (updated by IaC from Cloudflare's published list); Authenticated Origin Pulls with mTLS verified by an ALB trust store.
  - *Option B:* Cloudflare Tunnel with no public ingress.
  - Either way, the ALB DNS name and any origin IP are never published.
- **Accept:** a direct request to the ALB or origin from outside Cloudflare fails (timeout or TLS rejection); requests through the hostname succeed.
- **Tests:** ST-EDGE-01, ST-EDGE-08 · **Docs:** CLOUD_INFRASTRUCTURE §3.3

#### SEC-01.04 WAF managed rulesets (Cloudflare Managed + OWASP Core)
`P0` · Phase S1 → 7 · Complexity M · Module `infrastructure/cloudflare` · Depends SD-1 (plan must include them) · Status Not started
- **What:** Block common web attacks at the edge.
- **Implement:**
  - Enable the Cloudflare Managed Ruleset and the OWASP Core Ruleset in **log mode** on staging, review false positives against the E2E suite for at least two weeks, then switch to block.
  - Start OWASP at the lowest paranoia level and tune the anomaly threshold.
  - Each exception is written down (rule ID, path, reason, review date) in CLOUD_INFRASTRUCTURE §4.4.
- **Accept:** sample OWASP payloads are blocked in staging; the full E2E suite passes with the rules in block mode.
- **Tests:** ST-EDGE-03 · **Docs:** CLOUD_INFRASTRUCTURE §4

#### SEC-01.05 Custom WAF rules
`P0` · Phase S1 · Complexity S · Module `infrastructure/cloudflare` · Depends SEC-01.04 · Status Not started
- **What:** Rules specific to THUDAKKAM.
- **Implement:**
  - Allow only the HTTP methods the app uses.
  - `/api/v1/admin/*` is only reachable through the admin hostname.
  - Block `/api/docs` and `/api/schema` on production hostnames (the origin already disables them, as defence in depth).
  - Payment webhook paths skip challenges but stay rate-limited and are signature-checked at the origin.
  - No country blocking by default: diaspora users are expected. Any geo rule needs approval.
- **Accept:** each rule has a positive and a negative test in staging.
- **Tests:** ST-EDGE-03, ST-EDGE-07 · **Docs:** CLOUD_INFRASTRUCTURE §4.3

#### SEC-01.06 Edge rate-limiting rules (per endpoint group)
`P0` · Phase S1 · Complexity M · Module `infrastructure/cloudflare` · Depends SD-1, SEC-07.05 · Status Not started
- **What:** Separate edge limits for registration, login, OTP request, OTP verification, password reset, profile search, interests, messaging, uploads and checkout initiation. There is **no blanket site-wide limit**.
- **Implement:**
  - Thresholds and actions per CLOUD_INFRASTRUCTURE §5. They are per IP, set generously because Indian mobile carriers put many users behind shared (CGNAT) addresses.
  - Precise per-account and per-phone limits stay in the backend (SEC-07.05).
  - API and mobile paths answer **429** (never a JavaScript challenge, which a mobile client cannot solve). Browser page routes may use a managed challenge.
  - Groups are combined into as few rules as the plan allows.
- **Accept:** each group returns 429 above its threshold in a staging load script, while a realistic-traffic replay (the E2E suite run in parallel from one IP) is not blocked.
- **Tests:** ST-EDGE-04 · **Docs:** CLOUD_INFRASTRUCTURE §5

#### SEC-01.07 Bot protection and Turnstile on web auth forms
`P1` · Phase S1 · Complexity M · Module `infrastructure/cloudflare`, `web/shared` (BFF), `backend/authentication` · Depends SEC-01.01 · Status Not started
- **What:** Reduce automated registrations, logins and password resets from browsers.
- **Implement:**
  - Bot Fight Mode or Super Bot Fight Mode, whichever the plan offers, scoped so it never challenges `/api/*` calls from the mobile app.
  - Turnstile widget on web register, login and password-reset forms. The token is verified **server-side** by the BFF or backend; the browser's word is never trusted.
  - Mobile app attestation (Play Integrity / App Attest) is a separate P3 item (SEC-05.09).
- **Accept:** a missing or invalid Turnstile token is rejected server-side; the mobile flows are unaffected.
- **Tests:** ST-EDGE-09 · **Docs:** CLOUD_INFRASTRUCTURE §4.5, API_SPECIFICATION §1.1

#### SEC-01.08 Credential-stuffing and IP-reputation signals
`P1` · Phase S1 · Complexity M · Module `infrastructure/cloudflare`, `backend/authentication` · Depends SEC-01.06, SEC-05.04 · Status Not started
- **What:** Use edge signals against credential stuffing.
- **Implement:**
  - Use Cloudflare's leaked-credentials detection where the plan provides it, forwarding its result header to the origin. On a positive result the backend records it, still requires the mobile OTP, and prompts a password change after sign-in.
  - IP threat or reputation rules apply a managed challenge on browser auth pages only.
  - The origin trusts these headers only when the request came through the locked origin (SEC-01.13).
- **Accept:** the header is honoured only through Cloudflare; a forged header sent directly is ignored (which the origin lock makes impossible anyway).
- **Tests:** ST-AUTH-10, ST-EDGE-08 · **Docs:** CLOUD_INFRASTRUCTURE §4.6

#### SEC-01.09 DDoS protection
`P0` · Phase S1 · Complexity S · Module `infrastructure/cloudflare` · Depends SEC-01.01 · Status Not started
- **What:** Network-layer and HTTP DDoS protection.
- **Implement:** Cloudflare's always-on L3/L4 protection and the HTTP DDoS managed ruleset at default sensitivity; review overrides; incident playbook (INCIDENT_RESPONSE_PLAN §8.6).
- **Accept:** settings recorded; playbook rehearsed in a tabletop. No live attack simulation without the vendor's written process and approval.
- **Tests:** ST-IR-01 · **Docs:** CLOUD_INFRASTRUCTURE §4.7

#### SEC-01.10 Security headers at the edge
`P1` · Phase S1 · Complexity S · Module `infrastructure/cloudflare` · Depends SEC-01.01 · Status Partial (origin sends the headers: `core/middleware.py`, `web/shared/next-config.mjs`)
- **What:** Every hostname returns the required security headers.
- **Implement:** The origin stays the authority. Add Transform Rules only where a response type lacks headers (for example edge error pages). Never send duplicate or conflicting CSP or HSTS values.
- **Accept:** a header scan of every hostname passes.
- **Tests:** ST-EDGE-05 · **Docs:** CLOUD_INFRASTRUCTURE §4.8

#### SEC-01.11 Edge caching policy that never caches private data
`P0` · Phase S1 · Complexity S · Module `infrastructure/cloudflare` · Depends SEC-01.01 · Status Not started
- **What:** No personal data in the CDN cache.
- **Implement:**
  - Cache rules bypass `/api/*`, `/ws/*`, every BFF `/api/*` route, authenticated pages and any response with `Set-Cookie`.
  - Only fingerprinted static assets and public marketing pages are cached.
  - Signed S3 URLs for photos and documents go directly to S3 and are never proxied or cached through Cloudflare.
- **Accept:** `cf-cache-status` is `BYPASS` or `DYNAMIC` for every API and authenticated route in a crawl of staging.
- **Tests:** ST-EDGE-06 · **Docs:** CLOUD_INFRASTRUCTURE §4.9

#### SEC-01.12 WebSockets through Cloudflare
`P1` · Phase 5 · Complexity S · Module `infrastructure/cloudflare` · Depends SEC-07.15 · Status Not started
- **What:** Chat WebSockets pass through the edge safely.
- **Implement:** WebSockets on for the API hostname; `/ws/*` bypasses cache; origin checks one-time tickets and `Origin`.
- **Accept:** chat works through Cloudflare; a connection without a ticket is refused at the origin.
- **Tests:** ST-API-10 · **Docs:** CLOUD_INFRASTRUCTURE §4.10

#### SEC-01.13 Trusted client-IP derivation behind Cloudflare
`P0` · Phase S0 (code) / S1 (config) · Complexity M · Module `backend/core/request_meta.py`, `web/shared/server` · Depends SEC-01.03 · Status Partial (`NUM_PROXIES` logic exists)
- **What:** Rate limits and audit logs use the real client IP.
- **Implement:**
  - Add a `CLIENT_IP_SOURCE` setting (`xff` | `cloudflare`). In `cloudflare` mode the IP comes from `CF-Connecting-IP`, which is trusted only because the origin is locked to Cloudflare (SEC-01.03).
  - The BFF forwards the value unchanged.
  - Startup refuses `cloudflare` mode in production unless origin lock is declared.
  - Closes SECURITY §6.5.1.
- **Accept:** unit tests for each mode and for spoofed headers; staging shows real client IPs in audit logs.
- **Tests:** ST-EDGE-08 · **Docs:** SECURITY §6.5, CLOUD_INFRASTRUCTURE §3.4

#### SEC-01.14 Edge security event logging and alerting
`P1` · Phase S1 · Complexity M · Module `infrastructure/cloudflare`, observability · Depends SD-1, SD-7 · Status Not started
- **What:** WAF, rate-limit, bot and DDoS events reach the security team.
- **Implement:**
  - Cloudflare notifications for DDoS and security-event spikes.
  - Event export to the log platform. The method depends on the plan: Logpush where available, otherwise scheduled pulls from the analytics API. Verify before purchase.
  - Alerts per SEC-10.02.
- **Accept:** a simulated burst in staging produces an alert within 5 minutes.
- **Tests:** ST-MON-01 · **Docs:** CLOUD_INFRASTRUCTURE §4.11

#### SEC-01.15 Cloudflare Access in front of the admin dashboard
`P0` · Phase S1 · Complexity S · Module `infrastructure/cloudflare` · Depends SD-13 · Status Not started
- **What:** A network-level gate for the admin dashboard and admin API hostname.
- **Implement:**
  - An Access policy limited to named staff identities (IdP or one-time PIN), with short session duration.
  - The backend still requires password + mobile OTP + TOTP for admins. Access is an extra layer, not a replacement.
  - Staging hostnames get the same gate.
- **Accept:** an unauthenticated browser cannot load the admin hostname; an admin without TOTP still cannot call admin APIs after passing Access.
- **Tests:** ST-EDGE-07, ST-AUTH-06 · **Docs:** CLOUD_INFRASTRUCTURE §4.12

#### SEC-01.16 Separate Cloudflare configuration per environment
`P0` · Phase S1 · Complexity S · Module `infrastructure/cloudflare` · Depends SEC-01.17 · Status Not started
- **What:** Staging and production edge configurations are separate.
- **Implement:**
  - Separate zones or clearly separated hostnames with separate rule sets and API tokens.
  - Staging is behind Access, has `noindex`, and uses provider sandboxes.
  - Rule changes are promoted from staging to production only through reviewed IaC.
- **Accept:** a staging token cannot modify production; staging is not publicly reachable.
- **Tests:** ST-NET-04 · **Docs:** CLOUD_INFRASTRUCTURE §2

#### SEC-01.17 Cloudflare configuration as code
`P1` · Phase S1 · Complexity M · Module `infrastructure/cloudflare` · Depends SD-3 · Status Not started
- **What:** Reviewable, repeatable edge configuration.
- **Implement:**
  - Terraform Cloudflare provider; one scoped API token per environment held in CI secrets (never in the repository).
  - Plan output reviewed in each PR; weekly drift detection.
  - Settings with no IaC support are listed as manual in CLOUD_INFRASTRUCTURE §6.
- **Accept:** a fresh staging zone can be rebuilt from code plus the documented manual steps.
- **Tests:** ST-SCAN-03 · **Docs:** CLOUD_INFRASTRUCTURE §6

### SEC-02 — Network, firewall and cloud foundation
Design: CLOUD_INFRASTRUCTURE §7–§10.

#### SEC-02.01 AWS multi-account organisation and guardrails
`P0` · Phase S1 · Complexity M · Module `infrastructure/aws/org` · Depends SD-4 · Status Not started
- **What:** Separate blast radius per environment.
- **Implement:**
  - Organizations with management, security/log-archive, staging and production accounts.
  - Service control policies: deny leaving the organisation; deny disabling CloudTrail, GuardDuty or Config; deny regions other than `ap-south-1` and `ap-south-2` (global services excepted); deny root-user actions.
  - Root users get hardware MFA and are locked away.
- **Accept:** SCPs verified by a denied test call in staging.
- **Tests:** ST-NET-04, ST-NET-06 · **Docs:** CLOUD_INFRASTRUCTURE §7

#### SEC-02.02 Human and CI identity
`P0` · Phase S1 · Complexity M · Module `infrastructure/aws/iam`, `.github/workflows` · Depends SEC-02.01 · Status Not started
- **What:** No long-lived cloud keys.
- **Implement:**
  - IAM Identity Center with MFA for people, with permission sets per role (read-only, developer-staging, operator-prod with approval).
  - GitHub Actions deploys through OIDC roles scoped to repository, branch and environment.
  - No IAM users or access keys.
- **Accept:** IAM credential report shows no user access keys; production deploy requires the protected GitHub environment.
- **Tests:** ST-NET-06 · **Docs:** CLOUD_INFRASTRUCTURE §7.2

#### SEC-02.03 VPC and subnet tiers
`P0` · Phase S1 · Complexity M · Module `infrastructure/aws/network` · Depends SEC-02.01 · Status Not started
- **What:** Public, private-application and isolated-data subnets across at least two availability zones.
- **Implement:**
  - Only the ALB (option A) and NAT gateways sit in public subnets.
  - ECS tasks (backend, web/BFF, workers) run in private subnets.
  - RDS and ElastiCache run in isolated subnets with no route to the internet.
- **Accept:** route tables match the diagram in CLOUD_INFRASTRUCTURE §8; IaC policy checks pass.
- **Tests:** ST-NET-01, ST-SCAN-03 · **Docs:** CLOUD_INFRASTRUCTURE §8

#### SEC-02.04 Security groups and NACLs
`P0` · Phase S1 · Complexity M · Module `infrastructure/aws/network` · Depends SEC-02.03 · Status Not started
- **What:** Least-privilege network paths.
- **Implement:**
  - ALB ← Cloudflare prefix list on 443 only.
  - Web/BFF and backend ← ALB security group only.
  - RDS 5432 ← backend, worker and migration task security groups only.
  - Redis 6379 ← backend and worker only.
  - No `0.0.0.0/0` ingress anywhere.
  - NACLs on data subnets as a coarse second layer.
- **Accept:** an automated IaC policy rule fails the build on any world-open ingress or public database.
- **Tests:** ST-NET-01, ST-NET-03 · **Docs:** CLOUD_INFRASTRUCTURE §8.2

#### SEC-02.05 No SSH; controlled break-glass access
`P0` · Phase S1 · Complexity S · Module `infrastructure/aws` · Depends SEC-02.03 · Status Not started
- **What:** No interactive server access paths left open.
- **Implement:**
  - Fargate tasks have no SSH, and there is no bastion host.
  - ECS Exec is off by default. It is enabled only through an approved break-glass procedure, with session logging to CloudWatch/S3.
  - Database administration goes through Systems Manager port forwarding from a short-lived task, recorded in the audit trail.
- **Accept:** no security group allows port 22; ECS Exec is disabled in production task definitions.
- **Tests:** ST-NET-03 · **Docs:** CLOUD_INFRASTRUCTURE §8.4, INCIDENT_RESPONSE_PLAN §5

#### SEC-02.06 Egress control and VPC endpoints
`P1` · Phase S1 · Complexity M · Module `infrastructure/aws/network` · Depends SD-15 · Status Not started
- **What:** Limit outbound traffic.
- **Implement:**
  - Data tier: no egress.
  - App tier: HTTPS out through NAT only.
  - VPC endpoints for S3 (gateway), ECR, CloudWatch Logs, Secrets Manager, KMS and STS.
  - Optional domain allow-list per SD-15.
- **Accept:** a task cannot reach a non-HTTPS port on the internet; AWS API calls use the endpoints.
- **Tests:** ST-NET-05 · **Docs:** CLOUD_INFRASTRUCTURE §8.3

#### SEC-02.07 Private S3 buckets
`P0` · Phase S1 · Complexity M · Module `infrastructure/aws/storage` · Depends SEC-02.01 · Status Partial (`prod.py` uses private S3 with 300-s signed URLs; no buckets exist)
- **What:** Separate private buckets for profile media, identity documents and exports, with Block Public Access at the account level.
- **Implement:**
  - Bucket policies deny non-TLS requests and deny access from any principal other than the service roles.
  - KMS keys are separate per bucket class.
  - Versioning, with noncurrent versions expiring quickly so deletion requests are honoured.
  - Server access logs or CloudTrail data events on the identity-document bucket.
- **Accept:** anonymous GET is denied; a public ACL or policy change is blocked and alerts.
- **Tests:** ST-NET-02 · **Docs:** CLOUD_INFRASTRUCTURE §9

#### SEC-02.08 Secrets management and rotation
`P0` · Phase S0 (code) / S1 (infra) · Complexity M · Module `infrastructure/aws/secrets`, `backend/config` · Depends SEC-02.01 · Status Partial (env-based config; prod guard refuses weak keys)
- **What:** All secrets come from AWS Secrets Manager per environment.
- **Implement:**
  - Covers `SECRET_KEY`, `OTP_HMAC_KEY`, `FIELD_ENCRYPTION_KEY`, the JWT key, database credentials, provider keys and webhook secrets.
  - ECS injects secrets at runtime; nothing goes in images or plaintext task definitions.
  - Database credentials rotate automatically. Application keys rotate through key rings with documented procedures (SEC-04.03, SEC-05.07).
- **Accept:** repository and image scans find no secrets; a rotation rehearsal in staging leaves users signed in where designed.
- **Tests:** ST-SCAN-01, ST-SCAN-02 · **Docs:** CLOUD_INFRASTRUCTURE §10

#### SEC-02.09 Environment separation
`P0` · Phase S1 · Complexity S · Module `infrastructure/*` · Depends SEC-02.01 · Status Partial (`ENVIRONMENT` setting; dev-only providers refuse other environments)
- **What:** Development, staging and production share nothing.
- **Implement:**
  - Separate accounts, VPCs, KMS keys, buckets, Cloudflare configurations, secrets, SMS sender configuration, and payment sandbox vs live keys.
  - Production data is never copied to a lower environment (rule 10).
- **Accept:** staging roles cannot read production resources; documented in the IaC.
- **Tests:** ST-NET-04 · **Docs:** CLOUD_INFRASTRUCTURE §2

#### SEC-02.10 Cloud audit trails
`P0` · Phase S1 · Complexity S · Module `infrastructure/aws/org` · Depends SEC-02.01 · Status Not started
- **What:** Tamper-resistant records of cloud activity.
- **Implement:** CloudTrail organisation trail (management events, plus data events for the identity-document bucket) into the log-archive account with S3 Object Lock; VPC flow logs; ALB access logs; defined retention.
- **Accept:** a test API call appears in the archive; a delete attempt on the archive fails.
- **Tests:** ST-NET-06 · **Docs:** CLOUD_INFRASTRUCTURE §11

#### SEC-02.11 Cloud threat detection and posture
`P1` (P0 before launch) · Phase S1 · Complexity S · Module `infrastructure/aws/security` · Depends SD-6 · Status Not started
- **What:** Detect threats and track configuration posture.
- **Implement:** GuardDuty (including S3 and RDS protection), Security Hub foundational standard, AWS Config rules and IAM Access Analyzer, with findings routed to alerts (SEC-10.02).
- **Accept:** a GuardDuty sample finding raises an alert.
- **Tests:** ST-MON-01 · **Docs:** CLOUD_INFRASTRUCTURE §11

#### SEC-02.12 Local development port binding
`P2` · Phase S0 · Complexity S · Module `docker-compose.yml` · Depends — · Status Not started
- **What:** The local Postgres and Redis are not exposed to the LAN.
- **Implement:** Bind published ports to `127.0.0.1`; optional Redis password in dev; document in DEVELOPMENT_SETUP.
- **Accept:** `docker compose up` still works; the ports are unreachable from another host.
- **Tests:** ST-NET-07 · **Docs:** DEVELOPMENT_SETUP

#### SEC-02.13 Container runtime hardening
`P1` · Phase S1 · Complexity M · Module `infrastructure/docker`, `infrastructure/aws/ecs` · Depends SEC-02.03 · Status Partial (images run as non-root `USER app`)
- **What:** Minimal runtime privileges for containers.
- **Implement:**
  - Read-only root filesystem where possible; drop Linux capabilities; no privileged mode.
  - Image references pinned by digest.
  - One task role per service with least privilege (e.g. only the verification worker can read the identity-document bucket).
- **Accept:** the IaC and image scanner pass; task roles are reviewed.
- **Tests:** ST-SCAN-02, ST-SCAN-03 · **Docs:** CLOUD_INFRASTRUCTURE §8.5

### SEC-03 — Database security
Design: DATABASE_SECURITY. Principle: **a row's existence in the database never grants access to it.** Brokers, parents, moderators and administrators reach private candidate data only through the authorisation services (SEC-07.02, SEC-08.01).

#### SEC-03.01 Encryption at rest and instance protection
`P0` · Phase S1 · Complexity S · Module `infrastructure/aws/rds` · Depends SEC-02.03 · Status Not started
- **What:** Encrypted, protected database instance.
- **Implement:** RDS PostgreSQL with a customer-managed KMS key; Multi-AZ in production; deletion protection; final snapshot on delete; not publicly accessible; parameter group per DATABASE_SECURITY §3.
- **Accept:** IaC checks pass; console confirms encryption and private access.
- **Tests:** ST-DB-04, ST-NET-01 · **Docs:** DATABASE_SECURITY §2

#### SEC-03.02 TLS for database and Redis connections
`P0` · Phase S0 (code) / S1 (infra) · Complexity S · Module `backend/config/settings`, `infrastructure/aws` · Depends — · Status Not started
- **What:** All database and Redis traffic is encrypted and verified.
- **Implement:**
  - Settings read `DB_SSLMODE` and `DB_SSLROOTCERT`. Production refuses to start unless `sslmode=verify-full`.
  - Server parameter `rds.force_ssl=1`.
  - ElastiCache with in-transit encryption and AUTH/RBAC; Celery and cache URLs use `rediss://`.
- **Accept:** a non-TLS connection is refused by the server; settings tests cover the startup guard.
- **Tests:** ST-DB-01 · **Docs:** DATABASE_SECURITY §3, DEVELOPMENT_SETUP

#### SEC-03.03 Separate migration and application database roles
`P0` · Phase S0 (code) / S1 (infra) · Complexity M · Module `backend/config`, `infrastructure/aws/rds` · Depends SEC-02.08 · Status Not started
- **What:** The running application cannot change the schema.
- **Implement:**
  - Roles: `thudakkam_owner` (owns the schema, used only by the migration task), `thudakkam_app` (DML only), `thudakkam_readonly` (reporting on approved views) and a break-glass admin (credentials sealed in Secrets Manager).
  - The `migrate` command refuses to run under the app role in staging and production.
  - The app container never receives owner credentials.
- **Accept:** `CREATE TABLE` as the app role fails; deploy pipeline runs migrations as a separate one-off task.
- **Tests:** ST-DB-02 · **Docs:** DATABASE_SECURITY §4

#### SEC-03.04 Least-privilege grants and DB-level immutability
`P0` · Phase S0 (scripts, tested locally) / S1 · Complexity M · Module `backend/core` (grants script), `infrastructure/aws/rds` · Depends SEC-03.03 · Status Partial (app-level immutability: `core/models.py`, `test_immutability.py`)
- **What:** The database itself enforces append-only audit and consent records.
- **Implement:**
  - An idempotent grants script, run by the owner after each migration, revokes `UPDATE`, `DELETE` and `TRUNCATE` on `audit_logs` and `consent_records` from the app role and sets default privileges.
  - Retention purges of those tables (when D-12 allows) run as a dedicated purge role with its own audit trail.
  - Closes SECURITY §6.5.3.
- **Accept:** `UPDATE audit_logs` as the app role fails in a local Postgres test.
- **Tests:** ST-DB-02 · **Docs:** DATABASE_SECURITY §5, DATABASE_SCHEMA §7

#### SEC-03.05 Connection limits and timeouts
`P1` · Phase S1 · Complexity S · Module `backend/config`, `infrastructure/aws/rds` · Depends SEC-03.01 · Status Not started
- **What:** Contain runaway queries and connection exhaustion.
- **Implement:** Security-group-only reachability; per-role connection limits; `statement_timeout` and `idle_in_transaction_session_timeout` per role; Django `CONN_MAX_AGE` and health checks. RDS Proxy only if load testing shows the need (paid).
- **Accept:** a long query is cancelled at the configured timeout in a test.
- **Tests:** ST-DB-08 · **Docs:** DATABASE_SECURITY §3

#### SEC-03.06 Backups, point-in-time recovery and encrypted copies
`P0` · Phase S1 → 7 · Complexity M · Module `infrastructure/aws/backup` · Depends SD-5 · Status Not started
- **What:** Recoverable data that meets the RPO and RTO targets.
- **Implement:**
  - Automated backups with PITR (35 days in production).
  - AWS Backup plan with vault lock, plus copies to `ap-south-2`, encrypted with KMS keys.
  - S3 versioning on media buckets.
  - Backups age out within the retention period so deletion requests are honoured eventually; documented in the privacy notice.
- **Accept:** backup jobs succeed and are encrypted; the vault lock is verified.
- **Tests:** ST-DB-03, ST-DB-04 · **Docs:** DATABASE_SECURITY §6

#### SEC-03.07 Restore drills
`P0` · Phase 7 (first drill), then quarterly · Complexity M · Module operations · Depends SEC-03.06 · Status Not started
- **What:** Prove that backups restore.
- **Implement:**
  - Restore into an isolated account or VPC; verify integrity checks and row counts; measure RPO and RTO; record results.
  - Destroy the restored instance afterwards. Restored production data is never used for development or testing.
- **Accept:** the drill report shows RTO ≤ 4 h and RPO ≤ 15 min, or a remediation plan.
- **Tests:** ST-DB-03 · **Docs:** DATABASE_SECURITY §6.3, INCIDENT_RESPONSE_PLAN §8.5

#### SEC-03.08 Database audit logging
`P1` (break-glass part P0) · Phase S1 · Complexity M · Module `infrastructure/aws/rds` · Depends SEC-03.03 · Status Not started
- **What:** Record DDL, role and privilege changes, and all activity by owner and break-glass roles.
- **Implement:**
  - `pgaudit` logs DDL, role changes and every statement by the owner and break-glass roles, exported to CloudWatch with restricted access and fixed retention.
  - Logs must not capture bind values for app-role DML (privacy).
- **Accept:** a DDL statement appears in the log; app-role selects do not.
- **Tests:** ST-DB-07 · **Docs:** DATABASE_SECURITY §7

#### SEC-03.09 Migration safety checks
`P0` · Phase S0 · Complexity M · Module `.github/workflows`, `backend` · Depends — · Status Partial (migrations-only policy, DATABASE_SCHEMA §7)
- **What:** Destructive schema changes cannot reach production by accident.
- **Implement:**
  - A CI check fails on destructive operations (drop table/column, non-null without default on a large table, rename) unless the migration carries an approved `# migration-safety: reviewed <reason>` marker.
  - `makemigrations --check` in CI.
  - Production deploys take a pre-migration snapshot.
  - Expand/contract pattern documented.
- **Accept:** a test migration with `RemoveField` fails CI without the marker.
- **Tests:** ST-DB-05 · **Docs:** DATABASE_SECURITY §8

#### SEC-03.10 Retention and deletion jobs
`P1` per feature, `P0` before launch · Phase 2–5 · Complexity L · Module each domain app + `core` · Depends SD-11 · Status Not started
- **What:** Purge and anonymise data on schedule.
- **Implement:**
  - Celery beat jobs per data class implement the D-12 periods (PRIVACY_AND_DATA_PROTECTION §6).
  - Legal-hold flag; each purge run writes an audit record with counts only.
- **Accept:** tests with frozen time prove each class is purged or anonymised on schedule.
- **Tests:** ST-DATA-06 · **Docs:** PRIVACY_AND_DATA_PROTECTION §6

#### SEC-03.11 SQL injection protection
`P0` · Phase S0 · Complexity S · Module `backend` · Depends — · Status Partial (ORM-only rule; ruff `S608`)
- **What:** No injectable SQL.
- **Implement:**
  - Ban `.raw()`, `.extra()` and `cursor.execute` with string formatting through a lint rule, with an allow-list for reviewed uses.
  - Search filters are built only from validated serializer fields.
  - Fuzz tests on search and filter parameters.
- **Accept:** the lint rule fails on a formatted `cursor.execute`; fuzz tests pass.
- **Tests:** ST-DB-06 · **Docs:** DATABASE_SECURITY §9

#### SEC-03.12 Authorisation-aware data access layer
`P0` · Phase 2 onward · Complexity M · Module `backend/core/selectors`, every domain app · Depends — · Status Not started
- **What:** Make "the row exists" never mean "the caller may see it".
- **Implement:**
  - Every read goes through `selectors` that take the requesting actor (`visible_to(actor)`). Views never call `Model.objects` directly for user-facing reads; a lint or test enforces this.
  - Admin and moderator reads of private fields need a permission **and** a recorded reason, and are audited.
- **Accept:** cross-account tests return 404; admin full-record reads create audit entries.
- **Tests:** ST-API-02, ST-DATA-09 · **Docs:** DATABASE_SECURITY §10, SYSTEM_ARCHITECTURE §4

#### SEC-03.13 Database monitoring
`P1` · Phase S1 · Complexity S · Module `infrastructure/aws/rds`, observability · Depends SD-7 · Status Not started
- **What:** Alarms for availability, capacity and suspicious access.
- **Implement:**
  - Alarms on CPU, connections, storage, replica lag, failed authentications and unexpected client sources.
  - Performance Insights and slow-query logs may contain literal values, so restrict who can view them and keep retention short.
- **Accept:** alarms fire in a staging test.
- **Tests:** ST-MON-01 · **Docs:** DATABASE_SECURITY §11

#### SEC-03.14 Redis hygiene
`P1` · Phase S1 · Complexity S · Module `backend/config`, `infrastructure/aws` · Depends SEC-03.02 · Status Partial (throttle and OTP keys hold no plaintext secrets)
- **What:** Safe use of Redis for cache, queues and rate limits.
- **Implement:** No personal data in cache keys; TTL on every cache entry; separate logical databases for cache and queue; `noeviction` for the broker; AUTH and TLS.
- **Accept:** a code review checklist item exists; a test scans cache keys during the E2E run.
- **Tests:** ST-DATA-02 · **Docs:** DATABASE_SECURITY §12

### SEC-04 — Data classification and protection
Design: PRIVACY_AND_DATA_PROTECTION §2–§7. The classes are: **public**, **private profile**, **sensitive personal**, **identity verification**, **financial** and **security/audit**.

#### SEC-04.01 Field-level data classification register
`P0` · Phase S0 → each phase · Complexity M · Module `backend/core/classification.py` · Depends — · Status Not started
- **What:** Every model field carries a data class.
- **Implement:** A registry maps `app.Model.field` to a class. A test fails when a model field is unclassified, so new fields cannot ship unclassified. The register is generated into PRIVACY_AND_DATA_PROTECTION §3.
- **Accept:** the test passes for all current models and fails for a new unclassified field.
- **Tests:** ST-DATA-10 · **Docs:** PRIVACY_AND_DATA_PROTECTION §3

#### SEC-04.02 Serializer allow-lists by class and audience
`P0` · Phase 2 onward · Complexity M · Module every domain app · Depends SEC-04.01 · Status Not started
- **What:** Responses contain only the fields the audience may see.
- **Implement:** Explicit `fields` lists (no `__all__`, enforced by a test); public and list endpoints never include private-profile-or-higher fields; audience serializers per relationship (self, mutual connection, guardian scope, broker scope, admin with reason).
- **Accept:** forbidden-field tests pass for each endpoint.
- **Tests:** ST-DATA-01 · **Docs:** API_SPECIFICATION §4

#### SEC-04.03 Application-level encryption with key rotation
`P0` · Phase 2 · Complexity M · Module `backend/core/crypto` (moved from `authentication/crypto.py`) · Depends SEC-02.08 · Status Partial (TOTP secrets use one Fernet key)
- **What:** Encrypt the most sensitive fields with rotatable keys.
- **Implement:**
  - A key ring (`MultiFernet`, newest key first).
  - A `rotate_field_keys` management command re-encrypts in batches.
  - Applies to TOTP secrets, identity document numbers, verification provider payloads and any bank or settlement details.
  - Encrypted fields are never used for lookup; use a keyed hash for any lookup need.
- **Accept:** tests decrypt with old keys after rotation, and re-encryption completes.
- **Tests:** ST-DATA-11 · **Docs:** DATABASE_SECURITY §2.2, PRIVACY_AND_DATA_PROTECTION §4

#### SEC-04.04 Log redaction and error-message hygiene
`P0` · Phase S0 · Complexity M · Module `backend/core/logging.py`, `web/shared/server` · Depends — · Status Not started
- **What:** Passwords, OTPs, CVVs, tokens, cookies, authorisation headers, identity document data and full phone or email never appear in logs, analytics or error trackers.
- **Implement:**
  - A logging filter redacts known keys (`password`, `code`, `otp`, `token`, `refresh`, `access`, `authorization`, `cookie`, `card`, `cvv`, `pan`, `document_number`) and patterns (JWTs, card-like numbers, `+91` numbers, emails).
  - Error-tracker `before_send` scrubbing; no default personal data sent.
  - BFF logs only status and request ID.
  - Validation errors never echo submitted secrets.
- **Accept:** a test logs a request containing each forbidden item and asserts the output is redacted; E2E log capture contains no seed passwords or OTPs (outside the dev console provider, which refuses non-dev environments).
- **Tests:** ST-DATA-02, ST-DATA-03 · **Docs:** SECURITY §2, PRIVACY_AND_DATA_PROTECTION §7

#### SEC-04.05 Analytics minimisation
`P1` · Phase when analytics are introduced (R-06) · Complexity S · Module analytics · Depends SEC-04.01 · Status Not started
- **What:** Analytics events contain no private data.
- **Implement:** An allow-listed event schema; pseudonymous IDs; no private-profile-or-higher fields; no third-party advertising SDKs.
- **Accept:** a schema test rejects forbidden fields.
- **Tests:** ST-DATA-08 · **Docs:** PRIVACY_AND_DATA_PROTECTION §8

#### SEC-04.06 Private media storage and short-lived signed URLs
`P0` · Phase 2 · Complexity M · Module `verification`, `candidates`, `backend/config` · Depends SEC-02.07 · Status Partial (`prod.py` 300-s signed URLs for the default storage)
- **What:** Photos and documents are served only through short-lived, scoped URLs.
- **Implement:**
  - Per-bucket storages: photos expire in 5 minutes; identity documents in 60 seconds and only to the assigned officer (SEC-09.03).
  - Random object keys; no public ACLs; the URL is issued only after an authorisation check.
- **Accept:** expired URLs fail; URLs are issued only to authorised callers.
- **Tests:** ST-DATA-04 · **Docs:** PRIVACY_AND_DATA_PROTECTION §4

#### SEC-04.07 Access logging for sensitive reads
`P0` · Phase 2 onward · Complexity S · Module `core.audit`, domain apps · Depends — · Status Partial (admin user-detail views are audited)
- **What:** Every sensitive read leaves an audit record.
- **Implement:** Audit records for admin and moderator views of private records, identity document URL issuance, contact disclosure, delegate actions and data exports, each with actor, role, target, reason and request ID.
- **Accept:** each listed action creates exactly one audit entry.
- **Tests:** ST-DATA-09 · **Docs:** PRIVACY_AND_DATA_PROTECTION §5

#### SEC-04.08 Data export (subject access) and export controls
`P1` (feature), `P0` before launch · Phase 2 (profile) / 5 (complete) · Complexity M · Module `core`, domain apps · Depends SEC-04.01 · Status Not started
- **What:** Users can export their own data; nobody else can bulk-export it.
- **Implement:**
  - Self-service export after a step-up OTP, built asynchronously into an encrypted archive with a 24-hour link; audited.
  - No bulk export for brokers. Admin exports only as aggregates, unless a second admin approves.
- **Accept:** an export contains only the requester's data; a broker has no export path.
- **Tests:** ST-DATA-05, ST-DLG-05 · **Docs:** PRIVACY_AND_DATA_PROTECTION §9, API_SPECIFICATION §4

#### SEC-04.09 Account deletion workflow
`P1` (feature), `P0` before launch · Phase 2 → 5 · Complexity L · Module `authentication`, domain apps · Depends SEC-03.10 · Status Not started
- **What:** Deleting an account takes effect at once and is completed later.
- **Implement:**
  - Immediate: hide the profile; revoke sessions and delegations; withdraw pending interests; end chats.
  - After the D-12 period: purge or anonymise the database rows, S3 objects, search entries and caches. Legal-retention records (invoices) are kept, minimised.
  - Backups age out.
- **Accept:** frozen-time tests prove each step.
- **Tests:** ST-DATA-06 · **Docs:** PRIVACY_AND_DATA_PROTECTION §9

#### SEC-04.10 Consent revocation propagation
`P0` · Phase 3–5 · Complexity M · Module `core.consent`, `guardians`, `brokers`, `matchmaking` · Depends SEC-08.01 · Status Partial (ledger; guardian revocation immediate and tested in Phase 3; contact sharing, marketing and WebSocket parts pending)
- **What:** Withdrawing consent takes effect on the next request.
- **Implement:** Withdrawal of guardian or broker access, contact sharing or marketing consent applies immediately: permission checks read live state, related caches are invalidated, WebSocket subscriptions are dropped, and a ledger entry is written.
- **Accept:** a request one second after revocation is denied.
- **Tests:** ST-DATA-07, ST-DLG-02 · **Docs:** PRIVACY_AND_DATA_PROTECTION §9

#### SEC-04.11 No advertising or resale use of personal data
`P0` · Phase 2 onward · Complexity S · Module web apps, mobile, policy · Depends — · Status Partial (no trackers today)
- **What:** Personal data is never used for advertising or resale.
- **Implement:**
  - Written policy; no third-party advertising or tracking SDKs in the portals or the app.
  - CSP `connect-src` and `script-src` allow-lists; a dependency review checklist for SDKs.
  - Marketing-site analytics only with consent and without personal data.
- **Accept:** a CI check fails if a known ad or tracker SDK appears in the dependencies.
- **Tests:** ST-DATA-12 · **Docs:** PRIVACY_AND_DATA_PROTECTION §8

#### SEC-04.12 Enumeration-safe responses
`P1` · Phase S0 · Complexity S · Module `authentication` · Depends — · Status Partial (login and reset responses are uniform)
- **What:** Responses do not reveal which accounts exist beyond what is necessary.
- **Implement:** Review registration's duplicate-phone and duplicate-email messages. Uniqueness must be enforced (D-15), so these responses are rate-limited and tested so they reveal no more than "this number cannot be used".
- **Accept:** a test asserts that the messages carry no other account detail.
- **Tests:** ST-AUTH-12 · **Docs:** API_SPECIFICATION §2.1

### SEC-05 — Authentication
Approved model (D-16): **password + mobile OTP on every sign-in, plus TOTP for administrators.** Password-free and OTP-only sign-in are not allowed. Neither Cloudflare nor frontend validation replaces backend authentication.

#### SEC-05.01 Approved authentication controls (Phase 1 baseline)
`P0` · Phase 1 · Complexity — · Module `backend/authentication` · Depends — · Status **Implemented & tested (Phase 1)**
- **What:** The controls already built and tested.
- **Implement (done):**
  - Password then mobile OTP, bound to a signed challenge.
  - Argon2id; generic errors; account lockout; OTP limits and expiry.
  - Refresh rotation with reuse detection; session list and revoke.
  - TOTP for privileged roles with hashed recovery codes; admin idle timeout.
  - Recovery needs both an SMS code and an email code.
  - Evidence: `tests/backend/test_login.py`, `test_otp.py`, `test_sessions.py`, `test_mfa.py`, `test_account_security.py`, `test_permissions_audit.py`; web BFF tests; E2E.
- **Accept:** suites stay green; new regressions get tests.
- **Tests:** ST-AUTH-01 to ST-AUTH-07, ST-AUTH-11 · **Docs:** SECURITY §6.1

#### SEC-05.02 Suspicious sign-in detection and alerts
`P0` · Phase 2 · Complexity M · Module `backend/authentication` · Depends SEC-01.13 · Status Not started
- **What:** Detect sign-ins from a new device, new country or network, or impossible travel.
- **Implement:**
  - Signals: device fingerprint (already stored on OTP rows), session `user_agent`, Cloudflare country header (trusted only behind the origin lock) and IP network.
  - Actions:
    - Notify the user out-of-band ("new sign-in on …", with a link to revoke).
    - Mark the session as new in the session list.
    - For privileged roles, also alert security and require TOTP again.
  - Settings are configurable in platform settings.
- **Accept:** a sign-in from a new device sends a notification; a known device does not.
- **Tests:** ST-AUTH-08 · **Docs:** SECURITY §2, API_SPECIFICATION §2.1

#### SEC-05.03 Out-of-band security notifications
`P0` · Phase 2 · Complexity S · Module `backend/authentication`, `notifications` · Depends — · Status Partial (in-app `notify()` for password change, reset and email change)
- **What:** Security-relevant account changes are announced on channels an attacker is unlikely to control.
- **Implement:**
  - Password change and reset, email change, MFA reset, recovery-code use and new-device sign-in send email **and** SMS (SMS uses a DLT-approved template), not only in-app.
  - An email change also notifies the **old** address.
- **Accept:** tests assert each event queues both channels; a test for the password-change notification is added (missing today).
- **Tests:** ST-AUTH-09 · **Docs:** SECURITY §2

#### SEC-05.04 Credential-stuffing defence
`P1` · Phase 2 · Complexity M · Module `backend/authentication` · Depends SEC-07.05, SD-16 · Status Partial (per-account lockout; the OTP is sent only after a correct password)
- **What:** Make large-scale password guessing expensive and visible.
- **Implement:**
  - Per-IP failed-login counter across accounts.
  - Global failure-rate alert.
  - Optional breached-password screening at password set time (SD-16).
  - Edge signals (SEC-01.08).
- **Accept:** one IP trying many accounts is throttled while other users are unaffected.
- **Tests:** ST-AUTH-10 · **Docs:** SECURITY §2

#### SEC-05.05 Administrator session and action hardening
`P0` · Phase 2 · Complexity M · Module `backend/authentication`, admin API · Depends SEC-01.15 · Status Partial (TOTP, 30-min idle timeout)
- **What:** Extra protection for administrator sessions and high-risk actions.
- **Implement:**
  - Absolute admin session lifetime (proposed 12 h).
  - Step-up TOTP for high-risk admin actions: role grant or revoke, MFA reset, identity document view, refunds, settings changes and data export approval.
  - Alert on every admin sign-in from a new device.
- **Accept:** a high-risk action without a fresh step-up returns `step_up_required`.
- **Tests:** ST-AUTH-11, ST-AUTH-13 · **Docs:** API_SPECIFICATION §2.15

#### SEC-05.06 Lost-mobile recovery
`P1` · Phase 2 · Complexity M · Module `backend/authentication`, admin API · Depends SD-12 · Status Not started (awaiting approval)
- **What:** A support-assisted mobile number change.
- **Implement:** Per SD-12 once approved. Never a self-service bypass of the mobile OTP.
- **Accept:** to be defined at approval.
- **Tests:** ST-AUTH-14 · **Docs:** SECURITY §6.5

#### SEC-05.07 Dedicated JWT signing key with rotation
`P1` · Phase S0 · Complexity S · Module `backend/config`, `authentication` · Depends SEC-02.08 · Status Not started
- **What:** Token signing does not depend on Django's `SECRET_KEY`.
- **Implement:** A separate `JWT_SIGNING_KEY` with a rotation procedure that accepts the previous key for one access-token lifetime. Evaluate asymmetric signing.
- **Accept:** tokens signed with the previous key validate during the overlap window and fail after it.
- **Tests:** ST-AUTH-15 · **Docs:** SECURITY §2

#### SEC-05.08 SMS pumping and OTP cost controls
`P0` · Phase 7 (with the real SMS provider) · Complexity S · Module `notifications`, operations · Depends SMS provider choice · Status Partial (+91 only; per-phone and per-IP limits)
- **What:** Prevent toll fraud and runaway SMS spend.
- **Implement:** Daily send ceiling with an alert; spend cap at the provider; anomaly alert per number prefix.
- **Accept:** the ceiling is reached in a staging test without real sends (sandbox provider).
- **Tests:** ST-MON-02 · **Docs:** INCIDENT_RESPONSE_PLAN §8

#### SEC-05.09 Mobile app attestation
`P3` · Future · Complexity L · Module `mobile_app`, `backend/authentication` · Depends — · Status Not started
- **What:** Optional Play Integrity / App Attest signals on sign-in and registration.
- **Implement:** To be designed.
- **Accept:** —
- **Tests:** — · **Docs:** —

### SEC-06 — Payments
Design: PAYMENT_SECURITY. **Entitlements activate only after a verified provider webhook or an authoritative server-side status check. A frontend redirect never activates anything.** Launch currency is INR; the design is ready for AED.

#### SEC-06.01 Provider selection against security criteria
`P0` · Phase 6 (decision earlier) · Complexity S · Module product · Depends SD-8 · Status Not started
- **What:** Choose the payment provider partly on security grounds.
- **Implement:** Score candidates against PAYMENT_SECURITY §3: PCI DSS Level 1 attestation; hosted checkout and SDKs; webhook signing; RBI payment-aggregator authorisation; India data-storage compliance; refunds API; settlement reports; AED support.
- **Accept:** product-owner approval recorded in PRODUCT_DECISIONS.
- **Tests:** — · **Docs:** PAYMENT_SECURITY §3

#### SEC-06.02 Hosted checkout only
`P0` · Phase 6 · Complexity M · Module `payments`, web, mobile · Depends SEC-06.01 · Status Not started (no live provider, D-6. The sandbox has no payment page; nothing in THUDAKKAM renders card or UPI fields — the member UI only confirms terms and then polls the server)
- **What:** Card and UPI details are entered only on the provider's hosted page, iframe or SDK, never in THUDAKKAM fields.
- **Implement:** The CSP on the checkout page allows only the provider's domains. Aim for the lightest PCI self-assessment scope, confirmed with the provider and acquirer.
- **Accept:** no THUDAKKAM page or app screen renders card inputs (UI test); the CSP is verified.
- **Tests:** ST-PAY-01 · **Docs:** PAYMENT_SECURITY §4

#### SEC-06.03 Server-side order creation
`P0` · Phase 6 · Complexity M · Module `payments`, `subscriptions` · Depends SEC-06.02 · Status Implemented with the sandbox, live adapter pending D-6 (Phase 6: client sends only `price_id` and an `Idempotency-Key`; amount, tax and currency from the server price and billing settings; orders expire; 5 checkouts per 10 min; one open order per member — `test_checkout_amount_comes_from_server_and_activation_only_from_webhook`, `test_checkout_idempotency_key_replays_the_same_order`, `test_new_checkout_supersedes_earlier_unpaid_one`, `test_checkout_is_rate_limited`, `test_checkout_refuses_unavailable_prices`)
- **What:** The server decides what is charged.
- **Implement:** The client sends only `plan_price_id` (and a coupon if used). The server derives amount and currency from the price table, creates the provider order bound to the user with an idempotency key, and stores the expected amount and currency.
- **Accept:** a tampered amount from the client has no effect (it is never read).
- **Tests:** ST-PAY-02 · **Docs:** PAYMENT_SECURITY §5, API_SPECIFICATION §2.12

#### SEC-06.04 Webhook verification and idempotency
`P0` · Phase 6 · Complexity M · Module `payments` · Depends SEC-06.03 · Status Implemented for the sandbox, live adapter pending D-6 (Phase 6: HMAC over `timestamp.body` with constant-time compare, 300 s timestamp tolerance, unique `(provider, event_id)`, unknown order or event type recorded and ignored, processed inline in one transaction — `test_webhook_signature_timestamp_duplicate_and_replay`; E2E `billing_flow.js` forged and stale webhooks refused. Asynchronous processing is not used: processing is short and idempotent)
- **What:** Only genuine, first-time provider events are processed.
- **Implement:**
  - Signature verification over the raw body with a constant-time compare; timestamp tolerance where the provider supports it.
  - Unique `(provider, event_id)` record; processed in a database transaction.
  - Fast 2xx response, then asynchronous processing; unknown event types logged and ignored.
  - The WAF never challenges this path (SEC-01.05).
- **Accept:** an unsigned or badly signed event gets 400 and has no effect; a replayed event is processed once.
- **Tests:** ST-PAY-03, ST-PAY-04 · **Docs:** PAYMENT_SECURITY §6

#### SEC-06.05 Authoritative status check before entitlement
`P0` · Phase 6 · Complexity S · Module `payments` · Depends SEC-06.04 · Status Partial (Phase 6: the provider interface has `confirm_payment(order, event)`, called before activation; amount and currency must equal the order; a mismatch, an unconfirmed payment or a payment on a closed order goes to `review` and activates nothing — `test_webhook_amount_or_currency_mismatch_goes_to_review`, `test_unpaid_order_expires_and_late_payment_goes_to_review`. The sandbox has no status API, so its `confirm_payment` accepts the verified event; a live adapter must query the provider, D-6. No alert wiring yet, SEC-10)
- **What:** Double-check the payment with the provider before granting access.
- **Implement:** Before activating, fetch the payment or order from the provider API and require status captured or paid, amount and currency equal to the stored expectation, a matching order ID and the correct user.
- **Accept:** a mismatch leaves the entitlement inactive and raises an alert.
- **Tests:** ST-PAY-05, ST-PAY-06 · **Docs:** PAYMENT_SECURITY §6

#### SEC-06.06 Entitlement state machine; the redirect never activates
`P0` · Phase 6 · Complexity M · Module `subscriptions` · Depends SEC-06.05 · Status Implemented (Phase 6: subscription states pending, scheduled, active, past_due, cancelled, expired, failed, refunded; order states created, pending, paid, failed, cancelled, expired, review, partially_refunded, refunded; no client endpoint changes an order or subscription; the order page polls our own API — lifecycle tests in `test_phase6_billing.py`; E2E `billing_flow.js` "browser cannot change the order status")
- **What:** Subscription states change only through server-side events.
- **Implement:** States: `pending`, `active`, `past_due`, `cancelled`, `expired`, `refunded`. The return-URL handler only shows "processing" and polls our own status endpoint. There is no client-callable activation endpoint.
- **Accept:** calling the success redirect without a webhook leaves the subscription pending.
- **Tests:** ST-PAY-07 · **Docs:** PAYMENT_SECURITY §7

#### SEC-06.07 Refund controls
`P0` · Phase 6 · Complexity M · Module `payments`, admin API · Depends SD-14, SEC-05.05 · Status Partial (Phase 6: `payments.refund` permission (finance_admin, super_admin), fresh TOTP step-up per refund, reason code + text, Idempotency-Key, one processing refund per order, refund state changes only from the signed refund webhook, audited — `test_refund_needs_fresh_mfa_and_completes_only_from_webhook`, `test_partial_refund_keeps_access_and_payments_view_cannot_refund`. **Dual control above a threshold (SD-14) is not implemented**: open decision)
- **What:** Refunds are permissioned, deliberate and traceable.
- **Implement:** `finance_admin` permission, TOTP step-up and a reason code are required; a second approver above the SD-14 threshold; idempotent provider call; refund webhook updates state; full audit.
- **Accept:** a support or moderator role gets 403; a duplicate refund request is not sent twice.
- **Tests:** ST-PAY-08 · **Docs:** PAYMENT_SECURITY §8

#### SEC-06.08 Daily reconciliation
`P0` · Phase 6 · Complexity M · Module `payments` (Celery) · Depends SEC-06.04 · Status Not started (needs the live provider's settlement API, D-6. The billing job expires unpaid orders and lists `review` orders for finance; that is not reconciliation)
- **What:** Catch payments and entitlements that disagree with the provider.
- **Implement:** Compare the provider's payments and settlement reports with local records; report missing webhooks, amount mismatches and orphan entitlements; alert finance and security.
- **Accept:** a seeded mismatch in a sandbox fixture is reported.
- **Tests:** ST-PAY-09 · **Docs:** PAYMENT_SECURITY §9

#### SEC-06.09 Payment data minimisation
`P0` · Phase 6 · Complexity S · Module `payments` · Depends SEC-04.04 · Status Partial (Phase 6: orders, refunds and invoices store provider ids, amounts, currency, status and the member's name only; no card or UPI fields exist in the schema; admin views show event type, outcome and time, never webhook bodies. Provider events keep only the event id, type, outcome and a SHA-256 of the body — never the body. No log/database scan run yet)
- **What:** Store only what the provider returns that we need.
- **Implement:**
  - Keep provider IDs, status, amount, currency, method type, and card network and last 4 digits if the provider returns them.
  - Never store full card number, CVV, expiry, UPI PIN or netbanking credentials.
  - Never log raw provider payloads containing personal data.
- **Accept:** schema review plus log and database scans in a sandbox run find no card numbers.
- **Tests:** ST-PAY-10 · **Docs:** PAYMENT_SECURITY §10

#### SEC-06.10 Payment fraud monitoring
`P1` · Phase 6 · Complexity M · Module `payments`, observability · Depends SEC-10.02 · Status Not started (checkout rate limit only; alerts are SEC-10 work)
- **What:** Spot patterns that suggest card testing or abuse.
- **Implement:** Alerts on failed-payment velocity per user and IP, many payment methods per account, chargebacks or disputes, and refund spikes.
- **Accept:** synthetic events trigger the alerts.
- **Tests:** ST-MON-03 · **Docs:** PAYMENT_SECURITY §11

#### SEC-06.11 Multi-currency readiness (INR now, AED later)
`P1` · Phase 6 · Complexity S · Module `subscriptions`, `payments` · Depends D-1 · Status Partial (Phase 6: exact `numeric` amounts with currency on every price, order, invoice and refund; `billing.enabled_currencies` and `billing.default_market` settings; checkout refuses prices in disabled currencies or other markets — `test_checkout_refuses_unavailable_prices`. Provider routing per currency waits for D-6)
- **What:** Adding AED later needs configuration, not redesign.
- **Implement:** Exact amounts (`numeric`, converted to integer minor units at the provider boundary) with currency on every price, order and invoice; AED prices exist but are disabled (D-1); provider routing per currency; no float arithmetic.
- **Accept:** an AED price cannot be purchased while disabled.
- **Tests:** ST-PAY-11 · **Docs:** PAYMENT_SECURITY §12

#### SEC-06.12 App-store billing verification (if required)
`P0` if adopted · Phase 6 · Complexity L · Module `payments`, mobile · Depends D-6 · Status Not started
- **What:** In-app purchases are verified server-side.
- **Implement:** If store policy requires in-app purchase for digital subscriptions in the mobile app: validate receipts with the App Store Server API and Google Play Developer API, handle server notifications, map them to entitlements idempotently, and never trust the device's claim.
- **Accept:** a forged receipt is rejected.
- **Tests:** ST-PAY-12 · **Docs:** PAYMENT_SECURITY §13

#### SEC-06.13 Payment secrets
`P0` · Phase 6 · Complexity S · Module `infrastructure/aws/secrets` · Depends SEC-02.08 · Status Partial (Phase 6: `PAYMENT_SANDBOX_SECRET` and provider settings only from the environment; the sandbox is refused unless `PAYMENTS_ALLOW_SANDBOX=true` and refused by production settings; no secret in the repository. Secrets Manager wiring is infrastructure work, not started)
- **What:** Payment credentials are protected and separated by environment.
- **Implement:** API keys and webhook secrets live in Secrets Manager with separate test and live keys per environment and a rotation runbook. Live keys exist only in production.
- **Accept:** staging cannot reach live keys.
- **Tests:** ST-NET-04 · **Docs:** PAYMENT_SECURITY §14

#### SEC-06.14 Invoices and payment-history access
`P0` · Phase 6 · Complexity S · Module `payments` · Depends SEC-07.02 · Status Implemented (Phase 6: invoices addressed by UUID, owner-only for members (404 otherwise), finance via `payments.view`; `Invoice` is an immutable model; numbers from a locked per-series counter; download served with CSP, nosniff and no-store — `test_members_see_only_their_own_orders_and_invoices`, `test_invoice_is_immutable`; E2E cross-member 404 for order and receipt. Credit notes are not built: refunds are recorded against the order)
- **What:** Invoices are visible only to the right people and cannot be altered.
- **Implement:** Owner and finance roles only; invoice numbers are not guessable in URLs (UUID); issued invoices are immutable; credit notes for corrections.
- **Accept:** cross-account access returns 404.
- **Tests:** ST-API-02 · **Docs:** PAYMENT_SECURITY §10

### SEC-07 — API and application security
Reference: OWASP API Security Top 10 (2023). Mapping in SECURITY_ARCHITECTURE §6.

#### SEC-07.01 OWASP API checklist in every PR
`P0` · Phase S0 · Complexity S · Module `.github` · Depends — · Status Not started
- **What:** Reviewers check every API change against the OWASP API risks.
- **Implement:** A pull request template section covering object authorisation, property authorisation, resource limits, function authorisation, business-flow abuse, SSRF, misconfiguration, inventory and unsafe consumption.
- **Accept:** the template is present in the repository.
- **Tests:** — · **Docs:** SECURITY_ARCHITECTURE §6

#### SEC-07.02 Object-level authorisation (IDOR/BOLA) test matrix
`P0` · Phase 2–6 (with each feature) · Complexity L · Module every domain app, `tests/backend/security` · Depends SEC-03.12 · Status Partial (URL permission audit; UUID keys)
- **What:** Users cannot reach other users' objects.
- **Implement:**
  - A cross-account matrix covering profiles, photos, identity documents, interests, conversations, messages, notifications, invoices, payments, subscriptions, broker clients and guardian links.
  - For each object type: owner, other user, guardian with and without scope, broker with and without consent, moderator, and administrator with and without permission.
  - Foreign or unknown objects return 404.
- **Accept:** matrix tests pass for each released feature; adding a model without matrix coverage fails a meta-test.
- **Tests:** ST-API-02 · **Docs:** SECURITY_TEST_PLAN §4

#### SEC-07.03 Property-level authorisation and mass assignment
`P0` · Phase 2 onward · Complexity M · Module domain apps · Depends SEC-04.02 · Status Partial (registration picks allowed fields; the BFF uses `pick()` allow-lists)
- **What:** Callers cannot set fields they should not control.
- **Implement:** Write serializers make status, role, verification flags, `is_staff`, ownership and price fields read-only; unknown fields are rejected with 400.
- **Accept:** a test posts each protected field and sees no change.
- **Tests:** ST-API-03 · **Docs:** API_SPECIFICATION §1

#### SEC-07.04 Function-level authorisation
`P0` · Phase 1 onward · Complexity — · Module `backend` · Depends — · Status **Implemented & tested (Phase 1)** (`test_permissions_audit.py`; admin APIs require MFA in `test_mfa.py`)
- **What:** Every endpoint declares its permissions, and admin endpoints require MFA.
- **Implement:** Keep extending the role × endpoint matrix as endpoints are added.
- **Accept:** the meta-test fails for an undeclared view.
- **Tests:** ST-API-01, ST-API-05 · **Docs:** SECURITY §6.1

#### SEC-07.05 Per-endpoint-group throttles and resource limits
`P0` · Phase S0 (framework, auth groups) / per feature · Complexity M · Module `backend/core/throttling.py`, domain apps · Depends — · Status Partial (`anon`, `user`, `auth` scopes; OTP limits; lockout)
- **What:** Precise backend limits per group. These are the authoritative limits; the edge only adds a first layer.
- **Implement:**
  - Groups: `register`, `login`, `otp_send`, `otp_verify`, `password_reset`, `profile_search`, `interest_send`, `message_send`, `upload`, `checkout`.
  - Keyed per account, phone or user as well as per IP; rates live in platform settings; default values in CLOUD_INFRASTRUCTURE §5.
  - Pagination caps; `DATA_UPLOAD_MAX_MEMORY_SIZE`; per-view upload size limits; query timeouts.
- **Accept:** each group returns 429 with `Retry-After` above its rate; other groups are unaffected.
- **Tests:** ST-API-04 · **Docs:** API_SPECIFICATION §1, CLOUD_INFRASTRUCTURE §5

#### SEC-07.06 Sensitive business-flow abuse limits
`P1` · Phase 2–5 · Complexity M · Module `matchmaking`, `brokers`, `messaging` · Depends SEC-07.05 · Status Not started
- **What:** Limit abuse of the core matchmaking flows.
- **Implement:** Daily interest caps, broker profile-view caps, contact-reveal limits, mass-messaging detection (ROADMAP §5 defaults).
- **Accept:** the caps are enforced server-side.
- **Tests:** ST-API-04, ST-DLG-05 · **Docs:** API_SPECIFICATION

#### SEC-07.07 SSRF prevention
`P1` · Phase 2 onward · Complexity S · Module `backend` · Depends SEC-02.06 · Status Partial (no user-supplied URL fetching exists)
- **What:** The server never fetches arbitrary URLs.
- **Implement:** No feature fetches URLs supplied by users; provider clients use fixed base URLs; egress control as backup.
- **Accept:** a code review rule; a lint check for `requests.get(` calls with variable hosts.
- **Tests:** ST-API-06 · **Docs:** SECURITY_ARCHITECTURE §6

#### SEC-07.08 Security misconfiguration guard
`P1` · Phase S0 · Complexity S · Module `backend/config` · Depends — · Status Partial (`prod.py` guard: DEBUG, weak key, wildcard hosts, console SMS; API docs and Django admin off)
- **What:** Production refuses to start with unsafe settings.
- **Implement:** Extend the guard to require database TLS (SEC-03.02), cookie flags, the CORS allow-list, `CLIENT_IP_SOURCE` (SEC-01.13) and a secrets source.
- **Accept:** settings tests cover each refusal.
- **Tests:** ST-API-07 · **Docs:** SECURITY §6

#### SEC-07.09 API inventory
`P1` · Phase S0 · Complexity S · Module `.github/workflows`, `backend` · Depends — · Status Not started
- **What:** Know exactly which endpoints exist.
- **Implement:** Commit the generated OpenAPI schema and diff it in CI, so new endpoints are visible in review; remove deprecated endpoints; keep the docs UI off in staging and production.
- **Accept:** CI fails when the schema changes without the committed file being updated.
- **Tests:** ST-API-07 · **Docs:** API_SPECIFICATION

#### SEC-07.10 Safe consumption of third-party APIs
`P1` · Phase 2 onward · Complexity S · Module provider clients · Depends — · Status Partial (provider interfaces)
- **What:** Treat provider responses and webhooks as untrusted input.
- **Implement:** Validate provider responses; set timeouts and bounded retries; use a circuit breaker for SMS, email, payment and IDV providers.
- **Accept:** tests with malformed provider responses.
- **Tests:** ST-API-08 · **Docs:** SECURITY_ARCHITECTURE §6

#### SEC-07.11 Web BFF protections
`P0` · Phase 1 onward · Complexity — · Module `web/shared/server` · Depends — · Status **Implemented & tested (Phase 1)** (`web/shared/test/bff.test.ts`: CSRF double-submit, Origin, path allow-list, workspace check, HttpOnly cookies)
- **What:** The BFF keeps tokens away from browser JavaScript and forwards only allowed requests.
- **Implement:** Extend the allow-list per phase.
- **Accept:** BFF tests stay green.
- **Tests:** ST-API-09 · **Docs:** SECURITY §6.2

#### SEC-07.12 CI security scanning
`P0` · Phase S0 (secret scanning) / S1 (the rest) · Complexity M · Module `.github/workflows` · Depends — · Status Partial (`pip-audit`, `npm audit`, ruff `S`, Dependabot)
- **What:** Automated checks for secrets, vulnerable images, risky IaC and runtime issues.
- **Implement:**
  - Secret scanning (e.g. gitleaks) on every push, with history scanned once.
  - Container image scanning (e.g. Trivy), failing on high and critical findings with a fix available.
  - IaC scanning (e.g. Checkov or Trivy config).
  - DAST baseline (OWASP ZAP baseline) against staging.
  - Accepted findings recorded in SECURITY §6.4.
- **Accept:** each scanner runs in CI; a planted fake secret in a test branch fails the build.
- **Tests:** ST-SCAN-01 to ST-SCAN-04 · **Docs:** SECURITY §6.4, TESTING

#### SEC-07.13 Nonce-based CSP for the web apps
`P2` (admin dashboard `P1`) · Phase 7 · Complexity M · Module `web/shared/next-config.mjs`, middleware · Depends — · Status Not started (known gap SECURITY §6.2)
- **What:** Remove `'unsafe-inline'` from `script-src`.
- **Implement:** Per-request nonces through Next.js middleware.
- **Accept:** the CSP has no `'unsafe-inline'` for scripts; E2E passes.
- **Tests:** ST-EDGE-05 · **Docs:** SECURITY §6.2

#### SEC-07.14 Photo upload pipeline
`P0` · Phase 2 · Complexity M · Module `verification`, `candidates` · Depends SD-9 · Status Not started
- **What:** Uploaded photos are validated, cleaned and scanned before anyone sees them.
- **Implement:** Magic-byte sniffing and an extension allow-list; size limits; re-encode to strip EXIF and GPS data; malware scan before the file becomes visible; random keys; moderation status.
- **Accept:** a polyglot file, an oversized file and the EICAR test file are all rejected or quarantined.
- **Tests:** ST-IDV-03, ST-IDV-04 · **Docs:** SECURITY §2

#### SEC-07.15 WebSocket security
`P0` · Phase 5 · Complexity M · Module `messaging` · Depends SEC-08.01 · Status Not started
- **What:** Chat connections are authorised and kept authorised.
- **Implement:**
  - One-time short-lived tickets; `Origin` check.
  - The mutual-connection check runs on connect and on every message.
  - Block or revoke closes the socket; per-connection message limits.
- **Accept:** a socket opened without mutual acceptance is refused, and an existing one closes after a block.
- **Tests:** ST-API-10 · **Docs:** API_SPECIFICATION §2.11

#### SEC-07.16 Supply-chain hardening
`P1` · Phase S0 · Complexity S · Module `.github/workflows`, Dockerfiles · Depends — · Status Partial (lockfiles; Dependabot)
- **What:** Reduce the risk from third-party code and build steps.
- **Implement:** Third-party GitHub Actions pinned by commit SHA; base images pinned by digest; SBOM generation at release (P2 part); least-privilege workflow `permissions:`.
- **Accept:** a lint check for unpinned actions.
- **Tests:** ST-SCAN-05 · **Docs:** TESTING

#### SEC-07.17 Independent security assessment before launch
`P0` · Phase 7 · Complexity L · Module whole platform · Depends SD-10 · Status Not started
- **What:** An external penetration test of the web apps, API, mobile app and cloud configuration in staging, plus re-testing of fixes.
- **Implement:**
  - Written scope and rules of engagement.
  - Synthetic data only; no destructive testing against production.
  - Every fixed finding gets a regression test.
- **Accept:** no open critical or high findings at launch, or each one has written risk acceptance from the product owner.
- **Tests:** ST-SCAN-06 · **Docs:** SECURITY_TEST_PLAN §8

### SEC-08 — Guardian and broker access control
Design: SECURITY_ARCHITECTURE §5. **Every delegate request must pass five checks:**

1. The relationship is active.
2. The permission exists.
3. The action is within scope.
4. The access is not revoked or expired.
5. Disclosure of the requested data is permitted.

#### SEC-08.01 Delegation authorisation service (five-condition check)
`P0` · Phase 2 (design and data model) / 3 (merged before the first guardian endpoint) · Complexity L · Module `backend/core/delegation.py` (shared by `guardians` and `brokers`) · Depends SEC-03.12 · Status Implemented and tested for guardians (Phase 3: `guardians.access.authorize`, wrapped by `core.delegation.authorize_delegate`) and brokers (Phase 4: `brokers.access.authorize`, plus a sixth condition — the broker profile must be approved; `test_broker_security.py` cross-broker matrix)
- **What:** One function, `authorize_delegate(actor, candidate, action, fields=None)`, evaluates all five conditions against live database state. It denies by default and returns the allowed field set.
- **Implement:**
  - Every guardian and broker view and service calls it; no direct queryset access.
  - Unit tests per condition, plus a meta-test that every delegate route calls it.
- **Accept:** each failing condition denies (404 for objects, 403 for actions) with a stable error code.
- **Tests:** ST-DLG-01 · **Docs:** SECURITY_ARCHITECTURE §5, DATABASE_SCHEMA §4

#### SEC-08.02 Immediate revocation
`P0` · Phase 3–4 · Complexity M · Module `guardians`, `brokers`, `core.delegation` · Depends SEC-08.01 · Status Implemented and tested for guardians and brokers (no permission cache; revoking a broker scope cascades dependants and removes saved suggestions; `test_revocation_takes_effect_on_next_request_and_cascades`, E2E `broker_flow.js`); WebSocket part pending Phase 5
- **What:** Revocation takes effect on the delegate's next request.
- **Implement:** No permission caching beyond one request, or cache invalidation on revoke; pending delegate actions are cancelled; WebSocket subscriptions are dropped; the candidate and delegate are notified; audited.
- **Accept:** a delegate request immediately after revocation fails.
- **Tests:** ST-DLG-02 · **Docs:** SECURITY_ARCHITECTURE §5

#### SEC-08.03 Broker disclosure limits
`P0` · Phase 4 · Complexity M · Module `brokers` · Depends SEC-08.01 · Status Implemented, tested (Phase 4: contact details only with the separate `view_contact_details` grant; no photos, conversations or privacy settings in broker serializers; member cards follow the other member's privacy at the client's relationship level — `test_profile_view_and_contact_need_separate_grants`, `test_search_respects_both_candidates_preferences_privacy_and_blocks`)
- **What:** Brokers see only what the candidate has disclosed to them.
- **Implement:**
  - Brokers never receive private conversations or message content.
  - They get no contact details (phone or email) unless the candidate has explicitly disclosed them to that broker.
  - Field sets come from the delegation scope; nothing comes from the raw model.
- **Accept:** the broker serializer never contains conversation or contact fields without disclosure.
- **Tests:** ST-DLG-03 · **Docs:** API_SPECIFICATION §2.9

#### SEC-08.04 Anti-scraping limits for brokers
`P0` · Phase 4 · Complexity M · Module `brokers`, observability · Depends SEC-07.05 · Status Partial (Phase 4: no export endpoint, paginated search, per-plan daily distinct-profile cap, per-broker action rate limit — `test_daily_profile_view_cap_blocks_scraping`; velocity **alerts** need the monitoring stack and are not built)
- **What:** Brokers cannot harvest the candidate directory.
- **Implement:** No export endpoint; pagination caps; daily profile-view limits per plan; velocity alerts.
- **Accept:** limits are enforced and an alert fires above the threshold.
- **Tests:** ST-DLG-05 · **Docs:** API_SPECIFICATION §2.10

#### SEC-08.05 Broker staff scoping
`P1` · Phase 4 · Complexity M · Module `brokers` · Depends SEC-08.01 · Status Not started
- **What:** Agency staff see only their assigned clients.
- **Implement:** Staff permissions are a subset of the agency's; the owner manages them; every action is audited.
- **Accept:** staff cannot reach unassigned clients.
- **Tests:** ST-DLG-04 · **Docs:** API_SPECIFICATION §2.10

#### SEC-08.06 Candidate-visible delegate activity log
`P1` · Phase 3–4 · Complexity S · Module `core.audit`, `guardians`, `brokers` · Depends SEC-04.07 · Status Implemented, tested (guardians: `guardian_activity` + `/candidate/family/activity/`; brokers: `broker_activity` + `/candidate/brokers/activity/`, shown on the portal's Brokers page)
- **What:** Candidates see who did what on their behalf.
- **Implement:** A list built from audit entries, filtered to the candidate.
- **Accept:** each delegate action appears in the list.
- **Tests:** ST-DLG-06 · **Docs:** API_SPECIFICATION

#### SEC-08.07 Candidate-only actions
`P0` · Phase 3–4 · Complexity S · Module `guardians`, `brokers`, `matchmaking` · Depends SEC-08.01 · Status Implemented and tested for guardians and brokers (candidate-only actions have no scope; brokers cannot edit identity, change permissions, privacy or credentials, or accept/decline interests — `test_broker_cannot_change_permissions_or_candidate_only_settings`, `test_only_the_recipient_candidate_can_accept_and_connection_follows`)
- **What:** Some actions can only ever be taken by the candidate.
- **Implement:** Hard-coded denial for delegates on: accept or revoke a delegation, delete the account, change the mobile number, email or password, accept a mutual connection for chat, and disclose contact details.
- **Accept:** each action returns 403 for guardians and brokers.
- **Tests:** ST-DLG-07 · **Docs:** SECURITY §3

#### SEC-08.08 Broker suspension effects
`P0` · Phase 4 · Complexity S · Module `brokers` · Depends SEC-08.02 · Status Partial (Phase 4: suspension, rejection or deactivation refuses every broker feature on the next request and blocks acceptance of the broker's invitations; deactivation also closes every client link — `test_suspension_blocks_on_next_request_and_reinstatement_restores`, `test_deactivation_closes_client_links_and_pending_invitations`. Sessions are **not** revoked, so a suspended broker can still sign in and see the status page; failed verification waits for D-4)
- **What:** Suspending or failing a broker cuts off their access.
- **Implement:** Suspension or failed verification ends all broker and staff access at once and revokes their sessions.
- **Accept:** a request after suspension is denied.
- **Tests:** ST-DLG-08 · **Docs:** API_SPECIFICATION §2.15

### SEC-09 — Identity verification documents

#### SEC-09.01 Dedicated identity-document bucket
`P0` · Phase 2 · Complexity M · Module `infrastructure/aws/storage`, `verification` · Depends SEC-02.07 · Status Partly done (Phase 5)
- **Done (application side):** a separate `identity_documents` storage alias. Development uses `backend/private/identity/`, which is ignored by git and never served. Production settings require `AWS_IDENTITY_DOCS_BUCKET`. Files are Fernet-encrypted before storage. Tests: `test_candidate_submits_documents_encrypted_in_private_storage`.
- **Not done:** the bucket, its KMS key and its policies (infrastructure needs approval).
- **What:** Identity documents live in their own locked-down bucket.
- **Implement:**
  - Separate private bucket with its own KMS key; Block Public Access; TLS-only policy.
  - Only the verification service role may access it; access logging or CloudTrail data events.
  - Noncurrent versions expire within days.
  - Local development uses a separate local storage directory, with synthetic documents only.
- **Accept:** policy tests pass; no other task role can read the bucket.
- **Tests:** ST-NET-02, ST-IDV-01 · **Docs:** PRIVACY_AND_DATA_PROTECTION §4

#### SEC-09.02 Validated, scanned upload pipeline
`P0` · Phase 2 · Complexity M · Module `verification` · Depends SD-9, SEC-09.01 · Status Partly done (Phase 5)
- **Done:** server-side image decoding (JPEG, PNG, WebP only; PDF not accepted), a size limit (`verification.max_document_mb`, 8 MB), a pixel limit and re-encoding, which drops metadata. Test: `test_document_type_and_file_validation`.
- **Not done:** the quarantine prefix and malware scan (SD-9).
- **What:** Documents are checked before any officer sees them.
- **Implement:**
  - Upload to a quarantine prefix, with size and content-type conditions on pre-signed POSTs.
  - Server-side magic-byte check (PDF, JPEG, PNG); 10 MB limit.
  - Malware scan, then promotion to the clean prefix. Failures are quarantined and the user is told to retry.
- **Accept:** EICAR, wrong types and oversized files never reach the clean prefix.
- **Tests:** ST-IDV-03, ST-IDV-04 · **Docs:** API_SPECIFICATION §2.4

#### SEC-09.03 Officer-only, assignment-based access
`P0` · Phase 2 · Complexity M · Module `verification`, admin API · Depends SEC-05.05 · Status Partly done (Phase 5)
- **Done:**
  - Opening a document needs the `verification.documents` permission, an MFA admin session and the case taken by that reviewer.
  - The backend streams the decrypted image with `private, no-store`, and every opening is audited.
  - Guardians, brokers, moderators and other admins are refused.
  - Tests: `test_only_assigned_reviewer_with_permission_opens_documents`, `test_guardians_and_brokers_cannot_submit_or_read_verification`.
- **Not done:** a TOTP step-up for each opening, and a reason prompt per opening.
- **What:** Only the assigned verification officer can view a document.
- **Implement:**
  - Requires the `verification_officer` role, TOTP, a case assigned to that officer and a TOTP step-up.
  - A 60-second pre-signed GET with `no-store`; every issuance audited with a reason.
  - Brokers, guardians, moderators and other admins have no path to documents.
- **Accept:** every other role is denied.
- **Tests:** ST-IDV-01, ST-IDV-02 · **Docs:** API_SPECIFICATION §2.15

#### SEC-09.04 No serializer exposure of documents
`P0` · Phase 2 · Complexity S · Module `verification` · Depends SEC-04.02 · Status Done (Phase 5)
- **Done:** no response includes a storage key, file hash or URL; the image is only returned by the document route. No document numbers are collected. Test: `test_responses_never_expose_storage_paths_or_hashes`.
- **What:** Document storage details never leak through the API.
- **Implement:** Storage keys, URLs and full document numbers never appear in any serializer except the officer view endpoint; document numbers are masked and encrypted (SEC-04.03).
- **Accept:** a response scan finds no storage keys.
- **Tests:** ST-IDV-05 · **Docs:** API_SPECIFICATION §2.4

#### SEC-09.05 Retention and secure deletion
`P0` · Phase 2 · Complexity M · Module `verification` (Celery) · Depends SD-11 · Status Partly done (Phase 5)
- **Done:**
  - A withdrawal deletes the files at once.
  - `purge_verification_documents` deletes files of decided cases after `verification.purge_documents_after_days` and keeps the decision record.
  - Test: `test_retention_purge_disabled_by_default_then_purges_when_set`.
- **Not done:** the period is 0 (off) until D-12 / SD-11. The command is not scheduled because Celery beat is not configured. Deleting all S3 object versions needs the production bucket.
- **What:** Documents are deleted on schedule.
- **Implement:** Purge N days after the decision (proposed 90, D-12), deleting all object versions; keep the decision metadata; write a deletion audit record; legal-hold support.
- **Accept:** a frozen-time test purges every object version.
- **Tests:** ST-IDV-06 · **Docs:** PRIVACY_AND_DATA_PROTECTION §6

#### SEC-09.06 Third-party verification provider safeguards
`P1` (if adopted) · Phase 2 · Complexity M · Module `verification` · Depends D-4 · Status Not started
- **What:** Protect data shared with an external verification provider.
- **Implement:** Data processing agreement; India data residency; minimum fields sent; signed callbacks; provider payloads encrypted at rest.
- **Accept:** contract and test callbacks verified.
- **Tests:** ST-PAY-03 (pattern reused) · **Docs:** PRIVACY_AND_DATA_PROTECTION §10

#### SEC-09.07 Document-access anomaly alert
`P1` · Phase 2 · Complexity S · Module observability · Depends SEC-10.02 · Status Not started
- **What:** Alert when an officer exceeds N document views per hour or views a document outside their assignment (which is denied, and the attempt alerts).
- **Implement:** Alert rules on the audit stream.
- **Accept:** a synthetic burst alerts.
- **Tests:** ST-MON-01 · **Docs:** INCIDENT_RESPONSE_PLAN §8.4

#### SEC-09.08 Watermarked document viewing
`P3` · Future · Complexity M · Module `verification` · Depends — · Status Not started
- **What:** Render documents with an officer-ID watermark through the backend instead of raw URLs.
- **Implement:** To be designed.
- **Accept:** —
- **Tests:** — · **Docs:** —

### SEC-10 — Monitoring, alerting and incident response

#### SEC-10.01 Central logging with retention and access control
`P0` · Phase S1 · Complexity M · Module observability · Depends SEC-04.04, SD-7 · Status Partial (JSON logs with request IDs)
- **What:** One place to search logs safely.
- **Implement:** Application, edge, ALB, CloudTrail and database logs go to central storage with per-type retention; log access is limited to the security and operations roles. Logs never contain passwords, OTPs, CVVs, auth tokens or complete identity documents (SEC-04.04).
- **Accept:** a log-scan test in staging finds no forbidden data.
- **Tests:** ST-DATA-02, ST-MON-04 · **Docs:** SECURITY_ARCHITECTURE §7

#### SEC-10.02 Security alert catalogue
`P0` · Phase S1 → 7 · Complexity L · Module observability · Depends SEC-10.01 · Status Not started
- **What:** Implement the alerts in SECURITY_ARCHITECTURE §7.2.
- **Implement:** Alerts include:
  - Failed sign-in and lockout spikes; OTP send spikes and SMS spend; any admin sign-in, plus admin sign-in from a new device.
  - Role grants and MFA resets; identity document access bursts.
  - Webhook signature failures, amount mismatches, reconciliation mismatches and refund spikes.
  - WAF, rate-limit and DDoS surges; GuardDuty findings; root use; CloudTrail or Config changes; security groups opened to the world; S3 public-access changes.
  - Database access from unexpected sources; 5xx surges.
- **Accept:** each alert is fired once in staging with synthetic events, and its runbook link works.
- **Tests:** ST-MON-01 to ST-MON-03 · **Docs:** SECURITY_ARCHITECTURE §7.2

#### SEC-10.03 On-call and escalation
`P0` · Phase 7 · Complexity S · Module operations · Depends SD-7 · Status Not started
- **What:** Someone is always reachable when an alert fires.
- **Implement:** An on-call rota, a paging route by severity, and the escalation matrix in INCIDENT_RESPONSE_PLAN §3.
- **Accept:** a test page is acknowledged within the target time.
- **Tests:** ST-IR-02 · **Docs:** INCIDENT_RESPONSE_PLAN §3

#### SEC-10.04 Incident response plan and tabletop exercises
`P0` · Phase 7 (plan drafted now) · Complexity M · Module operations · Depends — · Status Partial (plan drafted: INCIDENT_RESPONSE_PLAN.md, not exercised)
- **What:** A practised response to the incidents most likely to hurt users.
- **Implement:** Tabletop exercises before launch for the breach, account takeover, payment fraud, identity document exposure, database compromise, DDoS and cloud compromise playbooks.
- **Accept:** exercise reports with actions closed.
- **Tests:** ST-IR-01 · **Docs:** INCIDENT_RESPONSE_PLAN

#### SEC-10.05 Error tracking with scrubbing
`P1` · Phase S1 · Complexity S · Module backend, web, mobile · Depends SD-7, SEC-04.04 · Status Not started
- **What:** Error tracking that does not leak personal data.
- **Implement:** An error tracker with scrubbing and no default personal data; residency confirmed; release tagging.
- **Accept:** a test error carries no forbidden fields.
- **Tests:** ST-DATA-03 · **Docs:** SYSTEM_ARCHITECTURE §10

#### SEC-10.06 Privileged access reviews
`P1` · Phase 7, then recurring · Complexity S · Module operations · Depends — · Status Not started
- **What:** Regular checks that privileged access is still appropriate.
- **Implement:** A monthly review of admin actions and role grants; a quarterly review of AWS, Cloudflare and admin roles; results recorded.
- **Accept:** the first review is recorded before launch.
- **Tests:** — · **Docs:** INCIDENT_RESPONSE_PLAN §10

#### SEC-10.07 Security metrics dashboard
`P2` · After launch · Complexity S · Module observability · Depends SEC-10.02 · Status Not started
- **What:** A trend view of security events.
- **Implement:** Dashboard of WAF blocks, throttles, lockouts, alerts and mean time to acknowledge and resolve.
- **Accept:** —
- **Tests:** — · **Docs:** —

#### SEC-10.08 Regulatory notification readiness
`P0` · Phase 7 · Complexity S · Module legal, operations · Depends legal review · Status Not started
- **What:** Be ready to notify regulators and users within legal deadlines.
- **Implement:** Contacts, templates and decision trees for CERT-In reporting (Indian directions currently require certain incidents to be reported within 6 hours), Data Protection Board and affected-user notification under the DPDP Act and Rules, payment provider notification and app stores, all confirmed by legal counsel.
- **Accept:** legal sign-off on INCIDENT_RESPONSE_PLAN §9.
- **Tests:** ST-IR-01 · **Docs:** INCIDENT_RESPONSE_PLAN §9

#### SEC-10.09 Tamper-resistant security logs
`P1` · Phase S1 · Complexity S · Module observability, `infrastructure/aws` · Depends SEC-02.10, SEC-03.04 · Status Partial (application-level audit immutability)
- **What:** Security logs cannot be quietly altered.
- **Implement:** Periodic export of `audit_logs` to an Object-Lock bucket in the log-archive account.
- **Accept:** exported objects cannot be deleted during retention.
- **Tests:** ST-NET-06 · **Docs:** DATABASE_SECURITY §7

## 6. Requirement → task → test traceability

Requirement IDs (RQ) restate the 2026-12-04 security brief. Test IDs are defined in SECURITY_TEST_PLAN §3.

| RQ | Requirement (from the brief) | Task(s) | Test(s) |
|---|---|---|---|
| RQ-01.1 | Cloudflare DNS, TLS, HTTPS | SEC-01.01, .02 | ST-EDGE-01, -02 |
| RQ-01.2 | WAF, managed rules, OWASP rules | SEC-01.04, .05 | ST-EDGE-03 |
| RQ-01.3 | DDoS protection | SEC-01.09 | ST-IR-01 |
| RQ-01.4 | Separate rate limits for registration, login, OTP request, OTP verify, password reset, search, interests, messaging, uploads, checkout; no blanket limit | SEC-01.06, SEC-07.05 | ST-EDGE-04, ST-API-04 |
| RQ-01.5 | Bot protection, IP reputation, credential stuffing | SEC-01.07, .08, SEC-05.04 | ST-EDGE-09, ST-AUTH-10 |
| RQ-01.6 | Security headers | SEC-01.10, SEC-07.13 | ST-EDGE-05 |
| RQ-01.7 | Origin protection; Cloudflare not a replacement for backend security | SEC-01.03, .13; all SEC-05/07 controls tested without the edge | ST-EDGE-01, -08; backend suites |
| RQ-01.8 | Event logging and alerting | SEC-01.14 | ST-MON-01 |
| RQ-01.9 | Environment-specific config; manual vs IaC marked; no tokens in repo | SEC-01.16, .17 | ST-NET-04, ST-SCAN-01, -03 |
| RQ-02.1 | Private DB and Redis; no public PostgreSQL/Redis | SEC-02.03, .04, SEC-03.01 | ST-NET-01 |
| RQ-02.2 | Restricted backend and admin access | SEC-02.04, SEC-01.15 | ST-NET-03, ST-EDGE-07 |
| RQ-02.3 | Egress limits | SEC-02.06 | ST-NET-05 |
| RQ-02.4 | Security groups / NACLs; SSH restrictions | SEC-02.04, .05 | ST-NET-03 |
| RQ-02.5 | No public private storage | SEC-02.07, SEC-09.01 | ST-NET-02 |
| RQ-02.6 | Separate dev/staging/prod | SEC-02.01, .09, SEC-01.16 | ST-NET-04 |
| RQ-03.1 | Encryption at rest; TLS in transit | SEC-03.01, .02 | ST-DB-01, -04 |
| RQ-03.2 | Separate app and migration users; least privilege | SEC-03.03, .04 | ST-DB-02 |
| RQ-03.3 | Secrets; connection restrictions | SEC-02.08, SEC-03.05 | ST-SCAN-01, ST-DB-08 |
| RQ-03.4 | Backups, encrypted backups, restore tests | SEC-03.06, .07 | ST-DB-03, -04 |
| RQ-03.5 | DB audit logging; monitoring | SEC-03.08, .13 | ST-DB-07, ST-MON-01 |
| RQ-03.6 | Migration safety | SEC-03.09 | ST-DB-05 |
| RQ-03.7 | Retention/deletion | SEC-03.10, SEC-04.09 | ST-DATA-06 |
| RQ-03.8 | SQLi protection; ORM-safe access | SEC-03.11 | ST-DB-06 |
| RQ-03.9 | No access just because a record exists | SEC-03.12, SEC-08.01 | ST-API-02, ST-DLG-01 |
| RQ-04.1 | Six data classes with controls | SEC-04.01, .02 | ST-DATA-10, -01 |
| RQ-04.2 | Encryption, minimisation, field/object permissions | SEC-04.03, .02, SEC-07.02 | ST-DATA-11, ST-API-02 |
| RQ-04.3 | Private S3, short-lived signed URLs, no ID docs in public storage | SEC-04.06, SEC-09.01, .03 | ST-DATA-04, ST-NET-02, ST-IDV-02 |
| RQ-04.4 | Access logging; export controls | SEC-04.07, .08 | ST-DATA-09, -05 |
| RQ-04.5 | Deletion workflows; consent revocation; retention | SEC-04.09, .10, SEC-03.10 | ST-DATA-06, -07 |
| RQ-04.6 | No advertising or resale use | SEC-04.11 | ST-DATA-12 |
| RQ-04.7 | Private data excluded from logs, analytics and errors | SEC-04.04, .05, SEC-10.05 | ST-DATA-02, -03, -08 |
| RQ-05.1 | Approved auth (password + OTP; admin TOTP); no OTP-only/password-free | SEC-05.01 | ST-AUTH-01 to -07 |
| RQ-05.2 | Suspicious sign-in detection | SEC-05.02 | ST-AUTH-08 |
| RQ-05.3 | Password change notifications | SEC-05.03 | ST-AUTH-09 |
| RQ-05.4 | Backend auth never replaced by Cloudflare or frontend | SEC-05.01, SEC-07.04 | ST-AUTH-01, ST-API-01 |
| RQ-06.1 | Hosted checkout; no PAN/CVV storage or logging | SEC-06.02, .09 | ST-PAY-01, -10 |
| RQ-06.2 | Webhook signatures and idempotency | SEC-06.04 | ST-PAY-03, -04 |
| RQ-06.3 | Server-side amount/currency; ownership | SEC-06.03, .05, .14 | ST-PAY-02, -05, -06, ST-API-02 |
| RQ-06.4 | Never trust the frontend redirect | SEC-06.06 | ST-PAY-07 |
| RQ-06.5 | Refund permissions; reconciliation | SEC-06.07, .08 | ST-PAY-08, -09 |
| RQ-06.6 | INR now, AED-ready; provider vs platform responsibilities | SEC-06.11; PAYMENT_SECURITY §2 | ST-PAY-11 |
| RQ-07.1 | OWASP API risks | SEC-07.01 to .10 | ST-API-* |
| RQ-07.2 | No IDOR on profiles, documents, conversations, payment history | SEC-07.02 | ST-API-02 |
| RQ-08.1 | Five-condition delegate check | SEC-08.01 | ST-DLG-01 |
| RQ-08.2 | Immediate revocation | SEC-08.02 | ST-DLG-02 |
| RQ-08.3 | No broker access to conversations or unrestricted contacts | SEC-08.03 | ST-DLG-03 |
| RQ-09.1 | Private storage; officer-only; logging; short-lived URLs; no public URLs | SEC-09.01, .03 | ST-IDV-01, -02, ST-NET-02 |
| RQ-09.2 | Malware scan; type and size validation | SEC-09.02 | ST-IDV-03, -04 |
| RQ-09.3 | Retention; secure deletion | SEC-09.05 | ST-IDV-06 |
| RQ-09.4 | No serializer exposure | SEC-09.04 | ST-IDV-05 |
| RQ-10.1 | Listed alerts | SEC-10.02 | ST-MON-01 to -03 |
| RQ-10.2 | Escalation for breach, ATO, payment fraud, ID exposure, DB compromise, DDoS, cloud compromise | SEC-10.03, .04 | ST-IR-01, -02 |
| RQ-10.3 | No passwords, OTPs, CVVs, tokens or complete ID documents in logs | SEC-04.04, SEC-10.01 | ST-DATA-02 |
| RQ-T.1 | Regression test for every security fix; synthetic data; no destructive tests in production | SECURITY_TEST_PLAN §2 | all |

## 7. Summary

| Workstream | Tasks | P0 | P1 | P2 | P3 | Already implemented & tested |
|---|---|---|---|---|---|---|
| SEC-01 Cloudflare | 17 | 11 | 6 | 0 | 0 | 0 |
| SEC-02 Network & cloud | 13 | 9 | 3 | 1 | 0 | 0 |
| SEC-03 Database | 14 | 9 | 5 | 0 | 0 | 0 |
| SEC-04 Data protection | 12 | 8 | 4 | 0 | 0 | 0 |
| SEC-05 Authentication | 9 | 5 | 3 | 0 | 1 | 1 (SEC-05.01) |
| SEC-06 Payments | 14 | 12 | 2 | 0 | 0 | 3 (SEC-06.04 sandbox, .06, .14) |
| SEC-07 API & app | 17 | 10 | 6 | 1 | 0 | 2 (SEC-07.04, .11) |
| SEC-08 Delegation | 8 | 6 | 2 | 0 | 0 | 0 |
| SEC-09 ID documents | 8 | 5 | 2 | 0 | 1 | 0 |
| SEC-10 Monitoring & IR | 9 | 5 | 3 | 1 | 0 | 0 |
| **Total** | **121** | **80** | **36** | **3** | **2** | **3** |

Counts use each task's first-listed priority. Tasks marked "`P1` (feature), `P0` before launch" (for example SEC-03.10, SEC-04.08, SEC-04.09) are counted as P1, but they must also be complete before public launch.

**Proposed order of work after approval:**

1. **S0, no-cost code and CI items, during Phase 2:**
   - SEC-04.04 log redaction; SEC-07.05 throttle groups; SEC-07.12 secret scanning.
   - SEC-03.02 / SEC-03.03 / SEC-03.04 database TLS, roles and grants (tested locally).
   - SEC-03.09 migration checks; SEC-01.13 client IP; SEC-04.01 classification register.
   - SEC-05.03 notifications; SEC-05.07 JWT key; SEC-07.01, SEC-07.08, SEC-07.09, SEC-07.16; SEC-02.12.
2. **Feature-bound controls with each phase:** SEC-04/07/08/09 in Phases 2–5, SEC-06 in Phase 6.
3. **S1, staging build-out** after SD-1 to SD-7 are approved.
4. **S2, launch gate (Phase 7):** production, independent assessment, restore drill, tabletop exercises.
