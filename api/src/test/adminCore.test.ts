/**
 * Admin dashboard, audit log, reference data, translations, CMS pages and platform settings.
 * Ported from tests/backend/test_admin_api.py and the settings part of test_platform_admin.py.
 * Synthetic data only; every row a test adds is removed again.
 */
import { randomUUID } from "node:crypto";

import { afterAll, beforeEach, describe, expect, it, onTestFinished } from "vitest";

import { getSetting } from "../core/settings.js";
import { pool } from "../db/pool.js";
import { createServer } from "../routes.js";
import { createUser, resetState, tokensFor } from "./helpers.js";

const app = createServer();
afterAll(async () => {
  await app.close();
  await pool.end();
});
beforeEach(async () => {
  await resetState();
});

const A = "admin/";
const WHY = { reason_code: "ops", reason_text: "Synthetic test change" };
type Method = "GET" | "POST" | "PATCH" | "PUT";
const call = (method: Method, url: string, token: string | null, payload?: unknown) =>
  app.inject({ method, url: `/api/v1/${url}`, payload: payload as object, headers: token ? { authorization: `Bearer ${token}` } : {} });

async function admin(...roles: string[]) {
  const user = await createUser({ roles });
  return { ...user, token: (await tokensFor(user.id, ["pwd", "otp", "mfa", "totp"])).access };
}

describe("dashboard and audit log", () => {
  it("shows live counts to every admin role, and recent admin actions only with audit.view", async () => {
    const boss = await admin("super_admin");
    await createUser({ roles: ["candidate"] });
    const data = (await call("GET", `${A}dashboard/`, boss.token)).json().data;
    expect(data.users_total).toBeGreaterThanOrEqual(2);
    expect(data.users_by_role.candidate).toBeGreaterThanOrEqual(1);
    expect(data.queues).toHaveProperty("verification_unassigned");
    expect(Array.isArray(data.recent_admin_actions)).toBe(true);
    for (const role of ["support_admin", "moderator", "verification_officer", "finance_admin"]) {
      const a = await admin(role);
      const res = await call("GET", `${A}dashboard/`, a.token);
      expect(res.statusCode).toBe(200);
      expect(res.json().data.recent_admin_actions).toBeUndefined();
    }
    const member = await createUser({ roles: ["candidate"] });
    expect((await call("GET", `${A}dashboard/`, (await tokensFor(member.id)).access)).statusCode).toBe(403);
    // Admin sign-in without the authenticator step is refused.
    const noMfa = await createUser({ roles: ["super_admin"] });
    const res = await call("GET", `${A}dashboard/`, (await tokensFor(noMfa.id, ["pwd", "otp"])).access);
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe("mfa_required");
  });

  it("the audit log is for super admins and filters by action and actor", async () => {
    const boss = await admin("super_admin");
    const support = await admin("support_admin");
    expect((await call("GET", `${A}audit-logs/`, support.token)).statusCode).toBe(403);
    const target = await createUser();
    await call("GET", `${A}users/${target.id}/`, boss.token);
    const res = await call("GET", `${A}audit-logs/?action=admin.user_viewed&actor=${boss.id}`, boss.token);
    expect(res.statusCode).toBe(200);
    const rows = res.json().data;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ action: "admin.user_viewed", actor: boss.id, target_id: target.id, actor_role: "super_admin" });
    expect((await call("GET", `${A}audit-logs/?actor=not-a-uuid`, boss.token)).statusCode).toBe(400);
  });
});

describe("reference data", () => {
  it("creates and updates entries with an audit trail; unknown kinds are 404", async () => {
    const boss = await admin("super_admin");
    const code = `synthetic-${randomUUID().slice(0, 8)}`;
    onTestFinished(async () => {
      await pool.query("DELETE FROM religions WHERE code = $1", [code]);
    });
    const res = await call("POST", `${A}reference/religions/`, boss.token, { code, name_en: "Synthetic", name_ml: "", ...WHY });
    expect(res.statusCode, res.body).toBe(201);
    const row = res.json().data;
    expect(row).toMatchObject({ code, name_en: "Synthetic", is_active: true, sort_order: 1000 });
    const dup = await call("POST", `${A}reference/religions/`, boss.token, { code, name_en: "Again", ...WHY });
    expect(dup.statusCode).toBe(400);
    const patched = await call("PATCH", `${A}reference/religions/${row.id}/`, boss.token, { is_active: false });
    expect(patched.statusCode).toBe(200);
    expect((await pool.query("SELECT is_active FROM religions WHERE id = $1", [row.id])).rows[0].is_active).toBe(false);
    const log = (await pool.query("SELECT before, target_type FROM audit_logs WHERE action = 'admin.reference_updated.religions' AND target_id = $1", [row.id])).rows[0];
    expect(log.before.is_active).toBe(true);
    expect(log.target_type).toBe("core.religion");
    const listed = (await call("GET", `${A}reference/religions/?search=Synthetic`, boss.token)).json().data;
    expect(listed.map((r: { id: string }) => r.id)).toContain(row.id);
    expect((await call("GET", `${A}reference/unknown/`, boss.token)).statusCode).toBe(404);
    expect((await call("GET", `${A}reference/constructor/`, boss.token)).statusCode).toBe(404);
  });

  it("validates required fields and links to other entries", async () => {
    const boss = await admin("super_admin");
    const missing = await call("POST", `${A}reference/sub-communities/`, boss.token, { name_en: "X" });
    expect(missing.statusCode).toBe(400);
    expect(Object.keys(missing.json().error.details).sort()).toEqual(["code", "community"]);
    const badLink = await call("POST", `${A}reference/sub-communities/`, boss.token, { name_en: "X", code: "x", community: randomUUID() });
    expect(badLink.statusCode).toBe(400);
    expect(badLink.json().error.details.community).toBeDefined();
    const support = await admin("support_admin");
    expect((await call("GET", `${A}reference/religions/`, support.token)).statusCode).toBe(403);
  });
});

describe("translations and CMS pages", () => {
  it("creates and edits translations, but never the notification texts", async () => {
    const support = await admin("support_admin");
    const namespace = `web-${randomUUID().slice(0, 8)}`;
    onTestFinished(async () => {
      await pool.query("DELETE FROM translation_strings WHERE namespace = $1", [namespace]);
    });
    const res = await call("POST", `${A}translations/`, support.token, { namespace, key: "hi", value_en: "Hi" });
    expect(res.statusCode, res.body).toBe(201);
    const id = res.json().data.id;
    expect((await call("GET", `${A}translations/?missing_ml=true&namespace=${namespace}`, support.token)).json().meta.total).toBe(1);
    expect((await call("PATCH", `${A}translations/${id}/`, support.token, { value_ml: "ഹായ്" })).statusCode).toBe(200);
    expect((await pool.query("SELECT value_ml FROM translation_strings WHERE id = $1", [id])).rows[0].value_ml).toBe("ഹായ്");
    const dup = await call("POST", `${A}translations/`, support.token, { namespace, key: "hi", value_en: "Hello" });
    expect(dup.statusCode).toBe(400);
    const reserved = await call("POST", `${A}translations/`, support.token, { namespace: "notifications", key: "x", value_en: "X" });
    expect(reserved.statusCode).toBe(400);
    expect(reserved.json().error.details.namespace).toBeDefined();
    const moved = await call("PATCH", `${A}translations/${id}/`, support.token, { namespace: "notifications" });
    expect(moved.statusCode).toBe(400);
    const moderator = await admin("moderator");
    expect((await call("GET", `${A}translations/`, moderator.token)).statusCode).toBe(403);
  });

  it("each save is a new draft version, and publishing makes it live", async () => {
    const support = await admin("support_admin");
    const slug = `privacy-${randomUUID().slice(0, 8)}`;
    onTestFinished(async () => {
      await pool.query("DELETE FROM cms_pages WHERE slug = $1", [slug]);
    });
    const body = { slug, locale: "en", title: "Privacy", body: "v1" };
    const first = (await call("POST", `${A}cms/pages/`, support.token, body)).json().data;
    const second = (await call("POST", `${A}cms/pages/`, support.token, { ...body, body: "v2" })).json().data;
    expect([first.version, second.version]).toEqual([1, 2]);
    expect(second.status).toBe("draft");
    expect((await call("GET", `cms/pages/${slug}/`, null)).statusCode).toBe(404);
    const res = await call("POST", `${A}cms/pages/${second.id}/publish/`, support.token, {});
    expect(res.statusCode).toBe(200);
    expect(res.json().data.status).toBe("published");
    expect((await call("GET", `cms/pages/${slug}/`, null)).json().data.body).toBe("v2");
    expect((await call("POST", `${A}cms/pages/`, support.token, { ...body, slug: "not a slug" })).statusCode).toBe(400);
    expect((await call("POST", `${A}cms/pages/${randomUUID()}/publish/`, support.token, {})).statusCode).toBe(404);
  });
});

describe("platform settings", () => {
  it("lists every setting with metadata and no secrets", async () => {
    const boss = await admin("super_admin");
    const data = (await call("GET", `${A}settings/`, boss.token)).json().data;
    expect(data.values["i18n.default_language"]).toBe("en");
    expect(data.values).not.toHaveProperty("auth.password_mode");
    const keys = data.items.map((i: { key: string }) => i.key);
    expect(keys).toContain("platform.maintenance_mode");
    expect(keys).toContain("features.discovery_enabled");
    const text = JSON.stringify(data).toLowerCase();
    for (const secret of ["secret_key", "api_key", 'password"', "field_encryption", "sandbox_secret", "aws_", "database_url"]) {
      expect(text).not.toContain(secret);
    }
  });

  it("validates every value and needs a reason", async () => {
    const boss = await admin("super_admin");
    expect((await call("PATCH", `${A}settings/`, boss.token, { values: { "auth.otp_ttl_seconds": 240 } })).statusCode).toBe(400);
    const bad = await call("PATCH", `${A}settings/`, boss.token, { values: { "i18n.default_language": "fr", "auth.otp_ttl_seconds": "x", nope: 1 }, ...WHY });
    expect(bad.statusCode).toBe(400);
    expect(Object.keys(bad.json().error.details.values).sort()).toEqual(["auth.otp_ttl_seconds", "i18n.default_language", "nope"]);
    for (const values of [{ "interests.daily_limit": "ten" }, { "verification.document_types": ["selfie"] }, { "messaging.max_length": 5 }, { "auth.allowed_phone_regions": ["ZZ"] }, { "features.discovery_enabled": 1 }]) {
      expect((await call("PATCH", `${A}settings/`, boss.token, { values, ...WHY })).statusCode).toBe(400);
    }
    const good = await call("PATCH", `${A}settings/`, boss.token, { values: { "i18n.default_language": "ml" }, ...WHY });
    expect(good.statusCode).toBe(200);
    expect(await getSetting("i18n.default_language")).toBe("ml");
    const log = (await pool.query("SELECT before, after FROM audit_logs WHERE action = 'admin.setting_updated' AND actor_id = $1", [boss.id])).rows;
    expect(log).toEqual([{ before: { value: "en" }, after: { value: "ml" } }]);
  });

  it("only super admins manage settings; delegated admins cannot change security or billing settings", async () => {
    for (const role of ["moderator", "support_admin", "verification_officer", "finance_admin"]) {
      const a = await admin(role);
      expect((await call("PATCH", `${A}settings/`, a.token, { values: { "interests.daily_limit": 99 }, ...WHY })).statusCode).toBe(403);
    }
    const member = await createUser({ roles: ["candidate"] });
    expect((await call("GET", `${A}settings/`, (await tokensFor(member.id)).access)).statusCode).toBe(403);
    expect(await getSetting("interests.daily_limit")).toBe(10);

    const before = (await pool.query("SELECT rp.permission FROM role_permissions rp JOIN roles r ON r.id = rp.role_id WHERE r.code = 'support_admin'")).rows.map((r) => r.permission);
    onTestFinished(async () => {
      const role = (await pool.query("SELECT id FROM roles WHERE code = 'support_admin'")).rows[0].id;
      await pool.query("DELETE FROM role_permissions WHERE role_id = $1", [role]);
      for (const perm of before) {
        await pool.query("INSERT INTO role_permissions (id, created_at, updated_at, permission, granted_by_id, role_id) VALUES ($1, now(), now(), $2, NULL, $3)", [randomUUID(), perm, role]);
      }
    });
    const boss = await admin("super_admin");
    expect((await call("PUT", `${A}roles/support_admin/permissions/`, boss.token, { permissions: ["settings.manage"], ...WHY })).statusCode).toBe(200);
    const support = await admin("support_admin");
    const res = await call("PATCH", `${A}settings/`, support.token, { values: { "auth.max_failed_logins": 50 }, ...WHY });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.details.values).toHaveProperty("auth.max_failed_logins");
    const items = (await call("GET", `${A}settings/`, support.token)).json().data.items as { key: string; editable: boolean }[];
    expect(items.find((i) => i.key === "auth.max_failed_logins")!.editable).toBe(false);
    expect(items.find((i) => i.key === "retention.recently_viewed_days")!.editable).toBe(false);
    expect((await call("PATCH", `${A}settings/`, support.token, { values: { "retention.recently_viewed_days": 90 }, ...WHY })).statusCode).toBe(400);
    expect((await call("PATCH", `${A}settings/`, support.token, { values: { "interests.daily_limit": 12 }, ...WHY })).statusCode).toBe(200);
  });

  it("keeps a history and rolls back only the latest change", async () => {
    const boss = await admin("super_admin");
    const since = new Date();
    await call("PATCH", `${A}settings/`, boss.token, { values: { "interests.daily_limit": 20 }, ...WHY });
    const changes = async () =>
      (await pool.query("SELECT id, before, after FROM platform_setting_changes WHERE key = 'interests.daily_limit' AND changed_by_id = $1 ORDER BY created_at DESC", [boss.id])).rows;
    const [change] = await changes();
    expect(change).toMatchObject({ before: 10, after: 20 });
    const rows = (await call("GET", `${A}settings/history/?key=interests.daily_limit`, boss.token)).json().data;
    expect(rows[0].id).toBe(change!.id);
    await call("PATCH", `${A}settings/`, boss.token, { values: { "interests.daily_limit": 30 }, ...WHY });
    const stale = await call("POST", `${A}settings/history/${change!.id}/rollback/`, boss.token, { reason_text: "Undo" });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error.code).toBe("stale_change");
    const [latest] = await changes();
    expect((await call("POST", `${A}settings/history/${latest!.id}/rollback/`, boss.token, {})).statusCode).toBe(400);
    const res = await call("POST", `${A}settings/history/${latest!.id}/rollback/`, boss.token, { reason_text: "Undo" });
    expect(res.statusCode).toBe(200);
    expect(await getSetting("interests.daily_limit")).toBe(20);
    const rolled = (await pool.query("SELECT target_id FROM audit_logs WHERE action = 'admin.setting_rolled_back' AND actor_id = $1 AND occurred_at >= $2", [boss.id, since])).rows;
    expect(rolled).toEqual([{ target_id: "interests.daily_limit" }]);
    expect((await changes())[0]).toMatchObject({ before: 30, after: 20 });
  });
});
