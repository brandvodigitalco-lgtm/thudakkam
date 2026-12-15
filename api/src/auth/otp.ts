/**
 * One-time codes (same rules as the Django backend, SECURITY.md §2, D-16):
 * 6 digits, HMAC-SHA256 hashed with OTP_HMAC_KEY, 5-minute expiry, single use, at most 5
 * attempts, 30-second resend cool-down, send limits per destination and per IP.
 */
import { createHmac, randomInt, randomUUID, timingSafeEqual } from "node:crypto";

import { config } from "../config.js";
import { AppError, rateLimited } from "../core/errors.js";
import type { Language } from "../core/i18n.js";
import { hit } from "../core/rateLimit.js";
import { getSetting } from "../core/settings.js";
import { one, pool, query, transaction, type Db } from "../db/pool.js";
import { sendEmail, sendSms } from "../notifications/providers.js";
import { otpEmail } from "../notifications/emailTemplates.js";
import { render } from "../notifications/templates.js";

export type Purpose = "register" | "login" | "phone_change" | "email_verify" | "guardian_invite" | "broker_invite" | "step_up" | "password_reset";

export interface OtpRecord {
  id: string;
  destination: string;
  purpose: Purpose;
  channel: "sms" | "email";
  created_at: Date;
  expires_at: Date;
  attempts: number;
  consumed_at: Date | null;
  token_used_at: Date | null;
  user_id: string | null;
}

export function hashCode(destination: string, purpose: string, code: string): string {
  return createHmac("sha256", config.otpHmacKey).update(`${destination}|${purpose}|${code}`).digest("hex");
}

const SEND_LIMIT = { message: "Too many verification codes requested. Please try again later.", code: "otp_rate_limited" };

async function checkSendLimits(destination: string, ip: string | null): Promise<void> {
  await hit(`otp:dest10m:${destination}`, await getSetting("auth.otp_send_limit_per_phone_10min"), 600, SEND_LIMIT);
  await hit(`otp:destday:${destination}`, await getSetting("auth.otp_send_limit_per_phone_day"), 86400, SEND_LIMIT);
  if (ip) await hit(`otp:ip:${ip}`, await getSetting("auth.otp_send_limit_per_ip_hour"), 3600, SEND_LIMIT);
}

/**
 * Create and send a code. Returns the record and the code; the code is only for the provider and
 * development tooling, never returned to clients outside development.
 */
/** Which channel codes for a signed-up member go to (see config.otpChannel). */
export const codeChannel = (): "sms" | "email" => config.otpChannel;

/** Which channel a member's codes go to: email while codes go by email, and always for members without a mobile number. */
export const memberCodeChannel = (user: { phone: string | null }): "sms" | "email" => (user.phone ? codeChannel() : "email");

/** Where a member's sign-in, step-up and reset codes go. */
export const codeDestination = (user: { phone: string | null; email: string }): string =>
  memberCodeChannel(user) === "email" ? user.email.trim().toLowerCase() : user.phone!;

/** Send a member a code on their channel. */
export function issueMemberOtp(
  user: { id: string; phone: string | null; email: string; preferred_language: Language },
  purpose: Purpose,
  opts: { ip?: string | null; device?: string } = {},
) {
  return issueOtp(codeDestination(user), purpose, { ...opts, channel: memberCodeChannel(user), userId: user.id, language: user.preferred_language });
}

export async function issueOtp(
  destination: string,
  purpose: Purpose,
  opts: { channel?: "sms" | "email"; userId?: string | null; ip?: string | null; device?: string; language?: Language; deliver?: boolean } = {},
): Promise<{ record: OtpRecord; code: string }> {
  const channel = opts.channel ?? "sms";
  const now = new Date();
  const latest = await one<{ resend_available_at: Date }>(
    pool,
    `SELECT resend_available_at FROM otp_verifications WHERE destination = $1 AND purpose = $2 AND consumed_at IS NULL
     ORDER BY created_at DESC LIMIT 1`,
    [destination, purpose],
  );
  if (latest && latest.resend_available_at > now) {
    const wait = Math.floor((latest.resend_available_at.getTime() - now.getTime()) / 1000) + 1;
    throw rateLimited("Please wait before requesting another code.", "otp_resend_too_soon", wait);
  }
  await checkSendLimits(destination, opts.ip ?? null);

  const code = randomInt(0, 1_000_000).toString().padStart(6, "0");
  const ttl = await getSetting("auth.otp_ttl_seconds");
  const cooldown = await getSetting("auth.otp_resend_cooldown_seconds");
  const record = await transaction(async (db) => {
    // Any earlier unused code for the same purpose stops working.
    await query(db, "UPDATE otp_verifications SET consumed_at = $3, updated_at = $3 WHERE destination = $1 AND purpose = $2 AND consumed_at IS NULL", [
      destination,
      purpose,
      now,
    ]);
    return (await one<OtpRecord>(
      db,
      `INSERT INTO otp_verifications (id, created_at, updated_at, channel, destination, purpose, code_hash, expires_at, attempts,
         consumed_at, token_used_at, resend_available_at, ip, device_fingerprint, user_id)
       VALUES ($1, $2, $2, $3, $4, $5, $6, $7, 0, NULL, NULL, $8, $9, $10, $11)
       RETURNING id, destination, purpose, channel, created_at, expires_at, attempts, consumed_at, token_used_at, user_id`,
      [
        randomUUID(),
        now,
        channel,
        destination,
        purpose,
        hashCode(destination, purpose, code),
        new Date(now.getTime() + ttl * 1000),
        new Date(now.getTime() + cooldown * 1000),
        opts.ip ?? null,
        (opts.device ?? "").slice(0, 128),
        opts.userId ?? null,
      ],
    ))!;
  });
  if (opts.deliver !== false) await deliver(record, code, opts.language ?? "en");
  return { record, code };
}

/**
 * Send the code. If the provider fails, the code is withdrawn and the caller gets 503
 * `otp_delivery_failed`. The log names the channel and error type only, never the destination or code.
 */
async function deliver(record: OtpRecord, code: string, language: Language): Promise<void> {
  const minutes = Math.max(1, Math.floor((record.expires_at.getTime() - record.created_at.getTime()) / 60000));
  const text = render("otp.sms", language, { code, minutes });
  try {
    if (record.channel === "email") {
      const email = otpEmail({ code, minutes, purpose: record.purpose, language, text });
      await sendEmail(record.destination, email.subject, email.text, { html: email.html, images: email.images });
    }
    else await sendSms(record.destination, text, "otp", { code, language });
  } catch (error) {
    console.error(`otp delivery failed channel=${record.channel} error=${(error as Error).name} ${error instanceof Error && error.name === "PhoneDeliveryError" ? error.message : ""}`);
    await pool.query("UPDATE otp_verifications SET consumed_at = now(), updated_at = now() WHERE id = $1", [record.id]);
    throw new AppError("We could not send the verification code right now. Please try again in a few minutes.", "otp_delivery_failed", 503);
  }
}

/**
 * Check and use up the latest code. Attempt counts and use are committed before an error is
 * raised, so a failed attempt is never rolled back.
 */
export async function verifyOtp(destination: string, purpose: Purpose, code: string): Promise<OtpRecord> {
  const maxAttempts = await getSetting("auth.otp_max_attempts");
  const run = async (client: Db) => {
    const now = new Date();
    const entered = (code ?? "").trim();
    const otp = await one<OtpRecord & { code_hash: string }>(
      client,
      `SELECT id, destination, purpose, channel, created_at, expires_at, attempts, consumed_at, token_used_at, user_id, code_hash
         FROM otp_verifications WHERE destination = $1 AND purpose = $2 AND consumed_at IS NULL
        ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
      [destination, purpose],
    );
    if (!otp) return new AppError("The verification code is incorrect or has expired.", "otp_invalid");
    const consume = () => query(client, "UPDATE otp_verifications SET consumed_at = $2, updated_at = $2 WHERE id = $1", [otp.id, now]);
    if (otp.expires_at <= now) {
      await consume();
      return new AppError("The verification code has expired. Request a new one.", "otp_expired");
    }
    if (otp.attempts >= maxAttempts) {
      await consume();
      return new AppError("Too many incorrect attempts. Request a new code.", "otp_locked");
    }
    const expected = Buffer.from(otp.code_hash);
    const given = Buffer.from(hashCode(destination, purpose, entered));
    if (!/^\d{6}$/.test(entered) || expected.length !== given.length || !timingSafeEqual(expected, given)) {
      const attempts = otp.attempts + 1;
      await query(client, "UPDATE otp_verifications SET attempts = $2, consumed_at = $3, updated_at = $4 WHERE id = $1", [
        otp.id,
        attempts,
        attempts >= maxAttempts ? now : null,
        now,
      ]);
      return new AppError("The verification code is incorrect or has expired.", "otp_invalid");
    }
    await consume();
    return { ...otp, consumed_at: now };
  };
  // Always its own transaction, so a wrong attempt is counted even if the caller's work fails.
  const result = await transaction(run);
  if (result instanceof AppError) throw result;
  const { code_hash: _hash, ...record } = result as OtpRecord & { code_hash?: string };
  return record;
}
