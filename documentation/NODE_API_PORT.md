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

1. Foundation: envelope, errors, Malayalam text, settings, rate limits, audit log, token checks. **Done.**
   Sign-in core (registration, codes, sign-in, refresh, sessions, password reset). **Done, 50 tests.**
2. Sign-in and accounts (`auth/*`, `account/*`, `devices/*`): the Android app's first screens.
3. Profiles, photos, privacy, reference data, CMS.
4. Discovery, interests, connections, messaging, notifications.
5. Guardians, brokers, verification, reports, moderation, support.
6. Billing (only once a payment provider is chosen, D-2) and the admin API.
7. Scheduled jobs on Hostinger cron. Then switch the apps over and retire the Django backend.

Progress per endpoint: [NODE_API_ENDPOINTS.md](NODE_API_ENDPOINTS.md).
