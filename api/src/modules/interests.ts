/**
 * Interests and mutual connections (/api/v1/candidate/interests/, /candidate/connections/).
 * Port of the matching views in backend/matchmaking/views.py. Accepting or declining an interest
 * exists only here, for the receiving candidate.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";

import { route } from "../app.js";
import type { Language } from "../core/i18n.js";
import { notFound } from "../core/errors.js";
import { featureEnabled } from "../core/features.js";
import { paginate } from "../core/pagination.js";
import { isUuid } from "../core/validate.js";
import { one, pool, query } from "../db/pool.js";
import { cardsAt, Relations } from "../matchmaking/cards.js";
import type { Subject } from "../matchmaking/eligibility.js";
import {
  approvePrepared,
  discardPrepared,
  endConnection,
  expireStaleInterests,
  interestById,
  respond,
  sendInterest,
  withdraw,
  type InterestRow,
} from "../matchmaking/interests.js";
import { conversationsForConnections, eligibleIds } from "../messaging/conversations.js";
import { me, targetBody, visibleTarget } from "./discovery.js";

/** `viewer` is the candidate profile from whose point of view the interests are shown. */
export async function interestRows(viewer: Subject, interests: InterestRow[], lang: Language): Promise<Record<string, unknown>[]> {
  const others = interests.map((i) => (i.from_profile_id === viewer.id ? i.to_profile_id : i.from_profile_id));
  const rel = await Relations.load(viewer.id, others);
  const cards = await cardsAt(others.map((id) => ({ id, level: rel.level(id), photo: rel.photo(id) })), lang);
  return interests.map((i, n) => {
    const outgoing = i.from_profile_id === viewer.id;
    return {
      id: i.id,
      direction: outgoing ? "sent" : "received",
      status: i.status,
      source: i.source,
      prepared_by_family: outgoing && i.initiated_by_id !== viewer.owner_user_id,
      profile: cards[n],
      sent_at: i.sent_at,
      responded_at: i.responded_at,
      expires_at: i.expires_at,
      created_at: i.created_at,
    };
  });
}

const ACTIONS: Record<string, "recipient" | "sender"> = {
  accept: "recipient",
  decline: "recipient",
  withdraw: "sender",
  approve: "sender",
  discard: "sender",
};

/** The interest if the viewer is on the asked side; interests a guardian prepared stay hidden from the recipient. */
async function interestFor(viewer: Subject, interestId: string, side: "recipient" | "sender"): Promise<InterestRow> {
  if (!isUuid(interestId)) throw notFound();
  const interest = await interestById(pool, interestId);
  if (!interest) throw notFound();
  const mine = side === "sender" ? interest.from_profile_id === viewer.id : interest.to_profile_id === viewer.id;
  if (!mine || (side === "recipient" && ["awaiting_candidate", "discarded"].includes(interest.status))) throw notFound();
  return interest;
}

function boxFilter(box: string | undefined): string {
  switch (box) {
    case "received":
      return "to_profile_id = $1 AND status NOT IN ('awaiting_candidate', 'discarded')";
    case "sent":
      return "from_profile_id = $1";
    case "awaiting":
      return "from_profile_id = $1 AND status = 'awaiting_candidate'";
    default:
      // Interests a guardian prepared are never shown to the other side until approved.
      return "(from_profile_id = $1 OR (to_profile_id = $1 AND status NOT IN ('awaiting_candidate', 'discarded')))";
  }
}

async function connectionRows(viewer: Subject, connections: { id: string; created_at: Date; profile_a_id: string; profile_b_id: string }[], request: FastifyRequest) {
  const others = connections.map((c) => (c.profile_a_id === viewer.id ? c.profile_b_id : c.profile_a_id));
  const cards = await cardsAt(others.map((id) => ({ id, level: "after_mutual" as const })), request.lang);
  const messagingOn = await featureEnabled("messaging");
  const convs = await conversationsForConnections(connections.map((c) => c.id));
  const usable = await eligibleIds([...convs.values()], viewer.id);
  return connections.map((c, n) => {
    const conv = convs.get(c.id)!;
    return {
      id: c.id,
      since: c.created_at,
      chat_available: messagingOn && usable.has(conv.id),
      conversation_id: conv.id,
      profile: cards[n],
    };
  });
}

export function registerInterests(app: FastifyInstance): void {
  route(app, "GET", "candidate/interests/", "required", async (request) => {
    const viewer = await me(request);
    await expireStaleInterests();
    const where = boxFilter((request.query as Record<string, string | undefined>).box);
    return paginate(
      request,
      async () => (await one<{ n: number }>(pool, `SELECT count(*)::int AS n FROM interest_requests WHERE ${where}`, [viewer.id]))!.n,
      async (limit, offset) => {
        const rows = await query<InterestRow>(
          pool,
          `SELECT id, from_profile_id, to_profile_id, initiated_by_id, approved_by_id, source, status, sent_at, responded_at, expires_at, created_at
             FROM interest_requests WHERE ${where} ORDER BY created_at DESC, id LIMIT $2 OFFSET $3`,
          [viewer.id, limit, offset],
        );
        return interestRows(viewer, rows, request.lang);
      },
    );
  });

  route(app, "POST", "candidate/interests/", "required", async (request) => {
    const viewer = await me(request);
    const body = targetBody(request.body);
    const target = await visibleTarget(viewer, body.profile_id);
    const interest = await sendInterest(viewer, target, request.user!.id, request);
    return { data: (await interestRows(viewer, [interest], request.lang))[0], status: 201 };
  });

  route(app, "POST", "candidate/interests/:interestId/:action/", "required", async (request) => {
    const { interestId, action } = request.params as { interestId: string; action: string };
    const side = ACTIONS[action];
    if (!side || !Object.prototype.hasOwnProperty.call(ACTIONS, action)) throw notFound();
    const viewer = await me(request);
    const interest = await interestFor(viewer, interestId, side);
    const actor = request.user!.id;
    if (action === "accept" || action === "decline") await respond(interest.id, actor, action === "accept", request);
    else if (action === "withdraw") await withdraw(interest.id, actor, request);
    else if (action === "approve") await approvePrepared(interest.id, actor, request);
    else await discardPrepared(interest.id, actor, request);
    const fresh = (await interestById(pool, interest.id))!;
    return { data: (await interestRows(viewer, [fresh], request.lang))[0] };
  });

  route(app, "GET", "candidate/connections/", "required", async (request) => {
    const viewer = await me(request);
    const where = "(profile_a_id = $1 OR profile_b_id = $1) AND status = 'active'";
    return paginate(
      request,
      async () => (await one<{ n: number }>(pool, `SELECT count(*)::int AS n FROM match_connections WHERE ${where}`, [viewer.id]))!.n,
      async (limit, offset) => {
        const rows = await query<{ id: string; created_at: Date; profile_a_id: string; profile_b_id: string }>(
          pool,
          `SELECT id, created_at, profile_a_id, profile_b_id FROM match_connections WHERE ${where} ORDER BY created_at DESC, id LIMIT $2 OFFSET $3`,
          [viewer.id, limit, offset],
        );
        return connectionRows(viewer, rows, request);
      },
    );
  });

  route(app, "POST", "candidate/connections/:connectionId/end/", "required", async (request) => {
    const viewer = await me(request);
    const { connectionId } = request.params as { connectionId: string };
    if (!isUuid(connectionId)) throw notFound();
    await endConnection(connectionId, viewer.id, request.user!.id, request);
    return { data: { id: connectionId, status: "ended" }, message: "The connection has ended." };
  });
}
