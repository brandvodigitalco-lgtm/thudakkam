/**
 * Sign-in and account behaviour, ported from tests/backend/test_login.py, test_registration.py,
 * test_otp.py and test_sessions.py (same scenarios and expected codes).
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { pool } from "../db/pool.js";
import { outbox } from "../notifications/providers.js";
import { createServer } from "../routes.js";
import { allowResend, createUser, lastCode, newPhone, resetState, TEST_PASSWORD } from "./helpers.js";

const app = createServer();
afterAll(async () => {
  await app.close();
  await pool.end();
});
beforeEach(resetState);

const post = (url: string, payload: unknown, token?: string, ip = "127.0.0.1") =>
  app.inject({ method: "POST", url: `/api/v1/${url}`, payload: payload as object, remoteAddress: ip, headers: token ? { authorization: `Bearer ${token}` } : {} });
const get = (url: string, token?: string) => app.inject({ method: "GET", url: `/api/v1/${url}`, headers: token ? { authorization: `Bearer ${token}` } : {} });

const startSignIn = (identifier: string, password = TEST_PASSWORD) => post("auth/login/", { identifier, password });

async function signIn(identifier: string, phone: string, password = TEST_PASSWORD) {
  const start = await startSignIn(identifier, password);
  expect(start.statusCode, start.body).toBe(200);
  return post("auth/login/verify/", { challenge: start.json().data.challenge, code: lastCode(phone), device_name: "Test phone", platform: "android" });
}

async function verifiedToken(phone: string) {
  expect((await post("auth/send-otp/", { phone, purpose: "register" })).statusCode).toBe(200);
  const res = await post("auth/verify-otp/", { phone, purpose: "register", code: lastCode(phone) });
  expect(res.statusCode, res.body).toBe(200);
  return res.json().data.verification_token as string;
}

const registration = (token: string, overrides: Record<string, unknown> = {}) => ({
  verification_token: token,
  full_name: "Anu Joseph",
  email: `anu-${Math.random().toString(36).slice(2, 8)}@example.test`,
  account_type: "candidate",
  preferred_language: "en",
  is_adult_confirmed: true,
  terms_version: "2026-12-01",
  password: TEST_PASSWORD,
  ...overrides,
});

describe("registration", () => {
  it("registers with a verified phone and signs in", async () => {
    const phone = newPhone();
    const token = await verifiedToken(phone);
    const res = await post("auth/register/", registration(token, { email: "Anu@Example.test" }));
    expect(res.statusCode, res.body).toBe(201);
    const data = res.json().data;
    expect(data.user).toMatchObject({ phone, email: "anu@example.test", roles: ["candidate"], workspaces: ["candidate"], has_password: true, mfa_enabled: false });
    expect(data.tokens.access).toBeTruthy();
    const me = await get("auth/me/", data.tokens.access);
    expect(me.json().data.full_name).toBe("Anu Joseph");
    const welcome = await pool.query("SELECT type, category FROM notifications WHERE user_id = $1", [data.user.id]);
    expect(welcome.rows).toEqual([{ type: "account", category: "account" }]);
    const hash = await pool.query("SELECT password FROM users WHERE id = $1", [data.user.id]);
    expect(hash.rows[0].password).toMatch(/^argon2\$argon2id\$/);
  });

  it("allows guardians and brokers, but never admin roles", async () => {
    for (const type of ["guardian", "broker_owner"]) {
      const res = await post("auth/register/", registration(await verifiedToken(newPhone()), { account_type: type }));
      expect(res.statusCode).toBe(201);
    }
    const res = await post("auth/register/", registration(await verifiedToken(newPhone()), { account_type: "super_admin" }));
    expect(res.statusCode).toBe(400);
    expect(res.json().error.details).toHaveProperty("account_type");
  });

  it("requires email, adult confirmation, current terms and a strong password", async () => {
    const cases: [Record<string, unknown>, string][] = [
      [{ email: undefined }, "email"],
      [{ email: "not-an-email" }, "email"],
      [{ is_adult_confirmed: false }, "is_adult_confirmed"],
      [{ terms_version: "2020-01-01" }, "terms_version"],
      [{ password: undefined }, "password"],
      [{ password: "password123" }, "password"],
      [{ password: "1234567890123" }, "password"],
      [{ password: "short" }, "password"],
    ];
    for (const [override, field] of cases) {
      const token = await verifiedToken(newPhone());
      const body = registration(token, override);
      for (const [k, v] of Object.entries(override)) if (v === undefined) delete (body as Record<string, unknown>)[k];
      const res = await post("auth/register/", body);
      expect([res.statusCode, Object.keys(res.json().error.details)], JSON.stringify(override)).toEqual([400, [field]]);
    }
  });

  it("rejects a password too similar to the email", async () => {
    const res = await post("auth/register/", registration(await verifiedToken(newPhone()), { email: "kuttappan.joseph@example.test", password: "kuttappan.joseph" }));
    expect(res.json().error.details.password[0]).toContain("too similar");
  });

  it("needs a verified phone, and the token works once", async () => {
    let res = await post("auth/register/", registration("forged:token:value"));
    expect(res.json().error.code).toBe("verification_token_invalid");
    const token = await verifiedToken(newPhone());
    expect((await post("auth/register/", registration(token))).statusCode).toBe(201);
    res = await post("auth/register/", registration(token));
    expect(res.json().error.code).toBe("verification_token_invalid");
  });

  it("refuses duplicate phone numbers and emails (case-insensitive)", async () => {
    const existing = await createUser({ email: "taken@example.test" });
    let res = await post("auth/register/", registration(await verifiedToken(newPhone()), { email: "TAKEN@example.test" }));
    expect([res.statusCode, res.json().error.code]).toEqual([409, "email_taken"]);
    res = await post("auth/register/", registration(await verifiedToken(existing.phone)));
    expect([res.statusCode, res.json().error.code]).toEqual([409, "phone_taken"]);
  });

  it("rejects a wrong registration code", async () => {
    const phone = newPhone();
    await post("auth/send-otp/", { phone, purpose: "register" });
    const res = await post("auth/verify-otp/", { phone, purpose: "register", code: "000000" === lastCode(phone) ? "000001" : "000000" });
    expect(res.json().error.code).toBe("otp_invalid");
  });

  it("is refused while registration is turned off", async () => {
    await pool.query(`INSERT INTO platform_settings (id, created_at, updated_at, key, value, description) VALUES (gen_random_uuid(), now(), now(), 'features.registration_enabled', 'false', '')`);
    const res = await post("auth/send-otp/", { phone: newPhone(), purpose: "register" });
    expect([res.statusCode, res.json().error.code]).toEqual([503, "feature_disabled"]);
  });
});

describe("codes", () => {
  it("stores codes hashed, never returns them outside development, and verifies once", async () => {
    const phone = newPhone();
    const res = await post("auth/send-otp/", { phone, purpose: "register" });
    expect(res.json().data).toEqual({ expires_in: 300, resend_available_in: 30, code_channel: "sms" });
    const code = lastCode(phone);
    const stored = await pool.query("SELECT code_hash FROM otp_verifications WHERE destination = $1", [phone]);
    expect(stored.rows[0].code_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(stored.rows[0].code_hash).not.toContain(code);
    expect((await post("auth/verify-otp/", { phone, purpose: "register", code })).statusCode).toBe(200);
    expect((await post("auth/verify-otp/", { phone, purpose: "register", code })).json().error.code).toBe("otp_invalid");
  });

  it("expires codes and locks after five wrong attempts", async () => {
    const phone = newPhone();
    await post("auth/send-otp/", { phone, purpose: "register" });
    const code = lastCode(phone);
    const wrong = code === "123456" ? "654321" : "123456";
    for (let i = 0; i < 5; i++) expect((await post("auth/verify-otp/", { phone, purpose: "register", code: wrong })).json().error.code).toBe("otp_invalid");
    expect((await post("auth/verify-otp/", { phone, purpose: "register", code })).json().error.code).toBe("otp_invalid");

    const other = newPhone();
    await post("auth/send-otp/", { phone: other, purpose: "register" });
    await pool.query("UPDATE otp_verifications SET expires_at = now() - interval '1 second' WHERE destination = $1", [other]);
    expect((await post("auth/verify-otp/", { phone: other, purpose: "register", code: lastCode(other) })).json().error.code).toBe("otp_expired");
  });

  it("enforces the resend cool-down, replaces the old code, and limits sends per phone and IP", async () => {
    const phone = newPhone();
    await post("auth/send-otp/", { phone, purpose: "register" });
    const first = lastCode(phone);
    const tooSoon = await post("auth/send-otp/", { phone, purpose: "register" });
    expect([tooSoon.statusCode, tooSoon.json().error.code]).toEqual([429, "otp_resend_too_soon"]);
    expect(Number(tooSoon.headers["retry-after"])).toBeGreaterThan(0);
    await allowResend(phone);
    await post("auth/send-otp/", { phone, purpose: "register" });
    if (lastCode(phone) !== first) {
      expect((await post("auth/verify-otp/", { phone, purpose: "register", code: first })).json().error.code).toBe("otp_invalid");
    }
    await allowResend(phone);
    await post("auth/send-otp/", { phone, purpose: "register" });
    await allowResend(phone);
    const limited = await post("auth/send-otp/", { phone, purpose: "register" });
    expect([limited.statusCode, limited.json().error.code]).toEqual([429, "otp_rate_limited"]);

    let last;
    for (let i = 0; i < 11; i++) last = await post("auth/send-otp/", { phone: newPhone(), purpose: "register" }, undefined, "198.51.100.7");
    expect(last!.json().error.code).toBe("otp_rate_limited");
  });

  it("only allows register and step-up codes to be requested directly", async () => {
    for (const purpose of ["login", "password_reset"]) {
      expect((await post("auth/send-otp/", { phone: newPhone(), purpose })).statusCode).toBe(400);
    }
    const res = await post("auth/send-otp/", { purpose: "step_up" });
    expect([res.statusCode, res.json().error.code]).toEqual([401, "not_authenticated"]);
  });

  it("refuses numbers outside India and invalid numbers", async () => {
    expect((await post("auth/send-otp/", { phone: "+971501234567", purpose: "register" })).json().error.code).toBe("phone_region_not_supported");
    expect((await post("auth/send-otp/", { phone: "12345", purpose: "register" })).json().error.code).toBe("phone_invalid");
  });
});

describe("sign-in (D-16)", () => {
  it("needs the password then the mobile code, by phone or email", async () => {
    const user = await createUser();
    const start = await startSignIn(user.phone);
    expect(start.json().data).toMatchObject({ otp_required: true, expires_in: 300, resend_available_in: 30 });
    expect(start.json().data.phone_hint).toMatch(/^\+91 ••••• \d{3}$/);
    expect(start.json().data).not.toHaveProperty("dev_code");
    const done = await post("auth/login/verify/", { challenge: start.json().data.challenge, code: lastCode(user.phone), device_name: "Pixel" });
    expect(done.statusCode, done.body).toBe(200);
    expect(done.json().data.tokens).toHaveProperty("refresh");
    const sessions = await get("auth/sessions/", done.json().data.tokens.access);
    expect(sessions.json().data).toMatchObject([{ device_name: "Pixel", current: true }]);

    const byEmail = await signIn(user.email.toUpperCase(), user.phone);
    expect(byEmail.statusCode).toBe(200);
  });

  it("never signs in with only one factor", async () => {
    const user = await createUser();
    const start = await startSignIn(user.phone);
    const res = await post("auth/login/verify/", { challenge: start.json().data.challenge, code: "000000" === lastCode(user.phone) ? "111111" : "000000" });
    expect(res.json().error.code).toBe("otp_invalid");
    const forged = await post("auth/login/verify/", { challenge: "x:y:z", code: lastCode(user.phone) });
    expect(forged.json().error.code).toBe("login_challenge_invalid");
  });

  it("gives the same answer for a wrong password, an unknown account and an account without a password, and sends no SMS", async () => {
    const user = await createUser();
    const noPassword = await createUser({ password: null });
    for (const [identifier, password] of [
      [user.phone, "wrong-password-123"],
      ["+919999999999", TEST_PASSWORD],
      ["nobody@example.test", TEST_PASSWORD],
      [noPassword.phone, TEST_PASSWORD],
    ]) {
      const res = await startSignIn(identifier!, password);
      expect([res.statusCode, res.json().error.code, res.json().message]).toEqual([400, "credentials_invalid", "The mobile number or email, or the password, is incorrect."]);
    }
    expect(outbox).toHaveLength(0);
  });

  it("stops a pending sign-in when the password changes", async () => {
    const user = await createUser();
    const start = await startSignIn(user.phone);
    await pool.query("UPDATE users SET password = 'pbkdf2_sha256$1$x$y' WHERE id = $1", [user.id]);
    const res = await post("auth/login/verify/", { challenge: start.json().data.challenge, code: lastCode(user.phone) });
    expect(res.json().error.code).toBe("login_challenge_invalid");
  });

  it("resends after the cool-down", async () => {
    const user = await createUser();
    const challenge = (await startSignIn(user.phone)).json().data.challenge;
    expect((await post("auth/login/resend/", { challenge })).statusCode).toBe(429);
    await allowResend(user.phone);
    expect((await post("auth/login/resend/", { challenge })).statusCode).toBe(200);
    expect((await post("auth/login/verify/", { challenge, code: lastCode(user.phone) })).statusCode).toBe(200);
  });

  it("locks the account after five wrong passwords or codes, and unlocks later", async () => {
    const user = await createUser();
    for (let i = 0; i < 5; i++) expect((await startSignIn(user.phone, "wrong-password-123")).json().error.code).toBe("credentials_invalid");
    const locked = await startSignIn(user.phone);
    expect([locked.statusCode, locked.json().error.code]).toEqual([429, "account_locked"]);
    await pool.query("UPDATE users SET locked_until = now() - interval '1 minute' WHERE id = $1", [user.id]);
    expect((await signIn(user.phone, user.phone)).statusCode).toBe(200);

    const other = await createUser();
    const challenge = (await startSignIn(other.phone)).json().data.challenge;
    for (let i = 0; i < 5; i++) await post("auth/login/verify/", { challenge, code: "000001" });
    const row = await pool.query("SELECT locked_until > now() AS locked FROM users WHERE id = $1", [other.id]);
    expect(row.rows[0].locked).toBe(true);
  });

  it("refuses inactive accounts, including suspension between the two steps", async () => {
    const suspended = await createUser({ status: "suspended" });
    expect((await startSignIn(suspended.phone)).json().error.code).toBe("account_suspended");
    const user = await createUser();
    const challenge = (await startSignIn(user.phone)).json().data.challenge;
    await pool.query("UPDATE users SET status = 'suspended' WHERE id = $1", [user.id]);
    expect((await post("auth/login/verify/", { challenge, code: lastCode(user.phone) })).json().error.code).toBe("account_suspended");
  });

  it("gives admin accounts an authenticator challenge, not tokens", async () => {
    const admin = await createUser({ roles: ["moderator"] });
    const res = await signIn(admin.phone, admin.phone);
    expect(res.statusCode).toBe(200);
    expect(res.json().data.mfa_setup_required).toBe(true);
    expect(res.json().data.tokens).toBeUndefined();
    const sessions = await pool.query("SELECT count(*)::int AS n FROM user_sessions WHERE user_id = $1", [admin.id]);
    expect(sessions.rows[0].n).toBe(0);
  });
});

describe("sessions", () => {
  async function session() {
    const user = await createUser();
    const res = await signIn(user.phone, user.phone);
    return { user, tokens: res.json().data.tokens as { access: string; refresh: string } };
  }

  it("needs authentication for me, and me cannot change phone or email", async () => {
    expect((await get("auth/me/")).statusCode).toBe(401);
    const { user, tokens } = await session();
    const res = await app.inject({
      method: "PATCH",
      url: "/api/v1/auth/me/",
      headers: { authorization: `Bearer ${tokens.access}` },
      payload: { full_name: "New Name", phone: "+919000000000", email: "x@example.test", preferred_language: "ml" },
    });
    expect(res.json().data).toMatchObject({ full_name: "New Name", phone: user.phone, email: user.email, preferred_language: "ml" });
  });

  it("rotates refresh tokens and treats reuse as theft", async () => {
    const { tokens } = await session();
    const first = await post("auth/refresh/", { refresh: tokens.refresh });
    expect(first.statusCode, first.body).toBe(200);
    const next = first.json().data.tokens;
    const reuse = await post("auth/refresh/", { refresh: tokens.refresh });
    expect([reuse.statusCode, reuse.json().error.code]).toEqual([401, "token_reused"]);
    // The whole session is gone, including the newer tokens.
    expect((await post("auth/refresh/", { refresh: next.refresh })).statusCode).toBe(401);
    expect((await get("auth/me/", next.access)).json().error.code).toBe("session_revoked");
  });

  it("rejects garbage and access tokens as refresh tokens", async () => {
    const { tokens } = await session();
    expect((await post("auth/refresh/", { refresh: "garbage" })).json().error.code).toBe("token_invalid");
    expect((await post("auth/refresh/", { refresh: tokens.access })).json().error.code).toBe("token_invalid");
  });

  it("signs out one session, or all of them", async () => {
    const { tokens } = await session();
    expect((await post("auth/logout/", { refresh: tokens.refresh }, tokens.access)).statusCode).toBe(200);
    expect((await get("auth/me/", tokens.access)).statusCode).toBe(401);
    expect((await post("auth/refresh/", { refresh: tokens.refresh })).statusCode).toBe(401);

    const user = await createUser();
    const a = (await signIn(user.phone, user.phone)).json().data.tokens;
    await allowResend(user.phone);
    const b = (await signIn(user.phone, user.phone)).json().data.tokens;
    const all = await post("auth/logout-all/", {}, a.access);
    expect(all.json().data).toEqual({ sessions_revoked: 2 });
    expect((await get("auth/me/", b.access)).statusCode).toBe(401);
  });

  it("lists and revokes only your own sessions", async () => {
    const mine = await session();
    const theirs = await session();
    const theirSession = (await get("auth/sessions/", theirs.tokens.access)).json().data[0].id;
    const attempt = await app.inject({ method: "DELETE", url: `/api/v1/auth/sessions/${theirSession}/`, headers: { authorization: `Bearer ${mine.tokens.access}` } });
    expect(attempt.statusCode).toBe(404);
    expect((await get("auth/me/", theirs.tokens.access)).statusCode).toBe(200);
    const mineId = (await get("auth/sessions/", mine.tokens.access)).json().data[0].id;
    const revoke = await app.inject({ method: "DELETE", url: `/api/v1/auth/sessions/${mineId}/`, headers: { authorization: `Bearer ${mine.tokens.access}` } });
    expect(revoke.statusCode).toBe(200);
  });
});

describe("password reset", () => {
  it("needs both the SMS and the email code, then signs out everywhere", async () => {
    const user = await createUser();
    const before = (await signIn(user.phone, user.phone)).json().data.tokens;
    const req = await post("auth/password/reset/request/", { identifier: user.phone });
    expect(req.statusCode).toBe(200);
    expect(req.json().data).not.toHaveProperty("dev_codes");
    const sms = lastCode(user.phone);
    const email = lastCode(user.email);
    const wrong = await post("auth/password/reset/", { identifier: user.phone, sms_code: sms, email_code: email === "000000" ? "111111" : "000000", new_password: "Brand-New-Pass-2027" });
    expect(wrong.json().error.code).toBe("otp_invalid");
    // The SMS code was used up by the failed attempt; ask again.
    await allowResend(user.phone);
    await allowResend(user.email);
    await post("auth/password/reset/request/", { identifier: user.email });
    const ok = await post("auth/password/reset/", { identifier: user.phone, sms_code: lastCode(user.phone), email_code: lastCode(user.email), new_password: "Brand-New-Pass-2027" });
    expect(ok.statusCode, ok.body).toBe(200);
    expect((await get("auth/me/", before.access)).statusCode).toBe(401);
    await allowResend(user.phone);
    await pool.query("DELETE FROM api_rate_limits"); // four codes to one phone in ten minutes would hit the send limit
    expect((await signIn(user.phone, user.phone, "Brand-New-Pass-2027")).statusCode).toBe(200);
  });

  it("answers the same for unknown accounts and sends nothing", async () => {
    const res = await post("auth/password/reset/request/", { identifier: "nobody@example.test" });
    expect(res.statusCode).toBe(200);
    expect(outbox).toHaveLength(0);
  });

  it("checks the new password against the rules", async () => {
    const user = await createUser();
    const res = await post("auth/password/reset/", { identifier: user.phone, sms_code: "123456", email_code: "123456", new_password: "password1" });
    expect(res.json().error.details).toHaveProperty("password");
  });
});

describe("SMS_PROVIDER=disabled (before WhatsApp is set up)", () => {
  it("refuses to send codes, so nobody can sign up or sign in, and reports the channel as off", async () => {
    const { config } = await import("../config.js");
    const { channelAvailable } = await import("../notifications/delivery.js");
    const saved = config.smsProvider;
    config.smsProvider = "disabled";
    try {
      const phone = newPhone();
      const sent = outbox.length;
      const res = await post("auth/send-otp/", { phone, purpose: "register" });
      expect(res.statusCode, res.body).toBe(503);
      expect(res.json().error.code).toBe("otp_delivery_failed");
      expect(outbox.length).toBe(sent);
      const user = await createUser();
      const login = await startSignIn(user.phone);
      expect(login.statusCode, login.body).toBe(503);
      expect(await channelAvailable("sms")).toBe(false);
    } finally {
      config.smsProvider = saved;
    }
  });
});

describe("OTP_CHANNEL=email (stop-gap until WhatsApp)", () => {
  async function withEmailCodes(run: () => Promise<void>) {
    const { config } = await import("../config.js");
    const saved = config.otpChannel;
    config.otpChannel = "email";
    try {
      await run();
    } finally {
      config.otpChannel = saved;
    }
  }

  it("signs up with an email code, leaves the mobile unverified, and verifies it at the first phone code", async () => {
    let phone = "";
    let email = "";
    await withEmailCodes(async () => {
      phone = newPhone();
      email = `mail-${Math.random().toString(36).slice(2, 8)}@example.test`;
      expect((await get("auth/config/")).json().data.code_channel).toBe("email");
      const missing = await post("auth/send-otp/", { phone, purpose: "register" });
      expect(missing.statusCode).toBe(400);
      const sent = await post("auth/send-otp/", { phone, email: email.toUpperCase(), purpose: "register" });
      expect(sent.statusCode, sent.body).toBe(200);
      expect(sent.json().data.code_channel).toBe("email");
      expect(outbox.some((m) => m.to === phone)).toBe(false);
      const mail = outbox.filter((m) => m.to === email).at(-1)!;
      expect(mail.subject).toBe("Your Thudakkam sign-up code");
      expect(mail.html).toContain(lastCode(email));
      expect(mail.html).toContain("cid:th-mark@thudakkam.in");
      expect(mail.text).toContain(lastCode(email));
      const verified = await post("auth/verify-otp/", { phone, email, purpose: "register", code: lastCode(email) });
      expect(verified.statusCode, verified.body).toBe(200);
      const token = verified.json().data.verification_token as string;

      const other = await post("auth/register/", registration(token, { email: "someone-else@example.test" }));
      expect(other.statusCode).toBe(400);
      expect(other.json().error.details.email).toBeTruthy();
    });
    // The failed attempt used the token, so verify again.
    await withEmailCodes(async () => {
      await allowResend(email);
      await post("auth/send-otp/", { phone, email, purpose: "register" });
      const verified = await post("auth/verify-otp/", { phone, email, purpose: "register", code: lastCode(email) });
      const res = await post("auth/register/", registration(verified.json().data.verification_token, { email }));
      expect(res.statusCode, res.body).toBe(201);
      expect(res.json().data.user).toMatchObject({ phone, email });
      const row = await pool.query("SELECT phone_verified_at, email_verified_at FROM users WHERE phone = $1", [phone]);
      expect(row.rows[0].phone_verified_at).toBeNull();
      expect(row.rows[0].email_verified_at).not.toBeNull();

      // Sign-in code goes to the email too.
      const start = await startSignIn(phone);
      expect(start.statusCode, start.body).toBe(200);
      expect(start.json().data.code_channel).toBe("email");
      expect(start.json().data.phone_hint).toContain("@example.test");
      const done = await post("auth/login/verify/", { challenge: start.json().data.challenge, code: lastCode(email), platform: "web" });
      expect(done.statusCode, done.body).toBe(200);
      const still = await pool.query("SELECT phone_verified_at FROM users WHERE phone = $1", [phone]);
      expect(still.rows[0].phone_verified_at).toBeNull();
    });
    // Back on phone codes: the first sign-in proves the mobile number.
    const signedIn = await signIn(phone, phone);
    expect(signedIn.statusCode, signedIn.body).toBe(200);
    const after = await pool.query("SELECT phone_verified_at FROM users WHERE phone = $1", [phone]);
    expect(after.rows[0].phone_verified_at).not.toBeNull();
  });

  it("resets a password with the email code alone", async () => {
    await withEmailCodes(async () => {
      const user = await createUser();
      const sent = outbox.length;
      const req = await post("auth/password/reset/request/", { identifier: user.phone });
      expect(req.statusCode).toBe(200);
      expect(outbox.slice(sent).map((m) => m.to)).toEqual([user.email]);
      const ok = await post("auth/password/reset/", { identifier: user.phone, email_code: lastCode(user.email), new_password: "Brand-New-Pass-2027" });
      expect(ok.statusCode, ok.body).toBe(200);
    });
  });

  it("signs up with only an email (no mobile number) and uses the email for every code", async () => {
    await withEmailCodes(async () => {
      const email = `nophone-${Math.random().toString(36).slice(2, 8)}@example.test`;
      const sent = await post("auth/send-otp/", { email, purpose: "register" });
      expect(sent.statusCode, sent.body).toBe(200);
      expect(sent.json().data.code_channel).toBe("email");
      const verified = await post("auth/verify-otp/", { email, purpose: "register", code: lastCode(email) });
      expect(verified.statusCode, verified.body).toBe(200);
      const res = await post("auth/register/", registration(verified.json().data.verification_token, { email }));
      expect(res.statusCode, res.body).toBe(201);
      expect(res.json().data.user).toMatchObject({ phone: null, email });
      const start = await startSignIn(email);
      expect(start.json().data.code_channel).toBe("email");
      const done = await post("auth/login/verify/", { challenge: start.json().data.challenge, code: lastCode(email), platform: "web" });
      expect(done.statusCode, done.body).toBe(200);
    });
  });
});

describe("email-only accounts while codes go by SMS", () => {
  it("sends the sign-up, sign-in and reset codes to the email, and allows many accounts without a mobile", async () => {
    const emails: string[] = [];
    for (let i = 0; i < 2; i += 1) {
      const email = `only-mail-${i}-${Math.random().toString(36).slice(2, 8)}@example.test`;
      emails.push(email);
      const sent = await post("auth/send-otp/", { email, purpose: "register" });
      expect(sent.statusCode, sent.body).toBe(200);
      expect(sent.json().data.code_channel).toBe("email");
      const verified = await post("auth/verify-otp/", { email, purpose: "register", code: lastCode(email) });
      expect(verified.statusCode, verified.body).toBe(200);
      const res = await post("auth/register/", registration(verified.json().data.verification_token, { email }));
      expect(res.statusCode, res.body).toBe(201);
      const row = await pool.query("SELECT phone, phone_verified_at, email_verified_at FROM users WHERE lower(email) = $1", [email]);
      expect(row.rows[0]).toMatchObject({ phone: null, phone_verified_at: null });
      expect(row.rows[0].email_verified_at).not.toBeNull();
    }
    const email = emails[0]!;
    const start = await startSignIn(email);
    expect(start.statusCode, start.body).toBe(200);
    expect(start.json().data.code_channel).toBe("email");
    expect(start.json().data.phone_hint).toContain("@example.test");
    const done = await post("auth/login/verify/", { challenge: start.json().data.challenge, code: lastCode(email), platform: "web" });
    expect(done.statusCode, done.body).toBe(200);

    await allowResend(email);
    const before = outbox.length;
    const req = await post("auth/password/reset/request/", { identifier: email });
    expect(req.statusCode).toBe(200);
    expect(outbox.slice(before).map((m) => m.to)).toEqual([email]);
    const ok = await post("auth/password/reset/", { identifier: email, email_code: lastCode(email), new_password: "Brand-New-Pass-2027" });
    expect(ok.statusCode, ok.body).toBe(200);
  });

  it("still needs the SMS code to reset an account that has a mobile number", async () => {
    const user = await createUser();
    await post("auth/password/reset/request/", { identifier: user.phone });
    const res = await post("auth/password/reset/", { identifier: user.phone, email_code: lastCode(user.email), new_password: "Brand-New-Pass-2027" });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("otp_invalid");
  });

});
