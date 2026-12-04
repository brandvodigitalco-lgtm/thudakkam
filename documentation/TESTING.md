# THUDAKKAM — Testing

> **Synthetic data only (rule 10).** Tests, fixtures, seeds and screenshots use made-up names, `example.test` email addresses and unassigned `+91 90000 0000x` numbers. Never copy production personal data into a test, a fixture or a local database.

Every suite below runs in CI ([.github/workflows/ci.yml](../.github/workflows/ci.yml)) on each push and pull request, except the browser end-to-end test, which needs the full stack running.

## 1. Summary

| Suite | Command (from) | Tests at end of Phase 1 |
|---|---|---|
| Backend (pytest, PostgreSQL) | `python -m pytest` (repository root) | 268 |
| Web shared package (Vitest) | `npm run test` (`web/`) | 18 |
| Mobile (flutter_test) | `flutter test` (`mobile_app/`) | 33 |
| Web end-to-end (Playwright) | `node tests/e2e/web_smoke.js` (repository root) | 18 checks |

Static checks, also in CI:

| Check | Command |
|---|---|
| Python lint and formatting | `ruff check .` and `ruff format --check backend tests scripts` |
| Missing migrations | `cd backend && python manage.py makemigrations --check --dry-run` |
| Translations compile | `cd backend && python manage.py compilemessages` |
| EN/ML key and placeholder parity (backend, web, mobile) | `python scripts/check_i18n.py` |
| Brand tokens up to date + WCAG contrast | `python scripts/generate_brand_tokens.py --check` |
| Web types, lint, production build | `npm run typecheck`, `npm run lint`, `npm run build` (`web/`) |
| Dart formatting and analysis | `dart format --output=none --set-exit-if-changed lib test`, `flutter analyze` (`mobile_app/`) |
| Known-vulnerable dependencies | `pip-audit -r backend/requirements/prod.txt`; `npm audit --omit=dev --audit-level=high` (`web/`) |

## 2. Backend

Requirements: PostgreSQL 16 reachable at `DATABASE_URL` (default `postgres://thudakkam:thudakkam@localhost:5432/thudakkam`) and the dev requirements installed. Redis is not needed: the test settings use an in-memory cache, run Celery tasks inline, and supply throwaway keys, so no `.env` is required.

```bash
python -m pytest
```

`pytest.ini` sets `config.settings.test` and `--reuse-db`. Add `--create-db` after a migration change. `-q` is already in `addopts`; pass `-v` for test names.

| File | What it covers |
|---|---|
| `test_otp.py` | OTP generation, HMAC storage, expiry, attempt limits, per-phone and per-IP send limits, resend cool-down |
| `test_phone.py` | Phone normalisation and the allowed-regions setting (`+91` at launch) |
| `test_registration.py` | Verification token flow, mandatory unique email, 18+ and terms consent, account types, consent records |
| `test_login.py` | OTP-always login, password never signs in alone, each password mode, lockout and its expiry, inactive accounts, generic errors for unknown numbers |
| `test_mfa.py` | TOTP enrolment and verification, recovery codes, MFA required before any admin call |
| `test_sessions.py` | Refresh rotation, reuse detection revoking the session, logout, logout-all, per-device revoke, device labels |
| `test_account_security.py` | Password set/remove with OTP step-up, email change |
| `test_permissions_audit.py` | Every URL pattern declares permissions; role × endpoint matrix; audit entries for privileged actions |
| `test_admin_api.py` | User list/detail (masked contact details, view audit), suspend/reactivate, role grants, settings, CMS, translations, reference data |
| `test_core_api.py` | Health checks, envelope format and security headers, request IDs, localised errors and OTP SMS (EN/ML), reference data, CMS fallback, trusted proxy hops for client IPs |
| `test_immutability.py` | Audit and consent records cannot be updated or deleted |
| `test_notifications.py` | Notification records, email on commit, email preferences, OTP templates in both languages, console SMS provider refused in staging/production |
| `test_management_commands.py` | `seed_reference_data`, `seed_dev_data` (refuses outside development/test), `create_super_admin` |

Fixtures live in `tests/backend/conftest.py`; they build users with synthetic phone numbers and read OTP codes from the console SMS provider rather than the database.

## 3. Web

```bash
cd web && npm ci && npm run test
```

Tests are in `web/shared/test/`:

| File | What it covers |
|---|---|
| `bff.test.ts` | BFF auth handler and proxy: tokens only in HttpOnly cookies, CSRF double-submit and Origin check, allowed account types, workspace refusal, MFA only in the admin app, proxy allow-list and traversal rejection, refresh once on 401 |
| `config.test.ts` | JWT expiry handling and refresh timing, Indian phone normalisation, locale path switching |
| `components.test.tsx` | Design-system components: label/hint/error wiring, busy buttons, OTP input |
| `i18n.test.ts` | English/Malayalam key parity, placeholder interpolation and fallback |

## 4. Mobile

```bash
cd mobile_app && flutter pub get && flutter test
```

The tests run the real `ApiClient`, repositories, view models and router against an in-memory fake backend (`test/support/fake_backend.dart`), so no server is needed.

| File | What it covers |
|---|---|
| `unit/phone_and_router_test.dart` | Indian phone parsing/formatting; route guards (`redirectFor`) |
| `unit/api_client_test.dart` | Envelope parsing, error mapping, single-flight token refresh, session expiry |
| `unit/auth_repository_test.dart` | OTP, register, login outcomes, broker/admin refusal, sign-out always clears tokens |
| `widget/app_flows_test.dart` | Full screens: language choice, sign-in, password step, registration with consent, restore, device revoke (with a screen-reader check), details save in Malayalam, offline retry |

## 5. Web end-to-end smoke test

`tests/e2e/web_smoke.js` drives all four web apps in Chromium against a running local stack. It registers a throwaway guardian, updates details, signs out and back in, switches to Malayalam, checks a broker is refused by the portal but accepted by the broker dashboard, signs in as the synthetic super admin with authenticator enrolment, suspends the test account (and checks its session ends), reads the audit log, and checks the public site at phone width.

Prerequisites:

1. Backend with `ENVIRONMENT=development`, `SMS_PROVIDER=console` (the send-OTP response then includes `dev_code`; it never does in any other environment) and `NUM_PROXIES=1`.
2. `python manage.py seed_dev_data` has been run.
3. The four apps on ports 3000–3003 (development mode, or a production build with `COOKIE_SECURE=false`).
4. Playwright with Chromium installed (`npm i -g playwright` and `npx playwright install chromium`, or an existing installation).

```bash
node tests/e2e/web_smoke.js
```

Set `PUBLIC_URL`, `PORTAL_URL`, `BROKER_URL` or `ADMIN_URL` to test other addresses. Screenshots and the synthetic admin's authenticator secret are written to `E2E_OUT` (default: a `thudakkam-e2e` folder in the system temp directory). Keep that folder between runs: once the admin has enrolled, the test needs the saved secret. The script exits non-zero if any check fails.

If a run fails with `otp_rate_limited`, the per-phone send limit was reached by earlier runs — that is the limiter working. Clear the local cache as described in [DEVELOPMENT_SETUP.md](DEVELOPMENT_SETUP.md#6-troubleshooting).

## 6. Writing new tests

- Test the server-side rule, not only the screen: permissions, consent and state changes are enforced in backend services, and every new endpoint must declare its permissions (the URL-pattern audit fails otherwise).
- For anything private, assert what must *not* be returned (forbidden keys, other users' objects → 404).
- Add Malayalam strings with the English ones and run `scripts/check_i18n.py`.
- Keep the application runnable: CI must be green before a phase step is called done.
