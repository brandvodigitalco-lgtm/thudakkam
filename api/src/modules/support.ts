/**
 * Support cases. Port of backend/support/views.py and admin_api.py.
 *
 * Members (/api/v1/support/cases/...) see only their own cases, never internal notes or which
 * admin handles the case. Admin (/api/v1/admin/support/...): `support.view` reads cases with
 * internal notes; `support.manage` assigns, changes status or priority, replies and adds notes.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";

import { route } from "../app.js";
import { PRIVILEGED_ROLES, requireAdmin, requireMember } from "../auth/permissions.js";
import { notFound, ValidationError } from "../core/errors.js";
import { paginate } from "../core/pagination.js";
import { boolean, choice, isUuid, parse, string } from "../core/validate.js";
import { one, pool, query } from "../db/pool.js";
import { CASE_COLUMNS, CATEGORIES, memberClose, memberReply, OPEN_STATUSES, openCase, PRIORITIES, staffMessage, STATUSES, updateCase, type CaseRow } from "../support/services.js";

function idParam(request: FastifyRequest): string {
  const id = (request.params as { id: string }).id;
  if (!isUuid(id)) throw notFound();
  return id.toLowerCase();
}

// ------------------------------------------------------------------ member

const memberCase = (c: CaseRow) => ({
  id: c.id,
  category: c.category,
  subject: c.subject,
  reference: c.reference,
  status: c.status,
  created_at: c.created_at,
  updated_at: c.updated_at,
});

export async function memberCaseDetail(userId: string, caseId: string) {
  const c = await one<CaseRow>(pool, `SELECT ${CASE_COLUMNS} FROM support_cases WHERE id = $1 AND requester_id = $2`, [caseId, userId]);
  if (!c) throw notFound();
  const messages = await query<{ id: string; from_staff: boolean; body: string; created_at: Date }>(
    pool,
    "SELECT id, from_staff, body, created_at FROM support_messages WHERE case_id = $1 AND NOT is_internal ORDER BY created_at, id",
    [c.id],
  );
  return { ...memberCase(c), description: c.description, messages };
}

// ------------------------------------------------------------------ admin

type AdminCaseRow = CaseRow & { requester_name: string; requester_status: string; requester_roles: string[]; assigned_name: string | null };

const ADMIN_SELECT = `SELECT c.id, c.requester_id, c.category, c.subject, c.description, c.reference, c.status, c.priority, c.assigned_to_id, c.resolved_at,
    c.created_at, c.updated_at, u.full_name AS requester_name, u.status AS requester_status, a.full_name AS assigned_name,
    COALESCE((SELECT array_agg(r.code ORDER BY r.code) FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id AND ur.revoked_at IS NULL), '{}') AS requester_roles
  FROM support_cases c JOIN users u ON u.id = c.requester_id LEFT JOIN users a ON a.id = c.assigned_to_id`;

const privileged = new Set<string>(PRIVILEGED_ROLES);

const caseRow = (c: AdminCaseRow) => ({
  id: c.id,
  category: c.category,
  subject: c.subject,
  reference: c.reference,
  status: c.status,
  priority: c.priority,
  requester: { id: c.requester_id, name: c.requester_name, roles: c.requester_roles.filter((r) => !privileged.has(r)) },
  assigned_to: c.assigned_to_id ? { id: c.assigned_to_id, name: c.assigned_name } : null,
  created_at: c.created_at,
  updated_at: c.updated_at,
  resolved_at: c.resolved_at,
});

async function caseDetail(caseId: string) {
  const c = await one<AdminCaseRow>(pool, `${ADMIN_SELECT} WHERE c.id = $1`, [caseId]);
  if (!c) throw notFound();
  const messages = await query<{ id: string; author: string; from_staff: boolean; is_internal: boolean; body: string; created_at: Date }>(
    pool,
    "SELECT m.id, u.full_name AS author, m.from_staff, m.is_internal, m.body, m.created_at FROM support_messages m JOIN users u ON u.id = m.author_id WHERE m.case_id = $1 ORDER BY m.created_at, m.id",
    [c.id],
  );
  return { ...caseRow(c), description: c.description, requester_status: c.requester_status, messages };
}

export function registerSupport(app: FastifyInstance): void {
  // ---------------------------------------------------------------- member
  route(app, "GET", "support/cases/", "required", async (request) => {
    const user = requireMember(request.user);
    // Optional ?category=a,b narrows the list (the assisted matchmaking page shows only its own requests).
    const raw = (request.query as Record<string, string | undefined>).category ?? "";
    const wanted = raw ? raw.split(",").map((c) => c.trim()) : [...CATEGORIES];
    const bad = wanted.filter((c) => !(CATEGORIES as readonly string[]).includes(c));
    if (bad.length) throw new ValidationError({ category: [`"${bad[0]}" is not a valid choice.`] });
    return paginate(
      request,
      async () => (await one<{ n: number }>(pool, "SELECT count(*)::int AS n FROM support_cases WHERE requester_id = $1 AND category = ANY($2)", [user.id, wanted]))!.n,
      async (limit, offset) =>
        (
          await query<CaseRow>(pool, `SELECT ${CASE_COLUMNS} FROM support_cases WHERE requester_id = $1 AND category = ANY($2) ORDER BY updated_at DESC, id LIMIT ${limit} OFFSET ${offset}`, [
            user.id,
            wanted,
          ])
        ).map(memberCase),
    );
  });

  route(app, "POST", "support/cases/", "required", async (request) => {
    const user = requireMember(request.user);
    const body = parse(
      {
        category: choice(CATEGORIES),
        subject: string({ max: 150 }),
        description: string({ max: 4000 }),
        reference: string({ max: 100, required: false, allowBlank: true }),
      },
      request.body,
    );
    const c = await openCase(user.id, body, request);
    return { data: await memberCaseDetail(user.id, c.id), status: 201 };
  });

  route(app, "GET", "support/cases/:id/", "required", async (request) => {
    const user = requireMember(request.user);
    return { data: await memberCaseDetail(user.id, idParam(request)) };
  });

  route(app, "POST", "support/cases/:id/messages/", "required", async (request) => {
    const user = requireMember(request.user);
    const id = idParam(request);
    const body = parse({ body: string({ max: 4000 }) }, request.body);
    await memberReply(user.id, id, body.body);
    return { data: await memberCaseDetail(user.id, id), status: 201 };
  });

  route(app, "POST", "support/cases/:id/close/", "required", async (request) => {
    const user = requireMember(request.user);
    const id = idParam(request);
    await memberClose(user.id, id, request);
    return { data: await memberCaseDetail(user.id, id) };
  });

  // ---------------------------------------------------------------- admin
  route(app, "GET", "admin/support/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "support.view");
    const p = request.query as Record<string, string | undefined>;
    const where: string[] = [];
    const params: unknown[] = [];
    const add = (sql: (n: number) => string, value: unknown) => {
      params.push(value);
      where.push(sql(params.length));
    };
    const status = p.status ?? "active";
    if (status === "active") add((n) => `c.status = ANY($${n})`, [...OPEN_STATUSES]);
    else add((n) => `c.status = $${n}`, status);
    if (p.category) add((n) => `c.category = $${n}`, p.category);
    if (p.priority) add((n) => `c.priority = $${n}`, p.priority);
    if (p.assigned === "me") add((n) => `c.assigned_to_id = $${n}`, admin.user.id);
    else if (p.assigned === "unassigned") where.push("c.assigned_to_id IS NULL");
    if (p.user) {
      if (!isUuid(p.user)) throw new ValidationError({ user: ["Must be a valid UUID."] });
      add((n) => `c.requester_id = $${n}`, p.user.toLowerCase());
    }
    const search = (p.search ?? "").trim();
    if (search) add((n) => `(c.subject ILIKE '%' || replace(replace(replace($${n}, '\\', '\\\\'), '%', '\\%'), '_', '\\_') || '%' OR upper(c.reference) = upper($${n}))`, search);
    const clause = where.join(" AND ");
    return paginate(
      request,
      async () => (await one<{ n: number }>(pool, `SELECT count(*)::int AS n FROM support_cases c WHERE ${clause}`, params))!.n,
      async (limit, offset) => (await query<AdminCaseRow>(pool, `${ADMIN_SELECT} WHERE ${clause} ORDER BY c.created_at, c.id LIMIT ${limit} OFFSET ${offset}`, params)).map(caseRow),
    );
  });

  route(app, "GET", "admin/support/:id/", "required", async (request) => {
    await requireAdmin(request.user, "support.view");
    return { data: await caseDetail(idParam(request)) };
  });

  route(app, "PATCH", "admin/support/:id/update/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "support.manage");
    const id = idParam(request);
    const input = (request.body && typeof request.body === "object" && !Array.isArray(request.body) ? request.body : {}) as Record<string, unknown>;
    const body = parse(
      {
        status: choice(STATUSES, { required: false }),
        priority: choice(PRIORITIES, { required: false }),
        assign_to_me: boolean({ default: false }),
        unassign: boolean({ default: false }),
      },
      input,
    );
    let assigneeId: string | undefined;
    if (input.assignee_id !== undefined) {
      if (!isUuid(input.assignee_id)) throw new ValidationError({ assignee_id: [input.assignee_id === null ? "This field may not be null." : "Must be a valid UUID."] });
      assigneeId = input.assignee_id.toLowerCase();
    }
    await updateCase(id, { status: body.status, priority: body.priority, assigneeId: body.assign_to_me ? admin.user.id : assigneeId, unassign: body.unassign }, admin, request);
    return { data: await caseDetail(id) };
  });

  route(app, "POST", "admin/support/:id/messages/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "support.manage");
    const id = idParam(request);
    const body = parse({ body: string({ max: 4000 }), internal: boolean({ default: false }) }, request.body);
    await staffMessage(id, body.body, body.internal, admin, request);
    return { data: await caseDetail(id), status: 201 };
  });
}
