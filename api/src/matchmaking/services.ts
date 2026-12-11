/**
 * Shortlist and block services (port of the matching parts of backend/matchmaking/services.py).
 * Interests and connections are in interests.ts.
 */
import { randomUUID } from "node:crypto";

import type { FastifyRequest } from "fastify";

import { audit } from "../core/audit.js";
import { AppError, conflict } from "../core/errors.js";
import { one, pool, query, transaction, type Db } from "../db/pool.js";
import { checkShortlistCapacity } from "../subscriptions/entitlements.js";
import { ensureCanDiscover, isEligible, type Subject } from "./eligibility.js";

export const unavailable = () => new AppError("This profile is not available.", "profile_unavailable", 404);

export async function addToShortlist(owner: Subject, targetId: string, actorId: string, note: string): Promise<string> {
  await ensureCanDiscover(owner);
  if (!(await isEligible(owner, targetId))) throw unavailable();
  const already = () => conflict("This profile is already in the shortlist.", "already_shortlisted");
  if (await one(pool, "SELECT 1 FROM shortlists WHERE owner_profile_id = $1 AND profile_id = $2", [owner.id, targetId])) throw already();
  await checkShortlistCapacity(owner.id, owner.owner_user_id);
  const created = await one<{ id: string }>(
    pool,
    `INSERT INTO shortlists (id, created_at, updated_at, note, added_by_id, owner_profile_id, profile_id)
     VALUES ($1, now(), now(), $2, $3, $4, $5) ON CONFLICT (owner_profile_id, profile_id) DO NOTHING RETURNING id`,
    [randomUUID(), note, actorId, owner.id, targetId],
  );
  if (!created) throw already();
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

/** Block: withdraws open interests, ends the connection, locks chat, clears shortlists and suggestions. */
export async function block(blockerId: string, blockedId: string, actorId: string, request: FastifyRequest): Promise<void> {
  if (blockerId === blockedId) throw new AppError("You cannot block yourself.", "invalid");
  const [lo, hi] = [blockerId, blockedId].sort();
  await transaction(async (db) => {
    await query(
      db,
      `INSERT INTO blocked_users (id, created_at, updated_at, blocked_id, blocker_id) VALUES ($1, now(), now(), $2, $3)
       ON CONFLICT (blocker_id, blocked_id) DO NOTHING`,
      [randomUUID(), blockedId, blockerId],
    );
    const row = (await one<{ id: string }>(db, "SELECT id FROM blocked_users WHERE blocker_id = $1 AND blocked_id = $2", [blockerId, blockedId]))!;
    await query(
      db,
      `UPDATE interest_requests SET status = 'withdrawn', updated_at = now()
        WHERE status IN ('awaiting_candidate', 'sent')
          AND ((from_profile_id = $1 AND to_profile_id = $2) OR (from_profile_id = $2 AND to_profile_id = $1))`,
      [blockerId, blockedId],
    );
    await query(db, "UPDATE match_connections SET status = 'blocked', ended_at = now(), updated_at = now() WHERE profile_a_id = $1 AND profile_b_id = $2 AND status = 'active'", [lo, hi]);
    await lockForPair(db, blockerId, blockedId);
    await query(db, "DELETE FROM shortlists WHERE (owner_profile_id = $1 AND profile_id = $2) OR (owner_profile_id = $2 AND profile_id = $1)", [blockerId, blockedId]);
    await query(
      db,
      `UPDATE guardian_match_suggestions SET status = 'unavailable', updated_at = now()
        WHERE status = 'pending' AND ((candidate_profile_id = $1 AND suggested_profile_id = $2) OR (candidate_profile_id = $2 AND suggested_profile_id = $1))`,
      [blockerId, blockedId],
    );
    await audit(db, "profile.blocked", { actorId, actorRole: "candidate", targetType: "matchmaking.blockedprofile", targetId: row.id }, request);
  });
}

