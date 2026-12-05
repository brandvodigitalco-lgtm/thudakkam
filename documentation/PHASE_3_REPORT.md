# THUDAKKAM — Phase 3 Report: Parent & Guardian Management System

> Date: 2026-12-04 · Branch `claude/gracious-cannon-097swg`
> Scope: P3-01 … P3-10 from the Phase 3 development prompt, plus the minimum Phase 2 integration they need.
> Out of scope (not started): broker system (Phase 4), chat (Phase 5), payments (Phase 6).
> Synthetic data only: every test, seed and screenshot uses made-up names, `example.test` addresses and `+91 90000 0000x` numbers.

## 1. Summary

A family member (guardian) can now register, invite a candidate, and, **only after the candidate accepts and grants each permission**, help with the profile, preferences, photos, discovery, shortlist, match suggestions, interests and family notes. The candidate stays the owner throughout. Only the candidate can accept or decline interests, change privacy, consent or credentials, or delete the account. A candidate can change or end any guardian's access at any time, and the change applies on the guardian's next request.

| Layer | Delivered |
|---|---|
| Backend | Apps `candidates`, `matchmaking` (minimum Phase 2) and `guardians` (Phase 3): 3 migrations, 22 tables (including 5 preference link tables), 63 routes under `/api/v1/guardians/` and `/api/v1/candidate/` |
| Web (individual portal) | Guardian dashboard: 5 pages plus a per-candidate workspace with 10 tabs. Candidate family area: 6 pages plus the invitation-link landing page. All in English and Malayalam, responsive down to 390 px |
| Web BFF | PUT support; multipart photo uploads on allow-listed paths; authorised binary streaming of photos |
| Tests | 541 backend tests (70 Phase 3 + 25 minimum Phase 2), 29 web unit tests, a new 28-check browser end-to-end test of the whole consent flow |

## 2. Backlog status

| ID | Task | Status | Where |
|---|---|---|---|
| P3-01 | Guardian registration & auth integration | ✅ Done | Existing D-16 registration (`account_type=guardian`) and sign-in (password + mobile OTP); `GuardianProfile`; `IsGuardian` permission; guardian workspace in the portal |
| P3-02 | Invitations | ✅ Done | SMS or email invitation; contact stored only as an HMAC plus a masked value; 256-bit token stored as SHA-256 and rotated on resend; expiry, cooldown, resend and daily limits; uniform `invitation_invalid` for every failure (no account enumeration) |
| P3-03 | Consent & permissions | ✅ Done | Accepting grants **zero** scopes. 10 scopes with dependencies; section-limited `edit_profile`; per-guardian rows; every grant, change and revocation goes into the immutable consent ledger and the audit log; revocation cascades to dependent scopes and withdraws pending suggestions |
| P3-04 | Dashboard | ✅ Done | 14 modules (§4) |
| P3-05 | Profile assistance | ✅ Done | Direct edits only to granted sections, with an optimistic version check; basic details (name, gender, date of birth, marital status) are suggestion-only; suggestions are accepted or rejected by the candidate and marked `conflict` if the profile changed in between; full change history |
| P3-06 | Match suggestions | ✅ Done | Searches as the candidate within the candidate's own preferences and mutual eligibility (D-10). Suggestions go to the candidate; approving sends the interest **from the candidate** |
| P3-07 | Shortlists | ✅ Done | Shared shortlist showing who added each profile |
| P3-08 | Interest tracking | ✅ Done | Status metadata only: no conversations, contact details or accept/decline. Interests a guardian prepares stay `awaiting_candidate` and are invisible to the other side until the candidate approves |
| P3-09 | Notifications | ✅ Done | In-app inbox with read and read-all, EN/ML templates, deep links to the right page. SMS and email use the existing console providers in development; no paid provider is configured |
| P3-10 | Security & privacy testing | ✅ Done | 30-test security matrix (§6), plus the end-to-end browser test (§7) |

## 3. Minimum Phase 2 integration (built because Phase 3 depends on it)

| Area | Built | Not built (remains Phase 2) |
|---|---|---|
| Candidate profile | One `candidate_profiles` row with 8 sections, completeness, status machine (draft → submitted → approved, changes_required, rejected), submission checks (18+, required fields), moderator approval API, history | Profile-builder UI for candidates; education and employment as 1:N tables (see P3D-6) |
| Preferences | `partner_preferences` with D-10 mutual eligibility and D-3 optional fields | Recommendation ranking |
| Privacy | `profile_privacy_settings` (candidate-only; changes are recorded in the consent ledger) | Privacy UI |
| Photos | Upload with Pillow re-encode (strips EXIF), type, size and count limits, moderation status, single main photo, authorised streaming | Malware scan, signed CDN URLs, moderation UI |
| Discovery & interests | Mutual-eligibility search with filters; member cards that respect privacy; interests (send, accept, decline, withdraw, expire); connections with `chat_available=false`; shortlist; block | Candidate discovery UI, profile views, recommendations |
| Moderation | Admin API for profile and photo decisions (moderator role + MFA) | Admin dashboard screens for these queues |

## 4. Guardian dashboard modules (EN + ML)

| # | Module | Location |
|---|---|---|
| 1 | Overview | `/guardian` — counts, linked candidates, ownership notice |
| 2 | Linked candidates | `/guardian/candidates` (including ended links) |
| 3 | Pending invitations | `/guardian/invitations` — send, resend (contact re-entered), cancel |
| 4 | Profile completion | Workspace → Overview: status, completeness bar, fields still needed |
| 5 | Authorised editing | Workspace → Profile: edit granted sections; suggest changes elsewhere; own suggestions |
| 6 | Preferences | Workspace → Preferences |
| 7 | Discovery | Workspace → Discover (filters only narrow results) |
| 8 | Match suggestions | Workspace → Match suggestions |
| 9 | Shortlists | Workspace → Shortlist |
| 10 | Interest tracking | Workspace → Interests (status only) |
| 11 | Family coordination | Workspace → Family notes |
| 12 | Permission management | Workspace → Permissions: what the candidate granted, what is never possible, leave the link |
| 13 | Notifications | `/guardian/notifications` |
| 14 | Account settings | `/guardian/settings` — guardian details, personal details, email, password, signed-in devices |

Tabs the candidate has not granted show a "Not permitted" panel naming the missing permission. No action is offered that the API would refuse.

Candidate side: `/candidate/family` (invitations, guardians, per-guardian permission editor with dependency handling and section choice, end link, activity log), `/candidate/family/suggestions`, `/candidate/interests` (approve or discard prepared interests; accept or decline received ones; withdraw sent ones), `/candidate/family/notes`, `/candidate/history`, `/candidate/notifications`, and `/family/invitation?token=…` (the token is removed from the address bar once read and is only sent in a POST body).

## 5. Provisional decisions — need product-owner approval (P3D)

Nothing below is irreversible. Each value is a platform setting or isolated in one module, so it can be changed without a migration unless noted.

| ID | Decision taken to keep building | Why / alternative |
|---|---|---|
| P3D-1 | At most **4** active guardians per candidate (`guardian.max_active_per_candidate`) | Limits abuse; any number can be set |
| P3D-2 | Invitations expire after **7 days**; resend cooldown **10 min**; at most **3** resends; **10** invitations per guardian per day | Settings `guardian.invitation_*` |
| P3D-3 | The `send_interest` scope only **prepares** an interest; it is sent after the candidate approves | PDF §18 suggests candidate confirmation; this is the safer reading. Direct sending on the candidate's behalf would need explicit approval |
| P3D-4 | Basic details (display name, gender, date of birth, marital status) are **suggestion-only** for guardians, even with `edit_profile` | These drive eligibility and age checks |
| P3D-5 | Scope dependencies: editing or managing photos needs `view_profile`; shortlist, suggestions and preparing interests need `search_matches` | Prevents acting blind |
| P3D-6 | Phase 2 sections are stored as columns on `candidate_profiles` instead of separate 1:N education/employment tables | Simplification for the minimum integration; moving to 1:N later is an additive migration |
| P3D-7 | Editing an approved profile (by the candidate or a guardian) does **not** send it back to moderation | Re-review rules belong to Phase 2 moderation design |
| P3D-8 | Guardian-uploaded photos are pending until moderated; a guardian can delete only photos they uploaded | |
| P3D-9 | Relationship types: father, mother, legal guardian, other family member | The earlier schema draft listed sibling/relative; easy to extend |
| P3D-10 | Email invitations appear in the candidate's list only if their email is verified; otherwise the link token is required | Phone invitations match the verified mobile number |
| P3D-11 | Family notes are visible to the candidate and to every guardian holding `coordinate_family` | |
| P3D-12 | `consent_records.candidate_profile_id` remains a UUID (not a foreign key) so the ledger survives profile deletion | Matches the Phase 1 immutable-ledger design |
| P3D-13 | Phase 2 provisional defaults used here: 6 photos, 8 MB each; 10 interests per day; interests expire after 30 days; display name defaults to first name + last initial; gender options woman/man (configurable) | Settings `photos.*`, `interests.*`, `profile.gender_options` |
| P3D-14 | `seed_dev_data` now also creates two **approved synthetic** candidate profiles (development/test only), so discovery can be tried locally | |

**Still open and not assumed:** D-5 (guardian-created private drafts before candidate acceptance). **G-01's "add candidate details (private draft)" is therefore not built**: guardians invite an existing candidate account. Also still open: D-9 field visibility (privacy defaults are provisional), D-11 contact sharing (no contact details are ever shown), D-12 retention, and the earlier P2D/SD lists.

## 6. Security controls — implemented and tested

| Control | Implementation | Tests |
|---|---|---|
| Five-condition delegation check (SEC-08.01, guardians) | `guardians.access.authorize()` re-reads the link and the grant from the database on every request; a foreign link returns 404; codes `delegation_inactive`, `permission_missing`, `action_out_of_scope` | `test_unlinked_guardian_gets_404…`, `test_linked_guardian_without_scope_is_refused_everywhere`, `test_guardian_linked_to_two_candidates_cannot_mix_them` |
| Immediate revocation (SEC-08.02 / SEC-04.10, guardians) | No permission cache; revoking cascades dependants, withdraws pending suggestions, notifies both sides, writes ledger and audit entries | `test_access_blocked_on_the_next_request_after_revocation`, `test_revocation_is_immediate_and_cascades`, `test_revoking_suggest_scope_withdraws_pending_suggestions`; E2E "guardian loses access immediately" |
| Candidate-visible activity log (SEC-08.06) | `guardian_activity` (immutable) + `/candidate/family/activity/` | `test_guardian_edits_only_granted_sections…`; E2E history checks |
| Candidate-only actions (SEC-08.07, guardians) | Have no scope, so no grant can enable them; interest decisions check the recipient's owner | `test_candidate_only_actions_are_never_grantable`, `test_guardian_cannot_accept_or_decline_interests`, `test_guardian_who_is_also_a_candidate_cannot_accept_for_their_ward`, `test_guardian_cannot_change_candidate_privacy` |
| Invitation secrecy | HMAC contact, hashed random token, uniform errors, no auto-link by phone match | `test_tokens_are_random_and_only_hashes_are_stored`, `test_invalid_tokens_rejected_uniformly`, `test_stolen_token_does_not_work_for_a_different_account`, `test_invitation_does_not_reveal_whether_contact_is_registered` |
| No private data in delegate responses | Serializers never include phone, email, credentials, privacy settings, conversations | `test_delegate_profile_view_never_returns_credentials…`, `test_interest_status_view_has_no_contact_or_chat_fields`, `test_search_results_never_contain_private_fields` |
| Photo privacy | Re-encoded without metadata; pending/rejected photos are never shown to other members; streamed only after a per-request authorisation check (404 otherwise) | `test_photo_upload_strips_metadata_and_is_pending`, `test_pending_photo_hidden_from_other_members`; BFF tests |
| BFF uploads | Multipart accepted only on two allow-listed paths; 10 MB cap before contacting the backend; CSRF required; photo responses `private` + `nosniff` | `web/shared/test/bff.test.ts` (7 new tests) |

SEC-08.01/02/07 are implemented **for guardians only**; the broker side is Phase 4. WebSocket subscription dropping (part of SEC-08.02 / SEC-04.10) applies once chat exists (Phase 5).

## 7. Test results (2026-12-04)

| Suite | Result |
|---|---|
| Backend pytest (PostgreSQL) | **541 passed** |
| Web unit tests (Vitest) | **29 passed** (7 new BFF tests) |
| Web typecheck, lint, production build | Passed for all five workspaces / the portal build lists all 15 new routes |
| `ruff check`, `ruff format --check` | Passed |
| EN/ML parity (`scripts/check_i18n.py`) | Passed — backend 196, web 624, mobile 109 strings |
| Phase 3 browser E2E (`tests/e2e/family_flow.js`) | **28/28 checks** — invitation → zero-scope acceptance → locked tabs → scope grant with dependencies → section edit → identity suggestion (direct edit refused with `suggestion_only`) → candidate accepts → history → discovery → shared shortlist → match suggestion → prepared interest → candidate approves → guardian sees status only → Malayalam → no horizontal scroll at 390 px → revocation blocks the next request. Safe to re-run |
| Phase 1 browser smoke (`tests/e2e/web_smoke.js`) | **23/23 checks** after the account-page change |
| Flutter | Not changed in Phase 3 |
| Dependency audit (`pip-audit -r backend/requirements/prod.txt`) | No known vulnerabilities (Pillow 13.0.0) |

**CI fix (2026-12-05).** CI failed on commits 4c6e090, 43027ba and d165ddb in two jobs: the backend job and the Docker Compose stack job. Both failed with `ModuleNotFoundError: No module named 'PIL'`. Photo handling (`candidates/photos.py`) uses Pillow, but Pillow was never declared in `backend/requirements/base.txt`. It worked locally only because the developer environment already had Pillow installed. Pillow 13.0.0 is now declared. Version 11.3.0 was rejected because pip-audit reports CVEs against it that are fixed in 13.0.0. The backend suite was re-run in a fresh environment built only from `requirements/dev.txt`: 541 passed. A prebuilt Pillow wheel exists for the Docker image's Python 3.12, so the image needs no extra system packages.

## 8. Not implemented / known limitations

- **Mobile (Flutter) Phase 3 screens**: not built. The APIs are ready for them.
- **G-01 guardian-created drafts**: waiting for D-5.
- Phase 2 UIs listed in §3 (candidate profile builder, candidate discovery, privacy, photo upload for candidates, moderation screens in the admin dashboard). The APIs exist and are tested.
- **Photo malware scanning (ClamAV)**: not configured. Photos are decoded and re-encoded, which rejects non-images, but there is no antivirus scan yet.
- Photo files use local private storage in development. Private S3 storage with signed URLs belongs to the infrastructure track and needs approval before any AWS resources are created.
- Live SMS and email delivery: console providers only. No paid provider has been configured or purchased.
- The Malayalam strings are draft translations and need review by a native speaker before launch.

## 9. How to try it locally

```bash
cd backend && python manage.py migrate
```

```bash
cd backend && DEV_SEED_PASSWORD='choose-a-synthetic-password' python manage.py seed_dev_data
```

Then sign in at `http://localhost:3001` as `guardian@example.test` (guardian) and `candidate.one@example.test` (candidate), each with the seed password and the console OTP. Run the flow test with:

```bash
DEV_SEED_PASSWORD='choose-a-synthetic-password' node tests/e2e/family_flow.js
```

The auth endpoints allow 20 requests per minute per IP, so wait about a minute between back-to-back E2E runs. Each run also sends one sign-in OTP per seed user, which counts towards the per-phone limits (3 per 10 minutes, 10 per day); in a local development database you can clear the cache as described in DEVELOPMENT_SETUP §6.

## 10. Architecture changes (rule 13)

- New Django apps `candidates`, `matchmaking` and `guardians` (models, services, serializers, views); `core.delegation.authorize_delegate` wraps `guardians.access.authorize` for the later broker work.
- `core.pagination.paginate` helper; `notifications` gained list, read and read-all endpoints and Phase 3 templates.
- Web BFF (`web/shared/server`): `BffConfig.uploadPaths` / `binaryPaths`, `backendRaw()`, PUT in the proxy, and the `upload()` client helper. The portal allow-list gained `reference/`, `notifications/`, `candidate/`, `guardians/` and `photos/`.
- Portal: `lib/session.ts` (one `/auth/me` lookup per request shared by layouts and pages, with workspace guards) and `components/family/*`.
- Updated docs: DATABASE_SCHEMA §3.3, §3.5 and §4; API_SPECIFICATION §1.1 and §2.7; PROJECT_PLAN Phase 3 table; SECURITY_BACKLOG SEC-08.01/02/06/07; TESTING.
