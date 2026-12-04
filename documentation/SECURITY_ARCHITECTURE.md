# THUDAKKAM — Security Architecture

> Status: **Proposed for product-owner review (2026-12-04).** This describes the target design. What exists today is listed in SECURITY §6 and marked per task in [SECURITY_BACKLOG](SECURITY_BACKLOG.md). Nothing here has been provisioned.
> Related: [CLOUD_INFRASTRUCTURE](CLOUD_INFRASTRUCTURE.md) · [DATABASE_SECURITY](DATABASE_SECURITY.md) · [PAYMENT_SECURITY](PAYMENT_SECURITY.md) · [PRIVACY_AND_DATA_PROTECTION](PRIVACY_AND_DATA_PROTECTION.md) · [SECURITY](SECURITY.md)

## 1. Layers of defence

Each layer assumes the one in front of it can fail.

| Layer | What it does | What it does **not** do |
|---|---|---|
| 1. Cloudflare edge | DNS, TLS termination, WAF, DDoS, coarse per-IP rate limits, bot signals, admin gate (Access) | Authentication, authorisation, consent checks or field filtering. It does not protect private AWS resources by itself; that is the job of the origin lock and network design |
| 2. Origin lock + AWS network | Accepts only Cloudflare traffic (SD-2); private subnets; security groups; no public database, Redis or storage | Business rules |
| 3. Web BFF (Next.js server) | Keeps tokens in HttpOnly cookies; CSRF + Origin checks; path allow-list; workspace check | Final authorisation (the backend decides) |
| 4. Django backend | Authentication (password + OTP, admin TOTP), RBAC, object- and field-level authorisation, the five-condition delegate check, consent, precise throttles, validation, audit | — this is the authority |
| 5. Data layer | Separate database roles, TLS, encryption at rest, DB-level append-only audit, private buckets with KMS, short-lived signed URLs | — |
| 6. Detection & response | Logs without secrets, alerts, on-call, incident playbooks | — |

The backend test suites run **without** Cloudflare in front, so they prove that layer 4 holds on its own.

## 2. Security architecture diagram

```mermaid
flowchart TB
  U[Users: candidates, parents, brokers<br/>browsers + Flutter app]
  ADM[Staff: admins, moderators,<br/>verification officers]

  subgraph CF["Cloudflare (edge, SD-1)"]
    DNS[DNS + DNSSEC]
    TLS[TLS 1.2+ / HSTS]
    WAF[WAF: managed + OWASP + custom rules]
    RL[Rate limits per endpoint group]
    BOT[Bot signals / Turnstile on web forms]
    ACC[Cloudflare Access<br/>admin hostname only]
  end

  subgraph AWS["AWS production account (ap-south-1, SD-5)"]
    ALB[ALB: accepts Cloudflare only<br/>prefix-list SG + mTLS origin pulls]
    subgraph APP["Private app subnets"]
      WEB[Next.js apps + BFF<br/>HttpOnly cookies, CSRF]
      API[Django API + Channels<br/>authn, RBAC, object/field authz,<br/>delegation check, throttles, audit]
      WK[Celery workers<br/>notifications, scans, purges,<br/>reconciliation]
    end
    subgraph DATA["Isolated data subnets (no internet route)"]
      PG[(RDS PostgreSQL<br/>KMS, TLS, separate roles,<br/>append-only audit)]
      RD[(ElastiCache Redis<br/>TLS + AUTH)]
    end
    S3M[(S3 profile media<br/>private, 5-min URLs)]
    S3D[(S3 identity docs<br/>own KMS key, officer-only 60-s URLs)]
    SM[Secrets Manager + KMS]
    LOG[CloudWatch / CloudTrail /<br/>GuardDuty / Security Hub]
  end

  EXT[Providers: SMS, email, push,<br/>payment, ID verification]

  U --> DNS --> TLS --> WAF --> RL --> BOT --> ALB
  ADM --> ACC --> WAF
  ALB --> WEB --> API
  ALB -->|mobile app| API
  API --> PG & RD & S3M & S3D & SM
  WK --> PG & RD & S3M & S3D & EXT
  EXT -->|signed webhooks| WAF
  API & WK & ALB --> LOG
```

## 3. Sensitive data flow

The diagram follows one candidate's personal data from collection to deletion, using the data classes in PRIVACY_AND_DATA_PROTECTION §2. Brokers and guardians reach data only through the delegation check (§5). Moderators and administrators reach private fields only with a permission **and** a recorded reason.

```mermaid
flowchart LR
  subgraph Collect
    R[Registration<br/>phone, email, password]
    P[Profile sections<br/>private profile + sensitive fields]
    PH[Photos]
    ID[Identity document]
  end

  subgraph Process["Backend services"]
    V[Validation + classification<br/>serializer allow-lists]
    ENC[App-level encryption<br/>doc numbers, TOTP secrets,<br/>provider payloads]
    SCAN[Malware scan + type check<br/>+ EXIF strip]
    AUTHZ{Authorisation:<br/>owner? mutual? delegate check?<br/>admin with permission + reason?}
  end

  subgraph Store
    DB[(PostgreSQL<br/>KMS at rest)]
    MED[(S3 media)]
    DOC[(S3 identity docs)]
    AUD[(Audit log<br/>append-only)]
  end

  subgraph Disclose
    PUB[Public/search view<br/>public fields only]
    MUT[Mutual connection<br/>agreed fields]
    DLG[Guardian/broker<br/>scoped fields]
    OFF[Verification officer<br/>60-s URL, assigned case]
  end

  subgraph End["Retention / deletion"]
    DEL[Account deletion:<br/>hide now, purge after period]
    PURGE[Doc purge after decision<br/>all versions]
  end

  R & P --> V --> DB
  V --> ENC --> DB
  PH --> SCAN --> MED
  ID --> SCAN --> DOC
  DB & MED & DOC --> AUTHZ
  AUTHZ --> PUB & MUT & DLG & OFF
  AUTHZ -. every sensitive read .-> AUD
  DB & MED --> DEL
  DOC --> PURGE

  LOGS[Logs / analytics / error tracker]
  V -. redacted, no secrets or document data .-> LOGS
```

The following never leave the backend: passwords (Argon2id hashes only), OTPs (HMAC only), full document numbers outside the officer view, storage keys, and payment card data (never received at all).

## 4. Payment flow

Detail and responsibilities are in PAYMENT_SECURITY. An entitlement is activated **only** by the server, after a verified webhook **and** an authoritative status check with the provider.

```mermaid
sequenceDiagram
  autonumber
  participant C as Client (web/app)
  participant API as THUDAKKAM API
  participant P as Payment provider (hosted checkout)
  participant W as Webhook handler
  participant DB as Database

  C->>API: POST /checkout {plan_price_id}
  API->>DB: read price (amount, currency) — client never sends amount
  API->>P: create order (amount, currency, our order id, idempotency key)
  API->>DB: save order: user, expected amount/currency, status=pending
  API-->>C: provider order reference
  C->>P: pay on hosted page / SDK (card/UPI never touch THUDAKKAM)
  P-->>C: redirect to return URL
  C->>API: GET /orders/{id} — shows "processing", redirect activates nothing
  P->>W: signed webhook (event id)
  W->>W: verify signature on raw body (constant-time), timestamp
  W->>DB: insert (provider, event_id) — unique, else ignore replay
  W->>P: fetch payment/order status (authoritative)
  W->>W: check status=paid, amount, currency, order id, user
  alt all checks pass
    W->>DB: activate entitlement + invoice + audit (one transaction)
  else mismatch or failure
    W->>DB: mark for review, alert finance/security
  end
  Note over API,DB: Daily reconciliation compares provider reports with local records
```

## 4.1 Network diagram

Full detail is in CLOUD_INFRASTRUCTURE §8.

```mermaid
flowchart TB
  I((Internet)) --> CF[Cloudflare edge<br/>WAF, DDoS, rate limits, TLS]
  CF -->|443, Cloudflare IP ranges only<br/>+ mTLS origin pulls| ALB

  subgraph VPC["VPC (per environment, 2–3 AZs)"]
    subgraph PUB["Public subnets"]
      ALB[Application Load Balancer]
      NAT[NAT gateway]
    end
    subgraph PRIV["Private app subnets"]
      WEB[Web apps + BFF tasks]
      API[Django API / Channels tasks]
      WK[Celery worker + beat tasks]
      MIG[Migration task<br/>one-off, owner role]
    end
    subgraph ISO["Isolated data subnets — no internet route"]
      PG[(RDS PostgreSQL)]
      RD[(ElastiCache Redis)]
    end
    VPCE[VPC endpoints:<br/>S3, ECR, Logs, Secrets Manager, KMS, STS]
  end

  S3[(Private S3 buckets)]
  MON[Monitoring: CloudWatch, CloudTrail,<br/>GuardDuty, Security Hub]
  PROV[External providers<br/>SMS, email, push, payment, IDV]

  ALB -->|SG: ALB → app only| WEB & API
  WEB --> API
  API & WK -->|5432 from app SGs only| PG
  API & WK -->|6379 TLS from app SGs only| RD
  MIG -->|5432| PG
  API & WK --> VPCE --> S3
  WK -->|HTTPS egress via NAT| NAT --> PROV
  API & WK & ALB --> MON
```

## 5. Guardian and broker authorisation

A single service, `core.delegation.authorize_delegate(actor, candidate, action, fields=None)` (SEC-08.01), is called by every guardian and broker endpoint. It evaluates live database state on every request, so revocation takes effect at once.

| # | Condition | Source of truth | Failure result |
|---|---|---|---|
| 1 | The relationship is **active** (accepted by the candidate; broker verified and subscribed; not suspended) | `candidate_guardians` / `broker_clients` (status), `brokers.status` | 404 for objects, `delegation_inactive` |
| 2 | A **permission** of that type exists for this actor and candidate | `guardian_permissions` / `broker_client_permissions` | 403 `permission_missing` |
| 3 | The **action** is within the granted scope (e.g. `suggest_matches` but not `send_interest`) | scope → action map (DATABASE_SCHEMA §4) | 403 `action_out_of_scope` |
| 4 | Not **revoked** or **expired** | `revoked_at`, `expires_at` | 404 / 403 `delegation_revoked` |
| 5 | **Disclosure** of each requested field is permitted (field visibility × scope × the candidate's explicit disclosures, such as contact details) | field-visibility rules, disclosure records | Fields dropped; write of a forbidden field → 403 |

Rules that hold in every case:

- **Deny by default.** No delegate code path uses a raw queryset.
- **Candidate-only actions** are never delegable (SEC-08.07): accepting or revoking delegations, account deletion, changing credentials or contact details, accepting chat, and disclosing contacts.
- Brokers never receive conversations or message content, and never receive contact details without the candidate's explicit disclosure to that broker.
- Every delegate action is audited and shown to the candidate (SEC-08.06).
- Administrators and moderators are not delegates. Their access is permission-based, needs a recorded reason, is audited, and does not grant access just because a record exists.

## 6. OWASP API Security Top 10 (2023) mapping

| Risk | THUDAKKAM control | Task |
|---|---|---|
| API1 Broken object level authorisation | Actor-aware selectors; 404 for foreign objects; UUIDs; cross-account test matrix | SEC-03.12, SEC-07.02 |
| API2 Broken authentication | Password + OTP every sign-in; admin TOTP; lockout; rotation and reuse detection; suspicious sign-in alerts | SEC-05.* |
| API3 Broken object property level authorisation | Explicit serializer fields by audience; read-only protected fields; unknown fields rejected | SEC-04.02, SEC-07.03 |
| API4 Unrestricted resource consumption | Per-group throttles (backend + edge); pagination caps; upload and body limits; timeouts | SEC-07.05, SEC-01.06 |
| API5 Broken function level authorisation | Permission declared on every route (meta-test); admin APIs require MFA; step-up for high-risk actions | SEC-07.04, SEC-05.05 |
| API6 Unrestricted access to sensitive business flows | Interest, broker-view and contact-reveal caps; OTP abuse limits; Turnstile on web auth forms | SEC-07.06, SEC-01.07 |
| API7 Server-side request forgery | No user-supplied URL fetching; fixed provider hosts; egress control | SEC-07.07, SEC-02.06 |
| API8 Security misconfiguration | Production settings guard; docs and Django admin off; headers; IaC scanning | SEC-07.08, SEC-07.12 |
| API9 Improper inventory management | Committed OpenAPI schema diffed in CI; separated environments | SEC-07.09, SEC-02.09 |
| API10 Unsafe consumption of APIs | Provider responses validated; webhook signatures; timeouts and circuit breakers | SEC-07.10, SEC-06.04 |

## 7. Monitoring and detection

### 7.1 Logging rules

- Structured JSON with request ID, a pseudonymous user reference, route, status and latency.
- **Never logged:** passwords, OTPs, CVVs or card numbers, authentication tokens, cookies, `Authorization` headers, complete identity documents or document numbers, message bodies, or full phone numbers and emails. This is enforced by the redaction filter (SEC-04.04) and tested (ST-DATA-02).
- Retention per log type is set in CLOUD_INFRASTRUCTURE §11. Access is limited to the security and operations roles.

### 7.2 Alert catalogue

| ID | Alert | Source | Initial severity | Playbook |
|---|---|---|---|---|
| A-01 | Failed sign-in spike (global, or per IP across many accounts) | App metrics | SEV3 → SEV2 if sustained | IRP §8.2 |
| A-02 | Account lockouts spike | App metrics | SEV3 | IRP §8.2 |
| A-03 | OTP send spike / SMS spend over the ceiling | App + SMS provider | SEV2 | IRP §8.2 |
| A-04 | Any admin sign-in from a new device; admin sign-in outside usual hours | Auth events | SEV3 | IRP §8.2 |
| A-05 | Role grant to a privileged role; MFA reset; recovery-code use by an admin | Audit log | SEV3 | IRP §8.7 |
| A-06 | Identity document access burst or out-of-assignment attempt | Audit log | SEV2 | IRP §8.4 |
| A-07 | Webhook signature failures over the threshold | Payments | SEV2 | IRP §8.3 |
| A-08 | Payment amount/currency mismatch; reconciliation mismatch | Payments | SEV2 | IRP §8.3 |
| A-09 | Refund spike; chargeback or dispute spike | Payments | SEV2 | IRP §8.3 |
| A-10 | WAF block, rate-limit or bot surge; DDoS event | Cloudflare | SEV3 → SEV1 | IRP §8.6 |
| A-11 | GuardDuty high-severity finding | AWS | SEV2 → SEV1 | IRP §8.7 |
| A-12 | Root user activity; CloudTrail, GuardDuty or Config disabled; SCP change | AWS | SEV1 | IRP §8.7 |
| A-13 | Security group opened to `0.0.0.0/0`; S3 Block Public Access or bucket policy changed | AWS Config | SEV1 | IRP §8.7 |
| A-14 | Database connection from an unexpected source; DDL by a non-migration role; break-glass role used | RDS / pgaudit | SEV1 | IRP §8.5 |
| A-15 | 5xx surge; latency SLO breach | ALB / app | SEV3 | Ops runbook |
| A-16 | Secret detected in the repository or an image | CI scanners | SEV2 | IRP §8.8 |
| A-17 | Bulk data access by a broker or admin (velocity) | App metrics | SEV2 | IRP §8.1 |

## 8. Responsibility boundaries

| Concern | Cloudflare | AWS (shared responsibility) | THUDAKKAM |
|---|---|---|---|
| Edge DDoS, WAF rules engine, TLS edge | Operates | — | Configures rules, tunes, monitors |
| Origin exposure | — | Network primitives | Locks the origin (SG + mTLS or Tunnel) |
| Hosts, hypervisor, managed database engine patching | — | Operates | Chooses versions and maintenance windows |
| Application authentication, authorisation, consent, privacy | — | — | **Fully responsible** |
| Data classification, retention, deletion | — | Storage features | **Fully responsible** |
| Payment card data | — | — | Never receives it; the provider is responsible (PAYMENT_SECURITY §2) |
