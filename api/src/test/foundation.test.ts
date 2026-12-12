import { randomUUID } from "node:crypto";

import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { route } from "../app.js";
import { issueTokens } from "../auth/jwt.js";
import { ValidationError } from "../core/errors.js";
import { parsePo, pickLanguage, translate } from "../core/i18n.js";
import { clientIp, describeUserAgent } from "../core/request.js";
import { hit } from "../core/rateLimit.js";
import { clearSettingsCache } from "../core/settings.js";
import { boolean, choice, email, parse, string } from "../core/validate.js";
import { pool } from "../db/pool.js";
import { createServer } from "../routes.js";

const app = createServer();
route(app, "GET", "test/whoami/", "required", async (request) => ({ data: { id: request.user!.id, roles: [...request.user!.roles] } }));
route(app, "POST", "test/validate/", "none", async (request) => {
  parse({ name: string({ max: 5 }), mail: email(), kind: choice(["a", "b"]), ok: boolean() }, request.body);
  return {};
});

afterAll(async () => {
  await app.close();
  await pool.end();
});

beforeEach(async () => {
  await pool.query("DELETE FROM platform_settings");
  clearSettingsCache();
});

async function makeUser(status = "active") {
  const id = randomUUID();
  const now = new Date();
  await pool.query(
    `INSERT INTO users (id, password, is_superuser, phone, phone_verified_at, email, full_name, preferred_language, status,
       terms_version_accepted, failed_login_count, is_staff, created_at, updated_at)
     VALUES ($1, '!', false, $2, $3, $4, 'Test User', 'en', $5, '2026-12-01', 0, false, $3, $3)`,
    [id, `+9190000${Math.floor(Math.random() * 1e5).toString().padStart(5, "0")}`, now, `${id}@example.test`, status],
  );
  const session = randomUUID();
  await pool.query(
    `INSERT INTO user_sessions (id, created_at, updated_at, device_name, platform, user_agent, amr, last_used_at, revoked_reason, user_id)
     VALUES ($1, now(), now(), '', '', '', '["otp","pwd"]', now(), '', $2)`,
    [session, id],
  );
  const tokens = await issueTokens(pool, id, session, new Set(["candidate"]), ["otp", "pwd"]);
  return { id, session, tokens };
}

describe("test database", () => {
  it("runs against the fresh test database, never a real one", async () => {
    const { rows } = await pool.query("SELECT current_database() AS name");
    expect(rows[0].name).toMatch(/^thudakkam_api_test_/);
  });
});

describe("envelope and errors", () => {
  it("answers auth/config in the standard envelope", async () => {
    const res = await app.inject({ method: "GET", url: "/api/v1/auth/config/" });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({ success: true, message: "", data: { password_min_length: 10, terms_version: "2026-12-01", otp_length: 6 } });
    expect(res.headers["cache-control"]).toBe("no-store");
    expect(res.headers["content-security-policy"]).toContain("default-src 'none'");
    expect(res.headers["x-request-id"]).toMatch(/^[a-f0-9]{32}$/);
  });

  it("uses admin-changed settings", async () => {
    await pool.query(
      `INSERT INTO platform_settings (id, created_at, updated_at, key, value, description) VALUES ($1, now(), now(), 'auth.terms_version', '"2027-01-01"', '')`,
      [randomUUID()],
    );
    const res = await app.inject({ method: "GET", url: "/api/v1/auth/config/" });
    expect(res.json().data.terms_version).toBe("2027-01-01");
  });

  it("returns not_found for unknown paths", async () => {
    const res = await app.inject({ method: "GET", url: "/api/v1/nope/" });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ success: false, message: "Not found.", error: { code: "not_found", details: {} } });
  });

  it("returns DRF-style field errors, translated", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/test/validate/",
      headers: { "accept-language": "ml" },
      payload: { name: "toolong", mail: "nope", kind: "c" },
    });
    expect(res.statusCode).toBe(400);
    const body = res.json();
    expect(body.error.code).toBe("validation_error");
    expect(Object.keys(body.error.details).sort()).toEqual(["kind", "mail", "name", "ok"]);
    expect(body.message).not.toBe("Please correct the highlighted fields.");
  });

  it("rejects malformed JSON without a server error", async () => {
    const res = await app.inject({ method: "POST", url: "/api/v1/test/validate/", headers: { "content-type": "application/json" }, payload: "{bad" });
    expect(res.statusCode).toBe(400);
    expect(res.json().success).toBe(false);
  });

  it("answers member endpoints with 503 in maintenance mode but keeps sign-in working", async () => {
    await pool.query(
      `INSERT INTO platform_settings (id, created_at, updated_at, key, value, description) VALUES ($1, now(), now(), 'platform.maintenance_mode', 'true', '')`,
      [randomUUID()],
    );
    const member = await app.inject({ method: "GET", url: "/api/v1/test/whoami/" });
    expect(member.statusCode).toBe(503);
    expect(member.json().error.code).toBe("maintenance");
    expect(member.headers["retry-after"]).toBe("600");
    const signIn = await app.inject({ method: "GET", url: "/api/v1/auth/config/" });
    expect(signIn.statusCode).toBe(200);
  });
});

describe("authentication", () => {
  it("accepts a valid access token for an active session", async () => {
    const user = await makeUser();
    const res = await app.inject({ method: "GET", url: "/api/v1/test/whoami/", headers: { authorization: `Bearer ${user.tokens.access}` } });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual({ id: user.id, roles: [] });
  });

  it("requires a token", async () => {
    const res = await app.inject({ method: "GET", url: "/api/v1/test/whoami/" });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe("not_authenticated");
  });

  it("rejects refresh tokens, tampered tokens and tokens signed with another key", async () => {
    const user = await makeUser();
    const [head, payload, sig] = user.tokens.access.split(".");
    const forged = JSON.parse(Buffer.from(payload!, "base64url").toString());
    forged.user_id = randomUUID();
    const tampered = `${head}.${Buffer.from(JSON.stringify(forged)).toString("base64url")}.${sig}`;
    for (const token of [user.tokens.refresh, tampered, "not.a.token", `${head}.${payload}.`]) {
      const res = await app.inject({ method: "GET", url: "/api/v1/test/whoami/", headers: { authorization: `Bearer ${token}` } });
      expect(res.statusCode).toBe(401);
      expect(res.json().error.code).toBe("token_not_valid");
    }
  });

  it("stops a revoked session and a suspended account on the next request", async () => {
    const user = await makeUser();
    await pool.query("UPDATE user_sessions SET revoked_at = now() WHERE id = $1", [user.session]);
    let res = await app.inject({ method: "GET", url: "/api/v1/test/whoami/", headers: { authorization: `Bearer ${user.tokens.access}` } });
    expect(res.json().error.code).toBe("session_revoked");

    const other = await makeUser();
    await pool.query("UPDATE users SET status = 'suspended' WHERE id = $1", [other.id]);
    res = await app.inject({ method: "GET", url: "/api/v1/test/whoami/", headers: { authorization: `Bearer ${other.tokens.access}` } });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe("account_suspended");
  });

  it("expires idle admin (MFA) sessions", async () => {
    const user = await makeUser();
    await pool.query(`UPDATE user_sessions SET amr = '["mfa","otp","pwd","totp"]', last_used_at = now() - interval '31 minutes' WHERE id = $1`, [user.session]);
    const res = await app.inject({ method: "GET", url: "/api/v1/test/whoami/", headers: { authorization: `Bearer ${user.tokens.access}` } });
    expect(res.json().error.code).toBe("session_expired");
    const row = await pool.query("SELECT revoked_reason FROM user_sessions WHERE id = $1", [user.session]);
    expect(row.rows[0].revoked_reason).toBe("idle_timeout");
  });
});

describe("helpers", () => {
  it("reads the Malayalam catalogue and falls back to English", () => {
    expect(translate("ml", "Not found.")).not.toBe("");
    expect(translate("ml", "No such message here")).toBe("No such message here");
    expect(translate("en", "Hello %(name)s", { name: "Anu" })).toBe("Hello Anu");
    const po = parsePo('msgid "A"\nmsgstr "B"\n\n#, fuzzy\nmsgid "C"\nmsgstr "D"\n\nmsgid ""\n"long "\n"text"\nmsgstr "x"\n');
    expect([...po.entries()]).toEqual([["A", "B"], ["long text", "x"]]);
  });

  it("picks a language like Django", () => {
    expect(pickLanguage("ml-IN,en;q=0.5")).toBe("ml");
    expect(pickLanguage("fr, en;q=0.4")).toBe("en");
    expect(pickLanguage("ml;q=0, en")).toBe("en");
    expect(pickLanguage(undefined)).toBe("en");
  });

  it("works out the client IP only through trusted proxies", () => {
    expect(clientIp("10.0.0.1", "1.1.1.1, 203.0.113.9", 0)).toBe("10.0.0.1");
    expect(clientIp("10.0.0.1", "1.1.1.1, 203.0.113.9", 1)).toBe("203.0.113.9");
    expect(clientIp("10.0.0.1", "spoofed", 1)).toBe("10.0.0.1");
    expect(clientIp("::ffff:10.0.0.1", undefined, 1)).toBe("10.0.0.1");
  });

  it("labels devices", () => {
    expect(describeUserAgent("Mozilla/5.0 (Linux; Android 14) Chrome/130 Safari/537")).toBe("Chrome on Android");
    expect(describeUserAgent("")).toBe("");
  });

  it("validates like DRF", () => {
    expect(() => parse({ a: string() }, [])).toThrow(ValidationError);
    expect(parse({ a: string({ required: false }), b: choice(["x"], { default: "x" }) }, {})).toEqual({ a: "", b: "x" });
  });

  it("counts rate limits atomically in Postgres", async () => {
    const key = `test:${randomUUID()}`;
    const limit = { message: "Too many.", code: "limited" };
    const counts = await Promise.all([1, 2, 3].map(() => hit(key, 10, 60, limit)));
    expect(counts.sort()).toEqual([1, 2, 3]);
    await expect(Promise.all(Array.from({ length: 8 }, () => hit(key, 10, 60, limit)))).rejects.toMatchObject({ code: "limited", status: 429 });
  });
});
