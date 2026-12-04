import 'package:flutter_test/flutter_test.dart';
import 'package:thudakkam/data/repositories/auth_repository.dart';
import 'package:thudakkam/data/services/api_client.dart';
import 'package:thudakkam/data/services/token_store.dart';
import 'package:thudakkam/domain/models.dart';

import '../support/fake_backend.dart';

void main() {
  late FakeBackend backend;
  late MemoryTokenStore tokens;
  late AuthRepository repo;

  setUp(() {
    backend = FakeBackend();
    tokens = MemoryTokenStore();
    final api = ApiClient(
      dio: backend.dio(),
      tokens: tokens,
      language: () => 'en',
    );
    repo = AuthRepository(api, platform: 'android');
    installHappyPath(backend);
  });

  test(
    'login stores tokens, sends device details and returns the user',
    () async {
      final outcome = await repo.login(phone: '+919876543210', code: '123456');

      expect(outcome, isA<SignedIn>());
      expect((outcome as SignedIn).me.fullName, 'Asha Test');
      expect((await tokens.read())!.access, 'access-1');
      final body = backend.requestsTo('auth/login/').single.data as Map;
      expect(body['device_name'], 'THUDAKKAM app (Android)');
      expect(body['platform'], 'android');
      expect(body.containsKey('password'), isFalse);
    },
  );

  test('password_required asks for the password instead of failing', () async {
    backend.on(
      'POST',
      'auth/login/',
      (_, _) => failure(403, 'password_required'),
    );

    final outcome = await repo.login(phone: '+919876543210', code: '123456');

    expect(outcome, isA<PasswordRequired>());
    expect(await tokens.read(), isNull);
  });

  test(
    'admin accounts are sent to the admin dashboard; no tokens kept',
    () async {
      backend.on(
        'POST',
        'auth/login/',
        (_, _) => ok({'mfa_required': true, 'challenge': 'c'}),
      );

      await expectLater(
        repo.login(phone: '+919876543210', code: '123456'),
        throwsA(
          isA<ApiException>().having(
            (e) => e.code,
            'code',
            'use_admin_dashboard',
          ),
        ),
      );
      expect(await tokens.read(), isNull);
    },
  );

  test(
    'broker accounts are refused and their new session is revoked',
    () async {
      installHappyPath(backend, roles: ['broker_owner']);

      await expectLater(
        repo.login(phone: '+919876543210', code: '123456'),
        throwsA(
          isA<ApiException>().having(
            (e) => e.code,
            'code',
            'workspace_forbidden',
          ),
        ),
      );
      expect(backend.requestsTo('auth/logout/'), hasLength(1));
      expect(await tokens.read(), isNull);
    },
  );

  test('register sends consent fields and stores tokens', () async {
    backend.on(
      'POST',
      'auth/register/',
      (_, _) => ok({
        'user': meJson(roles: ['guardian']),
        'tokens': tokensJson(),
      }, status: 201),
    );

    final me = await repo.register(
      verificationToken: 'vt',
      fullName: 'Asha Test',
      email: 'asha@example.test',
      accountType: AccountType.guardian,
      preferredLanguage: 'ml',
      termsVersion: '2026-11',
    );

    expect(me.isGuardian, isTrue);
    final body = backend.requestsTo('auth/register/').single.data as Map;
    expect(body['account_type'], 'guardian');
    expect(body['is_adult_confirmed'], isTrue);
    expect(body['terms_version'], '2026-11');
    expect(body['verification_token'], 'vt');
    expect((await tokens.read())!.refresh, 'refresh-1');
  });

  test(
    'restore returns null without tokens and does not call the API',
    () async {
      expect(await repo.restore(), isNull);
      expect(backend.requests, isEmpty);
    },
  );

  test('restore returns the user for valid stored tokens', () async {
    await tokens.save(const StoredTokens(access: 'a', refresh: 'r'));
    expect((await repo.restore())!.fullName, 'Asha Test');
  });

  test('sign-out clears tokens even when the server call fails', () async {
    await tokens.save(const StoredTokens(access: 'a', refresh: 'r'));
    backend.on('POST', 'auth/logout/', (_, _) => failure(500, 'server_error'));

    await repo.signOut();

    expect(await tokens.read(), isNull);
  });
}
