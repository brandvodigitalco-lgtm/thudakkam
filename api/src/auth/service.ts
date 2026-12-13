/**
 * Registration, sign-in and account recovery (same rules as the Django backend: D-1, D-15, D-16).
 *
 * D-16: every account has a password AND a verified mobile number. Every sign-in needs both: the
 * password, then a code sent to the registered mobile. Privileged roles add authenticator MFA.
 * Password recovery needs a code sent by SMS AND a code sent by email.
 */
import { randomUUID, timingSafeEqual } from "node:crypto";

import type { FastifyRequest } from "fastify";

import { audit } from "../core/audit.js";
import { AppError, conflict, forbidden, ValidationError } from "../core/errors.js";
import { requireFeature } from "../core/features.js";
import { getSetting } from "../core/settings.js";
import { one, pool, query, transaction, type Db } from "../db/pool.js";
import { liftExpired } from "../moderation/actions.js";
import { notify } from "../notifications/notify.js";
import type { IssuedTokens } from "./jwt.js";
import { createChallenge, hasConfirmedDevice } from "./mfa.js";
import { codeChannel, codeDestination, issueOtp, verifyOtp, type OtpRecord } from "./otp.js";
import { checkPassword, checkPasswordPolicy, equaliseTiming, makePassword } from "./passwords.js";
import { tryNormalizePhone } from "./phone.js";
import { revokeAllSessions, startSession, tokensFor } from "./sessions.js";
import { dumps, loads, saltedHmac } from "./signing.js";
import {
  hasUsablePassword,
  isActive,
  isLocked,
  isPrivileged,
  roleCodes,
  SELF_REGISTRATION_ROLES,
  userByEmail,
  userById,
  userByPhone,
  type UserRow,
} from "./users.js";

const VERIFICATION_SALT = "thudakkam.auth.verification";
const LOGIN_CHALLENGE_SALT = "thudakkam.auth.login";

// ------------------------------------------------------------------ verification tokens

/**
 * Proof that a sign-up code was entered. With codes by email (OTP_CHANNEL=email) the code went to
 * the email address, so the (not yet verified) mobile number travels in the signed token.
 */
export function createVerificationToken(record: Pick<OtpRecord, "id" | "destination" | "purpose">, phone?: string): string {
  return dumps({ otp: record.id, dest: record.destination, purpose: record.purpose, ...(phone ? { phone } : {}) }, VERIFICATION_SALT);
}

interface RedeemedVerification {
  id: string;
  destination: string;
  channel: "sms" | "email";
  phone: string | null;
}

async function redeemVerificationToken(db: Db, token: string, purpose: string): Promise<RedeemedVerification> {
  const invalid = new AppError("Your verification has expired. Please verify again.", "verification_token_invalid");
  const data = loads<{ otp: string; dest: string; purpose: string; phone?: string }>(
    token,
    VERIFICATION_SALT,
    await getSetting("auth.registration_token_ttl_seconds"),
  );
  if (!data || data.purpose !== purpose) throw invalid;
  const row = await one<{ id: string; destination: string; channel: "sms" | "email" }>(
    db,
    `UPDATE otp_verifications SET token_used_at = now(), updated_at = now()
      WHERE id = $1 AND destination = $2 AND purpose = $3 AND consumed_at IS NOT NULL AND token_used_at IS NULL
      RETURNING id, destination, channel`,
    [data.otp, data.dest, purpose],
  );
  if (!row) throw invalid;
  // An email code may come with an unverified mobile number, or none (email-only sign-up).
  return { ...row, phone: row.channel === "email" ? (data.phone ?? null) : null };
}

// ------------------------------------------------------------------ registration

export async function grantRole(db: Db, userId: string, code: string, grantedBy: string | null = null): Promise<void> {
  await query(
    db,
    `INSERT INTO user_roles (id, created_at, updated_at, granted_at, revoked_at, granted_by_id, revoked_by_id, role_id, user_id)
     SELECT $1, now(), now(), now(), NULL, $2, NULL, r.id, $3 FROM roles r
      WHERE r.code = $4 AND NOT EXISTS (
        SELECT 1 FROM user_roles ur WHERE ur.user_id = $3 AND ur.role_id = r.id AND ur.revoked_at IS NULL)`,
    [randomUUID(), grantedBy, userId, code],
  );
}

export interface RegisterInput {
  verification_token: string;
  full_name: string;
  email: string;
  account_type: string;
  preferred_language: "en" | "ml";
  is_adult_confirmed: boolean;
  terms_version: string;
  password: string;
  device_name: string;
  platform: string;
}

export async function register(input: RegisterInput, request: FastifyRequest): Promise<{ userId: string; tokens: IssuedTokens }> {
  await requireFeature("registration");
  if (!(SELF_REGISTRATION_ROLES as readonly string[]).includes(input.account_type)) {
    throw new ValidationError({ account_type: ["Choose a valid account type."] });
  }
  if (!input.is_adult_confirmed) throw new ValidationError({ is_adult_confirmed: ["You must be 18 or older to use THUDAKKAM."] });
  if (input.terms_version !== (await getSetting("auth.terms_version"))) {
    throw new ValidationError({ terms_version: ["Please accept the current terms and privacy policy."] });
  }
  if (!input.password) throw new ValidationError({ password: ["Create a password for your account."] });
  const email = input.email.trim().toLowerCase();

  return transaction(async (db) => {
    const otp = await redeemVerificationToken(db, input.verification_token, "register");
    // A code sent by SMS proves the mobile number; one sent by email proves the email address.
    const byEmail = otp.channel === "email";
    const phone: string | null = byEmail ? otp.phone : otp.destination;
    if (byEmail && otp.destination !== email) {
      throw new ValidationError({ email: ["Use the same email address that you verified."] });
    }
    if (phone && (await userByPhone(db, phone))) throw conflict("This mobile number is already registered. Please sign in.", "phone_taken");
    if (await userByEmail(db, email)) throw conflict("This email address is already registered.", "email_taken");
    checkPasswordPolicy(input.password, { email });

    const userId = randomUUID();
    const now = new Date();
    try {
      await query(db, "SAVEPOINT create_user");
      await query(
        db,
        `INSERT INTO users (id, password, last_login, is_superuser, phone, phone_verified_at, email, email_verified_at, full_name,
           preferred_language, status, is_adult_confirmed_at, terms_version_accepted, failed_login_count, locked_until, last_login_ip,
           is_staff, created_at, updated_at, deleted_at, country_of_residence_id)
         VALUES ($1, $2, NULL, false, $3, $9, $5, $10, $6, $7, 'active', $4, $8, 0, NULL, NULL, false, $4, $4, NULL, NULL)`,
        [
          userId,
          await makePassword(input.password),
          phone,
          now,
          email,
          input.full_name.trim(),
          input.preferred_language,
          input.terms_version,
          byEmail ? null : now,
          byEmail ? now : null,
        ],
      );
    } catch (error) {
      if ((error as { code?: string }).code === "23505") {
        await query(db, "ROLLBACK TO SAVEPOINT create_user");
        throw conflict("This mobile number or email is already registered.", "conflict");
      }
      throw error;
    }
    await query(db, "UPDATE otp_verifications SET user_id = $2 WHERE id = $1", [otp.id, userId]);
    await grantRole(db, userId, input.account_type);
    await audit(db, "auth.register", { actorId: userId, targetType: "authentication.user", targetId: userId, after: { account_type: input.account_type } }, request);
    await notify(db, userId, "account", "welcome.title", "welcome.body");
    const session = await startSession(db, userId, ["pwd", "otp"], request, { name: input.device_name, platform: input.platform });
    return { userId, tokens: await tokensFor(db, userId, session) };
  });
}

// ------------------------------------------------------------------ sign-in

export async function registerFailure(user: UserRow): Promise<void> {
  const max = await getSetting("auth.max_failed_logins");
  const lockMinutes = await getSetting("auth.lockout_minutes");
  // One statement, so parallel wrong attempts all count.
  await pool.query(
    `UPDATE users SET
       locked_until = CASE WHEN failed_login_count + 1 >= $2 THEN now() + make_interval(mins => $3) ELSE locked_until END,
       failed_login_count = CASE WHEN failed_login_count + 1 >= $2 THEN 0 ELSE failed_login_count + 1 END,
       updated_at = now()
     WHERE id = $1`,
    [user.id, max, lockMinutes],
  );
}

export async function findUserByIdentifier(identifier: string): Promise<UserRow | undefined> {
  const value = (identifier ?? "").trim();
  if (value.includes("@")) return userByEmail(pool, value);
  const phone = await tryNormalizePhone(value);
  return phone ? userByPhone(pool, phone) : undefined;
}

const credentialsInvalid = () => new AppError("The mobile number or email, or the password, is incorrect.", "credentials_invalid");
const locked = () => new AppError("Too many failed attempts. Please try again later.", "account_locked", 429);
const suspended = () => forbidden("This account is not active. Contact support for help.", "account_suspended");

/** Changes whenever the password changes, so a pending sign-in stops working after a reset. */
const passwordFingerprint = (user: Pick<UserRow, "password">) => saltedHmac(LOGIN_CHALLENGE_SALT, user.password).slice(0, 24);

export function createLoginChallenge(user: UserRow): string {
  return dumps({ u: user.id, p: passwordFingerprint(user) }, LOGIN_CHALLENGE_SALT);
}

export async function readLoginChallenge(challenge: string): Promise<UserRow> {
  const invalid = new AppError("Your sign-in has expired. Please enter your password again.", "login_challenge_invalid");
  const data = loads<{ u: string; p: string }>(challenge, LOGIN_CHALLENGE_SALT, await getSetting("auth.login_challenge_ttl_seconds"));
  if (!data || typeof data.u !== "string" || !/^[0-9a-f-]{36}$/.test(data.u)) throw invalid;
  const user = await userById(pool, data.u);
  if (!user) throw invalid;
  const expected = Buffer.from(passwordFingerprint(user));
  const given = Buffer.from(String(data.p ?? ""));
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) throw invalid;
  return user;
}

/** Lift temporary suspensions whose end time has passed (moderation rule, checked at sign-in). */
async function liftExpiredSuspension(user: UserRow): Promise<UserRow> {
  if (!(await liftExpired(user.id))) return user; // a temporary suspension may have ended
  return (await userById(pool, user.id)) ?? user;
}

/**
 * Step 1 (D-16): identifier + password. Unknown identifiers, accounts without a password and
 * wrong passwords all get the same answer, so it does not reveal whether an account exists.
 */
export async function startLogin(identifier: string, password: string, request: FastifyRequest): Promise<{ user: UserRow; challenge: string }> {
  let user = await findUserByIdentifier(identifier);
  if (!user || !hasUsablePassword(user)) {
    await equaliseTiming(password);
    if (user) await registerFailure(user);
    throw credentialsInvalid();
  }
  if (isLocked(user)) throw locked();
  if (!(await checkPassword(password, user.password))) {
    await registerFailure(user);
    await audit(pool, "auth.login_failed", { targetType: "authentication.user", targetId: user.id, reasonCode: "bad_password" }, request);
    throw credentialsInvalid();
  }
  if (user.status === "suspended") user = await liftExpiredSuspension(user);
  if (!isActive(user)) throw suspended();
  return { user, challenge: createLoginChallenge(user) };
}

export type LoginResult = IssuedTokens | { mfa_required: true; challenge: string } | { mfa_setup_required: true; challenge: string };

/** Step 2: the mobile code. Tokens, or an authenticator challenge for admins. */
export async function completeLogin(
  challenge: string,
  code: string,
  request: FastifyRequest,
  device: { name: string; platform: string },
): Promise<LoginResult> {
  const user = await readLoginChallenge(challenge);
  if (isLocked(user)) throw locked();
  if (!isActive(user)) throw suspended();
  let otp: OtpRecord;
  try {
    otp = await verifyOtp(codeDestination(user), "login", code);
  } catch (error) {
    await registerFailure(user);
    throw error;
  }
  // Members who signed up while codes went by email prove their mobile number at their first phone code.
  if (otp.channel === "sms" && !user.phone_verified_at) {
    await pool.query("UPDATE users SET phone_verified_at = now(), updated_at = now() WHERE id = $1 AND phone_verified_at IS NULL", [user.id]);
  }
  const amr = ["pwd", "otp"];
  await pool.query("UPDATE users SET failed_login_count = 0, locked_until = NULL, last_login = now(), last_login_ip = $2 WHERE id = $1", [
    user.id,
    request.clientIp,
  ]);
  const roles = await roleCodes(pool, user.id);
  if (isPrivileged(roles)) {
    if (await hasConfirmedDevice(user.id)) return { mfa_required: true, challenge: await createChallenge(user.id, amr, "verify") };
    return { mfa_setup_required: true, challenge: await createChallenge(user.id, amr, "setup") };
  }
  return transaction(async (db) => {
    const session = await startSession(db, user.id, amr, request, { name: device.name, platform: device.platform });
    await audit(db, "auth.login", { actorId: user.id, targetType: "authentication.usersession", targetId: session.id }, request);
    return tokensFor(db, user.id, session);
  });
}

/** Admin sign-in after the authenticator step: the session records both factors and the method. */
export async function completeMfa(db: Db, user: UserRow, amr: string[], method: "totp" | "recovery", request: FastifyRequest): Promise<IssuedTokens> {
  const session = await startSession(db, user.id, [...amr, "mfa", method], request);
  await audit(db, "auth.login", { actorId: user.id, targetType: "authentication.usersession", targetId: session.id, after: { mfa: method } }, request);
  return tokensFor(db, user.id, session);
}

// ------------------------------------------------------------------ recovery

/**
 * Send a code by SMS AND by email (only the email one while codes go by email). Always looks the
 * same to the caller. Codes only for dev tooling.
 */
export async function requestPasswordReset(identifier: string, request: FastifyRequest): Promise<{ sms?: string; email: string } | null> {
  const user = await findUserByIdentifier(identifier);
  if (!user || !isActive(user)) return null;
  try {
    const sms =
      codeChannel() === "sms" && user.phone ? await issueOtp(user.phone, "password_reset", { userId: user.id, ip: request.clientIp, language: user.preferred_language }) : null;
    const email = await issueOtp(user.email.toLowerCase(), "password_reset", {
      channel: "email",
      userId: user.id,
      ip: request.clientIp,
      language: user.preferred_language,
    });
    await audit(pool, "auth.password_reset_requested", { targetType: "authentication.user", targetId: user.id }, request);
    return { ...(sms ? { sms: sms.code } : {}), email: email.code };
  } catch (error) {
    // A cooldown, send limit or provider outage must not reveal that the account exists.
    if (!(error instanceof AppError)) throw error;
    await audit(pool, "auth.password_reset_not_sent", { targetType: "authentication.user", targetId: user.id, reasonCode: error.code }, request);
    return null;
  }
}

export async function resetPassword(
  input: { identifier: string; sms_code?: string; email_code: string; new_password: string },
  request: FastifyRequest,
): Promise<void> {
  const invalid = new AppError("The verification code is incorrect or has expired.", "otp_invalid");
  const user = await findUserByIdentifier(input.identifier);
  if (!user || !isActive(user)) throw invalid;
  checkPasswordPolicy(input.new_password, user);
  // Check both codes; each failure counts against that code's own attempt limit.
  const errors: unknown[] = [];
  const checks: Array<readonly [string, string]> = [[user.email.toLowerCase(), input.email_code]];
  if (codeChannel() === "sms" && user.phone) checks.unshift([user.phone, input.sms_code ?? ""]);
  for (const [destination, code] of checks) {
    try {
      await verifyOtp(destination, "password_reset", code);
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length) throw errors[0];
  const hash = await makePassword(input.new_password);
  await transaction(async (db) => {
    await query(db, "UPDATE users SET password = $2, failed_login_count = 0, locked_until = NULL, updated_at = now() WHERE id = $1", [user.id, hash]);
    const revoked = await revokeAllSessions(db, user.id, "password_reset");
    await audit(db, "auth.password_reset", { actorId: user.id, targetType: "authentication.user", targetId: user.id, after: { sessions_revoked: revoked } }, request);
    await notify(db, user.id, "security", "security.password_changed.title", "security.password_changed.body");
  });
}
