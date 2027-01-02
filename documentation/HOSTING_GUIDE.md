# THUDAKKAM hosting guide: Hostinger + Supabase

Decision A-4 (PRODUCT_DECISIONS.md). This guide takes THUDAKKAM from nothing to live. **Nothing here has been executed yet**; every step that spends money or touches production needs the owner's go.

## 1. What runs where

Decision A-4 (2026-12-11): only Hostinger Unlimited and Supabase Free, no VPS. The Django backend was ported to a Node.js API (`api/`) with the same `/api/v1/` addresses, so the web apps and the Android app did not change.

| Part | Where | Address (example domain `thudakkam.in`) |
|---|---|---|
| Public website (`web/public_website`) | Hostinger Unlimited, Node.js web app | `https://thudakkam.in` |
| Member portal, candidates and guardians (`web/individual_portal`) | Hostinger Unlimited, Node.js web app | `https://app.thudakkam.in` |
| Broker dashboard (`web/broker_dashboard`) | Hostinger Unlimited, Node.js web app | `https://broker.thudakkam.in` |
| Admin dashboard (`web/admin_dashboard`) | Hostinger Unlimited, Node.js web app | `https://admin.thudakkam.in` |
| API (`api/`, Node.js, Fastify) | Hostinger Unlimited, Node.js web app | `https://api.thudakkam.in` |
| Scheduled jobs (`api/dist/jobs.js`) | Hostinger cron (hPanel > Advanced > Cron Jobs) | every minute and daily |
| PostgreSQL database | Supabase Free, project `thudakkam`, Mumbai (`ap-south-1`) | Session pooler, TLS |
| Photos and ID documents | Supabase Storage, private buckets `profile-media` and `identity-documents`, S3 protocol | reached only by the API |
| Database backups | GitHub Actions, `.github/workflows/backup.yml` | encrypted, 14 days |

Browsers talk only to the web apps; the web apps' servers talk to the API. The Android app talks to the API. Only the API talks to Supabase, as the database owner, and checks every permission itself (Supabase's Data API is closed). Messages update by polling because Hostinger web hosting accepts no inbound WebSockets. Each Node.js app counts as one website of the plan.

## 2. Already done (2026-12-11)

- Supabase project `thudakkam` created on the Free plan in Mumbai.
- The `public` schema is closed to Supabase's Data API roles (`anon`, `authenticated`): only the API's database user can read member data. Supabase's security check reports no issues.
- Private buckets created: `profile-media` (JPEG, PNG, WebP) and `identity-documents` (those plus PDF), 10 MB per file.

## 3. Blockers before going live

1. **SMS provider (B-1).** Every sign-in sends an OTP (D-16), and the API refuses to start in production without a real SMS adapter. Choose a provider with Indian DLT registration; the adapter is then a small code change.
2. **Domain.** Needed for HTTPS and the addresses above.
3. Legal pages, privacy policy and an external security review are recommended before public launch (DEPLOYMENT_RUNBOOK §1).

## 4. Buy

- Hostinger **Unlimited** web hosting. Nothing else is needed.
- A domain, if the plan does not include one.

## 5. DNS

Each address is added in hPanel as its own website (Websites > Add website > Web App), and hPanel creates its DNS records. Nothing points anywhere else.

## 6. API (Hostinger Node.js web app)

1. **Supabase details** (the owner does this; Claude never sees passwords):
   - Supabase dashboard > **Connect** > **Session pooler**: copy the connection string, add `?sslmode=require`. Reset the database password first if you do not know it.
   - Supabase dashboard > **Storage** > **S3 Configuration**: enable the S3 connection and create an access key. The endpoint is `https://<project-ref>.storage.supabase.co/storage/v1/s3`.
2. **Secrets.** Generate each with `openssl rand -base64 48` (any computer). `FIELD_ENCRYPTION_KEY` must be a Fernet key: `python3 -c "import base64,os;print(base64.urlsafe_b64encode(os.urandom(32)).decode())"`. Keep `FIELD_ENCRYPTION_KEY` in your password manager: without it, messages and authenticator secrets cannot be decrypted.
3. In hPanel: Websites > Add website > **Web App**. The setup screen does not take a subdomain: choose **Use temporary domain**, pick the India server (next to Supabase in Mumbai), then connect `api.<domain>` from the app's Domains page. Import the GitHub repository `brandvodigitalco-lgtm/thudakkam` (branch `claude/project-thread-1h1ryz` until PR 15 merges).

   | Setting | Value |
   |---|---|
   | Framework | Other |
   | Node.js version | 22.x |
   | Root directory | `api` |
   | Package manager | npm |
   | Build command | None (hPanel only offers a list here; `npm install` runs the `prepare` script, which compiles to `dist/`) |
   | Entry file | `dist/server.js` |

4. Environment variables for the API app:

   | Variable | Value |
   |---|---|
   | `NODE_ENV` | `production` |
   | `MIGRATE_ON_START` | `true` (applies new database migrations at start, before taking requests) |
   | `DATABASE_URL` | Session pooler string with `?sslmode=require` |
   | `DB_POOL_MAX` | `5` |
   | `SECRET_KEY`, `JWT_SIGNING_KEY`, `OTP_HMAC_KEY` | three different random values (step 2) |
   | `FIELD_ENCRYPTION_KEY` | the Fernet key (step 2) |
   | `NUM_PROXIES` | `1` (Hostinger's proxy; rate limits use the visitor's IP) |
   | `PORTAL_URL` | `https://app.<domain>` |
   | `S3_ENDPOINT_URL`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | from step 1 |
   | `EMAIL_HOST`, `EMAIL_PORT`, `EMAIL_HOST_USER`, `EMAIL_HOST_PASSWORD`, `DEFAULT_FROM_EMAIL` | a Hostinger mailbox (included in the plan), e.g. `smtp.hostinger.com`, `465`, `no-reply@<domain>` |
   | `SMS_PROVIDER` | `whatsapp` (Meta WhatsApp Cloud API). Until WhatsApp is set up, `disabled` lets the API start, but every code request fails (503), so nobody can sign up or sign in. |
   | `OTP_CHANNEL` | Leave unset (codes to the mobile). Set `email` as a stop-gap before WhatsApp is ready: sign-up, sign-in, step-up and reset codes go to the member's email, and mobile numbers stay unverified until the member's first sign-in with a phone code. |
   | `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID` | from Meta's WhatsApp Manager (a permanent system-user token) |
   | `WHATSAPP_OTP_TEMPLATE` | the approved authentication template's name |
   | `WHATSAPP_TEMPLATE_LANGUAGES` | the template's approved languages, e.g. `en,ml` |
   | `WHATSAPP_MESSAGE_TEMPLATE` | optional: an approved utility template with one variable, for invitations and notices by phone |
   | `PUSH_PROVIDER` | `noop` until a push provider is chosen |

   Leave `PAYMENT_PROVIDER` and `PAYMENTS_ALLOW_SANDBOX` unset: no real payment provider is chosen yet (D-6), so plans can be shown but not bought. The API refuses to start in production if a required value is missing or unsafe (sandbox payments, no TLS to the database, no private storage, console SMS); the log names the value.
5. Deploy, then open `https://api.<domain>/api/v1/auth/config/`: it should answer with JSON. The first start creates the tables in Supabase and loads the reference data.
6. **Env file for cron.** Cron jobs do not get the app's environment variables. In File Manager, create `/home/<user>/thudakkam-secrets/api.env` (outside `public_html` and the app folder, which deploys overwrite) with the same lines as step 4 (`NAME=value`, one per line), and set its permissions to 600.
7. **Cron jobs** (hPanel > Advanced > Cron Jobs > Custom). Hostinger shows the app's folder on the Web App's page; use that path for `<app>`:

   | Schedule | Command |
   |---|---|
   | every minute | `node --env-file=/home/<user>/thudakkam-secrets/api.env <app>/dist/jobs.js every-minute` |
   | daily, 21:00 UTC (02:30 India) | `node --env-file=/home/<user>/thudakkam-secrets/api.env <app>/dist/jobs.js daily` |

   If the cron output says `node: command not found`, use the full path of the Node.js 22 binary that Hostinger shows for the Web App (to be confirmed during setup).

   The every-minute job sends queued SMS/email, publishes announcements, expires stale orders and interests, ends finished plans, sends renewal reminders and lifts expired restrictions. Each run stops after 50 seconds and is safe to run late or twice.
8. **First administrator.** Create `/home/<user>/thudakkam-secrets/admin.env` with `ADMIN_PHONE=+91…`, `ADMIN_EMAIL=…`, `ADMIN_NAME=…`, `ADMIN_PASSWORD=…` (at least 10 characters). Add a one-off cron job with the command `node --env-file=/home/<user>/thudakkam-secrets/api.env --env-file=/home/<user>/thudakkam-secrets/admin.env <app>/dist/tools/createSuperAdmin.js`, wait one minute, check the cron output says "Super admin created", then **delete the cron job and `admin.env`**. Sign in at `https://admin.<domain>` with the password and mobile OTP and enrol the authenticator app.
9. **Confirm visitor IPs.** Sign in on the portal once, then open the admin dashboard's audit log: your sign-in should show your own public IP. If it shows a Hostinger address, `NUM_PROXIES` is wrong; rate limits depend on it.

**Updating:** push to the default branch; Hostinger rebuilds and restarts each app, and the API applies new migrations at start.
**Rolling back:** Hostinger keeps the two previous successful builds; redeploy one from the Web App's deployments page. Migrations only add things within a release (DEPLOYMENT_RUNBOOK §6), so the previous build still works with the newer database.

## 7. Web apps (Hostinger Unlimited)

Create **four** more Web Apps the same way (temporary domain, India server, then connect the address), one per address, each importing the same repository and branch.

| Setting | Value |
|---|---|
| Framework | Other |
| Node.js version | 22.x |
| Root directory | `web` |
| Package manager | npm |
| Build command | None (`npm install` runs the workspace's `prepare` script, which builds the app named in `THUDAKKAM_APP`) |
| Entry file | `<app>/server.mjs` |

`<app>` is `public_website`, `individual_portal`, `broker_dashboard` or `admin_dashboard`. The entry file runs the same server as `next start` and listens on the port Hostinger gives in `PORT`.

Environment variables (same for all four, except `THUDAKKAM_APP`):

| Variable | Value |
|---|---|
| `THUDAKKAM_APP` | `<app>` (which app this site builds and serves) |
| `NODE_ENV` | `production` |
| `BACKEND_URL` | `https://api.<domain>` |
| `PUBLIC_SITE_URL` | `https://<domain>` |
| `PORTAL_URL` | `https://app.<domain>` |
| `BROKER_URL` | `https://broker.<domain>` |

Never set `COOKIE_SECURE` or `ALLOW_LOCALHOST_URLS` here. A missing URL makes the app refuse to serve pages, rather than linking to localhost; the app's log names the missing variable. Then enable the free SSL certificate for each site (Security > SSL) and turn on "Force HTTPS".

**Memory and processes:** the plan has 3 GB RAM and 120 processes for all sites; each Next.js app uses roughly 150 to 300 MB and the API about 100 MB. Check hPanel's resource usage after launch.

**Keeping the apps awake:** Hostinger stops a Node app that nobody has used for a while, and the next visitor then waits 3 to 4 seconds. While any web app is running, `web/shared/scripts/keep-awake.mjs` visits the public site, portal, broker app and API every 4 minutes. It needs the URLs above and does nothing outside Hostinger. The admin dashboard is left to sleep.

**Retire Vercel:** once `https://<domain>` works, delete the `thudakkam-website` Vercel project or remove its domain.

## 8. Backups and restore

- Add two repository secrets on GitHub (Settings > Secrets and variables > Actions): `BACKUP_DATABASE_URL` (the Session pooler string) and `BACKUP_PASSPHRASE` (a long random passphrase, also kept in your password manager). The nightly job then dumps the database at 02:00 India time, encrypts it and keeps it for 14 days. It also keeps the Free project from pausing.
- **Restore** (into a new or empty database): download the artifact, then
  `gpg --decrypt thudakkam-<stamp>.dump.gpg > thudakkam.dump` and
  `pg_restore --no-owner --no-privileges --dbname "<target connection string>" thudakkam.dump`.
  Practise this once before launch on a second Supabase project.
- Photos in Supabase Storage are **not** in this backup. Export them occasionally with any S3 tool (for example `rclone`) using the same S3 key.

## 9. Free-plan limits to watch (monthly)

| Limit (Supabase Free) | Where to see it |
|---|---|
| 500 MB database | Supabase > Reports > Database |
| 1 GB file storage, 5 GB egress | Supabase > Usage |
| 60 database connections | the API app uses `DB_POOL_MAX` (5), each cron run one more |

Upgrading to Supabase Pro ($25/month) needs the owner's approval.

## 10. Troubleshooting

| Symptom | Likely cause |
|---|---|
| Web page shows an error, log says `… is not set` | a URL variable is missing in hPanel for that app |
| Sign-in fails with "service unavailable" | API app not running: open its build and runtime logs in hPanel |
| API stops at start with a message about a setting | the message names it; most often the SMS provider (blocker 1) |
| `Migration … failed` in the API log | the database change was rolled back; the previous build still works, redeploy it and report the message |
| SMS or email arrive late | the every-minute cron job is not running or its env file path is wrong (check the cron output) |
| Everyone gets "too many attempts" together | visitor IPs not passed through: step 6.9 |
| Database connection errors under load | lower `DB_POOL_MAX`, or check Supabase's connection count |
| Supabase project paused | no activity for 7 days: restore it in the dashboard; enable the backup job |
