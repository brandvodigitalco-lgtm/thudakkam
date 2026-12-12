/**
 * Admin accounts API: masked lists, audited detail, suspend/reactivate, roles and role
 * permissions, deactivation, recovery, history, deletion requests and the access review.
 * Ported from tests/backend/test_admin_api.py, test_admin_roles.py, test_backend_audit_admin.py
 * and the account part of test_moderation_support.py. Synthetic data only.
 */
import { randomUUID } from "node:crypto";

import { afterAll, beforeEach, describe, expect, it, onTestFinished } from "vitest";

import { checkPassword } from "../auth/passwords.js";
import { pool } from "../db/pool.js";
import { outbox } from "../notifications/providers.js";
import { createServer } from "../routes.js";
import { createUser, linkBroker, linkGuardian, makeCandidate, resetState, TEST_PASSWORD, tokensFor } from "./helpers.js";

const app = createServer();
afterAll(async () => {
  await app.close();
  await pool.end();
});
beforeEach(async () => {
  await resetState();
});

const A = "admin/";
const REASON = { reason_code: "policy_violation", reason_text: "Synthetic test reason" };
type Method = "GET" | "POST" | "PUT" | "DELETE";
const call = (method: Method, url: string, token: string | null, payload?: unknown) =>
  app.inject({ method, url: `/api/v1/${url}`, payload: payload as object, headers: token ? { authorization: `Bearer ${token}` } : {} });

async function admin(...roles: string[]) {
  const user = await createUser({ roles });
  await pool.query("UPDATE users SET full_name = $2 WHERE id = $1", [user.id, `Synthetic ${roles.join(" ")}`]);
  return { ...user, token: (await tokensFor(user.id, ["pwd", "otp", "mfa", "totp"])).access };
}

const sessionRevoked = async (id: string) => (await pool.query("SELECT revoked_at, revoked_reason FROM user_sessions WHERE id = $1", [id])).rows[0] as { revoked_at: Date | null; revoked_reason: string };
const statusOf = async (id: string) => (await pool.query("SELECT status FROM users WHERE id = $1", [id])).rows[0].status as string;

describe("accounts", () => {
  it("lists are scoped by role", async () => {
    for (const [role, expected] of [["support_admin", 200], ["moderator", 200], ["finance_admin", 403], ["verification_officer", 403]] as const) {
      const a = await admin(role);
      expect((await call("GET", `${A}users/`, a.token)).statusCode).toBe(expected);
    }
  });

  it("the list masks contact details; the detail is audited and shows them only with users.view_contact", async () => {
    const support = await admin("support_admin");
    const target = await createUser({ email: `private.person.${randomUUID().slice(0, 6)}@example.test` });
    const listed = (await call("GET", `${A}users/?search=${encodeURIComponent(target.phone)}`, support.token)).json().data;
    expect(listed).toHaveLength(1);
    expect(listed[0].phone).not.toBe(target.phone);
    expect(listed[0].phone).toContain("******");
    expect(listed[0].email).toBe("p***@example.test");
    const detail = (await call("GET", `${A}users/${target.id}/`, support.token)).json().data;
    expect(detail.phone).toBe(target.phone);
    expect(detail.email).toBe(target.email);
    const log = (await pool.query("SELECT actor_id, actor_role, after FROM audit_logs WHERE action = 'admin.user_viewed' AND target_id = $1", [target.id])).rows;
    expect(log).toEqual([{ actor_id: support.id, actor_role: "support_admin", after: { contact_shown: true } }]);
    const moderator = await admin("moderator");
    const masked = (await call("GET", `${A}users/${target.id}/`, moderator.token)).json().data;
    expect(masked.phone).not.toBe(target.phone);
    expect(masked.email).toContain("***");
    expect((await call("GET", `${A}users/${randomUUID()}/`, support.token)).json().error.code).toBe("not_found");
  });

  it("filters by role and status", async () => {
    const boss = await admin("super_admin");
    const broker = await createUser({ roles: ["broker_owner"], status: "suspended" });
    const ids = (await call("GET", `${A}users/?role=broker_owner&status=suspended&page_size=100`, boss.token)).json().data.map((u: { id: string }) => u.id);
    expect(ids).toContain(broker.id);
    const all = (await call("GET", `${A}users/?role=broker_owner&status=suspended&page_size=100`, boss.token)).json().data;
    expect(all.every((u: { status: string; roles: string[] }) => u.status === "suspended" && u.roles.includes("broker_owner"))).toBe(true);
  });

  it("suspend needs a reason, signs out, notifies and audits; reactivate restores", async () => {
    const mod = await admin("moderator");
    const target = await createUser();
    const { session_id } = await tokensFor(target.id);
    const missing = await call("POST", `${A}users/${target.id}/suspend/`, mod.token, {});
    expect(missing.statusCode).toBe(400);
    expect(missing.json().error.details.reason_code).toBeTruthy();
    expect((await call("POST", `${A}users/${target.id}/suspend/`, mod.token, REASON)).statusCode).toBe(200);
    expect(await statusOf(target.id)).toBe("suspended");
    expect((await sessionRevoked(session_id)).revoked_reason).toBe("suspended");
    expect((await pool.query("SELECT 1 FROM notifications WHERE user_id = $1 AND title_key = 'account.suspended.title'", [target.id])).rowCount).toBe(1);
    const log = (await pool.query("SELECT reason_code, before FROM audit_logs WHERE action = 'admin.user_suspended' AND target_id = $1", [target.id])).rows[0];
    expect(log).toEqual({ reason_code: "policy_violation", before: { status: "active" } });
    expect((await call("POST", `${A}users/${target.id}/suspend/`, mod.token, REASON)).json().error.code).toBe("invalid_transition");
    expect((await call("POST", `${A}users/${target.id}/reactivate/`, mod.token, REASON)).statusCode).toBe(200);
    expect(await statusOf(target.id)).toBe("active");
    expect((await call("POST", `${A}users/${target.id}/reactivate/`, mod.token, REASON)).json().error.code).toBe("invalid_transition");
  });

  it("guards: not yourself, not a super admin, not without users.suspend", async () => {
    const mod = await admin("moderator");
    const self = await call("POST", `${A}users/${mod.id}/suspend/`, mod.token, REASON);
    expect(self.statusCode).toBe(403);
    expect(self.json().error.code).toBe("self_action_forbidden");
    const boss = await createUser({ roles: ["super_admin"] });
    expect((await call("POST", `${A}users/${boss.id}/suspend/`, mod.token, REASON)).statusCode).toBe(403);
    const support = await admin("support_admin");
    expect((await call("POST", `${A}users/${(await createUser()).id}/suspend/`, support.token, REASON)).statusCode).toBe(403);
  });

  it("reactivation closes open suspension actions", async () => {
    const target = await createUser();
    const mod = await admin("moderator");
    await call("POST", `${A}moderation/actions/`, mod.token, { user_id: target.id, action: "suspension", reason: "Fraud" });
    expect((await call("POST", `${A}users/${target.id}/reactivate/`, mod.token, { reason_code: "appeal", reason_text: "Appeal upheld" })).statusCode).toBe(200);
    const open = await pool.query("SELECT 1 FROM moderation_actions WHERE target_user_id = $1 AND lifted_at IS NULL", [target.id]);
    expect(open.rowCount).toBe(0);
  });

  it("deactivation needs a reason, closes guardian and broker links and signs out", async () => {
    const c = await makeCandidate();
    const guardian = await createUser({ roles: ["guardian"] });
    await linkGuardian(guardian.id, c.profileId, c.user.id, ["view_profile"]);
    const broker = await createUser({ roles: ["broker_owner"] });
    await linkBroker(broker.id, c.profileId, c.user.id, ["view_profile"]);
    const { session_id } = await tokensFor(c.user.id);
    const boss = await admin("super_admin");
    const url = `${A}users/${c.user.id}/deactivate/`;
    expect((await call("POST", url, boss.token, { reason_code: "fraud" })).statusCode).toBe(400);
    const res = await call("POST", url, boss.token, { reason_code: "fraud", reason_text: "Confirmed duplicate account" });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.phone).toContain("******");
    expect(await statusOf(c.user.id)).toBe("deactivated");
    expect((await sessionRevoked(session_id)).revoked_at).not.toBeNull();
    expect((await pool.query("SELECT 1 FROM candidate_guardians WHERE candidate_profile_id = $1 AND status = 'active'", [c.profileId])).rowCount).toBe(0);
    expect((await pool.query("SELECT 1 FROM broker_clients WHERE candidate_profile_id = $1 AND status = 'active'", [c.profileId])).rowCount).toBe(0);
    const mod = await admin("moderator");
    expect((await call("POST", `${A}users/${(await createUser()).id}/deactivate/`, mod.token, { reason_code: "x", reason_text: "y" })).statusCode).toBe(403);
    // Reactivating a deactivated account needs users.deactivate.
    expect((await call("POST", `${A}users/${c.user.id}/reactivate/`, mod.token, REASON)).json().error.code).toBe("invalid_transition");
    expect((await call("POST", `${A}users/${c.user.id}/reactivate/`, boss.token, REASON)).statusCode).toBe(200);
  });

  it("recovery sends codes to the member only and is limited per day", async () => {
    const member = await createUser();
    const { session_id } = await tokensFor(member.id);
    const support = await admin("support_admin");
    const url = `${A}users/${member.id}/recovery/`;
    const res = await call("POST", url, support.token, { reason_code: "locked_out", reason_text: "Lost phone" });
    expect(res.statusCode).toBe(200);
    expect(JSON.stringify(res.json().data)).not.toMatch(/code|password/);
    expect((await sessionRevoked(session_id)).revoked_at).not.toBeNull();
    expect(outbox.some((m) => m.to === member.phone)).toBe(true);
    const hash = (await pool.query("SELECT password FROM users WHERE id = $1", [member.id])).rows[0].password;
    expect(await checkPassword(TEST_PASSWORD, hash)).toBe(true); // unchanged: the member sets a new one
    for (let i = 0; i < 2; i += 1) await call("POST", url, support.token, { reason_code: "x", reason_text: "y" });
    expect((await call("POST", url, support.token, { reason_code: "x", reason_text: "y" })).statusCode).toBe(429);
  });

  it("history sections follow the admin's permissions", async () => {
    const c = await makeCandidate();
    await call("POST", "support/cases/", c.token, { category: "account", subject: "Cannot change photo", description: "The upload keeps failing." });
    const mod = await admin("moderator");
    const data = (await call("GET", `${A}users/${c.user.id}/history/`, mod.token)).json().data;
    expect(data.profile.status).toBe("approved");
    expect(data.verification).toEqual({ status: "not_started", verified: false });
    expect(data).not.toHaveProperty("support_cases");
    expect(data).not.toHaveProperty("audit");
    const support = await admin("support_admin");
    expect((await call("GET", `${A}users/${c.user.id}/history/`, support.token)).json().data.support_cases).toHaveLength(1);
    const boss = await admin("super_admin");
    expect((await call("GET", `${A}users/${c.user.id}/history/`, boss.token)).json().data).toHaveProperty("audit");
    const finance = await admin("finance_admin");
    expect((await call("GET", `${A}users/${c.user.id}/history/`, finance.token)).statusCode).toBe(403);
  });
});

describe("roles", () => {
  it("grant and revoke are super admin only and force a fresh sign-in", async () => {
    const mod = await admin("moderator");
    const target = await createUser();
    const body = { role: "verification_officer", ...REASON };
    expect((await call("POST", `${A}users/${target.id}/roles/`, mod.token, body)).statusCode).toBe(403);
    const boss = await admin("super_admin");
    const { session_id } = await tokensFor(target.id);
    const res = await call("POST", `${A}users/${target.id}/roles/`, boss.token, body);
    expect(res.statusCode).toBe(200);
    expect(res.json().data.roles).toContain("verification_officer");
    expect((await sessionRevoked(session_id)).revoked_reason).toBe("privilege_change");
    expect((await call("POST", `${A}users/${target.id}/roles/`, boss.token, body)).statusCode).toBe(409);
    const removed = await call("DELETE", `${A}users/${target.id}/roles/verification_officer/`, boss.token, REASON);
    expect(removed.statusCode).toBe(200);
    expect(removed.json().data.roles).toEqual(["candidate"]);
    expect((await call("DELETE", `${A}users/${target.id}/roles/verification_officer/`, boss.token, REASON)).statusCode).toBe(404);
    const logs = await pool.query("SELECT 1 FROM audit_logs WHERE action IN ('admin.role_granted', 'admin.role_revoked') AND target_id = $1", [target.id]);
    expect(logs.rowCount).toBe(2);
    expect((await call("DELETE", `${A}users/${boss.id}/roles/super_admin/`, boss.token, REASON)).statusCode).toBe(403);
  });

  it("only a super admin reads and changes role permissions", async () => {
    for (const role of ["moderator", "verification_officer", "support_admin", "finance_admin"]) {
      const a = await admin(role);
      expect((await call("GET", `${A}roles/`, a.token)).statusCode).toBe(403);
      expect((await call("PUT", `${A}roles/finance_admin/permissions/`, a.token, { permissions: [], ...REASON })).statusCode).toBe(403);
    }
    const boss = await admin("super_admin");
    const data = (await call("GET", `${A}roles/`, boss.token)).json().data;
    expect(data.roles.map((r: { code: string }) => r.code)).toEqual(expect.arrayContaining(["super_admin", "moderator", "support_admin"]));
    expect(data.catalogue.filter((c: { locked: boolean }) => c.locked).map((c: { code: string }) => c.code).sort()).toEqual(["permissions.manage", "roles.manage"]);
  });

  it("a permission change applies on the next request and is audited", async () => {
    const before = (await pool.query("SELECT rp.permission FROM role_permissions rp JOIN roles r ON r.id = rp.role_id WHERE r.code = 'support_admin'")).rows.map((r) => r.permission);
    onTestFinished(async () => {
      const role = (await pool.query("SELECT id FROM roles WHERE code = 'support_admin'")).rows[0].id;
      await pool.query("DELETE FROM role_permissions WHERE role_id = $1", [role]);
      for (const perm of before) {
        await pool.query("INSERT INTO role_permissions (id, created_at, updated_at, permission, granted_by_id, role_id) VALUES ($1, now(), now(), $2, NULL, $3)", [randomUUID(), perm, role]);
      }
    });
    const support = await admin("support_admin");
    expect((await call("GET", `${A}support/`, support.token)).statusCode).toBe(200);
    const boss = await admin("super_admin");
    const res = await call("PUT", `${A}roles/support_admin/permissions/`, boss.token, { permissions: ["dashboard.view", "users.view"], reason_code: "policy_change" });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.permissions).toEqual(["dashboard.view", "users.view"]);
    expect((await call("GET", `${A}support/`, support.token)).statusCode).toBe(403);
    const log = (await pool.query("SELECT before, after, reason_code FROM audit_logs WHERE action = 'admin.role_permissions_changed' AND actor_id = $1", [boss.id])).rows[0];
    expect(log.before.permissions).toContain("support.view");
    expect(log.after.permissions).not.toContain("support.view");
    expect(log.reason_code).toBe("policy_change");
  });

  it("refuses locked, unknown and super admin role changes, and roles the admin holds", async () => {
    const boss = await admin("super_admin");
    const url = `${A}roles/support_admin/permissions/`;
    const locked = await call("PUT", url, boss.token, { permissions: ["roles.manage"], ...REASON });
    expect(locked.statusCode).toBe(403);
    expect(locked.json().error.code).toBe("permission_locked");
    const unknown = await call("PUT", url, boss.token, { permissions: ["everything"], ...REASON });
    expect(unknown.statusCode).toBe(400);
    expect(unknown.json().error.code).toBe("unknown_permission");
    expect((await call("PUT", `${A}roles/super_admin/permissions/`, boss.token, { permissions: [], ...REASON })).json().error.code).toBe("role_not_editable");
    expect((await call("PUT", `${A}roles/candidate/permissions/`, boss.token, { permissions: [], ...REASON })).statusCode).toBe(404);
    expect((await call("PUT", url, boss.token, { permissions: [] })).statusCode).toBe(400);
    const both = await admin("super_admin", "support_admin");
    expect((await call("PUT", url, both.token, { permissions: [], ...REASON })).json().error.code).toBe("self_action_forbidden");
    expect((await call("POST", `${A}users/${both.id}/roles/`, both.token, { role: "moderator", ...REASON })).json().error.code).toBe("self_action_forbidden");
  });

  it("an admin session without authenticator sign-in is refused", async () => {
    const boss = await createUser({ roles: ["super_admin"] });
    const res = await call("GET", `${A}roles/`, (await tokensFor(boss.id)).access);
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe("mfa_required");
  });
});

describe("deletion requests", () => {
  it("decline needs a reason; complete hides the account and schedules the purge", async () => {
    const c = await makeCandidate();
    const url = "account/deletion-request/";
    expect((await call("POST", url, c.token, { current_password: TEST_PASSWORD })).statusCode).toBe(201);
    const support = await admin("support_admin");
    const rows = (await call("GET", `${A}deletion-requests/?page_size=100`, support.token)).json().data;
    const row = rows.find((r: { user: { id: string } }) => r.user.id === c.user.id);
    expect(row.user.roles).toEqual(["candidate"]);
    const dec = `${A}deletion-requests/${row.id}/decision/`;
    expect((await call("POST", dec, support.token, { decision: "decline" })).json().error.code).toBe("reason_required");
    const res = await call("POST", dec, support.token, { decision: "complete" });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.status).toBe("completed");
    expect(res.json().data.purge_after).not.toBeNull();
    const user = (await pool.query("SELECT status, deleted_at FROM users WHERE id = $1", [c.user.id])).rows[0];
    expect(user.status).toBe("deleted");
    expect(user.deleted_at).not.toBeNull();
    expect((await call("POST", dec, support.token, { decision: "complete" })).statusCode).toBe(409);
  });

  it("a declined request notifies the member", async () => {
    const member = await createUser({ roles: ["guardian"] });
    const { access } = await tokensFor(member.id);
    await call("POST", "account/deletion-request/", access, { current_password: TEST_PASSWORD });
    const id = (await pool.query("SELECT id FROM account_deletion_requests WHERE user_id = $1", [member.id])).rows[0].id;
    const support = await admin("support_admin");
    const res = await call("POST", `${A}deletion-requests/${id}/decision/`, support.token, { decision: "decline", note: "Open investigation." });
    expect(res.json().data.status).toBe("declined");
    expect(res.json().data.decision_note).toBe("Open investigation.");
    expect((await pool.query("SELECT 1 FROM notifications WHERE user_id = $1 AND title_key = 'account.deletion_declined.title'", [member.id])).rowCount).toBe(1);
    expect(await statusOf(member.id)).toBe("active");
  });
});

describe("access review", () => {
  it("lists admin accounts with flags and no contact details", async () => {
    const boss = await admin("super_admin");
    const finance = await createUser({ roles: ["finance_admin"] });
    await pool.query("UPDATE users SET last_login = now() - interval '200 days' WHERE id = $1", [finance.id]);
    const member = await createUser();
    const res = await call("GET", `${A}access-review/`, boss.token);
    expect(res.statusCode).toBe(200);
    const data = res.json().data;
    const byId = Object.fromEntries(data.accounts.map((r: { id: string }) => [r.id, r]));
    expect(byId[member.id]).toBeUndefined();
    expect(byId[finance.id].roles.map((r: { code: string }) => r.code)).toEqual(["finance_admin"]);
    expect(byId[finance.id].flags).toEqual(expect.arrayContaining(["no_mfa", "inactive"]));
    expect(JSON.stringify(data)).not.toContain(finance.phone);
    expect(JSON.stringify(data)).not.toContain(finance.email);
    expect(data.flagged).toBeGreaterThanOrEqual(1);
    await pool.query("UPDATE user_roles SET revoked_at = now() WHERE user_id = $1", [finance.id]);
    const moderator = await createUser({ roles: ["moderator"], status: "suspended" });
    const rows = Object.fromEntries((await call("GET", `${A}access-review/`, boss.token)).json().data.accounts.map((r: { id: string }) => [r.id, r]));
    expect(rows[finance.id]).toBeUndefined();
    expect(rows[moderator.id].flags).toContain("account_not_active");
  });

  it("recording a review is audited and changes no access; roles.manage only", async () => {
    const boss = await admin("super_admin");
    const moderator = await createUser({ roles: ["moderator"] });
    const res = await call("POST", `${A}access-review/`, boss.token, { note: "Quarterly review" });
    expect(res.statusCode).toBe(201);
    const log = (await pool.query("SELECT reason_text, after FROM audit_logs WHERE action = 'admin.access_review.completed' AND actor_id = $1", [boss.id])).rows[0];
    expect(log.reason_text).toBe("Quarterly review");
    expect(log.after.accounts).toBeGreaterThanOrEqual(2);
    expect((await pool.query("SELECT 1 FROM user_roles WHERE user_id = $1 AND revoked_at IS NULL", [moderator.id])).rowCount).toBe(1);
    for (const role of ["moderator", "support_admin", "finance_admin", "verification_officer"]) {
      const a = await admin(role);
      expect((await call("GET", `${A}access-review/`, a.token)).statusCode).toBe(403);
    }
  });
});
