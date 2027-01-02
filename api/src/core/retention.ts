/**
 * Retention purge jobs (port of backend/core/retention.py; PRIVACY_AND_DATA_PROTECTION §6, D-12).
 *
 * Every period is a super-admin platform setting under `retention.*` and defaults to 0, which keeps
 * the data. Nothing is deleted until D-12 sets the periods; the jobs exist so that switching them
 * on is a settings change, not new code. A run that deletes anything writes one audit record.
 *
 * - Messages: deleted from conversations locked (connection ended or blocked) more than N days
 *   ago. The conversation row stays. A conversation is kept while either member has an open report
 *   against the other, because it may be evidence.
 * - OTP records: expired codes older than N days.
 * - Sessions: revoked sessions older than N days, and sessions idle past both N days and the
 *   refresh token lifetime (they can no longer be used).
 * - Recently viewed: entries not refreshed for N days.
 *
 * Identity documents have their own job (verification purgeDecidedDocuments). Deleted accounts,
 * moderation evidence and the audit log are not purged here.
 */
import { config } from "../config.js";
import { pool, transaction, type Db } from "../db/pool.js";
import { audit } from "./audit.js";
import { getSetting, type SettingKey } from "./settings.js";

const DAY_MS = 86_400_000;

async function cutoff(key: SettingKey, now: Date): Promise<Date | null> {
  const days = Number(await getSetting(key));
  return days ? new Date(now.getTime() - days * DAY_MS) : null;
}

const deleted = async (db: Db, sql: string, params: unknown[]) => (await db.query(sql, params)).rowCount ?? 0;

export async function purgeMessages(db: Db, now: Date): Promise<number> {
  const before = await cutoff("retention.messages_after_connection_end_days", now);
  if (!before) return 0;
  // An open report filed by one participant against the other's account holds the conversation.
  return deleted(
    db,
    `DELETE FROM messages WHERE conversation_id IN (
       SELECT c.id FROM conversations c
        WHERE c.status = 'locked' AND c.locked_at < $1
          AND NOT EXISTS (
            SELECT 1 FROM conversation_participants a
              JOIN candidate_profiles pa ON pa.id = a.profile_id
              JOIN conversation_participants b ON b.conversation_id = a.conversation_id AND b.id <> a.id
              JOIN candidate_profiles pb ON pb.id = b.profile_id
              JOIN reports r ON r.reporter_id = pa.owner_user_id AND r.target_user_id = pb.owner_user_id
             WHERE a.conversation_id = c.id AND r.status IN ('open', 'under_review')))`,
    [before],
  );
}

export async function purgeOtpRecords(db: Db, now: Date): Promise<number> {
  const before = await cutoff("retention.otp_records_days", now);
  if (!before) return 0;
  return deleted(db, "DELETE FROM otp_verifications WHERE created_at < $1 AND expires_at < $2", [before, now]);
}

export async function purgeSessions(db: Db, now: Date): Promise<number> {
  const before = await cutoff("retention.ended_sessions_days", now);
  if (!before) return 0;
  const idle = new Date(Math.min(before.getTime(), now.getTime() - config.refreshDays * DAY_MS));
  return deleted(db, "DELETE FROM user_sessions WHERE revoked_at < $1 OR (revoked_at IS NULL AND last_used_at < $2)", [before, idle]);
}

export async function purgeRecentlyViewed(db: Db, now: Date): Promise<number> {
  const before = await cutoff("retention.recently_viewed_days", now);
  if (!before) return 0;
  return deleted(db, "DELETE FROM recently_viewed_profiles WHERE last_viewed_at < $1", [before]);
}

const JOBS: Record<string, (db: Db, now: Date) => Promise<number>> = {
  messages: purgeMessages,
  otp_records: purgeOtpRecords,
  sessions: purgeSessions,
  recently_viewed: purgeRecentlyViewed,
};

/** Run every purge whose period is set. Returns rows deleted per job (0 for jobs that are off). */
export async function runRetention(now = new Date()): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const [name, job] of Object.entries(JOBS)) counts[name] = await transaction((db) => job(db, now));
  if (Object.values(counts).some(Boolean)) {
    await audit(pool, "retention.purged", { actorId: null, actorRole: "", targetType: "retention", targetId: "scheduled", after: counts });
  }
  return counts;
}
