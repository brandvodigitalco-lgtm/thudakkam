# THUDAKKAM — Product Decision Log

> Authoritative record of product-owner decisions. Decisions here **override** earlier defaults in the other documents.
> Approved decisions are not re-opened unless a technical conflict arises; any conflict is recorded under "Implementation interpretation" and flagged to the product owner once.

| Status key | Meaning |
|---|---|
| ✅ Approved | Product owner decision, binding |
| ⏳ Open | Not yet decided; plan default applies only where noted, and nothing irreversible is built on it |

## Summary

| ID | Topic | Status | Date |
|---|---|---|---|
| D-1 | Launch market and currency | ✅ Approved — India, INR, +91 | 2026-12-01 |
| D-2 | Final prices, limits, trials, premium at MVP | ⏳ Open (Phase 6) | |
| D-3 | Horoscope, nakshatra, sub-caste | ✅ Approved — optional from launch | 2026-12-01 |
| D-4 | Identity documents per country; selfie/liveness | ⏳ Open (Phase 2) | |
| D-5 | Parent-created profiles: draft before candidate acceptance? | ⏳ Open (Phase 3) | |
| D-6 | Payment provider(s), app-store billing strategy | ⏳ Open (Phase 6) | |
| D-7 | Broker exclusivity, contract duration, client transfer | ⏳ Open (Phase 4) | |
| D-8 | Hosting region / data residency | ⏳ Open (Phase 7; staging earlier) | |
| D-9 | Searchable vs after-interest vs after-mutual fields | ⏳ Open (Phase 2) | |
| D-10 | Profile matching rules | ✅ Approved — preference-driven, mutual | 2026-12-01 |
| D-11 | Contact sharing conditions | ⏳ Open (Phase 5) | |
| D-12 | Retention periods | ⏳ Open (Phase 2 / 5) | |
| D-13 | Broker reviews at launch | ⏳ Open (Phase 4) | |
| D-14 | Brand identity | ✅ Approved — **revised 2026-12-04: blue + gold from the supplied logo**, configurable | 2026-12-01, rev. 2026-12-04 |
| D-15 | Email at registration | ✅ Approved — mandatory and unique | 2026-12-01 |
| D-16 | Login authentication | ✅ Approved — mobile OTP primary; password optional | 2026-12-01 |
| A-1 | Structure additions: `backend/core/`, `web/shared/`, `.github/workflows/`, extra tables | ✅ Approved | 2026-12-04 |

---

## D-1 — Launch market and currency ✅

**Decision (2026-12-01)**
- Primary launch market: **India**. Primary currency: **INR**.
- Indian mobile number validation (**+91**).
- Mobile registration and OTP verification are mandatory.
- Email is mandatory at registration.
- Architecture must support UAE (AED), GCC and other international markets later **without major database changes**.

**Implementation**
- Phone numbers stored in E.164; validated with `phonenumbers`. Allowed registration countries come from `platform_settings.auth.allowed_phone_regions` = `["IN"]` at launch — adding `AE` etc. is a configuration change, not a migration.
- All money stored as `amount numeric(12,2)` + `currency char(3)`; plans carry `currency` and `market` (ISO country code). Launch plans are INR / `IN`; AED plans can be added by admin later.
- Users carry `country_of_residence` and `preferred_language`; tax fields on invoices are generic (`tax_type`, `tax_rate`, `tax_amount`, `tax_registration_number`) so GST now and VAT later need no schema change.
- Default locale/time zone for India: `en-IN` / `ml-IN`, `Asia/Kolkata` for display; storage remains UTC.

**Consequences / dependencies raised**
- **India SMS regulation:** commercial SMS (including OTP) requires TRAI **DLT** registration of the business entity, sender ID (header) and message templates with an Indian SMS provider. This takes calendar time and must start before staging testing with real phones. (Tracked in PROJECT_PLAN §8.)
- **Privacy law:** India's Digital Personal Data Protection Act and Rules apply to launch operations. Hosting in AWS `ap-south-1` (Mumbai) or `ap-south-2` (Hyderabad) is the natural default for D-8, still to be confirmed.
- **Payments:** India-capable providers (e.g. Razorpay, Cashfree, PayU, Stripe India) are the candidate set for D-6; GST invoicing applies.
- **Illustrative INR prices** from the PDF cover graphic (Individual Premium ₹299/month, ₹799/3 months, ₹1,499/year; broker plans ₹1,999–₹9,999/month) are used as **seed values only**; final prices remain D-2.

## D-3 — Horoscope, nakshatra and sub-caste ✅

**Decision (2026-12-01)**
- Horoscope, nakshatra and sub-caste are **optional** profile fields from launch; users may leave them blank.
- Never mandatory for registration, profile approval or matchmaking.
- Available as optional search and matchmaking filters.
- Users control visibility of these details.

**Implementation**
- New reference tables `nakshatras` (27), `rashis` (12), `sub_communities` (child of `communities`), all with `name_en` / `name_ml`, admin-editable.
- `horoscope_details` (1:1, row optional) — every column nullable. `personal_details.sub_community_id` nullable, plus nullable `sub_community_other` free text.
- Profile completeness, submission validation and admin approval **do not** consider religion, community, sub-community or horoscope fields.
- Visibility per field via `field_visibility` (default `members` for nakshatra/rashi, `private` for birth time/place); a user may set any of them to `private`.
- Partner-preference filters for nakshatra / rashi / sub-community are optional and **soft by default** (ranking signal only). A user may mark one as a hard filter; profiles that left the field blank are still included unless the user also turns off "include profiles that haven't specified this" (`include_unspecified`, default **true**) — so blank fields never silently exclude anyone.
- Horoscope compatibility (e.g. porutham calculation) is **not** in scope; only field-level filters.

## D-10 — Profile matching rules ✅

**Decision (2026-12-01)**
- Eligibility determined by customer preferences; **no hardcoded gender pairing or rigid matching rules**.
- Match according to explicitly selected partner preferences and eligibility criteria (age range, location, marital status and other selected preferences).
- **Both** candidates' preferences apply when determining mutual eligibility.
- Users can update preferences at any time.
- Admin may configure platform-level matching settings but must not override individual consent or preferences.

**Implementation**
- `partner_preferences.seeking_genders` (multi-select) is an explicit preference like any other. **Technical note:** without fixed pairing rules the system needs this preference to know whom to show; a profile is shown in discovery and recommendations only once the candidate has set it. It is not a religion/community/horoscope field and does not affect profile approval.
- **Mutual eligibility:** profile B is shown to A only if B satisfies all of A's hard preferences **and** A satisfies all of B's hard preferences. Age range, `seeking_genders`, marital status and location are hard when set; other preferences are hard only when the user marks them `must_have`.
- Interest sending re-checks mutual eligibility server-side; a user cannot send an interest to a profile they are not mutually eligible with through search parameter manipulation. (Broker and guardian suggestions follow the same rule.)
- Preference changes take effect immediately for search; cached `match_scores` are invalidated and recomputed asynchronously.
- Admin-configurable platform settings are limited to: ranking weights, recommendation freshness, daily recommendation count, minimum completeness for recommendations. They cannot add eligibility rules or include profiles a user's hard preferences exclude.
- Ranking signals remain explainable; scores are never presented as predicting marriage success.

## D-14 — Brand identity ✅ (revised 2026-12-04)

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

## D-15 — Email registration ✅

**Decision (2026-12-01)**
- Email is mandatory for every individual, parent/guardian and broker account; mobile number is also mandatory.
- Mobile OTP verification is compulsory before account activation.
- Validate email format; email addresses must be unique.
- Keep the system ready for email OTP verification later.

**Implementation**
- `users.email` `NOT NULL`, stored lower-cased, unique via case-insensitive unique index (excluding purged rows). `users.phone` `NOT NULL`, unique.
- Account is created only after a verified mobile OTP (`verification_token`); `users.phone_verified_at` is set at creation.
- `users.email_verified_at` nullable and `otp_verifications.channel` (`sms` | `email`) exist from Phase 1, so email OTP can be switched on via `platform_settings.auth.require_email_verification` without a migration.
- Admin/staff accounts follow the same rule.

## D-16 — Login authentication ✅

**Decision (2026-12-01)**
- Mobile number + OTP is the primary login method; OTP verification is mandatory for authentication.
- Password authentication optional and configurable.
- Secure session management, OTP expiration and rate limiting.

**Implementation interpretation** *(flagged once — technical reconciliation of "OTP mandatory" with "password optional")*
- Every login requires a valid mobile OTP. Password can therefore never replace OTP; when enabled it is an **additional** factor (OTP + password).
- `platform_settings.auth.password_mode` = `disabled` (default at launch) | `optional` (user may set a password, then it is required at their login after OTP) | `required_for_roles` (list of roles).
- Users created without a password have an unusable password hash.
- **Privileged admin roles:** OTP + TOTP authenticator (MFA) remain mandatory, as specified in the master prompt.
- Sessions: access JWT 10 min, refresh 14 days with rotation and reuse detection; per-device session list and revocation; admin idle timeout 30 min.
- OTP: 6 digits, HMAC-hashed, 5-minute expiry, max 5 attempts, single-use; send limits per phone, IP and device; resend cool-down 30 s.
- Account recovery after losing access to the phone number: support-assisted flow using the verified email plus identity re-check (Phase 2).
