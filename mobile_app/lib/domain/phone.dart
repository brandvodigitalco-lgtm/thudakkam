/// Indian mobile number helpers (D-1: +91 at launch). The backend validates
/// again with libphonenumber; this only gives fast feedback in the form.
library;

final _indianMobile = RegExp(r'^[6-9]\d{9}$');

/// Normalises what a user typed to E.164 (`+919876543210`), or returns null.
String? toE164India(String input) {
  var digits = input.replaceAll(RegExp(r'\D'), '');
  if (digits.length == 12 && digits.startsWith('91')) {
    digits = digits.substring(2);
  }
  if (digits.length == 11 && digits.startsWith('0')) {
    digits = digits.substring(1);
  }
  return _indianMobile.hasMatch(digits) ? '+91$digits' : null;
}

/// `+919876543210` → `+91 98765 43210` (for showing the user their own number).
String formatIndianPhone(String e164) {
  if (!e164.startsWith('+91') || e164.length != 13) return e164;
  final n = e164.substring(3);
  return '+91 ${n.substring(0, 5)} ${n.substring(5)}';
}
