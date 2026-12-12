/**
 * Exact money arithmetic in whole paise (hundredths). Amounts come from Postgres NUMERIC(12,2) as
 * strings and go back as strings with two decimals; floating point is never used for money.
 */

/** "299", "299.5", "299.50" → 29950. Null when the text is not a plain decimal number or has
 * non-zero digits beyond two decimals (such a value can never equal a stored amount). */
export function toCents(value: string | number): number | null {
  const text = String(value).trim();
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) return null;
  const [, sign, whole, frac = ""] = match;
  if (frac.length > 2 && /[1-9]/.test(frac.slice(2))) return null;
  const cents = Number(whole) * 100 + Number((frac + "00").slice(0, 2));
  if (!Number.isSafeInteger(cents)) return null;
  return sign ? -cents : cents;
}

export function fromCents(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
}

/** num / den rounded half up, for non-negative integers. */
export function divHalfUp(num: number, den: number): number {
  return Number((2n * BigInt(num) + BigInt(den)) / (2n * BigInt(den)));
}
