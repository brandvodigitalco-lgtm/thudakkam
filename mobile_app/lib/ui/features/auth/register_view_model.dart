import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../app/providers.dart';
import '../../../data/services/api_client.dart';
import '../../../domain/models.dart';
import '../../../domain/phone.dart';

enum RegisterStep { phone, code, details }

class RegisterState {
  const RegisterState({
    this.step = RegisterStep.phone,
    this.phone = '',
    this.busy = false,
    this.error,
    this.fieldErrors = const {},
    this.resendAvailableAt,
    this.termsVersion,
    this.passwordMinLength = 10,
  });

  final RegisterStep step;
  final String phone;
  final bool busy;
  final Object? error;

  /// Server-side validation messages keyed by API field name.
  final Map<String, String> fieldErrors;
  final DateTime? resendAvailableAt;

  /// Current terms version from `auth/config/`; must be accepted to register.
  final String? termsVersion;

  /// From `auth/config/`; the server applies its full password rules.
  final int passwordMinLength;

  RegisterState copyWith({
    RegisterStep? step,
    String? phone,
    bool? busy,
    Object? error,
    bool clearError = false,
    Map<String, String>? fieldErrors,
    DateTime? resendAvailableAt,
    String? termsVersion,
    int? passwordMinLength,
  }) => RegisterState(
    step: step ?? this.step,
    phone: phone ?? this.phone,
    busy: busy ?? this.busy,
    error: clearError ? null : (error ?? this.error),
    fieldErrors: fieldErrors ?? (clearError ? const {} : this.fieldErrors),
    resendAvailableAt: resendAvailableAt ?? this.resendAvailableAt,
    termsVersion: termsVersion ?? this.termsVersion,
    passwordMinLength: passwordMinLength ?? this.passwordMinLength,
  );
}

/// Registration: mobile number → SMS code → details and password (D-16). The verification token
/// from step 2 lives only in this view model's memory.
class RegisterViewModel extends Notifier<RegisterState> {
  String? _verificationToken;

  @override
  RegisterState build() {
    _verificationToken = null;
    return const RegisterState();
  }

  Future<void> sendCode(String input) async {
    final phone = toE164India(input);
    if (phone == null || state.busy) return;
    state = state.copyWith(busy: true, clearError: true);
    try {
      final sent = await ref
          .read(authRepositoryProvider)
          .sendOtp(phone, OtpPurpose.register);
      state = state.copyWith(
        busy: false,
        step: RegisterStep.code,
        phone: phone,
        resendAvailableAt: DateTime.now().add(
          Duration(seconds: sent.resendAvailableIn),
        ),
      );
    } catch (e) {
      state = state.copyWith(busy: false, error: e);
    }
  }

  Future<void> resend() async {
    if (state.busy) return;
    state = state.copyWith(busy: true, clearError: true);
    try {
      final sent = await ref
          .read(authRepositoryProvider)
          .sendOtp(state.phone, OtpPurpose.register);
      state = state.copyWith(
        busy: false,
        resendAvailableAt: DateTime.now().add(
          Duration(seconds: sent.resendAvailableIn),
        ),
      );
    } catch (e) {
      state = state.copyWith(busy: false, error: e);
    }
  }

  Future<void> verifyCode(String code) async {
    if (state.busy) return;
    state = state.copyWith(busy: true, clearError: true);
    final repo = ref.read(authRepositoryProvider);
    try {
      _verificationToken = await repo.verifyRegistrationCode(state.phone, code);
      final config = await repo.config();
      state = state.copyWith(
        busy: false,
        step: RegisterStep.details,
        termsVersion: config.termsVersion,
        passwordMinLength: config.passwordMinLength,
      );
    } catch (e) {
      state = state.copyWith(busy: false, error: e);
    }
  }

  Future<void> submit({
    required String fullName,
    required String email,
    required AccountType accountType,
    required String preferredLanguage,
    required String password,
  }) async {
    final token = _verificationToken;
    final terms = state.termsVersion;
    if (state.busy || token == null || terms == null) return;
    state = state.copyWith(busy: true, clearError: true);
    try {
      final me = await ref
          .read(authRepositoryProvider)
          .register(
            verificationToken: token,
            fullName: fullName.trim(),
            email: email.trim(),
            accountType: accountType,
            preferredLanguage: preferredLanguage,
            termsVersion: terms,
            password: password,
          );
      ref.read(sessionProvider.notifier).signedIn(me);
      state = state.copyWith(busy: false);
    } on ApiException catch (e) {
      if (e.code == 'verification_token_invalid') {
        // The verification expired or was already used: start again.
        _verificationToken = null;
        state = RegisterState(error: e);
        return;
      }
      state = state.copyWith(
        busy: false,
        error: e,
        fieldErrors: {
          for (final f in const [
            'full_name',
            'email',
            'password',
            'terms_version',
            'is_adult_confirmed',
          ])
            if (e.field(f) != null) f: e.field(f)!,
        },
      );
    } catch (e) {
      state = state.copyWith(busy: false, error: e);
    }
  }

  void changeNumber() {
    _verificationToken = null;
    state = const RegisterState();
  }
}

final registerViewModelProvider =
    NotifierProvider.autoDispose<RegisterViewModel, RegisterState>(
      RegisterViewModel.new,
    );
