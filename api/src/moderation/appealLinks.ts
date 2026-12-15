/**
 * Appeal links for suspended members (port of backend/moderation/appeal_links.py).
 *
 * A suspended member cannot sign in, so the suspension notice carries a signed link instead. The
 * link can do exactly one thing: show the suspension (type and dates, never the internal reason)
 * and submit one appeal against that one action. Once an appeal exists the link can no longer
 * submit (one appeal per action, database constraint) but still shows the suspension with
 * `appealed: true`. It stops working entirely when:
 *
 * - the appeal window (`moderation.appeal_window_days`) closes: the signature's max age;
 * - the suspension is lifted or has expired: nothing is left to overturn.
 *
 * The token is signed with the server secret and a dedicated salt; it names the action and the
 * member, so a link for one action can never reach another member or another decision.
 */
import type { FastifyRequest } from "fastify";

import { dumps, loads } from "../auth/signing.js";
import { config } from "../config.js";
import { AppError } from "../core/errors.js";
import { getSetting } from "../core/settings.js";
import { isUuid } from "../core/validate.js";
import { one, pool } from "../db/pool.js";
import { SUSPENSIONS } from "./actions.js";
import { appealableActions, submitAppeal, type AppealRow } from "./appeals.js";

export const SALT = "thudakkam.moderation.appeal_link";

interface LinkedAction {
  id: string;
  target_user_id: string;
  action: string;
  created_at: Date;
  ends_at: Date | null;
}

export function makeToken(action: { id: string; target_user_id: string }, now = Date.now()): string {
  return dumps({ a: action.id, u: action.target_user_id }, SALT, now);
}

export function linkFor(action: { id: string; target_user_id: string }): string {
  return `${config.portalUrl}/appeal?token=${encodeURIComponent(makeToken(action))}`;
}

const invalid = () => new AppError("This appeal link is not valid or has expired. Contact support for help.", "appeal_link_invalid", 400);

/** The suspension the token names, if it can still be appealed through a link. */
export async function actionFor(token: string): Promise<LinkedAction> {
  const days = Number(await getSetting("moderation.appeal_window_days"));
  const payload = loads<{ a?: unknown; u?: unknown }>(token ?? "", SALT, days * 86_400);
  if (!payload || !isUuid(payload.a) || !isUuid(payload.u)) throw invalid();
  const action = await one<LinkedAction>(
    pool,
    "SELECT id, target_user_id, action, created_at, ends_at FROM moderation_actions WHERE id = $1 AND target_user_id = $2",
    [String(payload.a).toLowerCase(), String(payload.u).toLowerCase()],
  );
  if (!action || !SUSPENSIONS.includes(action.action)) throw invalid();
  if (!(await appealableActions(action.target_user_id)).some((a) => a.id === action.id)) throw invalid();
  return action;
}

export async function describe(action: LinkedAction) {
  return {
    action: action.action,
    created_at: action.created_at,
    ends_at: action.ends_at,
    appealed: Boolean(await one(pool, "SELECT 1 FROM moderation_appeals WHERE moderation_action_id = $1 LIMIT 1", [action.id])),
  };
}

export async function submitThroughLink(token: string, statement: string, request: FastifyRequest): Promise<AppealRow> {
  const action = await actionFor(token);
  return submitAppeal(action.target_user_id, { kind: "moderation_action", statement, moderationActionId: action.id }, request);
}
