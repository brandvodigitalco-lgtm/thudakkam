# THUDAKKAM — Development Setup

> Synthetic data only. Never copy production personal data to a development machine, and never commit `.env` or any secret.

There are two ways to run the platform locally: everything in Docker, or each part directly on your machine. Both use the same `.env` file.

## 1. Requirements

| Part | Version |
|---|---|
| Docker + Docker Compose | Any recent version (only for the Docker route) |
| Python | 3.12 or newer, plus `gettext` (for `compilemessages`) |
| PostgreSQL | 16 |
| Redis | 7 |
| Node.js | 22 LTS (20.18 or newer works); npm 10 or newer |
| Flutter | 3.50.x stable (Dart 3.14) — only for the mobile app |

## 2. Configure `.env`

```bash
cp .env.example .env
```

Fill in every `change-me` value. Generate them locally:

```bash
python -c "import secrets; print(secrets.token_urlsafe(50))"
```

```bash
python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
```

Use the first command for `DJANGO_SECRET_KEY`, `OTP_HMAC_KEY` and `JWT_SIGNING_KEY` (a different value for each), and the second for `FIELD_ENCRYPTION_KEY`. The backend refuses to start if a required key is missing.

Settings worth knowing about:

| Setting | Local value | Notes |
|---|---|---|
| `ENVIRONMENT` | `development` | The console SMS provider and `seed_dev_data` refuse to run unless this is `development` or `test`. |
| `SMS_PROVIDER` | `console` | Nothing is sent. Since Phase 7 the log records only that an SMS was handled (never the text or code); in development the API response carries the code as `dev_code`. |
| `API_DOCS_PUBLIC` | `true` | Swagger UI at `/api/v1/docs/`. When `false`, only administrators who have completed MFA can open it. |
| `NUM_PROXIES` | `1` when the web apps run in front of the backend, else `0` | How many proxies' `X-Forwarded-For` entries to trust for client IPs (rate limits, audit logs). |
| `CELERY_TASK_ALWAYS_EAGER` | `true` if you run without a Celery worker | Tasks (emails, notifications) then run inline. |
| `COOKIE_SECURE` | unset | Set to `false` only to run a *production build* of the web apps over plain http on localhost. |

## 3. Docker route

```bash
docker compose up -d
```

This starts PostgreSQL, Redis, Mailpit, the backend (it runs migrations and `seed_reference_data` on start), a Celery worker and Celery beat. Add the four web apps with:

```bash
docker compose --profile web up -d
```

Create synthetic users for every role, with a synthetic password of your choice (every account needs one, D-16):

```bash
docker compose exec -e DEV_SEED_PASSWORD='choose-a-synthetic-password' backend python manage.py seed_dev_data
```

Without `DEV_SEED_PASSWORD` the command generates a random password and prints it once. OTP codes are not written to the log (Phase 7). With `ENVIRONMENT=development` and the console SMS provider, the sign-in, registration and password-reset responses carry them as `dev_code` / `dev_codes`; read them in the browser's network panel.

Ports: web apps 3000–3003, backend 8000, Mailpit UI 8025, Postgres 5432, Redis 6379.

## 4. Running each part directly

### 4.1 Backend

Start PostgreSQL 16 and Redis 7 yourself (or only those two with `docker compose up -d postgres redis mailpit`). Then:

```bash
python3 -m venv .venv && source .venv/bin/activate
```

```bash
pip install -r backend/requirements/dev.txt
```

The backend reads settings from the environment, not from the file, so export `.env` into the shell first:

```bash
set -a; source .env; set +a
```

```bash
cd backend && python manage.py migrate && python manage.py compilemessages
```

```bash
python manage.py seed_reference_data && DEV_SEED_PASSWORD='choose-a-synthetic-password' python manage.py seed_dev_data
```

```bash
python manage.py runserver 8000
```

`runserver` serves the REST API. WebSockets (later phases) need the ASGI server used in Docker: `daphne -b 0.0.0.0 -p 8000 config.asgi:application`.

Run a Celery worker in another shell if `CELERY_TASK_ALWAYS_EAGER` is not `true`:

```bash
celery -A config worker -l info
```

### 4.2 Synthetic users

`seed_dev_data` creates these accounts. All phone numbers are unassigned test numbers. Sign in with the mobile number **or** the email and the seed password, then enter the OTP from the `dev_code` field of the API response (development only; codes are not logged). Re-running the command with `DEV_SEED_PASSWORD` resets every seeded account to that password.

| Phone | Email | Role | Signs in at |
|---|---|---|---|
| +91 90000 00001 | candidate.one@example.test | Candidate | Portal (3001), mobile app |
| +91 90000 00002 | candidate.two@example.test | Candidate | Portal, mobile app |
| +91 90000 00003 | guardian@example.test | Guardian | Portal, mobile app |
| +91 90000 00004 | broker@example.test | Broker owner | Broker dashboard (3002) |
| +91 90000 00005 | moderator@example.test | Moderator | Admin dashboard (3003) |
| +91 90000 00006 | verifier@example.test | Verification officer | Admin dashboard |
| +91 90000 00007 | finance@example.test | Finance admin | Admin dashboard |
| +91 90000 00008 | support@example.test | Support admin | Admin dashboard |
| +91 90000 00009 | superadmin@example.test | Super admin | Admin dashboard |

Forgot-password codes go to the phone (`dev_codes` in the development response) and to the email address (Mailpit at http://localhost:8025 with Docker; the console with `EMAIL_BACKEND=django.core.mail.backends.console.EmailBackend`).

Administrators must enrol an authenticator app (TOTP) at their first sign-in. Any TOTP app works; for local testing you can also compute codes from the shown secret with `pyotp`.

To create a real first super admin in a new environment (no default credentials exist). The command asks for the password twice and checks it against the password policy:

```bash
python manage.py create_super_admin --phone +91XXXXXXXXXX --email you@example.com --name "Full Name"
```

For unattended setup, put the password in an environment variable and pass its **name** (the password itself never appears on the command line): `--password-env SUPER_ADMIN_PASSWORD`.

### 4.3 Web apps

```bash
cd web && npm ci
```

Start one app in development mode (from `web/`):

```bash
npm run dev:portal
```

The other scripts are `dev:public` (port 3000), `dev:broker` (3002) and `dev:admin` (3003); the portal is 3001. Each app needs `BACKEND_URL` (default `http://localhost:8000`). The browser only talks to its own app; the app's server routes (the BFF) call the backend and keep tokens in HttpOnly cookies.

Production build of all four apps:

```bash
npm run build
```

To run a production build on plain-http localhost, start each app with `NODE_ENV=production COOKIE_SECURE=false npx next start -p <port>` from its folder. Without `COOKIE_SECURE=false` the apps set `Secure` `__Host-` cookies, which browsers only accept over https.

If the backend listens on `127.0.0.1` only (for example `runserver 127.0.0.1:8000`), also set `BACKEND_URL=http://127.0.0.1:8000`: Node resolves `localhost` to the IPv6 address `::1` first, and the apps then cannot reach the backend. After rebuilding, stop the old servers completely (`next start` leaves a child process named `next-server`); otherwise the old server keeps the port and serves the previous build.

Local load test (local stack only; it refuses any other host — DEPLOYMENT_RUNBOOK §9):

```bash
DEV_SEED_PASSWORD='choose-a-synthetic-password' python tests/load/local_load_test.py --workers 16 --requests 2000
```

### 4.4 Mobile app

See [mobile_app/README.md](../mobile_app/README.md). In short:

```bash
cd mobile_app && flutter pub get && flutter run
```

The Android emulator reaches the backend at `http://10.0.2.2:8000` (the default). For the iOS simulator pass `--dart-define=API_BASE_URL=http://localhost:8000/api/v1/`. Release builds refuse a non-https API URL.

## 5. Generated files

| Generated | Source | Command |
|---|---|---|
| `web/shared/styles/tokens.css`, `mobile_app/lib/app/theme/brand_tokens.g.dart` | `web/shared/brand/tokens.json` | `python scripts/generate_brand_tokens.py` (CI runs it with `--check`, which also checks WCAG contrast) |
| `backend/locale/*/LC_MESSAGES/django.mo` | `.po` files | `python manage.py compilemessages` |
| `mobile_app/lib/l10n/generated/` (git-ignored) | `lib/l10n/app_en.arb`, `app_ml.arb` | `flutter gen-l10n` (also runs on `flutter pub get`) |

After adding a translation key anywhere, run `python scripts/check_i18n.py` from the repository root; it checks that English and Malayalam have the same keys and placeholders in the backend, web and mobile.

## 6. Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `otp_rate_limited` after repeated local sign-ins | Correct behaviour (3 sends per 10 minutes per phone; registration, sign-in, step-up and recovery codes all count). Wait, or clear the local cache: `python manage.py shell -c "from django.core.cache import cache; cache.clear()"`. Never do this in production. |
| Signed out straight after signing in on a production build over http | `Secure` cookies were rejected. Set `COOKIE_SECURE=false` locally (never in staging/production). |
| Web app returns 403 on every form | The CSRF check failed: the request did not come from the app's own origin, or cookies are blocked. |
| Backend refuses to start with "required" in the error | A key is missing from the environment. Did you `set -a; source .env; set +a`? |
| `The mobile number or email, or the password, is incorrect.` for a seeded user | The seeded accounts use the password from the last `seed_dev_data` run. Re-run it with `DEV_SEED_PASSWORD` to set a known one. Accounts created before passwords became mandatory must use "Forgot your password?" first. |
