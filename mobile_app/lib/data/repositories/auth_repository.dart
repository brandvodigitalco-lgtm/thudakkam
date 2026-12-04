import 'package:flutter/foundation.dart';

import '../../domain/models.dart';
import '../services/api_client.dart';

/// Identity and account operations: OTP, registration, sign-in, profile basics
/// and device sessions. The single source of truth for "who is signed in".
class AuthRepository {
  AuthRepository(this._api, {String? platform})
    : _platform = platform ?? _detectPlatform();

  final ApiClient _api;
  final String _platform;

  static String _detectPlatform() =>
      defaultTargetPlatform == TargetPlatform.iOS ? 'ios' : 'android';

  /// Shown in the user's signed-in devices list on every platform.
  String get _deviceName =>
      _platform == 'ios' ? 'THUDAKKAM app (iPhone)' : 'THUDAKKAM app (Android)';

  Future<AuthConfig> config() async {
    final res = await _api.get('auth/config/', auth: false);
    return AuthConfig.fromJson(res.map);
  }

  Future<OtpSent> sendOtp(String phone, OtpPurpose purpose) async {
    final res = await _api.post(
      'auth/send-otp/',
      body: {'phone': phone, 'purpose': purpose.name},
      auth: false,
    );
    return OtpSent(
      resendAvailableIn:
          (res.map['resend_available_in'] as num?)?.toInt() ?? 30,
    );
  }

  /// Confirms the registration OTP and returns a short-lived verification token.
  /// The token is kept in memory by the caller only; it is never persisted.
  Future<String> verifyRegistrationCode(String phone, String code) async {
    final res = await _api.post(
      'auth/verify-otp/',
      body: {'phone': phone, 'purpose': 'register', 'code': code},
      auth: false,
    );
    return res.map['verification_token'] as String;
  }

  Future<Me> register({
    required String verificationToken,
    required String fullName,
    required String email,
    required AccountType accountType,
    required String preferredLanguage,
    required String termsVersion,
  }) async {
    final res = await _api.post(
      'auth/register/',
      auth: false,
      body: {
        'verification_token': verificationToken,
        'full_name': fullName,
        'email': email,
        'account_type': accountType.name,
        'preferred_language': preferredLanguage,
        'is_adult_confirmed': true,
        'terms_version': termsVersion,
        'device_name': _deviceName,
        'platform': _platform,
      },
    );
    await _api.saveTokens((res.map['tokens'] as Map).cast<String, dynamic>());
    return _requireMobileWorkspace(
      Me.fromJson((res.map['user'] as Map).cast<String, dynamic>()),
    );
  }

  /// Mobile OTP is always required (D-16). Throws [ApiException] on failure,
  /// including `use_admin_dashboard` for admin accounts and
  /// `workspace_forbidden` for accounts this app does not serve.
  Future<LoginOutcome> login({
    required String phone,
    required String code,
    String password = '',
  }) async {
    final ApiResponse res;
    try {
      res = await _api.post(
        'auth/login/',
        auth: false,
        body: {
          'phone': phone,
          'code': code,
          if (password.isNotEmpty) 'password': password,
          'device_name': _deviceName,
          'platform': _platform,
        },
      );
    } on ApiException catch (e) {
      if (e.code == 'password_required') return const PasswordRequired();
      rethrow;
    }
    final data = res.map;
    if (data['mfa_required'] == true || data['mfa_setup_required'] == true) {
      // Admin accounts need an authenticator, which only the admin dashboard
      // supports. No session has been created at this point.
      throw const ApiException(status: 403, code: 'use_admin_dashboard');
    }
    await _api.saveTokens((data['tokens'] as Map).cast<String, dynamic>());
    return SignedIn(await _requireMobileWorkspace(await _fetchMe()));
  }

  /// Restores the signed-in user from stored tokens, or returns null.
  Future<Me?> restore() async {
    if (await _api.currentTokens() == null) return null;
    try {
      final me = await _fetchMe();
      if (me.canUseMobileApp) return me;
      await signOut();
      return null;
    } on ApiException catch (e) {
      if (e.status == 401) {
        await _api.clearTokens();
        return null;
      }
      rethrow;
    }
  }

  Future<Me> updateDetails({
    String? fullName,
    String? preferredLanguage,
  }) async {
    final res = await _api.patch(
      'auth/me/',
      body: {'full_name': ?fullName, 'preferred_language': ?preferredLanguage},
    );
    return Me.fromJson(res.map);
  }

  Future<List<DeviceSession>> sessions() async {
    final res = await _api.get('auth/sessions/');
    return res.list
        .map((e) => DeviceSession.fromJson((e as Map).cast<String, dynamic>()))
        .toList();
  }

  Future<String> revokeSession(String id) async {
    final res = await _api.delete('auth/sessions/$id/');
    return res.message;
  }

  Future<void> signOutEverywhere() async {
    try {
      await _api.post('auth/logout-all/');
    } finally {
      await _api.clearTokens();
    }
  }

  /// Ends this device's session on the server, then forgets the tokens even if
  /// the network call fails (the server session will then simply expire).
  Future<void> signOut() async {
    final stored = await _api.currentTokens();
    try {
      if (stored != null) {
        await _api.post('auth/logout/', body: {'refresh': stored.refresh});
      }
    } on ApiException {
      // Already signed out or offline; local sign-out still happens.
    } finally {
      await _api.clearTokens();
    }
  }

  Future<Me> _fetchMe() async {
    final res = await _api.get('auth/me/');
    return Me.fromJson(res.map);
  }

  Future<Me> _requireMobileWorkspace(Me me) async {
    if (me.canUseMobileApp) return me;
    await signOut();
    throw const ApiException(status: 403, code: 'workspace_forbidden');
  }
}
