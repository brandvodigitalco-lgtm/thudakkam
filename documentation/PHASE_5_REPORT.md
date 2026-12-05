# THUDAKKAM — Phase 5 Report: Admin & Platform Management

> Date: 2026-12-05 · Branch `claude/gracious-cannon-097swg`
> Scope: the product owner's Phase 5 prompt "Admin & Platform Management System".
> Synthetic data only: every test, seed and screenshot uses made-up names, `example.test` addresses and `+91 90000 000xx` numbers.

**Resequencing.** PROJECT_PLAN listed "Matching and communication" (M-01 … M-05: chat, contact sharing, appeals) as Phase 5. The product owner's Phase 5 prompt asked for the admin and platform management system instead, so this phase built that, and matching and communication moves to the next phase ([PROJECT_PLAN §9](PROJECT_PLAN.md)). Chat is still not enabled anywhere.

## 1. Summary

Administrators now have working tools to run the platform:

- configurable admin roles with least-privilege permissions;
- a dashboard of live figures;
- profile and photo approval;
- manual identity verification with private, encrypted document storage;
- reports and moderation actions;
- account management: deactivation, recovery and deletion requests;
- support cases with internal notes;
- platform settings, feature switches and maintenance mode, with history and undo;
- notification templates and announcements.

Members gained the matching pages:

- profile status and submission;
- identity document upload;
- help requests;
- reporting and "my reports";
- account deletion requests;
- a maintenance notice.

Every admin route needs an admin role, a completed authenticator (MFA) sign-in and the specific permission. Every change is written to the immutable audit log.

| Layer | Delivered |
|---|---|
| Backend | <ul><li>New apps `verification`, `moderation` and `support`.</li><li>9 migrations and 11 new tables (§7).</li><li>38 new routes: admin routes under `/api/v1/admin/`, plus member routes for verification, reports, support and deletion requests.</li><li>Maintenance-mode middleware, feature flags, setting history, notification delivery-failure tracking.</li><li>2 management commands: `lift_expired_moderation_actions` and `purge_verification_documents`.</li></ul> |
| Web: admin dashboard | <ul><li>Dashboard.</li><li>Profile review (profiles and photos).</li><li>Identity verification.</li><li>Reports.</li><li>Support.</li><li>Users (deactivate, recovery, moderation, history).</li><li>Deletion requests.</li><li>Roles and permissions.</li><li>Notifications (templates and announcements).</li><li>Platform settings with history and undo.</li></ul>Navigation and buttons follow the admin's permissions. |
| Web: portal | `/candidate/profile`, `/candidate/verification`, `/support`, `/support/[id]`, `/account/reports`, a "Report" button on interests, deletion request on the account page, maintenance banner |
| Web: broker dashboard | Support and reports pages, a "Report" button on search results, deletion request on the account page, maintenance banner |
| Tests | <ul><li>888 backend tests, 57 of them new in Phase 5.</li><li>34 web unit tests, 2 of them new.</li><li>A new 36-check browser end-to-end test.</li></ul> |

## 2. What each area does

### 2.1 Admin roles and permissions (least privilege)

- **Permission catalogue.** 27 permission codes live in code (`authentication/admin_permissions.py`), grouped into 10 areas, so a permission cannot be invented through the API.
- **Role matrix.** Which admin role holds which permission is stored in `role_permissions`. It is seeded with a default matrix (P5D-1), and a super admin edits it on the Roles page.
- **No self-promotion.** `roles.manage` and `permissions.manage` belong to `super_admin` only and can never be granted to another role. No admin can change a role they hold or give themselves roles.
- **Checks.** `HasAdminPermission(...)` checks the role, the MFA claim and the permission from the database on every request, with no cache. A change applies on the next request.
- **Navigation.** `/auth/me` returns `admin_permissions`, so the admin dashboard shows only what the admin can use. The server still enforces every rule.

### 2.2 Dashboard

The figures are counted from the database when the page is opened. Nothing is sample data.

- **Members:** candidates, guardians, brokers and active paid plans.
- **Work queues** (only those the admin may open): profiles, photos, identity checks waiting or not taken, open reports, broker reports and applications, support requests, deletion requests.
- **Accounts:** by status.
- **Profiles:** by status.
- **Registrations:** last 7 and 30 days.
- **Rejections.**
- **Exceptions:** failed or stuck payments, notification delivery failures, plans waiting for payment.
- **Recent admin actions:** only with `audit.view`.

### 2.3 Profile approval

- **Queues.** Profiles and photos each have a queue.
- **Profile decisions.** Approve, ask for changes, or reject. Asking for changes or rejecting needs a reason, which the member sees.
- **Version check.** Decisions carry the profile version, so a stale or duplicate decision is refused.
- **Own profile.** An admin cannot review their own profile.
- **Records and access.** Each decision is stored in `profile_reviews` and the member is notified. Viewing a profile is audited.
- **Visibility.** Only approved profiles appear in discovery (tested).
- **Separate from verification.** Profile approval and identity verification are separate decisions.

### 2.4 Identity verification (manual, no provider)

- **Upload.** A candidate uploads a document front and optional back. Images only: JPEG, PNG or WebP.
- **Checks.** Each file is checked for size and pixel count, and the image is re-encoded, which strips metadata.
- **Storage.** The file is encrypted with Fernet (`FIELD_ENCRYPTION_KEY`) and stored in **private storage**:
  - development: `backend/private/identity/`, ignored by git and never served by a URL;
  - production: the separate private bucket `AWS_IDENTITY_DOCS_BUCKET`.
- **Who can open documents.** A reviewer must hold `verification.documents` and must first **take** the case; documents are hidden until then. Each opening streams decrypted bytes with `Cache-Control: private, no-store` and is audited.
- **Who cannot.** Guardians and brokers have no route to verification at all (tested).
- **Decisions.** Approve, ask to upload again, or reject. Negative decisions need a reason. Decisions are version-checked and notify the member, and a reviewer cannot decide their own case.
- **Withdrawal.** The candidate can withdraw; the files are deleted at once.
- **Retention.** Purging decided documents is **off** until D-12 sets a retention period (P5D-4).
- **No provider.** No verification provider is connected. D-4 is open, and the screens say so.

### 2.5 Reports and moderation

- **Who can report.** Members can report:
  - a profile they can see;
  - their own linked guardian or broker;
  - (brokers) a profile from search.
- **What the reporter sees.** The status only, never the action taken. The reported member is never told who reported them.
- **Safeguards.**
  - no duplicate open report on the same target;
  - no self-reports;
  - a daily limit;
  - reports dismissed as bad faith (`malicious`) count against the reporter and stop reporting after a limit.
- **Moderator workflow.** Moderators take a report, then resolve or dismiss it with a staff-only note.
- **Actions.** On the account they can:
  - warn;
  - pause interests;
  - hide from search;
  - suspend temporarily (ends automatically);
  - suspend.
- **Enforcement.**
  - Each action needs a reason that the member sees.
  - The restrictions are enforced in the interest and search services.
  - Suspensions sign the member out.
  - Actions can be lifted with a reason.
  - Admin accounts cannot be moderated through this route.
- **Privacy.** No moderator has access to private conversations (there is no chat).

### 2.6 Account management

- **No impersonation.** No route lets an admin sign in as a member.
- **Contact details.** Full phone and email need `users.view_contact`; otherwise they are masked.
- **Deactivation.** Needs a reason. It signs the member out of every session and ends family and broker links.
- **Recovery.** An admin with `users.recovery` starts the standard D-16 recovery: one code goes to the member's own mobile and another to their email, and every session is signed out. The admin **never sees or sets** a password or code (tested).
- **Deletion requests.**
  - The member confirms with their current password and can cancel while the request is pending.
  - An admin with `users.deletion` completes it: the account is hidden at once (status `deleted`), sessions end and links close.
  - Or the admin declines it with a note that the member sees.
  - **Data purge after a grace period waits for D-12** (P5D-9).
- **History.** Each account shows a history whose sections follow the admin's permissions.

### 2.7 Platform configuration

- **Settings page.** Every admin-editable setting is shown in groups, with its type, its default and validation. Secrets are never listed (tested).
- **Saving changes.** Every save needs a reason and writes `platform_setting_changes`, which is immutable.
- **Undo.** "Undo this change" restores the previous value of the latest change to a key. An older change returns `stale_change` (P5D-12).
- **Security settings.** `auth.*` settings stay super-admin only, even if another role is given `settings.manage`.
- **Maintenance mode.** Member API calls get `503 maintenance` with the EN or ML message, or a default message. Sign-in, admin, reference data, content pages and payment webhooks keep working. Members see a banner.
- **Feature switches.** Registration, discovery, interests, guardian invitations and broker invitations. Switched-off features answer `503 feature_disabled`.
- **Content.** EN/ML translations, reference data and content pages keep their Phase 1 admin tools (`content.manage`, `reference.manage`).

### 2.8 Support cases

- **Members.** Candidates, guardians and brokers open requests with a daily limit, reply, and close them.
- **Staff actions.** Staff take, assign, prioritise and change status along allowed transitions. They reply to the member or add **internal notes**.
- **Privacy.** Members never see internal notes or which admin handles the case (tested in the API and in the browser).
- **Notifications.** The member is notified of replies.

### 2.9 Notifications

- **Templates.** Admins with `notifications.manage` can override the EN/ML text of notification templates. The placeholders must match the original. Security (OTP) templates and announcement templates are locked.
- **Announcements.** Go to the active members of one audience (all, candidates, guardians or brokers) in each member's language, as **in-app** notifications.
- **Delivery failures.** Recorded on the notification (`failed_channels`, `last_error_code`) and counted on the dashboard. A failed email is never reported as sent.
- **Channel switches.** Email and push can be switched off as settings.

## 3. Admin dashboard screens (EN + ML)

| Screen | Path | Permission |
|---|---|---|
| Dashboard | `/dashboard` | `dashboard.view` |
| Profile review | `/profiles` (tabs: profiles, photos), `/profiles/[id]` | `profiles.review`, `photos.review` |
| Identity verification | `/verification`, `/verification/[id]` | `verification.review`; documents also need `verification.documents` |
| Reports | `/reports`, `/reports/[id]` | `reports.review`; actions need `moderation.act` |
| Support | `/support`, `/support/[id]` | `support.view`; changes need `support.manage` |
| Users | `/users`, `/users/[id]` (deactivate, recovery, moderation, history) | `users.*` |
| Deletion requests | `/deletion-requests` | `users.deletion` |
| Roles and permissions | `/roles` | `permissions.manage` (super admin) |
| Notifications | `/notifications` | `notifications.manage` |
| Platform settings | `/settings` | `settings.manage` |

The screens are responsive to 390 px (checked in the E2E test), keyboard-usable, and label every form control.

## 4. Provisional decisions — need product-owner approval (P5D)

Nothing below is irreversible. Each value is a platform setting or the editable role matrix, unless noted.

| ID | Decision taken to keep building | Why / alternative |
|---|---|---|
| P5D-1 | Default role matrix:<ul><li>**moderator**: profiles, photos, reports, moderation, suspend, broker reports.</li><li>**verification_officer**: profiles, photos, verification and documents, broker decisions.</li><li>**support_admin**: accounts (including contact, recovery, deletion), support, brokers, content.</li><li>**finance_admin**: plans and payments.</li></ul>All of them can see the dashboard. | Matches the role descriptions in the PDF. A super admin can change it on the Roles page (audited) |
| P5D-2 | Only super admins manage roles and permissions and change `auth.*` settings | Stops privilege escalation |
| P5D-3 | Accepted documents:<ul><li>passport, driving licence, voter ID and PAN card;</li><li>masked Aadhaar is supported but **off** (needs legal review);</li><li>images only, up to 8 MB;</li><li>3 submissions per day.</li></ul> | D-4 is open. Settings `verification.*` |
| P5D-4 | Documents are kept until D-12 sets retention (`verification.purge_documents_after_days = 0`). A withdrawal deletes them at once | No retention period is approved yet |
| P5D-5 | Profile approval does not require identity verification | They are separate in the PDF. Either can be required later |
| P5D-6 | Reports:<ul><li>5 per member per day;</li><li>3 reports dismissed as bad faith stop a member from reporting;</li><li>reporters see the status only.</li></ul> | Settings `moderation.*` |
| P5D-7 | Moderation actions:<ul><li>warning, pause interests, hide from search, temporary suspension (up to 90 days), suspension;</li><li>temporary suspensions end at the next sign-in after the end date or by `lift_expired_moderation_actions`.</li></ul> | The PDF lists suspension; the lighter steps let moderators act proportionately |
| P5D-8 | Support:<ul><li>5 new requests per member per day;</li><li>statuses: open → in progress → waiting for the member → resolved or closed.</li></ul> | Setting `support.cases_per_day` |
| P5D-9 | Completing a deletion request hides the account at once (status `deleted`, sessions and links ended). The personal data stays until D-12 sets the grace period | Data purge is irreversible, so it waits for approval |
| P5D-10 | Admin-started recovery sends codes only to the member's own mobile and email | Admins must never see or set credentials |
| P5D-11 | Maintenance mode blocks member APIs only; sign-in, admin, reference data, content pages and webhooks keep working | Admins can still switch it off; payments are not lost |
| P5D-12 | Undo restores only the latest change to a setting | Avoids silently undoing later changes |
| P5D-13 | OTP and announcement templates cannot be edited | Security wording stays fixed |
| P5D-14 | Announcements are in-app only | Bulk email or SMS has cost and consent implications (SD decisions) |
| P5D-15 | `seed_dev_data` also creates a synthetic candidate with a **submitted** profile (`+91 90000 00010`) for the review queue. Development and tests only | |

**Still open and not assumed:**

- D-4: documents and any verification provider.
- D-11: contact sharing.
- D-12: retention periods for documents, deleted accounts and moderation records.

## 5. Security controls — implemented and tested

| Control | Implementation | Tests |
|---|---|---|
| Least privilege, MFA on every admin route | `HasAdminPermission`; database role matrix; locked permissions | `test_admin_roles.py` (8), plus permission tests in every Phase 5 file; `test_admin_without_mfa_session_is_refused_even_with_permission` |
| No privilege escalation | Locked permissions; cannot edit a held role or grant oneself roles | `test_locked_unknown_and_super_admin_role_refused`, `test_admin_cannot_change_a_role_they_hold_or_grant_themselves_roles` |
| IDOR | Member routes filter by owner (another member's case → 404); admin routes need assignment for documents | `test_support_case_isolation_and_permissions`, `test_only_assigned_reviewer_with_permission_opens_documents`, `test_cannot_report_hidden_or_unrelated_accounts` |
| Mass assignment | Explicit serializers per action; status changes only through service transitions; settings only from the declared keys and types | `test_settings_validation_and_unauthorised_attempts`, `test_conflicting_and_duplicate_decisions_are_refused` |
| Optimistic concurrency | `version` on profile and verification decisions | `test_stale_version_refused` |
| Identity documents (SEC-09.01/.03 in part, SEC-09.04) | Encrypted at rest, private storage, assignment plus permission, `no-store`, audited; storage keys and hashes never in a response | `test_candidate_submits_documents_encrypted_in_private_storage`, `test_guardians_and_brokers_cannot_submit_or_read_verification`, `test_responses_never_expose_storage_paths_or_hashes` |
| Notification templates only through their own editor | The `notifications` translation namespace is reserved: the general translations editor (`content.manage`) cannot list, create or change it, so template locks and placeholder checks cannot be bypassed | `test_translations_editor_cannot_reach_notification_templates` |
| Upload validation (SEC-09.02 in part) | Type allow-list, size and pixel limits, re-encoding | `test_document_type_and_file_validation` |
| Rate limits | Daily limits for verification, reports and support; existing auth throttles | `test_withdraw_deletes_files_and_daily_limit`, `test_report_safeguards_duplicate_self_daily_and_bad_faith`, `test_brokers_can_open_support_cases_and_daily_limit` |
| Pagination | All admin lists use the shared paginator (page size capped) | Covered by the list tests |
| Immutable audit | `audit_logs`, `platform_setting_changes`, `support_messages` refuse update and delete | `test_history_and_rollback` |
| Hidden internal notes | Member serializer filters `is_internal` | `test_support_flow_internal_notes_hidden_and_notifications`; E2E |
| Honest delivery status | A failure is stored, never marked as sent | `test_email_failure_is_recorded_not_reported_as_sent` |
| BFF isolation | Each web app proxies only its own routes; uploads and binary streams only on listed paths | `web/shared/test/app-configs.test.ts` |

**Not done:**

- SEC-09.02 malware scanning (needs SD-9).
- SEC-09.05 retention purge (waits for D-12; the command exists).
- SEC-09.07 anomaly alerts.
- A TOTP step-up before opening each document. The admin MFA session is required, but there is no second prompt.

## 6. Test results (2026-12-05)

| Suite | Result |
|---|---|
| Backend pytest (PostgreSQL) | **888 passed** (57 Phase 5 tests in 4 Phase 5 files) |
| Web unit tests (Vitest) | **34 passed** |
| Web typecheck and lint | Passed |
| Web production build | Passed for all four apps |
| `ruff check`, `ruff format --check` | Passed |
| EN/ML parity (`scripts/check_i18n.py`) | Passed: 408 backend, 1351 web and 109 mobile strings |
| `makemigrations --check` | No missing migrations |
| Phase 5 browser E2E (`tests/e2e/admin_flow.js`) | **36/36 checks** |
| Phase 4 browser E2E (`broker_flow.js`) | **29/29** (no regression) |
| Phase 3 browser E2E (`family_flow.js`) | **28/28** (no regression) |
| Phase 1 smoke (`web_smoke.js`) | Passed, no failures (needs a local mail catcher, or `EMAIL_BACKEND=django.core.mail.backends.console.EmailBackend`, for the email code in password reset) |
| Flutter | Not changed in Phase 5 |

Three real defects were found and fixed during this phase:

- the end-to-end test found that settings inputs were not linked to their labels;
- the end-to-end test found that the maintenance banner was empty when no custom message was set;
- review found that the general translations editor could change notification templates and bypass their locks.

## 7. Database changes

All changes are made by migrations:

- `authentication` 0005 and 0006;
- `candidates` 0003;
- `core` 0004;
- `notifications` 0002;
- `verification`, `moderation` and `support` 0001.

New tables:

- `role_permissions`;
- `account_deletion_requests`;
- `profile_reviews`;
- `platform_setting_changes`;
- `announcements`;
- `verification_cases`;
- `verification_documents`;
- `reports`;
- `moderation_actions`;
- `support_cases`;
- `support_messages`.

New columns: `notifications.failed_channels`, `notifications.last_error_code`. See [DATABASE_SCHEMA §10](DATABASE_SCHEMA.md).

## 8. Not implemented / blockers and required configuration

- **Verification provider (D-4).** None is integrated. Reviews are manual. A provider needs approval, a contract and data-protection review (SEC-09.06).
- **Retention (D-12).** Document purge and the deletion grace-period purge are not run. Purging is irreversible, so it waits for approval.
- **Production storage.** Production needs `AWS_IDENTITY_DOCS_BUCKET`: a separate private bucket with its own KMS key, as in SEC-09.01. The bucket is not created; infrastructure changes need approval.
- **Encryption key.** `FIELD_ENCRYPTION_KEY` must come from the secret store and never from the repository. Rotating it requires re-encrypting stored documents.
- **Scheduled jobs.** Celery beat is not configured. These two commands must be scheduled or run by hand:
  - `lift_expired_moderation_actions`, which ends expired temporary suspensions; they also end at the member's next sign-in;
  - `purge_verification_documents`, which does nothing while the retention setting is 0.
- **Email and SMS providers.** The console providers are still used in development, and no paid provider is configured. Push notifications have no provider.
- **Appeals, chat and contact sharing.** These are in the matching and communication phase (M-01 … M-05).
- **Mobile.** The Flutter app has no screens for the Phase 5 member features yet: verification upload, support and reports. Members use the web portal.
- **Translations.** The Malayalam strings are draft translations and need review by a native speaker.

## 9. How to try it locally

```bash
cd backend && python manage.py migrate
```

```bash
cd backend && DEV_SEED_PASSWORD='choose-a-synthetic-password' python manage.py seed_dev_data
```

Start the backend and the web apps (DEVELOPMENT_SETUP), sign in to the admin dashboard as `superadmin@example.test`, and enrol the authenticator. The browser test needs the smoke test to have enrolled the authenticator first:

```bash
DEV_SEED_PASSWORD='choose-a-synthetic-password' node tests/e2e/admin_flow.js
```
