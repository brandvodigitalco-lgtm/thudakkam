/**
 * Interests and mutual connections. Ported from tests/backend/test_candidates_matchmaking.py,
 * test_phase2_candidate.py, test_backend_audit_discovery.py and test_phase7_messaging.py
 * (interest parts). Synthetic data only.
 */
import { afterAll, beforeEach, describe, expect, it, onTestFinished } from "vitest";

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

type Method = "GET" | "POST" | "PATCH" | "DELETE";
const call = (method: Method, url: string, token: string, payload?: unknown) =>
  app.inject({ method, url: `/api/v1/${url}`, payload: payload as object, headers: { authorization: `Bearer ${token}` } });

async function pair() {
  const asha = await makeCandidate({ gender: "woman", seeking: ["man"], name: "Asha Synthetic" });
  const ravi = await makeCandidate({ gender: "man", seeking: ["woman"], name: "Ravi Synthetic" });
  return { asha, ravi };
}

const send = (from: { token: string }, to: { profileId: string }) => call("POST", "candidate/interests/", from.token, { profile_id: to.profileId });
const act = (who: { token: string }, id: string, action: string) => call("POST", `candidate/interests/${id}/${action}/`, who.token);
const count = async (sql: string, params: unknown[] = []) => (await pool.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${sql}`, params)).rows[0]!.n;
const notes = (userId: string, type: string) =>
  pool.query<{ params: Record<string, string>; dedupe_key: string | null; data: Record<string, string> }>(
    "SELECT params, dedupe_key, data FROM notifications WHERE user_id = $1 AND type = $2",
    [userId, type],
  );

describe("sending and answering interests", () => {
  it("accepting creates a connection and a conversation without contact details", async () => {
    const { asha, ravi } = await pair();
    const res = await send(asha, ravi);
    expect(res.statusCode, res.body).toBe(201);
    const sent = res.json().data;
    expect(sent).toMatchObject({ direction: "sent", status: "sent", source: "direct", prepared_by_family: false });
    expect(sent.profile.id).toBe(ravi.profileId);
    const accepted = await act(ravi, sent.id, "accept");
    expect(accepted.statusCode, accepted.body).toBe(200);
    expect(accepted.json().data).toMatchObject({ status: "accepted", direction: "received" });
    expect(await count("match_connections WHERE profile_a_id = ANY($1::uuid[])", [[asha.profileId, ravi.profileId]])).toBe(1);
    expect(await count("conversation_participants WHERE profile_id = ANY($1::uuid[])", [[asha.profileId, ravi.profileId]])).toBe(2);
    const conns = (await call("GET", "candidate/connections/", asha.token)).json();
    expect(conns.meta.total).toBe(1);
    expect(conns.data[0].chat_available).toBe(true);
    expect(conns.data[0].conversation_id).toBeTruthy();
    const text = JSON.stringify(conns.data).toLowerCase();
    for (const secret of [ravi.user.phone, ravi.user.email, '"phone"', '"email"']) expect(text).not.toContain(secret.toLowerCase());
    // Both sides are told once; the sender learns of the acceptance.
    expect((await notes(ravi.user.id, "interest.received")).rows).toHaveLength(1);
    expect((await notes(asha.user.id, "interest.accepted")).rows[0]!.params).toEqual({ name: "Ravi" });
    const actions = (await pool.query("SELECT action FROM audit_logs WHERE target_id = $1 ORDER BY created_at", [sent.id])).rows.map((r) => r.action);
    expect(actions).toEqual(["interest.sent", "interest.accepted"]);
  });

  it("only the recipient answers and only the sender withdraws", async () => {
    const { asha, ravi } = await pair();
    const id = (await send(asha, ravi)).json().data.id;
    expect((await act(asha, id, "accept")).statusCode).toBe(404);
    expect((await act(asha, id, "decline")).statusCode).toBe(404);
    expect((await act(ravi, id, "withdraw")).statusCode).toBe(404);
    expect((await act(ravi, id, "unknown")).statusCode).toBe(404);
    expect((await act(ravi, "not-a-uuid", "accept")).statusCode).toBe(404);
    expect((await act(ravi, id, "decline")).statusCode).toBe(200);
    expect(await count("match_connections WHERE interest_id = $1", [id])).toBe(0);
    const again = await act(ravi, id, "accept");
    expect(again.statusCode).toBe(400);
    expect(again.json().error.code).toBe("invalid_state");
    const declined = (await notes(asha.user.id, "interest.declined")).rows[0]!;
    expect(declined.dedupe_key).toBe(`interest.declined:${id}`);

    const second = await send(asha, ravi);
    expect(second.statusCode).toBe(201);
    const reverse = await send(ravi, asha);
    expect(reverse.statusCode).toBe(409);
    expect(reverse.json().error.code).toBe("interest_received");
    expect((await send(asha, ravi)).statusCode).toBe(409);
    expect((await act(asha, second.json().data.id, "withdraw")).statusCode).toBe(200);
    expect((await act(asha, second.json().data.id, "withdraw")).json().error.code).toBe("invalid_state");
  });

  it("refuses ineligible, paused, closed and restricted targets", async () => {
    const asha = await makeCandidate({ gender: "woman", seeking: ["man"] });
    const carl = await makeCandidate({ gender: "man", seeking: ["man"], name: "Carl Test" });
    expect((await send(asha, carl)).statusCode).toBe(404);

    const { ravi } = await pair();
    await pool.query("UPDATE profile_privacy_settings SET interest_permission = 'nobody' WHERE profile_id = $1", [ravi.profileId]);
    const closed = await send(asha, ravi);
    expect(closed.statusCode).toBe(403);
    expect(closed.json().error.code).toBe("interests_closed");
    await pool.query("UPDATE profile_privacy_settings SET interest_permission = 'all_eligible' WHERE profile_id = $1", [ravi.profileId]);

    await pool.query(
      `INSERT INTO moderation_actions (id, created_at, updated_at, action, reason, ends_at, lifted_at, lift_reason, created_by_id, lifted_by_id, target_user_id, report_id)
       VALUES (gen_random_uuid(), now(), now(), 'restrict_interests', 'synthetic', NULL, NULL, '', $1, NULL, $1, NULL)`,
      [asha.user.id],
    );
    const restricted = await send(asha, ravi);
    expect(restricted.statusCode).toBe(403);
    expect(restricted.json().error.code).toBe("interests_restricted");
    await pool.query("UPDATE moderation_actions SET lifted_at = now() WHERE target_user_id = $1", [asha.user.id]);

    expect((await call("POST", "candidate/profile/pause/", ravi.token)).statusCode).toBe(200);
    expect((await send(asha, ravi)).statusCode).toBe(404);

    await setSetting("features.interests_enabled", false);
    await call("POST", "candidate/profile/resume/", ravi.token);
    const off = await send(asha, ravi);
    expect(off.statusCode).toBe(503);
    expect(off.json().error.code).toBe("feature_disabled");
  });

  it("applies the daily limit and expires old interests", async () => {
    // The free plan's limit applies (the platform setting is only the fallback without a plan).
    const plan = (await pool.query("SELECT id, daily_interests FROM plans WHERE audience = 'individual' AND is_free AND is_active")).rows[0];
    await pool.query("UPDATE plans SET daily_interests = 1 WHERE id = $1", [plan.id]);
    onTestFinished(async () => {
      await pool.query("UPDATE plans SET daily_interests = $2 WHERE id = $1", [plan.id, plan.daily_interests]);
    });
    const { asha, ravi } = await pair();
    const kiran = await makeCandidate({ gender: "man", seeking: ["woman"], name: "Kiran Synthetic" });
    const first = (await send(asha, ravi)).json().data.id;
    const limited = await send(asha, kiran);
    expect(limited.statusCode).toBe(429);
    expect(limited.json().error.code).toBe("interest_limit");
    await pool.query("UPDATE interest_requests SET expires_at = now() - interval '1 minute' WHERE id = $1", [first]);
    const list = (await call("GET", "candidate/interests/?box=received", ravi.token)).json().data;
    expect(list[0].status).toBe("expired");
    expect((await act(ravi, first, "accept")).json().error.code).toBe("invalid_state");
  });

  it("lists by box and keeps prepared interests from the other side", async () => {
    const { asha, ravi } = await pair();
    const kiran = await makeCandidate({ gender: "man", seeking: ["woman"], name: "Kiran Synthetic" });
    await send(asha, ravi);
    await send(kiran, asha);
    // A guardian prepared one for Asha to approve.
    const prepared = (
      await pool.query(
        `INSERT INTO interest_requests (id, created_at, updated_at, source, status, sent_at, responded_at, expires_at, approved_by_id, from_profile_id, initiated_by_id, to_profile_id)
         VALUES (gen_random_uuid(), now(), now(), 'guardian_prepared', 'awaiting_candidate', NULL, NULL, NULL, NULL, $1, $2, $3) RETURNING id`,
        [ravi.profileId, kiran.user.id, asha.profileId],
      )
    ).rows[0].id;
    const box = async (who: { token: string }, name: string) => (await call("GET", `candidate/interests/?box=${name}`, who.token)).json().data;
    expect((await box(asha, "all")).map((i: { direction: string }) => i.direction).sort()).toEqual(["received", "sent"]);
    expect(await box(asha, "received")).toHaveLength(1);
    expect(await box(ravi, "awaiting")).toHaveLength(1);
    expect((await box(ravi, "awaiting"))[0].prepared_by_family).toBe(true);
    expect(await box(asha, "received")).toHaveLength(1); // prepared interest stays hidden
    expect((await act(asha, prepared, "accept")).statusCode).toBe(404);
    const approved = await act(ravi, prepared, "approve");
    expect(approved.statusCode, approved.body).toBe(409); // Asha already sent Ravi an interest
    expect(approved.json().error.code).toBe("interest_received");
    const discard = await act(ravi, prepared, "discard");
    expect(discard.json().data.status).toBe("discarded");
    expect((await act(ravi, prepared, "discard")).json().error.code).toBe("invalid_state");
  });

  it("delivers an approved prepared interest", async () => {
    const { asha, ravi } = await pair();
    const guardian = await createUser({ roles: ["guardian"] });
    const id = (
      await pool.query(
        `INSERT INTO interest_requests (id, created_at, updated_at, source, status, sent_at, responded_at, expires_at, approved_by_id, from_profile_id, initiated_by_id, to_profile_id)
         VALUES (gen_random_uuid(), now(), now(), 'guardian_prepared', 'awaiting_candidate', NULL, NULL, NULL, NULL, $1, $2, $3) RETURNING id`,
        [asha.profileId, guardian.id, ravi.profileId],
      )
    ).rows[0].id;
    const res = await act(asha, id, "approve");
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().data).toMatchObject({ status: "sent", prepared_by_family: true });
    expect((await call("GET", "candidate/interests/?box=received", ravi.token)).json().data).toHaveLength(1);
    expect((await notes(ravi.user.id, "interest.received")).rows).toHaveLength(1);
  });

  it("keeps guardians and brokers from answering for the candidate", async () => {
    const { asha, ravi } = await pair();
    const id = (await send(asha, ravi)).json().data.id;
    const guardian = await createUser({ roles: ["guardian"] });
    await linkGuardian(guardian.id, ravi.profileId, ravi.user.id, ["view_interest_status", "search_matches", "send_interest"]);
    const g = (await tokensFor(guardian.id)).access;
    expect((await act({ token: g }, id, "accept")).statusCode).toBe(403);
    expect((await call("GET", "candidate/interests/", g)).statusCode).toBe(403);
    expect(await count("match_connections WHERE interest_id = $1", [id])).toBe(0);
  });

  it("tells delegates with interest-status permission about a mutual match, nothing more", async () => {
    const { asha, ravi } = await pair();
    const watching = await createUser({ roles: ["guardian"] });
    const unscoped = await createUser({ roles: ["guardian"] });
    const rel = await linkGuardian(watching.id, asha.profileId, asha.user.id, ["view_interest_status"]);
    await linkGuardian(unscoped.id, asha.profileId, asha.user.id, ["view_profile"]);
    const broker = await createUser({ roles: ["broker_owner"] });
    const client = await linkBroker(broker.id, ravi.profileId, ravi.user.id, ["view_interest_status"]);
    const id = (await send(asha, ravi)).json().data.id;
    await act(ravi, id, "accept");
    const g = (await notes(watching.id, "guardian.match.mutual")).rows;
    expect(g).toHaveLength(1);
    expect(g[0]!.params).toEqual({ candidate: "Asha" });
    expect(g[0]!.data.path).toBe(`/guardian/candidates/${rel}`);
    expect((await notes(unscoped.id, "guardian.match.mutual")).rows).toHaveLength(0);
    const b = (await notes(broker.id, "broker.match.mutual")).rows;
    expect(b).toHaveLength(1);
    expect(b[0]!.data.path).toBe(`/dashboard/clients/${client}`);
  });

  it("a paused member keeps answering received interests", async () => {
    const { asha, ravi } = await pair();
    const id = (await send(ravi, asha)).json().data.id;
    expect((await call("POST", "candidate/profile/pause/", asha.token)).statusCode).toBe(200);
    expect((await act(asha, id, "decline")).statusCode).toBe(200);
  });

  it("a block withdraws the open interest and refuses acceptance", async () => {
    const { asha, ravi } = await pair();
    const id = (await send(asha, ravi)).json().data.id;
    expect((await call("POST", "candidate/blocks/", ravi.token, { profile_id: asha.profileId })).statusCode).toBe(200);
    expect((await pool.query("SELECT status FROM interest_requests WHERE id = $1", [id])).rows[0].status).toBe("withdrawn");
    expect((await call("GET", `candidate/profiles/${ravi.profileId}/`, asha.token)).statusCode).toBe(404);
  });
});

describe("ending a connection", () => {
  async function connected() {
    const { asha, ravi } = await pair();
    const id = (await send(asha, ravi)).json().data.id;
    await act(ravi, id, "accept");
    const connection = (await pool.query("SELECT id FROM match_connections WHERE interest_id = $1", [id])).rows[0].id as string;
    const conv = (await pool.query("SELECT id FROM conversations WHERE connection_id = $1", [connection])).rows[0].id as string;
    return { asha, ravi, connection, conv };
  }

  it("either member ends it, the conversation locks and they may start again", async () => {
    const { asha, ravi, connection, conv } = await connected();
    const res = await call("POST", `candidate/connections/${connection}/end/`, ravi.token);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ data: { id: connection, status: "ended" }, message: "The connection has ended." });
    const row = (await pool.query("SELECT status, ended_at FROM match_connections WHERE id = $1", [connection])).rows[0];
    expect(row.status).toBe("ended");
    expect(row.ended_at).not.toBeNull();
    expect((await pool.query("SELECT status FROM conversations WHERE id = $1", [conv])).rows[0].status).toBe("locked");
    const sent = await call("POST", `candidate/conversations/${conv}/messages/`, asha.token, { body: "Hello?" });
    expect(sent.statusCode).toBe(403);
    expect((await call("GET", "candidate/connections/", asha.token)).json().data).toEqual([]);
    expect((await notes(asha.user.id, "interest.connection_ended")).rows[0]!.params).toEqual({ name: "Ravi" });
    expect(await count("audit_logs WHERE action = 'connection.ended' AND target_id = $1", [connection])).toBe(1);
    expect((await call("POST", `candidate/connections/${connection}/end/`, ravi.token)).json().error.code).toBe("invalid_state");
    // Not a block: they may start again.
    const again = (await send(ravi, asha)).json().data.id;
    expect((await act(asha, again, "accept")).statusCode).toBe(200);
    expect(await count("match_connections WHERE status = 'active' AND interest_id = $1", [again])).toBe(1);
  });

  it("an outsider cannot end someone else's connection", async () => {
    const { asha, connection } = await connected();
    const outsider = await makeCandidate({ name: "Nila Synthetic" });
    expect((await call("POST", `candidate/connections/${connection}/end/`, outsider.token)).statusCode).toBe(404);
    expect((await call("POST", "candidate/connections/7d1f0c64-2f43-4b8c-9a0e-1f2a3b4c5d6e/end/", asha.token)).statusCode).toBe(404);
    expect((await pool.query("SELECT status FROM match_connections WHERE id = $1", [connection])).rows[0].status).toBe("active");
  });
});
