# THUDAKKAM hosting guide: Hostinger + Supabase

Decision A-3 (PRODUCT_DECISIONS.md). This guide takes THUDAKKAM from nothing to live. **Nothing here has been executed yet**; every step that spends money or touches production needs the owner's go.

## 1. What runs where

| Part | Where | Address (example domain `thudakkam.in`) |
|---|---|---|
| Public website (`web/public_website`) | Hostinger Unlimited, Node.js app | `https://thudakkam.in` |
| Member portal, candidates and guardians (`web/individual_portal`) | Hostinger Unlimited, Node.js app | `https://app.thudakkam.in` |
| Broker dashboard (`web/broker_dashboard`) | Hostinger Unlimited, Node.js app | `https://broker.thudakkam.in` |
| Admin dashboard (`web/admin_dashboard`) | Hostinger Unlimited, Node.js app | `https://admin.thudakkam.in` |
| Django API, Celery worker and beat, Redis, Caddy (HTTPS) | Hostinger KVM 1 VPS, Docker (`deploy/api-server/`) | `https://api.thudakkam.in` |
| PostgreSQL database | Supabase Free, project `thudakkam`, Mumbai (`ap-south-1`) | Session pooler, TLS |
| Photos and ID documents | Supabase Storage, private buckets `profile-media` and `identity-documents`, S3 protocol | reached only by the API |
| Database backups | GitHub Actions, `.github/workflows/backup.yml` | encrypted, 14 days |

Browsers talk only to the web apps; the web apps' servers talk to the API. The mobile app talks to the API. Only the API talks to Supabase. Hostinger web hosting accepts no inbound WebSockets and runs no Python, which is why the API has its own small server.

## 2. Already done (2026-12-11)

- Supabase project `thudakkam` created on the Free plan in Mumbai.
- The `public` schema is closed to Supabase's Data API roles (`anon`, `authenticated`): only the API's database user can read member data. Supabase's security check reports no issues.
- Private buckets created: `profile-media` (JPEG, PNG, WebP) and `identity-documents` (those plus PDF), 10 MB per file.

## 3. Blockers before going live

1. **SMS provider (B-1).** Every sign-in sends an OTP (D-16), and the API refuses to start in production without a real SMS adapter. Choose a provider with Indian DLT registration; the adapter is then a small code change.
2. **Domain.** Needed for HTTPS and the addresses above.
3. Legal pages, privacy policy and an external security review are recommended before public launch (DEPLOYMENT_RUNBOOK §1).

## 4. Buy

- Hostinger **Unlimited** web hosting (website and the three web apps).
- Hostinger **KVM 1** VPS, Ubuntu 24.04, data centre in India if offered (API).
- A domain, if the Unlimited plan does not include one.

## 5. DNS (in Hostinger's DNS zone editor)

| Name | Type | Points to |
|---|---|---|
| `@` (`thudakkam.in`) | as hPanel sets for the website | Hostinger web hosting |
| `www`, `app`, `broker`, `admin` | as hPanel sets when you add each subdomain site | Hostinger web hosting |
| `api` | A | the VPS's IPv4 address |

## 6. API server (VPS)

1. In hPanel, open the VPS, set a strong root password and add your SSH key. Enable the firewall with only ports 22, 80 and 443 open.
2. Install Docker: `curl -fsSL https://get.docker.com | sh`.
3. `git clone https://github.com/brandvodigitalco-lgtm/thudakkam.git /opt/thudakkam` (use a read-only deploy key for the private repository), then `cd /opt/thudakkam/deploy/api-server`.
4. `cp env.example .env && chmod 600 .env`, then fill it in:
   - Supabase dashboard > **Connect** > **Session pooler**: copy the connection string into `DATABASE_URL`, add `?sslmode=require`. If you do not know the database password, reset it there first (Database > Settings).
   - Supabase dashboard > **Storage** > **S3 Configuration**: enable the S3 connection, create an access key, put it in `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`. The endpoint is `https://<project-ref>.storage.supabase.co/storage/v1/s3`.
   - Generate the Django secrets with the commands at the top of the file. Store `FIELD_ENCRYPTION_KEY` in your password manager: without it, ID documents and messages cannot be decrypted.
   - `TRUSTED_PROXY_IPS`: the outbound IP of your Hostinger web hosting (hPanel > Hosting > Details shows the server IP). See step 8 for how to confirm it.
5. `docker compose build`, then `docker compose run --rm migrate` (creates the tables in Supabase and loads reference data), then `docker compose up -d`.
6. Check: `curl https://api.<domain>/healthz` returns 200, and `docker compose ps` shows every service healthy. Caddy obtains the HTTPS certificate on the first request.
7. Create the first administrator: `docker compose exec backend python manage.py create_super_admin --phone +91… --email … --name …` (it asks for the password), then sign in at `https://admin.<domain>` and enrol the authenticator app.
8. Confirm visitor IPs: sign in on the portal once, then open the admin dashboard's audit log: your sign-in should show your own public IP, not Hostinger's. If it shows a Hostinger address, add that address (or range) to `TRUSTED_PROXY_IPS` and `docker compose restart caddy`. Rate limits depend on this.

**Updating:** `git pull && docker compose build && docker compose run --rm migrate && docker compose up -d`.
**Rolling back:** `git checkout <previous tag>` and repeat. Migrations are backwards-compatible within a release (DEPLOYMENT_RUNBOOK §6).

## 7. Web apps (Hostinger Unlimited)

Create **four** Node.js web apps in hPanel (Websites > Add website > Node.js app), one per address, each importing the GitHub repository `brandvodigitalco-lgtm/thudakkam`, branch `claude/gracious-cannon-097swg` (the default branch).

| Setting | Value |
|---|---|
| Framework | Other (custom) |
| Node.js version | 22.x |
| Root directory | `web` |
| Package manager | npm |
| Build command | `npm ci && npm run build --workspace=<app>` |
| Entry file | `<app>/server.mjs` |

`<app>` is `public_website`, `individual_portal`, `broker_dashboard` or `admin_dashboard`. The entry file runs the same server as `next start` and listens on the port Hostinger gives in `PORT`.

Environment variables (same for all four; hPanel > the app > Environment variables):

| Variable | Value |
|---|---|
| `NODE_ENV` | `production` |
| `BACKEND_URL` | `https://api.<domain>` |
| `PUBLIC_SITE_URL` | `https://<domain>` |
| `PORTAL_URL` | `https://app.<domain>` |
| `BROKER_URL` | `https://broker.<domain>` |

Never set `COOKIE_SECURE` or `ALLOW_LOCALHOST_URLS` here. A missing URL makes the app refuse to serve pages, rather than linking to localhost; the app's log names the missing variable. Then enable the free SSL certificate for each site in hPanel (Security > SSL) and turn on "Force HTTPS".

**Memory:** the plan has 3 GB RAM for all sites; each Next.js app uses roughly 150 to 300 MB. Check hPanel's resource usage after launch.

**Retire Vercel:** once `https://<domain>` works, delete the `thudakkam-website` Vercel project or remove its domain; Vercel's free plan is not meant for a business site.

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
| 60 database connections | the API uses at most 3 processes × 5 (`DB_POOL_MAX_SIZE`) |

Upgrading to Supabase Pro ($25/month) needs the owner's approval.

## 10. Troubleshooting

| Symptom | Likely cause |
|---|---|
| Web page shows an error, log says `… is not set` | a URL variable is missing in hPanel for that app |
| Sign-in fails with "service unavailable" | API down: `docker compose ps` / `logs backend` on the VPS |
| API container exits with `ImproperlyConfigured` | the message names the setting; most often the SMS provider (blocker B-1) or a weak secret |
| `api.<domain>` has no certificate | DNS `api` record not pointing at the VPS yet, or ports 80/443 closed |
| Everyone gets "too many attempts" together | visitor IPs not passed through: step 6.8 |
| Database connection errors under load | lower `DB_POOL_MAX_SIZE`, or check Supabase's connection count |
| Supabase project paused | no activity for 7 days: restore it in the dashboard; enable the backup job |
