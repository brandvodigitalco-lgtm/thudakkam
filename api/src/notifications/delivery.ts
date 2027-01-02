/**
 * Email, SMS and push delivery (port of backend/notifications/tasks.py without Celery).
 *
 * `notify` writes each notification and an api_delivery_queue row in one transaction. This module
 * drains the queue: the API process does it every few seconds and a Hostinger cron job does it
 * every minute (`node dist/jobs.js deliver-notifications`), so delivery also survives restarts.
 *
 * Each channel is claimed before sending with a notification_delivery_attempts row in status
 * `sending`; the one_send_per_channel unique index allows one live attempt per notification and
 * channel, so two runs can never send the same notification twice. Failed channels are retried
 * with backoff (5 retries, like the Celery task); channels that succeeded are not repeated. Only
 * the error class name is recorded, never message content, addresses or provider responses.
 */
import { randomUUID } from "node:crypto";

import { config, isProduction, smsConfigured } from "../config.js";
import type { Language } from "../core/i18n.js";
import { getSetting } from "../core/settings.js";
import { one, pool, query } from "../db/pool.js";
import type { Channel } from "./categories.js";
import { channelEnabled } from "./notify.js";
import { sendEmail, sendSms } from "./providers.js";
import { render } from "./templates.js";

const OUTBOUND: Channel[] = ["push", "email", "sms"];
const DONE = ["sending", "sent", "delivered", "simulated"];
export const MAX_RETRIES = 5;

/** Whether the platform can use a channel at all (admin switch + a configured provider). */
export async function channelAvailable(channel: Channel): Promise<boolean> {
  if (channel === "in_app") return true;
  if (channel === "email") return (await getSetting("notifications.email_enabled")) && (Boolean(config.email.host) || !isProduction);
  if (channel === "sms") return (await getSetting("notifications.sms_enabled")) && smsConfigured();
  return (await getSetting("notifications.push_enabled")) && Boolean(config.pushProvider);
}

const emailSimulated = () => !config.email.host;
const smsSimulated = () => config.smsProvider === "console";
const pushSimulated = () => config.pushProvider === "noop";

async function sendPush(_token: string, _title: string, _body: string, _data: unknown): Promise<string> {
  if (config.pushProvider === "noop") return "";
  throw new Error(`Push provider "${config.pushProvider}" is not available`);
}

interface Target {
  id: string;
  type: string;
  title_key: string;
  body_key: string;
  params: Record<string, unknown>;
  data: Record<string, unknown>;
  user_id: string;
  email: string | null;
  phone: string | null;
  preferred_language: string;
}

async function recordSkip(notificationId: string, channel: Channel, reason: string): Promise<void> {
  await query(
    pool,
    `INSERT INTO notification_delivery_attempts (id, created_at, updated_at, channel, provider, status, error_code, provider_ref, attempt, finished_at, notification_id)
     SELECT $1, now(), now(), $2::varchar, '', 'skipped', $3, '', 0, now(), $4::uuid
      WHERE NOT EXISTS (SELECT 1 FROM notification_delivery_attempts WHERE notification_id = $4::uuid AND channel = $2::varchar)`,
    [randomUUID(), channel, reason, notificationId],
  );
}

/** Claim a channel; undefined when an earlier run already sent (or is sending) it. */
async function claim(notificationId: string, channel: Channel, provider: string, attempt: number): Promise<string | undefined> {
  const row = await one<{ id: string }>(
    pool,
    `INSERT INTO notification_delivery_attempts (id, created_at, updated_at, channel, provider, status, error_code, provider_ref, attempt, finished_at, notification_id)
     VALUES ($1, now(), now(), $2, $3, 'sending', '', '', $4, NULL, $5)
     ON CONFLICT DO NOTHING RETURNING id`,
    [randomUUID(), channel, provider.slice(0, 30), attempt, notificationId],
  );
  return row?.id;
}

async function finish(attemptId: string, status: string, errorCode = "", ref = ""): Promise<void> {
  await query(pool, "UPDATE notification_delivery_attempts SET status = $2, error_code = $3, provider_ref = $4, finished_at = now(), updated_at = now() WHERE id = $1", [
    attemptId,
    status,
    errorCode.slice(0, 60),
    ref.slice(0, 100),
  ]);
}

const errorName = (error: unknown) => (error instanceof Error ? error.constructor.name : "Error");

async function deliverChannel(n: Target, channel: Channel, title: string, body: string, attempt: number): Promise<"done" | "skipped" | "failed"> {
  if (await one(pool, "SELECT 1 FROM notification_delivery_attempts WHERE notification_id = $1 AND channel = $2 AND status = ANY($3::text[])", [n.id, channel, DONE])) {
    return "done";
  }
  if (!(await channelAvailable(channel))) return "skipped"; // switched off platform-wide: not recorded
  if (!(await channelEnabled(pool, n.user_id, n.type, channel))) {
    await recordSkip(n.id, channel, "preference_off");
    return "skipped";
  }
  let send: () => Promise<string>;
  let provider: string;
  let simulated: boolean;
  if (channel === "push") {
    const devices = await query<{ token: string }>(pool, "SELECT token FROM device_tokens WHERE user_id = $1 AND revoked_at IS NULL", [n.user_id]);
    if (!devices.length) {
      await recordSkip(n.id, channel, "no_device");
      return "skipped";
    }
    provider = config.pushProvider;
    simulated = pushSimulated();
    send = async () => {
      let ref = "";
      for (const d of devices) ref = (await sendPush(d.token, title, body, n.data)) || ref;
      return ref;
    };
  } else if (channel === "email") {
    if (!n.email) {
      await recordSkip(n.id, channel, "no_address");
      return "skipped";
    }
    provider = config.email.host ? "smtp" : "outbox";
    simulated = emailSimulated();
    send = async () => {
      await sendEmail(n.email!, title, body);
      return "";
    };
  } else {
    if (!n.phone) {
      await recordSkip(n.id, channel, "no_address");
      return "skipped";
    }
    provider = config.smsProvider;
    simulated = smsSimulated();
    send = async () => {
      await sendSms(n.phone!, `${title}. ${body}`, n.title_key);
      return "";
    };
  }
  const attemptId = await claim(n.id, channel, provider, attempt);
  if (!attemptId) return "done";
  try {
    const ref = await send();
    await finish(attemptId, simulated ? "simulated" : "sent", "", ref);
    return "done";
  } catch (error) {
    await finish(attemptId, "failed", errorName(error));
    return "failed";
  }
}

/** Deliver one notification on every outbound channel. Returns the channels that failed. */
export async function deliverNotification(notificationId: string, attempt = 1): Promise<Channel[]> {
  const n = await one<Target>(
    pool,
    `SELECT n.id, n.type, n.title_key, n.body_key, n.params, n.data, n.user_id, u.email, u.phone, u.preferred_language
       FROM notifications n JOIN users u ON u.id = n.user_id WHERE n.id = $1`,
    [notificationId],
  );
  if (!n || n.type === "announcement") return [];
  const lang: Language = n.preferred_language === "ml" ? "ml" : "en";
  const title = render(n.title_key, lang, n.params);
  const body = render(n.body_key, lang, n.params);
  const failed: Channel[] = [];
  for (const channel of OUTBOUND) {
    if ((await deliverChannel(n, channel, title, body, attempt)) === "failed") failed.push(channel);
  }
  const sent = (
    await query<{ channel: string }>(
      pool,
      "SELECT DISTINCT channel FROM notification_delivery_attempts WHERE notification_id = $1 AND status = ANY($2::text[]) ORDER BY channel",
      [n.id, DONE],
    )
  ).map((r) => r.channel);
  const lastFailure = failed.length
    ? await one<{ error_code: string }>(pool, "SELECT error_code FROM notification_delivery_attempts WHERE notification_id = $1 AND status = 'failed' ORDER BY created_at DESC LIMIT 1", [n.id])
    : undefined;
  await query(pool, "UPDATE notifications SET channels_sent = $2, failed_channels = $3, last_error_code = $4, updated_at = now() WHERE id = $1", [
    n.id,
    JSON.stringify(sent),
    JSON.stringify(failed),
    lastFailure?.error_code ?? "",
  ]);
  return failed;
}

/**
 * Process up to `limit` due queue rows. Rows are locked for two minutes while they are worked on,
 * so the API process and the cron job never send the same one at once.
 */
export async function drainDeliveryQueue(limit = 50): Promise<{ delivered: number; retrying: number; gaveUp: number }> {
  const claimed = await query<{ notification_id: string; attempts: number }>(
    pool,
    `UPDATE api_delivery_queue q SET locked_until = now() + interval '2 minutes'
      WHERE q.notification_id IN (
        SELECT notification_id FROM api_delivery_queue
         WHERE next_attempt_at <= now() AND (locked_until IS NULL OR locked_until < now())
         ORDER BY next_attempt_at LIMIT $1 FOR UPDATE SKIP LOCKED)
      RETURNING q.notification_id, q.attempts`,
    [limit],
  );
  const result = { delivered: 0, retrying: 0, gaveUp: 0 };
  for (const row of claimed) {
    let failed: Channel[];
    try {
      failed = await deliverNotification(row.notification_id, row.attempts + 1);
    } catch {
      failed = ["email"]; // unexpected error: retry the whole notification later
    }
    if (!failed.length) {
      await query(pool, "DELETE FROM api_delivery_queue WHERE notification_id = $1", [row.notification_id]);
      result.delivered++;
    } else if (row.attempts >= MAX_RETRIES) {
      await query(pool, "DELETE FROM api_delivery_queue WHERE notification_id = $1", [row.notification_id]);
      result.gaveUp++;
    } else {
      // Backoff like Celery's retry_backoff: 1, 2, 4, 8, 16 minutes.
      await query(
        pool,
        "UPDATE api_delivery_queue SET attempts = attempts + 1, next_attempt_at = now() + make_interval(mins => $2), locked_until = NULL WHERE notification_id = $1",
        [row.notification_id, 2 ** row.attempts],
      );
      result.retrying++;
    }
  }
  return result;
}
