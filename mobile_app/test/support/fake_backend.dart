import 'dart:convert';
import 'dart:typed_data';

import 'package:dio/dio.dart';

typedef Handler = FakeResponse Function(
  RequestOptions request,
  Map<String, dynamic> body,
);

class FakeResponse {
  const FakeResponse(this.status, this.body);

  final int status;
  final Map<String, dynamic> body;
}

FakeResponse ok(Object? data, {String message = '', int status = 200}) =>
    FakeResponse(status, {'success': true, 'message': message, 'data': data});

FakeResponse failure(
  int status,
  String code, {
  String message = 'error',
  Map<String, List<String>> details = const {},
}) => FakeResponse(status, {
  'success': false,
  'message': message,
  'error': {'code': code, 'details': details},
});

/// An in-memory stand-in for the THUDAKKAM API, plugged into Dio's adapter so
/// the real ApiClient and repositories run unchanged. Synthetic data only.
class FakeBackend implements HttpClientAdapter {
  final _routes = <String, Handler>{};
  final requests = <RequestOptions>[];
  bool offline = false;

  void on(String method, String path, Handler handler) =>
      _routes['$method $path'] = handler;

  List<RequestOptions> requestsTo(String path) =>
      requests.where((r) => r.path == path).toList();

  Dio dio() =>
      Dio(BaseOptions(baseUrl: 'https://api.test/api/v1/'))
        ..httpClientAdapter = this;

  @override
  Future<ResponseBody> fetch(
    RequestOptions options,
    Stream<Uint8List>? requestStream,
    Future<void>? cancelFuture,
  ) async {
    requests.add(options);
    if (offline) {
      throw DioException.connectionError(
        requestOptions: options,
        reason: 'offline',
      );
    }
    final handler = _routes['${options.method} ${options.path}'];
    final body = options.data is Map
        ? (options.data as Map).cast<String, dynamic>()
        : <String, dynamic>{};
    final response = handler == null
        ? failure(404, 'not_found', message: 'Not found.')
        : handler(options, body);
    return ResponseBody.fromString(
      jsonEncode(response.body),
      response.status,
      headers: {
        Headers.contentTypeHeader: [Headers.jsonContentType],
      },
    );
  }

  @override
  void close({bool force = false}) {}
}

Map<String, dynamic> meJson({
  String name = 'Asha Test',
  List<String> roles = const ['candidate'],
  String language = 'en',
}) => {
  'id': '00000000-0000-0000-0000-000000000001',
  'full_name': name,
  'phone': '+919876543210',
  'email': 'asha@example.test',
  'email_verified_at': null,
  'preferred_language': language,
  'status': 'active',
  'roles': roles,
  'workspaces': [
    if (roles.contains('candidate')) 'candidate',
    if (roles.contains('guardian')) 'guardian',
    if (roles.contains('broker_owner')) 'broker',
  ],
  'has_password': true,
  'mfa_enabled': false,
  'created_at': '2026-12-01T10:00:00Z',
};

Map<String, dynamic> tokensJson([String suffix = '1']) => {
  'access': 'access-$suffix',
  'refresh': 'refresh-$suffix',
  'access_expires_in': 900,
  'session_id': 'session-$suffix',
};

Map<String, dynamic> loginStepJson() => {
  'otp_required': true,
  'challenge': 'login-challenge',
  'phone_hint': '+91 ••••••• 210',
  'expires_in': 300,
  'resend_available_in': 30,
};

/// Routes shared by most tests: OTP, config, sign-in, recovery, me, sessions.
void installHappyPath(
  FakeBackend backend, {
  List<String> roles = const ['candidate'],
}) {
  backend
    ..on(
      'POST',
      'auth/send-otp/',
      (_, _) => ok({'expires_in': 300, 'resend_available_in': 30}),
    )
    ..on(
      'GET',
      'auth/config/',
      (_, _) => ok({
        'password_required': true,
        'password_min_length': 10,
        'terms_version': '2026-11',
      }),
    )
    ..on('GET', 'auth/me/', (_, _) => ok(meJson(roles: roles)))
    ..on('POST', 'auth/login/', (_, _) => ok(loginStepJson()))
    ..on('POST', 'auth/login/resend/', (_, _) => ok(loginStepJson()))
    ..on('POST', 'auth/login/verify/', (_, _) => ok({'tokens': tokensJson()}))
    ..on(
      'POST',
      'auth/password/reset/request/',
      (_, _) => ok({'expires_in': 600, 'resend_available_in': 30}),
    )
    ..on(
      'POST',
      'auth/password/reset/',
      (_, _) => ok(
        null,
        message: 'Your password has been reset. Please sign in with your new password.',
      ),
    )
    ..on('POST', 'auth/logout/', (_, _) => ok(null, message: 'Signed out.'))
    ..on(
      'GET',
      'auth/sessions/',
      (_, _) => ok([
        {
          'id': 'session-1',
          'device_name': 'THUDAKKAM app (Android)',
          'platform': 'android',
          'ip': '10.0.0.1',
          'user_agent': 'Dart',
          'created_at': '2026-12-01T10:00:00Z',
          'last_used_at': '2026-12-04T10:00:00Z',
          'current': true,
        },
        {
          'id': 'session-2',
          'device_name': 'Chrome on Windows',
          'platform': 'web',
          'ip': '10.0.0.2',
          'user_agent': 'Mozilla',
          'created_at': '2026-12-02T10:00:00Z',
          'last_used_at': '2026-12-03T10:00:00Z',
          'current': false,
        },
      ]),
    );
}
