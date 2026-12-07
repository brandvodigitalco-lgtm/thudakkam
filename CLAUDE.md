# CLAUDE.md — THUDAKKAM

Read this first whenever you work on THUDAKKAM. For anything detailed (research, feature specs, history, decisions, conflicts), use **[THUDAKKAM_MASTER_PROJECT_BRIEF.md](THUDAKKAM_MASTER_PROJECT_BRIEF.md)** and the documents it links in [`documentation/`](documentation/README.md).

## What THUDAKKAM is

A consent-led, adults-only (18+) matrimony platform for Malayalis, in English and Malayalam, by Brandvo Digital Co. It launches in **India (Kerala first), INR, +91 numbers**, with the UAE/GCC and the diaspora later by configuration. It has four workspaces (candidates, parents/guardians, marriage brokers and administrators) plus a public website.

## Core product rules (do not break)

- No chat or contact exchange until **both** candidates accept an interest. Contact sharing is not built (D-11 pending).
- The **candidate controls** their profile, consent and decisions. Guardians and brokers act only within scopes the candidate grants, and revocation takes effect immediately. Paid plans never bypass consent.
- **Matching is mutual and preference-driven, with no fixed gender pairing** (D-10). Admins can tune ranking but cannot override eligibility.
- **Religion, community, sub-community, nakshatra, rashi and horoscope are optional** (D-3). They never affect completeness, approval or eligibility, and blank profiles stay in search by default.
- Never expose unapproved profiles, private fields, identity documents or contact details. Keep private data out of URLs, logs and analytics.
- Never show a placeholder UI as working. Mark unbuilt or blocked features as such.

## Confirmed decisions: change only with the owner's approval

The binding log is [documentation/PRODUCT_DECISIONS.md](documentation/PRODUCT_DECISIONS.md). Key decisions:

- **D-1:** India first, INR, +91 only; money is stored with currency and market; GST now, VAT later.
- **D-15:** Email and mobile are both mandatory and unique, and mobile OTP activates the account.
- **D-16:** Every sign-in needs a **password and a mobile OTP**. Administrators also need TOTP. Recovery needs both an SMS code and an email code.
- **D-14:** The brand is **blue and gold from the supplied logo**. Purple is retired.
- **A-1/A-2:** Repository structure and phase order as built.

Anything marked ⏳ in the brief (§18) is **not decided**. Do not build anything irreversible on it, and ask the owner.

## Tech stack (as built, reuse it)

- **Backend:** Django 5.2 + DRF (`backend/`), PostgreSQL 16, Redis 7 + Celery. The REST API is under `/api/v1/` and uses a `{success, data, error}` envelope.
- **Web:** Next.js 15, React 19, TypeScript and Tailwind as npm workspaces in `web/`: `public_website` :3000, `individual_portal` :3001, `broker_dashboard` :3002, `admin_dashboard` :3003, and `shared`. The browser talks only to its app's BFF, which keeps tokens in HttpOnly cookies. Never put tokens, passwords, OTPs or MFA secrets in browser storage.
- **Mobile:** Flutter 3.50 (`mobile_app/`), for candidates and guardians. Only the auth and account screens exist.
- Providers (SMS, payments, push, identity verification) sit behind interfaces with dev/sandbox adapters. **No real provider is chosen.**

## Brand and design

- Tokens live in `web/shared/brand/tokens.json`. Edit that file, then run `python scripts/generate_brand_tokens.py`, which regenerates web CSS and Flutter tokens. CI checks that the generated files are current and that contrast passes.
- Navy `#072A63`, blue `#124E8B` / `#3876A9`, gold `#EED790` → `#BD862A`. Use antique gold only for large text and icons.
- Fonts are Noto Sans / Noto Serif with their Malayalam versions. Body text is at least 16 px and touch targets at least 44 px.
- Every screen ships in **English and Malayalam** and is accessible: labels, keyboard support, visible focus, and loading, empty, error and retry states. Add new strings to both language files and run `python scripts/check_i18n.py`.

## Development rules

1. **No deploys, no production changes, and no paid services** without the owner's approval.
2. **Synthetic data only.** Never commit secrets or `.env`.
3. **Keep CI green.** Report only checks you actually ran.
4. Change the schema only through Django migrations. Every route declares its permissions, which `test_permissions_audit` checks.
5. Reuse existing components, the API client and services. Don't build a parallel frontend, and don't use mock data in place of the API.
6. Work in small, testable increments. Each report covers what was built, the endpoints, files changed, checks run and blockers. Record audits and phase results in `documentation/`.
7. Branch from and open PRs against **`claude/gracious-cannon-097swg`** (the default branch; there is no `main`).
8. If you find a conflict with a decision, flag it once to the owner instead of choosing yourself.

## Running checks

- **Backend:** with only `DATABASE_URL` and `DJANGO_SETTINGS_MODULE=config.settings.test` set, run `python -m pytest --create-db` from the repo root. It needs gettext. Don't `source` a `.env` copied from `.env.example`: that switches the tests to dev settings and 46 of them fail. Also run `ruff check . && ruff format --check backend tests scripts`.
- **Web:** in `web/`, run `npm ci` then `npm run typecheck`, `npm run lint`, `npm run test` and `npm run build`.
- **Full setup:** [documentation/DEVELOPMENT_SETUP.md](documentation/DEVELOPMENT_SETUP.md) and [documentation/TESTING.md](documentation/TESTING.md).

## Current status (2026-12-07)

Phases 1–8 are built and audited, and 1171 backend tests pass. The web covers all eight modules. PR #12 adds pause/resume and appeals screens. THUDAKKAM is **not launch-ready**. It has no SMS, payment or push provider, no cloud environment, no monitoring, no penetration test, no legal review and no mobile screens beyond auth. Details are in brief §11 and §17, and the roadmap is in §20.

## Using the master brief

- The brief is the **source of truth for project context**. PRODUCT_DECISIONS.md stays the binding decision log, and the brief summarises it.
- When the owner makes or changes a decision, update PRODUCT_DECISIONS.md first, then the brief, then this file if the decision is listed here.
- Sections marked ❔ *Not Yet Specified* (competitor research, Arike references, marketing) wait for files the owner still has to re-upload (brief §12.3). Don't fill them with assumptions.
