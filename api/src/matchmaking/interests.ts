/**
 * Interests and mutual connections (port of backend/matchmaking/services.py).
 *
 * Candidate control:
 * - Only the receiving candidate can accept or decline an interest (`respond`).
 * - An interest prepared by a guardian is not delivered until the sending candidate approves it.
 * - A mutual connection exists only after both candidates approved; it opens a private
 *   conversation and never shares contact details (D-11 open).
 */
import { randomUUID } from "node:crypto";

import type { FastifyRequest } from "fastify";

import { audit } from "../core/audit.js";
import { AppError, conflict, forbidden, notFound } from "../core/errors.js";
import { requireFeature } from "../core/features.js";
import { getSetting } from "../core/settings.js";
import { one, pool, query, transaction, type Db } from "../db/pool.js";
import { openForConnection, lockForPair } from "../messaging/conversations.js";
import { isRestricted } from "../moderation/reports.js";
import { notify } from "../notifications/notify.js";
import { dailyInterestLimit, interestsSentLastDay } from "../subscriptions/entitlements.js";
import { ensureCanDiscover, isEligible, subjectById, type Subject } from "./eligibility.js";
import { unavailable } from "./services.js";

export const INTEREST_SOURCES = ["direct", "guardian_suggestion", "guardian_prepared", "broker_suggestion", "broker_submitted"] as const;
export type InterestSource = (typeof INTEREST_SOURCES)[number];

export interface InterestRow {
  id: string;
  from_profile_id: string;
  to_profile_id: string;
  initiated_by_id: string;
  approved_by_id: string | null;
  source: string;
  status: string;
  sent_at: Date | null;
  responded_at: Date | null;
  expires_at: Date | null;
  created_at: Date;
}

const INTEREST_COLUMNS = "id, from_profile_id, to_profile_id, initiated_by_id, approved_by_id, source, status, sent_at, responded_at, expires_at, created_at";

export async function interestById(db: Db, id: string, lock = false): Promise<InterestRow | undefined> {
  return one<InterestRow>(db, `SELECT ${INTEREST_COLUMNS} FROM interest_requests WHERE id = $1${lock ? " FOR UPDATE" : ""}`, [id]);
}

export async function expireStaleInterests(db: Db = pool): Promise<number> {
  const result = await db.query("UPDATE interest_requests SET status = 'expired', updated_at = now() WHERE status = 'sent' AND expires_at < now()");
  return result.rowCount ?? 0;
}

export async function activeConnection(db: Db, a: string, b: string): Promise<{ id: string } | undefined> {
  const [lo, hi] = [a, b].sort();
  return one<{ id: string }>(db, "SELECT id FROM match_connections WHERE profile_a_id = $1 AND profile_b_id = $2 AND status = 'active'", [lo, hi]);
}

const interestReceived = () => conflict("This member has already sent you an interest. Respond to it instead.", "interest_received");
const interestExists = () => conflict("An interest to this member is already open.", "interest_exists");

async function displayName(db: Db, profileId: string): Promise<{ name: string; owner: string | null }> {
  const row = (await one<{ display_name: string; owner_user_id: string | null }>(db, "SELECT display_name, owner_user_id FROM candidate_profiles WHERE id = $1", [
    profileId,
  ]))!;
  return { name: row.display_name, owner: row.owner_user_id };
}

async function checkCanSend(from: Subject, toId: string): Promise<void> {
  await requireFeature("interests");
  await ensureCanDiscover(from);
  if (from.owner_user_id && (await isRestricted(from.owner_user_id, "restrict_interests"))) {
    throw forbidden("Sending interests is paused on this account. Contact support for help.", "interests_restricted");
  }
  if (!(await isEligible(from, toId))) throw unavailable();
  const privacy = await one<{ interest_permission: string }>(pool, "SELECT interest_permission FROM profile_privacy_settings WHERE profile_id = $1", [toId]);
  if (privacy?.interest_permission === "nobody") throw forbidden("This member is not accepting interests right now.", "interests_closed");
  if (await activeConnection(pool, from.id, toId)) throw conflict("You are already connected with this member.", "already_connected");
  if (await one(pool, "SELECT 1 FROM interest_requests WHERE from_profile_id = $1 AND to_profile_id = $2 AND status = 'sent'", [toId, from.id])) {
    throw interestReceived();
  }
  if (await one(pool, "SELECT 1 FROM interest_requests WHERE from_profile_id = $1 AND to_profile_id = $2 AND status IN ('awaiting_candidate', 'sent')", [from.id, toId])) {
    throw interestExists();
  }
}

/** Interests sent in the last 24 hours against the candidate's plan (or the platform setting). */
async function checkDailyLimit(from: Subject): Promise<void> {
  const limit = await dailyInterestLimit(from.owner_user_id);
  if (limit === null) return;
  if ((await interestsSentLastDay(from.id)) >= limit) {
    throw new AppError("You have reached today's interest limit. Try again tomorrow.", "interest_limit", 429);
  }
}

async function deliver(interest: InterestRow): Promise<void> {
  const to = await displayName(pool, interest.to_profile_id);
  if (!to.owner) return;
  const from = await displayName(pool, interest.from_profile_id);
  await notify(pool, to.owner, "interest.received", "interest.received.title", "interest.received.body", {
    params: { name: from.name },
    data: { path: "/candidate/interests", interest_id: interest.id },
    dedupeKey: `interest.received:${interest.id}`,
  });
}

/**
 * Guardians and brokers holding view_interest_status for this candidate (and allowed to act right
 * now) learn that a mutual match exists. No other member, message or contact detail.
 */
async function notifyDelegatesOfMatch(profileId: string, connectionId: string): Promise<void> {
  const { name } = await displayName(pool, profileId);
  const roleHeld = (role: string, column: string) =>
    `EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ${column} AND ur.revoked_at IS NULL AND r.code = '${role}')`;
  const guardians = await query<{ id: string; user_id: string }>(
    pool,
    `SELECT g.id, g.guardian_id AS user_id FROM candidate_guardians g
       JOIN users gu ON gu.id = g.guardian_id
       JOIN candidate_profiles p ON p.id = g.candidate_profile_id JOIN users ou ON ou.id = p.owner_user_id
      WHERE g.candidate_profile_id = $1 AND g.status = 'active' AND gu.status = 'active' AND ou.status = 'active'
        AND ${roleHeld("guardian", "g.guardian_id")}
        AND EXISTS (SELECT 1 FROM guardian_permissions gp WHERE gp.relationship_id = g.id AND gp.scope = 'view_interest_status' AND gp.revoked_at IS NULL)`,
    [profileId],
  );
  for (const g of guardians) {
    await notify(pool, g.user_id, "guardian.match.mutual", "guardian.match.mutual.title", "guardian.match.mutual.body", {
      params: { candidate: name },
      data: { path: `/guardian/candidates/${g.id}` },
      dedupeKey: `mutual:${connectionId}:g:${g.id}`,
    });
  }
  const brokers = await query<{ id: string; user_id: string }>(
    pool,
    `SELECT c.id, c.broker_id AS user_id FROM broker_clients c
       JOIN users bu ON bu.id = c.broker_id
       JOIN broker_profiles bp ON bp.user_id = c.broker_id AND bp.status = 'approved'
       JOIN candidate_profiles p ON p.id = c.candidate_profile_id JOIN users ou ON ou.id = p.owner_user_id
      WHERE c.candidate_profile_id = $1 AND c.status = 'active' AND bu.status = 'active' AND ou.status = 'active'
        AND ${roleHeld("broker_owner", "c.broker_id")}
        AND EXISTS (SELECT 1 FROM broker_permissions bp2 WHERE bp2.client_id = c.id AND bp2.scope = 'view_interest_status' AND bp2.revoked_at IS NULL)`,
    [profileId],
  );
  for (const b of brokers) {
    await notify(pool, b.user_id, "broker.match.mutual", "broker.match.mutual.title", "broker.match.mutual.body", {
      params: { candidate: name },
      data: { path: `/dashboard/clients/${b.id}` },
      dedupeKey: `mutual:${connectionId}:b:${b.id}`,
    });
  }
}

export async function sendInterest(
  from: Subject,
  toId: string,
  actorId: string,
  request: FastifyRequest,
  opts: { source?: InterestSource; preparedByGuardian?: boolean; actorRole?: string } = {},
): Promise<InterestRow> {
  await checkCanSend(from, toId);
  const prepared = Boolean(opts.preparedByGuardian);
  if (!prepared) await checkDailyLimit(from);
  const expiryDays = await getSetting("interests.expiry_days");
  let interest: InterestRow;
  try {
    interest = await transaction(async (db) => {
      const row = (await one<InterestRow>(
        db,
        `INSERT INTO interest_requests (id, created_at, updated_at, source, status, sent_at, responded_at, expires_at,
           approved_by_id, from_profile_id, initiated_by_id, to_profile_id)
         VALUES ($1, now(), now(), $2, $3, CASE WHEN $4 THEN NULL ELSE now() END, NULL,
                 CASE WHEN $4 THEN NULL ELSE now() + make_interval(days => $5) END, $6, $7, $8, $9)
         RETURNING ${INTEREST_COLUMNS}`,
        [randomUUID(), opts.source ?? "direct", prepared ? "awaiting_candidate" : "sent", prepared, expiryDays, prepared ? null : actorId, from.id, actorId, toId],
      ))!;
      await audit(
        db,
        prepared ? "interest.prepared" : "interest.sent",
        { actorId, actorRole: opts.actorRole ?? (prepared ? "guardian" : "candidate"), targetType: "matchmaking.interestrequest", targetId: row.id },
        request,
      );
      return row;
    });
  } catch (error) {
    if ((error as { code?: string }).code === "23505") throw interestExists();
    throw error;
  }
  if (!prepared) await deliver(interest);
  return interest;
}

const notAwaiting = () => new AppError("This interest is no longer awaiting your approval.", "invalid_state");

/** The sending candidate approves an interest a guardian prepared for them. */
export async function approvePrepared(interestId: string, actorId: string, request: FastifyRequest): Promise<void> {
  const interest = (await interestById(pool, interestId))!;
  if (interest.status !== "awaiting_candidate") throw notAwaiting();
  const from = (await subjectById(interest.from_profile_id))!;
  await ensureCanDiscover(from);
  if (!(await isEligible(from, interest.to_profile_id))) {
    await query(pool, "UPDATE interest_requests SET status = 'discarded', updated_at = now() WHERE id = $1 AND status = 'awaiting_candidate'", [interest.id]);
    throw unavailable();
  }
  if (await one(pool, "SELECT 1 FROM interest_requests WHERE from_profile_id = $1 AND to_profile_id = $2 AND status = 'sent'", [interest.to_profile_id, interest.from_profile_id])) {
    throw interestReceived();
  }
  await checkDailyLimit(from);
  const expiryDays = await getSetting("interests.expiry_days");
  const sent = await transaction(async (db) => {
    const row = await one<InterestRow>(
      db,
      `UPDATE interest_requests SET status = 'sent', approved_by_id = $2, sent_at = now(), expires_at = now() + make_interval(days => $3), updated_at = now()
        WHERE id = $1 AND status = 'awaiting_candidate' RETURNING ${INTEREST_COLUMNS}`,
      [interest.id, actorId, expiryDays],
    );
    if (!row) throw notAwaiting();
    await audit(db, "interest.approved_and_sent", { actorId, actorRole: "candidate", targetType: "matchmaking.interestrequest", targetId: row.id }, request);
    return row;
  });
  await deliver(sent);
}

export async function discardPrepared(interestId: string, actorId: string, request: FastifyRequest): Promise<void> {
  await transaction(async (db) => {
    const row = await one(db, "UPDATE interest_requests SET status = 'discarded', updated_at = now() WHERE id = $1 AND status = 'awaiting_candidate' RETURNING id", [interestId]);
    if (!row) throw notAwaiting();
    await audit(db, "interest.discarded", { actorId, actorRole: "candidate", targetType: "matchmaking.interestrequest", targetId: interestId }, request);
  });
}

/** Accept or decline. Only the owner of the receiving profile may call this; re-checked here. */
export async function respond(interestId: string, actorId: string, accept: boolean, request: FastifyRequest): Promise<void> {
  await expireStaleInterests();
  const result = await transaction(async (db) => {
    const interest = await interestById(db, interestId, true);
    if (!interest) throw notFound();
    const to = await displayName(db, interest.to_profile_id);
    if (to.owner !== actorId) throw forbidden(undefined, "not_recipient");
    if (interest.status !== "sent") throw new AppError("This interest can no longer be answered.", "invalid_state");
    if (accept) {
      const blocked = await one(
        db,
        "SELECT 1 FROM blocked_users WHERE (blocker_id = $1 AND blocked_id = $2) OR (blocker_id = $2 AND blocked_id = $1)",
        [interest.from_profile_id, interest.to_profile_id],
      );
      if (blocked) throw unavailable();
    }
    await query(db, "UPDATE interest_requests SET status = $2, responded_at = now(), updated_at = now() WHERE id = $1", [interest.id, accept ? "accepted" : "declined"]);
    let connectionId: string | null = null;
    if (accept) {
      const [lo, hi] = [interest.from_profile_id, interest.to_profile_id].sort();
      if (await activeConnection(db, lo!, hi!)) throw conflict("You are already connected with this member.", "already_connected");
      connectionId = randomUUID();
      await query(
        db,
        "INSERT INTO match_connections (id, created_at, updated_at, status, ended_at, interest_id, profile_a_id, profile_b_id) VALUES ($1, now(), now(), 'active', NULL, $2, $3, $4)",
        [connectionId, interest.id, lo, hi],
      );
      await openForConnection(db, connectionId);
    }
    await audit(
      db,
      accept ? "interest.accepted" : "interest.declined",
      { actorId, actorRole: "candidate", targetType: "matchmaking.interestrequest", targetId: interest.id },
      request,
    );
    return { interest, toName: to.name, connectionId };
  });
  const { interest, toName, connectionId } = result;
  const sender = (await displayName(pool, interest.from_profile_id)).owner;
  if (sender) {
    // The sender already knows whom they asked; the receiver's reason is never shared.
    const kind = accept ? "accepted" : "declined";
    await notify(pool, sender, `interest.${kind}`, `interest.${kind}.title`, `interest.${kind}.body`, {
      params: { name: toName },
      data: { path: accept ? "/candidate/messages" : "/candidate/interests", interest_id: interest.id },
      dedupeKey: `interest.${kind}:${interest.id}`,
    });
  }
  if (connectionId) {
    for (const profileId of [interest.from_profile_id, interest.to_profile_id]) await notifyDelegatesOfMatch(profileId, connectionId);
  }
}

export async function withdraw(interestId: string, actorId: string, request: FastifyRequest): Promise<void> {
  await transaction(async (db) => {
    const interest = await interestById(db, interestId, true);
    if (!interest) throw notFound();
    if ((await displayName(db, interest.from_profile_id)).owner !== actorId) throw forbidden(undefined, "not_sender");
    if (interest.status !== "sent") throw new AppError("Only an open interest can be withdrawn.", "invalid_state");
    await query(db, "UPDATE interest_requests SET status = 'withdrawn', updated_at = now() WHERE id = $1", [interest.id]);
    await audit(db, "interest.withdrawn", { actorId, actorRole: "candidate", targetType: "matchmaking.interestrequest", targetId: interest.id }, request);
  });
}

/**
 * Either member may end a mutual connection without blocking. The conversation is locked at once;
 * the other member is told it ended, never why. Either may later send a new interest.
 */
export async function endConnection(connectionId: string, viewerId: string, actorId: string, request: FastifyRequest): Promise<void> {
  const other = await transaction(async (db) => {
    const c = await one<{ status: string; profile_a_id: string; profile_b_id: string }>(
      db,
      "SELECT status, profile_a_id, profile_b_id FROM match_connections WHERE id = $1 FOR UPDATE",
      [connectionId],
    );
    if (!c || (c.profile_a_id !== viewerId && c.profile_b_id !== viewerId)) throw notFound();
    if (c.status !== "active") throw new AppError("This connection has already ended.", "invalid_state");
    await query(db, "UPDATE match_connections SET status = 'ended', ended_at = now(), updated_at = now() WHERE id = $1", [connectionId]);
    const otherId = c.profile_a_id === viewerId ? c.profile_b_id : c.profile_a_id;
    await lockForPair(db, viewerId, otherId);
    await audit(db, "connection.ended", { actorId, actorRole: "candidate", targetType: "matchmaking.matchconnection", targetId: connectionId }, request);
    return otherId;
  });
  const owner = (await displayName(pool, other)).owner;
  if (owner) {
    await notify(pool, owner, "interest.connection_ended", "interest.connection_ended.title", "interest.connection_ended.body", {
      params: { name: (await displayName(pool, viewerId)).name },
      data: { path: "/candidate/interests" },
      dedupeKey: `connection.ended:${connectionId}`,
    });
  }
}
