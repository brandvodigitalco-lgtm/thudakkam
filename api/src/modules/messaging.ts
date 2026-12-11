/**
 * Candidate messaging API (/api/v1/candidate/conversations/...). Port of
 * backend/messaging/views.py. Candidates only: guardians and brokers have no participant row.
 * Every call re-checks eligibility; foreign or unknown conversation ids answer 404.
 */
import type { FastifyInstance } from "fastify";

import { route } from "../app.js";
import { ValidationError } from "../core/errors.js";
import type { Language } from "../core/i18n.js";
import { pageList } from "./discovery.js";
import { boolean, choice, isUuid, parse, string } from "../core/validate.js";
import { cardsAt } from "../matchmaking/cards.js";
import { block } from "../matchmaking/services.js";
import { audit } from "../core/audit.js";
import { pool } from "../db/pool.js";
import {
  bodyOf,
  conversationsFor,
  history,
  listSummaries,
  markRead,
  memberConversation,
  otherId,
  requireAccess,
  send,
  type ConversationRow,
  type MessageRow,
} from "../messaging/conversations.js";
import { createReport, REPORT_CATEGORIES } from "../moderation/reports.js";
import { me } from "./discovery.js";

function messageData(m: MessageRow, viewerId: string) {
  const mine = m.sender_profile_id === viewerId;
  return {
    id: m.id,
    mine,
    body: bodyOf(m),
    created_at: m.created_at,
    // Shown for the viewer's own messages only; there is no delivery receipt, only "read".
    read: Boolean(mine && m.read),
  };
}

async function conversationRows(convs: ConversationRow[], viewerId: string, lang: Language) {
  const cards = await cardsAt(convs.map((c) => ({ id: otherId(c, viewerId), level: "after_mutual" as const })), lang);
  const summaries = await listSummaries(convs.map((c) => c.id), viewerId);
  return convs.map((c, n) => {
    const { last, unread } = summaries.get(c.id)!;
    return {
      id: c.id,
      profile: cards[n],
      since: c.created_at,
      last_message_at: c.last_message_at,
      last_message: last ? { mine: last.sender_profile_id === viewerId, preview: [...bodyOf(last)].slice(0, 120).join(""), created_at: last.created_at } : null,
      unread,
    };
  });
}

function sendBody(body: unknown): { body: string; client_id?: string } {
  const values = parse({ body: string({ max: 4000, allowBlank: true, trim: false }) }, body);
  const input = (body ?? {}) as Record<string, unknown>;
  const clientId = input.client_id;
  if (clientId !== undefined) {
    if (clientId === null) throw new ValidationError({ client_id: ["This field may not be null."] });
    if (!isUuid(clientId)) throw new ValidationError({ client_id: ["Must be a valid UUID."] });
    return { body: values.body, client_id: clientId.toLowerCase() };
  }
  return { body: values.body };
}

export function registerMessaging(app: FastifyInstance): void {
  route(app, "GET", "candidate/conversations/", "required", async (request) => {
    const viewer = await me(request);
    const convs = await conversationsFor(viewer.id);
    return pageList(request, convs, (page) => conversationRows(page, viewer.id, request.lang));
  });

  route(app, "GET", "candidate/conversations/:conversationId/", "required", async (request) => {
    const viewer = await me(request);
    const conv = await requireAccess(viewer.id, (request.params as { conversationId: string }).conversationId);
    return { data: (await conversationRows([conv], viewer.id, request.lang))[0] };
  });

  route(app, "GET", "candidate/conversations/:conversationId/messages/", "required", async (request) => {
    const viewer = await me(request);
    const before = (request.query as Record<string, string | undefined>).before || undefined;
    const { rows, hasMore } = await history(viewer.id, (request.params as { conversationId: string }).conversationId, before);
    const items = rows.map((m) => messageData(m, viewer.id));
    return { data: items, meta: { has_more: hasMore, next_before: hasMore ? items[items.length - 1]!.id : null } };
  });

  route(app, "POST", "candidate/conversations/:conversationId/messages/", "required", async (request) => {
    const viewer = await me(request);
    const input = sendBody(request.body);
    const { message, created } = await send(viewer.id, (request.params as { conversationId: string }).conversationId, input.body, input.client_id);
    return { data: messageData(message, viewer.id), status: created ? 201 : 200 };
  });

  route(app, "POST", "candidate/conversations/:conversationId/read/", "required", async (request) => {
    const viewer = await me(request);
    await markRead(viewer.id, viewer.owner_user_id, (request.params as { conversationId: string }).conversationId);
    return { data: null };
  });

  // Report the other member through moderation reports, optionally blocking in the same step.
  // Works on locked conversations too. The other member is never told who reported them.
  route(app, "POST", "candidate/conversations/:conversationId/report/", "required", async (request) => {
    const viewer = await me(request);
    const input = parse(
      { category: choice(REPORT_CATEGORIES), description: string({ max: 2000 }), block: boolean({ default: false }) },
      request.body,
    );
    const conv = await memberConversation(viewer.id, (request.params as { conversationId: string }).conversationId);
    const other = otherId(conv, viewer.id);
    const owner = (await pool.query<{ owner_user_id: string | null }>("SELECT owner_user_id FROM candidate_profiles WHERE id = $1", [other])).rows[0]?.owner_user_id ?? null;
    await createReport(request.user!.id, { category: input.category, description: input.description, userId: owner, contentRef: `conversation:${conv.id}` }, request);
    if (input.block) await blockConversation(viewer.id, conv, request.user!.id, request);
    return { data: { blocked: input.block }, status: 201 };
  });

  route(app, "POST", "candidate/conversations/:conversationId/block/", "required", async (request) => {
    const viewer = await me(request);
    const conv = await memberConversation(viewer.id, (request.params as { conversationId: string }).conversationId);
    await blockConversation(viewer.id, conv, request.user!.id, request);
    return { data: { blocked: true } };
  });
}

async function blockConversation(viewerId: string, conv: ConversationRow, actorId: string, request: Parameters<typeof block>[3]) {
  await block(viewerId, otherId(conv, viewerId), actorId, request);
  await audit(pool, "conversation.locked_by_block", { actorId, actorRole: "candidate", targetType: "messaging.conversation", targetId: conv.id }, request);
}
