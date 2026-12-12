/**
 * Scheduled work, run by Hostinger's cron (replaces the Django backend's Celery worker and beat).
 * Hostinger cron runs in UTC, at most every minute, for at most 30 minutes, and without the app's
 * environment, so the command passes the env file:
 *
 *   node --env-file=/home/USER/thudakkam-api/.env /home/USER/thudakkam-api/dist/jobs.js every-minute
 *
 * Every job is safe to run twice or late: each one only acts on rows that are due.
 */
import { pool } from "./db/pool.js";
import { expireStaleInterests } from "./matchmaking/interests.js";
import { publishDueAnnouncements } from "./notifications/announcements.js";
import { drainDeliveryQueue } from "./notifications/delivery.js";
import { expireStaleOrders } from "./payments/services.js";
import { sendRenewalReminders, sync as syncSubscriptions } from "./subscriptions/services.js";
import { purgeExpiredLimits } from "./core/rateLimit.js";
import { runRetention } from "./core/retention.js";
import { liftExpired } from "./moderation/actions.js";
import { purgeDecidedDocuments } from "./verification/services.js";
import { notifySavedSearches } from "./modules/matchmaking.js";

/** Stop starting new work after this long, well inside the cron limit and the next run. */
const BUDGET_MS = 50_000;

export async function everyMinute(): Promise<Record<string, unknown>> {
  const started = Date.now();
  const report: Record<string, unknown> = {};
  const delivery = { delivered: 0, retrying: 0, gaveUp: 0 };
  while (Date.now() - started < BUDGET_MS) {
    const batch = await drainDeliveryQueue(50);
    delivery.delivered += batch.delivered;
    delivery.retrying += batch.retrying;
    delivery.gaveUp += batch.gaveUp;
    if (batch.delivered + batch.retrying + batch.gaveUp < 50) break;
  }
  report.delivery = delivery;
  report.published_announcements = await publishDueAnnouncements();
  // Billing (Django ran these every 15 minutes; each step is idempotent and cheap when nothing is due).
  report.orders_expired = await expireStaleOrders();
  report.subscriptions_changed = await syncSubscriptions();
  report.reminders_sent = await sendRenewalReminders();
  report.expired_interests = await expireStaleInterests();
  report.lifted_moderation_actions = await liftExpired();
  report.purged_rate_limits = await purgeExpiredLimits();
  report.purged_nonces = (await pool.query("DELETE FROM api_nonces WHERE expires_at < now()")).rowCount ?? 0;
  return report;
}

/** Once a day (any time): retention purges. Each one is a no-op while its setting is 0 (D-12). */
export async function daily(): Promise<Record<string, unknown>> {
  return { purged_verification_cases: await purgeDecidedDocuments(), retention: await runRetention(), saved_search_alerts: await notifySavedSearches() };
}

const JOBS: Record<string, () => Promise<Record<string, unknown>>> = { "every-minute": everyMinute, daily };

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/").split("/").pop()!);
if (isMain) {
  const name = process.argv[2] ?? "";
  const job = JOBS[name];
  if (!job) {
    console.error(`Usage: node dist/jobs.js <${Object.keys(JOBS).join("|")}>`);
    process.exit(2);
  }
  try {
    // Counts only: never personal data.
    console.log(JSON.stringify({ job: name, at: new Date().toISOString(), ...(await job()) }));
  } catch (error) {
    console.error(JSON.stringify({ job: name, error: error instanceof Error ? error.constructor.name : "Error" }));
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
