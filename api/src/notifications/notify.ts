/**
 * The single entry point for notifications (same rules as the Django backend): stores the in-app
 * record, honours the member's channel choices, and ignores a repeated event with the same
 * dedupe key. Email, SMS and push are sent afterwards from api_delivery_queue (see delivery.ts),
 * written in the same transaction so a crash never loses a delivery.
 */
import { randomUUID } from "node:crypto";

import { one, type Db } from "../db/pool.js";
import { categoryOf, DEFAULT_CHANNELS, isLocked, type Channel } from "./categories.js";

/** Deep links must stay inside the app: a relative path only, never a URL. */
export function safeData(data: Record<string, unknown> = {}): Record<string, unknown> {
  const copy = { ...data };
  const path = copy.path;
  if (path !== undefined && (typeof path !== "string" || !path.startsWith("/") || path.startsWith("//"))) delete copy.path;
  return copy;
}

export async function channelEnabled(db: Db, userId: string, type: string, channel: Channel): Promise<boolean> {
  const category = categoryOf(type);
  if (isLocked(category, channel)) return true;
  const pref = await one<Record<Channel, boolean>>(
    db,
    "SELECT in_app, email, sms, push FROM notification_preferences WHERE user_id = $1 AND category = $2",
    [userId, category],
  );
  return pref ? Boolean(pref[channel]) : DEFAULT_CHANNELS[channel];
}

export async function notify(
  db: Db,
  userId: string,
  type: string,
  titleKey: string,
  bodyKey: string,
  opts: { params?: Record<string, unknown>; data?: Record<string, unknown>; dedupeKey?: string } = {},
): Promise<string> {
  const now = new Date();
  const row = await one<{ id: string }>(
    db,
    `INSERT INTO notifications (id, created_at, updated_at, type, title_key, body_key, params, data, channels_sent,
       read_at, user_id, failed_channels, last_error_code, category, dedupe_key, show_in_app)
     VALUES ($1, $2, $2, $3, $4, $5, $6, $7, '[]', NULL, $8, '[]', '', $9, $10, $11)
     ON CONFLICT (user_id, dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING
     RETURNING id`,
    [
      randomUUID(),
      now,
      type,
      titleKey,
      bodyKey,
      JSON.stringify(opts.params ?? {}),
      JSON.stringify(safeData(opts.data)),
      userId,
      categoryOf(type),
      opts.dedupeKey ?? null,
      await channelEnabled(db, userId, type, "in_app"),
    ],
  );
  if (row) {
    // Announcements are in-app only.
    if (type !== "announcement") await db.query("INSERT INTO api_delivery_queue (notification_id) VALUES ($1)", [row.id]);
    return row.id;
  }
  const existing = await one<{ id: string }>(db, "SELECT id FROM notifications WHERE user_id = $1 AND dedupe_key = $2", [userId, opts.dedupeKey]);
  return existing!.id;
}
