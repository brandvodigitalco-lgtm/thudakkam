/** Sign-in and account endpoints (API_SPECIFICATION §2.1), ported from authentication/views.py. */
import type { FastifyInstance, FastifyRequest } from "fastify";

import { route } from "../app.js";
import { adminPermissions } from "../auth/permissions.js";
import { codeChannel, issueMemberOtp, issueOtp, memberCodeChannel } from "../auth/otp.js";
import { normalizePhone } from "../auth/phone.js";
import { beginSetup, confirmSetup, readChallenge, verifyMfa } from "../auth/mfa.js";
import {
  completeLogin,
  completeMfa,
  createVerificationToken,
  readLoginChallenge,
  register,
  requestPasswordReset,
  resetPassword,
  startLogin,
} from "../auth/service.js";
import { blacklistQuietly, revokeAllSessions, revokeSession, rotateRefresh } from "../auth/sessions.js";
import { hasUsablePassword, roleCodes, userById, workspaces } from "../auth/users.js";
import { verifyOtp } from "../auth/otp.js";
import { config } from "../config.js";
import { audit } from "../core/audit.js";
import { AppError, forbidden, notAuthenticated, ValidationError } from "../core/errors.js";
import { requireFeature } from "../core/features.js";
import { getSetting } from "../core/settings.js";
import { boolean, choice, digits, email, parse, string } from "../core/validate.js";
import { one, pool, query, transaction } from "../db/pool.js";

const PLATFORMS = ["android", "ios", "web"] as const;

/** Only in local development with the console SMS provider: echo the code to ease testing. */
function devCode(code: string): { dev_code?: string } {
  return config.environment === "development" && config.smsProvider === "console" ? { dev_code: code } : {};
}

async function otpMeta() {
  return {
    expires_in: await getSetting("auth.otp_ttl_seconds"),
    resend_available_in: await getSetting("auth.otp_resend_cooldown_seconds"),
  };
}

const maskPhone = (phone: string) => (phone.length > 6 ? `${phone.slice(0, 3)} ••••• ${phone.slice(-3)}` : "•••");

const maskEmail = (email: string) => {
  const [name = "", domain = ""] = email.split("@");
  return `${name.slice(0, 2)}•••@${domain}`;
};

/** Where codes went, for the apps' "we sent a code to …" text. */
const codeHint = (user: { phone: string | null; email: string }) =>
  memberCodeChannel(user) === "email" ? maskEmail(user.email) : maskPhone(user.phone!);
const sentMessage = (channel: "sms" | "email" = codeChannel()) =>
  channel === "email" ? "A verification code has been sent to your email." : "A verification code has been sent to your mobile number.";

async function sendLoginOtp(
  request: FastifyRequest,
  user: { id: string; phone: string | null; email: string; preferred_language: "en" | "ml" },
  challenge: string,
) {
  const { code } = await issueMemberOtp(user, "login", { ip: request.clientIp, device: String(request.headers["x-device-id"] ?? "") });
  // phone_hint keeps its name for older app versions; it holds the masked email while codes go by email.
  return { otp_required: true, challenge, phone_hint: codeHint(user), code_channel: memberCodeChannel(user), ...(await otpMeta()), ...devCode(code) };
}

export async function meData(userId: string) {
  const user = await one<{
    id: string;
    full_name: string;
    phone: string | null;
    email: string;
    email_verified_at: Date | null;
    preferred_language: string;
    status: string;
    password: string;
    created_at: Date;
    mfa: boolean;
  }>(
    pool,
    `SELECT u.id, u.full_name, u.phone, u.email, u.email_verified_at, u.preferred_language, u.status, u.password, u.created_at,
            EXISTS (SELECT 1 FROM mfa_devices d WHERE d.user_id = u.id AND d.confirmed_at IS NOT NULL) AS mfa
       FROM users u WHERE u.id = $1`,
    [userId],
  );
  if (!user) throw notAuthenticated();
  const roles = await roleCodes(pool, userId);
  return {
    id: user.id,
    full_name: user.full_name,
    phone: user.phone,
    email: user.email,
    email_verified_at: user.email_verified_at,
    preferred_language: user.preferred_language,
    status: user.status,
    roles: [...roles].sort(),
    workspaces: workspaces(roles),
    admin_permissions: await adminPermissions(pool, roles),
    has_password: hasUsablePassword(user),
    mfa_enabled: user.mfa,
    created_at: user.created_at,
  };
}

export function registerAuth(app: FastifyInstance): void {
  const auth = { scope: "auth" as const };

  route(
    app,
    "POST",
    "auth/send-otp/",
    "optional",
    async (request) => {
      const body = parse(
        { phone: string({ max: 20, required: false }), email: email({ required: false }), purpose: choice(["register", "step_up"] as const) },
        request.body,
      );
      if (body.purpose === "register") await requireFeature("registration");
      const meta = await otpMeta();
      const device = String(request.headers["x-device-id"] ?? "");
      if (body.purpose === "step_up") {
        if (!request.user) throw new AppError("Please sign in first.", "not_authenticated", 401);
        const user = (await userById(pool, request.user.id))!;
        const { code } = await issueMemberOtp(user, "step_up", { ip: request.clientIp, device });
        const channel = memberCodeChannel(user);
        return { data: { ...meta, code_channel: channel, ...devCode(code) }, message: sentMessage(channel) };
      }
      // Sign-up with an email only (no mobile number), or with a mobile number while codes go by
      // email (stop-gap until WhatsApp): the code goes to the email and the mobile, if given, is
      // checked for format only.
      if (!body.phone || codeChannel() === "email") {
        if (!body.email) throw new ValidationError({ email: ["Enter your email address."] });
        if (body.phone) await normalizePhone(body.phone);
        const address = body.email.trim().toLowerCase();
        const { code } = await issueOtp(address, "register", { channel: "email", ip: request.clientIp, device, language: request.lang });
        return { data: { ...meta, code_channel: "email", ...devCode(code) }, message: sentMessage("email") };
      }
      const phone = await normalizePhone(body.phone);
      const { code } = await issueOtp(phone, "register", { ip: request.clientIp, device, language: request.lang });
      return { data: { ...meta, code_channel: "sms", ...devCode(code) }, message: sentMessage() };
    },
    auth,
  );

  route(
    app,
    "POST",
    "auth/verify-otp/",
    "none",
    async (request) => {
      const body = parse(
        { phone: string({ max: 20, required: false }), email: email({ required: false }), purpose: choice(["register"] as const), code: digits(6) },
        request.body,
      );
      if (!body.phone || codeChannel() === "email") {
        if (!body.email) throw new ValidationError({ email: ["Enter your email address."] });
        const phone = body.phone ? await normalizePhone(body.phone) : undefined;
        const record = await verifyOtp(body.email.trim().toLowerCase(), body.purpose, body.code);
        return {
          data: {
            verification_token: createVerificationToken(record, phone),
            expires_in: await getSetting("auth.registration_token_ttl_seconds"),
            code_channel: "email",
          },
          message: "Email address verified.",
        };
      }
      const phone = await normalizePhone(body.phone);
      const record = await verifyOtp(phone, body.purpose, body.code);
      return {
        data: {
          verification_token: createVerificationToken(record),
          expires_in: await getSetting("auth.registration_token_ttl_seconds"),
          code_channel: "sms",
        },
        message: "Mobile number verified.",
      };
    },
    auth,
  );

  route(
    app,
    "POST",
    "auth/register/",
    "none",
    async (request) => {
      const body = parse(
        {
          verification_token: string({ max: 500 }),
          full_name: string({ max: 150, min: 2 }),
          email: email(),
          account_type: choice(["candidate", "guardian", "broker_owner"] as const),
          preferred_language: choice(["en", "ml"] as const, { default: "en" }),
          is_adult_confirmed: boolean(),
          terms_version: string({ max: 20 }),
          password: string({ max: 128, trim: false }),
          device_name: string({ max: 120, required: false, allowBlank: true }),
          platform: choice(PLATFORMS, { required: false }),
        },
        request.body,
      );
      const { userId, tokens } = await register({ ...body, platform: body.platform ?? "" }, request);
      return { data: { user: await meData(userId), tokens }, message: "Your account has been created.", status: 201 };
    },
    auth,
  );

  route(
    app,
    "POST",
    "auth/login/",
    "none",
    async (request) => {
      const body = parse({ identifier: string({ max: 254 }), password: string({ max: 128, trim: false }) }, request.body);
      const { user, challenge } = await startLogin(body.identifier, body.password, request);
      return {
        data: await sendLoginOtp(request, user, challenge),
        message: codeChannel() === "email" ? "Enter the verification code sent to your email." : "Enter the verification code sent to your mobile number.",
      };
    },
    auth,
  );

  route(
    app,
    "POST",
    "auth/login/resend/",
    "none",
    async (request) => {
      const body = parse({ challenge: string({ max: 1000 }) }, request.body);
      const user = await readLoginChallenge(body.challenge);
      if (user.status !== "active") throw forbidden("This account is not active. Contact support for help.", "account_suspended");
      return { data: await sendLoginOtp(request, user, body.challenge), message: "A new verification code has been sent." };
    },
    auth,
  );

  route(
    app,
    "POST",
    "auth/login/verify/",
    "none",
    async (request) => {
      const body = parse(
        {
          challenge: string({ max: 1000 }),
          code: digits(6),
          device_name: string({ max: 120, required: false, allowBlank: true }),
          platform: choice(PLATFORMS, { required: false }),
        },
        request.body,
      );
      const result = await completeLogin(body.challenge, body.code, request, { name: body.device_name, platform: body.platform ?? "" });
      if ("challenge" in result) return { data: result, message: "Verify with your authenticator app to continue." };
      return { data: { tokens: result }, message: "Signed in successfully." };
    },
    auth,
  );

  const mfaBody = (body: unknown) =>
    parse(
      {
        challenge: string({ max: 1000 }),
        code: string({ max: 6, required: false, allowBlank: true }),
        recovery_code: string({ max: 20, required: false, allowBlank: true }),
      },
      body,
    );

  route(
    app,
    "POST",
    "auth/mfa/setup/",
    "none",
    async (request) => {
      const body = parse({ challenge: string({ max: 1000 }) }, request.body);
      const { user } = await readChallenge(body.challenge, "setup", false);
      return { data: await beginSetup(user), message: "Scan the QR code with your authenticator app." };
    },
    auth,
  );

  route(
    app,
    "POST",
    "auth/mfa/confirm/",
    "none",
    async (request) => {
      const body = mfaBody(request.body);
      const { user, amr } = await readChallenge(body.challenge, "setup", false);
      const result = await transaction(async (db) => {
        const recoveryCodes = await confirmSetup(db, user.id, body.code ?? "");
        // Use up the challenge before issuing tokens; a parallel request with it rolls back here.
        await readChallenge(body.challenge, "setup", true);
        await audit(db, "auth.mfa_enabled", { actorId: user.id, targetType: "authentication.user", targetId: user.id }, request);
        return { tokens: await completeMfa(db, user, amr, "totp", request), recovery_codes: recoveryCodes };
      });
      return { data: result, message: "Authenticator set up. Store your recovery codes safely." };
    },
    auth,
  );

  route(
    app,
    "POST",
    "auth/mfa/verify/",
    "none",
    async (request) => {
      const body = mfaBody(request.body);
      const { user, amr } = await readChallenge(body.challenge, "verify", false);
      const method = await verifyMfa(user.id, body.code ?? "", body.recovery_code ?? "");
      await readChallenge(body.challenge, "verify", true);
      return { data: { tokens: await transaction((db) => completeMfa(db, user, amr, method, request)) }, message: "Signed in successfully." };
    },
    auth,
  );

  route(
    app,
    "POST",
    "auth/refresh/",
    "none",
    async (request) => {
      const body = parse({ refresh: string({ max: 2000 }) }, request.body);
      return { data: { tokens: await rotateRefresh(body.refresh, request) } };
    },
    auth,
  );

  route(app, "POST", "auth/logout/", "required", async (request) => {
    const body = parse({ refresh: string({ max: 2000, required: false, allowBlank: true }) }, request.body);
    await transaction(async (db) => {
      await blacklistQuietly(db, body.refresh || undefined);
      await revokeSession(db, request.user!.sessionId, "logout");
    });
    return { message: "Signed out." };
  });

  route(app, "POST", "auth/logout-all/", "required", async (request) => {
    const count = await transaction(async (db) => {
      const revoked = await revokeAllSessions(db, request.user!.id, "logout_all");
      await audit(db, "auth.logout_all", { actorId: request.user!.id, targetType: "authentication.user", targetId: request.user!.id, after: { sessions: revoked } }, request);
      return revoked;
    });
    return { data: { sessions_revoked: count }, message: "Signed out of all devices." };
  });

  route(app, "GET", "auth/me/", "required", async (request) => ({ data: await meData(request.user!.id) }));

  route(app, "PATCH", "auth/me/", "required", async (request) => {
    const input = (request.body ?? {}) as Record<string, unknown>;
    const shape = {
      ...("full_name" in input ? { full_name: string({ max: 150 }) } : {}),
      ...("preferred_language" in input ? { preferred_language: choice(["en", "ml"] as const) } : {}),
    };
    const body = parse(shape, request.body) as { full_name?: string; preferred_language?: string };
    if (body.full_name !== undefined || body.preferred_language !== undefined) {
      await query(
        pool,
        `UPDATE users SET full_name = COALESCE($2, full_name), preferred_language = COALESCE($3, preferred_language), updated_at = now() WHERE id = $1`,
        [request.user!.id, body.full_name ?? null, body.preferred_language ?? null],
      );
    }
    return { data: await meData(request.user!.id), message: "Your details have been updated." };
  });

  route(app, "GET", "auth/sessions/", "required", async (request) => {
    const rows = await query<{ id: string; device_name: string; platform: string; ip: string | null; user_agent: string; created_at: Date; last_used_at: Date }>(
      pool,
      `SELECT id, device_name, platform, host(ip) AS ip, user_agent, created_at, last_used_at FROM user_sessions
        WHERE user_id = $1 AND revoked_at IS NULL ORDER BY last_used_at DESC`,
      [request.user!.id],
    );
    return { data: rows.map((row) => ({ ...row, current: row.id === request.user!.sessionId })) };
  });

  route(app, "DELETE", "auth/sessions/:sessionId/", "required", async (request) => {
    const { sessionId } = request.params as { sessionId: string };
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(sessionId)) throw new AppError("Not found.", "not_found", 404);
    const row = await one(pool, "SELECT 1 FROM user_sessions WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL", [sessionId, request.user!.id]);
    if (!row) throw new AppError("Not found.", "not_found", 404);
    await revokeSession(pool, sessionId, "user_revoked");
    return { message: "The session has been signed out." };
  });

  route(
    app,
    "POST",
    "auth/password/reset/request/",
    "none",
    async (request) => {
      const body = parse({ identifier: string({ max: 254 }) }, request.body);
      const codes = await requestPasswordReset(body.identifier, request);
      const data: Record<string, unknown> = await otpMeta();
      if (codes && config.environment === "development" && config.smsProvider === "console") data.dev_codes = codes;
      data.code_channel = codeChannel();
      return {
        data,
        message:
          codeChannel() === "email"
            ? "If an account matches, we have sent a code to its email."
            : "If an account matches, we have sent one code to its mobile number and another to its email.",
      };
    },
    auth,
  );

  route(
    app,
    "POST",
    "auth/password/reset/",
    "none",
    async (request) => {
      const body = parse(
        {
          identifier: string({ max: 254 }),
          // Needed only while codes go by SMS and the account has a mobile number (checked in resetPassword).
          sms_code: digits(6, { required: false }),
          email_code: digits(6),
          new_password: string({ max: 128, trim: false }),
        },
        request.body,
      );
      await resetPassword(body, request);
      return { message: "Your password has been reset. Please sign in with your new password." };
    },
    auth,
  );
}
