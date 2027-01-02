/**
 * Sign-in / registration route handler: app/api/auth/[action]/route.ts.
 * Tokens and MFA challenges stay in HttpOnly cookies; the browser only ever sees the outcome.
 */
import { type NextRequest, NextResponse } from "next/server";

import type { Me } from "../lib/types";
import {
  type BackendResult,
  type Tokens,
  backend,
  clearAuthCookies,
  errorResult,
  setAuthCookies,
  setShortCookie,
} from "./backend";
import { type BffConfig, cookieNames } from "./config";
import { csrfOk } from "./csrf";

const MFA_COOKIE_SECONDS = 300;
const LOGIN_COOKIE_SECONDS = 600;
const REGISTRATION_COOKIE_SECONDS = 900;

type Body = Record<string, unknown>;

function json(result: BackendResult): NextResponse {
  return NextResponse.json(result.body, { status: result.status });
}

function fail(status: number, code: string, message: string): NextResponse {
  return json(errorResult(status, code, message));
}

function pick(body: Body, keys: string[]): Body {
  return Object.fromEntries(keys.filter((k) => body[k] !== undefined).map((k) => [k, body[k]]));
}

async function readBody(request: NextRequest): Promise<Body> {
  try {
    const body = (await request.json()) as unknown;
    return body && typeof body === "object" && !Array.isArray(body) ? (body as Body) : {};
  } catch {
    return {};
  }
}

/** Confirm the new session belongs in this app; otherwise revoke it immediately. */
async function finishSignIn(
  request: NextRequest,
  config: BffConfig,
  tokens: Tokens,
  extra: Body = {},
): Promise<NextResponse> {
  const me = await backend<Me>("auth/me/", { access: tokens.access, request });
  const allowed = me.status === 200 && me.body.data.workspaces.some((w) => config.workspaces.includes(w));
  if (!allowed) {
    await backend("auth/logout/", { method: "POST", access: tokens.access, body: { refresh: tokens.refresh } });
    const response = fail(403, "workspace_forbidden", "This account cannot use this application.");
    clearAuthCookies(response, config.app);
    return response;
  }
  const response = NextResponse.json(
    { success: true, message: me.body.message, data: { status: "signed_in", me: me.body.data, ...extra } },
    { status: 200 },
  );
  setAuthCookies(response, config.app, tokens);
  const names = cookieNames(config.app);
  setShortCookie(response, names.mfa, "", 0);
  setShortCookie(response, names.registration, "", 0);
  setShortCookie(response, names.login, "", 0);
  return response;
}

type LoginStep = {
  otp_required: boolean;
  challenge: string;
  phone_hint: string;
  expires_in: number;
  resend_available_in: number;
  dev_code?: string;
};

/** Password accepted: keep the challenge server-side and tell the browser to ask for the OTP. */
function otpRequired(result: BackendResult<LoginStep>, cookieName: string): NextResponse {
  const { challenge, ...rest } = result.body.data;
  const response = NextResponse.json({ success: true, message: result.body.message, data: { status: "otp_required", ...rest } });
  setShortCookie(response, cookieName, challenge, LOGIN_COOKIE_SECONDS);
  return response;
}

export function createAuthHandlers(config: BffConfig) {
  const names = cookieNames(config.app);

  async function GET(request: NextRequest, context: { params: Promise<{ action: string }> }) {
    const { action } = await context.params;
    if (action === "config") return json(await backend("auth/config/", { request }));
    return fail(404, "not_found", "Not found.");
  }

  async function POST(request: NextRequest, context: { params: Promise<{ action: string }> }) {
    if (!csrfOk(request, config.app)) return fail(403, "csrf_failed", "Please refresh the page and try again.");
    const { action } = await context.params;
    const body = await readBody(request);

    switch (action) {
      case "send-otp": {
        // Registration only: sign-in OTPs are sent by the backend after a correct password (D-16).
        if (config.accountTypes.length === 0) return fail(404, "not_found", "Not found.");
        return json(
          await backend("auth/send-otp/", { method: "POST", body: { ...pick(body, ["phone", "email"]), purpose: "register" }, request }),
        );
      }

      case "verify-otp": {
        if (config.accountTypes.length === 0) return fail(404, "not_found", "Not found.");
        const result = await backend<{ verification_token: string; expires_in: number }>("auth/verify-otp/", {
          method: "POST",
          body: { ...pick(body, ["phone", "email", "code"]), purpose: "register" },
          request,
        });
        if (result.status !== 200) return json(result);
        const response = NextResponse.json({
          success: true,
          message: result.body.message,
          data: { verified: true, expires_in: result.body.data.expires_in },
        });
        setShortCookie(response, names.registration, result.body.data.verification_token, REGISTRATION_COOKIE_SECONDS);
        return response;
      }

      case "register": {
        const accountType = String(body.account_type ?? "");
        if (!config.accountTypes.includes(accountType as (typeof config.accountTypes)[number])) {
          return fail(400, "validation_error", "Choose a valid account type.");
        }
        const verification = request.cookies.get(names.registration)?.value;
        if (!verification) {
          return fail(400, "verification_token_invalid", "Please verify your mobile number again.");
        }
        const result = await backend<{ tokens: Tokens }>("auth/register/", {
          method: "POST",
          body: {
            ...pick(body, ["full_name", "email", "preferred_language", "is_adult_confirmed", "terms_version", "password"]),
            account_type: accountType,
            verification_token: verification,
            platform: "web",
          },
          request,
        });
        if (result.status !== 201) return json(result);
        return finishSignIn(request, config, result.body.data.tokens);
      }

      case "login": {
        // Step 1 (D-16): mobile number or email + password.
        const result = await backend<LoginStep>("auth/login/", {
          method: "POST",
          body: pick(body, ["identifier", "password"]),
          request,
        });
        if (result.status !== 200) return json(result);
        return otpRequired(result, names.login);
      }

      case "login-resend": {
        const challenge = request.cookies.get(names.login)?.value;
        if (!challenge) return fail(401, "login_challenge_invalid", "Your sign-in has expired. Please enter your password again.");
        const result = await backend<LoginStep>("auth/login/resend/", { method: "POST", body: { challenge }, request });
        if (result.status !== 200) return json(result);
        return otpRequired(result, names.login);
      }

      case "login-verify": {
        // Step 2: the mobile OTP. Then tokens, or the authenticator step for administrators.
        const challenge = request.cookies.get(names.login)?.value;
        if (!challenge) return fail(401, "login_challenge_invalid", "Your sign-in has expired. Please enter your password again.");
        const result = await backend<{ tokens?: Tokens; challenge?: string; mfa_required?: boolean; mfa_setup_required?: boolean }>(
          "auth/login/verify/",
          { method: "POST", body: { challenge, code: body.code, platform: "web" }, request },
        );
        if (result.status !== 200) {
          const response = json(result);
          if (result.body.success === false && result.body.error?.code === "login_challenge_invalid") setShortCookie(response, names.login, "", 0);
          return response;
        }
        const data = result.body.data;
        if (data.tokens) return finishSignIn(request, config, data.tokens);
        if (!config.supportsMfa || !data.challenge) {
          const response = fail(403, "use_admin_dashboard", "This account signs in through the admin dashboard.");
          setShortCookie(response, names.login, "", 0);
          return response;
        }
        const response = NextResponse.json({
          success: true,
          message: result.body.message,
          data: { status: data.mfa_setup_required ? "mfa_setup_required" : "mfa_required" },
        });
        setShortCookie(response, names.login, "", 0);
        setShortCookie(response, names.mfa, data.challenge, MFA_COOKIE_SECONDS);
        return response;
      }

      case "password-reset-request":
        return json(await backend("auth/password/reset/request/", { method: "POST", body: pick(body, ["identifier"]), request }));

      case "password-reset":
        return json(
          await backend("auth/password/reset/", {
            method: "POST",
            body: pick(body, ["identifier", "sms_code", "email_code", "new_password"]),
            request,
          }),
        );

      case "mfa-setup":
      case "mfa-confirm":
      case "mfa-verify": {
        if (!config.supportsMfa) return fail(404, "not_found", "Not found.");
        const challenge = request.cookies.get(names.mfa)?.value;
        if (!challenge) return fail(401, "mfa_challenge_invalid", "Your sign-in attempt expired. Please start again.");
        const path = { "mfa-setup": "auth/mfa/setup/", "mfa-confirm": "auth/mfa/confirm/", "mfa-verify": "auth/mfa/verify/" }[action];
        const result = await backend<{ tokens?: Tokens; recovery_codes?: string[]; secret?: string; otpauth_uri?: string }>(path, {
          method: "POST",
          body: { ...pick(body, ["code", "recovery_code"]), challenge },
          request,
        });
        if (result.status !== 200) return json(result);
        if (action === "mfa-setup") return json(result);
        const tokens = result.body.data.tokens;
        if (!tokens) return fail(502, "bad_gateway", "Unexpected response from the service.");
        return finishSignIn(request, config, tokens, result.body.data.recovery_codes ? { recovery_codes: result.body.data.recovery_codes } : {});
      }

      case "logout": {
        const access = request.cookies.get(names.access)?.value;
        const refresh = request.cookies.get(names.refresh)?.value;
        if (access) await backend("auth/logout/", { method: "POST", access, body: { refresh }, request });
        const response = NextResponse.json({ success: true, message: "", data: null });
        clearAuthCookies(response, config.app);
        return response;
      }

      default:
        return fail(404, "not_found", "Not found.");
    }
  }

  return { GET, POST };
}
