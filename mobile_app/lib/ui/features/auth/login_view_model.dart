import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../app/providers.dart';
import '../../../domain/models.dart';
import '../../../domain/phone.dart';

enum LoginStep { phone, code }

class LoginState {
  const LoginState({
    this.step = LoginStep.phone,
    this.phone = '',
    this.busy = false,
    this.error,
    this.passwordNeeded = false,
    this.resendAvailableAt,
  });

  final LoginStep step;

  /// E.164 number the code was sent to.
  final String phone;
  final bool busy;
  final Object? error;
  final bool passwordNeeded;
  final DateTime? resendAvailableAt;

  LoginState copyWith({
    LoginStep? step,
    String? phone,
    bool? busy,
    Object? error,
    bool clearError = false,
    bool? passwordNeeded,
    DateTime? resendAvailableAt,
  }) => LoginState(
    step: step ?? this.step,
    phone: phone ?? this.phone,
    busy: busy ?? this.busy,
    error: clearError ? null : (error ?? this.error),
    passwordNeeded: passwordNeeded ?? this.passwordNeeded,
    resendAvailableAt: resendAvailableAt ?? this.resendAvailableAt,
  );
}

/// Sign-in: mobile number → SMS code (→ password when the account has one).
class LoginViewModel extends Notifier<LoginState> {
  @override
  LoginState build() => const LoginState();

  Future<void> sendCode(String input) async {
    final phone = toE164India(input);
    if (phone == null || state.busy) return;
    state = state.copyWith(busy: true, clearError: true);
    try {
      final sent = await ref
          .read(authRepositoryProvider)
          .sendOtp(phone, OtpPurpose.login);
      state = LoginState(
        step: LoginStep.code,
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
          .sendOtp(state.phone, OtpPurpose.login);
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

  Future<void> verify(String code, {String password = ''}) async {
    if (state.busy) return;
    state = state.copyWith(busy: true, clearError: true);
    try {
      final outcome = await ref
          .read(authRepositoryProvider)
          .login(phone: state.phone, code: code, password: password);
      switch (outcome) {
        case SignedIn(:final me):
          ref.read(sessionProvider.notifier).signedIn(me);
          state = state.copyWith(busy: false);
        case PasswordRequired():
          state = state.copyWith(busy: false, passwordNeeded: true);
      }
    } catch (e) {
      state = state.copyWith(busy: false, error: e);
    }
  }

  void changeNumber() => state = const LoginState();
}

final loginViewModelProvider =
    NotifierProvider.autoDispose<LoginViewModel, LoginState>(
      LoginViewModel.new,
    );
