import { one, pool, type Db } from "../db/pool.js";
import { rateLimited } from "./errors.js";

/**
 * Fixed-window counter in Postgres (Hostinger web hosting has no Redis). Atomic: one upsert per
 * hit. Throws 429 with `code` when the limit is exceeded.
 */
export async function hit(
  key: string,
  limit: number,
  windowSeconds: number,
  error: { message: string; code: string },
  db: Db = pool,
): Promise<number> {
  const row = await one<{ count: number; retry: number }>(
    db,
    `INSERT INTO api_rate_limits (key, count, window_ends_at)
     VALUES ($1, 1, now() + make_interval(secs => $2))
     ON CONFLICT (key) DO UPDATE SET
       count = CASE WHEN api_rate_limits.window_ends_at <= now() THEN 1 ELSE api_rate_limits.count + 1 END,
       window_ends_at = CASE WHEN api_rate_limits.window_ends_at <= now()
                             THEN now() + make_interval(secs => $2) ELSE api_rate_limits.window_ends_at END
     RETURNING count, ceil(extract(epoch FROM window_ends_at - now()))::int AS retry`,
    [key, windowSeconds],
  );
  if (row && row.count > limit) throw rateLimited(error.message, error.code, Math.max(1, row.retry));
  return row?.count ?? 0;
}

/** Delete expired counters (run from the cron job). */
export async function purgeExpiredLimits(db: Db = pool): Promise<number> {
  const result = await db.query("DELETE FROM api_rate_limits WHERE window_ends_at < now() - interval '1 minute'");
  return result.rowCount ?? 0;
}
