/**
 * Retention purge jobs (core/retention.ts; PRIVACY_AND_DATA_PROTECTION §6, decision D-12). Every
 * period defaults to 0 (keep). Ported from tests/backend/test_retention.py. Synthetic data only.
 * Tests share one database, so assertions look at this test's own rows.
 */
import { randomUUID } from "node:crypto";

import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { runRetention } from "../core/retention.js";
import { pool } from "../db/pool.js";
import { daily } from "../jobs.js";
import { createServer } from "../routes.js";
import { createUser, makeCandidate, resetState, setSetting, tokensFor } from "./helpers.js";

const app = createServer();
afterAll(async () => {
  await app.close();
  await pool.end();
});
beforeEach(resetState);

const MSG_KEY = "retention.messages_after_connection_end_days";
const WHY = { reason_code: "ops", reason_text: "Synthetic test change" };
const call = (method: "GET" | "POST" | "PATCH", url: string, token: string, payload?: unknown) =>
  app.inject({ method, url: `/api/v1/${url}`, payload: payload as object, headers: { authorization: `Bearer ${token}` } });

const messageCount = async (conv: string) => (await pool.query<{ n: number }>("SELECT count(*)::int AS n FROM messages WHERE conversation_id = $1", [conv])).rows[0]!.n;
const purgeAudits = async () => (await pool.query<{ n: number }>("SELECT count(*)::int AS n FROM audit_logs WHERE action = 'retention.purged'")).rows[0]!.n;

async function conversation(end: boolean, daysAgo = 200) {
  const asha = await makeCandidate({ gender: "woman", seeking: ["man"], name: "Alice Retention" });
  const ravi = await makeCandidate({ gender: "man", seeking: ["woman"], name: "Bobby Retention" });
  const interest = (await call("POST", "candidate/interests/", asha.token, { profile_id: ravi.profileId })).json().data.id;
  expect((await call("POST", `candidate/interests/${interest}/accept/`, ravi.token)).statusCode).toBe(200);
  const { conv, connection } = (
    await pool.query("SELECT c.id AS conv, m.id AS connection FROM conversations c JOIN match_connections m ON m.id = c.connection_id WHERE m.interest_id = $1", [interest])
  ).rows[0];
  expect((await call("POST", `candidate/conversations/${conv}/messages/`, asha.token, { body: "Synthetic hello" })).statusCode).toBe(201);
  if (end) {
    expect((await call("POST", `candidate/connections/${connection}/end/`, asha.token)).statusCode).toBe(200);
    expect((await pool.query("SELECT status FROM conversations WHERE id = $1", [conv])).rows[0].status).toBe("locked");
    await pool.query("UPDATE conversations SET locked_at = now() - make_interval(days => $2) WHERE id = $1", [conv, daysAgo]);
  }
  return { asha, ravi, conv: conv as string };
}

describe("retention purges", () => {
  it("keeps everything by default", async () => {
    const { conv } = await conversation(true);
    const audits = await purgeAudits();
    expect(Object.values(await runRetention()).every((n) => n === 0)).toBe(true);
    expect(await messageCount(conv)).toBe(1);
    expect(await purgeAudits()).toBe(audits);
    expect((await daily()).retention).toEqual({ messages: 0, otp_records: 0, sessions: 0, recently_viewed: 0 });
  });

  it("deletes messages after the period and keeps the conversation row", async () => {
    const old = await conversation(true, 200);
    const recent = await conversation(true, 10);
    await setSetting(MSG_KEY, 180);
    const audits = await purgeAudits();
    const counts = await runRetention();
    expect(counts.messages).toBeGreaterThanOrEqual(1);
    expect(await messageCount(old.conv)).toBe(0);
    expect((await pool.query("SELECT 1 FROM conversations WHERE id = $1", [old.conv])).rowCount).toBe(1);
    expect(await messageCount(recent.conv)).toBe(1);
    expect(await purgeAudits()).toBe(audits + 1);
    const log = (await pool.query("SELECT after, target_type, target_id FROM audit_logs WHERE action = 'retention.purged' ORDER BY created_at DESC LIMIT 1")).rows[0];
    expect(log).toMatchObject({ target_type: "retention", target_id: "scheduled" });
    expect(log.after.messages).toBe(counts.messages);
    expect((await runRetention()).messages).toBe(0); // idempotent
  });

  it("an open report between the members holds the conversation", async () => {
    const { asha, ravi, conv } = await conversation(true);
    const report = randomUUID();
    await pool.query(
      `INSERT INTO reports (id, created_at, updated_at, target_kind, category, description, content_ref, status, resolved_at,
         resolution_note, malicious, assigned_to_id, reporter_id, resolved_by_id, target_profile_id, target_user_id)
       VALUES ($1, now(), now(), 'account', 'harassment', 'Synthetic report text for a retention test.', '', 'open', NULL, '', false, NULL, $2, NULL, NULL, $3)`,
      [report, ravi.user.id, asha.user.id],
    );
    await setSetting(MSG_KEY, 180);
    await runRetention();
    expect(await messageCount(conv)).toBe(1);
    await pool.query("UPDATE reports SET status = 'resolved' WHERE id = $1", [report]);
    await runRetention();
    expect(await messageCount(conv)).toBe(0);
  });

  it("never touches active conversations", async () => {
    const { conv } = await conversation(false);
    await pool.query("UPDATE messages SET created_at = now() - interval '1000 days' WHERE conversation_id = $1", [conv]);
    await setSetting(MSG_KEY, 30);
    await runRetention();
    expect(await messageCount(conv)).toBe(1);
  });

  it("purges old OTP records, ended sessions and recently viewed entries", async () => {
    const user = await createUser();
    const old = "now() - interval '120 days'";
    const otp = randomUUID();
    await pool.query(
      `INSERT INTO otp_verifications (id, created_at, updated_at, channel, destination, purpose, code_hash, expires_at, attempts,
         consumed_at, token_used_at, resend_available_at, ip, device_fingerprint, user_id)
       VALUES ($1, ${old}, ${old}, 'sms', $2, 'login', $3, ${old}, 0, NULL, NULL, ${old}, NULL, '', $4)`,
      [otp, user.phone, "0".repeat(64), user.id],
    );
    const session = (revoked: string | null, lastUsed: string) =>
      pool.query(
        `INSERT INTO user_sessions (id, created_at, updated_at, device_name, platform, ip, user_agent, amr, last_used_at, revoked_at, revoked_reason, user_id)
         VALUES ($1, ${old}, ${old}, '', '', NULL, '', '["pwd","otp"]', ${lastUsed}, ${revoked ?? "NULL"}, $2, $3)`,
        [randomUUID(), revoked ? "logout" : "", user.id],
      );
    await session(old, old);
    await session(null, old);
    const live = (await tokensFor(user.id)).session_id;
    const viewer = await makeCandidate({ name: "Viewer Retention" });
    const seen = await makeCandidate({ gender: "man", seeking: ["woman"], name: "Seen Retention" });
    await pool.query(
      `INSERT INTO recently_viewed_profiles (id, created_at, updated_at, last_viewed_at, profile_id, viewer_id) VALUES ($1, ${old}, ${old}, ${old}, $2, $3)`,
      [randomUUID(), seen.profileId, viewer.profileId],
    );
    for (const key of ["retention.otp_records_days", "retention.ended_sessions_days", "retention.recently_viewed_days"]) await setSetting(key, 90);
    const counts = await runRetention();
    expect(counts.otp_records).toBeGreaterThanOrEqual(1);
    expect((await pool.query("SELECT 1 FROM otp_verifications WHERE id = $1", [otp])).rowCount).toBe(0);
    expect(counts.sessions).toBeGreaterThanOrEqual(2);
    expect((await pool.query("SELECT id FROM user_sessions WHERE user_id = $1", [user.id])).rows.map((r) => r.id)).toEqual([live]);
    expect(counts.recently_viewed).toBeGreaterThanOrEqual(1);
    expect((await pool.query("SELECT 1 FROM recently_viewed_profiles WHERE viewer_id = $1", [viewer.profileId])).rowCount).toBe(0);
  });

  it("refuses short periods; only a super admin changes them", async () => {
    const boss = await createUser({ roles: ["super_admin"] });
    const token = (await tokensFor(boss.id, ["pwd", "otp", "mfa", "totp"])).access;
    const bad = await call("PATCH", "admin/settings/", token, { values: { [MSG_KEY]: 1 }, ...WHY });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.details.values[MSG_KEY]).toEqual([`${MSG_KEY} must be 0 (keep) or at least 30 days`]);
    expect((await call("PATCH", "admin/settings/", token, { values: { [MSG_KEY]: 180 }, ...WHY })).statusCode).toBe(200);
    expect((await call("PATCH", "admin/settings/", token, { values: { [MSG_KEY]: 0 }, ...WHY })).statusCode).toBe(200);
    const items = (await call("GET", "admin/settings/", token)).json().data.items as { key: string; group: string }[];
    expect(items.find((i) => i.key === MSG_KEY)!.group).toBe("security");
  });
});
