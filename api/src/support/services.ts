/**
 * Support case workflow (port of backend/support/services.py). Members open, reply to and close
 * their own cases; staff assign, change status or priority, reply and add internal notes.
 * Internal notes are messages with `is_internal = true` and never reach members.
 */
import { randomUUID } from "node:crypto";

import type { FastifyRequest } from "fastify";

import { adminPermissions, type AdminContext } from "../auth/permissions.js";
import { roleCodes } from "../auth/users.js";
import { audit } from "../core/audit.js";
import { AppError, conflict, forbidden, notFound } from "../core/errors.js";
import { getSetting } from "../core/settings.js";
import { one, pool, query, transaction, type Db } from "../db/pool.js";
import { notify } from "../notifications/notify.js";

export const CATEGORIES = ["account", "profile", "verification", "payments", "safety", "technical", "matchmaking", "callback", "other"] as const;
export const STATUSES = ["open", "in_progress", "waiting_on_user", "resolved", "closed"] as const;
export const PRIORITIES = ["low", "normal", "high", "urgent"] as const;
export const OPEN_STATUSES = ["open", "in_progress", "waiting_on_user"] as const;
const TARGET = "support.supportcase";

/** Allowed status changes by staff. Members can only reply (which reopens a waiting case) or close. */
const STAFF_TRANSITIONS: Record<string, string[]> = {
  open: ["in_progress", "waiting_on_user", "resolved", "closed"],
  in_progress: ["waiting_on_user", "resolved", "closed"],
  waiting_on_user: ["in_progress", "resolved", "closed"],
  resolved: ["in_progress", "closed"],
  closed: [],
};

export interface CaseRow {
  id: string;
  requester_id: string;
  category: string;
  subject: string;
  description: string;
  reference: string;
  status: string;
  priority: string;
  assigned_to_id: string | null;
  resolved_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

export const CASE_COLUMNS = "id, requester_id, category, subject, description, reference, status, priority, assigned_to_id, resolved_at, created_at, updated_at";

const caseLink = (c: CaseRow) => ({ params: { subject: c.subject.slice(0, 60) }, data: { path: `/support/${c.id}` } });

export async function openCase(
  userId: string,
  input: { category: string; subject: string; description: string; reference: string },
  request: FastifyRequest,
): Promise<CaseRow> {
  const subject = (input.subject ?? "").trim();
  const description = (input.description ?? "").trim();
  if (!(CATEGORIES as readonly string[]).includes(input.category)) throw new AppError("Choose a category.", "invalid_category");
  if (!subject || description.length < 10) throw new AppError("Add a subject and describe your question.", "description_required");
  const today = (await one<{ n: number }>(pool, "SELECT count(*)::int AS n FROM support_cases WHERE requester_id = $1 AND created_at >= now() - interval '1 day'", [userId]))!.n;
  if (today >= Number(await getSetting("support.cases_per_day"))) {
    throw new AppError("You have opened the maximum number of requests today. Try again tomorrow.", "rate_limited", 429);
  }
  const row = await transaction(async (db) => {
    const created = (await one<CaseRow>(
      db,
      `INSERT INTO support_cases (id, created_at, updated_at, category, subject, description, reference, status, priority, resolved_at, assigned_to_id, requester_id)
       VALUES ($1, now(), now(), $2, $3, $4, $5, 'open', 'normal', NULL, NULL, $6) RETURNING ${CASE_COLUMNS}`,
      [randomUUID(), input.category, subject.slice(0, 150), description.slice(0, 4000), (input.reference ?? "").trim().slice(0, 100), userId],
    ))!;
    await audit(db, "support.case_opened", { actorId: userId, actorRole: "member", targetType: TARGET, targetId: created.id, after: { category: input.category } }, request);
    return created;
  });
  await notify(pool, userId, "support", "support.received.title", "support.received.body", caseLink(row));
  return row;
}

async function ownLocked(db: Db, userId: string, caseId: string): Promise<CaseRow> {
  const row = await one<CaseRow>(db, `SELECT ${CASE_COLUMNS} FROM support_cases WHERE id = $1 AND requester_id = $2 FOR UPDATE`, [caseId, userId]);
  if (!row) throw notFound();
  return row;
}

export async function memberReply(userId: string, caseId: string, bodyText: string): Promise<void> {
  const body = (bodyText ?? "").trim();
  if (!body) throw new AppError("Write a message.", "message_required");
  await transaction(async (db) => {
    const row = await ownLocked(db, userId, caseId);
    if (row.status === "closed") throw conflict("This request is closed. Open a new one if you still need help.", "invalid_state");
    await query(db, "INSERT INTO support_messages (id, created_at, from_staff, is_internal, body, author_id, case_id) VALUES ($1, now(), false, false, $2, $3, $4)", [
      randomUUID(),
      body.slice(0, 4000),
      userId,
      caseId,
    ]);
    if (row.status === "waiting_on_user" || row.status === "resolved") {
      await query(db, "UPDATE support_cases SET status = $2, resolved_at = NULL, updated_at = now() WHERE id = $1", [caseId, row.assigned_to_id ? "in_progress" : "open"]);
    } else {
      await query(db, "UPDATE support_cases SET updated_at = now() WHERE id = $1", [caseId]);
    }
  });
}

export async function memberClose(userId: string, caseId: string, request: FastifyRequest): Promise<void> {
  await transaction(async (db) => {
    const row = await ownLocked(db, userId, caseId);
    if (row.status === "closed") throw conflict("This request is already closed.", "invalid_state");
    await query(db, "UPDATE support_cases SET status = 'closed', updated_at = now() WHERE id = $1", [caseId]);
    await audit(db, "support.case_closed_by_member", { actorId: userId, actorRole: "member", targetType: TARGET, targetId: caseId }, request);
  });
}

// ------------------------------------------------------------------ staff

async function lockedForStaff(db: Db, caseId: string, admin: AdminContext): Promise<CaseRow> {
  const row = await one<CaseRow>(db, `SELECT ${CASE_COLUMNS} FROM support_cases WHERE id = $1 FOR UPDATE`, [caseId]);
  if (!row) throw notFound();
  if (row.requester_id === admin.user.id) throw forbidden("You cannot handle your own support request.", "self_action_forbidden");
  return row;
}

export async function updateCase(
  caseId: string,
  input: { status?: string; priority?: string; assigneeId?: string | null; unassign: boolean },
  admin: AdminContext,
  request: FastifyRequest,
): Promise<void> {
  await transaction(async (db) => {
    const row = await lockedForStaff(db, caseId, admin);
    const before = { status: row.status, priority: row.priority, assigned_to: row.assigned_to_id ?? "" };
    let { status, priority, assigned_to_id: assignee, resolved_at: resolvedAt } = row;
    let statusChanged = false;
    if (input.assigneeId || input.unassign) {
      if (input.unassign) assignee = null;
      else {
        const exists = await one(db, "SELECT 1 FROM users WHERE id = $1", [input.assigneeId]);
        const perms = await adminPermissions(db, await roleCodes(db, input.assigneeId!));
        if (!exists || !perms.includes("support.view") || input.assigneeId === row.requester_id) throw new AppError("Choose a support admin.", "invalid_assignee");
        assignee = input.assigneeId!;
        if (status === "open") {
          status = "in_progress";
          statusChanged = true;
        }
      }
    }
    if (input.priority) {
      if (!(PRIORITIES as readonly string[]).includes(input.priority)) throw new AppError("Choose a valid priority.", "invalid_priority");
      priority = input.priority;
    }
    if (input.status && input.status !== status) {
      if (!(STAFF_TRANSITIONS[status] ?? []).includes(input.status)) throw conflict("This status change is not allowed.", "invalid_transition");
      status = input.status;
      statusChanged = true;
      resolvedAt = status === "resolved" ? new Date() : null;
    }
    const updated = (await one<CaseRow>(
      db,
      `UPDATE support_cases SET status = $2, priority = $3, assigned_to_id = $4, resolved_at = $5, updated_at = now() WHERE id = $1 RETURNING ${CASE_COLUMNS}`,
      [caseId, status, priority, assignee, resolvedAt],
    ))!;
    const after = { status, priority, assigned_to: assignee ?? "" };
    if (JSON.stringify(after) !== JSON.stringify(before)) {
      await audit(db, "support.case_updated", { actorId: admin.user.id, actorRole: admin.role, targetType: TARGET, targetId: caseId, before, after }, request);
    }
    if (statusChanged) {
      await notify(db, updated.requester_id, "support", "support.status.title", `support.status.${updated.status}.body`, caseLink(updated));
    }
  });
}

export async function staffMessage(caseId: string, bodyText: string, internal: boolean, admin: AdminContext, request: FastifyRequest): Promise<void> {
  const body = (bodyText ?? "").trim();
  if (!body) throw new AppError("Write a message.", "message_required");
  await transaction(async (db) => {
    const row = await lockedForStaff(db, caseId, admin);
    if (row.status === "closed" && !internal) throw conflict("This request is closed.", "invalid_state");
    const id = randomUUID();
    await query(db, "INSERT INTO support_messages (id, created_at, from_staff, is_internal, body, author_id, case_id) VALUES ($1, now(), true, $2, $3, $4, $5)", [
      id,
      internal,
      body.slice(0, 4000),
      admin.user.id,
      caseId,
    ]);
    await audit(db, internal ? "support.internal_note" : "support.reply", { actorId: admin.user.id, actorRole: admin.role, targetType: TARGET, targetId: caseId, after: { message_id: id } }, request);
    if (!internal) await notify(db, row.requester_id, "support", "support.reply.title", "support.reply.body", caseLink(row));
  });
}
