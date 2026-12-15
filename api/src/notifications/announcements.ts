/**
 * Platform announcements (port of backend/notifications/announcements.py). In-app only: no email,
 * SMS or push is sent, so a mistake cannot go out through paid channels. Members who switched off
 * in-app announcements do not get them. Publishing is idempotent: each member's copy carries the
 * de-duplication key `announcement:<id>` and the announcement row is locked while it is published.
 */
import { audit } from "../core/audit.js";
import { one, pool, query, transaction, type Db } from "../db/pool.js";

export const AUDIENCES = ["all", "candidates", "guardians", "brokers"] as const;
export type AnnouncementAudience = (typeof AUDIENCES)[number];

const AUDIENCE_ROLES: Record<AnnouncementAudience, string[]> = {
  all: ["candidate", "guardian", "broker_owner"],
  candidates: ["candidate"],
  guardians: ["guardian"],
  brokers: ["broker_owner"],
};

/** SQL selecting the ids of active members in the audience who did not opt out ($1 = role codes). */
const AUDIENCE_SQL = `SELECT DISTINCT u.id FROM users u
   JOIN user_roles ur ON ur.user_id = u.id AND ur.revoked_at IS NULL
   JOIN roles r ON r.id = ur.role_id AND r.code = ANY($1::text[])
  WHERE u.status = 'active'
    AND NOT EXISTS (SELECT 1 FROM notification_preferences np WHERE np.user_id = u.id AND np.category = 'announcements' AND NOT np.in_app)`;

export async function audienceCount(audience: AnnouncementAudience, db: Db = pool): Promise<number> {
  return (await one<{ n: number }>(db, `SELECT count(*)::int AS n FROM (${AUDIENCE_SQL}) a`, [AUDIENCE_ROLES[audience]]))!.n;
}

interface AnnouncementRow {
  id: string;
  audience: AnnouncementAudience;
  title_en: string;
  title_ml: string;
  body_en: string;
  body_ml: string;
  status: string;
  published_at: Date | null;
  recipients: number;
}

/** Publish one announcement inside `db` (a transaction). Returns the row afterwards, or null. */
export async function publishIn(db: Db, id: string): Promise<AnnouncementRow | null> {
  const ann = await one<AnnouncementRow>(db, "SELECT id, audience, title_en, title_ml, body_en, body_ml, status, published_at, recipients FROM announcements WHERE id = $1 FOR UPDATE", [id]);
  if (!ann || ann.status === "cancelled" || ann.published_at) return ann ?? null;
  const key = `announcement:${ann.id}`;
  const params = { _en: { title: ann.title_en, body: ann.body_en }, _ml: { title: ann.title_ml, body: ann.body_ml } };
  await query(
    db,
    `INSERT INTO notifications (id, created_at, updated_at, type, title_key, body_key, params, data, channels_sent,
       read_at, user_id, failed_channels, last_error_code, category, dedupe_key, show_in_app)
     SELECT gen_random_uuid(), now(), now(), 'announcement', 'announcement.title', 'announcement.body', $2, $3, '["in_app"]',
            NULL, a.id, '[]', '', 'announcements', $4, true
       FROM (${AUDIENCE_SQL}) a
     ON CONFLICT (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING`,
    [AUDIENCE_ROLES[ann.audience], JSON.stringify(params), JSON.stringify({ announcement_id: ann.id }), key],
  );
  const recipients = (await one<{ n: number }>(db, "SELECT count(*)::int AS n FROM notifications WHERE dedupe_key = $1", [key]))!.n;
  return (await one<AnnouncementRow>(
    db,
    `UPDATE announcements SET recipients = $2, status = 'published', published_at = now(), updated_at = now() WHERE id = $1
     RETURNING id, audience, title_en, title_ml, body_en, body_ml, status, published_at, recipients`,
    [ann.id, recipients],
  ))!;
}

/** Cron: publish scheduled announcements whose time has come. */
export async function publishDueAnnouncements(): Promise<number> {
  const due = await query<{ id: string }>(pool, "SELECT id FROM announcements WHERE status = 'scheduled' AND publish_at <= now() AND published_at IS NULL ORDER BY publish_at");
  let count = 0;
  for (const { id } of due) {
    const published = await transaction(async (db) => {
      const before = await one<{ status: string }>(db, "SELECT status FROM announcements WHERE id = $1", [id]);
      if (before?.status !== "scheduled") return false;
      const ann = await publishIn(db, id);
      if (ann?.status !== "published") return false;
      await audit(db, "announcement.published", { actorId: null, actorRole: "system", targetType: "notifications.announcement", targetId: id, after: { audience: ann.audience, recipients: ann.recipients } });
      return true;
    });
    if (published) count += 1;
  }
  return count;
}
