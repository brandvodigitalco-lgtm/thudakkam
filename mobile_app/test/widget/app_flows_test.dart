import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:thudakkam/app/app.dart';
import 'package:thudakkam/app/providers.dart';
import 'package:thudakkam/data/services/language_store.dart';
import 'package:thudakkam/data/services/token_store.dart';

import '../support/fake_backend.dart';

class Harness {
  Harness({String? language = 'en'})
    : languages = MemoryLanguageStore(language);

  final backend = FakeBackend();
  final tokens = MemoryTokenStore();
  final MemoryLanguageStore languages;

  Future<void> start(WidgetTester tester) async {
    tester.view.physicalSize = const Size(1080, 2400);
    tester.view.devicePixelRatio = 2.5;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(
      ProviderScope(
        retry: (_, _) => null,
        overrides: [
          languageStoreProvider.overrideWithValue(languages),
          tokenStoreProvider.overrideWithValue(tokens),
          dioProvider.overrideWithValue(backend.dio()),
        ],
        child: const ThudakkamApp(),
      ),
    );
    await settle(tester);
  }
}

/// Pumps until async work and route transitions finish. (pumpAndSettle would
/// wait forever on the indeterminate progress spinner.)
Future<void> settle(WidgetTester tester) async {
  for (var i = 0; i < 20; i++) {
    await tester.pump(const Duration(milliseconds: 50));
  }
}

Future<void> tapText(WidgetTester tester, String text) async {
  final finder = find.text(text).last;
  await tester.ensureVisible(finder);
  await tester.tap(finder);
  await settle(tester);
}

Future<void> enter(WidgetTester tester, String label, String value) async {
  await tester.enterText(find.widgetWithText(TextFormField, label), value);
}

void main() {
  testWidgets('first launch asks for a language, then shows welcome in it', (
    tester,
  ) async {
    final h = Harness(language: null);
    installHappyPath(h.backend);
    await h.start(tester);

    expect(
      find.text('Choose your language\nനിങ്ങളുടെ ഭാഷ തിരഞ്ഞെടുക്കുക'),
      findsOneWidget,
    );
    await tester.tap(find.byKey(const ValueKey('language-ml')));
    await settle(tester);

    expect(
      find.text('ഒരു പുതിയ തുടക്കം. ഒരു പൂർണ്ണ ജീവിതപങ്കാളി.'),
      findsOneWidget,
    );
    expect(h.languages.current, 'ml');

    // The header switch changes the language back.
    await tapText(tester, 'English');
    expect(find.text('A New Beginning. A Perfect Companion.'), findsOneWidget);
  });

  testWidgets('sign in with mobile OTP lands on the account screen', (
    tester,
  ) async {
    final h = Harness();
    installHappyPath(h.backend);
    await h.start(tester);

    await tapText(tester, 'Sign in');
    await enter(tester, 'Mobile number', '98765 43210');
    expect(find.text('9876543210'), findsOneWidget); // only digits are kept
    await tapText(tester, 'Send code');

    final sendBody = h.backend.requestsTo('auth/send-otp/').single.data as Map;
    expect(sendBody, {'phone': '+919876543210', 'purpose': 'login'});
    expect(
      find.text('Enter the 6-digit code sent to +91 98765 43210.'),
      findsOneWidget,
    );

    await enter(tester, 'Verification code', '123456');
    await tapText(tester, 'Sign in');

    expect(find.text('Welcome, Asha Test'), findsOneWidget);
    expect(find.text('Candidate'), findsOneWidget);
    expect(find.text('Chrome on Windows'), findsOneWidget);
    expect(find.text('This device'), findsOneWidget);
    expect((await h.tokens.read())!.access, 'access-1');
  });

  testWidgets('invalid number is caught before any request', (tester) async {
    final h = Harness();
    installHappyPath(h.backend);
    await h.start(tester);

    await tapText(tester, 'Sign in');
    await enter(tester, 'Mobile number', '12345');
    await tapText(tester, 'Send code');

    expect(
      find.text('Enter a valid 10-digit Indian mobile number.'),
      findsOneWidget,
    );
    expect(h.backend.requestsTo('auth/send-otp/'), isEmpty);
  });

  testWidgets('accounts with a password are asked for it after the code', (
    tester,
  ) async {
    final h = Harness();
    installHappyPath(h.backend);
    h.backend.on('POST', 'auth/login/', (_, body) {
      return body['password'] == 'correct horse battery'
          ? ok({'tokens': tokensJson()})
          : failure(
              403,
              'password_required',
              message: 'Enter your password to continue.',
            );
    });
    await h.start(tester);

    await tapText(tester, 'Sign in');
    await enter(tester, 'Mobile number', '9876543210');
    await tapText(tester, 'Send code');
    await enter(tester, 'Verification code', '123456');
    await tapText(tester, 'Sign in');

    expect(find.byKey(const ValueKey('password')), findsOneWidget);
    await tester.enterText(
      find.byKey(const ValueKey('password')),
      'correct horse battery',
    );
    await tapText(tester, 'Sign in');

    expect(find.text('Welcome, Asha Test'), findsOneWidget);
  });

  testWidgets(
    'server error messages are shown (already translated by the API)',
    (tester) async {
      final h = Harness();
      installHappyPath(h.backend);
      h.backend.on(
        'POST',
        'auth/login/',
        (_, _) => failure(
          400,
          'otp_invalid',
          message: 'The verification code is incorrect or has expired.',
        ),
      );
      await h.start(tester);

      await tapText(tester, 'Sign in');
      await enter(tester, 'Mobile number', '9876543210');
      await tapText(tester, 'Send code');
      await enter(tester, 'Verification code', '000000');
      await tapText(tester, 'Sign in');

      expect(
        find.text('The verification code is incorrect or has expired.'),
        findsOneWidget,
      );
      expect(await h.tokens.read(), isNull);
    },
  );

  testWidgets('broker accounts are told to use the broker website', (
    tester,
  ) async {
    final h = Harness();
    installHappyPath(h.backend, roles: ['broker_owner']);
    await h.start(tester);

    await tapText(tester, 'Sign in');
    await enter(tester, 'Mobile number', '9876543210');
    await tapText(tester, 'Send code');
    await enter(tester, 'Verification code', '123456');
    await tapText(tester, 'Sign in');

    expect(
      find.textContaining('Broker accounts use the THUDAKKAM broker website'),
      findsOneWidget,
    );
    expect(await h.tokens.read(), isNull);
  });

  testWidgets('registration: verify number, require consent, create account', (
    tester,
  ) async {
    final h = Harness();
    installHappyPath(h.backend, roles: ['guardian']);
    h.backend
      ..on(
        'POST',
        'auth/verify-otp/',
        (_, _) => ok({'verification_token': 'vt-1', 'expires_in': 900}),
      )
      ..on(
        'POST',
        'auth/register/',
        (_, _) => ok({
          'user': meJson(roles: ['guardian']),
          'tokens': tokensJson(),
        }, status: 201),
      );
    await h.start(tester);

    await tapText(tester, 'Create account');
    await enter(tester, 'Mobile number', '9876543210');
    await tapText(tester, 'Send code');
    await enter(tester, 'Verification code', '123456');
    await tapText(tester, 'Verify');

    expect(find.text('Mobile number verified.'), findsOneWidget);
    expect(find.textContaining('(version 2026-11)'), findsOneWidget);

    await enter(tester, 'Full name', 'Asha Test');
    await enter(tester, 'Email address', 'asha@example.test');
    await tapText(tester, 'A parent or guardian');
    await tapText(tester, 'Create account');

    // Consent boxes are unchecked: nothing is sent yet.
    expect(
      find.text('Please confirm that you are 18 or older.'),
      findsOneWidget,
    );
    expect(
      find.text('Please accept the Terms of Use and Privacy Policy.'),
      findsOneWidget,
    );
    expect(h.backend.requestsTo('auth/register/'), isEmpty);

    await tapText(tester, 'I confirm that I am 18 years of age or older.');
    await tapText(
      tester,
      'I have read and accept the Terms of Use and Privacy Policy (version 2026-11).',
    );
    await tapText(tester, 'Create account');

    final body = h.backend.requestsTo('auth/register/').single.data as Map;
    expect(body['verification_token'], 'vt-1');
    expect(body['account_type'], 'guardian');
    expect(body['is_adult_confirmed'], isTrue);
    expect(find.text('Welcome, Asha Test'), findsOneWidget);
    expect(find.textContaining('As a guardian'), findsOneWidget);
  });

  testWidgets('a stored session is restored; sign out returns to welcome', (
    tester,
  ) async {
    final h = Harness();
    installHappyPath(h.backend);
    await h.tokens.save(const StoredTokens(access: 'a', refresh: 'r'));
    await h.start(tester);

    expect(find.text('Welcome, Asha Test'), findsOneWidget);
    await tapText(tester, 'Sign out');

    expect(find.text('A New Beginning. A Perfect Companion.'), findsOneWidget);
    expect(h.backend.requestsTo('auth/logout/'), hasLength(1));
    expect(await h.tokens.read(), isNull);
  });

  testWidgets('another device can be signed out from the list', (tester) async {
    final h = Harness();
    installHappyPath(h.backend);
    h.backend.on(
      'DELETE',
      'auth/sessions/session-2/',
      (_, _) => ok(null, message: 'The session has been signed out.'),
    );
    await h.tokens.save(const StoredTokens(access: 'a', refresh: 'r'));
    await h.start(tester);

    // Each device is its own screen-reader item, not merged into the card.
    final semantics = tester.ensureSemantics();
    expect(find.bySemanticsLabel('Chrome on Windows'), findsOneWidget);
    semantics.dispose();

    await tapText(tester, 'Sign out device');

    expect(find.text('Chrome on Windows'), findsNothing);
    expect(find.text('The session has been signed out.'), findsOneWidget);
  });

  testWidgets('saving details updates the name and app language', (
    tester,
  ) async {
    final h = Harness();
    installHappyPath(h.backend);
    h.backend.on('PATCH', 'auth/me/', (_, body) {
      return ok(
        meJson(
          name: body['full_name'] as String,
          language: body['preferred_language'] as String,
        ),
      );
    });
    await h.tokens.save(const StoredTokens(access: 'a', refresh: 'r'));
    await h.start(tester);

    await enter(tester, 'Full name', 'Asha Updated');
    await tapText(tester, 'English'); // open the language dropdown
    await tapText(tester, 'മലയാളം');
    await tapText(tester, 'Save');

    expect(find.text('സ്വാഗതം, Asha Updated'), findsOneWidget);
    expect(h.languages.current, 'ml');
  });

  testWidgets('offline at launch keeps tokens and offers a retry', (
    tester,
  ) async {
    final h = Harness();
    installHappyPath(h.backend);
    await h.tokens.save(const StoredTokens(access: 'a', refresh: 'r'));
    h.backend.offline = true;
    await h.start(tester);

    expect(find.textContaining('We could not reach THUDAKKAM'), findsOneWidget);
    expect(await h.tokens.read(), isNotNull);

    h.backend.offline = false;
    await tapText(tester, 'Try again');
    expect(find.text('Welcome, Asha Test'), findsOneWidget);
  });
}
