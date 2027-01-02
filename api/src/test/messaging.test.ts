/**
 * Messaging: private communication between candidates only after mutual acceptance, re-checked on
 * every read and send. Ported from tests/backend/test_phase7_messaging.py. Synthetic data only.
 */
import { randomUUID } from "node:crypto";

import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { pool } from "../db/pool.js";
import { createServer } from "../routes.js";
import { createUser, linkBroker, linkGuardian, makeCandidate, resetState, setSetting, tokensFor } from "./helpers.js";

const app = createServer();
afterAll(async () => {
  await app.close();
  await pool.end();
});
beforeEach(async () => {
  await resetState();
  await pool.query("UPDATE candidate_profiles SET status = 'draft'");
});

type Method = "GET" | "POST";
const call = (method: Method, url: string, token: string, payload?: unknown) =>
  app.inject({ method, url: `/api/v1/${url}`, payload: payload as object, headers: { authorization: `Bearer ${token}` } });

async function pair() {
  const asha = await makeCandidate({ gender: "woman", seeking: ["man"], name: "Asha Synthetic" });
  const ravi = await makeCandidate({ gender: "man", seeking: ["woman"], name: "Ravi Synthetic" });
  return { asha, ravi };
}

async function mutual() {
  const { asha, ravi } = await pair();
  const interest = (await call("POST", "candidate/interests/", asha.token, { profile_id: ravi.profileId })).json().data.id;
  expect((await call("POST", `candidate/interests/${interest}/accept/`, ravi.token)).statusCode).toBe(200);
  const conv = (await pool.query("SELECT c.id FROM conversations c JOIN match_connections m ON m.id = c.connection_id WHERE m.interest_id = $1", [interest])).rows[0].id as string;
  return { asha, ravi, conv, interest };
}

const sendMsg = (who: { token: string }, conv: string, body: unknown = "Hello, nice to meet you.", extra: Record<string, unknown> = {}) =>
  call("POST", `candidate/conversations/${conv}/messages/`, who.token, { body, ...extra });
const messageCount = async (conv: string) => (await pool.query<{ n: number }>("SELECT count(*)::int AS n FROM messages WHERE conversation_id = $1", [conv])).rows[0]!.n;
const convStatus = async (conv: string) => (await pool.query("SELECT status FROM conversations WHERE id = $1", [conv])).rows[0].status;

describe("who may message", () => {
  it("opens no conversation before mutual acceptance", async () => {
    const { asha, ravi } = await pair();
    const interest = (await call("POST", "candidate/interests/", asha.token, { profile_id: ravi.profileId })).json().data.id;
    expect((await call("GET", "candidate/conversations/", asha.token)).json().data).toEqual([]);
    await call("POST", `candidate/interests/${interest}/decline/`, ravi.token);
    expect((await call("GET", "candidate/conversations/", ravi.token)).json().data).toEqual([]);
  });

  it("mutual acceptance opens one conversation for both", async () => {
    const { asha, ravi, conv } = await mutual();
    expect((await call("GET", "candidate/conversations/", asha.token)).json().data.map((c: { id: string }) => c.id)).toEqual([conv]);
    expect((await sendMsg(asha, conv)).statusCode).toBe(201);
    const res = await call("GET", `candidate/conversations/${conv}/messages/`, ravi.token);
    expect(res.statusCode).toBe(200);
    expect(res.json().data[0]).toMatchObject({ body: "Hello, nice to meet you.", mine: false, read: false });
    const detail = (await call("GET", `candidate/conversations/${conv}/`, ravi.token)).json().data;
    expect(detail).toMatchObject({ id: conv, unread: 1, last_message: { mine: false, preview: "Hello, nice to meet you." } });
    expect(detail.profile.id).toBe(asha.profileId);
  });

  it("an outsider gets 404 for every route, whatever the id", async () => {
    const { asha, conv } = await mutual();
    await sendMsg(asha, conv);
    const outsider = await makeCandidate({ gender: "woman", seeking: ["man"], name: "Mira Synthetic" });
    const responses = [
      await call("GET", `candidate/conversations/${conv}/`, outsider.token),
      await call("GET", `candidate/conversations/${conv}/messages/`, outsider.token),
      await sendMsg(outsider, conv),
      await call("POST", `candidate/conversations/${conv}/read/`, outsider.token),
      await call("POST", `candidate/conversations/${conv}/block/`, outsider.token),
      await call("POST", `candidate/conversations/${conv}/report/`, outsider.token, { category: "harassment", description: "Trying to tamper here" }),
      await call("GET", `candidate/conversations/${randomUUID()}/messages/`, outsider.token),
      await call("GET", "candidate/conversations/not-a-uuid/messages/", outsider.token),
    ];
    for (const res of responses) {
      expect(res.statusCode).toBe(404);
      expect(res.body).not.toContain("Hello");
    }
    expect(await messageCount(conv)).toBe(1);
  });

  it("extra body fields cannot redirect a message", async () => {
    const { asha, ravi, conv } = await mutual();
    const res = await sendMsg(asha, conv, "Hi", { sender_profile: ravi.profileId, conversation: randomUUID() });
    expect(res.statusCode).toBe(201);
    const row = (await pool.query("SELECT sender_profile_id, conversation_id FROM messages WHERE id = $1", [res.json().data.id])).rows[0];
    expect(row).toEqual({ sender_profile_id: asha.profileId, conversation_id: conv });
  });

  it("a block locks the conversation for both and hides history", async () => {
    const { asha, ravi, conv } = await mutual();
    await sendMsg(asha, conv);
    expect((await call("POST", `candidate/conversations/${conv}/block/`, ravi.token)).json().data).toEqual({ blocked: true });
    expect(await convStatus(conv)).toBe("locked");
    for (const who of [asha, ravi]) {
      expect((await call("GET", `candidate/conversations/${conv}/messages/`, who.token)).statusCode).toBe(403);
      expect((await sendMsg(who, conv)).statusCode).toBe(403);
      expect((await call("GET", "candidate/conversations/", who.token)).json().data).toEqual([]);
    }
    expect(await messageCount(conv)).toBe(1);
  });

  it("a block through the profile route also locks", async () => {
    const { asha, ravi, conv } = await mutual();
    await call("POST", "candidate/blocks/", asha.token, { profile_id: ravi.profileId });
    expect((await sendMsg(ravi, conv)).statusCode).toBe(403);
  });

  it("a suspended member locks the conversation until reinstated", async () => {
    const { asha, ravi, conv } = await mutual();
    await pool.query("UPDATE users SET status = 'suspended' WHERE id = $1", [ravi.user.id]);
    const res = await sendMsg(asha, conv);
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe("conversation_unavailable");
    expect((await call("GET", "candidate/conversations/", asha.token)).json().data).toEqual([]);
    await pool.query("UPDATE users SET status = 'active' WHERE id = $1", [ravi.user.id]);
    expect((await sendMsg(asha, conv)).statusCode).toBe(201);
  });

  it("an ended connection locks the conversation", async () => {
    const { asha, conv } = await mutual();
    await pool.query("UPDATE match_connections SET status = 'ended' WHERE id = (SELECT connection_id FROM conversations WHERE id = $1)", [conv]);
    expect((await sendMsg(asha, conv)).statusCode).toBe(403);
    expect(await convStatus(conv)).toBe("locked");
  });

  it("follows the messaging feature switch", async () => {
    const { asha, conv } = await mutual();
    await setSetting("features.messaging_enabled", false);
    const res = await sendMsg(asha, conv);
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe("feature_disabled");
    expect((await call("GET", "candidate/connections/", asha.token)).json().data[0].chat_available).toBe(false);
  });

  it("guardians, brokers and admins have no way in, whatever their permissions", async () => {
    const { asha, conv } = await mutual();
    await sendMsg(asha, conv);
    const guardian = await createUser({ roles: ["guardian"] });
    await linkGuardian(guardian.id, asha.profileId, asha.user.id, ["view_profile", "search_matches", "view_interest_status", "send_interest", "manage_shortlist"]);
    const broker = await createUser({ roles: ["broker_owner"] });
    await linkBroker(broker.id, asha.profileId, asha.user.id, ["view_profile", "view_interest_status", "suggest_matches", "send_interest"]);
    const admin = await createUser({ roles: ["super_admin"] });
    for (const id of [guardian.id, broker.id, admin.id]) {
      const token = (await tokensFor(id, ["pwd", "otp", "mfa", "totp"])).access;
      expect((await call("GET", "candidate/conversations/", token)).statusCode).toBe(403);
      const read = await call("GET", `candidate/conversations/${conv}/messages/`, token);
      expect(read.statusCode).toBe(403);
      expect(read.body).not.toContain("Hello");
      expect((await sendMsg({ token }, conv)).statusCode).toBe(403);
    }
    expect(await messageCount(conv)).toBe(1);
  });

  it("a paused member keeps their conversations", async () => {
    const { asha, conv } = await mutual();
    expect((await call("POST", "candidate/profile/pause/", asha.token)).statusCode).toBe(200);
    expect((await sendMsg(asha, conv, "Still here.")).statusCode).toBe(201);
  });
});

describe("messages", () => {
  it("validates text and stores it encrypted", async () => {
    const { asha, ravi, conv } = await mutual();
    for (const body of ["   ", "x".repeat(2001), "bad \x00 char", "hidden ‮ text"]) {
      expect((await sendMsg(asha, conv, body)).statusCode).toBe(400);
    }
    const tooLong = await sendMsg(asha, conv, "x".repeat(2001));
    expect(tooLong.json().error.code).toBe("message_too_long");
    expect(tooLong.json().message).toBe("Messages can be up to 2000 characters.");
    expect((await sendMsg(asha, conv, null)).json().error.details).toEqual({ body: ["This field is required."] });
    expect((await sendMsg(asha, conv, "hi", { client_id: "nope" })).json().error.details).toEqual({ client_id: ["Must be a valid UUID."] });
    const script = "<script>alert('x')</script> hello";
    expect((await sendMsg(asha, conv, script)).statusCode).toBe(201);
    const raw = (await pool.query("SELECT body_encrypted FROM messages WHERE conversation_id = $1", [conv])).rows[0].body_encrypted as string;
    expect(raw).not.toContain("script");
    expect(raw).not.toContain("hello");
    expect((await call("GET", `candidate/conversations/${conv}/messages/`, ravi.token)).json().data[0].body).toBe(script);
  });

  it("a repeated client id returns the first message", async () => {
    const { asha, ravi, conv } = await mutual();
    const clientId = randomUUID();
    const first = await sendMsg(asha, conv, "Once", { client_id: clientId });
    const second = await sendMsg(asha, conv, "Once", { client_id: clientId });
    expect([first.statusCode, second.statusCode]).toEqual([201, 200]);
    expect(second.json().data.id).toBe(first.json().data.id);
    expect(await messageCount(conv)).toBe(1);
    // The same client id from the other member is a separate message.
    expect((await sendMsg(ravi, conv, "Twice", { client_id: clientId })).statusCode).toBe(201);
  });

  it("limits messages per minute", async () => {
    const { asha, conv } = await mutual();
    await setSetting("messaging.messages_per_minute", 3);
    const codes = [];
    for (let i = 0; i < 4; i++) codes.push((await sendMsg(asha, conv, `message ${i}`)).statusCode);
    expect(codes).toEqual([201, 201, 201, 429]);
  });

  it("pages history newest first and shows read status", async () => {
    const { asha, ravi, conv } = await mutual();
    await setSetting("messaging.messages_per_minute", 120);
    for (let i = 0; i < 35; i++) await sendMsg(asha, conv, `message ${i}`);
    const page1 = (await call("GET", `candidate/conversations/${conv}/messages/`, ravi.token)).json();
    expect(page1.data).toHaveLength(30);
    expect(page1.meta.has_more).toBe(true);
    expect(page1.data[0].body).toBe("message 34");
    const page2 = (await call("GET", `candidate/conversations/${conv}/messages/?before=${page1.meta.next_before}`, ravi.token)).json();
    expect(page2.data).toHaveLength(5);
    expect(page2.meta).toEqual({ has_more: false, next_before: null });
    expect(page2.data[4].body).toBe("message 0");
    const bad = await call("GET", `candidate/conversations/${conv}/messages/?before=${randomUUID()}`, ravi.token);
    expect(bad.json().error.code).toBe("invalid_cursor");
    expect((await call("GET", "candidate/conversations/", ravi.token)).json().data[0].unread).toBe(35);
    expect((await call("GET", `candidate/conversations/${conv}/messages/`, asha.token)).json().data[0].read).toBe(false);
    await call("POST", `candidate/conversations/${conv}/read/`, ravi.token);
    expect((await call("GET", "candidate/conversations/", ravi.token)).json().data[0].unread).toBe(0);
    expect((await call("GET", `candidate/conversations/${conv}/messages/`, asha.token)).json().data[0].read).toBe(true);
  });

  it("notifies without content, once per unread batch", async () => {
    const { asha, ravi, conv } = await mutual();
    await sendMsg(asha, conv, "Secret first line");
    await sendMsg(asha, conv, "Secret second line");
    const notes = async () =>
      (await pool.query("SELECT params, data, read_at FROM notifications WHERE user_id = $1 AND type = 'message.received' ORDER BY created_at", [ravi.user.id])).rows;
    let rows = await notes();
    expect(rows).toHaveLength(1);
    expect(JSON.stringify(rows)).not.toContain("Secret");
    expect(rows[0].data.path).toBe(`/candidate/messages/${conv}`);
    await call("POST", `candidate/conversations/${conv}/read/`, ravi.token);
    rows = await notes();
    expect(rows[0].read_at).not.toBeNull();
    await sendMsg(asha, conv, "Secret third line");
    expect(await notes()).toHaveLength(2);
  });

  it("reports through moderation without message text and can block in the same step", async () => {
    const { asha, ravi, conv } = await mutual();
    await sendMsg(ravi, conv, "Rude synthetic message");
    const invalid = await call("POST", `candidate/conversations/${conv}/report/`, asha.token, { category: "nonsense", description: "" });
    expect(Object.keys(invalid.json().error.details).sort()).toEqual(["category", "description"]);
    const res = await call("POST", `candidate/conversations/${conv}/report/`, asha.token, { category: "harassment", description: "Unwanted messages in chat", block: true });
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json().data).toEqual({ blocked: true });
    const report = (await pool.query("SELECT target_user_id, content_ref, description, target_kind FROM reports WHERE reporter_id = $1", [asha.user.id])).rows;
    expect(report).toHaveLength(1);
    expect(report[0]).toMatchObject({ target_user_id: ravi.user.id, content_ref: `conversation:${conv}`, target_kind: "account" });
    expect(report[0].description).not.toContain("Rude");
    expect(await convStatus(conv)).toBe("locked");
    // A second open report on the same member is refused; reporting still works on a locked conversation.
    const again = await call("POST", `candidate/conversations/${conv}/report/`, asha.token, { category: "harassment", description: "Another report here" });
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe("report_exists");
  });
});
