import 'package:flutter/foundation.dart';

/// Build-time configuration, passed with `--dart-define` (never secrets).
///
/// Defaults point at a local development stack seen from the Android emulator
/// (10.0.2.2 is the host machine). Release builds must pass HTTPS URLs; see
/// [AppConfig.validate].
abstract final class AppConfig {
  static const String apiBaseUrl = String.fromEnvironment(
    'API_BASE_URL',
    defaultValue: 'http://10.0.2.2:8000/api/v1/',
  );

  static const String publicSiteUrl = String.fromEnvironment(
    'PUBLIC_SITE_URL',
    defaultValue: 'http://10.0.2.2:3000',
  );

  static const String portalUrl = String.fromEnvironment(
    'PORTAL_URL',
    defaultValue: 'http://10.0.2.2:3001',
  );

  static const String brokerUrl = String.fromEnvironment(
    'BROKER_URL',
    defaultValue: 'http://10.0.2.2:3002',
  );

  /// Refuses to start a release build that would talk to the API over plain HTTP.
  static void validate() {
    if (kReleaseMode && !apiBaseUrl.startsWith('https://')) {
      throw StateError('API_BASE_URL must use https:// in release builds.');
    }
  }
}
