# Backend audit — Phases 1–8

> Date: 2026-12-05 · Scope: `backend/` (Django/DRF) and its tests, against the product requirements PDF and the Phase 1–8 plans. Web and mobile screens are out of scope except where noted.
> Evidence rule: a feature is **Verified** only when a passing automated test exercises it. Nothing was deployed and no production system was touched. All test data is synthetic.

## 1. Statuses

| Status | Meaning |
|---|---|
| **Verified** | Built, and passing tests exercise it (test file named) |
| **Built in this audit** | Was missing; built during this audit with new passing tests |
| **Incomplete** | Partly built; the missing part is listed |
| **Missing** | Not built and not blocked (backlog) |
| **Blocked** | Needs an owner decision, a paid provider or an environment |

## 2. Status by area

| Area | Status | Evidence (tests in `tests/backend/`) | Gaps |
|---|---|---|---|
| Database models and migrations | Verified | `makemigrations --check` clean; 34 project migrations across 13 apps (two new) apply forward, the new ones reverse, every project app migrates to zero and back, `migrate --check` clean (§6) | — |
| Registration, password + OTP sign-in (D-16), recovery | Verified | `test_registration`, `test_login`, `test_otp`, `test_account_security` | SMS adapter: **Blocked** (B-1, OD-1) |
| MFA for admins, sessions, step-up | Verified | `test_mfa`, `test_sessions`, `test_account_security` | — |
| Role permissions (members and admin catalogue) | Verified | `test_permissions_audit` (every route), `test_admin_roles`, `test_phase8_security` | — |
| Candidate profile, photos, privacy, submission | Verified | `test_candidates_matchmaking`, `test_phase2_candidate`, `test_phase8_*` | Per-field horoscope visibility, profile preview: **Missing** |
| Profile pause / resume (C-05) | **Built in this audit** | `test_backend_audit_discovery` | — |
| Guardian delegation and consent | Verified | `test_guardians` (40), `test_guardian_security` (30) | Parent-created draft profiles: **Blocked** (D-5) |
| Broker workflow and consent scopes | Verified | `test_brokers` (30), `test_broker_security` (17) | Follow-ups/calendar/notes (B-07), staff accounts (B-08), public profile/analytics (B-09): **Missing**; exclusivity/transfer **Blocked** (D-7); broker reviews **Blocked** (D-13); velocity alerts (SEC-07) **Missing** |
| Discovery: mutual eligibility, search, filters, shortlist | Verified | `test_candidates_matchmaking`, `test_phase8_performance` (eligibility property test, fixed query counts) | — |
| Compatibility explanation, recently viewed, compare (C-06) | **Built in this audit** | `test_backend_audit_discovery`, `test_phase8_performance` | "Who viewed me": **Missing** (needs a product decision on disclosure) |
| Recommendations (C-07, D-10) | **Built in this audit** | `test_backend_audit_recommendations` | Feedback on recommendations ("not interested"): **Missing** |
| Interests, connections | Verified | `test_candidates_matchmaking`, `test_phase8_security` | — |
| Ending a connection without blocking | **Built in this audit** | `test_backend_audit_discovery` | — |
| Consent and privacy enforcement | Verified | guardian/broker security suites, `test_phase8_security` IDOR sweeps, card-privacy tests | — |
| Subscriptions and verified payment processing | Verified (sandbox) | `test_phase6_billing` (47): activation only from signed, verified webhooks; never from client confirmation | Real payment adapter and prices: **Blocked** (B-2, OD-2, D-2) |
| Notifications | Verified | `test_notifications`, `test_phase7_notifications` | Push provider: **Blocked** (B-3, OD-3) |
| Messaging authorization (after mutual acceptance only) | Verified | `test_phase7_messaging` (21) | Contact sharing: **Blocked** (D-11) |
| Moderation, reports, support | Verified | `test_moderation_support` (19) | — |
| Appeals (moderation actions, profile rejections) | **Built in this audit** | `test_backend_audit_appeals` | Suspended members appeal through a signed, single-use link sent with the suspension notice (`test_appeal_links`, follow-up 2026-12-07). Web page for the link: **Missing** |
| Admin: review, verification, accounts, settings, metrics | Verified | `test_admin_api`, `test_admin_review`, `test_platform_admin` | Identity verification provider/liveness: **Blocked** (D-4); verification expiry: **Missing** |
| Privileged access review | **Built in this audit** | `test_backend_audit_admin` | — |
| Duplicate-profile hints for reviewers | **Built in this audit** | `test_backend_audit_admin` | Photo similarity matching: **Missing** |
| Audit logging | Verified | `test_immutability` (append-only), audit assertions across suites; IP, user agent and request id recorded | — |
| Data export | Verified | `test_phase8_data_export` (moderation actions and own appeals added 2026-12-07) | Large-export archive design not built: **Incomplete** |
| Security controls | Verified (local) | `test_phase8_security`, bandit clean, pip-audit clean | Malware scanning (SD-9), dual control (SD-14), external pen test: **Blocked** |
| Retention and purge | **Blocked** (periods) | `test_retention`: purge jobs for messages, OTP records, sessions and recently viewed, plus identity documents; all off by default (follow-up 2026-12-07) | D-12 sets the periods; deleted-account purge (SEC-04.09) not built |
| Deployment configuration | Incomplete | `config/settings/prod.py` start-up guards tested; Docker images build in CI | No cloud environment (B-4, OD-4); monitoring (OD-5); runbook never executed |

## 3. Built in this audit

All endpoints are under `/api/v1/`. Full table: [API_SPECIFICATION](API_SPECIFICATION.md) §2.13c. Tables: [DATABASE_SCHEMA](DATABASE_SCHEMA.md) §11.

1. **Pause / resume** — `POST candidate/profile/pause|resume/`. Approved ⇄ paused, version bumped, audited. A paused profile leaves discovery and cannot receive new interests; existing conversations and received interests remain actionable. A paused member's own discovery answers 409 `profile_paused`. Only the candidate may pause (guardians and brokers get 403).
2. **End a connection** — `POST candidate/connections/{id}/end/`. Either member; status `ended`, conversation locked, audited, the other member is notified without a reason. It is not a block: a fresh interest can reconnect. Outsiders get 404.
3. **Compatibility explanation** — on `GET candidate/profiles/{id}/` and compare. Uses only the viewer's own preferences against the card the viewer is allowed to see; a hidden field is `not_shared`, never inferred.
4. **Recently viewed** — `GET/DELETE candidate/recently-viewed/`. Private to the viewer, re-checked for eligibility on every read (blocked or hidden profiles drop out), included in the data export. Table `recently_viewed_profiles`.
5. **Compare** — `GET candidate/compare/?ids=`. 2–3 profiles the viewer may see; any invisible id answers 404.
6. **Recommendations** — `GET candidate/recommendations/` (`matchmaking/recommendations.py`). Follows PRD §12: preferences → visibility/safety → hard constraints (all three are the existing `eligible_profiles_for`, so ranking can never surface someone search would hide) → ranking → reasons. Excludes profiles below the minimum completeness and anyone the viewer already has an interest with (either direction, any status), is connected to or has shortlisted. Ranking signals: soft-preference matches, completeness, approved identity verification, recent sign-in, approved main photo. Admin settings control only weights, minimum completeness, freshness and daily count (D-10). Each card carries `reasons` codes and `compatibility`; no numeric score is returned. Runs a fixed number of queries regardless of result size (tested).
7. **Appeals** — `GET account/restrictions/`, `GET/POST account/appeals/`, `GET admin/appeals/`, `GET admin/appeals/{id}/`, `POST admin/appeals/{id}/decision/`. One appeal per decision within the window; decided with a reason by someone other than the appellant and the original decision-maker; overturning lifts the action or returns a rejected profile to "changes required"; audited and notified. Members never see the internal reason or who decided. Table `moderation_appeals`.
8. **Access review** — `GET/POST admin/access-review/` (`roles.manage`). Lists privileged accounts with roles, who granted them, MFA status and last activity, flagging no MFA, inactivity and non-active accounts; no contact details. POST records the review in the audit log and changes no access.
9. **Duplicate hints** — `possible_duplicates` on the admin profile detail: same date of birth and gender with a matching normalised name (city noted). A hint for reviewers only; nothing is merged or blocked automatically.

New platform settings (validated ranges, super-admin editable): `discovery.recently_viewed_max` 50, `discovery.compare_max` 3, `moderation.appeal_window_days` 30, `admin.access_review_inactive_days` 90, `recommendations.daily_count` 20, `recommendations.min_completeness` 60, `recommendations.freshness_days` 30, `recommendations.weight_preferences` 40, `…weight_completeness` 20, `…weight_verified` 15, `…weight_activity` 15, `…weight_photo` 10.

New notification templates (English and Malayalam): `interest.connection_ended`, `moderation.appeal_upheld`, `moderation.appeal_overturned`.

## 4. Provisional choices needing product-owner confirmation (BAD)

These were needed to build the features above. None is treated as approved; each is a setting or a small code change if the owner decides otherwise.

| # | Choice |
|---|---|
| BAD-1 | Pausing keeps existing conversations and lets the member answer interests already received. |
| BAD-2 | Ending a connection notifies the other member without a reason and allows a later fresh interest. |
| BAD-3 | Compatibility uses the viewer's own preferences only; the other member's preferences are never revealed. |
| BAD-4 | Recently viewed is private to the viewer (no "who viewed me"), 50 entries. |
| BAD-5 | Compare up to 3 profiles. |
| BAD-6 | Appeals within 30 days, one per decision, decided by someone other than the original decision-maker; overturned rejections return to "changes required". |
| BAD-7 | Access review flags inactivity after 90 days. |
| BAD-8 | Duplicate hints match date of birth, gender and normalised name. |
| BAD-9 | Recommendation defaults: 20 per day, minimum completeness 60 %, active = signed in within 30 days, weights 40/20/15/15/10; already-contacted, connected and shortlisted profiles are excluded; reasons are shown, never a score. |

## 5. Remaining blockers

| Blocker | Needs |
|---|---|
| B-1 No SMS adapter (production refuses to start) | OD-1 SMS provider, DLT registration |
| B-2 No payment adapter; prices not set | OD-2 provider, D-2 prices |
| B-3 No push provider | OD-3 |
| B-4 No cloud environment | OD-4 approval of paid services |
| Monitoring and error tracking | OD-5 |
| Legal review of export scope and privacy | OD-6 |
| Identity verification provider, liveness, document types | D-4 |
| Parent-created draft profiles | D-5 |
| Broker exclusivity, transfer; broker reviews | D-7, D-13 |
| Contact sharing | D-11 |
| Retention periods (purge jobs are off) | D-12 |
| Malware scanning; dual control for sensitive admin actions | SD-9, SD-14 |
| Provisional choices in §4 | Owner confirmation |
| External penetration test, staging deployment, restore drill | Environment (B-4) |

Missing but not blocked (backlog): broker follow-ups/calendar/notes (B-07), broker staff accounts (B-08), broker public profile and analytics (B-09), broker velocity alerts, verification expiry, per-field horoscope visibility and profile preview, photo duplicate matching, recommendation feedback, the web page for suspended-member appeal links, mobile screens for Phases 2–7.

## 6. Exact commands

Run from the repository root with the local PostgreSQL and Redis running and `.env` holding local, synthetic-only values. `--ds config.settings.test` matters: `.env.example` sets the development settings module, and the test suite refuses to run under anything but the test settings.

```bash
cd backend && set -a && source ../.env && set +a && python -m pytest ../tests/backend --ds config.settings.test -o addopts="--reuse-db" -q -p no:cacheprovider
```

```bash
ruff check . && ruff format --check backend tests scripts
```

```bash
cd backend && python manage.py makemigrations --check --dry-run
```

```bash
python scripts/check_i18n.py
```

```bash
bandit -q -r backend -x backend/.venv,*/migrations/*,*/tests/* -ll
```

```bash
pip-audit -r backend/requirements/prod.txt
```

Migration round-trip, against a throwaway local database `thudakkam_migcheck` (created and dropped by the check): `migrate` forward; `migrate matchmaking 0002` and `migrate moderation 0001` (reverse the two new migrations); `migrate <app> zero` for every project app; `migrate` again; `migrate --check`.

Results on 2026-12-05 (local PostgreSQL 16, Redis): **1171 passed** (1114 before the audit; +27 in the new files, +30 generated by `test_permissions_audit.py` for the new routes); ruff and format clean; no missing migrations; i18n parity OK (backend 531 strings); bandit no medium/high findings; pip-audit no known vulnerabilities; migration round-trip clean.

New test files: `test_backend_audit_discovery.py` (9), `test_backend_audit_appeals.py` (7), `test_backend_audit_admin.py` (5), `test_backend_audit_recommendations.py` (6). `test_phase8_performance.py` was extended (recently viewed in the fixed-query-count check; compatibility on the profile card).
