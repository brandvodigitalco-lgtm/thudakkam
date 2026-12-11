/**
 * Self-service data export, ported from tests/backend/test_phase8_data_export.py: needs a step-up
 * code, is limited per day, is audited, contains the member's own data and never secrets, other
 * members' contact details or messages other members sent. Synthetic data only.
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { pool } from "../db/pool.js";
import { createServer } from "../routes.js";
import { createUser, lastCode, makeCandidate, resetState, setSetting, tokensFor } from "./helpers.js";

const app = createServer();
afterAll(async () => {
  await app.close();
  await pool.end();
});
beforeEach(resetState);

const EXPORT = "account/export/";
const C = "candidate/";
const call = (method: "GET" | "POST", url: string, token: string | null, payload?: unknown, headers: Record<string, string> = {}) =>
  app.inject({ method, url: `/api/v1/${url}`, payload: payload as object, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers } });

async function code(token: string, phone: string): Promise<string> {
  expect((await call("POST", "auth/send-otp/", token, { purpose: "step_up" })).statusCode).toBe(200);
  return lastCode(phone);
}

const exportFor = async (token: string, phone: string, headers: Record<string, string> = {}) => call("POST", EXPORT, token, { code: await code(token, phone) }, headers);

const SENSITIVE = /(password$|hash|secret|encrypted|token|^ip$|user_agent|fingerprint|otp)/i;
function sensitiveKeys(value: unknown, found = new Set<string>()): Set<string> {
  if (Array.isArray(value)) value.forEach((v) => sensitiveKeys(v, found));
  else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      if (SENSITIVE.test(k) && k !== "has_password") found.add(k);
      sensitiveKeys(v, found);
    }
  }
  return found;
}

const exportAudits = async (userId: string) => Number((await pool.query("SELECT count(*) FROM audit_logs WHERE action = 'account.data_exported' AND target_id = $1", [userId])).rows[0].count);

describe("data export", () => {
  it("needs sign-in and a step-up code", async () => {
    expect((await call("POST", EXPORT, null, { code: "123456" })).statusCode).toBe(401);
    const alice = await makeCandidate({ name: "Alice Export" });
    expect((await call("POST", EXPORT, alice.token, {})).statusCode).toBe(400);
    const wrong = await call("POST", EXPORT, alice.token, { code: "000000" });
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json().error.code).toBe("otp_invalid");
    expect(await exportAudits(alice.user.id)).toBe(0);
  });

  it("a candidate's export holds their own data only", async () => {
    const alice = await makeCandidate({ gender: "woman", seeking: ["man"], name: "Alice Export" });
    const bob = await makeCandidate({ gender: "man", seeking: ["woman"], name: "Bobby Export" });
    const carl = await makeCandidate({ gender: "man", seeking: ["woman"], name: "Carl Export" });
    const sent = await call("POST", `${C}interests/`, alice.token, { profile_id: bob.profileId });
    expect(sent.statusCode, sent.body).toBe(201);
    expect((await call("POST", `${C}interests/${sent.json().data.id}/accept/`, bob.token)).statusCode).toBe(200);
    const conv = (await call("GET", `${C}conversations/`, alice.token)).json().data[0].id;
    expect([200, 201]).toContain((await call("POST", `${C}conversations/${conv}/messages/`, alice.token, { body: "Hello from Alice" })).statusCode);
    expect([200, 201]).toContain((await call("POST", `${C}conversations/${conv}/messages/`, bob.token, { body: "Private reply from Bobby" })).statusCode);
    expect((await call("POST", `${C}shortlist/`, alice.token, { profile_id: carl.profileId, note: "Synthetic note" })).statusCode).toBe(201);

    const res = await exportFor(alice.token, alice.user.phone);
    expect(res.statusCode, res.body).toBe(200);
    const data = res.json().data;
    const bobCode = (await pool.query("SELECT profile_code FROM candidate_profiles WHERE id = $1", [bob.profileId])).rows[0].profile_code;
    expect(data.format_version).toBe(1);
    expect(data.account.phone).toBe(alice.user.phone);
    expect(data.candidate.profile.id).toBe(alice.profileId);
    expect(data.candidate.connections[0].profile_code).toBe(bobCode);
    expect(data.candidate.interests.map((i: { direction: string }) => i.direction)).toEqual(["sent"]);
    expect(data.candidate.shortlist[0].note).toBe("Synthetic note");
    expect(data.candidate.messages_sent.map((m: { body: string }) => m.body)).toEqual(["Hello from Alice"]);
    const text = JSON.stringify(data);
    for (const absent of ["Private reply from Bobby", bob.user.phone, bob.user.email, "Bobby Export"]) expect(text).not.toContain(absent);
    expect([...sensitiveKeys(data)]).toEqual([]);
    expect(await exportAudits(alice.user.id)).toBe(1);
  });

  it("is limited per day", async () => {
    await setSetting("account.data_exports_per_day", 1);
    const alice = await makeCandidate({ name: "Alice Export" });
    expect((await exportFor(alice.token, alice.user.phone)).statusCode).toBe(200);
    const again = await call("POST", EXPORT, alice.token, { code: "123456" });
    expect(again.statusCode).toBe(429);
    expect(again.json().error.code).toBe("export_limit");
  });

  it("a guardian can export their own account", async () => {
    const guardian = await createUser({ roles: ["guardian"] });
    const res = await exportFor((await tokensFor(guardian.id)).access, guardian.phone);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().data.candidate).toBeNull();
    expect(res.json().data.account.phone).toBe(guardian.phone);
  });

  it("answers in Malayalam", async () => {
    const alice = await makeCandidate({ name: "Alice Export" });
    const res = await exportFor(alice.token, alice.user.phone, { "accept-language": "ml" });
    expect(res.statusCode).toBe(200);
    expect(res.json().message).toMatch(/[ഀ-ൿ]/);
  });
});
