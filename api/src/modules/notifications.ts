/**
 * In-app notification inbox for any signed-in user (/api/v1/notifications/), plus the guardian and
 * broker centres. Port of backend/notifications/views.py. Each user sees only their own
 * notifications; texts are rendered in the user's chosen language.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";

import { route } from "../app.js";
import { requireRole } from "../auth/permissions.js";
import { notFound, ValidationError } from "../core/errors.js";
import type { Language } from "../core/i18n.js";
import { paginate } from "../core/pagination.js";
import { isUuid } from "../core/validate.js";
import { one, pool, query } from "../db/pool.js";
import { CATEGORIES, CHANNELS, isLocked, type Channel } from "../notifications/categories.js";
import { preferencesFor, updatePreferences } from "../notifications/preferences.js";
import { loadOverrides, render } from "../notifications/templates.js";

/** Account-wide categories shown in every role's centre. */
const SHARED_CATEGORIES = ["security", "account", "moderation", "billing", "support", "announcements"];

export const NOTIFICATION_COLUMNS = "id, type, category, title_key, body_key, params, data, read_at, created_at";

/** Notifications rendered in the member's language, with any admin text overrides. */
export async function notificationsData(rows: NotificationRow[], lang: Language) {
  const overrides = await loadOverrides(rows.flatMap((n) => [n.title_key, n.body_key]));
  return rows.map((n) => ({
    id: n.id,
    type: n.type,
    category: n.category,
    title: render(n.title_key, lang, n.params, overrides),
    body: render(n.body_key, lang, n.params, overrides),
    data: n.data,
    read_at: n.read_at,
    created_at: n.created_at,
  }));
}

export interface NotificationRow {
  id: string;
  type: string;
  category: string;
  title_key: string;
  body_key: string;
  params: Record<string, unknown>;
  data: Record<string, unknown>;
  read_at: Date | null;
  created_at: Date;
}

async function userLanguage(userId: string): Promise<Language> {
  const row = await one<{ preferred_language: string }>(pool, "SELECT preferred_language FROM users WHERE id = $1", [userId]);
  return row?.preferred_language === "ml" ? "ml" : "en";
}

/** WHERE clause for a user's inbox ($1 = user id), optionally limited to one role's types. */
function inbox(typePrefix?: string): string {
  const base = "user_id = $1 AND show_in_app";
  if (!typePrefix) return base;
  return `${base} AND (type LIKE '${typePrefix}%' OR category = ANY('{${SHARED_CATEGORIES.join(",")}}'::text[]))`;
}

function listHandler(typePrefix?: string, role?: "guardian" | "broker_owner") {
  return async (request: FastifyRequest) => {
    const user = role ? requireRole(request.user, role) : request.user!;
    const q = request.query as Record<string, string | undefined>;
    let where = inbox(typePrefix);
    const params: unknown[] = [user.id];
    if (q.unread === "1") where += " AND read_at IS NULL";
    if (q.category && CATEGORIES.some((c) => c.code === q.category)) {
      params.push(q.category);
      where += ` AND category = $${params.length}`;
    }
    const lang = await userLanguage(user.id);
    const result = await paginate(
      request,
      async () => (await one<{ n: number }>(pool, `SELECT count(*)::int AS n FROM notifications WHERE ${where}`, params))!.n,
      async (limit, offset) => {
        const rows = await query<NotificationRow>(
          pool,
          `SELECT id, type, category, title_key, body_key, params, data, read_at, created_at FROM notifications
            WHERE ${where} ORDER BY created_at DESC, id LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
          [...params, limit, offset],
        );
        return notificationsData(rows, lang);
      },
    );
    const unread = (await one<{ n: number }>(pool, `SELECT count(*)::int AS n FROM notifications WHERE ${inbox(typePrefix)} AND read_at IS NULL`, [user.id]))!.n;
    return { ...result, meta: { ...result.meta, unread } };
  };
}

function validateChanges(raw: unknown): Record<string, Record<string, boolean>> {
  const fail = (message: string) => new ValidationError({ preferences: [message] });
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || !Object.keys(raw).length) throw fail("Choose at least one change.");
  const changes: Record<string, Record<string, boolean>> = {};
  for (const [category, channels] of Object.entries(raw)) {
    if (!CATEGORIES.some((c) => c.code === category) || !channels || typeof channels !== "object" || Array.isArray(channels)) {
      throw fail("Unknown notification category.");
    }
    for (const [channel, value] of Object.entries(channels as Record<string, unknown>)) {
      if (!(CHANNELS as readonly string[]).includes(channel) || typeof value !== "boolean") throw fail("Unknown notification channel.");
      if (isLocked(category, channel as Channel) && value === false) throw fail("Security and account messages cannot be switched off.");
    }
    changes[category] = channels as Record<string, boolean>;
  }
  return changes;
}

export function registerNotifications(app: FastifyInstance): void {
  route(app, "GET", "notifications/", "required", listHandler());
  route(app, "GET", "guardians/notifications/", "required", listHandler("guardian.", "guardian"));
  route(app, "GET", "brokers/notifications/", "required", listHandler("broker.", "broker_owner"));

  route(app, "GET", "notifications/unread-count/", "required", async (request) => {
    const n = (await one<{ n: number }>(pool, `SELECT count(*)::int AS n FROM notifications WHERE ${inbox()} AND read_at IS NULL`, [request.user!.id]))!.n;
    return { data: { unread: n } };
  });

  route(app, "POST", "notifications/:notificationId/read/", "required", async (request) => {
    const { notificationId } = request.params as { notificationId: string };
    if (!isUuid(notificationId)) throw notFound();
    const mine = await one<{ id: string }>(pool, `SELECT id FROM notifications WHERE id = $2 AND ${inbox()}`, [request.user!.id, notificationId]);
    if (!mine) throw notFound();
    await query(pool, "UPDATE notifications SET read_at = now(), updated_at = now() WHERE id = $1 AND read_at IS NULL", [mine.id]);
    return { data: null };
  });

  route(app, "POST", "notifications/read-all/", "required", async (request) => {
    const result = await pool.query(`UPDATE notifications SET read_at = now(), updated_at = now() WHERE ${inbox()} AND read_at IS NULL`, [request.user!.id]);
    return { data: { marked_read: result.rowCount ?? 0 } };
  });

  route(app, "GET", "notifications/preferences/", "required", async (request) => ({ data: await preferencesFor(request.user!.id, request.lang) }));

  route(app, "PUT", "notifications/preferences/", "required", async (request) => {
    const body = request.body as Record<string, unknown> | null | undefined;
    const changes = validateChanges(body && typeof body === "object" && !Array.isArray(body) ? body.preferences : undefined);
    await updatePreferences(request.user!.id, changes);
    return { data: await preferencesFor(request.user!.id, request.lang), message: "Notification settings saved." };
  });
}
