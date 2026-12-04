import 'package:flutter_test/flutter_test.dart';
import 'package:thudakkam/data/services/api_client.dart';
import 'package:thudakkam/data/services/token_store.dart';

import '../support/fake_backend.dart';

void main() {
  late FakeBackend backend;
  late MemoryTokenStore tokens;
  late ApiClient api;
  late int expiredCalls;

  setUp(() {
    backend = FakeBackend();
    tokens = MemoryTokenStore();
    expiredCalls = 0;
    api = ApiClient(
      dio: backend.dio(),
      tokens: tokens,
      language: () => 'ml',
      onSessionExpired: () => expiredCalls++,
    );
  });

  test('sends bearer token and Accept-Language', () async {
    await tokens.save(const StoredTokens(access: 'a1', refresh: 'r1'));
    backend.on('GET', 'auth/me/', (_, _) => ok(meJson()));

    final res = await api.get('auth/me/');

    expect(res.map['full_name'], 'Asha Test');
    final sent = backend.requests.single.headers;
    expect(sent['Authorization'], 'Bearer a1');
    expect(sent['Accept-Language'], 'ml');
  });

  test('unauthenticated calls carry no token', () async {
    await tokens.save(const StoredTokens(access: 'a1', refresh: 'r1'));
    backend.on('GET', 'auth/config/', (_, _) => ok({}));

    await api.get('auth/config/', auth: false);

    expect(
      backend.requests.single.headers.containsKey('Authorization'),
      isFalse,
    );
  });

  test('error envelope becomes ApiException with field errors', () async {
    backend.on(
      'POST',
      'auth/register/',
      (_, _) => failure(
        400,
        'validation_error',
        message: 'Check the form.',
        details: {
          'email': ['This email address is already registered.'],
        },
      ),
    );

    expect(
      () => api.post('auth/register/', body: {}, auth: false),
      throwsA(
        isA<ApiException>()
            .having((e) => e.code, 'code', 'validation_error')
            .having((e) => e.status, 'status', 400)
            .having(
              (e) => e.field('email'),
              'email',
              contains('already registered'),
            ),
      ),
    );
  });

  test('network failure is reported as network_error', () async {
    backend.offline = true;
    expect(
      () => api.get('auth/config/', auth: false),
      throwsA(
        isA<ApiException>().having((e) => e.code, 'code', 'network_error'),
      ),
    );
  });

  test('401 refreshes once, stores the rotated pair and retries', () async {
    await tokens.save(const StoredTokens(access: 'old', refresh: 'r-old'));
    backend
      ..on('GET', 'auth/me/', (req, _) {
        return req.headers['Authorization'] == 'Bearer access-2'
            ? ok(meJson())
            : failure(401, 'token_invalid');
      })
      ..on('POST', 'auth/refresh/', (_, body) {
        expect(body['refresh'], 'r-old');
        return ok({'tokens': tokensJson('2')});
      });

    final res = await api.get('auth/me/');

    expect(res.map['full_name'], 'Asha Test');
    final stored = await tokens.read();
    expect(stored!.access, 'access-2');
    expect(stored.refresh, 'refresh-2');
    expect(backend.requestsTo('auth/refresh/'), hasLength(1));
  });

  test(
    'parallel 401s share a single refresh (rotation reuse safety)',
    () async {
      await tokens.save(const StoredTokens(access: 'old', refresh: 'r-old'));
      backend
        ..on('GET', 'auth/me/', (req, _) {
          return req.headers['Authorization'] == 'Bearer access-2'
              ? ok(meJson())
              : failure(401, 'token_invalid');
        })
        ..on(
          'POST',
          'auth/refresh/',
          (_, _) => ok({'tokens': tokensJson('2')}),
        );

      await Future.wait([
        api.get('auth/me/'),
        api.get('auth/me/'),
        api.get('auth/me/'),
      ]);

      expect(backend.requestsTo('auth/refresh/'), hasLength(1));
    },
  );

  test(
    'failed refresh clears tokens and reports the expired session',
    () async {
      await tokens.save(const StoredTokens(access: 'old', refresh: 'r-old'));
      backend
        ..on('GET', 'auth/me/', (_, _) => failure(401, 'token_invalid'))
        ..on('POST', 'auth/refresh/', (_, _) => failure(401, 'token_invalid'));

      await expectLater(
        api.get('auth/me/'),
        throwsA(isA<ApiException>().having((e) => e.status, 'status', 401)),
      );
      expect(await tokens.read(), isNull);
      expect(expiredCalls, 1);
    },
  );
}
