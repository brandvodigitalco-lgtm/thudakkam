/**
 * Support cases: member flow, internal notes never shown to members, staff workflow and
 * permissions. Ported from the support part of tests/backend/test_moderation_support.py.
 * Synthetic data only.
 */
import { randomUUID } from "node:crypto";

import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { pool } from "../db/pool.js";
import { createServer } from "../routes.js";
import { createUser, resetState, setSetting, tokensFor } from "./helpers.js";

const app = createServer();
afterAll(async () => {
  await app.close();
  await pool.end();
});
beforeEach(async () => {
  await resetState();
});

const A = "admin/support/";
type Method = "GET" | "POST" | "PATCH";
const call = (method: Method, url: string, token: string | null, payload?: unknown) =>
  app.inject({ method, url: `/api/v1/${url}`, payload: payload as object, headers: token ? { authorization: `Bearer ${token}` } : {} });

async function member(role = "candidate") {
  const user = await createUser({ roles: [role] });
  return { ...user, token: (await tokensFor(user.id)).access };
}

async function admin(role: string) {
  const user = await createUser({ roles: [role] });
  await pool.query("UPDATE users SET full_name = $2 WHERE id = $1", [user.id, `Synthetic ${role}`]);
  return { ...user, token: (await tokensFor(user.id, ["pwd", "otp", "mfa", "totp"])).access };
}

const openCase = (who: { token: string }, subject = "Cannot upload photo") =>
  call("POST", "support/cases/", who.token, { category: "technical", subject, description: "The upload button does nothing on my phone." });

const count = async (sql: string, params: unknown[]) => (await pool.query(sql, params)).rowCount;

describe("support cases", () => {
  it("full flow: internal notes hidden from the member, notifications, reopen on reply", async () => {
    await pool.query("UPDATE support_cases SET status = 'closed' WHERE status <> 'closed'");
    const m = await member();
    const opened = await openCase(m);
    expect(opened.statusCode).toBe(201);
    const caseId = opened.json().data.id;
    expect(await count("SELECT 1 FROM notifications WHERE user_id = $1 AND title_key = 'support.received.title'", [m.id])).toBe(1);
    const sup = await admin("support_admin");
    expect((await call("GET", A, sup.token)).json().data.map((c: { id: string }) => c.id)).toEqual([caseId]);
    const res = await call("PATCH", `${A}${caseId}/update/`, sup.token, { assign_to_me: true, priority: "high" });
    expect(res.json().data.status).toBe("in_progress");
    expect(res.json().data.assigned_to.id).toBe(sup.id);
    expect(res.json().data.priority).toBe("high");
    expect((await call("POST", `${A}${caseId}/messages/`, sup.token, { body: "Member seems to use an old app.", internal: true })).statusCode).toBe(201);
    await call("POST", `${A}${caseId}/messages/`, sup.token, { body: "Please update the app and try again." });
    await call("PATCH", `${A}${caseId}/update/`, sup.token, { status: "waiting_on_user" });
    const mine = (await call("GET", `support/cases/${caseId}/`, m.token)).json().data;
    expect(mine.messages.map((x: { body: string }) => x.body)).toEqual(["Please update the app and try again."]);
    expect(mine).not.toHaveProperty("assigned_to");
    expect(mine).not.toHaveProperty("priority");
    expect(await count("SELECT 1 FROM notifications WHERE user_id = $1 AND title_key = 'support.reply.title'", [m.id])).toBe(1);
    expect(await count("SELECT 1 FROM notifications WHERE user_id = $1 AND body_key = 'support.status.waiting_on_user.body'", [m.id])).toBe(1);
    // A member reply reopens the conversation for the assignee.
    expect((await call("POST", `support/cases/${caseId}/messages/`, m.token, { body: "Updated, works now." })).statusCode).toBe(201);
    const detail = (await call("GET", `${A}${caseId}/`, sup.token)).json().data;
    expect(detail.status).toBe("in_progress");
    expect(detail.messages.some((x: { is_internal: boolean }) => x.is_internal)).toBe(true);
    expect(detail.requester.roles).toEqual(["candidate"]);
    const resolved = await call("PATCH", `${A}${caseId}/update/`, sup.token, { status: "resolved" });
    expect(resolved.json().data.status).toBe("resolved");
    expect(resolved.json().data.resolved_at).not.toBeNull();
    expect(await count("SELECT 1 FROM support_messages WHERE case_id = $1 AND is_internal", [caseId])).toBe(1);
    // The member closes it; no more replies.
    expect((await call("POST", `support/cases/${caseId}/close/`, m.token)).json().data.status).toBe("closed");
    expect((await call("POST", `support/cases/${caseId}/close/`, m.token)).statusCode).toBe(409);
    expect((await call("POST", `support/cases/${caseId}/messages/`, m.token, { body: "One more thing" })).statusCode).toBe(409);
    expect((await call("POST", `${A}${caseId}/messages/`, sup.token, { body: "Reply" })).statusCode).toBe(409);
    expect((await call("POST", `${A}${caseId}/messages/`, sup.token, { body: "Note", internal: true })).statusCode).toBe(201);
  });

  it("cases are isolated per member; staff permissions and transitions hold", async () => {
    const owner = await member();
    const intruder = await member("guardian");
    const caseId = (await openCase(owner)).json().data.id;
    expect((await call("GET", `support/cases/${caseId}/`, intruder.token)).statusCode).toBe(404);
    expect((await call("POST", `support/cases/${caseId}/messages/`, intruder.token, { body: "hi" })).statusCode).toBe(404);
    expect((await call("POST", `support/cases/${caseId}/close/`, intruder.token)).statusCode).toBe(404);
    expect((await call("GET", "support/cases/", intruder.token)).json().data).toEqual([]);
    for (const role of ["moderator", "verification_officer", "finance_admin"]) {
      const other = await admin(role);
      expect((await call("GET", A, other.token)).statusCode).toBe(403);
    }
    const sup = await admin("support_admin");
    const moderator = await createUser({ roles: ["moderator"] });
    expect((await call("PATCH", `${A}${caseId}/update/`, sup.token, { assignee_id: moderator.id })).json().error.code).toBe("invalid_assignee");
    expect((await call("PATCH", `${A}${caseId}/update/`, sup.token, { assignee_id: randomUUID() })).json().error.code).toBe("invalid_assignee");
    expect((await call("PATCH", `${A}${caseId}/update/`, sup.token, { priority: "whenever" })).statusCode).toBe(400);
    expect((await call("PATCH", `${A}${caseId}/update/`, sup.token, { status: "closed" })).statusCode).toBe(200);
    expect((await call("PATCH", `${A}${caseId}/update/`, sup.token, { status: "open" })).json().error.code).toBe("invalid_transition");
    expect((await call("GET", `${A}?status=closed&user=${owner.id}`, sup.token)).json().data).toHaveLength(1);
  });

  it("staff cannot handle their own request; view-only staff cannot manage", async () => {
    const sup = await admin("support_admin");
    const own = await createUser({ roles: ["candidate", "support_admin"] });
    const { access: ownMember } = await tokensFor(own.id);
    const { access: ownAdmin } = await tokensFor(own.id, ["pwd", "otp", "mfa", "totp"]);
    const caseId = (await openCase({ token: ownMember })).json().data.id;
    expect((await call("PATCH", `${A}${caseId}/update/`, ownAdmin, { assign_to_me: true })).json().error.code).toBe("self_action_forbidden");
    expect((await call("POST", `${A}${caseId}/messages/`, ownAdmin, { body: "x" })).json().error.code).toBe("self_action_forbidden");
    expect((await call("PATCH", `${A}${caseId}/update/`, sup.token, { assign_to_me: true })).statusCode).toBe(200);
  });

  it("search by subject and reference, validation and the daily limit", async () => {
    const broker = await member("broker_owner");
    const created = await call("POST", "support/cases/", broker.token, { category: "payments", subject: "Refund 100% please", description: "Charged twice for the plan.", reference: "TXN-42" });
    expect(created.statusCode).toBe(201);
    const sup = await admin("support_admin");
    expect((await call("GET", `${A}?search=100%25`, sup.token)).json().data.map((c: { id: string }) => c.id)).toContain(created.json().data.id);
    expect((await call("GET", `${A}?search=txn-42`, sup.token)).json().data.map((c: { id: string }) => c.id)).toEqual([created.json().data.id]);
    expect((await call("POST", "support/cases/", broker.token, { category: "payments", subject: "x", description: "short" })).json().error.code).toBe("description_required");
    expect((await call("POST", "support/cases/", broker.token, { category: "nope", subject: "x", description: "long enough text" })).statusCode).toBe(400);
    await setSetting("support.cases_per_day", 1);
    expect((await openCase(broker)).statusCode).toBe(429);
    expect((await call("GET", "support/cases/", null)).statusCode).toBe(401);
    expect((await call("GET", "support/cases/", sup.token)).statusCode).toBe(403);
  });

  it("assisted matchmaking requests use their own categories and can be listed on their own", async () => {
    const m = await member();
    await openCase(m);
    const help = await call("POST", "support/cases/", m.token, { category: "matchmaking", subject: "Help finding matches", description: "Looking for someone in Thrissur who works in teaching." });
    expect(help.statusCode).toBe(201);
    const callback = await call("POST", "support/cases/", m.token, { category: "callback", subject: "Please call me", description: "Evenings after 6 pm are best." });
    expect(callback.statusCode).toBe(201);
    const assisted = (await call("GET", "support/cases/?category=matchmaking,callback", m.token)).json();
    expect(assisted.data.map((c: { category: string }) => c.category).sort()).toEqual(["callback", "matchmaking"]);
    expect(assisted.meta.total).toBe(2);
    expect((await call("GET", "support/cases/", m.token)).json().meta.total).toBe(3);
    expect((await call("GET", "support/cases/?category=nope", m.token)).statusCode).toBe(400);
  });
});
