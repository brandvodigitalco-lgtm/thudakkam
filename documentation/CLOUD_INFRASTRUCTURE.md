# THUDAKKAM — Cloud Infrastructure & Cloudflare Plan

> Status: **Proposed for product-owner review (2026-12-04). Nothing has been purchased, created or configured.** Decisions SD-1 to SD-7 and SD-13/SD-15 in [SECURITY_BACKLOG §4](SECURITY_BACKLOG.md#4-decisions-needed-from-the-product-owner) must be approved first.
> No Cloudflare API tokens, origin certificates, private keys, AWS credentials or account identifiers are ever committed to this repository. CI receives them as encrypted GitHub environment secrets or through OIDC (no stored keys).
>
> Cloudflare features and limits differ by plan and change over time. Every plan-dependent item below is marked **[plan]** and must be checked against Cloudflare's current plan comparison before purchase.

## 1. Summary

```text
Internet → Cloudflare (DNS, TLS, WAF, DDoS, rate limits, bots, Access for admin)
        → AWS ALB (accepts Cloudflare only)          ← public entry point
        → ECS Fargate tasks in private subnets (web/BFF, Django API, Celery)
        → private services: RDS PostgreSQL, ElastiCache Redis (isolated subnets),
          private S3 via VPC endpoint, Secrets Manager/KMS, CloudWatch/CloudTrail
```

Cloudflare does **not** protect private AWS resources or internal services by itself. They are protected by having no public address, by security groups and subnet routing, and by the origin lock (§3.3). Cloudflare is never a substitute for backend authentication, authorisation or application security.

## 2. Environments

| | Development | Staging | Production |
|---|---|---|---|
| Where | Developer machines (`docker compose`) and CI | AWS staging account | AWS production account |
| Data | Synthetic only | Synthetic only | Real |
| Cloudflare | None (localhost) | Separate staging zone or hostnames, separate API token, behind Cloudflare Access, `noindex` | Production zone, separate API token |
| AWS | None | Own account, VPC, KMS keys, buckets, secrets | Own account, VPC, KMS keys, buckets, secrets |
| Providers | Console SMS and email (Mailpit), sandbox payment | Provider sandboxes and test keys | Live keys (only here) |
| Changes | Free | Via reviewed IaC from `main` | Via reviewed IaC with manual approval in a protected GitHub environment |

Production data is never copied to development or staging (rule 10). Staging cannot read production resources; enforced by separate accounts and tested by ST-NET-04.

## 3. Cloudflare — DNS, TLS and origin protection

### 3.1 DNS (SEC-01.01)

| Record | Proxied | Purpose |
|---|---|---|
| apex, `www` | Yes | Public website |
| `app` | Yes | Candidate and guardian portal |
| `broker` | Yes | Broker dashboard |
| `admin` | Yes + Cloudflare Access | Admin dashboard and admin API |
| `api` | Yes | REST API and WebSocket for the mobile app |
| `staging-*` (or a separate staging zone) | Yes + Access | Staging |
| CAA | — | Allow only the chosen certificate authorities |
| MX / SPF / DKIM / DMARC | — | Transactional email (provider decided in Phase 7) |

- DNSSEC is enabled.
- No DNS-only (grey-cloud) record ever points at an origin.
- Origin addresses (ALB DNS names) are not published.
- The registrar account has 2FA and registrar lock.

The hostnames are proposed; final names will follow the domain the product owner chooses.

### 3.2 TLS (SEC-01.02)

| Setting | Value |
|---|---|
| SSL/TLS mode | **Full (strict)**: the edge validates the origin certificate |
| Minimum TLS version | 1.2; TLS 1.3 enabled |
| Always Use HTTPS | On |
| HSTS | Sent by the origin (Django: one year, includeSubDomains, preload). The edge does not add a second, conflicting HSTS header. Preload submission happens only after every subdomain is HTTPS-only |
| Origin certificate | ACM public certificate on the ALB (option A), or Cloudflare Origin CA (option B / Tunnel). Private keys never leave ACM or Cloudflare and are never in the repository |

### 3.3 Origin protection (SEC-01.03, decision SD-2)

| | Option A — ALB locked to Cloudflare (recommended) | Option B — Cloudflare Tunnel |
|---|---|---|
| Public ingress | ALB in public subnets, but its security group allows 443 **only** from a managed prefix list of Cloudflare IP ranges. IaC refreshes the list from Cloudflare's published ranges | None. `cloudflared` tasks in private subnets connect outwards to Cloudflare |
| Proof the request came through *our* zone | Authenticated Origin Pulls (mTLS): Cloudflare presents a client certificate (per-hostname certificate preferred) and the ALB verifies it with a trust store | Inherent: only our tunnel credentials can serve the hostname |
| Trade-offs | Standard AWS pattern; works with ECS autoscaling and WebSockets; small extra cost of the ALB | No public attack surface at the origin; one more component (`cloudflared`) to run and monitor; the tunnel token is a secret |

With either option, a request sent straight to the origin (bypassing Cloudflare) must fail. This is verified by ST-EDGE-01.

### 3.4 Client IP (SEC-01.13)

Behind Cloudflare, the real client address is in `CF-Connecting-IP`. The backend gets a `CLIENT_IP_SOURCE=cloudflare` mode that trusts this header only because the origin accepts nothing except Cloudflare (§3.3). The BFF forwards the value unchanged. Until this is done, rate limiting and audit IPs behind the edge would be wrong. This closes SECURITY §6.5.1.

## 4. Cloudflare — security features

### 4.1 Rollout method

Every rule set starts in **log** mode on staging. The full E2E suite runs against staging, and false positives are reviewed for at least two weeks. The rules then move to **block**, first in staging and then in production. Each change goes through IaC review (§6).

### 4.2 Managed rulesets (SEC-01.04) [plan]

- **Cloudflare Managed Ruleset:** on, default actions.
- **OWASP Core Ruleset:** on. Start at the lowest paranoia level with a moderate anomaly threshold, then tighten.
- **Exposed or leaked credentials checks:** on where the plan provides them (§4.6).

### 4.3 Custom rules (SEC-01.05)

| # | Rule | Action |
|---|---|---|
| C-1 | Methods other than GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS | Block |
| C-2 | `/api/v1/admin/*` on any hostname other than `admin` | Block |
| C-3 | `/api/docs*`, `/api/schema*` on production hostnames | Block (the origin also disables them) |
| C-4 | `/api/v1/webhooks/*`: skip bot and challenge features; keep rate limit and WAF | Skip (challenges only) |
| C-5 | Requests to `api` with a browser-only path (e.g. `/_next/*`) | Block |
| C-6 | Country rules | **None by default.** Diaspora users are expected; any geo rule needs product-owner approval |

### 4.4 Exceptions register

Every WAF exception is recorded here with rule ID, path, reason, owner and review date. The register is empty until rules are tuned in staging.

| Rule ID | Path | Reason | Owner | Review by |
|---|---|---|---|---|
| — | — | — | — | — |

### 4.5 Bots and Turnstile (SEC-01.07) [plan]

- Bot Fight Mode, or Super Bot Fight Mode on paid plans, **must not challenge `api` or `/api/*` calls from the mobile app**, because a native client cannot solve a JavaScript challenge. Scope it to browser hostnames, or use skip rules for API paths.
- **Turnstile** on web register, login and password-reset forms. The BFF sends the token to the backend, which verifies it with Cloudflare's siteverify API before processing. A missing or invalid token is rejected server-side.
- Mobile clients rely on backend throttles and lockout. App attestation is a future item (SEC-05.09).

### 4.6 Credential stuffing and IP reputation (SEC-01.08) [plan]

- **Leaked-credentials detection:** where the plan provides it, Cloudflare adds a header when a submitted username and password pair is known to be leaked. The backend still requires the mobile OTP, records the signal, and asks the user to change their password after sign-in.
- **IP reputation:** a managed challenge on browser auth pages for high-threat sources; API paths get 429 instead.
- Backend per-IP-across-accounts counters (SEC-05.04) work even without these edge signals.

### 4.7 DDoS (SEC-01.09)

L3/L4 DDoS protection is always on. The HTTP DDoS managed ruleset stays at default sensitivity, and any override is recorded here. The response procedure is in INCIDENT_RESPONSE_PLAN §8.6. No load or attack simulation is run against Cloudflare-protected hostnames without following Cloudflare's published testing policy and getting product-owner approval.

### 4.8 Security headers (SEC-01.10)

The origin already sends these:

- **API (`core/middleware.py`):** CSP `default-src 'none'`, Permissions-Policy, COOP, `nosniff`, `no-store` for `/api/`.
- **Web (`web/shared/next-config.mjs`):** CSP, `X-Frame-Options: DENY`, `nosniff`, Referrer-Policy.
- **Django:** HSTS.

Cloudflare Transform Rules are used only to fill gaps on edge-generated pages, and must never duplicate or weaken origin headers. The nonce-based CSP is SEC-07.13.

### 4.9 Caching (SEC-01.11)

| Path | Cache |
|---|---|
| `/_next/static/*`, fingerprinted assets, public marketing pages | Cache (respect origin headers) |
| `api` hostname, `/api/*` on any hostname (including BFF routes), `/ws/*` | **Bypass** |
| Any response with `Set-Cookie` or `Cache-Control: private/no-store` | **Bypass** |
| Authenticated pages (portal, broker, admin) | **Bypass** |
| S3 signed URLs (photos, documents) | Not served through Cloudflare at all; the client fetches directly from S3 |

Check ST-EDGE-06: crawl staging and assert that `cf-cache-status` is never `HIT` on a private route.

### 4.10 WebSockets (SEC-01.12)

WebSockets are enabled for the `api` hostname. `/ws/*` bypasses the cache and is rate-limited per IP. The origin enforces one-time tickets and the `Origin` check (SEC-07.15).

### 4.11 Logging and alerting (SEC-01.14) [plan]

- Cloudflare notifications for HTTP DDoS attacks and security-event spikes, sent to the security channel.
- Event export to the central log store: Logpush on plans that include it; otherwise scheduled pulls from the GraphQL Analytics API (aggregate), plus review of dashboard Security Events.
- Alerts A-10 in SECURITY_ARCHITECTURE §7.2.

### 4.12 Admin protection with Cloudflare Access (SEC-01.15, SD-13)

- An Access application on `admin` (and on staging hostnames) allows only named staff identities, through the identity provider or email one-time PIN, with an 8-hour session.
- This is **in addition to** password + mobile OTP + TOTP at the backend.
- Access audit logs feed the central store.

## 5. Rate limits by endpoint group (SEC-01.06, SEC-07.05)

There are two layers:

- **Edge (Cloudflare), per IP:** coarse and generous. Indian mobile carriers place many users behind shared CGNAT addresses, and families often share one home network. Its job is to stop floods, not individual users.
- **Backend (Django + Redis):** precise and authoritative, keyed per account, phone or user as well as per IP. Rates live in platform settings so administrators can tune them without a deploy.

There is no single site-wide limit. API and mobile paths answer **429 with `Retry-After`**; only browser page routes may get a managed challenge.

All values are **proposed starting points**, to be tuned against staging traffic before launch. Paths are relative to `/api/v1` on `api`, plus the matching BFF routes (`/api/auth/*`, `/api/proxy/*`) on web hostnames.

| Group | Paths | Edge (per IP) | Backend (authoritative) | Status of backend limit |
|---|---|---|---|---|
| Registration | `auth/send-otp/`, `auth/verify-otp/`, `auth/register/` | 20 / min | OTP send 3 / 10 min / phone and 10 / h / IP; register 10 / h / IP | OTP limits exist; register group new |
| Login | `auth/login/` | 30 / min | 5 failures → 15-min account lockout; 30 failures / h / IP across accounts | Lockout exists; per-IP counter new |
| OTP request (sign-in resend) | `auth/login/resend/` | 10 / min | 30-s cool-down; 3 / 10 min / phone | Exists |
| OTP verification | `auth/login/verify/`, `auth/verify-otp/`, `auth/mfa/verify/` | 30 / min | 5 attempts per code; counts toward lockout | Exists |
| Password reset | `auth/password/reset/request/`, `auth/password/reset/` | 10 / min | 3 requests / h / account; 10 / h / IP | New |
| Profile search | `search/profiles/`, `search/advanced/`, `brokers/search/` | 120 / min | 60 / min / user; daily view caps per plan (brokers) | New (Phase 2/4) |
| Interests | `interests/` (POST), `interests/{id}/respond/` | 30 / min | Daily caps (proposed 5 free / 30 premium, ROADMAP §5) | New (Phase 2) |
| Messaging | `conversations/{id}/messages/` (POST), `/ws/*` | 120 / min | 30 messages / min / user | New (Phase 5) |
| Uploads | `profiles/{id}/photos/`, `verification/{id}/documents/` | 20 / min | Photos 10 / h / user; documents 5 / day / user; size limits | New (Phase 2) |
| Checkout initiation | `checkout/` | 20 / min | 5 / 10 min / user; one pending order per price | New (Phase 6) |
| Payment webhooks | `webhooks/payments/{provider}/` | 600 / min, no challenge | Signature check; idempotent | New (Phase 6) |
| Everything else | — | No edge rule | Existing `anon` 60/min and `user` 240/min | Exists |

[plan] The number of rate-limiting rules and the available counting keys (IP only, or headers, cookies and paths) differ by plan. Groups are merged into as few edge rules as the chosen plan allows, using path expressions. The backend limits do not depend on the plan.

## 6. Configuration management: manual vs infrastructure as code

**IaC tool (SD-3, recommended): Terraform/OpenTofu** with the AWS and Cloudflare providers.

- **Location:** `infrastructure/terraform/{modules,envs/staging,envs/production}`, which replaces the empty `infrastructure/aws` and `infrastructure/deployment` placeholders once approved.
- **State:** stored in an S3 bucket in the security account, with locking and KMS encryption.
- **Pull requests:** CI runs `plan` with read-only credentials. `apply` needs a protected GitHub environment and, for production, manual approval.
- **Drift:** a weekly `plan` detects drift.

| Item | How | Notes |
|---|---|---|
| Cloudflare account creation, plan purchase, billing | **Manual (dashboard)** | Needs product-owner approval and payment |
| Account members, 2FA, roles | **Manual** | Owner + one backup admin; staff by least privilege |
| Registrar nameserver change, registrar lock | **Manual (registrar)** | One-off |
| API token creation (scoped per environment) | **Manual** | Stored in GitHub environment secrets, never in the repository; rotated every 90 days |
| DNS records, DNSSEC, CAA | IaC | |
| SSL/TLS mode, minimum TLS, Always Use HTTPS | IaC | |
| Authenticated Origin Pulls certificate | IaC + **manual** certificate upload, if a custom certificate is used | Certificate and key kept in Secrets Manager, never in the repository |
| WAF managed rulesets, overrides, custom rules | IaC | |
| Rate-limiting rules | IaC | |
| Cache rules | IaC | |
| Transform rules (headers) | IaC | |
| Bot Fight Mode / Super Bot Fight Mode | IaC where the provider supports it, otherwise **manual** | Record the setting in §4.5 |
| Turnstile widget | IaC (site key public); the secret key goes to Secrets Manager | |
| Cloudflare Access applications and policies | IaC | |
| Notifications and alert destinations | IaC where supported, otherwise **manual** | |
| Logpush jobs (if the plan includes them) | IaC | |
| Tunnel (option B) | IaC; the tunnel token goes to Secrets Manager | |
| AWS Organizations, SCPs, Identity Center | IaC (management account), first bootstrap **manual** | Root MFA is manual |
| VPC, subnets, security groups, NACLs, endpoints, ALB, ECS, RDS, ElastiCache, S3, KMS, Secrets Manager entries (not values), CloudTrail, GuardDuty, Config, alarms | IaC | Secret **values** are set by a person or by rotation, never by IaC in the repository |

## 7. AWS accounts and identity (SEC-02.01, SEC-02.02, SD-4)

### 7.1 Accounts

| Account | Purpose |
|---|---|
| Management | Organizations, billing, SCPs, Identity Center. No workloads |
| Security / log-archive | CloudTrail organisation trail, Config aggregator, GuardDuty and Security Hub delegated admin, Terraform state, log archive with S3 Object Lock |
| Staging | Staging workloads (synthetic data) |
| Production | Production workloads |
| Development (optional) | Sandboxes for experiments; synthetic data |

**Service control policies:**

- Deny leaving the organisation.
- Deny disabling or altering CloudTrail, GuardDuty, Config or Security Hub.
- Deny regions other than `ap-south-1` and `ap-south-2`, except global services.
- Deny root-user actions.
- Deny creating IAM users and access keys, except a documented break-glass role.

### 7.2 Identity

- **People:** IAM Identity Center with MFA. Permission sets: `ReadOnly`, `DeveloperStaging`, `OperatorProduction` (time-bound, approval required) and `BreakGlass` (sealed, alerting on use).
- **CI/CD:** GitHub Actions authenticates through OIDC to roles restricted to this repository, branch and GitHub environment. There are no stored AWS keys.
- **Workloads:** one ECS task role per service with least privilege. For example, only the verification worker and API role can read the identity-document bucket, and only the migration task has database owner credentials.

## 8. Network design (SEC-02.03 to SEC-02.06)

### 8.1 Topology

The network diagram is in SECURITY_ARCHITECTURE §4.1.

| Tier | Subnets | Contents | Internet |
|---|---|---|---|
| Public | 2–3 AZs | ALB (option A), NAT gateways | Inbound only to the ALB from Cloudflare ranges |
| Private application | 2–3 AZs | ECS Fargate: web/BFF, Django API/Channels, Celery worker and beat, migration task | Outbound HTTPS via NAT only |
| Isolated data | 2–3 AZs | RDS PostgreSQL (Multi-AZ in production), ElastiCache Redis | **None** (no route) |

### 8.2 Security groups

| SG | Inbound | Outbound |
|---|---|---|
| `alb` | 443 from the Cloudflare prefix list | To `web` and `api` on their ports |
| `web` | App port from `alb` | To `api` (internal), 443 via NAT (Turnstile verification) |
| `api` | App port from `alb` and `web` | 5432 to `db`; 6379 to `redis`; 443 to VPC endpoints and via NAT |
| `worker` | None | 5432 to `db`; 6379 to `redis`; 443 to VPC endpoints and via NAT |
| `migrate` | None | 5432 to `db`; 443 to VPC endpoints |
| `db` | 5432 from `api`, `worker`, `migrate` | None |
| `redis` | 6379 from `api`, `worker` | None |

No security group allows `0.0.0.0/0` inbound, and no security group allows port 22. NACLs on the data subnets allow only 5432 and 6379 from the application subnets, plus return traffic. An IaC policy check fails the build on any violation (ST-NET-03).

### 8.3 Egress (SEC-02.06, SD-15)

- **Data tier:** no egress.
- **Application tier:** 443 via NAT, for SMS, email, push, payment and verification providers and Cloudflare APIs.
- **VPC endpoints:** S3 (gateway), ECR, CloudWatch Logs, Secrets Manager, KMS and STS keep AWS traffic off the internet.
- **Domain allow-list:** AWS Network Firewall can be added later if SD-15 justifies its cost.

### 8.4 Administrative access (SEC-02.05)

- There are no SSH keys, no bastion hosts and no public database endpoints.
- ECS Exec is disabled in production. It can be enabled temporarily under the break-glass procedure (INCIDENT_RESPONSE_PLAN §5), with session logging.
- Database maintenance uses Systems Manager port forwarding from a short-lived task, through the break-glass database role, and is recorded by pgaudit and CloudTrail.

### 8.5 Containers (SEC-02.13)

- Images already run as non-root (`USER app`).
- To add: read-only root filesystem where the framework allows, dropped Linux capabilities, no privileged mode, images referenced by digest, and image scanning in CI (SEC-07.12).

## 9. Storage (SEC-02.07, SEC-09.01)

| Bucket | Contents | Key | Access | URL lifetime |
|---|---|---|---|---|
| `…-profile-media` | Approved photos (re-encoded, EXIF stripped) | KMS key A | API and worker roles | 5 min signed GET |
| `…-media-quarantine` | Uploads awaiting validation and scan | KMS key A | Upload pre-signed POST; worker | Upload only |
| `…-identity-docs` | Identity documents (clean prefix + quarantine prefix) | **KMS key B (separate)** | Verification worker + API (officer endpoint) only | **60 s**, assigned officer only, audited |
| `…-exports` | User data exports | KMS key C | Worker writes; owner downloads | 24 h, single user |
| `…-logs-archive` (security account) | CloudTrail, audit exports | KMS key D | Security roles | — |

All buckets have:

- Block Public Access at account and bucket level.
- Bucket policies that deny non-TLS requests and deny every principal except the listed roles.
- Versioning, with noncurrent versions expiring after a few days so deletions are honoured.
- Access logging or CloudTrail data events on the identity-document bucket.

## 10. Secrets (SEC-02.08)

| Secret | Store | Rotation |
|---|---|---|
| Database owner, app, readonly and break-glass credentials | Secrets Manager | Automatic (30–90 days) |
| Django `SECRET_KEY` | Secrets Manager | Planned rotation (invalidates signed values such as the login challenge; done in a maintenance window) |
| `JWT_SIGNING_KEY` (SEC-05.07) | Secrets Manager | Overlapping rotation |
| `OTP_HMAC_KEY` | Secrets Manager | Rotation invalidates outstanding OTPs only (5-min lifetime) |
| `FIELD_ENCRYPTION_KEY` ring (SEC-04.03) | Secrets Manager | New key first; re-encrypt; retire the old key |
| SMS, email, push, payment and verification provider keys and webhook secrets | Secrets Manager | Per provider; test and live keys separated by environment |
| Turnstile secret, Cloudflare tunnel token, origin-pull certificate key | Secrets Manager | 90 days or per vendor guidance |
| Cloudflare and Terraform API tokens | GitHub environment secrets (scoped per environment) | 90 days |

ECS injects secrets at runtime. They are never in images or plaintext task definitions, and never in the repository; `.env` is local-only and git-ignored. CI secret scanning (SEC-07.12) guards against mistakes.

## 11. Cloud logging and threat detection (SEC-02.10, SEC-02.11, SD-6)

| Source | Destination | Proposed retention |
|---|---|---|
| CloudTrail (org trail + data events on the identity-document bucket) | Log-archive S3 with Object Lock | 1 year hot, 7 years archive (confirm with legal) |
| VPC flow logs | CloudWatch Logs | 90 days |
| ALB access logs | S3 (log archive) | 90 days |
| Application JSON logs (redacted) | CloudWatch Logs | 30 days hot, 1 year archive |
| pgaudit (DDL, roles, owner and break-glass sessions) | CloudWatch Logs | 1 year |
| Cloudflare security events | Central store (§4.11) | 90 days |
| GuardDuty, Security Hub, Config findings | Security account → alerts | Per service |

## 12. Change and approval process

1. Write or change IaC on a branch. CI runs format, validate, IaC scanning and `plan`.
2. Review in the pull request, with the plan output attached.
3. Apply to staging after merge, then run smoke and E2E tests against staging.
4. Apply to production only through a protected environment with manual approval by the product owner (or a delegate the product owner names).
5. Destructive changes (resource replacement, deletion, database changes) need explicit approval, a snapshot first and a rollback plan (rule 11).
