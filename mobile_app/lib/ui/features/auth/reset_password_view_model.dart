import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../app/providers.dart';
import '../../../data/services/api_client.dart';

enum ResetStep { identifier, codes, done }

class ResetPasswordState {
  const ResetPasswordState({
    this.step = ResetStep.identifier,
    this.identifier = '',
    this.busy = false,
    this.error,
    this.passwordError,
    this.resendAvailableAt,
    this.message = '',
  });

  final ResetStep step;
  final String identifier;
  final bool busy;
  final Object? error;

  /// Server-side password policy message, shown on the password field.
  final String? passwordError;
  final DateTime? resendAvailableAt;

  /// Success message from the server.
  final String message;

  ResetPasswordState copyWith({
    ResetStep? step,
    String? identifier,
    bool? busy,
    Object? error,
    String? passwordError,
    bool clearError = false,
    DateTime? resendAvailableAt,
    String? message,
  }) => ResetPasswordState(
    step: step ?? this.step,
    identifier: identifier ?? this.identifier,
    busy: busy ?? this.busy,
    error: clearError ? null : (error ?? this.error),
    passwordError: clearError ? null : (passwordError ?? this.passwordError),
    resendAvailableAt: resendAvailableAt ?? this.resendAvailableAt,
    message: message ?? this.message,
  );
}

/// Account recovery (D-16): a code by SMS to the registered mobile AND a code
/// by email, plus a new password. Recovery stays two-factor.
class ResetPasswordViewModel extends Notifier<ResetPasswordState> {
  @override
  ResetPasswordState build() => const ResetPasswordState();

  Future<void> requestCodes(String identifier) async {
    if (state.busy || identifier.trim().isEmpty) return;
    state = state.copyWith(busy: true, clearError: true);
    try {
      final sent = await ref
          .read(authRepositoryProvider)
          .requestPasswordReset(identifier);
      state = ResetPasswordState(
        step: ResetStep.codes,
        identifier: identifier.trim(),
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
          .requestPasswordReset(state.identifier);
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

  Future<void> reset({
    required String smsCode,
    required String emailCode,
    required String newPassword,
  }) async {
    if (state.busy) return;
    state = state.copyWith(busy: true, clearError: true);
    try {
      final message = await ref
          .read(authRepositoryProvider)
          .resetPassword(
            identifier: state.identifier,
            smsCode: smsCode,
            emailCode: emailCode,
            newPassword: newPassword,
          );
      state = state.copyWith(
        busy: false,
        step: ResetStep.done,
        message: message,
      );
    } on ApiException catch (e) {
      final field = e.field('new_password') ?? e.field('password');
      state = field != null
          ? state.copyWith(busy: false, passwordError: field)
          : state.copyWith(busy: false, error: e);
    } catch (e) {
      state = state.copyWith(busy: false, error: e);
    }
  }

  void startOver() => state = const ResetPasswordState();
}

final resetPasswordViewModelProvider =
    NotifierProvider.autoDispose<ResetPasswordViewModel, ResetPasswordState>(
      ResetPasswordViewModel.new,
    );
