# THUDAKKAM — Privacy & Data Protection

> Status: **Proposed for product-owner review (2026-12-04).** Retention periods are proposals pending D-12 / SD-11. Backlog: SEC-04 and SEC-09 in [SECURITY_BACKLOG](SECURITY_BACKLOG.md).
> **Not legal advice.** India's Digital Personal Data Protection Act 2023 and DPDP Rules apply at launch, some obligations commencing in phases. The UAE PDPL applies at the UAE launch, plus app-store and consumer-protection rules. A qualified legal review must confirm obligations, timelines, notices and retention before launch.

## 1. Commitments

1. The candidate owns their data. Guardians and brokers act only through recorded, scoped and revocable consent.
2. Collect only what matching, safety, verification, billing and legal duties need.
3. **Never** use identity documents, contact details or private candidate information for advertising, and **never** sell or rent personal data.
4. Private data never appears in logs, analytics events or error messages.
5. Identity documents are never in public storage, never exposed through a public URL, and never shown to brokers, guardians or moderators.
6. Data is deleted or anonymised when its retention period ends.

## 2. Data classes

| Class | Examples | Who may see it | Controls |
|---|---|---|---|
| **C0 Public** | Marketing content, plan names and prices, public CMS pages | Anyone | Integrity only |
| **C1 Private profile** | Name, age (not exact date of birth), photos, education, profession, location (city level), preferences, "about me" | Per field visibility (D-9): searchable, after interest, or after mutual acceptance; scoped delegates | Visibility tiers; serializer allow-lists; signed photo URLs (5 min); blocks respected |
| **C2 Sensitive personal** | Phone, email, exact date of birth, religion, caste or community, horoscope details (optional, D-3), health or disability disclosures (if collected), income, chat messages, reports and moderation notes | Owner; mutual connections only for fields the owner shares (D-11); moderators only for a case, with a reason | Strict field permissions; masked in admin lists; audited reads; never in logs or analytics; contact details only through explicit disclosure |
| **C3 Identity verification** | Identity document images, document numbers, verification provider results, selfies (if D-4 adds them) | Assigned verification officer only | Separate bucket and KMS key; 60-s officer-only URLs; app-level encryption of numbers; malware scan; purge after decision; every access audited |
| **C4 Financial** | Orders, payments, invoices, refund records, provider IDs, last 4 digits and network (if returned) | Owner; finance admins | No card data ever (PAYMENT_SECURITY §10); IDOR tests; tax-law retention |
| **C5 Security & audit** | Password hashes, OTP hashes, TOTP secrets, recovery-code hashes, session records, audit logs, consent ledger, IP addresses, device fingerprints | Security and operations roles; the user sees their own sessions | Hashing or encryption; append-only audit; restricted access; never exported to analytics |

Where a field fits two classes, the higher one applies.

## 3. Classification register (SEC-04.01)

A code registry maps every model field to a class. A test fails if any field is unclassified, so new fields cannot ship unclassified. The table below is the human-readable view, regenerated from the registry as models are added each phase.

| Model (app) | Field(s) | Class |
|---|---|---|
| `User` (authentication) | `id`, `full_name`, `preferred_language`, `country_of_residence`, `status`, `created_at`, `updated_at`, `deleted_at` | C1 |
| `User` | `phone`, `phone_verified_at`, `email`, `email_verified_at`, `is_adult_confirmed_at`, `terms_version_accepted` | C2 |
| `User` | `password`, `failed_login_count`, `locked_until`, `last_login_ip`, `is_staff` | C5 |
| `Role`, `UserRole` | role codes, grant and revoke records | C5 |
| `OTPVerification` | `destination` | C2 |
| `OTPVerification` | `code_hash`, `attempts`, `ip`, `device_fingerprint`, timestamps | C5 |
| `UserSession` | `device_name`, `platform`, `ip`, `user_agent`, `amr`, timestamps | C5 |
| `DeviceToken` | `token`, `platform`, `app_version` | C5 |
| `MFADevice` | `secret_encrypted`, `recovery_code_hashes`, `last_used_timecode` | C5 |
| `AuditLog`, `ConsentRecord` (core) | all | C5 |
| Reference data, CMS pages, translations, platform settings (core) | all | C0 |
| Candidate, verification, payment models | *Added in Phases 2–6* | per §2 |

## 4. Storage, encryption and URLs (SEC-04.03, SEC-04.06, SEC-09)

| Data | Where | Encryption | Access path |
|---|---|---|---|
| C1–C2 structured data | RDS PostgreSQL (private) | KMS at rest; TLS in transit | Authorisation-aware selectors |
| C3 document numbers, provider payloads; C5 TOTP secrets | RDS | KMS + **application-level** key ring | Officer endpoint / auth service only |
| Photos | S3 `profile-media` (private) | KMS key A | 5-min signed GET after an authorisation check |
| Identity documents | S3 `identity-docs` (private, separate) | **KMS key B** | 60-s signed GET, assigned officer only, step-up TOTP, audited |
| Data exports | S3 `exports` | KMS key C | 24-h link, owner only, after a step-up OTP |
| Backups | RDS / AWS Backup in India (`ap-south-1`, copies `ap-south-2`) | KMS | Operations break-glass only |

Signed URLs go straight from the client to S3 and are never cached by Cloudflare. Object keys are random UUIDs with no names or phone numbers.

## 5. Access logging (SEC-04.07)

Each of these writes an audit record with actor, role, target, reason (where required), IP, request ID and time:

- A staff view of a full user or candidate record (exists for the admin user detail).
- Issuing an identity document URL.
- Disclosure of contact details to a mutual connection or broker.
- Every guardian or broker action on a candidate's behalf (shown to the candidate, SEC-08.06).
- Data export requests and downloads; admin data-export approvals.
- Consent grant, withdrawal and revocation (consent ledger).
- Role grants and revokes; MFA reset; account suspension and reinstatement.

## 6. Retention (proposed defaults; decision D-12 / SD-11)

| Data | Proposed retention | Mechanism |
|---|---|---|
| Active account and profile | While the account is active | — |
| Deleted account | Hidden immediately; purged or anonymised after **30 days** (grace period for mistaken deletion), except records with a legal retention duty | Deletion job (SEC-04.09) |
| Identity documents | Purged **90 days** after the verification decision; decision metadata kept | Purge job; all S3 versions deleted (SEC-09.05) |
| Unverified uploads (abandoned, quarantined, malware-flagged) | 7 days | Lifecycle rule |
| Chat messages | While the connection exists; purged **180 days** after the connection ends or account deletion | Purge job built, off until D-12: `retention.messages_after_connection_end_days` (0 = keep). Held while either member has an open report against the other |
| Moderation evidence | **2 years** after case closure | Purge job |
| Orders, payments, invoices | As required by Indian tax and accounting law (commonly 8 years under the Companies Act and GST rules; **legal to confirm**), minimised after account deletion | Retained; personal fields minimised |
| Audit logs, consent ledger | **2 years** minimum (longer if required by law) | Purge role (DATABASE_SECURITY §4) |
| OTP records | 30 days | Purge job built, off until D-12: `retention.otp_records_days` |
| Revoked or expired sessions | 90 days | Purge job built, off until D-12: `retention.ended_sessions_days` |
| Application logs | 30 days hot, 1 year archive (redacted) | Log retention |
| Backups | Up to 35 days (PITR) and the vault plan; deletions honoured as backups expire (DATABASE_SECURITY §6.2) | Backup expiry |
| Data exports | 24 hours | Lifecycle rule |
| Recently viewed profiles | Proposal pending D-12 | Purge job built, off: `retention.recently_viewed_days` |

The purge jobs live in `backend/core/retention.py` (daily Celery beat job `retention-purge`, or `manage.py purge_expired_data`). Every `retention.*` setting is super-admin only, defaults to 0 and, once on, has a minimum period so a typo cannot purge at once.

A legal-hold flag pauses purges for a specific account or case when required (litigation, law-enforcement request), with an audit record.

## 7. Logs, errors and monitoring (SEC-04.04, SEC-10.01)

- **Never logged:** passwords, OTPs, CVVs or card numbers, authentication tokens, cookies, `Authorization` headers, complete identity documents or document numbers, message bodies, full phone numbers or emails.
- A redaction filter (keys + patterns) is applied to every log record. The error tracker scrubs data before sending and does not send personal data by default.
- Error messages shown to users are generic and never echo another person's data.
- Users are identified in logs by a pseudonymous reference (keyed hash of the user ID), not by name, phone or email.

## 8. Analytics and advertising (SEC-04.05, SEC-04.11)

- Analytics events follow an allow-listed schema: event name, pseudonymous user reference, coarse attributes (plan tier, language, city-level region). There are no C2–C5 fields and no message or document content.
- No third-party advertising or tracking SDKs in the candidate portal, broker dashboard, admin dashboard or mobile app. CI fails if a known ad or tracker SDK appears in the dependencies.
- The public marketing site may use privacy-respecting analytics only after consent and without personal data.
- No automated decision with legal or similarly significant effect is made without human review (SECURITY §5).

## 9. Data subject rights (SEC-04.08 to SEC-04.10)

| Right (DPDP Act; to be confirmed by legal) | How THUDAKKAM provides it |
|---|---|
| Information about processing | Privacy notice in English and Malayalam; in-app "your data" page |
| Access | Self-service data export. **Built in Phase 8 as:** step-up OTP → one JSON document returned to the signed-in user and saved by the browser (no server-side archive, no link); limited per day; audited. Excludes messages other members sent, reports about the user, identity document files and other members' data (owner/counsel question, PHASE_8_REPORT OD-6). The encrypted archive with a 24-h link remains the design if exports grow too large for one response. |
| Correction and completion | Profile editing; support-assisted correction for verified fields |
| Erasure | Account deletion workflow (hidden now, purged after the grace period) |
| Withdraw consent | Revoke guardian or broker access, contact sharing and marketing at any time, effective on the next request; recorded in the consent ledger |
| Grievance redressal | Grievance officer contact; response timelines per the DPDP Rules |
| Nominate a person (DPDP) | Process to be designed with legal |

## 10. Processors and transfers

Each third-party processor needs a data processing agreement, a security review, minimised data sharing and residency confirmation before it is enabled (rule 18). Processors include the SMS, email, push, payment, identity verification and error-tracking providers.

Processing stays in India where possible (SD-5). Any cross-border transfer is checked against the DPDP rules on transfers before the provider is approved.

## 11. Breach handling

Personal-data breaches follow INCIDENT_RESPONSE_PLAN §8.1 and §9, including notification of the Data Protection Board and affected users as the DPDP Act and Rules require, and CERT-In reporting where the incident type is covered, with timelines confirmed by legal counsel.

## 12. Privacy by design checklist (every feature)

- [ ] New fields classified (the registry test passes).
- [ ] Visibility per audience defined; serializers use explicit allow-lists.
- [ ] Delegate access goes through `authorize_delegate`.
- [ ] Sensitive reads audited.
- [ ] Retention rule added or confirmed.
- [ ] No new personal data in logs or analytics.
- [ ] Export and deletion workflows updated to cover the new data.
- [ ] Synthetic test data only.
