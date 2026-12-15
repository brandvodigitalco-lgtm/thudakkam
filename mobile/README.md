# Thudakkam Android and iOS app (Expo)

React Native + Expo SDK 58, Expo Router, TypeScript. It talks to the same Django API as the website
(`/api/v1/`), so one account works everywhere. It replaces the Flutter app in `../mobile_app`, which
will be retired once this app covers the same ground.

## What works today (part 1)

- Language choice (English / Malayalam), stored on the phone and sent as `Accept-Language`.
- Registration: mobile number → SMS code → details (Myself or Parent/guardian), 18+ and terms.
  Brokers sign up on the website.
- Sign-in: mobile number or email + password → SMS code (decision D-16). Admin accounts are sent
  to the admin dashboard (they need an authenticator).
- Password reset with the SMS code and the email code.
- Account: name, language, signed-in devices (sign out one or all), sign out.
- Light and dark themes from the shared brand tokens; text shared with the website
  (`../web/shared/i18n`), app-only text in `src/i18n/mobile.*.json`.

Profile, photos, search, interests, messages, family tools, privacy, notifications and account
deletion come next. Until then the home screen links to the website.

## Security

- Tokens are kept only in the Android Keystore / iOS Keychain (`expo-secure-store`), never in plain
  storage. An expired access token is refreshed once; if that fails the app signs out.
- The app holds no secrets. `EXPO_PUBLIC_*` values are compiled into the app and must only be
  public URLs. Release builds refuse a non-https API URL.
- Every permission check happens on the server; the app only hides screens it cannot use.

## Run it

```bash
npm ci
npm run typecheck && npm run lint && npm test
npx expo start            # needs a development build (expo-dev-client), not Expo Go
```

The default API address is `http://10.0.2.2:8000/api/v1/` (the Android emulator's view of your
computer). Point it elsewhere with `EXPO_PUBLIC_API_BASE_URL`.

## Builds (EAS)

`eas.json` has three profiles: `development`, `preview` (an APK to install on test phones) and
`production` (the Play Store bundle). Replace `REPLACE-WITH-DOMAIN` once the domain is bought.

```bash
npx eas-cli@latest login
npx eas-cli@latest build --platform android --profile preview
```

Costs: the Expo free plan includes 15 Android builds a month. Publishing on Google Play needs a
Play Console account (one-time USD 25 fee, paid by the owner). Nothing is submitted to a store
without the owner's approval.

App id: `com.brandvodigital.thudakkam` (Android package and iOS bundle id). It cannot be changed
after the first Play Store upload, so confirm it before the first release.
