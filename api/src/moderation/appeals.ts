/**
 * Appeals (port of backend/moderation/appeals.py). Members appeal a moderation action against
 * their account or the rejection of their profile; an admin other than the original
 * decision-maker upholds or overturns it with a reason.
 *
 * - Window: `moderation.appeal_window_days` after the action or rejection.
 * - One appeal per moderation action; one open appeal per profile. Lifted or expired actions
 *   cannot be appealed.
 * - The member never sees the internal reason of the original action or who decided.
 */
import { randomUUID } from "node:crypto";

import type { FastifyRequest } from "fastify";

import type { AdminContext } from "../auth/permissions.js";
import { audit } from "../core/audit.js";
import { AppError, conflict, forbidden, notFound } from "../core/errors.js";
import { getSetting } from "../core/settings.js";
import { one, pool, query, transaction, type Db } from "../db/pool.js";
import { notify } from "../notifications/notify.js";
import { LIFTABLE, liftAction } from "./actions.js";

export const KINDS = ["moderation_action", "profile_rejection"] as const;
export type AppealKind = (typeof KINDS)[number];
export const APPEAL_STATUSES = ["open", "upheld", "overturned"] as const;
export const PERMISSION_FOR_KIND: Record<AppealKind, string> = { moderation_action: "moderation.act", profile_rejection: "profiles.review" };
const TARGET = "moderation.appeal";

export interface AppealRow {
  id: string;
  user_id: string;
  kind: AppealKind;
  moderation_action_id: string | null;
  profile_id: string | null;
  statement: string;
  status: string;
  decided_by_id: string | null;
  decided_at: Date | null;
  decision_reason: string;
  created_at: Date;
}

export const APPEAL_COLUMNS = "id, user_id, kind, moderation_action_id, profile_id, statement, status, decided_by_id, decided_at, decision_reason, created_at";

export async function windowOpen(since: Date): Promise<boolean> {
  const days = Number(await getSetting("moderation.appeal_window_days"));
  return Date.now() - since.getTime() <= days * 86_400_000;
}

/** Actions on the account that are still in force (not lifted, not expired). */
export async function appealableActions(userId: string): Promise<{ id: string; action: string; created_at: Date; ends_at: Date | null; created_by_id: string }[]> {
  return query(
    pool,
    "SELECT id, action, created_at, ends_at, created_by_id FROM moderation_actions WHERE target_user_id = $1 AND lifted_at IS NULL AND (ends_at IS NULL OR ends_at > now()) ORDER BY created_at DESC",
    [userId],
  );
}

async function latestRejection(db: Db, profileId: string): Promise<{ created_at: Date; reviewer_id: string } | undefined> {
  return one(db, "SELECT created_at, reviewer_id FROM profile_reviews WHERE profile_id = $1 AND decision = 'reject' ORDER BY created_at DESC LIMIT 1", [profileId]);
}

const alreadyAppealed = () => conflict("You have already appealed this decision.", "already_appealed");

export async function submitAppeal(
  userId: string,
  input: { kind: string; statement: string; moderationActionId?: string | null },
  request: FastifyRequest,
): Promise<AppealRow> {
  const statement = (input.statement ?? "").trim();
  if (statement.length < 20) throw new AppError("Explain your appeal in at least 20 characters.", "statement_too_short");
  let actionId: string | null = null;
  let profileId: string | null = null;
  let since: Date;
  if (input.kind === "moderation_action") {
    const action = (await appealableActions(userId)).find((a) => a.id === input.moderationActionId);
    if (!action) throw notFound();
    actionId = action.id;
    since = action.created_at;
  } else if (input.kind === "profile_rejection") {
    const profile = await one<{ id: string; status: string }>(pool, "SELECT id, status FROM candidate_profiles WHERE owner_user_id = $1", [userId]);
    const rejection = profile ? await latestRejection(pool, profile.id) : undefined;
    if (!profile || profile.status !== "rejected" || !rejection) throw new AppError("There is no profile rejection to appeal.", "nothing_to_appeal");
    profileId = profile.id;
    since = rejection.created_at;
  } else {
    throw new AppError("Choose what you are appealing.", "invalid_kind");
  }
  if (!(await windowOpen(since))) throw new AppError("The time to appeal this decision has passed.", "appeal_window_closed");
  let appeal: AppealRow;
  try {
    appeal = await transaction(async (db) => {
      if (profileId && (await one(db, "SELECT 1 FROM moderation_appeals WHERE profile_id = $1 AND kind = 'profile_rejection' AND created_at >= $2", [profileId, since]))) {
        throw alreadyAppealed();
      }
      return (await one<AppealRow>(
        db,
        `INSERT INTO moderation_appeals (id, created_at, updated_at, kind, statement, status, decided_at, decision_reason, decided_by_id, moderation_action_id, profile_id, user_id)
         VALUES ($1, now(), now(), $2, $3, 'open', NULL, '', NULL, $4, $5, $6) RETURNING ${APPEAL_COLUMNS}`,
        [randomUUID(), input.kind, statement, actionId, profileId, userId],
      ))!;
    });
  } catch (error) {
    if ((error as { code?: string }).code === "23505") throw alreadyAppealed();
    throw error;
  }
  await audit(pool, "appeal.submitted", { actorId: userId, actorRole: "member", targetType: TARGET, targetId: appeal.id, after: { kind: input.kind } }, request);
  return appeal;
}

async function originalDecider(db: Db, appeal: AppealRow): Promise<string | null> {
  if (appeal.kind === "moderation_action") {
    return (await one<{ created_by_id: string }>(db, "SELECT created_by_id FROM moderation_actions WHERE id = $1", [appeal.moderation_action_id]))?.created_by_id ?? null;
  }
  return appeal.profile_id ? ((await latestRejection(db, appeal.profile_id))?.reviewer_id ?? null) : null;
}

export async function decideAppeal(appealId: string, decision: string, reasonText: string, admin: AdminContext, request: FastifyRequest): Promise<void> {
  if (decision !== "uphold" && decision !== "overturn") throw new AppError("Choose a valid decision.", "invalid_decision");
  const reason = (reasonText ?? "").trim();
  if (!reason) throw new AppError("Give a reason for this decision.", "reason_required");
  const appeal = await transaction(async (db) => {
    const row = await one<AppealRow>(db, `SELECT ${APPEAL_COLUMNS} FROM moderation_appeals WHERE id = $1 FOR UPDATE`, [appealId]);
    if (!row) throw notFound();
    if (row.status !== "open") throw conflict("This appeal has already been decided.", "invalid_state");
    if (admin.user.id === row.user_id || admin.user.id === (await originalDecider(db, row))) {
      throw forbidden("An appeal must be decided by someone other than the original decision-maker.", "independent_review_required");
    }
    const status = decision === "uphold" ? "upheld" : "overturned";
    await query(db, "UPDATE moderation_appeals SET status = $2, decided_by_id = $3, decided_at = now(), decision_reason = $4, updated_at = now() WHERE id = $1", [
      row.id,
      status,
      admin.user.id,
      reason.slice(0, 1000),
    ]);
    if (decision === "overturn") {
      if (row.moderation_action_id) {
        const action = await one<{ action: string; lifted_at: Date | null }>(db, "SELECT action, lifted_at FROM moderation_actions WHERE id = $1", [row.moderation_action_id]);
        if (action && LIFTABLE.includes(action.action) && !action.lifted_at) {
          await liftAction(row.moderation_action_id, `Appeal overturned: ${reason}`, admin, null, db);
        }
      }
      if (row.profile_id) {
        await query(
          db,
          "UPDATE candidate_profiles SET status = 'changes_required', status_reason_text = $2, version = version + 1, updated_at = now() WHERE id = $1 AND status = 'rejected'",
          [row.profile_id, reason.slice(0, 500)],
        );
      }
    }
    await audit(
      db,
      `appeal.${status}`,
      { actorId: admin.user.id, actorRole: admin.role, targetType: TARGET, targetId: row.id, reasonText: reason, after: { kind: row.kind, appellant: row.user_id } },
      request,
    );
    return row;
  });
  const key = decision === "uphold" ? "moderation.appeal_upheld" : "moderation.appeal_overturned";
  await notify(pool, appeal.user_id, key, `${key}.title`, `${key}.body`, { data: { path: "/account" }, dedupeKey: `${key}:${appeal.id}` });
}
