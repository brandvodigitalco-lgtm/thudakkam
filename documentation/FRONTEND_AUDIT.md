# Frontend audit and integration status

> Date: 2026-12-07 · Scope: `web/` (Next.js apps) against the backend as audited in [BACKEND_AUDIT.md](BACKEND_AUDIT.md). Mobile is out of scope.
> Evidence rule: a screen is **Wired** only when it calls a backend endpoint that passing backend tests exercise. Nothing here uses mock data in place of the API.

## 1. Stack (reuse, do not replace)

| Concern | What exists | Where |
|---|---|---|
| Framework | Next.js 15 App Router, React 19, TypeScript, npm workspaces | `web/package.json` |
| Apps | `public_website` (3000), `individual_portal` candidates + guardians (3001), `broker_dashboard` (3002), `admin_dashboard` (3003) | `web/*/` |
| Routing | `app/[locale]/…`; `middleware.ts` per app redirects to a locale and guards `protectedPrefixes` (usability only; the backend enforces access) | `shared/server/middleware.ts` |
| Design system | Tailwind preset from brand tokens (`shared/brand/tokens.json` → `styles/tokens.css`); primitives (Button, FormField, Input, Select, Textarea, Checkbox, RadioCard), display (Card, Badge, Alert, Modal on `<dialog>`, DataTable, Pagination, Loading/Empty/Error states), AppShell, toast | `shared/components/` |
| Localisation | `en.json` / `ml.json` (same keys, checked by `scripts/check_i18n.py`), `useI18n().t`, locale in the URL, `Accept-Language` sent to the backend so backend errors arrive localised | `shared/i18n/` |
| API client | Browser calls only its own BFF (`/api/backend/*`). `api()` adds CSRF, parses the `{success, data, error}` envelope, throws `ApiError(code, status, details)`; `useApiQuery`, `usePaged`, `useMutation`, `useErrorMessage` | `shared/lib/api.ts`, `shared/components/hooks.ts` |
| Auth and session | BFF holds access/refresh tokens in HttpOnly cookies, CSRF double-submit + Origin check, refresh once on 401, per-app allow-list of backend paths and account types, MFA only in the admin app | `shared/server/*`, `*/bff.config.ts` |
| Tests | Vitest + Testing Library in `web/shared/test` (CI); Playwright end-to-end scripts in `tests/e2e` (need the full local stack, not in CI) | [TESTING.md](TESTING.md) |

Nothing sensitive is kept in browser storage: no `localStorage`/`sessionStorage` use for tokens, passwords, OTPs or MFA secrets (tokens are HttpOnly cookies set by the BFF).

## 2. Modules

| # | Module | Status | Screens (portal unless noted) |
|---|---|---|---|
| 1 | Registration, password + OTP sign-in, recovery, admin MFA | Wired | `register`, `login`, `forgot-password` in each app (`SignInFlow`, `RegisterFlow`, `ResetPasswordFlow`); admin login enrols/verifies TOTP. **OTP delivery blocked in production** (B-1, no SMS provider); development uses the console provider |
| 2 | Candidate profile, photos, privacy, verification | Wired | `candidate/profile`, `photos`, `preferences`, `privacy`, `verification` |
| 2a | Profile pause / resume | **Wired in this increment** | Profile visibility card on `candidate/profile` |
| 2b | Appeals (profile rejection, account restrictions) | **Wired in this increment** | `account/appeals` (portal), `dashboard/appeals` (broker); appeal card on a rejected profile |
| 3 | Discovery, search, filters, profile details, interests, shortlist, connections | Wired | `candidate/discover`, `profiles/[id]`, `interests`, `shortlist`, `connections`, `history` |
| 3a | Recommendations, compatibility, compare, recently viewed, end connection | **Not wired yet** (backend verified) | Next increment |
| 4 | Guardian invitation, consent, permissions, dashboard | Wired | `guardian/*`, `family/invitation`, `candidate/family/*` |
| 5 | Broker registration, approval, invitations, clients, plan limits | Wired | broker app `register`, `dashboard/*`; candidate side `candidate/brokers`, `brokers/invitation` |
| 6 | Admin dashboard, profile approval, verification, moderation, support, settings | Wired | admin app `(app)/*` |
| 6a | Admin appeals queue, access review, duplicate hints on profile review | **Not wired yet** (backend verified) | Later increment |
| 7 | Plans, checkout, payment status, invoices, entitlements | Wired to the sandbox | `candidate/subscription/*`, broker `dashboard/plan/*`. **Real checkout blocked** (B-2: no payment provider, no prices) |
| 8 | Notification centre, preferences, messaging after mutual acceptance | Wired | `candidate/notifications`, `messages/*`, guardian/broker notifications. Push delivery blocked (B-3) |

## 3. Endpoints used by this increment

| Endpoint | Screen |
|---|---|
| `POST /candidate/profile/pause/` · `POST /candidate/profile/resume/` | Profile visibility card; response replaces the profile shown |
| `GET /account/restrictions/` | Restrictions list (action, since, until, `appealed`, `can_appeal`) |
| `GET /account/appeals/` · `POST /account/appeals/` | Appeal history and the appeal form (`kind`, `moderation_action_id`, `statement` ≥ 20 characters) |
| `POST /appeal-link/check/` · `POST /appeal-link/` (backend PR 14) | Public `/[locale]/appeal` page for the signed link in a suspension notice. The token is read once, removed from the address bar, kept in memory and sent only in POST bodies. The BFF forwards these two routes without any session (`publicPaths`) |
| `GET/PATCH /candidate/profile/` (with `version`) · `GET/PATCH /candidate/preferences/` · `GET/POST /candidate/photos/` · `POST /candidate/profile/submit/` | Guided onboarding at `/[locale]/candidate/onboarding` (seven steps, each saved to the backend before moving on; an unchanged step sends nothing). New candidates land here after registering. No new endpoint |
| `GET /candidate/recommendations/` · `GET /candidate/recently-viewed/` · `GET /candidate/search/` | Discover tabs with photo-first cards. Reasons and "matches N of M of your preferences" come from the API; no score is shown (D-10). The "ID verified" badge appears only when the API gives the `identity_verified` reason: plain member cards carry no verification state, so search results never show it |
| `GET /candidate/profile/` · `GET /candidate/recommendations/` · `GET /candidate/recently-viewed/` · `GET /candidate/interests/?box=received` | Member home at `/[locale]/candidate/home` (greeting, profile status, recommendations rail, recently viewed avatars, new interests). Discovery sections show only when the profile is approved with preferences set. No new endpoint |

The portal and broker BFF allow-lists already permitted `candidate/` and `account/`, so no proxy change was needed. The internal moderation reason and the identity of the reviewer are never returned by these endpoints and are never shown.

## 4. Backend endpoints with no screen yet

All verified by backend tests (BACKEND_AUDIT.md §3):

- `compatibility` on `GET /candidate/profiles/{id}/`
- `GET /candidate/compare/?ids=`
- `DELETE /candidate/recently-viewed/` (clear history; the list itself is shown in Discover)
- `POST /candidate/connections/{id}/end/`
- `GET /admin/appeals/` · `GET /admin/appeals/{id}/` · `POST /admin/appeals/{id}/decision/`
- `GET/POST /admin/access-review/`
- `possible_duplicates` on `GET /admin/profiles/{id}/`

## 5. Blocked (needs an owner decision or provider, not frontend work)

| Area | Blocker | What the backend must provide |
|---|---|---|
| OTP by SMS in production | B-1 / OD-1 | A real SMS adapter and DLT templates. The screens already work against the console provider |
| Checkout and invoices with real money | B-2 / OD-2 / D-2 | A payment adapter and prices. Screens run against the sandbox provider and never activate a plan from the client |
| Push notifications | B-3 / OD-3 | A push provider |
| Contact sharing after a match | D-11 | A decision and an endpoint; the UI shows no contact details |

## 6. Checks run for this increment (2026-12-07)

- `npm run typecheck`, `npm run lint`, `npm run test` (47 passed), `npm run build` (all four apps) in `web/`.
- `python scripts/check_i18n.py`: parity OK.
- `tests/e2e/appeals_flow.js` against a local backend (development settings, seeded synthetic users) and a production build of the portal: 13 of 13 checks passed. The first run found that the Discover page showed the "not approved" message for a paused profile; it now explains the pause.

## 7. Gaps in frontend testing

- Unit/component tests cover the shared package only (47 after this increment). Portal, broker and admin screens are covered by the Playwright scripts, which need the full local stack and are not in CI.
- Next step: add component tests per module as each is touched, using the same fetch-stubbed envelope pattern as `web/shared/test/appeals.test.tsx`.
