import 'package:dio/dio.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../data/repositories/auth_repository.dart';
import '../data/services/api_client.dart';
import '../data/services/language_store.dart';
import '../data/services/token_store.dart';
import '../domain/models.dart';
import 'config.dart';

// ---------------------------------------------------------------- services

/// Overridden in `main()` with the loaded preferences, and in tests.
final languageStoreProvider = Provider<LanguageStore>(
  (ref) => throw UnimplementedError('languageStoreProvider must be overridden'),
);

final tokenStoreProvider = Provider<TokenStore>((ref) => SecureTokenStore());

final dioProvider = Provider<Dio>(
  (ref) => Dio(
    BaseOptions(
      baseUrl: AppConfig.apiBaseUrl,
      connectTimeout: const Duration(seconds: 15),
      receiveTimeout: const Duration(seconds: 20),
    ),
  ),
);

final apiClientProvider = Provider<ApiClient>(
  (ref) => ApiClient(
    dio: ref.watch(dioProvider),
    tokens: ref.watch(tokenStoreProvider),
    language: () => ref.read(localeProvider)?.languageCode ?? 'en',
  ),
);

final authRepositoryProvider = Provider<AuthRepository>(
  (ref) => AuthRepository(ref.watch(apiClientProvider)),
);

/// Public sign-up/sign-in settings (terms version, password length).
final authConfigProvider = FutureProvider.autoDispose<AuthConfig>(
  (ref) => ref.watch(authRepositoryProvider).config(),
);

// ---------------------------------------------------------------- locale

const supportedLanguages = ['en', 'ml'];

/// The app language. Null until the user picks one on first launch.
class LocaleController extends Notifier<Locale?> {
  @override
  Locale? build() {
    final saved = ref.read(languageStoreProvider).current;
    return supportedLanguages.contains(saved) ? Locale(saved!) : null;
  }

  Future<void> select(String code) async {
    if (!supportedLanguages.contains(code)) return;
    await ref.read(languageStoreProvider).save(code);
    state = Locale(code);
  }

  Future<void> toggle() => select(state?.languageCode == 'ml' ? 'en' : 'ml');
}

final localeProvider = NotifierProvider<LocaleController, Locale?>(
  LocaleController.new,
);

// ---------------------------------------------------------------- session

enum SessionStatus { restoring, restoreFailed, signedOut, signedIn }

class SessionState {
  const SessionState(this.status, {this.me, this.expired = false});

  final SessionStatus status;
  final Me? me;

  /// True when the server ended the session (shown once on the welcome screen).
  final bool expired;
}

/// Who is signed in on this device. The router redirects from this state.
class SessionController extends Notifier<SessionState> {
  @override
  SessionState build() {
    ref.read(apiClientProvider).onSessionExpired = _expired;
    Future.microtask(restore);
    return const SessionState(SessionStatus.restoring);
  }

  AuthRepository get _repo => ref.read(authRepositoryProvider);

  Future<void> restore() async {
    state = const SessionState(SessionStatus.restoring);
    try {
      final me = await _repo.restore();
      state = me == null
          ? const SessionState(SessionStatus.signedOut)
          : SessionState(SessionStatus.signedIn, me: me);
    } on ApiException {
      // Offline or server unavailable: keep the stored tokens and offer a retry.
      state = const SessionState(SessionStatus.restoreFailed);
    }
  }

  void signedIn(Me me) => state = SessionState(SessionStatus.signedIn, me: me);

  void updated(Me me) {
    if (state.status == SessionStatus.signedIn) signedIn(me);
  }

  Future<void> signOut() async {
    await _repo.signOut();
    state = const SessionState(SessionStatus.signedOut);
  }

  Future<void> signOutEverywhere() async {
    await _repo.signOutEverywhere();
    state = const SessionState(SessionStatus.signedOut);
  }

  void _expired() {
    if (state.status == SessionStatus.signedIn) {
      state = const SessionState(SessionStatus.signedOut, expired: true);
    }
  }
}

final sessionProvider = NotifierProvider<SessionController, SessionState>(
  SessionController.new,
);
