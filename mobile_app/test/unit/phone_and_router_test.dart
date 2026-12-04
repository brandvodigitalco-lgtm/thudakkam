import 'package:flutter_test/flutter_test.dart';
import 'package:thudakkam/app/providers.dart';
import 'package:thudakkam/app/router.dart';
import 'package:thudakkam/domain/phone.dart';

void main() {
  group('toE164India', () {
    test('accepts common ways of typing an Indian mobile number', () {
      expect(toE164India('9876543210'), '+919876543210');
      expect(toE164India('98765 43210'), '+919876543210');
      expect(toE164India('+91 98765-43210'), '+919876543210');
      expect(toE164India('919876543210'), '+919876543210');
      expect(toE164India('09876543210'), '+919876543210');
    });

    test('rejects numbers that are not Indian mobiles', () {
      expect(toE164India(''), isNull);
      expect(toE164India('12345'), isNull);
      expect(toE164India('5876543210'), isNull); // mobiles start 6-9
      expect(toE164India('98765432101'), isNull);
    });

    test('formats for display', () {
      expect(formatIndianPhone('+919876543210'), '+91 98765 43210');
      expect(formatIndianPhone('+971501234567'), '+971501234567');
    });
  });

  group('redirectFor', () {
    String? go(String at, SessionStatus status, {bool language = true}) =>
        redirectFor(location: at, status: status, hasLanguage: language);

    test('language choice comes first', () {
      expect(
        go(Routes.splash, SessionStatus.restoring, language: false),
        Routes.language,
      );
      expect(
        go(Routes.language, SessionStatus.signedIn, language: false),
        isNull,
      );
    });

    test('splash is held while the session is restoring or failed', () {
      expect(go(Routes.welcome, SessionStatus.restoring), Routes.splash);
      expect(go(Routes.splash, SessionStatus.restoreFailed), isNull);
    });

    test('signed-in users only see their account', () {
      expect(go(Routes.login, SessionStatus.signedIn), Routes.account);
      expect(go(Routes.language, SessionStatus.signedIn), Routes.account);
      expect(go(Routes.account, SessionStatus.signedIn), isNull);
    });

    test('signed-out users cannot reach the account screen', () {
      expect(go(Routes.account, SessionStatus.signedOut), Routes.welcome);
      expect(go(Routes.splash, SessionStatus.signedOut), Routes.welcome);
      expect(go(Routes.register, SessionStatus.signedOut), isNull);
      expect(go(Routes.login, SessionStatus.signedOut), isNull);
    });
  });
}
