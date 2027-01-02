/**
 * Signed, time-limited values (registration verification tokens and sign-in challenges), like
 * Django's signing.dumps/loads: base64url(JSON) + timestamp + HMAC-SHA256, keyed per purpose.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

import { config } from "../config.js";

const b64 = (data: Buffer | string) => Buffer.from(data).toString("base64url");

function mac(salt: string, value: string): string {
  const key = createHmac("sha256", config.signingKey).update(`thudakkam.signing.${salt}`).digest();
  return b64(createHmac("sha256", key).update(value).digest());
}

export function dumps(payload: unknown, salt: string, now = Date.now()): string {
  const value = `${b64(JSON.stringify(payload))}:${Math.floor(now / 1000).toString(36)}`;
  return `${value}:${mac(salt, value)}`;
}

/** Returns the payload, or null if the signature is wrong or it is older than maxAgeSeconds. */
export function loads<T>(token: string, salt: string, maxAgeSeconds: number, now = Date.now()): T | null {
  const parts = (token ?? "").split(":");
  if (parts.length !== 3) return null;
  const [data, stamp, signature] = parts as [string, string, string];
  const expected = Buffer.from(mac(salt, `${data}:${stamp}`));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  const issued = Number.parseInt(stamp, 36);
  if (!Number.isFinite(issued) || now / 1000 - issued > maxAgeSeconds) return null;
  try {
    return JSON.parse(Buffer.from(data, "base64url").toString("utf8")) as T;
  } catch {
    return null;
  }
}

/** HMAC of a value for comparisons (Django's salted_hmac). */
export function saltedHmac(salt: string, value: string): string {
  const key = createHmac("sha256", config.signingKey).update(`thudakkam.hmac.${salt}`).digest();
  return createHmac("sha256", key).update(value).digest("hex");
}
