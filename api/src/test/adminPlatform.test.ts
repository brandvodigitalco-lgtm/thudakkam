/**
 * Admin notification templates, announcements (incl. scheduled publishing by cron), delivery
 * statistics, providers and broker review. Ported from tests/backend/test_platform_admin.py,
 * test_brokers.py and test_broker_security.py. Synthetic data only.
 */
import { randomUUID } from "node:crypto";

import { afterAll, beforeEach, describe, expect, it, onTestFinished } from "vitest";

import { pool } from "../db/pool.js";
import { publishDueAnnouncements } from "../notifications/announcements.js";
import { notify } from "../notifications/notify.js";
import { createServer } from "../routes.js";
import { createUser, linkBroker, makeCandidate, resetState, tokensFor } from "./helpers.js";

const app = createServer();
afterAll(async () => {
  await app.close();
  await pool.end();
});
beforeEach(async () => {
  await resetState();
});

const A = "admin/";
type Method = "GET" | "POST" | "PUT";
const call = (method: Method, url: string, token: string | null, payload?: unknown, headers: Record<string, string> = {}) =>
  app.inject({ method, url: `/api/v1/${url}`, payload: payload as object, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers } });

async function admin(...roles: string[]) {
  const user = await createUser({ roles });
  await pool.query("UPDATE users SET full_name = $2 WHERE id = $1", [user.id, `Synthetic ${roles.join(" ")}`]);
  return { ...user, token: (await tokensFor(user.id, ["pwd", "otp", "mfa", "totp"])).access };
}

const removeAnnouncement = async (id: string) => {
  await pool.query("DELETE FROM notifications WHERE dedupe_key = $1", [`announcement:${id}`]);
  await pool.query("DELETE FROM announcements WHERE id = $1", [id]);
};

describe("notification templates", () => {
  it("an override must keep the placeholders, is used for new notifications, and OTP texts are locked", async () => {
    onTestFinished(async () => {
      await pool.query("DELETE FROM translation_strings WHERE namespace = 'notifications' AND key = 'support.reply.body'");
    });
    const boss = await admin("super_admin");
    const url = `${A}notifications/templates/support.reply.body/`;
    const bad = await call("PUT", url, boss.token, { value_en: "Reply to {name}", value_ml: "മറുപടി {subject}", reason_text: "x" });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.details.value_en[0]).toContain("{subject}");
    expect((await call("PUT", url, boss.token, { value_en: "Reply {subject", value_ml: "x {subject}", reason_text: "x" })).statusCode).toBe(400);
    const ok = await call("PUT", url, boss.token, { value_en: 'Support answered "{subject}".', value_ml: "മറുപടി: {subject}", reason_text: "Shorter text" });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json().data.override_en).toBe('Support answered "{subject}".');

    const member = await createUser({ roles: ["candidate"] });
    await pool.query("UPDATE users SET preferred_language = 'ml' WHERE id = $1", [member.id]);
    await notify(pool, member.id, "support", "support.reply.title", "support.reply.body", { params: { subject: "Photo" } });
    const inbox = (await call("GET", "notifications/", (await tokensFor(member.id)).access)).json().data;
    expect(inbox[0].body).toBe("മറുപടി: Photo");

    const listed = (await call("GET", `${A}notifications/templates/?search=support.reply`, boss.token)).json().data;
    expect(listed.find((t: { key: string }) => t.key === "support.reply.body")).toMatchObject({ override_ml: "മറുപടി: {subject}", placeholders: ["subject"], editable: true });

    const reset = await call("PUT", url, boss.token, { value_en: "", value_ml: "", reason_text: "Back to default", reset: true });
    expect(reset.json().data.override_en).toBeNull();
    expect((await pool.query("SELECT count(*)::int AS n FROM audit_logs WHERE action = 'admin.notification_template_updated' AND actor_id = $1", [boss.id])).rows[0].n).toBe(2);

    const locked = await call("PUT", `${A}notifications/templates/otp.sms/`, boss.token, { value_en: "{code} {minutes}", value_ml: "{code} {minutes}", reason_text: "x" });
    expect(locked.statusCode).toBe(403);
    expect((await call("PUT", `${A}notifications/templates/no.such.key/`, boss.token, { value_en: "x", value_ml: "x", reason_text: "x" })).statusCode).toBe(404);
    const moderator = await admin("moderator");
    expect((await call("GET", `${A}notifications/templates/`, moderator.token)).statusCode).toBe(403);
  });

  it("the translations editor cannot reach notification templates", async () => {
    const boss = await admin("super_admin");
    const rows = (await call("GET", `${A}translations/?namespace=notifications`, boss.token)).json();
    expect(rows.meta.total).toBe(0);
  });
});

describe("announcements", () => {
  const body = { audience: "candidates", title_en: "New feature", title_ml: "പുതിയ സൗകര്യം", body_en: "Try it.", body_ml: "പരീക്ഷിക്കൂ." };

  it("reaches active members of the audience who did not opt out, in their language", async () => {
    const cand = await createUser({ roles: ["candidate"] });
    await pool.query("UPDATE users SET preferred_language = 'ml' WHERE id = $1", [cand.id]);
    const optedOut = await createUser({ roles: ["candidate"] });
    await pool.query("INSERT INTO notification_preferences (id, created_at, updated_at, category, push, email, sms, in_app, user_id) VALUES ($1, now(), now(), 'announcements', false, false, false, false, $2)", [randomUUID(), optedOut.id]);
    const guardian = await createUser({ roles: ["guardian"] });
    const suspended = await createUser({ roles: ["candidate"], status: "suspended" });
    const boss = await admin("super_admin");

    const preview = (await call("POST", `${A}announcements/preview/`, boss.token, body)).json().data;
    expect(preview.ml.title).toBe("പുതിയ സൗകര്യം");
    const res = await call("POST", `${A}announcements/`, boss.token, body);
    expect(res.statusCode, res.body).toBe(201);
    const ann = res.json().data;
    onTestFinished(() => removeAnnouncement(ann.id));
    expect(ann.status).toBe("published");
    expect(ann.recipients).toBe(preview.recipients);
    const got = (await pool.query("SELECT user_id FROM notifications WHERE dedupe_key = $1", [`announcement:${ann.id}`])).rows.map((r) => r.user_id);
    expect(got).toContain(cand.id);
    for (const other of [optedOut, guardian, suspended]) expect(got).not.toContain(other.id);
    const inbox = (await call("GET", "notifications/", (await tokensFor(cand.id)).access)).json().data;
    expect(inbox[0].title).toBe("പുതിയ സൗകര്യം");
    // In-app only: nothing queued for email, SMS or push.
    expect((await pool.query("SELECT count(*)::int AS n FROM api_delivery_queue q JOIN notifications n ON n.id = q.notification_id WHERE n.dedupe_key = $1", [`announcement:${ann.id}`])).rows[0].n).toBe(0);

    const blank = await call("POST", `${A}announcements/`, boss.token, { ...body, title_ml: "  " });
    expect(blank.statusCode).toBe(400);
    const support = await admin("support_admin");
    expect((await call("POST", `${A}announcements/`, support.token, body)).statusCode).toBe(403);
  });

  it("a scheduled announcement is published by the cron job once, and can be cancelled before that", async () => {
    const boss = await admin("super_admin");
    const soon = new Date(Date.now() + 30_000).toISOString();
    expect((await call("POST", `${A}announcements/`, boss.token, { ...body, publish_at: soon })).statusCode).toBe(400);
    const far = new Date(Date.now() + 100 * 86_400_000).toISOString();
    expect((await call("POST", `${A}announcements/`, boss.token, { ...body, publish_at: far })).statusCode).toBe(400);

    const later = new Date(Date.now() + 3600_000).toISOString();
    const first = (await call("POST", `${A}announcements/`, boss.token, { ...body, publish_at: later })).json();
    const second = (await call("POST", `${A}announcements/`, boss.token, { ...body, publish_at: later })).json().data;
    onTestFinished(async () => {
      await removeAnnouncement(first.data.id);
      await removeAnnouncement(second.id);
    });
    expect(first.message).toBe("Announcement scheduled.");
    expect(first.data).toMatchObject({ status: "scheduled", recipients: 0 });
    expect((await call("POST", `${A}announcements/${second.id}/cancel/`, boss.token, {})).statusCode).toBe(400);
    expect((await call("POST", `${A}announcements/${second.id}/cancel/`, boss.token, { reason_text: "Wrong text" })).json().data.status).toBe("cancelled");

    await pool.query("UPDATE announcements SET publish_at = now() - interval '1 minute' WHERE id = ANY($1::uuid[])", [[first.data.id, second.id]]);
    expect(await publishDueAnnouncements()).toBe(1);
    expect(await publishDueAnnouncements()).toBe(0);
    const rows = (await call("GET", `${A}announcements/?status=published`, boss.token)).json().data;
    expect(rows.map((r: { id: string }) => r.id)).toContain(first.data.id);
    expect((await pool.query("SELECT status FROM announcements WHERE id = $1", [second.id])).rows[0].status).toBe("cancelled");
    const again = await call("POST", `${A}announcements/${first.data.id}/cancel/`, boss.token, { reason_text: "Too late" });
    expect(again.statusCode).toBe(409);
  });
});

describe("delivery statistics and providers", () => {
  it("shows counts and provider names only", async () => {
    const boss = await admin("super_admin");
    const stats = (await call("GET", `${A}notifications/stats/?days=500`, boss.token)).json().data;
    expect(stats.days).toBe(90);
    expect(stats.in_app).toHaveProperty("hidden_by_preference");
    const providers = (await call("GET", `${A}notifications/providers/`, boss.token)).json().data;
    expect(providers.map((p: { channel: string }) => p.channel)).toEqual(["in_app", "email", "sms", "push"]);
    expect(providers.find((p: { channel: string }) => p.channel === "sms").enabled).toBe(false);
    expect(JSON.stringify(providers).toLowerCase()).not.toMatch(/password|secret|key"/);
    const moderator = await admin("moderator");
    expect((await call("GET", `${A}notifications/stats/`, moderator.token)).statusCode).toBe(403);
  });
});

describe("broker review", () => {
  async function pendingBroker(name: string) {
    const broker = await createUser({ roles: ["broker_owner"] });
    await pool.query("UPDATE users SET full_name = $2 WHERE id = $1", [broker.id, name]);
    const id = randomUUID();
    await pool.query(
      `INSERT INTO broker_profiles (id, created_at, updated_at, business_name, service_areas, office_address, about, status, submitted_at, decided_at, decision_reason, decided_by_id, user_id)
       VALUES ($1, now(), now(), $2, '["Kochi"]', '', '', 'pending', now(), NULL, '', NULL, $3)`,
      [id, `${name} Alliances`, broker.id],
    );
    return { broker, profileId: id };
  }

  it("reviewers see the queue and decide; other roles and members cannot", async () => {
    const name = `Synthetic Broker ${randomUUID().slice(0, 6)}`;
    const { broker, profileId } = await pendingBroker(name);
    const officer = await admin("verification_officer");
    const queue = (await call("GET", `${A}brokers/?status=pending&submitted=1&search=${encodeURIComponent(name)}`, officer.token)).json().data;
    expect(queue.map((r: { id: string }) => r.id)).toEqual([profileId]);
    expect(queue[0]).toMatchObject({ user_id: broker.id, account_status: "active" });

    const moderator = await admin("moderator");
    expect((await call("POST", `${A}brokers/${profileId}/decision/`, moderator.token, { action: "approve" })).statusCode).toBe(403);
    const noMfa = await createUser({ roles: ["verification_officer"] });
    const refused = await call("GET", `${A}brokers/`, (await tokensFor(noMfa.id)).access);
    expect(refused.statusCode).toBe(401);
    expect(refused.json().error.code).toBe("mfa_required");
    expect((await call("GET", `${A}brokers/`, (await tokensFor(broker.id)).access)).statusCode).toBe(403);

    const reject = await call("POST", `${A}brokers/${profileId}/decision/`, officer.token, { action: "reject" });
    expect(reject.json().error.code).toBe("reason_required");
    const approved = await call("POST", `${A}brokers/${profileId}/decision/`, officer.token, { action: "approve" });
    expect(approved.statusCode).toBe(200);
    expect(approved.json().data.status).toBe("approved");
    expect((await pool.query("SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND title_key = 'broker.application.approved.title'", [broker.id])).rows[0].n).toBe(1);
    expect((await pool.query("SELECT count(*)::int AS n FROM audit_logs WHERE action = 'broker.approve' AND target_id = $1", [profileId])).rows[0].n).toBe(1);

    const detail = (await call("GET", `${A}brokers/${profileId}/`, officer.token)).json().data;
    expect(detail.plan?.code ?? null).toBe((await pool.query("SELECT code FROM plans WHERE audience = 'broker' AND is_free AND is_active ORDER BY sort_order LIMIT 1")).rows[0]?.code ?? null);
    expect(detail).toHaveProperty("usage");
    expect(detail.open_reports).toBe(0);
    const finance = await admin("finance_admin");
    expect((await call("POST", `${A}brokers/${profileId}/decision/`, finance.token, { action: "suspend", reason: "x" })).statusCode).toBe(403);
    expect((await call("GET", `${A}brokers/${randomUUID()}/`, officer.token)).statusCode).toBe(404);
  });

  it("activity shows profile codes, not contact details; reports are handled by support", async () => {
    const broker = await createUser({ roles: ["broker_owner"] });
    const cand = await makeCandidate();
    const clientId = await linkBroker(broker.id, cand.profileId, cand.user.id, ["view_profile"]);
    await pool.query(
      `INSERT INTO broker_activity (id, created_at, action, target_type, target_id, details, actor_id, candidate_profile_id, client_id)
       VALUES ($1, now(), 'profile.edited', '', '', '{"fields": ["about"]}', $2, $3, $4)`,
      [randomUUID(), broker.id, cand.profileId, clientId],
    );
    const reportId = randomUUID();
    await pool.query(
      `INSERT INTO broker_reports (id, created_at, updated_at, reason, details, status, admin_note, resolved_at, broker_id, client_id, reporter_id, resolved_by_id)
       VALUES ($1, now(), now(), 'payment_demand', 'Asked for money', 'open', '', NULL, $2, $3, $4, NULL)`,
      [reportId, broker.id, clientId, cand.user.id],
    );
    const profileId = (await pool.query("SELECT id FROM broker_profiles WHERE user_id = $1", [broker.id])).rows[0].id;
    const officer = await admin("verification_officer");
    const rows = (await call("GET", `${A}brokers/${profileId}/activity/`, officer.token)).json().data;
    const code = (await pool.query("SELECT profile_code FROM candidate_profiles WHERE id = $1", [cand.profileId])).rows[0].profile_code;
    expect(rows[0]).toMatchObject({ action: "profile.edited", profile_code: code });
    expect(JSON.stringify(rows)).not.toContain(cand.user.phone);
    const auditRows = (await call("GET", `${A}brokers/${profileId}/activity/?kind=audit`, officer.token)).json().data;
    expect(auditRows.some((r: { action: string }) => r.action === "admin.broker.activity_viewed")).toBe(true);

    const support = await admin("support_admin");
    const reports = (await call("GET", `${A}brokers/reports/?broker=${profileId}`, support.token)).json().data;
    expect(reports.map((r: { id: string }) => r.id)).toEqual([reportId]);
    const res = await call("POST", `${A}brokers/reports/${reportId}/`, support.token, { status: "actioned", note: "Warned" });
    expect(res.json().data).toMatchObject({ status: "actioned", admin_note: "Warned" });
    expect(res.json().data.resolved_at).not.toBeNull();
    const finance = await admin("finance_admin");
    expect((await call("GET", `${A}brokers/reports/`, finance.token)).statusCode).toBe(403);
  });
});
