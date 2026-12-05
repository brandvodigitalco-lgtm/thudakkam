# THUDAKKAM — Phase 7 Report: Notifications and Communication

> Date: 2026-12-05 · Branch `claude/gracious-cannon-097swg`
> Scope: the product owner's Phase 7 prompt (notification preferences and centre, event notifications, candidate messaging after mutual acceptance, delivery providers, admin announcements and delivery statistics, EN/ML interface, tests).
> Synthetic data only. **No live email, SMS or push provider is connected.** The development adapters record what would have been sent and mark it `simulated`; nothing claims delivery.

## 1. Summary

Phases 1–6 already had a notification model, templates rendered from keys in the member's language, an inbox, a Celery delivery task, console SMS and no-op push adapters, and a basic admin announcement form. The `messaging` app existed with empty models. Phase 7 extends that code; nothing was duplicated.

| Layer | Delivered |
|---|---|
| Backend: notifications | <ul><li>Eleven **categories** (`security`, `account`, `moderation`, `billing`, `support`, `profile`, `interests`, `messages`, `family`, `brokers`, `announcements`), derived from the notification type.</li><li>Per-category, per-channel **preferences** (in-app, email, SMS, push), enforced on the server. Essential categories keep in-app and email on (locked).</li><li>**Dedupe keys**: an event retried, or a task re-run, does not create a second notification.</li><li>**Delivery attempts**: one row per channel with an honest status (§3). A database constraint allows only one successful send per notification and channel, so retries cannot send twice.</li><li>Unread count, read/unread filter, category filter, pagination; deep links restricted to relative app paths.</li><li>New events: interest declined, mutual match (to authorised guardians and brokers), message received.</li></ul> |
| Backend: messaging | <ul><li>Conversation opened when an interest is accepted (one per connection).</li><li>The mutual-acceptance rule is re-checked on **every** list, history read, send and read-mark (§5).</li><li>Message text encrypted at rest with the existing field-encryption key.</li><li>Rate limits, length limit, control and bidirectional-override characters refused, idempotent send by `client_id`.</li><li>Report through the existing moderation reports; block through the existing block service (locks the conversation).</li></ul> |
| Backend: admin | <ul><li>Announcements: preview (EN/ML render plus recipient count, nothing stored), publish now, schedule (Celery beat every 60 s), cancel with a reason.</li><li>Delivery statistics by channel, status and category, failures without personal data, provider status.</li><li>All under the existing `notifications.manage` permission; no new role system.</li></ul> |
| Web: portal | <ul><li>`/candidate/messages` (conversation list) and `/candidate/messages/{id}` (history, send, read status, report, block), polling every 15 s while the page is visible.</li><li>Shared notification centre and notification settings for candidates and guardians.</li><li>"Send a message" link on connections.</li></ul> |
| Web: broker dashboard | Notification centre with settings limited to broker-relevant categories |
| Web: admin dashboard | Announcements with schedule, mandatory preview and cancel; Delivery section (providers, statistics, failures); new Messaging group on the settings page |
| Tests | <ul><li>1071 backend tests; 45 new (24 in `test_phase7_notifications.py`, 21 in `test_phase7_messaging.py`).</li><li>New 32-check browser test `tests/e2e/messaging_flow.js`.</li></ul> |

## 2. Implemented in this phase vs already existing

| Area | Before Phase 7 | Phase 7 |
|---|---|---|
| Notification records and templates | Existed (Phase 1) | Category, dedupe key, `show_in_app`; new templates |
| Preferences | Model keyed by notification type, no API | Keyed by category; GET/PUT API with validation; locked channels; UI |
| Delivery | Task with `channels_sent` list, no attempt history | Per-channel attempts with status, error class, provider reference; retries up to 5 with backoff; no double send |
| Inbox | List and mark read | Unread count, filters, guardians and brokers also see shared categories (security, billing, support, …), which were hidden before |
| Announcements | Immediate publish only | Preview, schedule, cancel, opt-out respected, idempotent publish |
| Messaging | Empty app | Full candidate messaging (text only) |
| Admin delivery view | None | Statistics, failures, provider status |

## 3. Delivery status meanings

The prompt said not to claim delivery without provider confirmation. Each channel attempt records one of:

| Status | Meaning |
|---|---|
| `sending` | Claimed; the outcome has not been recorded yet |
| `sent` | The provider **accepted** the message. This is not proof of delivery |
| `delivered` | The provider **confirmed** delivery. Only possible once a provider with delivery callbacks is connected; nothing sets it today |
| `simulated` | A development adapter handled it; nothing left the system (console SMS, no-op push, console/locmem email) |
| `skipped` | Not attempted; `error_code` says why (`preference_off`, `no_device`, `no_address`) |
| `failed` | The provider refused or errored; `error_code` holds the exception class name only, never message text or contact details |

A channel that is switched off platform-wide, or has no provider configured, is not attempted and not recorded.

## 4. Provisional choices (need product-owner confirmation)

| ID | Choice | Where to change |
|---|---|---|
| P7D-1 | **Essential categories**: security, account, moderation, billing, support. In-app and email cannot be switched off for them; SMS and push can | `notifications/categories.py` |
| P7D-2 | **Defaults** for optional categories: in-app, email and push on; SMS off | `categories.DEFAULT_CHANNELS` |
| P7D-3 | **SMS notifications off platform-wide** (`notifications.sms_enabled = false`) until DLT templates and a provider are approved. OTP SMS is a separate path and is unchanged | Admin settings |
| P7D-4 | **No realtime socket.** Messages arrive by polling every 15 s while the conversation is open and visible. WebSocket routing through the web apps' server layer is a deployment decision | `web/individual_portal/components/candidate/messages.tsx` |
| P7D-5 | **Message limits**: 30 per minute, 500 per day, 2,000 characters | Admin settings, group "Messaging" |
| P7D-6 | **Moderators do not see message text.** A conversation report carries the reference `conversation:<id>` and the reporter's description only. Reading reported messages needs a product and privacy decision | `messaging/services.report` |
| P7D-7 | **Shortlisting is not notified.** Telling a member they were shortlisted reveals another member's private activity | `matchmaking/services.py` |
| P7D-8 | **At-most-once sending.** An attempt left in `sending` (worker crash mid-send) is never re-sent automatically; it is counted as "stuck" in admin statistics for review | `notifications/tasks.py` |
| P7D-9 | **Text only.** No photos, files or voice in messages (the prompt excluded media) | — |
| P7D-10 | **Read status only.** The sender sees "Read" once the other member has opened the conversation; there is no "delivered" tick | `messaging/views.message_data` |
| P7D-11 | **Message notification batching.** One "new message" notification per unread stretch: the next one is created only after the recipient has read the conversation | `messaging/services._notify_recipient` |
| P7D-12 | **Announcement audiences**: all members, candidates, guardians, brokers. Members who switched announcements off in-app are excluded | `notifications/announcements.AUDIENCE_ROLES` |

## 5. Security, consent and privacy

**The mutual-acceptance rule.** Private communication between candidates exists only after mutual interest acceptance. It is enforced in `messaging/services.eligible`, which every endpoint calls:
- the conversation and its match connection must both be active;
- both profile owners must be active accounts (suspended, restricted, deactivated or deleted accounts are blocked);
- neither member may have blocked the other.

The check runs on every list, open, history read, send and read-mark, not only when the conversation was created. If the connection is no longer active, the conversation is locked. A participant who is no longer eligible gets `403 conversation_unavailable`. Anyone else gets `404`, so the existence of a conversation is not revealed.

**Who has no access.**
- Guardians and brokers have no messaging routes: all routes require the candidate role and the caller's own profile as a participant. Tested.
- A paid plan does not open messaging; no entitlement is consulted. Tested.
- Guardians and brokers cannot accept interests (unchanged from Phases 3–4). They receive a "mutual match" notice only if they hold `view_interest_status` for that candidate.

**Content and tampering.**
- Message text is stored encrypted (Fernet, `FIELD_ENCRYPTION_KEY`).
- Text is rendered as plain text, never as HTML; the browser test sends an `<img onerror>` payload and checks it shows as text.
- Clients cannot set the sender, conversation membership, read state of the other member or timestamps.
- Notification previews never include message text: "{name} sent you a message. Open THUDAKKAM to read it."

**Providers and logs.**
- Credentials come from environment variables only.
- The console SMS adapter now logs "DEV SMS recorded" with the last digits of the number and the template id, not the text.
- OTP delivery is unchanged and separate from notification delivery.
- Delivery failures store the exception class only.

**Not built, by decision.**
- Contact sharing (D-11 open).
- Message retention and purge (D-12 open): messages are kept until D-12 is decided.

## 6. Files and migrations

**Migrations** (both reversible; `makemigrations --check` clean):
- `notifications/0003_phase7_categories_delivery.py` (handwritten). It:
  - renames `notification_preferences.type` → `category` and maps existing rows to categories, keeping the more private choice where two old types merge into one category;
  - adds `category`, `dedupe_key`, `show_in_app` to notifications and backfills `category`;
  - adds the unique constraint `(user, dedupe_key)` and index `notif_inbox_idx`;
  - creates `notification_delivery_attempts` with constraint `one_send_per_channel`;
  - adds `status`, `publish_at`, `published_at` to announcements and sets `published_at` on existing rows.
- `messaging/0001_initial.py`: `conversations`, `conversation_participants`, `messages`.

**Backend**

| File | Change |
|---|---|
| `notifications/categories.py` | New: categories, channels, locks, defaults |
| `notifications/models.py` | Notification fields, `DeliveryAttempt`, announcement status |
| `notifications/services.py` | `notify()` with dedupe, channel availability, preferences |
| `notifications/tasks.py` | Per-channel claim, finish and skip; retries; scheduled announcements |
| `notifications/providers.py` | `simulated` flags, SMS log without text, email provider name |
| `notifications/announcements.py` | New: audiences, idempotent publish |
| `notifications/admin_api.py` | Preview, schedule, cancel, statistics, providers |
| `notifications/views.py`, `urls.py` | Unread count, preferences, category filter |
| `notifications/templates_registry.py` | Interest declined, message received, mutual match for guardians and brokers |
| `messaging/models.py`, `services.py`, `views.py`, `urls.py` | Messaging (new) |
| `matchmaking/services.py`, `views.py` | Conversation on accept, lock on block, dedupe keys, delegate notices, `chat_available` |
| `core/crypto.py` | New: shared Fernet helpers |
| `core/platform_settings.py` | `notifications.sms_enabled`, `features.messaging_enabled`, three message limits |
| `core/admin_urls.py`, `config/urls.py`, `config/settings/base.py` | Routes and the beat schedule |
| `locale/ml/LC_MESSAGES/django.po` | All new strings in Malayalam |

**Web**

| File | Change |
|---|---|
| `shared/components/profile/notifications.tsx` | New shared notification centre and settings (old list removed from `common.tsx`) |
| `individual_portal/components/candidate/messages.tsx` and `app/[locale]/candidate/messages/**` | New messaging pages |
| `individual_portal/components/family/candidate.tsx`, `guardian.tsx`, `candidate/self-service.tsx` | Nav item, settings, message link on connections |
| `broker_dashboard/components/broker/pages.tsx` | Broker notification settings |
| `admin_dashboard/components/notifications.tsx`, `(app)/settings/page.tsx` | Announcement scheduling and preview, delivery section, settings groups |
| `shared/i18n/en.json`, `ml.json` | 105 new keys in each language, 2 reworded |

**Tests**: `tests/backend/test_phase7_notifications.py`, `tests/backend/test_phase7_messaging.py`, `tests/e2e/messaging_flow.js` (new); `test_notifications.py`, `test_candidates_matchmaking.py`, `test_phase2_candidate.py` updated (connections now report `chat_available: true`, delivery statuses are honest); `tests/e2e/candidate_flow.js` now expects "Send a message" on a connection instead of "Chat is not available yet".

**Also changed**: `core/management/commands/seed_dev_data.py` and the setup docs no longer say OTP codes appear in the backend log (the console SMS adapter stopped logging message text in this phase).

## 7. Blockers and required configuration

| Item | Status | What is needed |
|---|---|---|
| Email provider | SMTP settings exist; locally Mailpit or the console backend | Choose a provider; set `EMAIL_BACKEND`, `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_USE_TLS`, `EMAIL_HOST_USER`, `EMAIL_HOST_PASSWORD`, `DEFAULT_FROM_EMAIL` in the environment. Delivery confirmation needs a provider webhook adapter |
| SMS provider | Console adapter only; production refuses it | Provider choice, TRAI DLT registration and approved templates; then `SMS_PROVIDER` and its keys, and switch on `notifications.sms_enabled` |
| Push provider | No-op adapter; no device registration in the apps yet | Provider choice (e.g. FCM) and app-side device registration; then `PUSH_PROVIDER` and its keys |
| Realtime messaging | Polling | Decision on WebSocket routing (P7D-4) |
| D-11 contact sharing | Open | Product decision |
| D-12 retention | Open | Retention periods for messages, notifications and delivery attempts |
| D-2 prices, D-6 payment provider | Open (Phase 6) | Unchanged |

Paid providers were not connected and nothing was purchased.

## 8. Checks run

Every check below was actually run on this branch.

| Check | Result |
|---|---|
| `pytest tests/backend` | 1071 passed |
| `ruff check` / `ruff format --check` | clean |
| `manage.py makemigrations --check` | no changes |
| `scripts/check_i18n.py` | parity OK (backend 504 strings, web 1716 keys) |
| Web typecheck, lint | clean (all four apps and shared) |
| Web unit tests | 35 passed |
| Web production builds | all four apps built |
| All browser tests, in order on a freshly migrated and seeded synthetic database | `web_smoke` 24/24, `candidate_flow` 45/45, `family_flow` 28/28, `broker_flow` 29/29, `admin_flow` 36/36, `billing_flow` 48/48, `messaging_flow` 32/32 |
| CI on the pushed commits | backend, web, mobile, i18n and brand tokens, Docker Compose: all green |

The messaging browser test covers:
- the consent gate: no conversation before acceptance, an unknown conversation id refused;
- sending and replying between two candidates, the unread badge and the "Read" status;
- the XSS payload shown as text;
- the guardian unable to read or send in a candidate conversation;
- the message notification listed without the message text;
- notification settings: security email locked, SMS shown as not available;
- the admin delivery section (providers, statistics, no message text), announcement preview in both languages, schedule and cancel;
- Malayalam;
- a 390 px wide layout.

Blocking, suspended accounts, ended connections, the feature switch, rate limits and broker or paid-plan access are covered by the backend tests (`test_phase7_messaging.py`), not by the browser test.

## 9. How to run locally

```bash
# backend (from backend/): console email backend when Mailpit is not running
EMAIL_BACKEND=django.core.mail.backends.console.EmailBackend python manage.py runserver 127.0.0.1:8000
```

```bash
# messaging browser test (from the repository root), after web_smoke.js has enrolled the admin
DEV_SEED_PASSWORD=<seed password> E2E_OUT=/tmp/thudakkam-e2e node tests/e2e/messaging_flow.js
```
