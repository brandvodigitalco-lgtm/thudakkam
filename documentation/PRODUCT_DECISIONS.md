# THUDAKKAM — Product Decision Log

> Authoritative record of product-owner decisions. Decisions here **override** earlier defaults in the other documents.
> Approved decisions are not re-opened unless a technical conflict arises; any conflict is recorded under "Implementation interpretation" and flagged to the product owner once.
> The final clarifications of 2026-12-04 (D-1, D-3, D-10, D-14, D-15, D-16) are recorded below. Earlier wording is kept only where it is marked as superseded.

| Status key | Meaning |
|---|---|
| ✅ Approved | Product owner decision, binding |
| ⏳ Open | Not yet decided; plan default applies only where noted, and nothing irreversible is built on it |

## Summary

| ID | Topic | Status | Date |
|---|---|---|---|
| D-1 | Launch market and currency | ✅ Approved — India first, INR, +91 only; AED plans disabled until UAE launch | 2026-12-01, final 2026-12-04 |
| D-2 | Final prices, limits, trials, premium at MVP | ⏳ Open — Phase 6 built admin-configurable plans for members and brokers with **no real prices**: `individual_premium` and paid broker plans are seeded inactive with no price; development prices exist only in `seed_dev_data` and are flagged as placeholders. Limits are provisional (PHASE_4_REPORT P4D-2, PHASE_6_REPORT P6D-1 … P6D-12) | |
| D-3 | Horoscope, nakshatra, rashi, sub-community | ✅ Approved — optional; never affects completeness, submission or approval | 2026-12-01, final 2026-12-04 |
| D-4 | Identity documents per country; selfie/liveness | ⏳ Open — Phase 5 built **manual** review with private, encrypted storage and no provider; accepted types are a setting (PHASE_5_REPORT P5D-3) | |
| D-5 | Parent-created profiles: draft before candidate acceptance? | ⏳ Open (Phase 3) — not built; guardians invite existing candidate accounts. Phase 3 provisional choices P3D-1 … P3D-14 are listed in [PHASE_3_REPORT.md](PHASE_3_REPORT.md) §5 | |
| D-6 | Payment provider(s), app-store billing strategy | ⏳ Open — Phase 6 completed the provider-neutral interface (checkout, confirm, refund, signed webhooks) with a **sandbox adapter for development only**. No live provider; with `PAYMENT_PROVIDER` empty, checkout and refunds are refused as "not configured" (PHASE_6_REPORT §6) | |
| D-7 | Broker exclusivity, contract duration, client transfer | ⏳ Open — not built; Phase 4 allows one active broker per candidate as a provisional setting (PHASE_4_REPORT P4D-1) | |
| D-8 | Hosting region / data residency | ⏳ Open (Phase 7; staging earlier) | |
| D-9 | Searchable vs after-interest vs after-mutual fields | ⏳ Open (Phase 2) | |
| D-10 | Profile matching rules | ✅ Approved — preference-driven, mutual; no fixed gender pairing | 2026-12-01, final 2026-12-04 |
| D-11 | Contact sharing conditions | ⏳ Open — Phase 7 built candidate messaging after mutual acceptance **without** any contact sharing; members are reminded in the conversation to keep contact details private until they are sure (PHASE_7_REPORT §5) | |
| D-12 | Retention periods | ⏳ Open — Phase 5 keeps identity documents and deleted accounts' data until this is decided; purge commands exist but are off (PHASE_5_REPORT P5D-4, P5D-9). Phase 7 adds messages, notifications and delivery attempts, also kept with no purge until this is decided | |
| D-13 | Broker reviews at launch | ⏳ Open — not built in Phase 4 | |
| D-14 | Brand identity | ✅ Approved — **revised 2027-01-02: crimson and maroon from the owner's theme references, gold as accent**, configurable | 2026-12-01, rev. 2026-12-04, 2027-01-02 |
| D-15 | Email at registration | ✅ Approved — email and mobile mandatory and unique; mobile OTP activates | 2026-12-01, final 2026-12-04 |
| D-16 | Login authentication | ✅ Approved — **mandatory password + mandatory mobile OTP**; authenticator app for admins | 2026-12-01, **corrected 2026-12-04** |
| A-1 | Structure additions: `backend/core/`, `web/shared/`, `.github/workflows/`, extra tables | ✅ Approved | 2026-12-04 |
| A-2 | Phase order: admin and platform management built as Phase 5; matching and communication becomes Phase 5B | ✅ Product owner's Phase 5 prompt | 2026-12-05 |
| A-3 | Production hosting: keep the Django backend on a small VPS; Supabase Free for PostgreSQL and private file storage; web apps on Hostinger Unlimited (Node.js) | ⛔ Superseded by A-4 | 2026-12-11 |
| A-4 | Production runs on Hostinger Unlimited + Supabase Free only (no VPS); the backend is ported to Node.js on Hostinger with the same API, tables and security rules | ✅ Approved | 2026-12-11 |
| BAD | Backend-audit provisional choices (pause semantics; ending a connection notifies without a reason and allows a later fresh interest; compatibility from the viewer's own preferences only; recently viewed list private to the viewer, 50 entries; compare up to 3; appeals within 30 days, one per decision, decided by someone other than the original decision-maker; overturned rejections return to "changes required"; access review flags inactivity after 90 days; duplicate hints by date of birth, gender and name; recommendations 20 per day, minimum completeness 60 %, weights 40/20/15/15/10, reasons without a score) | ⏳ Need product-owner confirmation — [BACKEND_AUDIT.md](BACKEND_AUDIT.md) §4 | |
| P8D | Phase 8 provisional choices (data export as synchronous JSON with step-up OTP, 3 per day, excluding messages received and reports about the user; production refuses to start without a real SMS adapter and Redis; password-reset requests answer identically for unknown accounts, cooldowns and provider outages) | ⏳ Need product-owner confirmation — [PHASE_8_REPORT.md](PHASE_8_REPORT.md) §6 | |
| P7D | Phase 7 provisional choices (essential categories, default channels, SMS notifications off, polling instead of WebSocket, message limits, moderators do not read message text, no shortlist notifications, at-most-once sending, text only) | ⏳ Need product-owner confirmation — [PHASE_7_REPORT.md](PHASE_7_REPORT.md) §4 | |

---

## D-1 — Launch market and currency ✅

**Decision (2026-12-01; final clarification 2026-12-04)**
- India first. Primary currency **INR**.
- **+91 mobile numbers only** at launch. Allowed phone regions are configurable (`allowed_phone_regions`) so UAE/GCC can be added later.
- Prices are stored with **currency and market**.
- **INR plans active; AED plans disabled** until the UAE launch.
- Invoices use **generic tax fields**: GST now, VAT later.
- Architecture must support UAE (AED), GCC and other markets later **without major database changes**.

**Implementation**
- Phone numbers stored in E.164; validated with `phonenumbers`. Allowed countries come from `platform_settings.auth.allowed_phone_regions` = `["IN"]` (implemented, Phase 1). Adding `AE` is a configuration change, not a migration.
- All money stored as `amount numeric(12,2)` + `currency char(3)`. Every plan and plan price carries `currency` and `market` (ISO country code) and an `is_active` flag. Launch seed: INR / `IN` plans active; AED / `AE` plans may be created but stay `is_active = false` and are refused at checkout until enabled (Phase 6).
- Invoices carry `tax_type` (`GST`, later `VAT`), `tax_rate`, `tax_amount`, `tax_registration_number` (seller) and optional buyer tax number, so VAT needs no schema change (Phase 6).
- Users carry `country_of_residence` and `preferred_language`. Display time zone for India `Asia/Kolkata`; storage is UTC.

**Consequences / dependencies raised**
- **India SMS regulation:** commercial SMS (including OTP) requires TRAI **DLT** registration of the business entity, sender ID and message templates with an Indian SMS provider. This takes calendar time and must start before staging tests with real phones. (PROJECT_PLAN §8.)
- **Privacy law:** India's Digital Personal Data Protection Act and Rules apply. AWS `ap-south-1` (Mumbai) or `ap-south-2` (Hyderabad) is the natural default for D-8, still to be confirmed.
- **Payments:** India-capable providers (e.g. Razorpay, Cashfree, PayU, Stripe India) are the candidate set for D-6; GST invoicing applies.
- **Illustrative INR prices** from the PDF cover graphic (Individual Premium ₹299/month, ₹799/3 months, ₹1,499/year; broker plans ₹1,999–₹9,999/month) are **seed values only**; final prices remain D-2.

## D-3 — Horoscope, nakshatra, rashi and sub-community ✅

**Decision (2026-12-01; final clarification 2026-12-04)**
- Horoscope, nakshatra, rashi and sub-community are **optional**.
- They **must not affect** profile completeness, submission or approval.
- They are available as **optional search filters**.
- Profiles that leave them blank are **discoverable by default**.
- Users control the visibility of these fields.

**Implementation** (Phase 2)
- Reference tables `nakshatras` (27), `rashis` (12) and `sub_communities` (child of `communities`), all with `name_en` / `name_ml`, admin-editable.
- `horoscope_details` (1:1, row optional): every column nullable. `personal_details.sub_community_id` nullable, plus nullable `sub_community_other` free text.
- Profile completeness, submission validation and admin approval ignore religion, community, sub-community and horoscope fields.
- Visibility per field via `field_visibility` (default `members` for nakshatra/rashi/sub-community, `private` for birth time/place); the user may set any of them to `private` or back.
- Search filters on these fields are optional. When a searcher uses one, profiles with the field blank are **still included** by default (`include_unspecified = true`); the searcher may untick that for a single search. Blank fields never silently remove a profile from discovery.
- Horoscope compatibility (e.g. porutham) is **not** in scope; only field-level filters.

## D-10 — Profile matching rules ✅

**Decision (2026-12-01; final clarification 2026-12-04)**
- **No fixed gender pairing.** Eligibility comes from each customer's own preferences.
- **Both** candidates must satisfy each other's **required** preferences.
- A candidate must select **whom they are seeking** before appearing in discovery.
- Selecting it is **not** required for profile approval.
- Admins may configure **ranking**, but cannot override eligibility.
- Users can update preferences at any time.

**Implementation** (Phase 2)
- `partner_preferences.seeking_genders` (multi-select) is an explicit preference. Until it is set, the candidate's profile is not shown in discovery or recommendations, and the candidate is prompted to set it; approval does not check it.
- **Mutual eligibility:** profile B is shown to A only if B satisfies all of A's required preferences **and** A satisfies all of B's. `seeking_genders`, age range, marital status and location are required when set; other preferences are required only when the user marks them `must_have`.
- Sending an interest re-checks mutual eligibility on the server, so search-parameter manipulation cannot bypass it. Broker and guardian suggestions follow the same rule.
- Preference changes take effect immediately for search; cached `match_scores` are invalidated and recomputed asynchronously.
- Admin settings are limited to ranking weights, recommendation freshness, daily recommendation count and minimum completeness for recommendations. They cannot add eligibility rules or include profiles that a user's required preferences exclude.
- Ranking signals stay explainable; scores are never presented as predicting marriage success.

## D-14 — Brand identity ✅ (revised 2027-01-02)

**Revision (2027-01-02)** — The product owner supplied two matrimony theme references and asked for the site to follow them. The palette is now crimson `#C91B43` (buttons, links), maroon `#540C24` (headers, headings) and blush `#FADDE4` / `#FDF2F5` (backgrounds), with the logo's gold as accent. "Danger" moved to a burnt orange `#AD3A00` so it stays apart from the crimson. The logo is unchanged; on light backgrounds its mark is shown in the light version on a maroon tile. Values: `web/shared/brand/tokens.json`. The blue palette below is superseded.

**Revision (2026-12-04)** — The product owner supplied the THUDAKKAM logo (`documentation/brand/`), which is **royal blue / navy and gold**, not purple. Decision: **use the logo's blue and gold as the brand palette**; deep purple is dropped.
- Primary: navy `#072A63`, brand blue `#124E8B`, light blue `#3876A9` (logo gradient `#3876A9 → #072A63`).
- Accent: gold gradient `#EED790 → #BD862A`; antique gold `#BD862A` for large text/icons only (3.2 : 1 on white).
- Logo: the supplied primary lockup; horizontal, monogram-only, reversed and single-colour variants are derived as placeholders until the designer supplies finals.
- Configurability requirements below are unchanged.

*Original decision (2026-12-01), superseded on colours:*

**Decision (2026-12-01)**
- Use the provisional identity from the PDF: **Deep Purple and Gold**, provisional THUDAKKAM logo and visual identity, until final brand approval.
- Colours, typography, logos and brand elements must be configurable and globally updatable.

**Implementation**
- Single source of truth: `web/shared/brand/tokens.json` (colours, typography, radii, spacing, shadows) and `web/shared/brand/assets/` (logo variants, favicon, app icon sources).
- Tokens feed the Tailwind preset (CSS variables) for all four web apps and are generated into `mobile_app/lib/app/theme/brand_tokens.g.dart` by a script (`scripts/generate-brand-tokens`) so web and mobile never diverge. Changing the brand = edit tokens/assets, regenerate, rebuild.
- Runtime-editable items (logo URL for emails, support contact, social links) live in `platform_settings.brand`.

## D-15 — Email and mobile at registration ✅

**Decision (2026-12-01; final clarification 2026-12-04)**
- Email **and** mobile number are mandatory for every account (individual, parent/guardian, broker, staff) and both are **unique**.
- Email uniqueness is **case-insensitive**.
- Account activation requires **mobile OTP** verification.
- Email OTP verification can be **enabled later by configuration**.

**Implementation** (Phase 1, implemented)
- `users.email` `NOT NULL`, stored lower-cased, unique through a case-insensitive unique index (excluding purged rows). `users.phone` `NOT NULL`, unique.
- The account is created only after a verified registration OTP (`verification_token`); `users.phone_verified_at` is set at creation.
- `users.email_verified_at` (nullable) and `otp_verifications.channel` (`sms` | `email`) exist, so email OTP is switched on with `platform_settings.auth.require_email_verification` without a migration. The email channel is already used for account recovery (D-16).

## D-16 — Login authentication ✅ (corrected 2026-12-04)

**Decision (final, 2026-12-04 — replaces the 2026-12-01 "password optional" wording)**
- **Password and mobile OTP are both mandatory.**
- **Registration:** every user creates a password and gives a valid email and mobile number; the mobile OTP is verified before the account is activated.
- **Login:** registered mobile number **or** email + password, **and** a mobile OTP on **every** login. There is no password-only and no OTP-only login.
- **Administrators** also use an authenticator app (TOTP).
- Secure password hashing, OTP expiry, rate limiting and account recovery are required.

**Implementation** (Phase 1, implemented 2026-12-04)
- **Sign-in is two steps.** `POST /auth/login/ {identifier, password}` checks the password first; only then does the server send an OTP to the registered mobile and return a short-lived signed `challenge` (10 min, bound to the current password hash, so it stops working if the password changes). `POST /auth/login/verify/ {challenge, code}` completes sign-in. Sending the SMS only after a correct password stops strangers triggering SMS to a number.
- Unknown identifiers, wrong passwords and accounts without a password all get the same `credentials_invalid` error; no SMS is sent.
- Login OTPs cannot be requested through `send-otp`.
- **Administrators:** after password + OTP, a TOTP code (enrolled at first sign-in, with recovery codes). Admin accounts cannot sign in to the mobile app.
- **Passwords:** Argon2id hashing; minimum 10 characters plus Django's common-password, numeric and similarity checks. Changing the password needs the current password and a step-up OTP, and signs out the user's other devices.
- **OTP:** 6 digits, HMAC-hashed, 5-minute expiry, single-use, max 5 attempts, 30-s resend cool-down, send limits per number and IP. Wrong passwords and wrong codes both count towards a temporary lockout.
- **Sessions:** access JWT 10 min, refresh 14 days with rotation and reuse detection; per-device session list and revocation.

**Implementation interpretation** *(flagged once)*
- **Account recovery** ("forgot password") needs **two** codes: one sent by SMS to the registered mobile and one sent to the registered email, plus a new password. A phone-only reset would let anyone holding the phone take over the account. Recovery signs out every device; the next sign-in still needs the new password and a mobile OTP. The request response looks the same whether or not an account matches.
- Losing access to the **mobile number itself** cannot be self-served (every login needs it). A support-assisted number change with identity re-check is proposed for Phase 2 and needs your approval then.
- The retired `auth.password_mode` / `auth.password_required_roles` settings were removed by migration `core/0003`.

## A-4 — Hostinger Unlimited and Supabase only ✅ (2026-12-11)

The owner turned down the VPS on cost and said only Hostinger Unlimited and Supabase will be used.
Hostinger web hosting runs Node.js but not Python, so the Django backend is ported to a Node.js API
(`api/`). The API paths, tables and security rules stay the same, and Supabase stays database and
private storage only. Redis is replaced by Postgres, Celery by Hostinger cron, and live updates by
polling. Plan and progress: [NODE_API_PORT.md](NODE_API_PORT.md). The VPS parts of A-3
(`deploy/api-server/`) are kept until the port is finished and then removed.

## A-3 — Production hosting ⛔ superseded by A-4 (2026-12-11)

**Decision:** option A of the Phase 1 launch audit. The owner first chose option B (rebuild on Supabase Auth and RLS), reviewed the options again and chose A the same day.

- **Web apps** (public site, portal, broker, admin) run as Node.js apps on Hostinger Unlimited. Hostinger's web plans run Node.js but not Python, and accept no inbound WebSockets.
- **Django API**, Redis and Celery run on one small VPS (Hostinger KVM 1 proposed, about Rs 599/month on a 24-month term). The owner buys it.
- **Supabase Free** provides the managed PostgreSQL database (Session pooler, TLS) and private Storage buckets through its S3-compatible endpoint (`AWS_S3_ENDPOINT_URL`). Supabase Auth and RLS are not used: sign-in stays as built (D-16) and access control stays in the API.
- Messaging keeps polling. Supabase Free has no backups, so a nightly encrypted export is part of deployment.
- **Still open:** React Native + Expo replacing the Flutter app (requested by the owner, to be confirmed), SMS provider and DLT registration (OD-1), domain name.
