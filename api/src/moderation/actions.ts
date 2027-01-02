/**
 * Moderator workflow (port of the moderator part of backend/moderation/services.py): taking and
 * closing reports, moderation actions (warn, restrict, hide, suspend) and lifting them, and the
 * expiry of temporary actions (at sign-in and by the every-minute cron job).
 */
import { randomUUID } from "node:crypto";

import type { FastifyRequest } from "fastify";

import type { AdminContext } from "../auth/permissions.js";
import { revokeAllSessions } from "../auth/sessions.js";
import { audit } from "../core/audit.js";
import { AppError, conflict, forbidden, notFound } from "../core/errors.js";
import { getSetting } from "../core/settings.js";
import { one, pool, query, transaction, type Db } from "../db/pool.js";
import { notify } from "../notifications/notify.js";
import { linkFor } from "./appealLinks.js";

export const ACTIONS = ["warning", "restrict_interests", "hide_from_discovery", "temporary_suspension", "suspension"] as const;
export type ActionKind = (typeof ACTIONS)[number];
export const LIFTABLE: readonly string[] = ["restrict_interests", "hide_from_discovery", "temporary_suspension", "suspension"];
export const SUSPENSIONS: readonly string[] = ["temporary_suspension", "suspension"];
export const OPEN_STATUSES: readonly string[] = ["open", "under_review"];

const REPORT = "moderation.report";
const USER = "authentication.user";
const ACTION = "moderation.moderationaction";

export interface ActionRow {
  id: string;
  target_user_id: string;
  report_id: string | null;
  action: string;
  reason: string;
  created_by_id: string;
  created_at: Date;
  ends_at: Date | null;
  lifted_at: Date | null;
  lifted_by_id: string | null;
  lift_reason: string;
}

const ACTION_COLUMNS = "id, target_user_id, report_id, action, reason, created_by_id, created_at, ends_at, lifted_at, lifted_by_id, lift_reason";
const IN_FORCE = "lifted_at IS NULL AND (ends_at IS NULL OR ends_at > now())";

async function hasActive(db: Db, userId: string, kinds: readonly string[]): Promise<boolean> {
  return Boolean(await one(db, `SELECT 1 FROM moderation_actions WHERE target_user_id = $1 AND action = ANY($2) AND ${IN_FORCE} LIMIT 1`, [userId, [...kinds]]));
}

// ------------------------------------------------------------------ expiry and reinstatement

async function reinstateIfClear(db: Db, userId: string): Promise<void> {
  if (await hasActive(db, userId, SUSPENSIONS)) return;
  const user = await one<{ status: string }>(db, "SELECT status FROM users WHERE id = $1 FOR UPDATE", [userId]);
  if (user?.status !== "suspended") return;
  await query(db, "UPDATE users SET status = 'active', updated_at = now() WHERE id = $1", [userId]);
  await audit(db, "moderation.account_reinstated", { actorId: null, actorRole: "", targetType: USER, targetId: userId, after: { status: "active" } });
  await notify(db, userId, "account", "account.reactivated.title", "account.reactivated.body");
}

/**
 * Close actions whose end time has passed and reinstate accounts whose temporary suspension ended
 * (unless another suspension is still active). Called at sign-in (one user) and by cron (all).
 */
export async function liftExpired(userId?: string): Promise<number> {
  const due = await query<{ id: string }>(
    pool,
    `SELECT id FROM moderation_actions WHERE lifted_at IS NULL AND ends_at IS NOT NULL AND ends_at <= now()${userId ? " AND target_user_id = $1" : ""} ORDER BY ends_at`,
    userId ? [userId] : [],
  );
  let count = 0;
  for (const { id } of due) {
    const done = await transaction(async (db) => {
      const row = await one<ActionRow>(db, `SELECT ${ACTION_COLUMNS} FROM moderation_actions WHERE id = $1 AND lifted_at IS NULL FOR UPDATE`, [id]);
      if (!row) return false; // lifted meanwhile (another run, a moderator)
      await query(db, "UPDATE moderation_actions SET lifted_at = now(), lift_reason = 'expired', updated_at = now() WHERE id = $1", [id]);
      await audit(db, "moderation.action_expired", { actorId: null, actorRole: "", targetType: ACTION, targetId: id, after: { action: row.action } });
      if (SUSPENSIONS.includes(row.action)) await reinstateIfClear(db, row.target_user_id);
      return true;
    });
    if (done) count += 1;
  }
  return count;
}

// ------------------------------------------------------------------ reports

interface ReportLock {
  id: string;
  status: string;
  target_user_id: string;
  reporter_id: string;
  assigned_to_id: string | null;
}

async function lockedReport(db: Db, id: string): Promise<ReportLock> {
  const row = await one<ReportLock>(db, "SELECT id, status, target_user_id, reporter_id, assigned_to_id FROM reports WHERE id = $1 FOR UPDATE", [id]);
  if (!row) throw notFound();
  return row;
}

const closedReport = () => conflict("This report is already closed.", "invalid_state");
const involvesYou = () => forbidden("You cannot handle a report that involves you.", "self_action_forbidden");

export async function takeReport(reportId: string, admin: AdminContext, request: FastifyRequest): Promise<void> {
  await transaction(async (db) => {
    const report = await lockedReport(db, reportId);
    if (!OPEN_STATUSES.includes(report.status)) throw closedReport();
    if (report.target_user_id === admin.user.id || report.reporter_id === admin.user.id) throw involvesYou();
    if (report.assigned_to_id && report.assigned_to_id !== admin.user.id && !admin.user.roles.has("super_admin")) {
      throw conflict("Another moderator is handling this report.", "already_assigned");
    }
    await query(db, "UPDATE reports SET assigned_to_id = $2, status = 'under_review', updated_at = now() WHERE id = $1", [reportId, admin.user.id]);
    await audit(
      db,
      "report.taken",
      { actorId: admin.user.id, actorRole: admin.role, targetType: REPORT, targetId: reportId, before: { status: report.status }, after: { status: "under_review" } },
      request,
    );
  });
}

export async function closeReport(
  reportId: string,
  input: { outcome: string; note: string; malicious: boolean },
  admin: AdminContext,
  request: FastifyRequest,
): Promise<void> {
  if (input.outcome !== "resolved" && input.outcome !== "dismissed") throw new AppError("Choose a valid outcome.", "invalid_decision");
  const note = (input.note ?? "").trim();
  if (!note) throw new AppError("Give a reason for this decision.", "reason_required");
  if (input.malicious && input.outcome !== "dismissed") throw new AppError("Only a dismissed report can be marked as made in bad faith.", "invalid_decision");
  await transaction(async (db) => {
    const report = await lockedReport(db, reportId);
    if (!OPEN_STATUSES.includes(report.status)) throw closedReport();
    if (report.target_user_id === admin.user.id || report.reporter_id === admin.user.id) throw involvesYou();
    await query(
      db,
      "UPDATE reports SET status = $2, resolution_note = $3, malicious = $4, resolved_by_id = $5, resolved_at = now(), updated_at = now() WHERE id = $1",
      [reportId, input.outcome, note.slice(0, 1000), input.malicious, admin.user.id],
    );
    await audit(
      db,
      `report.${input.outcome}`,
      {
        actorId: admin.user.id,
        actorRole: admin.role,
        targetType: REPORT,
        targetId: reportId,
        before: { status: report.status },
        after: { status: input.outcome, malicious: input.malicious },
        reasonText: note,
      },
      request,
    );
    // The reporter learns that the report was reviewed, not what happened to the other member.
    await notify(db, report.reporter_id, "moderation", "report.closed.title", "report.closed.body", { data: { path: "/account/reports" } });
  });
}

// ------------------------------------------------------------------ actions

const NOTICES: Record<ActionKind, [string, string]> = {
  warning: ["moderation.warning.title", "moderation.warning.body"],
  restrict_interests: ["moderation.restrict_interests.title", "moderation.restrict_interests.body"],
  hide_from_discovery: ["moderation.hide_from_discovery.title", "moderation.hide_from_discovery.body"],
  temporary_suspension: ["moderation.temporary_suspension.title", "moderation.temporary_suspension.body"],
  suspension: ["account.suspended.title", "account.suspended.body"],
};

export async function isPrivileged(db: Db, userId: string): Promise<boolean> {
  return Boolean(await one(db, "SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = $1 AND ur.revoked_at IS NULL AND r.is_privileged LIMIT 1", [userId]));
}

export async function takeAction(
  input: { targetId: string; action: string; reason: string; days?: number | null; reportId?: string | null },
  admin: AdminContext,
  request: FastifyRequest,
): Promise<string> {
  if (!(ACTIONS as readonly string[]).includes(input.action)) throw new AppError("Choose a valid action.", "invalid_action");
  const action = input.action as ActionKind;
  const reason = (input.reason ?? "").trim();
  if (!reason) throw new AppError("Give a reason for this decision.", "reason_required");
  let days: number | null = null;
  if (action === "temporary_suspension" || ((action === "restrict_interests" || action === "hide_from_discovery") && input.days)) {
    const max = Number(await getSetting("moderation.max_temporary_days"));
    if (!input.days || input.days < 1 || input.days > max) {
      throw new AppError("Choose a duration between 1 and {max} days.", "invalid_duration", 400, {}, { max });
    }
    days = input.days;
  }
  return transaction(async (db) => {
    const target = await one<{ id: string; status: string }>(db, "SELECT id, status FROM users WHERE id = $1 FOR UPDATE", [input.targetId]);
    if (!target) throw notFound();
    if (target.id === admin.user.id) throw forbidden("You cannot moderate your own account.", "self_action_forbidden");
    if ((await isPrivileged(db, target.id)) && !admin.user.roles.has("super_admin")) {
      throw forbidden("Only a super admin can take action on an admin account.");
    }
    let reportId: string | null = null;
    if (input.reportId) {
      const report = await one<{ id: string; reporter_id: string }>(db, "SELECT id, reporter_id FROM reports WHERE id = $1 AND target_user_id = $2", [input.reportId, target.id]);
      if (!report) throw new AppError("The report does not match this account.", "report_mismatch");
      if (report.reporter_id === admin.user.id) throw involvesYou();
      reportId = report.id;
    }
    if (LIFTABLE.includes(action) && (await hasActive(db, target.id, [action]))) throw conflict("This restriction is already active.", "already_active");
    const id = randomUUID();
    const created = await one<{ ends_at: Date | null }>(
      db,
      `INSERT INTO moderation_actions (id, created_at, updated_at, action, reason, ends_at, lifted_at, lift_reason, created_by_id, lifted_by_id, report_id, target_user_id)
       VALUES ($1, now(), now(), $2, $3, ${days ? "now() + make_interval(days => $7)" : "NULL"}, NULL, '', $4, NULL, $5, $6) RETURNING ends_at`,
      days ? [id, action, reason.slice(0, 1000), admin.user.id, reportId, target.id, days] : [id, action, reason.slice(0, 1000), admin.user.id, reportId, target.id],
    );
    const endsAt = created!.ends_at;
    const after: Record<string, unknown> = { action, ends_at: endsAt ? endsAt.toISOString() : null };
    if (SUSPENSIONS.includes(action) && target.status === "active") {
      await query(db, "UPDATE users SET status = 'suspended', updated_at = now() WHERE id = $1", [target.id]);
      after.sessions_revoked = await revokeAllSessions(db, target.id, "suspended");
    }
    await audit(
      db,
      `moderation.${action}`,
      { actorId: admin.user.id, actorRole: admin.role, targetType: USER, targetId: target.id, reasonText: reason, after: { ...after, moderation_action_id: id, report_id: reportId } },
      request,
    );
    const [title, body] = NOTICES[action];
    await notify(db, target.id, "account", title, body, { params: endsAt ? { date: endsAt.toISOString().slice(0, 10) } : {} });
    if (SUSPENSIONS.includes(action)) {
      // The member is signed out and cannot sign in, so the appeal path travels as a signed link
      // (moderation/appealLinks.ts). Essential category: always emailed.
      await notify(db, target.id, "moderation.appeal_link", "moderation.appeal_link.title", "moderation.appeal_link.body", {
        params: { url: linkFor({ id, target_user_id: target.id }), days: Number(await getSetting("moderation.appeal_window_days")) },
        dedupeKey: `moderation.appeal_link:${id}`,
      });
    }
    return id;
  });
}

/** Lift an active action. `db` lets an appeal decision lift it inside its own transaction. */
export async function liftAction(actionId: string, reasonText: string, admin: AdminContext, request: FastifyRequest | null, db?: Db): Promise<void> {
  const reason = (reasonText ?? "").trim();
  if (!reason) throw new AppError("Give a reason for this decision.", "reason_required");
  const work = async (tx: Db) => {
    const row = await one<ActionRow>(tx, `SELECT ${ACTION_COLUMNS} FROM moderation_actions WHERE id = $1 FOR UPDATE`, [actionId]);
    if (!row) throw notFound();
    if (!LIFTABLE.includes(row.action) || row.lifted_at) throw conflict("This action is not active.", "invalid_state");
    if (row.target_user_id === admin.user.id) throw forbidden("You cannot moderate your own account.", "self_action_forbidden");
    await query(tx, "UPDATE moderation_actions SET lifted_at = now(), lifted_by_id = $2, lift_reason = $3, updated_at = now() WHERE id = $1", [actionId, admin.user.id, reason.slice(0, 1000)]);
    await audit(
      tx,
      "moderation.action_lifted",
      { actorId: admin.user.id, actorRole: admin.role, targetType: USER, targetId: row.target_user_id, reasonText: reason, after: { action: row.action, moderation_action_id: row.id } },
      request,
    );
    if (SUSPENSIONS.includes(row.action)) await reinstateIfClear(tx, row.target_user_id);
  };
  if (db) await work(db);
  else await transaction(work);
}

/** Admin reactivation (users.suspend) also closes any open suspension actions. */
export async function liftSuspensionsOnReactivation(db: Db, userId: string, actorId: string, reason: string): Promise<void> {
  await query(
    db,
    `UPDATE moderation_actions SET lifted_at = now(), lifted_by_id = $2, lift_reason = $3, updated_at = now()
      WHERE target_user_id = $1 AND action = ANY($4) AND ${IN_FORCE}`,
    [userId, actorId, reason.slice(0, 1000) || "reactivated", [...SUSPENSIONS]],
  );
}
