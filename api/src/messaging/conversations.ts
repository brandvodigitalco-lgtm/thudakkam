/**
 * Messaging rules (port of backend/messaging/services.py). Private communication between
 * candidates is permitted only after mutual interest acceptance.
 *
 * Every read and every send calls `requireAccess`, which re-checks from the database:
 * - the caller's own candidate profile is a participant (otherwise 404, so ids reveal nothing);
 * - the messaging feature is on;
 * - the conversation and its mutual connection are still active;
 * - both members' accounts are active;
 * - neither member has blocked the other.
 * Guardians and brokers never pass the first check: they have no participant row. No plan or
 * entitlement is consulted, so payment cannot open a conversation the rules do not allow.
 *
 * Message text is encrypted at rest (Fernet, FIELD_ENCRYPTION_KEY, readable by the Django code)
 * and never written to logs, audit entries or notifications.
 */
import { randomUUID } from "node:crypto";

import { config } from "../config.js";
import { AppError, forbidden, notFound } from "../core/errors.js";
import { fernetDecrypt, fernetEncrypt } from "../core/fernet.js";
import { requireFeature } from "../core/features.js";
import { hit } from "../core/rateLimit.js";
import { getSetting } from "../core/settings.js";
import { isUuid } from "../core/validate.js";
import { one, pool, query, transaction, type Db } from "../db/pool.js";
import { notify } from "../notifications/notify.js";

export const PAGE_SIZE = 30;
const UNAVAILABLE = "This conversation is no longer available.";
// C0 control characters other than tab and newline, DEL, and bidi overrides that can disguise text.
const FORBIDDEN = /[\x00-\x08\x0b-\x1f\x7f‪-‮⁦-⁩]/;

export interface ConversationRow {
  id: string;
  status: string;
  created_at: Date;
  last_message_at: Date | null;
  connection_id: string;
  connection_status: string;
  profile_a_id: string;
  profile_b_id: string;
}

export interface MessageRow {
  id: string;
  sender_profile_id: string;
  body_encrypted: string;
  created_at: Date;
  conversation_id: string;
  /** History only: the viewer sent it and the other member has read up to it. */
  read?: boolean;
}

const CONVERSATION_SELECT = `SELECT c.id, c.status, c.created_at, c.last_message_at, c.connection_id,
       mc.status AS connection_status, mc.profile_a_id, mc.profile_b_id
  FROM conversations c JOIN match_connections mc ON mc.id = c.connection_id`;

export const otherId = (conv: ConversationRow, profileId: string) => (conv.profile_a_id === profileId ? conv.profile_b_id : conv.profile_a_id);

export const encryptBody = (text: string) => fernetEncrypt(config.fieldEncryptionKey, text);
export const bodyOf = (m: MessageRow) => fernetDecrypt(config.fieldEncryptionKey, m.body_encrypted);

// ------------------------------------------------------------------ conversations

/** Called when a mutual connection is created (and lazily for older connections). */
export async function openForConnection(db: Db, connectionId: string): Promise<string> {
  const created = await one<{ id: string }>(
    db,
    `INSERT INTO conversations (id, created_at, updated_at, status, last_message_at, locked_at, connection_id)
     VALUES ($1, now(), now(), 'active', NULL, NULL, $2) ON CONFLICT (connection_id) DO NOTHING RETURNING id`,
    [randomUUID(), connectionId],
  );
  if (!created) return (await one<{ id: string }>(db, "SELECT id FROM conversations WHERE connection_id = $1", [connectionId]))!.id;
  await query(
    db,
    `INSERT INTO conversation_participants (id, created_at, updated_at, last_read_at, conversation_id, profile_id)
     SELECT gen_random_uuid(), now(), now(), NULL, $1, p FROM match_connections mc, unnest(ARRAY[mc.profile_a_id, mc.profile_b_id]) AS p
      WHERE mc.id = $2
     ON CONFLICT (conversation_id, profile_id) DO NOTHING`,
    [created.id, connectionId],
  );
  return created.id;
}

/** Lock every active conversation between two profiles (messaging ends at once). */
export async function lockForPair(db: Db, a: string, b: string): Promise<void> {
  const [lo, hi] = [a, b].sort();
  await query(
    db,
    `UPDATE conversations SET status = 'locked', locked_at = now(), updated_at = now()
      WHERE status = 'active' AND connection_id IN (SELECT id FROM match_connections WHERE profile_a_id = $1 AND profile_b_id = $2)`,
    [lo, hi],
  );
}

async function ensureConversations(profileId: string): Promise<void> {
  const missing = await query<{ id: string }>(
    pool,
    `SELECT mc.id FROM match_connections mc LEFT JOIN conversations c ON c.connection_id = mc.id
      WHERE mc.status = 'active' AND (mc.profile_a_id = $1 OR mc.profile_b_id = $1) AND c.id IS NULL`,
    [profileId],
  );
  for (const m of missing) await openForConnection(pool, m.id);
}

/**
 * The rules for many conversations at once: active conversation and connection, both owners
 * active, no block either way. Returns the ids that pass.
 */
export async function eligibleIds(convs: ConversationRow[], profileId: string): Promise<Set<string>> {
  const candidates = convs.filter((c) => c.status === "active" && c.connection_status === "active");
  if (!candidates.length) return new Set();
  const others = candidates.map((c) => otherId(c, profileId));
  const ok = await query<{ id: string }>(
    pool,
    `SELECT p.id FROM candidate_profiles p JOIN users u ON u.id = p.owner_user_id
      WHERE p.id = ANY($1::uuid[]) AND u.status = 'active'
        AND EXISTS (SELECT 1 FROM candidate_profiles me JOIN users mu ON mu.id = me.owner_user_id WHERE me.id = $2 AND mu.status = 'active')
        AND NOT EXISTS (SELECT 1 FROM blocked_users b WHERE (b.blocker_id = $2 AND b.blocked_id = p.id) OR (b.blocker_id = p.id AND b.blocked_id = $2))`,
    [others, profileId],
  );
  const allowed = new Set(ok.map((r) => r.id));
  return new Set(candidates.filter((c) => allowed.has(otherId(c, profileId))).map((c) => c.id));
}

export async function eligible(conv: ConversationRow, profileId: string): Promise<boolean> {
  return (await eligibleIds([conv], profileId)).has(conv.id);
}

/** The conversation only if the caller's own profile is a participant; otherwise 404. */
export async function memberConversation(profileId: string, conversationId: string): Promise<ConversationRow> {
  if (!isUuid(conversationId)) throw notFound();
  const conv = await one<ConversationRow>(
    pool,
    `${CONVERSATION_SELECT} WHERE c.id = $1 AND EXISTS (SELECT 1 FROM conversation_participants cp WHERE cp.conversation_id = c.id AND cp.profile_id = $2)`,
    [conversationId, profileId],
  );
  if (!conv) throw notFound();
  return conv;
}

export async function requireAccess(profileId: string, conversationId: string): Promise<ConversationRow> {
  await requireFeature("messaging");
  const conv = await memberConversation(profileId, conversationId);
  if (!(await eligible(conv, profileId))) {
    if (conv.status === "active" && conv.connection_status !== "active") {
      await query(pool, "UPDATE conversations SET status = 'locked', locked_at = now(), updated_at = now() WHERE id = $1", [conv.id]);
    }
    throw forbidden(UNAVAILABLE, "conversation_unavailable");
  }
  return conv;
}

/**
 * Only conversations the member may use right now; locked or ineligible ones are left out, so the
 * list never reveals another member's status.
 */
export async function conversationsFor(profileId: string): Promise<ConversationRow[]> {
  await requireFeature("messaging");
  await ensureConversations(profileId);
  const convs = await query<ConversationRow>(
    pool,
    `${CONVERSATION_SELECT}
      WHERE c.status = 'active' AND mc.status = 'active'
        AND EXISTS (SELECT 1 FROM conversation_participants cp WHERE cp.conversation_id = c.id AND cp.profile_id = $1)
      ORDER BY c.last_message_at DESC NULLS LAST, c.created_at DESC, c.id`,
    [profileId],
  );
  const allowed = await eligibleIds(convs, profileId);
  return convs.filter((c) => allowed.has(c.id));
}

/** Conversation rows for given connections (connection id -> conversation), opening missing ones. */
export async function conversationsForConnections(connectionIds: string[]): Promise<Map<string, ConversationRow>> {
  for (const id of connectionIds) await openForConnection(pool, id);
  const rows = await query<ConversationRow>(pool, `${CONVERSATION_SELECT} WHERE c.connection_id = ANY($1::uuid[])`, [connectionIds]);
  return new Map(rows.map((r) => [r.connection_id, r]));
}

/** Last message and unread count for many conversations, in two queries. */
export async function listSummaries(convIds: string[], profileId: string): Promise<Map<string, { last: MessageRow | null; unread: number }>> {
  const result = new Map<string, { last: MessageRow | null; unread: number }>();
  if (!convIds.length) return result;
  const last = await query<MessageRow>(
    pool,
    `SELECT DISTINCT ON (conversation_id) id, sender_profile_id, body_encrypted, created_at, conversation_id
       FROM messages WHERE conversation_id = ANY($1::uuid[]) ORDER BY conversation_id, created_at DESC, id DESC`,
    [convIds],
  );
  const unread = await query<{ conversation_id: string; n: number }>(
    pool,
    `SELECT cp.conversation_id, count(m.id)::int AS n FROM conversation_participants cp
       LEFT JOIN messages m ON m.conversation_id = cp.conversation_id AND m.sender_profile_id <> $2
                           AND (cp.last_read_at IS NULL OR m.created_at > cp.last_read_at)
      WHERE cp.conversation_id = ANY($1::uuid[]) AND cp.profile_id = $2
      GROUP BY cp.conversation_id`,
    [convIds, profileId],
  );
  const lastBy = new Map(last.map((m) => [m.conversation_id, m]));
  const unreadBy = new Map(unread.map((u) => [u.conversation_id, u.n]));
  for (const id of convIds) result.set(id, { last: lastBy.get(id) ?? null, unread: unreadBy.get(id) ?? 0 });
  return result;
}

async function lastReadAt(convId: string, profileId: string): Promise<Date | null> {
  return (await one<{ last_read_at: Date | null }>(pool, "SELECT last_read_at FROM conversation_participants WHERE conversation_id = $1 AND profile_id = $2", [convId, profileId]))
    ?.last_read_at ?? null;
}

// ------------------------------------------------------------------ messages

export async function cleanBody(raw: unknown): Promise<string> {
  if (typeof raw !== "string") throw new AppError("Write a message.", "message_required");
  const text = raw.replace(/\r\n/g, "\n").trim();
  if (!text) throw new AppError("Write a message.", "message_required");
  const limit = await getSetting("messaging.max_length");
  // Python's len() counts code points, not UTF-16 units.
  if ([...text].length > limit) throw new AppError("Messages can be up to {limit} characters.", "message_too_long", 400, {}, { limit });
  if (FORBIDDEN.test(text)) throw new AppError("The message contains characters that cannot be sent.", "message_invalid");
  return text;
}

async function throttle(profileId: string): Promise<void> {
  await hit(`msg:${profileId}`, await getSetting("messaging.messages_per_minute"), 60, {
    message: "You are sending messages too quickly. Please wait a moment.",
    code: "rate_limited",
  });
  const today = await one<{ n: number }>(pool, "SELECT count(*)::int AS n FROM messages WHERE sender_profile_id = $1 AND created_at >= now() - interval '1 day'", [profileId]);
  if (today!.n >= (await getSetting("messaging.messages_per_day"))) {
    throw new AppError("You have reached today's message limit. Try again tomorrow.", "message_limit", 429);
  }
}

async function notifyRecipient(conv: ConversationRow, senderId: string): Promise<void> {
  const recipientId = otherId(conv, senderId);
  const people = await query<{ id: string; display_name: string; owner_user_id: string | null }>(
    pool,
    "SELECT id, display_name, owner_user_id FROM candidate_profiles WHERE id = ANY($1::uuid[])",
    [[senderId, recipientId]],
  );
  const recipient = people.find((p) => p.id === recipientId);
  const sender = people.find((p) => p.id === senderId)!;
  if (!recipient?.owner_user_id) return;
  const read = await lastReadAt(conv.id, recipientId);
  // One notification per unread batch: the key changes only after the recipient reads.
  const marker = read ? read.toISOString().replace(/\D/g, "") : "never";
  await notify(pool, recipient.owner_user_id, "message.received", "message.received.title", "message.received.body", {
    params: { name: sender.display_name },
    data: { path: `/candidate/messages/${conv.id}`, conversation_id: conv.id },
    dedupeKey: `message:${conv.id}:${marker}`,
  });
}

const MESSAGE_COLUMNS = "id, sender_profile_id, body_encrypted, created_at, conversation_id";
const invalidRequest = (code: string) => new AppError("Invalid request.", code);

/** Returns the message and whether it was created. A repeated `clientId` returns the original. */
export async function send(profileId: string, conversationId: string, raw: unknown, clientId?: string): Promise<{ message: MessageRow; created: boolean }> {
  const conv = await requireAccess(profileId, conversationId);
  const byClientId = async () => one<MessageRow>(pool, `SELECT ${MESSAGE_COLUMNS} FROM messages WHERE sender_profile_id = $1 AND client_id = $2`, [profileId, clientId]);
  if (clientId) {
    const existing = await byClientId();
    if (existing) {
      if (existing.conversation_id !== conv.id) throw invalidRequest("invalid_client_id");
      return { message: existing, created: false };
    }
  }
  const body = await cleanBody(raw);
  await throttle(profileId);
  try {
    const message = await transaction(async (db) => {
      const row = (await one<MessageRow>(
        db,
        `INSERT INTO messages (id, created_at, updated_at, body_encrypted, client_id, conversation_id, sender_profile_id)
         VALUES ($1, clock_timestamp(), clock_timestamp(), $2, $3, $4, $5) RETURNING ${MESSAGE_COLUMNS}`,
        [randomUUID(), encryptBody(body), clientId ?? null, conv.id, profileId],
      ))!;
      // Timestamps are copied in SQL: JavaScript dates would drop the microseconds.
      const created = "(SELECT created_at FROM messages WHERE id = $2)";
      await query(db, `UPDATE conversations SET last_message_at = ${created}, updated_at = now() WHERE id = $1`, [conv.id, row.id]);
      await query(db, `UPDATE conversation_participants SET last_read_at = ${created}, updated_at = now() WHERE conversation_id = $1 AND profile_id = $3`, [
        conv.id,
        row.id,
        profileId,
      ]);
      return row;
    });
    await notifyRecipient(conv, profileId);
    return { message, created: true };
  } catch (error) {
    if ((error as { code?: string }).code === "23505" && clientId) {
      const existing = await byClientId();
      if (existing && existing.conversation_id === conv.id) return { message: existing, created: false };
      throw invalidRequest("invalid_client_id");
    }
    throw error;
  }
}

/** Newest first, PAGE_SIZE at a time; `before` is a message id from the previous page. */
export async function history(profileId: string, conversationId: string, before?: string): Promise<{ conv: ConversationRow; rows: MessageRow[]; hasMore: boolean }> {
  const conv = await requireAccess(profileId, conversationId);
  const params: unknown[] = [conv.id, profileId, otherId(conv, profileId)];
  let where = "conversation_id = $1";
  if (before) {
    const anchor = isUuid(before) ? await one(pool, "SELECT 1 FROM messages WHERE id = $1 AND conversation_id = $2", [before, conv.id]) : undefined;
    if (!anchor) throw invalidRequest("invalid_cursor");
    params.push(before);
    // Compared in SQL so microsecond timestamps are not rounded.
    where += " AND (created_at, id) < (SELECT created_at, id FROM messages WHERE id = $4)";
  }
  const rows = await query<MessageRow>(
    pool,
    `SELECT ${MESSAGE_COLUMNS},
            (sender_profile_id = $2 AND COALESCE(created_at <= (SELECT last_read_at FROM conversation_participants WHERE conversation_id = $1 AND profile_id = $3), false)) AS read
       FROM messages WHERE ${where} ORDER BY created_at DESC, id DESC LIMIT ${PAGE_SIZE + 1}`,
    params,
  );
  return { conv, rows: rows.slice(0, PAGE_SIZE), hasMore: rows.length > PAGE_SIZE };
}

export async function markRead(profileId: string, ownerUserId: string | null, conversationId: string): Promise<void> {
  const conv = await requireAccess(profileId, conversationId);
  await transaction(async (db) => {
    await query(db, "UPDATE conversation_participants SET last_read_at = clock_timestamp(), updated_at = now() WHERE conversation_id = $1 AND profile_id = $2", [
      conv.id,
      profileId,
    ]);
    if (ownerUserId) {
      await query(
        db,
        "UPDATE notifications SET read_at = now(), updated_at = now() WHERE user_id = $1 AND type = 'message.received' AND data->>'conversation_id' = $2 AND read_at IS NULL",
        [ownerUserId, conv.id],
      );
    }
  });
}
