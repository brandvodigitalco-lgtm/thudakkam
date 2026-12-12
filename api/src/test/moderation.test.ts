/**
 * Reports, the moderator workflow, moderation actions (with expiry at sign-in and by cron) and
 * appeals. Ported from tests/backend/test_moderation_support.py (moderation part) and
 * test_backend_audit_appeals.py. Synthetic data only.
 */
import { randomUUID } from "node:crypto";

import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { pool } from "../db/pool.js";
import { everyMinute } from "../jobs.js";
import { isRestricted } from "../moderation/reports.js";
import { createServer } from "../routes.js";
import { createUser, linkBroker, linkGuardian, makeCandidate, resetState, setSetting, TEST_PASSWORD, tokensFor } from "./helpers.js";

const app = createServer();
afterAll(async () => {
  await app.close();
  await pool.end();
});
beforeEach(async () => {
  await resetState();
});

const A = "admin/";
const DESC = "Asked me for money on the first message.";
const STATEMENT = "I believe this decision was a mistake; please review my account again.";
type Method = "GET" | "POST";
const call = (method: Method, url: string, token: string | null, payload?: unknown) =>
  app.inject({ method, url: `/api/v1/${url}`, payload: payload as object, headers: token ? { authorization: `Bearer ${token}` } : {} });

type Candidate = Awaited<ReturnType<typeof makeCandidate>>;

async function admin(role: string) {
  const user = await createUser({ roles: [role] });
  await pool.query("UPDATE users SET full_name = $2 WHERE id = $1", [user.id, `Synthetic ${role}`]);
  return { ...user, token: (await tokensFor(user.id, ["pwd", "otp", "mfa", "totp"])).access };
}

async function member(role: string) {
  const user = await createUser({ roles: [role] });
  return { ...user, token: (await tokensFor(user.id)).access };
}

const report = (reporter: { token: string }, profileId: string, category = "scam_or_fraud") =>
  call("POST", "reports/", reporter.token, { category, description: DESC, profile_id: profileId });

const man = (name = "Target Man") => makeCandidate({ gender: "man", seeking: ["woman"], name });

async function act(mod: { token: string }, userId: string, action: string, extra: Record<string, unknown> = {}) {
  return call("POST", `${A}moderation/actions/`, mod.token, { user_id: userId, action, reason: "Internal note: spam", ...extra });
}

const notes = async (userId: string, key: string) => (await pool.query("SELECT 1 FROM notifications WHERE user_id = $1 AND title_key = $2", [userId, key])).rowCount;

describe("member reports", () => {
  it("a member reports a visible profile and sees the status only", async () => {
    const reporter = await makeCandidate();
    const target = await man();
    const res = await report(reporter, target.profileId);
    expect(res.statusCode).toBe(201);
    expect(res.json().data.status).toBe("open");
    const mine = (await call("GET", "reports/", reporter.token)).json().data;
    expect(mine).toHaveLength(1);
    expect(mine[0]).not.toHaveProperty("resolution_note");
    expect(mine[0]).not.toHaveProperty("target");
    expect(await notes(reporter.user.id, "report.received.title")).toBe(1);
    // The reported member is not told.
    expect((await pool.query("SELECT 1 FROM notifications WHERE user_id = $1", [target.user.id])).rowCount).toBe(0);
  });

  it("refuses duplicates, self reports, short descriptions, over-limit and bad-faith reporters", async () => {
    const reporter = await makeCandidate();
    const target = await man();
    expect((await report(reporter, target.profileId)).statusCode).toBe(201);
    expect((await report(reporter, target.profileId)).json().error.code).toBe("report_exists");
    expect((await report(reporter, reporter.profileId)).json().error.code).toBe("self_report");
    const short = await call("POST", "reports/", reporter.token, { category: "other", description: "bad", profile_id: target.profileId });
    expect(short.json().error.code).toBe("description_required");
    await setSetting("moderation.reports_per_day", 1);
    const other = await man("Other Man");
    expect((await report(reporter, other.profileId)).statusCode).toBe(429);
    await pool.query("DELETE FROM platform_settings");
    await setSetting("moderation.reports_per_day", 50);
    await pool.query("UPDATE reports SET status = 'dismissed', malicious = true, resolved_at = now() WHERE reporter_id = $1", [reporter.user.id]);
    for (const kind of ["profile", "account"]) {
      await pool.query(
        `INSERT INTO reports (id, created_at, updated_at, target_kind, category, description, content_ref, status, resolved_at, resolution_note, malicious,
           assigned_to_id, reporter_id, resolved_by_id, target_profile_id, target_user_id)
         VALUES ($1, now(), now(), $2, 'other', $3, '', 'dismissed', now(), '', true, NULL, $4, NULL, NULL, $5)`,
        [randomUUID(), kind, DESC, reporter.user.id, other.user.id],
      );
    }
    expect((await report(reporter, other.profileId)).json().error.code).toBe("reporting_restricted");
  });

  it("validates the body: one target, a known category", async () => {
    const reporter = await makeCandidate();
    const target = await man();
    const both = await call("POST", "reports/", reporter.token, { category: "other", description: DESC, profile_id: target.profileId, user_id: target.user.id });
    expect(both.json().error.details.profile_id).toBeTruthy();
    const neither = await call("POST", "reports/", reporter.token, { category: "other", description: DESC });
    expect(neither.statusCode).toBe(400);
    const bad = await call("POST", "reports/", reporter.token, { category: "nonsense", description: DESC, profile_id: target.profileId });
    expect(bad.json().error.details.category).toBeTruthy();
  });

  it("hidden profiles and unrelated accounts look unavailable", async () => {
    const reporter = await makeCandidate();
    const pending = await makeCandidate({ approved: false, gender: "man", name: "Pending Man" });
    expect((await report(reporter, pending.profileId)).json().error.code).toBe("target_unavailable");
    const stranger = await member("guardian");
    const res = await call("POST", "reports/", reporter.token, { category: "harassment", description: DESC, user_id: stranger.id });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe("target_unavailable");
    expect((await call("POST", "reports/", reporter.token, { category: "harassment", description: DESC, user_id: randomUUID() })).json().error.code).toBe("target_unavailable");
  });

  it("a candidate reports a linked guardian and broker; they report a visible profile", async () => {
    const cand = await makeCandidate();
    const guardian = await member("guardian");
    await linkGuardian(guardian.id, cand.profileId, cand.user.id, ["view_profile"]);
    const body = { category: "harassment", description: DESC, user_id: guardian.id };
    expect((await call("POST", "reports/", cand.token, body)).statusCode).toBe(201);
    const broker = await member("broker_owner");
    await linkBroker(broker.id, cand.profileId, cand.user.id, ["view_profile"]);
    expect((await call("POST", "reports/", cand.token, { ...body, user_id: broker.id })).statusCode).toBe(201);
    const target = await man("Seen Man");
    expect((await report(broker, target.profileId)).statusCode).toBe(201);
    expect((await report(guardian, target.profileId)).statusCode).toBe(201);
  });

  it("admins cannot use member reporting; it needs sign-in", async () => {
    const mod = await admin("moderator");
    expect((await call("GET", "reports/", mod.token)).statusCode).toBe(403);
    expect((await call("GET", "reports/", null)).statusCode).toBe(401);
  });
});

describe("moderator workflow", () => {
  it("queue, take and close with an internal note", async () => {
    await pool.query("UPDATE reports SET status = 'dismissed' WHERE status IN ('open', 'under_review')");
    const reporter = await makeCandidate();
    const target = await man();
    const id = (await report(reporter, target.profileId)).json().data.id;
    const mod = await admin("moderator");
    expect((await call("GET", `${A}reports/`, mod.token)).json().data.map((r: { id: string }) => r.id)).toEqual([id]);
    const detail = (await call("GET", `${A}reports/${id}/`, mod.token)).json().data;
    expect(detail.description).toBe(DESC);
    expect(JSON.stringify(detail)).not.toMatch(/phone|email/);
    expect(detail.reporter.dismissed_in_bad_faith).toBe(0);
    expect((await call("POST", `${A}reports/${id}/take/`, mod.token)).json().data.status).toBe("under_review");
    const other = await admin("moderator");
    expect((await call("POST", `${A}reports/${id}/take/`, other.token)).json().error.code).toBe("already_assigned");
    expect((await call("POST", `${A}reports/${id}/close/`, mod.token, { outcome: "resolved", note: "" })).json().error.code).toBe("reason_required");
    expect((await call("POST", `${A}reports/${id}/close/`, mod.token, { outcome: "resolved", note: "x", malicious: true })).json().error.code).toBe("invalid_decision");
    const res = await call("POST", `${A}reports/${id}/close/`, mod.token, { outcome: "resolved", note: "Warned the member." });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.status).toBe("resolved");
    expect(res.json().data.resolution_note).toBe("Warned the member.");
    expect((await call("POST", `${A}reports/${id}/close/`, mod.token, { outcome: "dismissed", note: "x" })).statusCode).toBe(409);
    expect(await notes(reporter.user.id, "report.closed.title")).toBe(1);
    expect((await call("GET", "reports/", reporter.token)).json().data[0].status).toBe("resolved");
    expect((await pool.query("SELECT 1 FROM audit_logs WHERE action = 'report.resolved' AND actor_id = $1", [mod.id])).rowCount).toBe(1);
    // Filters.
    expect((await call("GET", `${A}reports/?status=resolved&user=${reporter.user.id}`, mod.token)).json().data).toHaveLength(1);
    expect((await call("GET", `${A}reports/?status=resolved&category=harassment&user=${reporter.user.id}`, mod.token)).json().data).toHaveLength(0);
  });

  it("warning, hide from discovery, restrict interests, and lifting", async () => {
    const target = await man();
    const viewer = await makeCandidate();
    const searchIds = async () => new Set((await call("GET", "candidate/search/", viewer.token)).json().data.map((r: { id: string }) => r.id));
    expect((await searchIds()).has(target.profileId)).toBe(true);
    const mod = await admin("moderator");
    expect((await act(mod, target.user.id, "warning", { reason: "" })).json().error.code).toBe("reason_required");
    expect((await act(mod, target.user.id, "warning")).statusCode).toBe(201);
    expect(await notes(target.user.id, "moderation.warning.title")).toBe(1);
    const hide = await act(mod, target.user.id, "hide_from_discovery");
    expect(hide.json().data.active).toBe(true);
    const hideId = hide.json().data.id;
    expect((await act(mod, target.user.id, "hide_from_discovery")).json().error.code).toBe("already_active");
    expect((await searchIds()).has(target.profileId)).toBe(false);
    await act(mod, target.user.id, "restrict_interests");
    const res = await call("POST", "candidate/interests/", target.token, { profile_id: viewer.profileId });
    expect(res.json().error.code).toBe("interests_restricted");
    expect((await call("POST", `${A}moderation/actions/${hideId}/lift/`, mod.token, { reason: "" })).json().error.code).toBe("reason_required");
    const lifted = await call("POST", `${A}moderation/actions/${hideId}/lift/`, mod.token, { reason: "Photos replaced" });
    expect(lifted.statusCode).toBe(200);
    expect(lifted.json().data.active).toBe(false);
    expect((await call("POST", `${A}moderation/actions/${hideId}/lift/`, mod.token, { reason: "again" })).json().error.code).toBe("invalid_state");
    expect((await searchIds()).has(target.profileId)).toBe(true);
    expect((await pool.query("SELECT 1 FROM audit_logs WHERE action = 'moderation.action_lifted' AND actor_id = $1", [mod.id])).rowCount).toBe(1);
    const list = (await call("GET", `${A}moderation/actions/?user=${target.user.id}`, mod.token)).json().data;
    expect(list.map((r: { action: string }) => r.action).sort()).toEqual(["hide_from_discovery", "restrict_interests", "warning"]);
  });

  it("a temporary suspension signs the member out and ends at sign-in once expired", async () => {
    const target = await createUser();
    const { session_id: session } = await tokensFor(target.id);
    const mod = await admin("moderator");
    expect((await act(mod, target.id, "temporary_suspension", { days: 0 })).statusCode).toBe(400);
    expect((await act(mod, target.id, "temporary_suspension", { days: 999 })).json().error.code).toBe("invalid_duration");
    expect((await act(mod, target.id, "temporary_suspension", { days: 3 })).statusCode).toBe(201);
    const user = (await pool.query("SELECT status FROM users WHERE id = $1", [target.id])).rows[0];
    expect(user.status).toBe("suspended");
    expect((await pool.query("SELECT revoked_at FROM user_sessions WHERE id = $1", [session])).rows[0].revoked_at).not.toBeNull();
    const login = () => call("POST", "auth/login/", null, { identifier: target.phone, password: TEST_PASSWORD });
    expect((await login()).json().error.code).toBe("account_suspended");
    await pool.query("UPDATE moderation_actions SET ends_at = now() - interval '1 minute' WHERE target_user_id = $1", [target.id]);
    expect((await login()).statusCode).toBe(200);
    expect((await pool.query("SELECT status FROM users WHERE id = $1", [target.id])).rows[0].status).toBe("active");
    expect((await pool.query("SELECT lift_reason FROM moderation_actions WHERE target_user_id = $1", [target.id])).rows[0].lift_reason).toBe("expired");
    expect(await notes(target.id, "account.reactivated.title")).toBe(1);
  });

  it("the cron job ends expired suspensions without a sign-in", async () => {
    const target = await createUser();
    const still = await createUser();
    const mod = await admin("moderator");
    for (const user of [target, still]) expect((await act(mod, user.id, "temporary_suspension", { days: 3 })).statusCode).toBe(201);
    await pool.query("UPDATE moderation_actions SET ends_at = now() - interval '1 minute' WHERE target_user_id = $1", [target.id]);
    expect((await everyMinute()).lifted_moderation_actions).toBe(1);
    expect((await everyMinute()).lifted_moderation_actions).toBe(0);
    const statuses = await pool.query("SELECT id, status FROM users WHERE id = ANY($1)", [[target.id, still.id]]);
    const byId = Object.fromEntries(statuses.rows.map((r) => [r.id, r.status]));
    expect(byId[target.id]).toBe("active");
    expect(byId[still.id]).toBe("suspended");
  });

  it("guards: no self actions, admins only by a super admin, permissions per role", async () => {
    const mod = await admin("moderator");
    expect((await act(mod, mod.id, "suspension")).json().error.code).toBe("self_action_forbidden");
    const otherAdmin = await createUser({ roles: ["support_admin"] });
    expect((await act(mod, otherAdmin.id, "suspension")).statusCode).toBe(403);
    expect((await act(mod, randomUUID(), "warning")).statusCode).toBe(404);
    const someone = await createUser();
    for (const role of ["support_admin", "verification_officer", "finance_admin"]) {
      const other = await admin(role);
      expect((await call("GET", `${A}reports/`, other.token)).statusCode).toBe(403);
      expect((await act(other, someone.id, "suspension")).statusCode).toBe(403);
    }
    const noMfa = await member("moderator");
    expect((await call("GET", `${A}reports/`, noMfa.token)).json().error.code).toBe("mfa_required");
    const superAdmin = await admin("super_admin");
    expect((await act(superAdmin, otherAdmin.id, "warning")).statusCode).toBe(201);
  });

  it("a report must belong to the account acted on", async () => {
    const reporter = await makeCandidate();
    const target = await man();
    const reportId = (await report(reporter, target.profileId)).json().data.id;
    const mod = await admin("moderator");
    expect((await act(mod, reporter.user.id, "warning", { report_id: reportId })).json().error.code).toBe("report_mismatch");
    const ok = await act(mod, target.user.id, "warning", { report_id: reportId });
    expect(ok.json().data.report_id).toBe(reportId);
  });
});

describe("appeals", () => {
  async function restricted(action = "restrict_interests") {
    const m = await makeCandidate({ name: "Asha Synthetic" });
    const mod = await admin("moderator");
    const record = (await act(mod, m.user.id, action)).json().data;
    return { m, mod, record };
  }
  const appeal = (token: string, actionId: string, statement = STATEMENT) =>
    call("POST", "account/appeals/", token, { kind: "moderation_action", moderation_action_id: actionId, statement });

  it("the member sees the restriction without the internal reason and appeals once", async () => {
    const { m, record } = await restricted();
    let rows = (await call("GET", "account/restrictions/", m.token)).json().data;
    expect(rows.map((r: { id: string }) => r.id)).toEqual([record.id]);
    expect(rows[0].can_appeal).toBe(true);
    expect(rows[0]).not.toHaveProperty("reason");
    expect((await appeal(m.token, record.id, "too short")).json().error.code).toBe("statement_too_short");
    const res = await appeal(m.token, record.id);
    expect(res.statusCode).toBe(201);
    expect(res.json().data.status).toBe("open");
    expect((await appeal(m.token, record.id)).json().error.code).toBe("already_appealed");
    rows = (await call("GET", "account/restrictions/", m.token)).json().data;
    expect(rows[0].appealed).toBe(true);
    expect(rows[0].can_appeal).toBe(false);
    expect((await pool.query("SELECT 1 FROM audit_logs WHERE action = 'appeal.submitted' AND actor_id = $1", [m.user.id])).rowCount).toBe(1);
    expect((await call("POST", "account/appeals/", m.token, { kind: "moderation_action", statement: STATEMENT })).json().error.details.moderation_action_id).toBeTruthy();
  });

  it("someone else's or a lifted action cannot be appealed; the window closes", async () => {
    const { record } = await restricted();
    const other = await man("Ravi Synthetic");
    expect((await appeal(other.token, record.id)).statusCode).toBe(404);
    const second = await restricted("hide_from_discovery");
    const anotherMod = await admin("moderator");
    await call("POST", `${A}moderation/actions/${second.record.id}/lift/`, anotherMod.token, { reason: "Resolved" });
    expect((await appeal(second.m.token, second.record.id)).statusCode).toBe(404);
    const third = await restricted();
    await pool.query("UPDATE moderation_actions SET created_at = now() - interval '31 days' WHERE id = $1", [third.record.id]);
    expect((await appeal(third.m.token, third.record.id)).json().error.code).toBe("appeal_window_closed");
  });

  it("the original moderator cannot decide; another overturns, which lifts the action", async () => {
    await pool.query("UPDATE moderation_appeals SET status = 'upheld' WHERE status = 'open'");
    const { m, mod, record } = await restricted();
    const appealId = (await appeal(m.token, record.id)).json().data.id;
    const body = { decision: "overturn", reason: "Evidence did not support spam." };
    const res = await call("POST", `${A}appeals/${appealId}/decision/`, mod.token, body);
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe("independent_review_required");
    const second = await admin("moderator");
    expect((await call("GET", `${A}appeals/`, second.token)).json().data.map((a: { id: string }) => a.id)).toEqual([appealId]);
    const done = await call("POST", `${A}appeals/${appealId}/decision/`, second.token, body);
    expect(done.statusCode).toBe(200);
    expect(done.json().data.status).toBe("overturned");
    expect(await isRestricted(m.user.id, "restrict_interests")).toBe(false);
    expect((await pool.query("SELECT 1 FROM notifications WHERE user_id = $1 AND type = 'moderation.appeal_overturned'", [m.user.id])).rowCount).toBe(1);
    expect((await pool.query("SELECT 1 FROM audit_logs WHERE action = 'appeal.overturned' AND target_id = $1", [appealId])).rowCount).toBe(1);
    expect((await call("POST", `${A}appeals/${appealId}/decision/`, second.token, body)).statusCode).toBe(409);
    const own = (await call("GET", "account/appeals/", m.token)).json().data[0];
    expect(own.status).toBe("overturned");
    expect(own.decision_reason).toBe(body.reason);
    expect(own).not.toHaveProperty("decided_by");
  });

  it("an upheld appeal keeps the action and needs a reason", async () => {
    const { m, record } = await restricted("warning");
    const appealId = (await appeal(m.token, record.id)).json().data.id;
    const second = await admin("moderator");
    const url = `${A}appeals/${appealId}/decision/`;
    expect((await call("POST", url, second.token, { decision: "uphold", reason: " " })).statusCode).toBe(400);
    expect((await call("POST", url, second.token, { decision: "uphold", reason: "Warning stands." })).statusCode).toBe(200);
    expect((await pool.query("SELECT lifted_at FROM moderation_actions WHERE id = $1", [record.id])).rows[0].lifted_at).toBeNull();
    expect((await pool.query("SELECT 1 FROM notifications WHERE user_id = $1 AND type = 'moderation.appeal_upheld'", [m.user.id])).rowCount).toBe(1);
  });

  it("a profile rejection appeal returns the profile to changes required", async () => {
    const m = await makeCandidate({ name: "Asha Synthetic", approved: false });
    const reviewerA = await admin("verification_officer");
    await pool.query("UPDATE candidate_profiles SET status = 'rejected' WHERE id = $1", [m.profileId]);
    await pool.query(
      "INSERT INTO profile_reviews (id, created_at, decision, reason, profile_version, profile_id, reviewer_id) VALUES ($1, now(), 'reject', 'Photo mismatch', 1, $2, $3)",
      [randomUUID(), m.profileId, reviewerA.id],
    );
    const res = await call("POST", "account/appeals/", m.token, { kind: "profile_rejection", statement: STATEMENT });
    expect(res.statusCode).toBe(201);
    const appealId = res.json().data.id;
    expect((await call("POST", "account/appeals/", m.token, { kind: "profile_rejection", statement: STATEMENT })).json().error.code).toBe("already_appealed");
    const finance = await admin("finance_admin");
    expect((await call("GET", `${A}appeals/`, finance.token)).statusCode).toBe(403);
    const reviewerB = await admin("verification_officer");
    const body = { decision: "overturn", reason: "Photo matches after a second look; please resubmit." };
    expect((await call("POST", `${A}appeals/${appealId}/decision/`, reviewerA.token, body)).statusCode).toBe(403);
    expect((await call("POST", `${A}appeals/${appealId}/decision/`, reviewerB.token, body)).statusCode).toBe(200);
    const profile = (await pool.query("SELECT status, status_reason_text FROM candidate_profiles WHERE id = $1", [m.profileId])).rows[0];
    expect(profile.status).toBe("changes_required");
    expect(profile.status_reason_text).toBe(body.reason);
  });

  it("nothing to appeal; appeal kinds follow the admin's permissions", async () => {
    const plain = await makeCandidate({ name: "Mira Synthetic" });
    expect((await call("POST", "account/appeals/", plain.token, { kind: "profile_rejection", statement: STATEMENT })).json().error.code).toBe("nothing_to_appeal");
    const { m, record } = await restricted();
    const appealId = (await appeal(m.token, record.id)).json().data.id;
    // Verification officers hold profiles.review but not moderation.act: action appeals are hidden.
    const officer = await admin("verification_officer");
    expect((await call("GET", `${A}appeals/`, officer.token)).json().data.every((a: { kind: string }) => a.kind === "profile_rejection")).toBe(true);
    expect((await call("GET", `${A}appeals/${appealId}/`, officer.token)).statusCode).toBe(404);
    expect((await call("POST", `${A}appeals/${appealId}/decision/`, officer.token, { decision: "uphold", reason: "x" })).statusCode).toBe(404);
  });
});
