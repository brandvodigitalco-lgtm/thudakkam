# THUDAKKAM — Phase 4 Report: Marriage Broker System

> Date: 2026-12-05 · Branch `claude/gracious-cannon-097swg`
> Scope: B-01 … B-10 from PROJECT_PLAN Phase 4 and the Phase 4 development prompt.
> Out of scope (not started): chat (Phase 5) and live payments (Phase 6).
> Synthetic data only: every test, seed and screenshot uses made-up names, `example.test` addresses and `+91 90000 0000x` numbers.

## 1. Summary

A marriage broker can now register, apply and be approved by an admin. An approved broker gets the Free plan, invites existing candidates and, **only for the permissions each candidate grants**, can:

- view and help with the candidate's profile;
- search for matches within the candidate's preferences;
- share private suggestions;
- follow interest status.

The candidate stays in control throughout. Accepting an invitation grants nothing. Each permission is granted, changed or removed by the candidate, and every change applies on the broker's next request. Only a candidate can accept or decline an interest, and no contact details or chat are available to brokers.

Paid plans exist with their limits but have **no prices** (D-2). Checkout is refused as "not configured" until a payment provider is chosen (D-6). A plan is activated only by a verified payment-provider event, never by the browser.

| Layer | Delivered |
|---|---|
| Backend | <ul><li>New apps `brokers`, `subscriptions` and `payments`.</li><li>4 migrations, one of them a reversible seed of the 4 broker plans without prices.</li><li>13 tables plus the broker-languages link table.</li><li>43 routes under `/api/v1/brokers/`, `/api/v1/candidate/brokers/`, `/api/v1/admin/brokers/`, `/api/v1/admin/plans/` and `/api/v1/payments/`.</li></ul> |
| Web: broker dashboard | Application, overview, clients, a client workspace with 5 tabs, invitations, plan, notifications and account. English and Malayalam, responsive down to 390 px |
| Web: portal (candidate) | `/candidate/brokers` (invitations, broker permissions, shared suggestions, activity, report, remove) and the `/brokers/invitation` link page |
| Web: admin dashboard | Broker list, broker detail (decisions, subscriptions, activity and audit), broker reports, plans and prices |
| Tests | <ul><li>703 backend tests: 56 Phase 4 test items from 47 test functions, some parametrised.</li><li>32 web unit tests, 3 of them new.</li><li>A new 29-check browser end-to-end test.</li></ul> |

## 2. Backlog status

| ID | Task | Status | Where / notes |
|---|---|---|---|
| B-01 | Registration, business details, service areas, document verification, admin approval | ✅ Partly done | <ul><li>Brokers register with the existing D-16 flow (password + mobile OTP).</li><li>An application holds business details, service areas and languages.</li><li>States: pending (submitted when `submitted_at` is set) → approved or rejected (with a reason; the broker can resubmit); approved → suspended → reinstated; any state → deactivated.</li><li>**Document verification is not built** (waits for D-4).</li></ul> |
| B-02 | Subscription gate and limits | ✅ Done (no prices) | <ul><li>An approved broker without a paid plan is on Free.</li><li>Limits: clients, profile views per day and suggestions per month.</li><li>Capacity counts active clients plus pending invitations.</li><li>Server-side checkout, with activation only from a verified webhook (§6).</li></ul> |
| B-03 | Client invitation → OTP → consent scopes | ✅ Done for existing accounts | <ul><li>Invitations go by phone or email, with a hashed token and HMAC contact.</li><li>Rules for expiry, resend, withdrawal and a daily limit.</li><li>The candidate signs in (password + OTP), reviews the broker and accepts with **zero** scopes.</li><li>Broker-created client drafts are not built (same open question as D-5).</li></ul> |
| B-04 | Relationship types, exclusivity, conflicts | ⏳ Not built | Waits for D-7. One active broker per candidate (P4D-1) |
| B-05 | Search (visibility-respecting, rate-limited, no export) | ✅ Done | <ul><li>Searches as the client, within both candidates' preferences, privacy and blocks.</li><li>Daily view cap; no export.</li><li>"Compare" is not built.</li></ul> |
| B-06 | Private suggestions → client approval → interest | ✅ Done | <ul><li>The broker saves a suggestion privately and then shares it.</li><li>The candidate approves it, which sends the interest **from the candidate**, or dismisses it.</li><li>The broker can submit an interest directly only with the separate `send_interest` grant.</li></ul> |
| B-07 | Follow-ups, calendar, notes, activity logs | ✅ Partly done | <ul><li>Activity log: the broker sees their own entries; the candidate sees everything a broker did; admins see it for investigations.</li><li>Follow-ups, calendar and notes are not built.</li></ul> |
| B-08 | Staff accounts (Agency) | ⏳ Not built | Broker staff accounts are refused by every broker route (tested) |
| B-09 | Public business profile, reports and analytics | ⏳ Not built | The overview shows counts only |
| B-10 | Admin broker management and oversight | ✅ Done | List and detail, decisions with reasons, subscriptions, activity and audit, candidate reports about brokers, plan and price management |

## 3. Broker dashboard modules (EN + ML)

| # | Module | Location |
|---|---|---|
| 1 | Application | `/dashboard` while not approved: business details, service areas, languages, submit; shows the status and the admin's reason |
| 2 | Overview | `/dashboard`: active clients, pending invitations, suggestions awaiting candidates, interests needing attention (counted only where `view_interest_status` is granted), plan usage |
| 3 | Clients | `/dashboard/clients`: search, status filter, pagination |
| 4 | Client workspace | `/dashboard/clients/[id]`, with five tabs:<ul><li>Overview</li><li>Profile: `view_profile`; editing only the sections granted under `edit_profile`</li><li>Discover: `suggest_matches`; an interest button only with `send_interest`</li><li>Suggestions: share or remove</li><li>Interests: status only, `view_interest_status`</li></ul>The broker can also end the link here. |
| 5 | Invitations | `/dashboard/invitations`: send, resend (the contact is re-entered; it is never stored in readable form), withdraw, status filter |
| 6 | Plan | `/dashboard/plan`: current plan and usage, cancel or resume, available plans. Buying shows "payments are not available yet" while no provider is configured |
| 7 | Notifications | `/dashboard/notifications` |
| 8 | Account | `/dashboard/account`: business and personal details |

A tab whose permission the candidate has not granted shows a "Not permitted" panel naming the missing permission. No action is offered that the API would refuse.

**Candidate side** (`/candidate/brokers` in the portal):

- pending invitations (accept or decline);
- each broker with a permission editor (dependencies are ticked automatically; `edit_profile` takes a section choice);
- shared suggestions ("Send interest" or dismiss);
- the activity log;
- "Report broker" and "Remove broker".

`/brokers/invitation?token=…` reads the token, removes it from the address bar and sends it only in a POST body.

## 4. Permissions (scopes)

| Scope | Lets the broker | Needs |
|---|---|---|
| `view_profile` | Read the candidate's profile (no photos, no contact details) | — |
| `edit_profile` | Edit the sections the candidate chose. Identity fields are never editable | `view_profile` |
| `view_contact_details` | See the candidate's account phone (verified by OTP) and email | `view_profile` |
| `suggest_matches` | Search within the candidate's preferences, and save and share suggestions | — |
| `send_interest` | Submit an interest on the candidate's behalf (marked "sent by your broker") | `suggest_matches` |
| `view_interest_status` | See interest status only (no messages or contacts) | — |

**Never grantable:**

- accepting or declining interests;
- privacy, consent, credentials or account deletion;
- verification;
- creating candidate accounts.

Revoking a scope also revokes the scopes that depend on it.

## 5. Provisional decisions — need product-owner approval (P4D)

Nothing below is irreversible. Each value is a platform setting, a plan row editable by a finance admin, or isolated in one service, unless noted.

| ID | Decision taken to keep building | Why / alternative |
|---|---|---|
| P4D-1 | At most **1** active broker per candidate (`broker.max_active_per_candidate`) | The safest default until D-7 (exclusivity) is decided |
| P4D-2 | Free plan limits: **2** clients, **50** profile views per day, **20** suggestions per month | Not in the PDF. Editable in the admin Plans page |
| P4D-3 | Starter / Professional / Agency are seeded with client limits **20 / 100 / 500** (PDF §13, DEVELOPMENT_ROADMAP §5) and view limits 200 / 1000 / 1000. They have **no price** and are **inactive** | D-2. A plan with no active price cannot be bought |
| P4D-4 | Client capacity counts active clients **plus pending invitations** | Stops a broker over-inviting beyond the plan |
| P4D-5 | After a downgrade, existing clients stay linked, but no new invitations are allowed until under the limit | Avoids cutting off candidates without their action |
| P4D-6 | Buying a different plan while one is active starts the new plan now, and the remaining time is lost; renewing the same plan extends from the current end date | Proration belongs to Phase 6 billing |
| P4D-7 | Shared suggestions stay visible to the candidate after `suggest_matches` is revoked (saved, unshared ones become inaccessible to the broker) | The candidate already holds them. The alternative is to withdraw them, as for guardians in Phase 3 |
| P4D-8 | The daily view cap is checked before each page, so a page of search results can exceed it by at most one page | Simpler and avoids partial pages |
| P4D-9 | Brokers never see photos in Phase 4 | Photo access for brokers needs its own consent rule |
| P4D-10 | Invitation limits: expiry **7 days**, resend cooldown **10 min**, at most **3** resends, **20** invitations per broker per day, **10** service areas, **60** actions per minute | Settings `broker.*` |
| P4D-11 | Email invitations appear in the candidate's list only if their email is verified; otherwise the link token is needed. Phone invitations match the verified mobile | Same rule as guardians (P3D-10) |
| P4D-12 | A broker's account email is required (D-15) but, as for every account, only the mobile number is verified at registration | Email verification for brokers can be added with D-4 document checks |
| P4D-13 | If an invitation SMS or email cannot be sent, the invitation is still saved. The broker is told the message was not sent and can resend; the candidate still sees it after signing in | Previously this was a server error. Logged without contact details |
| P4D-14 | Broker-submitted interests (`send_interest`) are sent straight away, marked as from the broker, and the candidate is notified and can withdraw | PDF §13 lists "send interest for client". The alternative is the guardian model (prepared, candidate approves) |
| P4D-15 | Suspension takes effect on the broker's next request (every broker route re-reads the status). Existing sessions are not revoked | Session revocation is listed under SEC-08.08 |
| P4D-16 | `seed_dev_data` also creates an **approved synthetic** broker (`+91 90000 00004`, "Synthetic Marriage Bureau"), for development and tests only | |

**Still open and not assumed:**

- D-2: prices.
- D-4: broker documents.
- D-6: payment provider.
- D-7: exclusivity, contract duration and transfer.
- D-13: broker reviews.

## 6. Security controls — implemented and tested

| Control | Implementation | Tests |
|---|---|---|
| Delegation check (SEC-08.01, brokers) | `brokers.access.authorize()` re-reads the link, the grant and the broker's approved status on every request. Another broker's client returns 404 | `test_broker_cannot_reach_another_brokers_client`, `test_broker_cannot_touch_another_brokers_invitations_or_suggestions`, `test_profile_view_and_contact_need_separate_grants` |
| Immediate revocation (SEC-08.02, brokers) | No permission cache. Dependent scopes cascade. Ending a link or deactivating a broker closes links and pending invitations | `test_revocation_takes_effect_on_next_request_and_cascades`, `test_candidate_ends_link_and_broker_loses_access`, `test_suspension_blocks_on_next_request_and_reinstatement_restores`, `test_deactivation_closes_client_links_and_pending_invitations`; E2E "broker loses access" |
| Plan limits as anti-scraping (SEC-08.03) | Daily view cap, monthly suggestion cap, client capacity, per-minute action throttle, no export | `test_daily_profile_view_cap_blocks_scraping`, `test_monthly_suggestion_limit`, `test_client_limit_counts_active_clients_and_pending_invitations`, `test_acceptance_refused_when_broker_has_no_capacity` |
| Candidate-visible activity (SEC-08.06) | `broker_activity` (immutable) and `/candidate/brokers/{id}/activity/` | `test_save_share_and_candidate_decides_suggestion`; E2E activity check |
| Candidate-only actions (SEC-08.07, brokers) | No scope exists for them; interest decisions check the recipient's owner | `test_only_the_recipient_candidate_can_accept_and_connection_follows`, `test_broker_cannot_change_permissions_or_candidate_only_settings`, `test_broker_cannot_create_or_verify_candidate_accounts` |
| No chat before mutual acceptance | Interest status responses have no contact or conversation fields; a connection exists only after the recipient accepts | `test_broker_submitted_interest_requires_explicit_permission`, `test_only_the_recipient_candidate_can_accept_and_connection_follows` |
| Payment activation (SEC-06.03/04/06, partial) | Orders are created on the server from a price id. Activation happens only from a provider-verified event whose amount and currency match, idempotent on `(provider, event_id)`. The redirect never activates. No provider means 503 | `test_paid_plan_activates_only_from_verified_matching_webhook`, `test_failed_payment_keeps_free_plan`, `test_checkout_refused_when_no_provider_configured`, `test_checkout_only_for_active_priced_plans_and_approved_brokers` |
| No hard-coded prices | Plans are seeded without prices; finance admins add prices through the API (audited) | `test_finance_admin_configures_plans_without_unapproved_prices` |
| Admin tools | MFA plus role (verification officer, support admin, finance admin); every decision is audited and needs a reason where it is negative | `test_admin_broker_tools_require_mfa_and_role`, `test_reject_needs_reason_and_broker_can_resubmit` |
| Invitation secrecy | HMAC contact, hashed token, masked display; no contact details in logs | `test_full_invitation_flow_zero_permissions_on_accept`, `test_invitation_saved_when_delivery_fails` (asserts the phone number is not logged) |
| Web app isolation | The broker BFF cannot proxy candidate, guardian or admin routes; the portal cannot reach broker routes | `web/shared/test/app-configs.test.ts` |

**Partly done:**

- SEC-08.04: no velocity alerts.
- SEC-08.08: sessions are not revoked on suspension; D-4 documents are not built.

SEC-08.05 is not started. SEC-06.05 (authoritative status check with the provider) needs a real provider.

## 7. Test results (2026-12-05)

| Suite | Result |
|---|---|
| Backend pytest (PostgreSQL) | **703 passed** |
| Web unit tests (Vitest) | **32 passed** |
| Web typecheck, lint, production build | Passed for all workspaces |
| `ruff check`, `ruff format --check` | Passed |
| `makemigrations --check` | No missing migrations |
| EN/ML parity (`scripts/check_i18n.py`) | Passed: 267 backend, 891 web and 109 mobile strings |
| Phase 4 browser E2E (`tests/e2e/broker_flow.js`) | **29/29 checks**, including the admin part (TESTING §5b) |
| Phase 3 browser E2E (`tests/e2e/family_flow.js`) | **28/28 checks** (no regression) |
| Phase 1 browser smoke (`tests/e2e/web_smoke.js`) | **23/23 checks** (broker check updated for the new dashboard heading) |
| Flutter | Not changed in Phase 4 |

The broker E2E flow, in order:

1. Phone invitation.
2. Acceptance with zero permissions; the client tabs are locked.
3. The candidate grants three scopes.
4. The broker views the profile, with no edit controls.
5. Discovery shows no interest button.
6. The broker saves and shares a suggestion.
7. The candidate approves it, which sends the interest from the candidate.
8. The activity log records it.
9. The broker sees the interest status only.
10. The plan page shows usage on Free, with no prices.
11. The Malayalam UI works.
12. No horizontal scroll at 390 px.
13. The candidate removes the broker, and the broker's next request is refused.
14. The admin opens the broker detail and plans pages.

## 8. Not implemented / blockers

- **D-2 prices.** Paid plans cannot be bought until the product owner approves prices and a finance admin enters them.
- **D-6 payment provider.** Going live needs three things, all of which need approval:
  - a real `PaymentProvider` class (checkout and signed-webhook verification);
  - `PAYMENT_PROVIDER` set to it;
  - the provider's webhook secret in the secret store, never in the repository.

  The sandbox provider is development and test only.
- **D-4** broker document verification; **D-7** relationship types and exclusivity (B-04); **D-13** reviews.
- B-07 follow-ups, calendar and notes; B-08 staff accounts; B-09 public profile and analytics; "compare" in B-05.
- Velocity alerts (SEC-08.04) and session revocation on suspension (SEC-08.08).
- **Mobile (Flutter) broker screens** are not built. Brokers use the web dashboard, and the app refuses broker accounts as before.
- The Malayalam strings are draft translations and need review by a native speaker before launch.
- SMS and email still use the console providers in development; no paid provider has been configured.

## 9. How to try it locally

```bash
cd backend && python manage.py migrate
```

```bash
cd backend && DEV_SEED_PASSWORD='choose-a-synthetic-password' python manage.py seed_dev_data
```

Sign in at `http://localhost:3002` as the synthetic broker (`+91 90000 00004`) and at `http://localhost:3001` as `candidate.one@example.test`, each with the seed password and the console OTP. Run the flow test with:

```bash
DEV_SEED_PASSWORD='choose-a-synthetic-password' node tests/e2e/broker_flow.js
```

To try checkout locally, set `PAYMENT_PROVIDER=sandbox`, `PAYMENTS_ALLOW_SANDBOX=true` and a throwaway `PAYMENT_SANDBOX_SECRET` in your local `.env`, and add a price to a paid plan in the admin dashboard. Production settings refuse the sandbox.

## 10. Architecture changes (rule 13)

- New Django apps:
  - `brokers`: models, access, services, broker, candidate and admin views;
  - `subscriptions`: plans, prices, subscriptions, entitlements and usage;
  - `payments`: orders, events, provider interface (SYSTEM_ARCHITECTURE §14.3).
- `brokers` reuses `matchmaking` search and interests, the consent ledger, the audit log and notifications through their services.
- Web: `@thudakkam/shared/profile` was moved out of the portal so the broker dashboard can reuse it, and gained a shared `SearchFilters`. The portal's guardian workspace now uses the shared filters.
- BFF allow-lists were updated for each app, and a new test checks the isolation between apps. New admin access areas: `brokers`, `brokerActions`, `brokerReports`, `plans`.
- Updated docs:
  - DATABASE_SCHEMA §3.6, §3.9 and §4;
  - API_SPECIFICATION §2.7a;
  - PROJECT_PLAN Phase 4 table;
  - PRODUCT_DECISIONS D-2, D-6, D-7, D-13;
  - SECURITY_BACKLOG SEC-06 and SEC-08;
  - SYSTEM_ARCHITECTURE §14.3;
  - TESTING.
