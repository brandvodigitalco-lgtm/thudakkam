# THUDAKKAM — Incident Response Plan

> Status: **Draft for product-owner review (2026-12-04). Not yet exercised.** It must be rehearsed (tabletop, SEC-10.04) and reviewed by legal counsel (SEC-10.08) before launch. Names, phone numbers and external contacts are filled in by the product owner in the private operations register, **not in this repository**.
> Regulatory timelines below reflect our understanding at the time of writing and are **not legal advice**. Counsel must confirm them.

## 1. Scope

This plan covers security incidents affecting THUDAKKAM users, data or services in any environment holding real data. Included:

- personal-data breaches;
- account takeover;
- payment fraud;
- identity-document exposure;
- database compromise;
- DDoS;
- cloud-account or Cloudflare-account compromise;
- leaked secrets;
- malicious insiders.

Staging incidents with synthetic data follow the same steps at reduced severity.

## 2. Severity levels

| Level | Definition | Examples | Response target |
|---|---|---|---|
| **SEV1 Critical** | Confirmed or likely exposure of C2–C5 data at scale, active attacker access, payments manipulated, or platform-wide outage | Database dump exfiltrated; identity documents publicly reachable; AWS root compromised; entitlements activated without payment at scale | Acknowledge ≤ 15 min, 24×7; incident commander assigned immediately |
| **SEV2 High** | Limited exposure or a credible active threat; a significant control is failing | Single account takeover of an admin; webhook signature failures surge; document access burst by one officer; secret committed to the repository | Acknowledge ≤ 30 min |
| **SEV3 Medium** | Suspicious activity contained by controls; degraded protection | Credential-stuffing wave blocked; WAF rule misfire; lockout spike | Next business hours (≤ 4 h) |
| **SEV4 Low** | Informational; hygiene issues | Single vulnerability report, low impact | Within 3 business days |

When in doubt, choose the **higher** severity and downgrade later.

## 3. Roles and escalation

| Role | Responsibility |
|---|---|
| **Incident commander (IC)** | Owns the response, decides, keeps the timeline, assigns tasks. Not hands-on-keyboard for SEV1 |
| **Technical lead** | Investigation, containment, eradication, recovery |
| **Communications lead** | User notices, status page, internal updates, app-store or partner contact |
| **Legal / privacy lead (DPO or grievance officer)** | Breach assessment, regulatory notification decisions, evidence-preservation advice |
| **Product owner** | Final authority on business decisions (service shutdown, refunds, public statements). Approves irreversible actions |
| **Finance lead** | Payment provider liaison, refunds, chargebacks |
| **Scribe** | Timestamped log of actions and decisions |

**Escalation path:** alert → on-call engineer (triage, assigns a severity) → SEV1/SEV2: IC + technical lead + product owner paged immediately → legal/privacy lead within 1 hour if personal data may be affected → communications lead if users or partners may be affected.

The on-call rota and contact list live in the private operations register (SEC-10.03).

## 4. Lifecycle

1. **Detect:** an alert (SECURITY_ARCHITECTURE §7.2), a user or researcher report, or a provider notification.
2. **Triage:** confirm it is real; assign a severity; open an incident channel and a ticket; start the timeline.
3. **Contain:** stop further harm while preserving evidence. Prefer reversible actions (revoke, block, isolate) over destructive ones.
4. **Assess:** determine what data, users, systems and time window are affected.
5. **Notify:** regulators, users, providers and partners as required (§9).
6. **Eradicate:** remove the cause (patch, rotate secrets, remove the attacker's access).
7. **Recover:** restore service safely; monitor closely.
8. **Learn:** blameless post-incident review within 5 business days (SEV1/SEV2), with tracked actions and regression tests (§10).

## 5. Break-glass access

- Break-glass roles (AWS `BreakGlass` permission set, database break-glass role, ECS Exec enablement) are used only during an incident declared by the IC, or with product-owner approval.
- Every use alerts (A-12, A-14) and is recorded in the timeline.
- Credentials are rotated after use.
- Break-glass access is never used for routine work.

## 6. Evidence handling

- Preserve evidence before changing it where possible: snapshot affected volumes and databases, export logs (CloudTrail, application, Cloudflare, pgaudit) to the log-archive account, and record the hashes of exported files.
- Keep a chain-of-custody record: who collected what, when and how.
- **Never** copy personal data to personal devices or chat tools. Analysis happens in the security account.
- Indian directions require certain logs to be retained (currently 180 days for ICT system logs under the CERT-In directions). Retention settings must meet this (CLOUD_INFRASTRUCTURE §11; legal to confirm).

## 7. Communications

- Internal: one incident channel; regular updates (SEV1 every 30 min) using the template: what we know, impact, actions, next update.
- Users: clear, plain-language notices in English and Malayalam, saying what happened, what data was involved, what we did, and what users should do. Notices are approved by legal and the product owner.
- No public statement before the IC, legal and the product owner approve it.
- Do not share technical indicators publicly while containment is in progress.

## 8. Playbooks

### 8.1 Personal-data breach (SEV1/SEV2)

**Triggers:** A-17 bulk access; unexpected data in a public place; researcher report; provider notification.

1. **Contain:** revoke the suspected credentials and sessions; block the source (Cloudflare rule, security group); disable the affected endpoint or feature flag; rotate exposed keys.
2. **Assess:**
   - which data classes (PRIVACY_AND_DATA_PROTECTION §2), how many users, and the time window;
   - whether the data was encrypted and whether the keys were exposed;
   - use audit logs, ALB and Cloudflare logs, and CloudTrail data events.
3. **Notify:** legal decides on notifications per §9 (Data Protection Board, affected users, CERT-In where applicable).
4. **Eradicate and recover:** fix the root cause; add a regression test; check for persistence (new IAM principals, keys, scheduled tasks).
5. **Follow up:** user support script; monitoring for misuse.

### 8.2 Account takeover (SEV2; SEV1 for admin accounts or mass ATO)

**Triggers:** A-01–A-04; user report ("I didn't sign in"); suspicious sign-in alert (SEC-05.02).

1. **Contain:**
   - Revoke all sessions for the account (logout-all) and lock it.
   - Force a password reset, which already needs both the SMS and email codes.
   - For admins: disable the account, revoke roles and reset MFA through the super-admin process with identity re-check.
2. **Assess:** session list, devices, IPs and audit log of actions taken; whether the mobile number was SIM-swapped; whether the password was reused from a breach.
3. **Mass ATO:**
   - Tighten Cloudflare rate limits on login (challenge browsers; 429 for APIs).
   - Raise lockout sensitivity in platform settings.
   - Enable leaked-credential handling.
   - Consider forced password resets for affected cohorts (product-owner decision).
4. **Recover:** restore the account to the verified owner; undo the attacker's actions (profile changes, interests, messages sent); notify the user out-of-band.

### 8.3 Payment fraud or manipulation (SEV2; SEV1 if entitlements were granted without payment at scale)

**Triggers:** A-07–A-09; reconciliation mismatch; provider alert.

1. **Contain:**
   - Pause checkout (feature flag) if activation logic is suspect.
   - Rotate the webhook secret and API keys if a leak is suspected.
   - Block abusive accounts and IPs.
2. **Assess:**
   - Compare entitlements with provider-confirmed payments (reconciliation job, run on demand).
   - Identify forged or replayed events, amount mismatches and card-testing patterns.
3. **Remediate:**
   - Revoke unpaid entitlements (with notice, under a product-owner decision).
   - Process refunds or chargebacks with the provider.
   - Report to the provider's risk team.
4. **Notify:** the provider and acquirer as the contract requires; legal on regulatory duties.

### 8.4 Identity-document exposure (SEV1)

**Triggers:** A-06; a document URL found outside the platform; bucket policy changed (A-13).

1. **Contain:**
   - Restore Block Public Access and the bucket policy.
   - Revoke the officer's or role's access.
   - Rotate the signing role's credentials if pre-signed URLs may be leaking (URLs expire in 60 s, but the issuing credentials matter).
   - Disable the officer endpoint if needed.
2. **Assess:** CloudTrail data events and audit logs show which objects were read, by whom and from where.
3. **Notify:** this is personal data of the highest sensitivity. Legal assesses notification to the Board, affected users and CERT-In (§9).
4. **Recover:** re-verify affected users if documents may be misused; review officer access; add a regression test.

### 8.5 Database compromise (SEV1)

**Triggers:** A-14; GuardDuty RDS finding; unexpected DDL; data anomalies.

1. **Contain:**
   - Rotate all database credentials (app, owner, readonly, break-glass).
   - Restrict the `db` security group to known tasks.
   - Revoke suspicious sessions (`pg_terminate_backend`).
   - Take a snapshot for evidence.
2. **Assess:** pgaudit and CloudTrail show what was read or changed and when; check the audit export in the Object-Lock archive for gaps.
3. **Recover:**
   - If data was altered, restore to a point in time before the compromise into a new instance (DATABASE_SECURITY §6).
   - Reconcile with the provider for payments.
   - Re-apply deletions from the deletion log.
   - Cut over after verification (product owner approves).
4. **Notify:** per §9 if personal data was accessed.

### 8.6 DDoS (SEV3 → SEV1 by impact)

**Triggers:** A-10; Cloudflare DDoS notification; latency or 5xx surge.

1. Confirm in Cloudflare analytics: L7 or L3/4, and which paths.
2. **Mitigate:**
   - Tighten the HTTP DDoS ruleset sensitivity.
   - Add temporary rate limits or blocks on attacked paths (429 for API paths; managed challenge for browser pages).
   - Enable "Under Attack" mode for browser hostnames only. It breaks mobile API clients, so never enable it on `api`.
3. Check that the origin is not being hit directly; if it is, the origin lock (SEC-01.03) has failed and is SEV1.
4. Scale the ECS services if legitimate load is also rising.
5. Contact Cloudflare support according to the plan's support level.
6. Afterwards: remove temporary rules through IaC; record the rule changes.

### 8.7 Cloud or Cloudflare account compromise (SEV1)

**Triggers:** A-11–A-13; unexpected IAM changes, regions, resources or billing spikes; Cloudflare audit-log anomalies.

1. **Contain (AWS):**
   - Use the management account to apply a deny-all SCP to the affected account if necessary (product-owner approval; it causes an outage).
   - Disable compromised Identity Center users and sessions; revoke role sessions; delete unknown IAM principals and keys.
   - Rotate all secrets in Secrets Manager.
2. **Contain (Cloudflare):**
   - Remove unknown members; rotate API tokens; review DNS, WAF, Access and origin-pull changes in the audit log.
   - Lock the registrar.
3. **Assess:** CloudTrail organisation trail (tamper-resistant archive), Config history and Cloudflare audit logs.
4. **Recover:** rebuild from IaC where integrity is uncertain; restore data from vault-locked backups.
5. **Notify:** per §9.

### 8.8 Leaked secret (SEV2; SEV1 if exploited)

**Triggers:** A-16; a secret seen in logs, a ticket or chat; a provider leak notice.

1. Revoke or rotate the secret immediately. Deleting the commit is not enough.
2. Check provider and cloud logs for use of the secret during the exposure window.
3. If it was committed: purge it from history only after rotation, with the product owner's approval, because rewriting history is disruptive.
4. Add or adjust a secret-scanning rule so it would be caught next time.

## 9. Regulatory and contractual notification (to be confirmed by legal counsel)

| Who | When (our current understanding) | Trigger | Owner |
|---|---|---|---|
| **CERT-In** | Within **6 hours** of noticing a reportable cyber incident (CERT-In directions, April 2022); the incident types are listed in the directions | Covered incident types (e.g. data breach, unauthorised access, compromise of cloud or application systems) | Legal + technical lead |
| **Data Protection Board of India** | Without delay, with a detailed report within the period set by the DPDP Rules (currently 72 hours or as extended) | Personal-data breach | Legal / DPO |
| **Affected users** | Without delay, in plain language, as the DPDP Rules require (nature, likely consequences, mitigation, what they can do, contact) | Personal-data breach | Communications + legal |
| **Payment provider / acquirer** | Per contract (often immediate) | Payment-related compromise | Finance lead |
| **Apple / Google** | If app integrity or store policies are affected | Compromised app build, policy breach | Product owner |
| **UAE regulators** (after UAE launch) | Per UAE PDPL | UAE residents' data | Legal |
| **Law enforcement** | As advised by counsel | Criminal activity | Legal |

Prepared templates (to be drafted with counsel and kept in the operations register): CERT-In incident report, Board breach intimation, user notice (English and Malayalam), provider notice.

## 10. After the incident

- A blameless review records the timeline, root cause, contributing factors, what went well and what did not, and actions with owners and dates.
- Every fix lands with a regression test (SECURITY_TEST_PLAN §7).
- Update this plan, the alert catalogue and the backlog.
- **Recurring reviews (SEC-10.06):** monthly review of privileged actions and role grants; quarterly review of access (AWS, Cloudflare, admin roles, provider dashboards); a tabletop exercise each quarter, rotating through the playbooks in §8.
