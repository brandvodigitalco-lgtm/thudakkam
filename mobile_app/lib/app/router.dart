import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../ui/features/account/account_screen.dart';
import '../ui/features/auth/login_screen.dart';
import '../ui/features/auth/register_screen.dart';
import '../ui/features/auth/reset_password_screen.dart';
import '../ui/features/onboarding/language_screen.dart';
import '../ui/features/onboarding/splash_screen.dart';
import '../ui/features/onboarding/welcome_screen.dart';
import 'providers.dart';

abstract final class Routes {
  static const splash = '/splash';
  static const language = '/language';
  static const welcome = '/welcome';
  static const register = '/register';
  static const login = '/login';
  static const forgotPassword = '/forgot-password';
  static const account = '/account';

  static const signedOutOnly = {welcome, register, login, forgotPassword};
}

/// Where the app should be, given the session and language state.
/// Returns null to stay on [location].
@visibleForTesting
String? redirectFor({
  required String location,
  required SessionStatus status,
  required bool hasLanguage,
}) {
  if (!hasLanguage) return location == Routes.language ? null : Routes.language;
  switch (status) {
    case SessionStatus.restoring:
    case SessionStatus.restoreFailed:
      return location == Routes.splash ? null : Routes.splash;
    case SessionStatus.signedIn:
      return location == Routes.account ? null : Routes.account;
    case SessionStatus.signedOut:
      return Routes.signedOutOnly.contains(location) ? null : Routes.welcome;
  }
}

final routerProvider = Provider<GoRouter>((ref) {
  final refresh = ValueNotifier<int>(0);
  ref
    ..listen(sessionProvider, (_, _) => refresh.value++)
    ..listen(localeProvider, (_, _) => refresh.value++)
    ..onDispose(refresh.dispose);

  final router = GoRouter(
    initialLocation: Routes.splash,
    refreshListenable: refresh,
    redirect: (context, state) => redirectFor(
      location: state.matchedLocation,
      status: ref.read(sessionProvider).status,
      hasLanguage: ref.read(localeProvider) != null,
    ),
    routes: [
      GoRoute(path: Routes.splash, builder: (_, _) => const SplashScreen()),
      GoRoute(path: Routes.language, builder: (_, _) => const LanguageScreen()),
      GoRoute(path: Routes.welcome, builder: (_, _) => const WelcomeScreen()),
      GoRoute(path: Routes.register, builder: (_, _) => const RegisterScreen()),
      GoRoute(path: Routes.login, builder: (_, _) => const LoginScreen()),
      GoRoute(
        path: Routes.forgotPassword,
        builder: (_, _) => const ResetPasswordScreen(),
      ),
      GoRoute(path: Routes.account, builder: (_, _) => const AccountScreen()),
    ],
  );
  ref.onDispose(router.dispose);
  return router;
});
