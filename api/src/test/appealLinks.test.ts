/**
 * Appeal links for suspended members (moderation/appealLinks.ts). A suspended member cannot sign
 * in, so the suspension notice carries a signed link that can appeal that one suspension, once,
 * within the window. Ported from tests/backend/test_appeal_links.py. Synthetic data only.
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { dumps } from "../auth/signing.js";
import { getSetting } from "../core/settings.js";
import { pool } from "../db/pool.js";
import { makeToken, SALT } from "../moderation/appealLinks.js";
import { drainDeliveryQueue } from "../notifications/delivery.js";
import { outbox } from "../notifications/providers.js";
import { createServer } from "../routes.js";
import { createUser, makeCandidate, resetState, tokensFor } from "./helpers.js";

const app = createServer();
afterAll(async () => {
  await app.close();
  await pool.end();
});
beforeEach(async () => {
  await resetState();
  await pool.query("DELETE FROM api_delivery_queue");
});

const CHECK = "appeal-link/check/";
const SUBMIT = "appeal-link/";
const STATEMENT = "I believe this suspension was a mistake; please review my account again.";
const post = (url: string, payload: unknown, headers: Record<string, string> = {}) =>
  app.inject({ method: "POST", url: `/api/v1/${url}`, payload: payload as object, headers });

async function moderator() {
  const user = await createUser({ roles: ["moderator"] });
  return { ...user, token: (await tokensFor(user.id, ["pwd", "otp", "mfa", "totp"])).access };
}

async function act(mod: { token: string }, userId: string, action: string, extra: Record<string, unknown> = {}) {
  const res = await app.inject({
    method: "POST",
    url: "/api/v1/admin/moderation/actions/",
    payload: { user_id: userId, action, reason: "Internal note: synthetic abuse signal", ...extra },
    headers: { authorization: `Bearer ${mod.token}` },
  });
  expect(res.statusCode).toBe(201);
  return res.json().data as { id: string };
}

async function suspend(action = "suspension", extra: Record<string, unknown> = {}) {
  const m = await makeCandidate({ name: "Asha Suspended" });
  const mod = await moderator();
  const record = await act(mod, m.user.id, action, extra);
  return { m, mod, record };
}

async function tokenFromNotice(userId: string): Promise<string> {
  const row = (await pool.query<{ params: { url: string } }>("SELECT params FROM notifications WHERE user_id = $1 AND type = 'moderation.appeal_link'", [userId])).rows[0];
  return new URL(row!.params.url).searchParams.get("token")!;
}

describe("appeal links", () => {
  it("the suspension notice carries a link and the member appeals through it once", async () => {
    const { m, record } = await suspend();
    expect((await pool.query("SELECT status FROM users WHERE id = $1", [m.user.id])).rows[0].status).toBe("suspended");
    const token = await tokenFromNotice(m.user.id);
    const res = await post(CHECK, { token });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ action: "suspension", appealed: false });
    expect(res.body).not.toContain("Internal note");
    const sent = await post(SUBMIT, { token, statement: STATEMENT });
    expect(sent.statusCode).toBe(201);
    const appeal = (await pool.query("SELECT id, user_id, status FROM moderation_appeals WHERE moderation_action_id = $1", [record.id])).rows[0];
    expect(appeal).toMatchObject({ user_id: m.user.id, status: "open" });
    expect((await pool.query("SELECT 1 FROM audit_logs WHERE action = 'appeal.submitted' AND target_id = $1", [appeal.id])).rowCount).toBe(1);
    const again = await post(SUBMIT, { token, statement: STATEMENT });
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe("already_appealed");
    expect((await post(CHECK, { token })).json().data.appealed).toBe(true);
  });

  it("a temporary suspension also gets a link; other actions do not", async () => {
    const { m } = await suspend("temporary_suspension", { days: 7 });
    expect((await pool.query("SELECT 1 FROM notifications WHERE user_id = $1 AND type = 'moderation.appeal_link'", [m.user.id])).rowCount).toBe(1);
    const other = await makeCandidate({ name: "Ravi Warned", gender: "man", seeking: ["woman"] });
    await act(await moderator(), other.user.id, "warning");
    expect((await pool.query("SELECT 1 FROM notifications WHERE user_id = $1 AND type = 'moderation.appeal_link'", [other.user.id])).rowCount).toBe(0);
  });

  it("the link is emailed", async () => {
    outbox.length = 0;
    const { m } = await suspend();
    await drainDeliveryQueue();
    expect(outbox.some((msg) => msg.channel === "email" && msg.to === m.user.email && msg.text.includes("/appeal?token="))).toBe(true);
  });

  it("tampered or foreign tokens are refused", async () => {
    for (const token of ["x", "not-a-token", dumps({ a: "x", u: "y" }, "other-salt")]) {
      const res = await post(CHECK, { token });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe("appeal_link_invalid");
    }
    expect((await post(CHECK, {})).statusCode).toBe(400);
    const { record } = await suspend();
    const other = await makeCandidate({ name: "Other Member", gender: "man", seeking: ["woman"] });
    const forged = dumps({ a: record.id, u: other.user.id }, SALT);
    expect((await post(CHECK, { token: forged })).statusCode).toBe(400);
  });

  it("a link for an action that is not a suspension is refused", async () => {
    const m = await makeCandidate({ name: "Restricted Member" });
    const record = await act(await moderator(), m.user.id, "restrict_interests");
    const res = await post(CHECK, { token: makeToken({ id: record.id, target_user_id: m.user.id }) });
    expect(res.statusCode).toBe(400);
  });

  it("the link dies when the suspension is lifted", async () => {
    const { m, record } = await suspend();
    const token = await tokenFromNotice(m.user.id);
    const other = await moderator();
    const lift = await app.inject({
      method: "POST",
      url: `/api/v1/admin/moderation/actions/${record.id}/lift/`,
      payload: { reason: "Lifted after review" },
      headers: { authorization: `Bearer ${other.token}` },
    });
    expect(lift.statusCode).toBe(200);
    const res = await post(SUBMIT, { token, statement: STATEMENT });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("appeal_link_invalid");
  });

  it("the link expires with the appeal window", async () => {
    const { m, record } = await suspend();
    const days = Number(await getSetting("moderation.appeal_window_days"));
    const issued = Date.now() - (days * 24 + 1) * 3_600_000;
    const res = await post(CHECK, { token: makeToken({ id: record.id, target_user_id: m.user.id }, issued) });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("appeal_link_invalid");
  });

  it("the link does not sign the member in", async () => {
    const { m } = await suspend();
    const token = await tokenFromNotice(m.user.id);
    const res = await app.inject({ method: "GET", url: "/api/v1/account/appeals/", headers: { authorization: `Bearer ${token}` } });
    expect(res.statusCode).toBe(401);
    expect((await pool.query("SELECT 1 FROM moderation_actions WHERE target_user_id = $1 AND lifted_at IS NULL", [m.user.id])).rowCount).toBe(1);
  });
});
