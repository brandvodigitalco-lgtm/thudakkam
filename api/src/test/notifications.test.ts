/**
 * Notification centre, channel preferences and queued delivery. Ported from
 * tests/backend/test_notifications.py and test_phase7_notifications.py. Synthetic data only.
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const failing = vi.hoisted(() => ({ email: false }));
vi.mock("../notifications/providers.js", async (original) => {
  const real = await original<typeof import("../notifications/providers.js")>();
  return {
    ...real,
    sendEmail: async (to: string, subject: string, text: string) => {
      if (failing.email) throw new TypeError("smtp down to x@y");
      return real.sendEmail(to, subject, text);
    },
  };
});

import { pool } from "../db/pool.js";
import { everyMinute } from "../jobs.js";
import { categoryOf, CATEGORIES } from "../notifications/categories.js";
import { deliverNotification, drainDeliveryQueue } from "../notifications/delivery.js";
import { channelEnabled, notify } from "../notifications/notify.js";
import { outbox } from "../notifications/providers.js";
import { render } from "../notifications/templates.js";
import { createServer } from "../routes.js";
import { createUser, resetState, setSetting, tokensFor } from "./helpers.js";

const app = createServer();
afterAll(async () => {
  await app.close();
  await pool.end();
});
beforeEach(async () => {
  await resetState();
  failing.email = false;
  // Other test files leave queued notifications behind; start each test with an empty queue.
  await pool.query("DELETE FROM api_delivery_queue");
});

type Method = "GET" | "POST" | "PUT";
const call = (method: Method, url: string, token?: string, payload?: unknown) =>
  app.inject({ method, url: `/api/v1/${url}`, payload: payload as object, headers: token ? { authorization: `Bearer ${token}` } : {} });

async function member(roles = ["candidate"]) {
  const user = await createUser({ roles });
  return { ...user, token: (await tokensFor(user.id)).access };
}

const interest = (userId: string, extra: { dedupeKey?: string; data?: Record<string, unknown> } = {}) =>
  notify(pool, userId, "interest.received", "interest.received.title", "interest.received.body", { params: { name: "Anu" }, ...extra });
const emailsTo = (address: string) => outbox.filter((m) => m.channel === "email" && m.to === address);
const attempts = async (id: string) =>
  (await pool.query<{ channel: string; status: string; provider: string; error_code: string }>("SELECT channel, status, provider, error_code FROM notification_delivery_attempts WHERE notification_id = $1 ORDER BY channel", [id])).rows;

describe("categories and templates", () => {
  it("maps every type to a known category", () => {
    const codes = CATEGORIES.map((c) => c.code);
    for (const type of ["security", "account", "moderation", "payment.succeeded", "subscription.ended", "support", "profile.review", "verification", "interest.received", "message.received", "guardian.match.mutual", "broker.match.mutual", "announcement"]) {
      expect(codes).toContain(categoryOf(type));
    }
  });

  it("renders templates in both languages and fills parameters", () => {
    expect(render("interest.received.body", "en", { name: "Anu" })).toBe("Anu is interested in your profile.");
    const ml = render("interest.received.body", "ml", { name: "Anu" });
    expect(ml).toContain("Anu");
    expect(/[ഀ-ൿ]/.test(ml)).toBe(true);
    expect(render("announcement.title", "ml", { _en: { title: "Hello" }, _ml: { title: "നമസ്കാരം" } })).toBe("നമസ്കാരം");
    expect(render("interest.received.body", "en", {})).toBe("{name} is interested in your profile."); // missing parameter: text as is
  });
});

describe("preferences", () => {
  it("keeps essential channels on and rejects unknown names", async () => {
    const m = await member();
    for (const preferences of [{ security: { email: false } }, { billing: { in_app: false } }, { nope: { email: false } }, { interests: { fax: true } }, { interests: { email: "no" } }, {}]) {
      expect((await call("PUT", "notifications/preferences/", m.token, { preferences })).statusCode).toBe(400);
    }
    expect((await call("PUT", "notifications/preferences/", m.token, { preferences: { security: { email: false } } })).json().error.details).toEqual({
      preferences: ["Security and account messages cannot be switched off."],
    });
  });

  it("round-trips choices and enforces them on delivery", async () => {
    const m = await member();
    const rows = Object.fromEntries((await call("GET", "notifications/preferences/", m.token)).json().data.map((r: { category: string }) => [r.category, r]));
    expect(rows.security.channels.in_app).toEqual({ enabled: true, locked: true, available: true });
    expect(rows.interests.channels.sms.available).toBe(false); // SMS off platform-wide by default
    const res = await call("PUT", "notifications/preferences/", m.token, { preferences: { interests: { email: false, in_app: false } } });
    expect(res.statusCode).toBe(200);
    expect(res.json().message).toBe("Notification settings saved.");
    const after = Object.fromEntries(res.json().data.map((r: { category: string }) => [r.category, r]));
    expect(after.interests.channels.email.enabled).toBe(false);
    const id = await interest(m.id);
    await drainDeliveryQueue();
    expect(emailsTo(m.email)).toHaveLength(0);
    expect((await pool.query("SELECT show_in_app FROM notifications WHERE id = $1", [id])).rows[0].show_in_app).toBe(false);
    expect((await call("GET", "notifications/", m.token)).json().meta.unread).toBe(0);
    await notify(pool, m.id, "security", "security.password_changed.title", "security.password_changed.body");
    await drainDeliveryQueue();
    expect(emailsTo(m.email)).toHaveLength(1);
    expect((await call("GET", "notifications/unread-count/", m.token)).json().data.unread).toBe(1);
  });

  it("are per user", async () => {
    const a = await member();
    const b = await member();
    await call("PUT", "notifications/preferences/", a.token, { preferences: { interests: { email: false } } });
    expect(await channelEnabled(pool, a.id, "interest.received", "email")).toBe(false);
    expect(await channelEnabled(pool, b.id, "interest.received", "email")).toBe(true);
  });
});

describe("delivery", () => {
  it("sends once per dedupe key and never twice on a repeated run", async () => {
    const m = await member();
    const first = await interest(m.id, { dedupeKey: "interest.received:abc" });
    const second = await interest(m.id, { dedupeKey: "interest.received:abc" });
    expect(second).toBe(first);
    expect(await drainDeliveryQueue()).toEqual({ delivered: 1, retrying: 0, gaveUp: 0 });
    await deliverNotification(first); // a duplicate run, e.g. after a restart
    expect(emailsTo(m.email)).toHaveLength(1);
    expect(emailsTo(m.email)[0]!.subject).toBe("New interest");
    expect((await attempts(first)).filter((a) => a.channel === "email")).toEqual([{ channel: "email", status: "simulated", provider: "outbox", error_code: "" }]);
    expect((await pool.query("SELECT channels_sent FROM notifications WHERE id = $1", [first])).rows[0].channels_sent).toEqual(["email"]);
  });

  it("records a provider failure by class name only, then retries with backoff", async () => {
    const m = await member();
    const id = await interest(m.id);
    failing.email = true;
    expect(await drainDeliveryQueue()).toEqual({ delivered: 0, retrying: 1, gaveUp: 0 });
    const failed = (await attempts(id)).find((a) => a.channel === "email")!;
    expect(failed).toMatchObject({ status: "failed", error_code: "TypeError" });
    const row = (await pool.query("SELECT failed_channels, last_error_code FROM notifications WHERE id = $1", [id])).rows[0];
    expect(row.failed_channels).toEqual(["email"]);
    expect(row.last_error_code).not.toContain("smtp");
    // Not due yet: nothing happens until the backoff passes.
    failing.email = false;
    expect((await drainDeliveryQueue()).retrying + (await drainDeliveryQueue()).delivered).toBe(0);
    await pool.query("UPDATE api_delivery_queue SET next_attempt_at = now() WHERE notification_id = $1", [id]);
    expect((await drainDeliveryQueue()).delivered).toBe(1);
    expect((await attempts(id)).filter((a) => a.channel === "email" && a.status === "simulated")).toHaveLength(1);
    expect(emailsTo(m.email)).toHaveLength(1);
    expect((await pool.query("SELECT failed_channels FROM notifications WHERE id = $1", [id])).rows[0].failed_channels).toEqual([]);
  });

  it("gives up after five retries", async () => {
    const m = await member();
    const id = await interest(m.id);
    failing.email = true;
    for (let i = 0; i < 6; i++) {
      await pool.query("UPDATE api_delivery_queue SET next_attempt_at = now() WHERE notification_id = $1", [id]);
      await drainDeliveryQueue();
    }
    expect((await pool.query("SELECT 1 FROM api_delivery_queue WHERE notification_id = $1", [id])).rowCount).toBe(0);
  });

  it("simulates push to registered devices, never claims delivery", async () => {
    const m = await member();
    await pool.query(
      "INSERT INTO device_tokens (id, created_at, updated_at, platform, token, app_version, last_seen_at, revoked_at, user_id) VALUES (gen_random_uuid(), now(), now(), 'android', $1, '', now(), NULL, $2)",
      [`synthetic-device-${m.id}`, m.id],
    );
    const id = await interest(m.id);
    await drainDeliveryQueue();
    expect((await attempts(id)).find((a) => a.channel === "push")).toMatchObject({ status: "simulated", provider: "noop" });
  });

  it("sends SMS only when the platform and the member both allow it", async () => {
    const m = await member();
    await call("PUT", "notifications/preferences/", m.token, { preferences: { interests: { sms: true } } });
    await interest(m.id);
    await drainDeliveryQueue();
    expect(outbox.filter((x) => x.channel === "sms" && x.to === m.phone)).toHaveLength(0);
    await setSetting("notifications.sms_enabled", true);
    const id = await interest(m.id);
    await drainDeliveryQueue();
    expect(outbox.filter((x) => x.channel === "sms" && x.to === m.phone)).toHaveLength(1);
    expect((await attempts(id)).find((a) => a.channel === "sms")!.status).toBe("simulated");
  });

  it("records nothing for a channel switched off platform-wide", async () => {
    const m = await member();
    await setSetting("notifications.email_enabled", false);
    const id = await interest(m.id);
    await drainDeliveryQueue();
    expect(emailsTo(m.email)).toHaveLength(0);
    expect((await attempts(id)).filter((a) => a.channel === "email")).toEqual([]);
  });

  it("drops external deep links", async () => {
    const m = await member();
    for (const bad of ["https://evil.example/x", "//evil.example", "javascript:alert(1)"]) {
      const id = await interest(m.id, { data: { path: bad } });
      expect((await pool.query("SELECT data FROM notifications WHERE id = $1", [id])).rows[0].data).toEqual({});
    }
  });

  it("the cron job drains the queue and reports counts only", async () => {
    const m = await member();
    await interest(m.id);
    const report = await everyMinute();
    expect(report.delivery).toEqual({ delivered: 1, retrying: 0, gaveUp: 0 });
    expect(JSON.stringify(report)).not.toContain(m.email);
  });
});

describe("notification centre", () => {
  it("shows each member only their own and tracks read state", async () => {
    const a = await member();
    const b = await member();
    const na = await interest(a.id);
    await interest(b.id);
    expect((await call("GET", "notifications/", a.token)).json().data.map((n: { id: string }) => n.id)).toEqual([na]);
    expect((await call("POST", `notifications/${na}/read/`, b.token)).statusCode).toBe(404);
    expect((await pool.query("SELECT read_at FROM notifications WHERE id = $1", [na])).rows[0].read_at).toBeNull();
    expect((await call("POST", `notifications/${na}/read/`, a.token)).statusCode).toBe(200);
    expect((await call("GET", "notifications/?unread=1", a.token)).json().data).toEqual([]);
    expect((await call("POST", "notifications/read-all/", b.token)).json().data).toEqual({ marked_read: 1 });
    expect((await pool.query("SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL", [b.id])).rows[0].n).toBe(0);
  });

  it("filters by category and pages", async () => {
    const m = await member();
    for (let i = 0; i < 25; i++) await interest(m.id);
    await notify(pool, m.id, "security", "security.password_changed.title", "security.password_changed.body");
    const security = (await call("GET", "notifications/?category=security", m.token)).json().data;
    expect(security.map((n: { category: string }) => n.category)).toEqual(["security"]);
    const page1 = (await call("GET", "notifications/", m.token)).json();
    expect(page1.data).toHaveLength(20);
    expect(page1.meta).toMatchObject({ unread: 26, total: 26, page: 1 });
    expect((await call("GET", "notifications/?page=2", m.token)).json().data).toHaveLength(6);
  });

  it("renders in the member's language", async () => {
    const m = await member();
    await pool.query("UPDATE users SET preferred_language = 'ml' WHERE id = $1", [m.id]);
    await interest(m.id);
    const title = (await call("GET", "notifications/", m.token)).json().data[0].title as string;
    expect(/[ഀ-ൿ]/.test(title)).toBe(true);
  });

  it("uses an admin override when there is one", async () => {
    const m = await member();
    await pool.query(
      `INSERT INTO translation_strings (id, created_at, updated_at, namespace, key, value_en, value_ml, updated_by_id)
       VALUES (gen_random_uuid(), now(), now(), 'notifications', 'support.reply.title', 'Support answered', '', NULL)
       ON CONFLICT (namespace, key) DO UPDATE SET value_en = EXCLUDED.value_en`,
    );
    await notify(pool, m.id, "support.reply", "support.reply.title", "support.reply.body", { params: { subject: "Help" } });
    expect((await call("GET", "notifications/", m.token)).json().data[0].title).toBe("Support answered");
    await pool.query("DELETE FROM translation_strings WHERE namespace = 'notifications' AND key = 'support.reply.title'");
  });

  it("guardian and broker centres show their own types plus account-wide ones", async () => {
    const g = await member(["guardian"]);
    await notify(pool, g.id, "guardian.match.mutual", "guardian.match.mutual.title", "guardian.match.mutual.body", { params: { candidate: "Asha" } });
    await notify(pool, g.id, "security", "security.password_changed.title", "security.password_changed.body");
    await interest(g.id);
    const types = (await call("GET", "guardians/notifications/", g.token)).json().data.map((n: { type: string }) => n.type).sort();
    expect(types).toEqual(["guardian.match.mutual", "security"]);
    expect((await call("GET", "brokers/notifications/", g.token)).statusCode).toBe(403);
  });

  it("needs sign-in", async () => {
    expect((await call("GET", "notifications/")).statusCode).toBe(401);
    expect((await call("GET", "notifications/preferences/")).statusCode).toBe(401);
  });
});
