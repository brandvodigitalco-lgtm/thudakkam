/** Members' per-category channel choices (port of preferences_for / update_preferences). */
import { randomUUID } from "node:crypto";

import { translate, type Language } from "../core/i18n.js";
import { pool, query, transaction } from "../db/pool.js";
import { CATEGORIES, CHANNELS, DEFAULT_CHANNELS, isLocked, type Channel } from "./categories.js";
import { channelAvailable } from "./delivery.js";

export async function preferencesFor(userId: string, lang: Language) {
  const rows = await query<Record<Channel, boolean> & { category: string }>(
    pool,
    "SELECT category, in_app, email, sms, push FROM notification_preferences WHERE user_id = $1",
    [userId],
  );
  const prefs = new Map(rows.map((r) => [r.category, r]));
  const available = Object.fromEntries(await Promise.all(CHANNELS.map(async (ch) => [ch, await channelAvailable(ch)] as const))) as Record<Channel, boolean>;
  return CATEGORIES.map((spec) => {
    const pref = prefs.get(spec.code);
    const channels = Object.fromEntries(
      CHANNELS.map((ch) => {
        const locked = isLocked(spec.code, ch);
        const value = pref ? pref[ch] : DEFAULT_CHANNELS[ch];
        return [ch, { enabled: locked ? true : Boolean(value), locked, available: available[ch] }];
      }),
    );
    return { category: spec.code, label: translate(lang, spec.label), essential: spec.essential, channels };
  });
}

/** `changes` = {category: {channel: bool}}, already validated by the caller. */
export async function updatePreferences(userId: string, changes: Record<string, Record<string, boolean>>): Promise<void> {
  await transaction(async (db) => {
    for (const [category, channels] of Object.entries(changes)) {
      if (!CATEGORIES.some((c) => c.code === category)) continue;
      await query(
        db,
        `INSERT INTO notification_preferences (id, created_at, updated_at, category, in_app, email, sms, push, user_id)
         VALUES ($1, now(), now(), $2, $3, $4, $5, $6, $7) ON CONFLICT (user_id, category) DO NOTHING`,
        [randomUUID(), category, DEFAULT_CHANNELS.in_app, DEFAULT_CHANNELS.email, DEFAULT_CHANNELS.sms, DEFAULT_CHANNELS.push, userId],
      );
      for (const [channel, value] of Object.entries(channels)) {
        if (!(CHANNELS as readonly string[]).includes(channel) || isLocked(category, channel as Channel)) continue;
        // `channel` is one of the four fixed column names checked above.
        await query(db, `UPDATE notification_preferences SET ${channel} = $3, updated_at = now() WHERE user_id = $1 AND category = $2`, [userId, category, Boolean(value)]);
      }
    }
  });
}
