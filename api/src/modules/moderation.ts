/**
 * Reports, restrictions and appeals. Port of backend/moderation/views.py and admin_api.py.
 *
 * Members: file reports and see their status only (never moderator notes or what happened to the
 * other member), see restrictions on their own account (without the internal reason) and appeal.
 *
 * Admin: `reports.review` sees the queue and case details; `moderation.act` warns, restricts,
 * suspends and lifts actions. Appeals go to moderators (actions) or profile reviewers
 * (rejections). Contact details are never included and there is no access to conversations.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";

import { route } from "../app.js";
import { PRIVILEGED_ROLES, requireAdmin, requireMember, type AdminContext } from "../auth/permissions.js";
import { notFound, ValidationError } from "../core/errors.js";
import { paginate } from "../core/pagination.js";
import { boolean, choice, isUuid, parse, string } from "../core/validate.js";
import { one, pool, query } from "../db/pool.js";
import { ACTIONS, closeReport, LIFTABLE, liftAction, OPEN_STATUSES, takeAction, takeReport, type ActionRow } from "../moderation/actions.js";
import { APPEAL_COLUMNS, APPEAL_STATUSES, appealableActions, decideAppeal, KINDS, PERMISSION_FOR_KIND, submitAppeal, windowOpen, type AppealKind, type AppealRow } from "../moderation/appeals.js";
import { actionFor, describe, submitThroughLink } from "../moderation/appealLinks.js";
import { createReport, REPORT_CATEGORIES } from "../moderation/reports.js";

// ------------------------------------------------------------------ member data shapes

export interface OwnReportRow {
  id: string;
  category: string;
  target_kind: string;
  profile_code: string | null;
  status: string;
  created_at: Date;
  resolved_at: Date | null;
}

export const OWN_REPORT_SELECT = `SELECT r.id, r.category, r.target_kind, p.profile_code, r.status, r.created_at, r.resolved_at
  FROM reports r LEFT JOIN candidate_profiles p ON p.id = r.target_profile_id`;

export const ownReport = (r: OwnReportRow) => ({
  id: r.id,
  category: r.category,
  target_kind: r.target_kind,
  profile_code: r.profile_code,
  status: r.status,
  created_at: r.created_at,
  closed_at: r.resolved_at,
});

/** The appellant's view: status and the decision reason, never who decided. */
export const ownAppeal = (a: AppealRow) => ({
  id: a.id,
  kind: a.kind,
  moderation_action_id: a.moderation_action_id,
  status: a.status,
  statement: a.statement,
  decision_reason: a.status !== "open" ? a.decision_reason : "",
  created_at: a.created_at,
  decided_at: a.decided_at,
});

function reportBody(body: unknown) {
  const input = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  const errors: Record<string, string[]> = {};
  const uuidField = (name: string): string | undefined => {
    const value = input[name];
    if (value === undefined) return undefined;
    if (value === null) {
      errors[name] = ["This field may not be null."];
      return undefined;
    }
    if (!isUuid(value)) {
      errors[name] = ["Must be a valid UUID."];
      return undefined;
    }
    return value.toLowerCase();
  };
  let base: { category: string; description: string; content_ref: string } | undefined;
  try {
    base = parse(
      {
        category: choice(REPORT_CATEGORIES),
        description: string({ max: 2000 }),
        content_ref: string({ max: 100, required: false, allowBlank: true }),
      },
      input,
    );
  } catch (error) {
    if (!(error instanceof ValidationError)) throw error;
    Object.assign(errors, error.fields);
  }
  const profileId = uuidField("profile_id");
  const userId = uuidField("user_id");
  if (!Object.keys(errors).length && Boolean(profileId) === Boolean(userId)) errors.profile_id = ["Give either a profile or an account."];
  if (Object.keys(errors).length) throw new ValidationError(errors);
  return { ...base!, profileId, userId };
}

// ------------------------------------------------------------------ admin data shapes

async function person(userId: string) {
  const row = await one<{ id: string; full_name: string; status: string; profile_code: string | null; roles: string[] }>(
    pool,
    `SELECT u.id, u.full_name, u.status, p.profile_code,
        COALESCE((SELECT array_agg(r.code ORDER BY r.code) FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id AND ur.revoked_at IS NULL), '{}') AS roles
      FROM users u LEFT JOIN candidate_profiles p ON p.owner_user_id = u.id WHERE u.id = $1`,
    [userId],
  );
  if (!row) return null;
  const privileged = new Set<string>(PRIVILEGED_ROLES);
  return { id: row.id, name: row.full_name, status: row.status, roles: row.roles.filter((r) => !privileged.has(r)), profile_code: row.profile_code };
}

interface ReportRow {
  id: string;
  category: string;
  target_kind: string;
  target_user_id: string;
  target_name: string;
  status: string;
  assigned_name: string | null;
  created_at: Date;
}

const REPORT_SELECT = `SELECT r.id, r.category, r.target_kind, r.target_user_id, t.full_name AS target_name, r.status, a.full_name AS assigned_name, r.created_at
  FROM reports r JOIN users t ON t.id = r.target_user_id LEFT JOIN users a ON a.id = r.assigned_to_id`;

const reportRow = (r: ReportRow) => ({
  id: r.id,
  category: r.category,
  target_kind: r.target_kind,
  target: { id: r.target_user_id, name: r.target_name },
  status: r.status,
  assigned_to: r.assigned_name,
  created_at: r.created_at,
});

type ActionWithName = ActionRow & { created_by_name: string };
const ACTION_SELECT = `SELECT m.id, m.target_user_id, m.report_id, m.action, m.reason, m.created_by_id, m.created_at, m.ends_at, m.lifted_at, m.lifted_by_id,
    m.lift_reason, c.full_name AS created_by_name
  FROM moderation_actions m JOIN users c ON c.id = m.created_by_id`;

const actionRow = (a: ActionWithName) => ({
  id: a.id,
  user_id: a.target_user_id,
  action: a.action,
  reason: a.reason,
  report_id: a.report_id,
  created_by: a.created_by_name,
  created_at: a.created_at,
  ends_at: a.ends_at,
  lifted_at: a.lifted_at,
  lift_reason: a.lift_reason,
  active: !a.lifted_at && LIFTABLE.includes(a.action) && (!a.ends_at || a.ends_at.getTime() > Date.now()),
});

async function reportDetail(reportId: string) {
  const r = await one<
    ReportRow & {
      description: string;
      content_ref: string;
      profile_code: string | null;
      reporter_id: string;
      resolution_note: string;
      resolved_by_id: string | null;
      resolved_name: string | null;
      resolved_at: Date | null;
      malicious: boolean;
    }
  >(
    pool,
    `SELECT r.id, r.category, r.target_kind, r.target_user_id, t.full_name AS target_name, r.status, a.full_name AS assigned_name, r.created_at,
        r.description, r.content_ref, p.profile_code, r.reporter_id, r.resolution_note, r.resolved_by_id, d.full_name AS resolved_name, r.resolved_at, r.malicious
      FROM reports r JOIN users t ON t.id = r.target_user_id LEFT JOIN users a ON a.id = r.assigned_to_id
      LEFT JOIN users d ON d.id = r.resolved_by_id LEFT JOIN candidate_profiles p ON p.id = r.target_profile_id
      WHERE r.id = $1`,
    [reportId],
  );
  if (!r) throw notFound();
  const against = await query<{ status: string; n: number }>(pool, "SELECT status, count(*)::int AS n FROM reports WHERE target_user_id = $1 AND id <> $2 GROUP BY status", [
    r.target_user_id,
    r.id,
  ]);
  const badFaith = (await one<{ n: number }>(pool, "SELECT count(*)::int AS n FROM reports WHERE reporter_id = $1 AND malicious", [r.reporter_id]))!.n;
  const actions = await query<ActionWithName>(pool, `${ACTION_SELECT} WHERE m.target_user_id = $1 ORDER BY m.created_at DESC LIMIT 20`, [r.target_user_id]);
  return {
    ...reportRow(r),
    description: r.description,
    content_ref: r.content_ref,
    profile_code: r.profile_code,
    reporter: { ...(await person(r.reporter_id)), dismissed_in_bad_faith: badFaith },
    target: await person(r.target_user_id),
    resolution_note: r.resolution_note,
    resolved_by: r.resolved_by_id ? r.resolved_name : null,
    resolved_at: r.resolved_at,
    malicious: r.malicious,
    other_reports_against_target: Object.fromEntries(against.map((row) => [row.status, row.n])),
    actions_on_target: actions.map(actionRow),
  };
}

const appealKinds = (admin: AdminContext): AppealKind[] => KINDS.filter((kind) => admin.permissions.has(PERMISSION_FOR_KIND[kind]));

async function appealRow(a: AppealRow) {
  const action = a.moderation_action_id ? await one<ActionWithName>(pool, `${ACTION_SELECT} WHERE m.id = $1`, [a.moderation_action_id]) : undefined;
  const profile = a.profile_id ? await one<{ profile_code: string }>(pool, "SELECT profile_code FROM candidate_profiles WHERE id = $1", [a.profile_id]) : undefined;
  return {
    id: a.id,
    kind: a.kind,
    status: a.status,
    member: await person(a.user_id),
    profile_code: profile?.profile_code ?? null,
    moderation_action: action ? actionRow(action) : null,
    statement: a.statement,
    decided_by: a.decided_by_id ? await person(a.decided_by_id) : null,
    decision_reason: a.decision_reason,
    created_at: a.created_at,
    decided_at: a.decided_at,
  };
}

async function visibleAppeal(admin: AdminContext, id: string): Promise<AppealRow> {
  const row = await one<AppealRow>(pool, `SELECT ${APPEAL_COLUMNS} FROM moderation_appeals WHERE id = $1 AND kind = ANY($2)`, [id, appealKinds(admin)]);
  if (!row) throw notFound();
  return row;
}

function idParam(request: FastifyRequest, name = "id"): string {
  const id = (request.params as Record<string, string>)[name];
  if (!isUuid(id)) throw notFound();
  return id.toLowerCase();
}

export function registerModeration(app: FastifyInstance): void {
  // ---------------------------------------------------------------- member
  route(app, "GET", "reports/", "required", async (request) => {
    const user = requireMember(request.user);
    return paginate(
      request,
      async () => (await one<{ n: number }>(pool, "SELECT count(*)::int AS n FROM reports WHERE reporter_id = $1", [user.id]))!.n,
      async (limit, offset) =>
        (await query<OwnReportRow>(pool, `${OWN_REPORT_SELECT} WHERE r.reporter_id = $1 ORDER BY r.created_at DESC, r.id LIMIT ${limit} OFFSET ${offset}`, [user.id])).map(ownReport),
    );
  });

  route(app, "POST", "reports/", "required", async (request) => {
    const user = requireMember(request.user);
    const body = reportBody(request.body);
    const id = await createReport(
      user.id,
      { category: body.category, description: body.description, profileId: body.profileId, userId: body.userId, contentRef: body.content_ref },
      request,
    );
    const row = (await one<OwnReportRow>(pool, `${OWN_REPORT_SELECT} WHERE r.id = $1`, [id]))!;
    return { data: ownReport(row), message: "Thank you. Our team will review your report.", status: 201 };
  });

  route(app, "GET", "account/restrictions/", "required", async (request) => {
    const user = requireMember(request.user);
    const appealed = new Set(
      (await query<{ moderation_action_id: string }>(pool, "SELECT moderation_action_id FROM moderation_appeals WHERE user_id = $1 AND moderation_action_id IS NOT NULL", [user.id])).map(
        (r) => r.moderation_action_id,
      ),
    );
    const rows = [];
    for (const action of await appealableActions(user.id)) {
      rows.push({
        id: action.id,
        action: action.action,
        created_at: action.created_at,
        ends_at: action.ends_at,
        appealed: appealed.has(action.id),
        can_appeal: !appealed.has(action.id) && (await windowOpen(action.created_at)),
      });
    }
    return { data: rows };
  });

  route(app, "GET", "account/appeals/", "required", async (request) => {
    const user = requireMember(request.user);
    return paginate(
      request,
      async () => (await one<{ n: number }>(pool, "SELECT count(*)::int AS n FROM moderation_appeals WHERE user_id = $1", [user.id]))!.n,
      async (limit, offset) =>
        (await query<AppealRow>(pool, `SELECT ${APPEAL_COLUMNS} FROM moderation_appeals WHERE user_id = $1 ORDER BY created_at DESC, id LIMIT ${limit} OFFSET ${offset}`, [user.id])).map(ownAppeal),
    );
  });

  route(app, "POST", "account/appeals/", "required", async (request) => {
    const user = requireMember(request.user);
    const input = (request.body && typeof request.body === "object" && !Array.isArray(request.body) ? request.body : {}) as Record<string, unknown>;
    const body = parse({ kind: choice(KINDS), statement: string({ max: 2000 }) }, input);
    const actionId = input.moderation_action_id;
    if (actionId !== undefined && actionId !== null && !isUuid(actionId)) throw new ValidationError({ moderation_action_id: ["Must be a valid UUID."] });
    if (body.kind === "moderation_action" && !actionId) throw new ValidationError({ moderation_action_id: ["Choose the decision to appeal."] });
    const appeal = await submitAppeal(user.id, { kind: body.kind, statement: body.statement, moderationActionId: (actionId as string | null | undefined)?.toLowerCase() ?? null }, request);
    return { data: ownAppeal(appeal), message: "Your appeal was received. We will tell you the outcome.", status: 201 };
  });

  // ---------------------------------------------------------------- appeal links (suspended members)
  // Public: a suspended member cannot sign in. The signed token from the suspension notice is the
  // only credential, and it reaches only its own suspension. POST only, so the token never sits
  // in a URL query string or an access log. Throttled like sign-in.
  route(
    app,
    "POST",
    "appeal-link/check/",
    "none",
    async (request) => {
      const body = parse({ token: string({ max: 1000 }) }, request.body);
      return { data: await describe(await actionFor(body.token)) };
    },
    { scope: "auth" },
  );

  route(
    app,
    "POST",
    "appeal-link/",
    "none",
    async (request) => {
      const body = parse({ token: string({ max: 1000 }), statement: string({ max: 2000 }) }, request.body);
      const appeal = await submitThroughLink(body.token, body.statement, request);
      return { data: ownAppeal(appeal), message: "Your appeal was received. We will tell you the outcome.", status: 201 };
    },
    { scope: "auth" },
  );

  // ---------------------------------------------------------------- admin: reports
  route(app, "GET", "admin/reports/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "reports.review");
    const p = request.query as Record<string, string | undefined>;
    const where: string[] = [];
    const params: unknown[] = [];
    const add = (sql: string, value: unknown) => {
      params.push(value);
      where.push(sql.replace("?", `$${params.length}`));
    };
    const status = p.status ?? "active";
    if (status === "active") add("r.status = ANY(?)", [...OPEN_STATUSES]);
    else add("r.status = ?", status);
    if (p.category) add("r.category = ?", p.category);
    if (p.target_kind) add("r.target_kind = ?", p.target_kind);
    if (p.assigned === "me") add("r.assigned_to_id = ?", admin.user.id);
    else if (p.assigned === "unassigned") where.push("r.assigned_to_id IS NULL");
    if (p.user) {
      if (!isUuid(p.user)) throw new ValidationError({ user: ["Must be a valid UUID."] });
      params.push(p.user.toLowerCase());
      where.push(`(r.target_user_id = $${params.length} OR r.reporter_id = $${params.length})`);
    }
    const search = (p.search ?? "").trim();
    if (search) add("r.target_profile_id IN (SELECT id FROM candidate_profiles WHERE upper(profile_code) = upper(?))", search);
    const clause = where.join(" AND ");
    return paginate(
      request,
      async () => (await one<{ n: number }>(pool, `SELECT count(*)::int AS n FROM reports r WHERE ${clause}`, params))!.n,
      async (limit, offset) => (await query<ReportRow>(pool, `${REPORT_SELECT} WHERE ${clause} ORDER BY r.created_at, r.id LIMIT ${limit} OFFSET ${offset}`, params)).map(reportRow),
    );
  });

  route(app, "GET", "admin/reports/:id/", "required", async (request) => {
    await requireAdmin(request.user, "reports.review");
    return { data: await reportDetail(idParam(request)) };
  });

  route(app, "POST", "admin/reports/:id/take/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "reports.review");
    const id = idParam(request);
    await takeReport(id, admin, request);
    return { data: await reportDetail(id) };
  });

  route(app, "POST", "admin/reports/:id/close/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "reports.review");
    const id = idParam(request);
    const body = parse(
      { outcome: choice(["resolved", "dismissed"] as const), note: string({ max: 1000, allowBlank: true }), malicious: boolean({ default: false }) },
      request.body,
    );
    await closeReport(id, body, admin, request);
    return { data: await reportDetail(id) };
  });

  // ---------------------------------------------------------------- admin: moderation actions
  route(app, "GET", "admin/moderation/actions/", "required", async (request) => {
    await requireAdmin(request.user, "reports.review", "moderation.act");
    const userId = (request.query as Record<string, string | undefined>).user;
    if (userId !== undefined && !isUuid(userId)) throw new ValidationError({ user: ["Must be a valid UUID."] });
    const clause = userId ? "WHERE m.target_user_id = $1" : "";
    const params = userId ? [userId.toLowerCase()] : [];
    return paginate(
      request,
      async () => (await one<{ n: number }>(pool, `SELECT count(*)::int AS n FROM moderation_actions m ${clause}`, params))!.n,
      async (limit, offset) => (await query<ActionWithName>(pool, `${ACTION_SELECT} ${clause} ORDER BY m.created_at DESC, m.id LIMIT ${limit} OFFSET ${offset}`, params)).map(actionRow),
    );
  });

  route(app, "POST", "admin/moderation/actions/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "moderation.act");
    const input = (request.body && typeof request.body === "object" && !Array.isArray(request.body) ? request.body : {}) as Record<string, unknown>;
    const errors: Record<string, string[]> = {};
    let base: { action: string; reason: string } | undefined;
    try {
      base = parse({ action: choice(ACTIONS), reason: string({ max: 1000, allowBlank: true }) }, input);
    } catch (error) {
      if (!(error instanceof ValidationError)) throw error;
      Object.assign(errors, error.fields);
    }
    if (input.user_id === undefined || input.user_id === null) errors.user_id = [input.user_id === null ? "This field may not be null." : "This field is required."];
    else if (!isUuid(input.user_id)) errors.user_id = ["Must be a valid UUID."];
    let days: number | null = null;
    if (input.days !== undefined && input.days !== null && input.days !== "") {
      const n = typeof input.days === "number" ? input.days : typeof input.days === "string" && /^\s*-?\d+\s*$/.test(input.days) ? Number(input.days) : NaN;
      if (!Number.isInteger(n)) errors.days = ["A valid integer is required."];
      else if (n < 1) errors.days = ["Ensure this value is greater than or equal to 1."];
      else days = n;
    }
    if (input.report_id !== undefined && input.report_id !== null && !isUuid(input.report_id)) errors.report_id = ["Must be a valid UUID."];
    if (Object.keys(errors).length) throw new ValidationError(errors);
    const id = await takeAction(
      {
        targetId: (input.user_id as string).toLowerCase(),
        action: base!.action,
        reason: base!.reason,
        days,
        reportId: typeof input.report_id === "string" ? input.report_id.toLowerCase() : null,
      },
      admin,
      request,
    );
    return { data: actionRow((await one<ActionWithName>(pool, `${ACTION_SELECT} WHERE m.id = $1`, [id]))!), status: 201 };
  });

  route(app, "POST", "admin/moderation/actions/:id/lift/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "moderation.act");
    const id = idParam(request);
    const body = parse({ reason: string({ max: 1000, allowBlank: true }) }, request.body);
    await liftAction(id, body.reason, admin, request);
    return { data: actionRow((await one<ActionWithName>(pool, `${ACTION_SELECT} WHERE m.id = $1`, [id]))!) };
  });

  // ---------------------------------------------------------------- admin: appeals
  route(app, "GET", "admin/appeals/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "moderation.act", "profiles.review");
    const status = (request.query as Record<string, string | undefined>).status ?? "open";
    const params: unknown[] = [appealKinds(admin)];
    let clause = "kind = ANY($1)";
    if ((APPEAL_STATUSES as readonly string[]).includes(status)) {
      params.push(status);
      clause += " AND status = $2";
    }
    return paginate(
      request,
      async () => (await one<{ n: number }>(pool, `SELECT count(*)::int AS n FROM moderation_appeals WHERE ${clause}`, params))!.n,
      async (limit, offset) => {
        const rows = await query<AppealRow>(pool, `SELECT ${APPEAL_COLUMNS} FROM moderation_appeals WHERE ${clause} ORDER BY created_at, id LIMIT ${limit} OFFSET ${offset}`, params);
        const out = [];
        for (const row of rows) out.push(await appealRow(row));
        return out;
      },
    );
  });

  route(app, "GET", "admin/appeals/:id/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "moderation.act", "profiles.review");
    return { data: await appealRow(await visibleAppeal(admin, idParam(request))) };
  });

  route(app, "POST", "admin/appeals/:id/decision/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "moderation.act", "profiles.review");
    const id = idParam(request);
    await visibleAppeal(admin, id);
    const body = parse({ decision: choice(["uphold", "overturn"] as const), reason: string({ max: 1000, allowBlank: true }) }, request.body);
    await decideAppeal(id, body.decision, body.reason, admin, request);
    return { data: await appealRow(await visibleAppeal(admin, id)) };
  });
}

