# THUDAKKAM mobile app (Flutter)

Android and iOS app for **candidates and parents/guardians**. Broker accounts use the broker
website and admin accounts use the admin dashboard; the app politely refuses both and revokes
any session they open.

Phase 1 scope: first-launch language choice (English / മലയാളം), welcome, registration
(mobile OTP → details with 18+ and terms consent), sign-in (mobile OTP, plus password when the
account has one — D-16), and an account screen (details, preferred language, signed-in
devices, sign out of one or all devices). Email and password changes are done on the web
portal for now; the app says so and links to it.

## Requirements

- Flutter **3.50.x stable** (Dart 3.14). Material comes from the `material_ui` package.
- A running backend (see the repository README). No secrets are needed by the app.

## Run

```bash
cd mobile_app
flutter pub get          # also generates lib/l10n/generated/
flutter run              # Android emulator → backend at http://10.0.2.2:8000
```

On the iOS simulator the backend is on `localhost`:

```bash
flutter run --dart-define=API_BASE_URL=http://localhost:8000/api/v1/ \
  --dart-define=PUBLIC_SITE_URL=http://localhost:3000 \
  --dart-define=PORTAL_URL=http://localhost:3001
```

In development the backend prints OTP codes to its console (console SMS provider).

### Build-time settings (`--dart-define`)

| Name | Default (dev) | Purpose |
|---|---|---|
| `API_BASE_URL` | `http://10.0.2.2:8000/api/v1/` | Backend API. **Must be `https://` in release builds** — the app refuses to start otherwise. |
| `PUBLIC_SITE_URL` | `http://10.0.2.2:3000` | Terms and Privacy Policy pages |
| `PORTAL_URL` | `http://10.0.2.2:3001` | Web portal (email/password changes) |
| `BROKER_URL` | `http://10.0.2.2:3002` | Broker website |

## Test and analyse

```bash
flutter analyze
flutter test
```

Tests run the real `ApiClient`, repositories, view models and router against an in-memory
fake backend (`test/support/fake_backend.dart`) with synthetic data only.

## Architecture

```
lib/
├── main.dart                 bootstrap: loads the saved language, ProviderScope
├── app/                      app shell: config, providers (DI), router, theme
│   └── theme/brand_tokens.g.dart   generated from web/shared/brand/tokens.json
├── data/
│   ├── services/             ApiClient (dio), TokenStore (secure storage), LanguageStore
│   └── repositories/         AuthRepository — single source of truth for the session
├── domain/                   models (Me, DeviceSession, LoginOutcome…), phone helpers
├── l10n/                     app_en.arb, app_ml.arb (generated/ is git-ignored)
└── ui/
    ├── core/widgets.dart     shared widgets (page shell, banners, phone/OTP fields…)
    └── features/             onboarding, auth, account — screens + Riverpod view models
```

- **State:** Riverpod `Notifier`s act as view models; screens are thin `ConsumerWidget`s.
- **Navigation:** go_router; redirects are a pure function of session + language
  (`redirectFor` in `app/router.dart`), unit-tested.
- **Tokens:** stored only in the Android Keystore / iOS Keychain
  (`first_unlock_this_device`, never synced). Access tokens are refreshed once on a 401 with a
  single-flight lock, because refresh tokens rotate and a reused one revokes the session.
- **Offline at launch:** stored tokens are kept and a retry is offered; the user is not
  signed out by a network failure.
- **Accessibility:** 44 px+ touch targets, semantic headings, live-region banners, cards that
  keep items separately reachable by screen readers, layouts tested in Malayalam.

## Localisation

Add a key to both `lib/l10n/app_en.arb` and `lib/l10n/app_ml.arb`, then run `flutter pub get`
(or `flutter gen-l10n`). `python scripts/check_i18n.py` (repository root) checks key and
placeholder parity. Malayalam strings are drafts pending native-speaker review.

## Not yet included (planned)

- Push notifications (FCM/APNs) — needs a Firebase project and app registration; see the
  Phase 1 report.
- Store signing, app icons and final application/bundle IDs (`app.thudakkam.thudakkam` is a
  placeholder pending product-owner confirmation).
