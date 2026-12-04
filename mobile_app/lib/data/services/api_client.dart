import 'dart:async';

import 'package:dio/dio.dart';

import 'token_store.dart';

/// An error from the THUDAKKAM API, carrying the stable error `code` from the
/// response envelope (API_SPECIFICATION.md §2) and any per-field messages.
class ApiException implements Exception {
  const ApiException({
    required this.status,
    required this.code,
    this.message = '',
    this.fieldErrors = const {},
  });

  const ApiException.network() : this(status: 0, code: 'network_error');

  final int status;
  final String code;

  /// Server message, already translated by the backend from Accept-Language.
  final String message;
  final Map<String, List<String>> fieldErrors;

  String? field(String name) {
    final messages = fieldErrors[name];
    return (messages == null || messages.isEmpty) ? null : messages.first;
  }

  @override
  String toString() => 'ApiException($status, $code, $message)';
}

class ApiResponse {
  const ApiResponse({required this.data, required this.message});

  final Object? data;
  final String message;

  Map<String, dynamic> get map => (data as Map).cast<String, dynamic>();
  List<dynamic> get list => data as List<dynamic>;
}

/// Thin HTTP client for the versioned API.
///
/// * Adds `Authorization: Bearer` and `Accept-Language` to each request.
/// * On a 401 it refreshes the token pair once (single-flight, so parallel
///   requests share one refresh) and retries; refresh tokens rotate on every
///   use, so two concurrent refreshes would trip reuse detection and end the
///   session.
/// * If the refresh fails, tokens are cleared and [onSessionExpired] runs.
class ApiClient {
  ApiClient({
    required this._dio,
    required this._tokens,
    required this._language,
    this._onSessionExpired,
  });

  final Dio _dio;
  final TokenStore _tokens;
  final String Function() _language;
  void Function()? _onSessionExpired;
  Future<bool>? _refreshing;

  set onSessionExpired(void Function()? callback) =>
      _onSessionExpired = callback;

  Future<ApiResponse> get(String path, {bool auth = true}) =>
      _send('GET', path, auth: auth);

  Future<ApiResponse> post(String path, {Object? body, bool auth = true}) =>
      _send('POST', path, body: body, auth: auth);

  Future<ApiResponse> patch(String path, {Object? body}) =>
      _send('PATCH', path, body: body);

  Future<ApiResponse> delete(String path, {Object? body}) =>
      _send('DELETE', path, body: body);

  Future<void> saveTokens(Map<String, dynamic> tokens) => _tokens.save(
    StoredTokens(
      access: tokens['access'] as String,
      refresh: tokens['refresh'] as String,
    ),
  );

  Future<StoredTokens?> currentTokens() => _tokens.read();

  Future<void> clearTokens() => _tokens.clear();

  Future<ApiResponse> _send(
    String method,
    String path, {
    Object? body,
    bool auth = true,
    bool isRetry = false,
  }) async {
    final stored = auth ? await _tokens.read() : null;
    final headers = <String, String>{
      'Accept': 'application/json',
      'Accept-Language': _language(),
      if (stored != null) 'Authorization': 'Bearer ${stored.access}',
    };
    final Response<Object?> response;
    try {
      response = await _dio.request<Object?>(
        path,
        data: body,
        options: Options(
          method: method,
          headers: headers,
          validateStatus: (_) => true,
          responseType: ResponseType.json,
        ),
      );
    } on DioException {
      throw const ApiException.network();
    }

    if (response.statusCode == 401 && stored != null && !isRetry) {
      if (await _refreshOnce()) {
        return _send(method, path, body: body, auth: auth, isRetry: true);
      }
      await _tokens.clear();
      _onSessionExpired?.call();
    }
    return _parse(response);
  }

  Future<bool> _refreshOnce() {
    return _refreshing ??= _refresh().whenComplete(() => _refreshing = null);
  }

  Future<bool> _refresh() async {
    final stored = await _tokens.read();
    if (stored == null) return false;
    try {
      final response = await _dio.post<Object?>(
        'auth/refresh/',
        data: {'refresh': stored.refresh},
        options: Options(
          headers: {'Accept': 'application/json'},
          validateStatus: (_) => true,
        ),
      );
      final body = response.data;
      if (response.statusCode != 200 || body is! Map) return false;
      final tokens = (body['data'] as Map)['tokens'] as Map;
      await saveTokens(tokens.cast<String, dynamic>());
      return true;
    } on DioException {
      return false;
    }
  }

  ApiResponse _parse(Response<Object?> response) {
    final status = response.statusCode ?? 0;
    final body = response.data;
    if (body is! Map) {
      throw ApiException(
        status: status,
        code: status >= 500 ? 'server_error' : 'unknown',
      );
    }
    final message = (body['message'] as String?) ?? '';
    if (status >= 200 && status < 300 && body['success'] == true) {
      return ApiResponse(data: body['data'], message: message);
    }
    final error = (body['error'] as Map?) ?? const {};
    final details = (error['details'] as Map?) ?? const {};
    final fields = <String, List<String>>{
      for (final entry in details.entries)
        if (entry.value is List)
          entry.key as String: (entry.value as List).map((e) => '$e').toList(),
    };
    throw ApiException(
      status: status,
      code: (error['code'] as String?) ?? 'unknown',
      message: message,
      fieldErrors: fields,
    );
  }
}
