/**
 * Password change, email change, push device tokens and account deletion requests, ported from
 * tests/backend/test_account_security.py, test_sessions.py (devices) and test_moderation_support.py
 * (member side of deletion requests).
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { checkPassword } from "../auth/passwords.js";
import { pool } from "../db/pool.js";
import { createServer } from "../routes.js";
import { createUser, lastCode, resetState, TEST_PASSWORD } from "./helpers.js";

const NEW_PASSWORD = "A-brand-new-pass-2027";

const app = createServer();
afterAll(async () => {
  await app.close();
  await pool.end();
});
beforeEach(resetState);

const call = (method: "GET" | "POST" | "DELETE", url: string, token?: string, payload?: unknown) =>
  app.inject({ method, url: `/api/v1/${url}`, payload: payload as object, headers: token ? { authorization: `Bearer ${token}` } : {} });

type Member = { id: string; phone: string; email: string };

async function signIn(user: Member): Promise<{ access: string; session_id: string }> {
  const start = await call("POST", "auth/login/", undefined, { identifier: user.email, password: TEST_PASSWORD });
  const res = await call("POST", "auth/login/verify/", undefined, { challenge: start.json().data.challenge, code: lastCode(user.phone) });
  expect(res.statusCode, res.body).toBe(200);
  // Let the next sign-in send a fresh code straight away.
  await pool.query("UPDATE otp_verifications SET resend_available_at = now() WHERE destination = $1", [user.phone]);
  return res.json().data.tokens;
}

async function stepUpCode(token: string, user: Member): Promise<string> {
  await pool.query("UPDATE otp_verifications SET resend_available_at = now() WHERE destination = $1", [user.phone]);
  const res = await call("POST", "auth/send-otp/", token, { purpose: "step_up" });
  expect(res.statusCode, res.body).toBe(200);
  return lastCode(user.phone);
}

const passwordHash = async (id: string) => (await pool.query("SELECT password FROM users WHERE id = $1", [id])).rows[0].password as string;

describe("change password", () => {
  async function change(token: string, user: Member, overrides: Record<string, string> = {}) {
    const body = { code: await stepUpCode(token, user), current_password: TEST_PASSWORD, new_password: NEW_PASSWORD, ...overrides };
    return call("POST", "auth/password/", token, body);
  }

  it("signs out other devices and keeps this one", async () => {
    const user = await createUser();
    const other = await signIn(user);
    const mine = await signIn(user);
    const res = await change(mine.access, user);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().data.other_sessions_signed_out).toBe(1);
    expect(await checkPassword(NEW_PASSWORD, await passwordHash(user.id))).toBe(true);
    const revoked = await pool.query("SELECT revoked_at FROM user_sessions WHERE id = $1", [other.session_id]);
    expect(revoked.rows[0].revoked_at).not.toBeNull();
    expect((await call("GET", "auth/me/", mine.access)).statusCode).toBe(200);
    expect((await call("GET", "auth/me/", other.access)).statusCode).toBe(401);
    const audit = await pool.query("SELECT 1 FROM audit_logs WHERE action = 'auth.password_changed' AND target_id = $1", [user.id]);
    expect(audit.rows).toHaveLength(1);
  });

  it("needs the current password", async () => {
    const user = await createUser();
    const { access } = await signIn(user);
    const res = await change(access, user, { current_password: "not-my-password-1" });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.details).toHaveProperty("current_password");
    expect(await checkPassword(TEST_PASSWORD, await passwordHash(user.id))).toBe(true);
  });

  it("rejects a weak new password", async () => {
    const user = await createUser();
    const { access } = await signIn(user);
    const res = await change(access, user, { new_password: "12345678" });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.details).toHaveProperty("password");
  });

  it("needs a valid step-up code", async () => {
    const user = await createUser();
    const { access } = await signIn(user);
    const res = await call("POST", "auth/password/", access, { code: "000000", current_password: TEST_PASSWORD, new_password: NEW_PASSWORD });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("otp_invalid");
  });

  it("cannot be removed", async () => {
    const user = await createUser();
    const { access } = await signIn(user);
    expect((await call("DELETE", "auth/password/", access, { code: "123456" })).statusCode).toBe(405);
  });

  it("needs a signed-in user", async () => {
    expect((await call("POST", "auth/password/", undefined, {})).statusCode).toBe(401);
  });
});

describe("change email", () => {
  it("works with the password and a step-up code", async () => {
    const user = await createUser();
    const { access } = await signIn(user);
    const code = await stepUpCode(access, user);
    const res = await call("POST", "auth/email/change/", access, { code, email: "New.Address@Example.test", current_password: TEST_PASSWORD });
    expect(res.statusCode, res.body).toBe(200);
    const row = (await pool.query("SELECT email, email_verified_at FROM users WHERE id = $1", [user.id])).rows[0];
    expect(row.email).toBe("new.address@example.test");
    expect(row.email_verified_at).toBeNull();
  });

  it("needs the current password", async () => {
    const user = await createUser();
    const { access } = await signIn(user);
    const code = await stepUpCode(access, user);
    const res = await call("POST", "auth/email/change/", access, { code, email: "other@example.test", current_password: "wrong-password-1" });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.details).toHaveProperty("current_password");
  });

  it("refuses an address another account uses", async () => {
    await createUser({ email: "taken2@example.test" });
    const user = await createUser();
    const { access } = await signIn(user);
    const res = await call("POST", "auth/email/change/", access, { code: "123456", email: "TAKEN2@example.test", current_password: TEST_PASSWORD });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe("email_taken");
  });
});

describe("push device tokens", () => {
  it("registers and removes a device", async () => {
    const user = await createUser();
    const { access } = await signIn(user);
    const res = await call("POST", "devices/", access, { platform: "android", token: "synthetic-fcm-token" });
    expect(res.statusCode, res.body).toBe(201);
    const id = res.json().data.id;
    expect((await call("DELETE", `devices/${id}/`, access)).statusCode).toBe(200);
    expect((await call("DELETE", `devices/${id}/`, access)).statusCode).toBe(404);
  });

  it("cannot remove another member's device", async () => {
    const owner = await createUser();
    const other = await createUser();
    const ownerTokens = await signIn(owner);
    const otherTokens = await signIn(other);
    const id = (await call("POST", "devices/", ownerTokens.access, { platform: "ios", token: "synthetic-apns-token" })).json().data.id;
    expect((await call("DELETE", `devices/${id}/`, otherTokens.access)).statusCode).toBe(404);
    expect((await call("DELETE", "devices/not-a-uuid/", otherTokens.access)).statusCode).toBe(404);
  });
});

describe("account deletion requests", () => {
  const url = "account/deletion-request/";

  it("needs the password and allows one pending request", async () => {
    const user = await createUser();
    const { access } = await signIn(user);
    expect((await call("GET", url, access)).json().data).toBeNull();
    expect((await call("POST", url, access, { current_password: "wrong-pass" })).statusCode).toBe(400);
    const created = await call("POST", url, access, { current_password: TEST_PASSWORD, reason: "  Found someone  " });
    expect(created.statusCode, created.body).toBe(201);
    expect(created.json().data.status).toBe("pending");
    const again = await call("POST", url, access, { current_password: TEST_PASSWORD });
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe("deletion_pending");
    expect((await call("GET", url, access)).json().data.status).toBe("pending");
    const reason = await pool.query("SELECT reason FROM account_deletion_requests WHERE user_id = $1", [user.id]);
    expect(reason.rows[0].reason).toBe("Found someone");
  });

  it("can be cancelled while pending", async () => {
    const user = await createUser({ roles: ["guardian"] });
    const { access } = await signIn(user);
    await call("POST", url, access, { current_password: TEST_PASSWORD });
    const res = await call("DELETE", url, access);
    expect(res.json().data.status).toBe("cancelled");
    expect((await call("DELETE", url, access)).statusCode).toBe(404);
  });

  it("is only for member accounts", async () => {
    const admin = await createUser({ roles: ["moderator"] });
    const { issueTokens } = await import("../auth/jwt.js");
    const { startSession } = await import("../auth/sessions.js");
    const tokens = await (async () => {
      const client = await pool.connect();
      try {
        const session = await startSession(client, admin.id, ["pwd", "otp", "mfa", "totp"], null);
        return issueTokens(client, admin.id, session.id, new Set(["moderator"]), session.amr);
      } finally {
        client.release();
      }
    })();
    const res = await call("GET", url, tokens.access);
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe("permission_denied");
  });
});
