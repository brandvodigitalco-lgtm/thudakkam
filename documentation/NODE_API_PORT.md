# Moving the backend to Node.js (decision A-4)

**Status:** in progress. **Decided by the owner on 2026-12-11:** production runs on Hostinger
Unlimited web hosting and Supabase Free only. No VPS or other server. Hostinger web hosting runs
Node.js but not Python, so the Django backend is being ported to a Node.js API in `api/`.

## What stays the same

- **The API contract.** Same `/api/v1/` paths, request fields, `{success, data, message, error}`
  envelope, error codes and status codes. The website BFFs, the Expo app and the Flutter app need
  no changes.
- **The database.** Same tables. `api/db/migrations/0001_baseline.sql` is the schema the 64
  Django migrations produce, and `0002` is the reference data. New changes are numbered SQL files.
  A database first created by Django is recognised and only gets the newer files.
- **Security rules (owner: "security should be max").** Every check is done on the server, as now:
  - Sign-in needs a password and then a mobile code (D-16); admins also need an authenticator.
  - Sessions are checked on every request. Sign-out, suspension and refresh-token reuse take effect
    at once. Admin sessions time out when idle.
  - Codes are stored HMAC-hashed, with attempt and send limits. Passwords use argon2, and existing
    hashes still verify.
  - Photos and ID documents sit in private Supabase buckets, served only through short-lived
    signed URLs.
  - The public schema is closed to Supabase's `anon`/`authenticated` roles. Only the API's
    connection can read it. Supabase RLS is not relied on.
- **Text.** Server messages are the same English strings; Malayalam comes from `api/locale/ml.po`
  (moved from the Django backend).

## What changes because of Hostinger web hosting

| Django backend | Node.js API on Hostinger |
| --- | --- |
| Redis cache and rate limits | `api_rate_limits` table in Postgres (atomic upsert) |
| Celery beat and workers | Hostinger cron calling the API's protected job endpoint; jobs must finish in well under 30 min |
| Channels / WebSockets | none (Hostinger blocks inbound WebSockets); messages are fetched by polling |
| Request time | Hostinger stops requests at 120 s; long work moves to cron jobs |

## How each part is checked

Each module is ported with tests that run against a fresh Postgres database built from the
migrations (`npm test` in `api/`). The tests take their expected behaviour from the matching Django
tests in `tests/backend/`, including every security test. The Playwright flows in `tests/e2e/`
are then run with the web apps pointed at the Node API.

## Order of work

All steps are **done** (2026-12-11): every endpoint in [NODE_API_ENDPOINTS.md](NODE_API_ENDPOINTS.md)
is ported, 397 API tests pass, and the scheduled jobs run from `dist/jobs.js` on Hostinger cron.

**Check against the real apps (2026-12-11):** a database created and seeded by the Django backend
(`migrate`, `seed_reference_data`, `seed_dev_data`), then the Node API on port 8000 in place of
Django, with the four web apps built for production. All eight Playwright flows passed:
web_smoke 24/24, family 28/28, broker 29/29, admin 36/36, candidate 45/45, billing 48/48
(sandbox provider), messaging 32/32, privacy 32/32, with no server errors logged. The Android
app's sign-in calls (register, password + SMS code sign-in, refresh, refresh-reuse sign-out) were
checked against the same API. The same database also showed that the Node API can take over a
database the Django backend created.

Still to do before launch: the SMS provider (blocker B-1), a payment provider if plans are to be
sold (D-6, D-2), and the Hostinger setup in [HOSTING_GUIDE.md](HOSTING_GUIDE.md). The Django
backend stays in the repository until the Node API has run in production.

Progress per endpoint: [NODE_API_ENDPOINTS.md](NODE_API_ENDPOINTS.md).
