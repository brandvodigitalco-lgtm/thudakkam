/**
 * Turns what a person types into +91XXXXXXXXXX. The backend validates again; this only gives quick
 * feedback and a consistent format. Returns null when it cannot be an Indian mobile number.
 */
export function toIndianE164(input: string): string | null {
  let digits = input.replace(/[^\d+]/g, "");
  if (digits.startsWith("+")) {
    if (!digits.startsWith("+91")) return null;
    digits = digits.slice(3);
  } else if (digits.length === 12 && digits.startsWith("91")) {
    digits = digits.slice(2);
  } else if (digits.length === 11 && digits.startsWith("0")) {
    digits = digits.slice(1);
  }
  return /^[6-9]\d{9}$/.test(digits) ? `+91${digits}` : null;
}

/** Sign-in accepts a mobile number or an email: normalise only what looks like a phone number. */
export function normaliseIdentifier(input: string): string {
  const trimmed = input.trim();
  if (trimmed.includes("@")) return trimmed;
  return toIndianE164(trimmed) ?? trimmed;
}
