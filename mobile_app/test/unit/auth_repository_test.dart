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

  test('sign-in step 1 sends identifier + password and returns a challenge; '
      'nothing is signed in yet', () async {
    final next = await repo.startLogin(
      identifier: ' asha@example.test ',
      password: 'Synthetic-pass-2026',
    );

    expect(next.challenge, 'login-challenge');
    expect(next.phoneHint, '+91 ••••••• 210');
    expect(await tokens.read(), isNull);
    final body = backend.requestsTo('auth/login/').single.data as Map;
    expect(body, {
      'identifier': 'asha@example.test',
      'password': 'Synthetic-pass-2026',
    });
  });

  test('wrong credentials surface the generic error', () async {
    backend.on(
      'POST',
      'auth/login/',
      (_, _) => failure(400, 'credentials_invalid'),
    );
    await expectLater(
      repo.startLogin(identifier: '9876543210', password: 'wrong-pass-1'),
      throwsA(
        isA<ApiException>().having(
          (e) => e.code,
          'code',
          'credentials_invalid',
        ),
      ),
    );
  });

  test(
    'sign-in step 2 stores tokens, sends device details and returns the user',
    () async {
      final me = await repo.completeLogin(
        challenge: 'login-challenge',
        code: '123456',
      );

      expect(me.fullName, 'Asha Test');
      expect((await tokens.read())!.access, 'access-1');
      final body = backend.requestsTo('auth/login/verify/').single.data as Map;
      expect(body['challenge'], 'login-challenge');
      expect(body['code'], '123456');
      expect(body['device_name'], 'THUDAKKAM app (Android)');
      expect(body['platform'], 'android');
    },
  );

  test('resend posts the challenge', () async {
    final next = await repo.resendLoginCode('login-challenge');
    expect(next.resendAvailableIn, 30);
    final body = backend.requestsTo('auth/login/resend/').single.data as Map;
    expect(body, {'challenge': 'login-challenge'});
  });

  test(
    'admin accounts are sent to the admin dashboard; no tokens kept',
    () async {
      backend.on(
        'POST',
        'auth/login/verify/',
        (_, _) => ok({'mfa_required': true, 'challenge': 'c'}),
      );

      await expectLater(
        repo.completeLogin(challenge: 'login-challenge', code: '123456'),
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
        repo.completeLogin(challenge: 'login-challenge', code: '123456'),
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

  test('password reset sends both codes and the new password', () async {
    await repo.requestPasswordReset('asha@example.test');
    final message = await repo.resetPassword(
      identifier: 'asha@example.test',
      smsCode: '111111',
      emailCode: '222222',
      newPassword: 'A-brand-new-pass-2027',
    );
    expect(message, contains('reset'));
    expect(backend.requestsTo('auth/password/reset/request/').single.data, {
      'identifier': 'asha@example.test',
    });
    expect(backend.requestsTo('auth/password/reset/').single.data, {
      'identifier': 'asha@example.test',
      'sms_code': '111111',
      'email_code': '222222',
      'new_password': 'A-brand-new-pass-2027',
    });
  });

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
      password: 'Synthetic-pass-2026',
    );

    expect(me.isGuardian, isTrue);
    final body = backend.requestsTo('auth/register/').single.data as Map;
    expect(body['account_type'], 'guardian');
    expect(body['is_adult_confirmed'], isTrue);
    expect(body['terms_version'], '2026-11');
    expect(body['verification_token'], 'vt');
    expect(body['password'], 'Synthetic-pass-2026');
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
