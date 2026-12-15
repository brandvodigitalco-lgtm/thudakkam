/**
 * Authenticator (TOTP) sign-in for admin roles, same rules as the Django backend: secrets
 * encrypted at rest, codes from the previous/current/next 30-second step, no code used twice,
 * 8 single-use recovery codes stored hashed, single-use 5-minute challenges.
 */
import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import { Secret, TOTP } from "otpauth";

import { config } from "../config.js";
import { AppError } from "../core/errors.js";
import { fernetDecrypt, fernetEncrypt } from "../core/fernet.js";
import { one, pool, query, type Db } from "../db/pool.js";
import { dumps, loads } from "./signing.js";
import { userById, type UserRow } from "./users.js";

const ISSUER = "THUDAKKAM";
const CHALLENGE_SALT = "thudakkam.auth.mfa-challenge";
const CHALLENGE_MAX_AGE = 300;
const RECOVERY_CODE_COUNT = 8;
const STEP = 30;

const hashRecovery = (code: string) => createHmac("sha256", config.otpHmacKey).update(code).digest("hex");

export async function createChallenge(userId: string, amr: string[], purpose: "setup" | "verify"): Promise<string> {
  const nonce = randomBytes(16).toString("base64url");
  await pool.query("INSERT INTO api_nonces (nonce, purpose, subject, expires_at) VALUES ($1, 'mfa_challenge', $2, now() + make_interval(secs => $3))", [
    nonce,
    userId,
    CHALLENGE_MAX_AGE,
  ]);
  return dumps({ uid: userId, amr, purpose, n: nonce }, CHALLENGE_SALT);
}

export async function readChallenge(token: string, purpose: "setup" | "verify", consume: boolean): Promise<{ user: UserRow; amr: string[] }> {
  const invalid = new AppError("Your sign-in attempt expired. Please start again.", "mfa_challenge_invalid", 401);
  const data = loads<{ uid: string; amr: string[]; purpose: string; n: string }>(token, CHALLENGE_SALT, CHALLENGE_MAX_AGE);
  if (!data || data.purpose !== purpose || typeof data.n !== "string") throw invalid;
  const live = consume
    ? await one(pool, "DELETE FROM api_nonces WHERE nonce = $1 AND purpose = 'mfa_challenge' AND subject = $2 AND expires_at > now() RETURNING nonce", [data.n, data.uid])
    : await one(pool, "SELECT 1 FROM api_nonces WHERE nonce = $1 AND purpose = 'mfa_challenge' AND subject = $2 AND expires_at > now()", [data.n, data.uid]);
  if (!live) throw invalid;
  const user = await userById(pool, data.uid);
  if (!user || user.status !== "active") throw invalid;
  return { user, amr: Array.isArray(data.amr) ? data.amr : [] };
}

interface Device {
  id: string;
  secret_encrypted: string;
  confirmed_at: Date | null;
  last_used_timecode: string | null;
  recovery_code_hashes: string[];
}

const device = (db: Db, userId: string, confirmed?: boolean) =>
  one<Device>(
    db,
    `SELECT id, secret_encrypted, confirmed_at, last_used_timecode, recovery_code_hashes FROM mfa_devices
      WHERE user_id = $1 ${confirmed === undefined ? "" : confirmed ? "AND confirmed_at IS NOT NULL" : "AND confirmed_at IS NULL"} LIMIT 1`,
    [userId],
  );

export async function hasConfirmedDevice(userId: string): Promise<boolean> {
  return Boolean(await device(pool, userId, true));
}

export async function beginSetup(user: UserRow): Promise<{ secret: string; otpauth_uri: string }> {
  const existing = await device(pool, user.id);
  if (existing?.confirmed_at) throw new AppError("An authenticator is already set up for this account.", "mfa_already_enabled", 409);
  const secret = new Secret({ size: 20 }).base32;
  const encrypted = fernetEncrypt(config.fieldEncryptionKey, secret);
  if (existing) {
    await query(pool, "UPDATE mfa_devices SET secret_encrypted = $2, updated_at = now() WHERE id = $1", [existing.id, encrypted]);
  } else {
    await query(
      pool,
      `INSERT INTO mfa_devices (id, created_at, updated_at, type, secret_encrypted, confirmed_at, last_used_at, last_used_timecode, recovery_code_hashes, user_id)
       VALUES (gen_random_uuid(), now(), now(), 'totp', $1, NULL, NULL, NULL, '[]', $2)`,
      [encrypted, user.id],
    );
  }
  const totp = new TOTP({ issuer: ISSUER, label: user.email, secret: Secret.fromBase32(secret), period: STEP, digits: 6, algorithm: "SHA1" });
  return { secret, otpauth_uri: totp.toString() };
}

/** Accept a code from the previous, current or next step, never one at or before the last used step. */
async function checkCode(db: Db, dev: Device, code: string): Promise<boolean> {
  const entered = (code ?? "").trim();
  if (!/^\d{6}$/.test(entered)) return false;
  const totp = new TOTP({ secret: Secret.fromBase32(fernetDecrypt(config.fieldEncryptionKey, dev.secret_encrypted)), period: STEP, digits: 6, algorithm: "SHA1" });
  const current = Math.floor(Date.now() / 1000 / STEP);
  for (const offset of [-1, 0, 1]) {
    const timecode = current + offset;
    const expected = Buffer.from(totp.generate({ timestamp: timecode * STEP * 1000 }));
    if (expected.length === 6 && timingSafeEqual(expected, Buffer.from(entered))) {
      // Claim the step atomically, so a code cannot be used twice even by parallel requests.
      const claimed = await one(
        db,
        `UPDATE mfa_devices SET last_used_timecode = $2, last_used_at = now(), updated_at = now()
          WHERE id = $1 AND (last_used_timecode IS NULL OR last_used_timecode < $2) RETURNING id`,
        [dev.id, timecode],
      );
      return Boolean(claimed);
    }
  }
  return false;
}

export async function confirmSetup(db: Db, userId: string, code: string): Promise<string[]> {
  const dev = await device(db, userId, false);
  if (!dev || !(await checkCode(db, dev, code))) throw new AppError("The authenticator code is incorrect.", "mfa_code_invalid");
  const codes = Array.from({ length: RECOVERY_CODE_COUNT }, () => randomBytes(5).toString("hex"));
  await query(db, "UPDATE mfa_devices SET recovery_code_hashes = $2, confirmed_at = now(), updated_at = now() WHERE id = $1", [
    dev.id,
    JSON.stringify(codes.map(hashRecovery)),
  ]);
  return codes;
}

/** Returns the method used: "totp" or "recovery". */
export async function verifyMfa(userId: string, code = "", recoveryCode = ""): Promise<"totp" | "recovery"> {
  const dev = await device(pool, userId, true);
  if (!dev) throw new AppError("No authenticator is set up for this account.", "mfa_not_enabled");
  if (code && (await checkCode(pool, dev, code))) return "totp";
  if (recoveryCode) {
    const hashed = hashRecovery(recoveryCode.trim().toLowerCase());
    // Remove the code in one statement, so it can be used only once.
    const used = await one(
      pool,
      `UPDATE mfa_devices SET recovery_code_hashes = recovery_code_hashes - $2, updated_at = now()
        WHERE id = $1 AND recovery_code_hashes ? $2 RETURNING id`,
      [dev.id, hashed],
    );
    if (used) return "recovery";
  }
  throw new AppError("The authenticator code is incorrect.", "mfa_code_invalid");
}
