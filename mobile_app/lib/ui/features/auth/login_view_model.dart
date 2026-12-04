import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../app/providers.dart';
import '../../../data/services/api_client.dart';

enum LoginStep { credentials, code }

class LoginState {
  const LoginState({
    this.step = LoginStep.credentials,
    this.phoneHint = '',
    this.busy = false,
    this.error,
    this.resendAvailableAt,
  });

  final LoginStep step;

  /// Masked registered mobile the code was sent to.
  final String phoneHint;
  final bool busy;
  final Object? error;
  final DateTime? resendAvailableAt;

  LoginState copyWith({
    LoginStep? step,
    String? phoneHint,
    bool? busy,
    Object? error,
    bool clearError = false,
    DateTime? resendAvailableAt,
  }) => LoginState(
    step: step ?? this.step,
    phoneHint: phoneHint ?? this.phoneHint,
    busy: busy ?? this.busy,
    error: clearError ? null : (error ?? this.error),
    resendAvailableAt: resendAvailableAt ?? this.resendAvailableAt,
  );
}

/// Sign-in (D-16): mobile number or email + password → code sent to the
/// registered mobile. Neither factor alone signs anyone in. The server's
/// login challenge lives only in this view model's memory.
class LoginViewModel extends Notifier<LoginState> {
  String? _challenge;

  @override
  LoginState build() {
    _challenge = null;
    return const LoginState();
  }

  Future<void> submitCredentials(String identifier, String password) async {
    if (state.busy || identifier.trim().isEmpty || password.isEmpty) return;
    state = state.copyWith(busy: true, clearError: true);
    try {
      final next = await ref
          .read(authRepositoryProvider)
          .startLogin(identifier: identifier, password: password);
      _challenge = next.challenge;
      state = LoginState(
        step: LoginStep.code,
        phoneHint: next.phoneHint,
        resendAvailableAt: DateTime.now().add(
          Duration(seconds: next.resendAvailableIn),
        ),
      );
    } catch (e) {
      state = state.copyWith(busy: false, error: e);
    }
  }

  Future<void> resend() async {
    final challenge = _challenge;
    if (state.busy || challenge == null) return;
    state = state.copyWith(busy: true, clearError: true);
    try {
      final next = await ref
          .read(authRepositoryProvider)
          .resendLoginCode(challenge);
      state = state.copyWith(
        busy: false,
        resendAvailableAt: DateTime.now().add(
          Duration(seconds: next.resendAvailableIn),
        ),
      );
    } catch (e) {
      _handleError(e);
    }
  }

  Future<void> verify(String code) async {
    final challenge = _challenge;
    if (state.busy || challenge == null) return;
    state = state.copyWith(busy: true, clearError: true);
    try {
      final me = await ref
          .read(authRepositoryProvider)
          .completeLogin(challenge: challenge, code: code);
      _challenge = null;
      ref.read(sessionProvider.notifier).signedIn(me);
      state = state.copyWith(busy: false);
    } catch (e) {
      _handleError(e);
    }
  }

  void _handleError(Object e) {
    if (e is ApiException &&
        const {
          'login_challenge_invalid',
          'use_admin_dashboard',
          'workspace_forbidden',
        }.contains(e.code)) {
      // The sign-in attempt is over: ask for the password again.
      _challenge = null;
      state = LoginState(error: e);
      return;
    }
    state = state.copyWith(busy: false, error: e);
  }

  void startOver() {
    _challenge = null;
    state = const LoginState();
  }
}

final loginViewModelProvider =
    NotifierProvider.autoDispose<LoginViewModel, LoginState>(
      LoginViewModel.new,
    );
