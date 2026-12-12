/**
 * Admin API: notification templates, announcements, delivery statistics and providers
 * (port of backend/notifications/admin_api.py, permission `notifications.manage`), and broker
 * review (port of backend/brokers/admin_api.py). Reviewers see broker business details and usage
 * counts, never candidate profile data, contact details or messages. Every change is audited.
 */
import { randomUUID } from "node:crypto";

import type { FastifyInstance, FastifyRequest } from "fastify";

import { route } from "../app.js";
import { requireAdmin } from "../auth/permissions.js";
import type { BrokerProfileRow } from "../brokers/access.js";
import { BROKER_PROFILE_COLUMNS } from "../brokers/access.js";
import { adminDecide, usage } from "../brokers/services.js";
import { config, isProduction, smsConfigured } from "../config.js";
import { audit } from "../core/audit.js";
import { AppError, notFound, ValidationError } from "../core/errors.js";
import { translate } from "../core/i18n.js";
import { paginate } from "../core/pagination.js";
import { getSetting } from "../core/settings.js";
import { boolean, choice, isUuid, parse, string } from "../core/validate.js";
import { one, pool, query, transaction } from "../db/pool.js";
import { AUDIENCES, audienceCount, publishIn, type AnnouncementAudience } from "../notifications/announcements.js";
import { loadOverrides, render, TEMPLATES, type Override } from "../notifications/templates.js";
import { currentSubscriptionData, planData, recentSubscriptionsData } from "../subscriptions/data.js";
import { effectivePlan } from "../subscriptions/entitlements.js";
import { brokerProfileData } from "./brokers.js";

/** Templates that must not be edited here (OTP texts are fixed for DLT registration). */
const LOCKED_PREFIXES = ["otp.", "announcement."];
const isLocked = (key: string) => LOCKED_PREFIXES.some((p) => key.startsWith(p));
const hasTemplate = (key: string) => Object.prototype.hasOwnProperty.call(TEMPLATES, key);

/**
 * Field names used in a `{name}` template, like Python's string.Formatter().parse. `{{` and `}}`
 * are literal braces. Unbalanced braces make the text invalid (null).
 */
export function placeholders(text: string): Set<string> | null {
  const names = new Set<string>();
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "{") {
      if (text[i + 1] === "{") {
        i += 1;
        continue;
      }
      const end = text.indexOf("}", i);
      if (end < 0) return null;
      const field = text.slice(i + 1, end);
      if (field.includes("{")) return null;
      const name = field.split(/[!:]/, 1)[0]!;
      if (name) names.add(name);
      i = end;
    } else if (ch === "}") {
      if (text[i + 1] === "}") {
        i += 1;
        continue;
      }
      return null;
    }
  }
  return names;
}

const sameSet = (a: Set<string> | null, b: Set<string>) => a !== null && a.size === b.size && [...a].every((x) => b.has(x));

function templateRow(key: string, overrides: Map<string, Override>) {
  const o = overrides.get(key);
  const defaultEn = TEMPLATES[key]!;
  return {
    key,
    default_en: defaultEn,
    default_ml: translate("ml", defaultEn),
    override_en: o ? o.value_en : null,
    override_ml: o ? o.value_ml : null,
    placeholders: [...(placeholders(defaultEn) ?? [])].sort(),
    editable: !isLocked(key),
  };
}

// ------------------------------------------------------------------ announcements

const ANNOUNCEMENT_SELECT = `SELECT a.id, a.audience, a.title_en, a.title_ml, a.body_en, a.body_ml, a.recipients, a.status, a.publish_at, a.published_at,
       u.full_name AS created_by, a.created_at
  FROM announcements a JOIN users u ON u.id = a.created_by_id`;

function announcementBody(body: unknown) {
  const d = parse(
    {
      audience: choice(AUDIENCES),
      title_en: string({ max: 120 }),
      title_ml: string({ max: 120 }),
      body_en: string({ max: 1000 }),
      body_ml: string({ max: 1000 }),
      publish_at: (value: unknown, present: boolean): Date | null => {
        if (!present || value === null || value === "") return null;
        if (typeof value !== "string" || Number.isNaN(Date.parse(value))) {
          throw new ValidationError({ publish_at: ["Datetime has wrong format. Use one of these formats instead: YYYY-MM-DDThh:mm[:ss[.uuuuuu]][+HH:MM|-HH:MM|Z]."] });
        }
        return new Date(value);
      },
    },
    body,
  );
  return d as Omit<typeof d, "audience"> & { audience: AnnouncementAudience };
}

// ------------------------------------------------------------------ provider status (never credentials)

async function providerStatus() {
  return [
    { channel: "in_app", provider: "database", configured: true, simulated: false, enabled: true, setting: null },
    {
      channel: "email",
      provider: config.email.host ? "smtp" : "outbox",
      configured: Boolean(config.email.host) || !isProduction,
      simulated: !config.email.host,
      enabled: await getSetting("notifications.email_enabled"),
      setting: "notifications.email_enabled",
    },
    {
      channel: "sms",
      provider: config.smsProvider,
      configured: smsConfigured(),
      simulated: config.smsProvider === "console",
      enabled: await getSetting("notifications.sms_enabled"),
      setting: "notifications.sms_enabled",
    },
    {
      channel: "push",
      provider: config.pushProvider,
      configured: Boolean(config.pushProvider),
      simulated: config.pushProvider === "noop",
      enabled: await getSetting("notifications.push_enabled"),
      setting: "notifications.push_enabled",
    },
  ];
}

// ------------------------------------------------------------------ brokers

const PROFILE_TYPE = "brokers.brokerprofile";

async function brokerById(request: FastifyRequest): Promise<BrokerProfileRow & { account_status: string }> {
  const id = (request.params as { id: string }).id;
  if (!isUuid(id)) throw notFound();
  const bp = await one<BrokerProfileRow & { account_status: string }>(
    pool,
    `SELECT ${BROKER_PROFILE_COLUMNS.split(", ").map((c) => `bp.${c}`).join(", ")}, u.status AS account_status
       FROM broker_profiles bp JOIN users u ON u.id = bp.user_id WHERE bp.id = $1`,
    [id],
  );
  if (!bp) throw notFound();
  return bp;
}

async function adminBrokerRow(bp: BrokerProfileRow & { account_status: string }) {
  return { ...(await brokerProfileData(bp)), decision_reason: bp.decision_reason, user_id: bp.user_id, account_status: bp.account_status };
}

const REPORT_SELECT = `SELECT r.id, r.reason, r.details, r.status, r.admin_note, r.broker_id, b.full_name AS broker_name, r.reporter_id, p.full_name AS reporter_name,
       r.client_id, r.created_at, r.resolved_at
  FROM broker_reports r JOIN users b ON b.id = r.broker_id JOIN users p ON p.id = r.reporter_id`;

interface ReportRow {
  id: string;
  reason: string;
  details: string;
  status: string;
  admin_note: string;
  broker_id: string;
  broker_name: string;
  reporter_id: string;
  reporter_name: string;
  client_id: string | null;
  created_at: Date;
  resolved_at: Date | null;
}

const reportData = (r: ReportRow) => ({
  id: r.id,
  reason: r.reason,
  details: r.details,
  status: r.status,
  admin_note: r.admin_note,
  broker: { id: r.broker_id, full_name: r.broker_name },
  reporter: { id: r.reporter_id, full_name: r.reporter_name },
  client_id: r.client_id,
  created_at: r.created_at,
  resolved_at: r.resolved_at,
});

// ------------------------------------------------------------------ routes

export function registerAdminPlatform(app: FastifyInstance): void {
  // ---- notification templates

  route(app, "GET", "admin/notifications/templates/", "required", async (request) => {
    await requireAdmin(request.user, "notifications.manage");
    const search = ((request.query as Record<string, string | undefined>).search ?? "").trim().toLowerCase();
    const keys = Object.keys(TEMPLATES)
      .sort()
      .filter((k) => !search || k.toLowerCase().includes(search));
    const overrides = await loadOverrides(keys);
    return { data: keys.map((k) => templateRow(k, overrides)) };
  });

  route(app, "PUT", "admin/notifications/templates/:key/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "notifications.manage");
    const key = (request.params as { key: string }).key;
    if (!hasTemplate(key)) throw notFound();
    if (isLocked(key)) throw new AppError("This message cannot be edited here.", "template_locked", 403);
    const d = parse(
      {
        value_en: string({ max: 1000, allowBlank: true, trim: false }),
        value_ml: string({ max: 1000, allowBlank: true, trim: false }),
        reason_text: string({ max: 2000 }),
        reset: boolean({ default: false }),
      },
      request.body,
    );
    const existing = (await loadOverrides([key])).get(key);
    const before = existing ? { en: existing.value_en, ml: existing.value_ml } : null;
    let after: { en: string; ml: string } | null = null;
    if (!d.reset) {
      const expected = placeholders(TEMPLATES[key]!) ?? new Set<string>();
      for (const lang of ["en", "ml"] as const) {
        const text = d[`value_${lang}`].trim();
        if (!text) throw new ValidationError({ [`value_${lang}`]: ["Enter the text."] });
        if (!sameSet(placeholders(text), expected)) {
          const names = [...expected].sort().map((p) => `{${p}}`).join(", ") || "-";
          throw new ValidationError({ [`value_${lang}`]: [`Use exactly these placeholders: ${names}`] });
        }
      }
      after = { en: d.value_en.trim(), ml: d.value_ml.trim() };
    }
    await transaction(async (db) => {
      if (!after) {
        await query(db, "DELETE FROM translation_strings WHERE namespace = 'notifications' AND key = $1", [key]);
      } else {
        await query(
          db,
          `INSERT INTO translation_strings (id, created_at, updated_at, namespace, key, value_en, value_ml, updated_by_id)
           VALUES ($1, now(), now(), 'notifications', $2, $3, $4, $5)
           ON CONFLICT (namespace, key) DO UPDATE SET value_en = EXCLUDED.value_en, value_ml = EXCLUDED.value_ml, updated_by_id = EXCLUDED.updated_by_id, updated_at = now()`,
          [randomUUID(), key, after.en, after.ml, admin.user.id],
        );
      }
      await audit(
        db,
        "admin.notification_template_updated",
        { actorId: admin.user.id, actorRole: admin.role, targetType: "notification_template", targetId: key, reasonText: d.reason_text, before, after },
        request,
      );
    });
    return { data: templateRow(key, await loadOverrides([key])) };
  });

  // ---- announcements

  route(app, "GET", "admin/announcements/", "required", async (request) => {
    await requireAdmin(request.user, "notifications.manage");
    const status = (request.query as Record<string, string | undefined>).status;
    const params = status && ["scheduled", "published", "cancelled"].includes(status) ? [status] : [];
    const clause = params.length ? "a.status = $1" : "true";
    return paginate(
      request,
      async () => (await one<{ n: number }>(pool, `SELECT count(*)::int AS n FROM announcements a WHERE ${clause}`, params))!.n,
      (limit, offset) => query(pool, `${ANNOUNCEMENT_SELECT} WHERE ${clause} ORDER BY a.created_at DESC, a.id LIMIT ${limit} OFFSET ${offset}`, params),
    );
  });

  route(app, "POST", "admin/announcements/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "notifications.manage");
    const d = announcementBody(request.body);
    const now = Date.now();
    const scheduled = d.publish_at !== null && d.publish_at.getTime() > now + 60_000;
    if (d.publish_at !== null && !scheduled) throw new ValidationError({ publish_at: ["Choose a time at least 2 minutes from now."] });
    if (scheduled && d.publish_at!.getTime() > now + 90 * 86_400_000) throw new ValidationError({ publish_at: ["Choose a time within the next 90 days."] });
    const id = randomUUID();
    await transaction(async (db) => {
      // Stored as scheduled first; publishing then fills recipients and published_at.
      await query(
        db,
        `INSERT INTO announcements (id, created_at, updated_at, audience, title_en, title_ml, body_en, body_ml, recipients, status, publish_at, published_at, created_by_id)
         VALUES ($1, now(), now(), $2, $3, $4, $5, $6, 0, 'scheduled', $7, NULL, $8)`,
        [id, d.audience, d.title_en, d.title_ml, d.body_en, d.body_ml, scheduled ? d.publish_at : null, admin.user.id],
      );
      const ann = scheduled ? null : await publishIn(db, id);
      await audit(
        db,
        scheduled ? "admin.announcement_scheduled" : "admin.announcement_sent",
        {
          actorId: admin.user.id,
          actorRole: admin.role,
          targetType: "notifications.announcement",
          targetId: id,
          after: { audience: d.audience, recipients: ann?.recipients ?? 0, publish_at: scheduled ? d.publish_at!.toISOString() : null },
        },
        request,
      );
    });
    return { data: await one(pool, `${ANNOUNCEMENT_SELECT} WHERE a.id = $1`, [id]), message: scheduled ? "Announcement scheduled." : "Announcement sent.", status: 201 };
  });

  route(app, "POST", "admin/announcements/:announcement_id/cancel/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "notifications.manage");
    const d = parse({ reason_text: string({ max: 2000 }) }, request.body);
    const id = (request.params as { announcement_id: string }).announcement_id;
    if (!isUuid(id)) throw notFound();
    await transaction(async (db) => {
      const ann = await one<{ status: string; published_at: Date | null }>(db, "SELECT status, published_at FROM announcements WHERE id = $1 FOR UPDATE", [id]);
      if (!ann) throw notFound();
      if (ann.status !== "scheduled" || ann.published_at) throw new AppError("Only a scheduled announcement can be cancelled.", "invalid_state", 409);
      await query(db, "UPDATE announcements SET status = 'cancelled', updated_at = now() WHERE id = $1", [id]);
      await audit(db, "admin.announcement_cancelled", { actorId: admin.user.id, actorRole: admin.role, targetType: "notifications.announcement", targetId: id, reasonText: d.reason_text }, request);
    });
    return { data: await one(pool, `${ANNOUNCEMENT_SELECT} WHERE a.id = $1`, [id]), message: "Announcement cancelled." };
  });

  route(app, "POST", "admin/announcements/preview/", "required", async (request) => {
    await requireAdmin(request.user, "notifications.manage");
    const d = announcementBody(request.body);
    const params = { _en: { title: d.title_en, body: d.body_en }, _ml: { title: d.title_ml, body: d.body_ml } };
    return {
      data: {
        en: { title: render("announcement.title", "en", params), body: render("announcement.body", "en", params) },
        ml: { title: render("announcement.title", "ml", params), body: render("announcement.body", "ml", params) },
        recipients: await audienceCount(d.audience),
      },
    };
  });

  // ---- delivery statistics (counts only: no member, address, title or content)

  route(app, "GET", "admin/notifications/stats/", "required", async (request) => {
    await requireAdmin(request.user, "notifications.manage");
    const raw = (request.query as Record<string, string | undefined>).days ?? "7";
    const parsed = /^\s*-?\d+\s*$/.test(raw) ? Number(raw) : 7;
    const days = Math.min(90, Math.max(1, parsed));
    const since = new Date(Date.now() - days * 86_400_000);
    const byChannel: Record<string, Record<string, number>> = {};
    for (const row of await query<{ channel: string; status: string; n: number }>(
      pool,
      "SELECT channel, status, count(*)::int AS n FROM notification_delivery_attempts WHERE created_at >= $1 GROUP BY channel, status",
      [since],
    )) {
      (byChannel[row.channel] ??= {})[row.status] = row.n;
    }
    const byCategory = Object.fromEntries(
      (await query<{ category: string; n: number }>(pool, "SELECT category, count(*)::int AS n FROM notifications WHERE created_at >= $1 GROUP BY category", [since])).map((r) => [r.category, r.n]),
    );
    const inApp = (await one<{ created: number; read: number; hidden: number }>(
      pool,
      `SELECT count(*)::int AS created, count(*) FILTER (WHERE read_at IS NOT NULL)::int AS read, count(*) FILTER (WHERE NOT show_in_app)::int AS hidden
         FROM notifications WHERE created_at >= $1`,
      [since],
    ))!;
    const failures = await query(
      pool,
      `SELECT a.channel, a.provider, a.error_code, n.type, a.attempt, a.created_at
         FROM notification_delivery_attempts a JOIN notifications n ON n.id = a.notification_id
        WHERE a.created_at >= $1 AND a.status = 'failed' ORDER BY a.created_at DESC LIMIT 50`,
      [since],
    );
    const stuck = (await one<{ n: number }>(
      pool,
      "SELECT count(*)::int AS n FROM notification_delivery_attempts WHERE created_at >= $1 AND status = 'sending' AND created_at < now() - interval '15 minutes'",
      [since],
    ))!.n;
    return {
      data: {
        days,
        in_app: { created: inApp.created, read: inApp.read, hidden_by_preference: inApp.hidden },
        by_channel: byChannel,
        by_category: byCategory,
        stuck_sending: stuck,
        recent_failures: failures,
      },
    };
  });

  route(app, "GET", "admin/notifications/providers/", "required", async (request) => {
    await requireAdmin(request.user, "notifications.manage");
    return { data: await providerStatus() };
  });

  // ---- brokers

  route(app, "GET", "admin/brokers/", "required", async (request) => {
    await requireAdmin(request.user, "brokers.view");
    const p = request.query as Record<string, string | undefined>;
    const where = ["true"];
    const params: unknown[] = [];
    const status = p.status && ["pending", "approved", "rejected", "suspended", "deactivated"].includes(p.status) ? p.status : undefined;
    if (status) {
      params.push(status);
      where.push(`bp.status = $${params.length}`);
    }
    if (p.submitted === "1") where.push("bp.submitted_at IS NOT NULL");
    const search = (p.search ?? "").trim().slice(0, 80);
    if (search) {
      params.push(search);
      const like = `'%' || replace(replace(replace($${params.length}, '\\', '\\\\'), '%', '\\%'), '_', '\\_') || '%'`;
      where.push(`(u.full_name ILIKE ${like} OR bp.business_name ILIKE ${like})`);
    }
    const clause = where.join(" AND ");
    const order = status === "pending" ? "bp.submitted_at ASC NULLS LAST, bp.id" : "bp.created_at DESC, bp.id";
    return paginate(
      request,
      async () => (await one<{ n: number }>(pool, `SELECT count(*)::int AS n FROM broker_profiles bp JOIN users u ON u.id = bp.user_id WHERE ${clause}`, params))!.n,
      async (limit, offset) => {
        const rows = await query<BrokerProfileRow & { account_status: string }>(
          pool,
          `SELECT ${BROKER_PROFILE_COLUMNS.split(", ").map((c) => `bp.${c}`).join(", ")}, u.status AS account_status
             FROM broker_profiles bp JOIN users u ON u.id = bp.user_id WHERE ${clause} ORDER BY ${order} LIMIT ${limit} OFFSET ${offset}`,
          params,
        );
        return Promise.all(rows.map(adminBrokerRow));
      },
    );
  });

  route(app, "GET", "admin/brokers/reports/", "required", async (request) => {
    await requireAdmin(request.user, "brokers.reports");
    const p = request.query as Record<string, string | undefined>;
    const where = ["true"];
    const params: unknown[] = [];
    if (p.status && ["open", "reviewing", "actioned", "dismissed"].includes(p.status)) {
      params.push(p.status);
      where.push(`r.status = $${params.length}`);
    }
    if (p.broker) {
      if (!isUuid(p.broker)) throw new ValidationError({ broker: ["Must be a valid UUID."] });
      params.push(p.broker);
      where.push(`r.broker_id = (SELECT user_id FROM broker_profiles WHERE id = $${params.length})`);
    }
    const clause = where.join(" AND ");
    return paginate(
      request,
      async () => (await one<{ n: number }>(pool, `SELECT count(*)::int AS n FROM broker_reports r WHERE ${clause}`, params))!.n,
      async (limit, offset) => (await query<ReportRow>(pool, `${REPORT_SELECT} WHERE ${clause} ORDER BY r.created_at DESC, r.id LIMIT ${limit} OFFSET ${offset}`, params)).map(reportData),
    );
  });

  route(app, "POST", "admin/brokers/reports/:id/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "brokers.reports");
    const id = (request.params as { id: string }).id;
    if (!isUuid(id)) throw notFound();
    const exists = await one(pool, "SELECT 1 FROM broker_reports WHERE id = $1", [id]);
    if (!exists) throw notFound();
    const d = parse({ status: choice(["reviewing", "actioned", "dismissed"] as const), note: string({ max: 1000, required: false, allowBlank: true }) }, request.body);
    await transaction(async (db) => {
      await query(
        db,
        d.status === "reviewing"
          ? "UPDATE broker_reports SET status = $2, admin_note = $3, updated_at = now() WHERE id = $1"
          : "UPDATE broker_reports SET status = $2, admin_note = $3, resolved_by_id = $4, resolved_at = now(), updated_at = now() WHERE id = $1",
        d.status === "reviewing" ? [id, d.status, d.note] : [id, d.status, d.note, admin.user.id],
      );
      await audit(db, "broker.report.updated", { actorId: admin.user.id, actorRole: "admin", targetType: "brokers.brokerreport", targetId: id, after: { status: d.status } }, request);
    });
    return { data: reportData((await one<ReportRow>(pool, `${REPORT_SELECT} WHERE r.id = $1`, [id]))!) };
  });

  route(app, "GET", "admin/brokers/:id/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "brokers.view");
    const bp = await brokerById(request);
    const plan = await effectivePlan(bp.user_id, "broker");
    await audit(pool, "admin.broker.viewed", { actorId: admin.user.id, actorRole: "admin", targetType: PROFILE_TYPE, targetId: bp.id }, request);
    const clients = await query<{ status: string; n: number }>(pool, "SELECT status, count(*)::int AS n FROM broker_clients WHERE broker_id = $1 GROUP BY status", [bp.user_id]);
    return {
      data: {
        ...(await adminBrokerRow(bp)),
        plan: plan ? await planData(plan.id) : null,
        subscription: await currentSubscriptionData(bp.user_id, "broker"),
        subscriptions: await recentSubscriptionsData(bp.user_id, 10),
        usage: await usage(bp.user_id),
        clients_by_status: Object.fromEntries(clients.map((c) => [c.status, c.n])),
        open_reports: (await one<{ n: number }>(pool, "SELECT count(*)::int AS n FROM broker_reports WHERE broker_id = $1 AND status IN ('open', 'reviewing')", [bp.user_id]))!.n,
      },
    };
  });

  route(app, "POST", "admin/brokers/:id/decision/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "brokers.decide");
    const bp = await brokerById(request);
    const d = parse(
      { action: choice(["approve", "reject", "suspend", "reinstate", "deactivate"] as const), reason: string({ max: 500, required: false, allowBlank: true }) },
      request.body,
    );
    await adminDecide(bp.id, d.action, d.reason, admin.user.id, request);
    return { data: await adminBrokerRow(await brokerById(request)) };
  });

  route(app, "GET", "admin/brokers/:id/activity/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "brokers.decide");
    const bp = await brokerById(request);
    await audit(pool, "admin.broker.activity_viewed", { actorId: admin.user.id, actorRole: "admin", targetType: PROFILE_TYPE, targetId: bp.id }, request);
    if ((request.query as Record<string, string | undefined>).kind === "audit") {
      const clause = "(a.actor_id = $1 OR (a.target_type = $2 AND a.target_id = $3))";
      const params = [bp.user_id, PROFILE_TYPE, bp.id];
      return paginate(
        request,
        async () => (await one<{ n: number }>(pool, `SELECT count(*)::int AS n FROM audit_logs a WHERE ${clause}`, params))!.n,
        (limit, offset) =>
          query(
            pool,
            `SELECT a.id, a.action, a.actor_role, a.target_type, a.target_id, a.reason_text, a.occurred_at FROM audit_logs a
              WHERE ${clause} ORDER BY a.occurred_at DESC, a.id LIMIT ${limit} OFFSET ${offset}`,
            params,
          ),
      );
    }
    // Candidate identity only as the profile code.
    return paginate(
      request,
      async () => (await one<{ n: number }>(pool, "SELECT count(*)::int AS n FROM broker_activity WHERE actor_id = $1", [bp.user_id]))!.n,
      (limit, offset) =>
        query(
          pool,
          `SELECT a.id, a.action, p.profile_code, a.details, a.created_at FROM broker_activity a JOIN candidate_profiles p ON p.id = a.candidate_profile_id
            WHERE a.actor_id = $1 ORDER BY a.created_at DESC, a.id LIMIT ${limit} OFFSET ${offset}`,
          [bp.user_id],
        ),
    );
  });
}
