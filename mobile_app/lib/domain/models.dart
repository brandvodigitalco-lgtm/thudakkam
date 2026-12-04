/// Domain models for Phase 1 (identity and account). Built from API payloads
/// by the repositories; widgets never see raw JSON.
library;

enum OtpPurpose { register, login }

enum AccountType { candidate, guardian }

/// Workspaces this app serves. Brokers and admins use their own web apps.
const mobileWorkspaces = {'candidate', 'guardian'};

class Me {
  const Me({
    required this.id,
    required this.fullName,
    required this.phone,
    required this.email,
    required this.emailVerified,
    required this.preferredLanguage,
    required this.roles,
    required this.workspaces,
  });

  factory Me.fromJson(Map<String, dynamic> json) => Me(
    id: json['id'] as String,
    fullName: json['full_name'] as String,
    phone: json['phone'] as String,
    email: json['email'] as String,
    emailVerified: json['email_verified_at'] != null,
    preferredLanguage: json['preferred_language'] as String,
    roles: List<String>.from(json['roles'] as List),
    workspaces: List<String>.from(json['workspaces'] as List),
  );

  final String id;
  final String fullName;
  final String phone;
  final String email;
  final bool emailVerified;
  final String preferredLanguage;
  final List<String> roles;
  final List<String> workspaces;

  bool get canUseMobileApp => workspaces.any(mobileWorkspaces.contains);
  bool get isGuardian => roles.contains('guardian');
  bool get isCandidate => roles.contains('candidate');
}

class AuthConfig {
  const AuthConfig({required this.passwordMode, required this.termsVersion});

  factory AuthConfig.fromJson(Map<String, dynamic> json) => AuthConfig(
    passwordMode: json['password_mode'] as String,
    termsVersion: json['terms_version'] as String,
  );

  final String passwordMode;
  final String termsVersion;
}

class OtpSent {
  const OtpSent({required this.resendAvailableIn});

  final int resendAvailableIn;
}

class DeviceSession {
  const DeviceSession({
    required this.id,
    required this.deviceName,
    required this.ip,
    required this.lastUsedAt,
    required this.current,
  });

  factory DeviceSession.fromJson(Map<String, dynamic> json) => DeviceSession(
    id: json['id'] as String,
    deviceName: (json['device_name'] as String?) ?? '',
    ip: json['ip'] as String?,
    lastUsedAt: DateTime.parse(json['last_used_at'] as String),
    current: json['current'] as bool? ?? false,
  );

  final String id;
  final String deviceName;
  final String? ip;
  final DateTime lastUsedAt;
  final bool current;
}

/// The result of a sign-in attempt that did not fail outright.
sealed class LoginOutcome {
  const LoginOutcome();
}

class SignedIn extends LoginOutcome {
  const SignedIn(this.me);

  final Me me;
}

/// The account has a password as an extra factor (D-16); ask for it and retry.
class PasswordRequired extends LoginOutcome {
  const PasswordRequired();
}
