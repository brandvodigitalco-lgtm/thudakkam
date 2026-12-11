/**
 * Admin authenticator sign-in, ported from tests/backend/test_mfa.py and the idle-timeout
 * cases in test_sessions.py (same scenarios and expected codes).
 */
import { Secret, TOTP } from "otpauth";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { config } from "../config.js";
import { fernetDecrypt } from "../core/fernet.js";
import { pool } from "../db/pool.js";
import { createServer } from "../routes.js";
import { createUser, lastCode, resetState, TEST_PASSWORD } from "./helpers.js";

const app = createServer();
afterAll(async () => {
  await app.close();
  await pool.end();
});
beforeEach(resetState);

const post = (url: string, payload: unknown) => app.inject({ method: "POST", url: `/api/v1/${url}`, payload: payload as object });
const me = (token: string) => app.inject({ method: "GET", url: "/api/v1/auth/me/", headers: { authorization: `Bearer ${token}` } });

type Admin = { id: string; phone: string; email: string };

async function otpLogin(user: Admin) {
  const start = await post("auth/login/", { identifier: user.email, password: TEST_PASSWORD });
  expect(start.statusCode, start.body).toBe(200);
  const res = await post("auth/login/verify/", { challenge: start.json().data.challenge, code: lastCode(user.phone) });
  expect(res.statusCode, res.body).toBe(200);
  return res.json().data;
}

async function totpNow(user: Admin, offset = 0): Promise<string> {
  const { rows } = await pool.query("SELECT secret_encrypted FROM mfa_devices WHERE user_id = $1", [user.id]);
  const totp = new TOTP({ secret: Secret.fromBase32(fernetDecrypt(config.fieldEncryptionKey, rows[0].secret_encrypted)) });
  const step = Math.floor(Date.now() / 1000 / 30) + offset;
  return totp.generate({ timestamp: step * 30_000 });
}

async function enrol(user: Admin) {
  const { challenge } = await otpLogin(user);
  const setup = await post("auth/mfa/setup/", { challenge });
  expect(setup.statusCode, setup.body).toBe(200);
  expect(setup.json().data.otpauth_uri).toMatch(/^otpauth:\/\/totp\/THUDAKKAM/);
  const res = await post("auth/mfa/confirm/", { challenge, code: await totpNow(user) });
  expect(res.statusCode, res.body).toBe(200);
  return res.json().data as { tokens: { access: string; session_id: string }; recovery_codes: string[] };
}

describe("admin authenticator sign-in", () => {
  it("first admin sign-in asks for setup and issues no tokens", async () => {
    const admin = await createUser({ roles: ["moderator"] });
    const data = await otpLogin(admin);
    expect(data.mfa_setup_required).toBe(true);
    expect(data.tokens).toBeUndefined();
    const { rows } = await pool.query("SELECT 1 FROM user_sessions WHERE user_id = $1", [admin.id]);
    expect(rows).toHaveLength(0);
  });

  it("enrolment issues an MFA session and 8 recovery codes stored only as hashes", async () => {
    const admin = await createUser({ roles: ["moderator"] });
    const data = await enrol(admin);
    expect(data.recovery_codes).toHaveLength(8);
    const session = await pool.query("SELECT amr FROM user_sessions WHERE id = $1", [data.tokens.session_id]);
    expect(session.rows[0].amr).toEqual(expect.arrayContaining(["otp", "mfa", "totp"]));
    const device = await pool.query("SELECT confirmed_at, recovery_code_hashes, secret_encrypted FROM mfa_devices WHERE user_id = $1", [admin.id]);
    expect(device.rows[0].confirmed_at).toBeTruthy();
    expect(JSON.stringify(device.rows[0].recovery_code_hashes)).not.toContain(data.recovery_codes[0]);
    expect(device.rows[0].secret_encrypted).not.toMatch(/^[A-Z2-7]{32}$/);
    const audit = await pool.query("SELECT 1 FROM audit_logs WHERE action = 'auth.mfa_enabled' AND actor_id = $1", [admin.id]);
    expect(audit.rows).toHaveLength(1);
  });

  it("a challenge cannot be reused after confirm", async () => {
    const admin = await createUser({ roles: ["moderator"] });
    const { challenge } = await otpLogin(admin);
    await post("auth/mfa/setup/", { challenge });
    expect((await post("auth/mfa/confirm/", { challenge, code: await totpNow(admin) })).statusCode).toBe(200);
    const again = await post("auth/mfa/confirm/", { challenge, code: await totpNow(admin, 1) });
    expect(again.statusCode).toBe(401);
    expect(again.json().error.code).toBe("mfa_challenge_invalid");
  });

  it("later sign-ins need the authenticator code", async () => {
    const admin = await createUser({ roles: ["support_admin"] });
    await enrol(admin);
    const data = await otpLogin(admin);
    expect(data.mfa_required).toBe(true);
    const wrong = await post("auth/mfa/verify/", { challenge: data.challenge, code: "000000" });
    expect(wrong.json().error.code).toBe("mfa_code_invalid");
    const ok = await post("auth/mfa/verify/", { challenge: data.challenge, code: await totpNow(admin, 1) });
    expect(ok.statusCode, ok.body).toBe(200);
    expect((await me(ok.json().data.tokens.access)).statusCode).toBe(200);
  });

  it("an authenticator code cannot be replayed", async () => {
    const admin = await createUser({ roles: ["support_admin"] });
    await enrol(admin);
    const used = await totpNow(admin); // used during enrolment
    const data = await otpLogin(admin);
    expect((await post("auth/mfa/verify/", { challenge: data.challenge, code: used })).statusCode).toBe(400);
  });

  it("the same code sent twice in parallel signs in only once", async () => {
    const admin = await createUser({ roles: ["support_admin"] });
    await enrol(admin);
    const data = await otpLogin(admin);
    const code = await totpNow(admin, 1);
    const results = await Promise.all([1, 2].map(() => post("auth/mfa/verify/", { challenge: data.challenge, code })));
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 400]);
  });

  it("a recovery code works once", async () => {
    const admin = await createUser({ roles: ["finance_admin"] });
    const codes = (await enrol(admin)).recovery_codes;
    for (const expected of [200, 400]) {
      const data = await otpLogin(admin);
      const res = await post("auth/mfa/verify/", { challenge: data.challenge, recovery_code: codes[0] });
      expect(res.statusCode, res.body).toBe(expected);
    }
  });

  it("a setup challenge cannot be used to verify", async () => {
    const admin = await createUser({ roles: ["moderator"] });
    const { challenge } = await otpLogin(admin);
    expect((await post("auth/mfa/verify/", { challenge, code: "123456" })).statusCode).toBe(401);
  });

  it("setup is refused once an authenticator is confirmed", async () => {
    const admin = await createUser({ roles: ["moderator"] });
    await enrol(admin);
    const data = await otpLogin(admin);
    expect(data.mfa_required).toBe(true);
    // A verify challenge is not a setup challenge, so it cannot replace the authenticator.
    expect((await post("auth/mfa/setup/", { challenge: data.challenge })).statusCode).toBe(401);
  });

  it("a tampered challenge is refused", async () => {
    const admin = await createUser({ roles: ["moderator"] });
    const { challenge } = await otpLogin(admin);
    const res = await post("auth/mfa/setup/", { challenge: `${challenge}x` });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe("mfa_challenge_invalid");
  });
});

describe("admin idle timeout", () => {
  it("ends an admin session idle for more than 30 minutes", async () => {
    const admin = await createUser({ roles: ["support_admin"] });
    const { tokens } = await enrol(admin);
    await pool.query("UPDATE user_sessions SET last_used_at = now() - interval '31 minutes' WHERE id = $1", [tokens.session_id]);
    const res = await me(tokens.access);
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe("session_expired");
  });

  it("does not apply to member sessions", async () => {
    const member = await createUser();
    const start = await post("auth/login/", { identifier: member.email, password: TEST_PASSWORD });
    const res = await post("auth/login/verify/", { challenge: start.json().data.challenge, code: lastCode(member.phone) });
    const { tokens } = res.json().data;
    await pool.query("UPDATE user_sessions SET last_used_at = now() - interval '2 days' WHERE id = $1", [tokens.session_id]);
    expect((await me(tokens.access)).statusCode).toBe(200);
  });
});
