/**
 * Identity verification API. Port of backend/verification/views.py and admin_api.py.
 *
 * Candidate (/api/v1/candidate/verification/...): only the candidate themselves. Guardians and
 * brokers have no route here.
 *
 * Admin (/api/v1/admin/verification/...):
 * - `verification.review`: the queue, case details and decisions.
 * - `verification.documents`: opening document images, only for the reviewer the case is
 *   assigned to. Images are streamed through the API (no storage URL is ever returned) with
 *   `Cache-Control: private, no-store`, and every opening is audited.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";

import { route } from "../app.js";
import { requireAdmin, requireRole, type AdminContext } from "../auth/permissions.js";
import { AppError, notFound } from "../core/errors.js";
import { paginate } from "../core/pagination.js";
import { getSetting } from "../core/settings.js";
import { boolean, choice, integer, isUuid, parse, string } from "../core/validate.js";
import { one, pool, query } from "../db/pool.js";
import { assign, caseById, decide, DECISIONS, readDocument, statusFor, submitCase, withdrawCase, type CaseRow, type Decision } from "../verification/services.js";

const tooLarge = () => new AppError("The file is too large.", "document_too_large");

/** document_type plus the `front` and optional `back` files of a multipart form (or JSON with no files). */
async function readSubmission(request: FastifyRequest): Promise<{ documentType: string; front: Buffer | null; back: Buffer | null }> {
  if (!request.isMultipart()) {
    const body = (request.body && typeof request.body === "object" ? request.body : {}) as Record<string, unknown>;
    return { documentType: String(body.document_type ?? "").slice(0, 30), front: null, back: null };
  }
  // One byte over the limit is enough to know the file is too large; the stream stops there.
  const maxBytes = Number(await getSetting("verification.max_document_mb")) * 1024 * 1024;
  let documentType = "";
  const files: Record<string, Buffer> = {};
  for await (const part of request.parts({ limits: { fileSize: maxBytes + 1, files: 2, fields: 5, parts: 7 } })) {
    if (part.type === "field") {
      if (part.fieldname === "document_type") documentType = String(part.value ?? "").slice(0, 30);
      continue;
    }
    if ((part.fieldname !== "front" && part.fieldname !== "back") || files[part.fieldname]) {
      part.file.resume();
      continue;
    }
    let data: Buffer;
    try {
      data = await part.toBuffer();
    } catch (error) {
      if ((error as { code?: string }).code === "FST_REQ_FILE_TOO_LARGE") throw tooLarge();
      throw error;
    }
    if (part.file.truncated || data.length > maxBytes) throw tooLarge();
    files[part.fieldname] = data;
  }
  return { documentType, front: files.front ?? null, back: files.back ?? null };
}

// ------------------------------------------------------------------ admin data shapes

interface CaseListRow extends CaseRow {
  profile_code: string | null;
  assigned_name: string | null;
}

const LIST_SELECT = `SELECT c.id, c.user_id, c.document_type, c.status, c.submitted_at, c.assigned_to_id, c.assigned_at, c.decided_by_id,
    c.decided_at, c.decision_reason, c.documents_purged_at, c.version, p.profile_code, a.full_name AS assigned_name
  FROM verification_cases c
  LEFT JOIN candidate_profiles p ON p.owner_user_id = c.user_id
  LEFT JOIN users a ON a.id = c.assigned_to_id`;

const caseRow = (c: CaseListRow) => ({
  id: c.id,
  profile_code: c.profile_code,
  document_type: c.document_type,
  status: c.status,
  submitted_at: c.submitted_at,
  assigned_to: c.assigned_to_id ? { id: c.assigned_to_id, name: c.assigned_name } : null,
  decided_at: c.decided_at,
  version: c.version,
});

async function caseDetail(caseId: string, admin: AdminContext) {
  const c = await one<CaseListRow & { decided_name: string | null; applicant_name: string; date_of_birth: string | null; profile_status: string | null }>(
    pool,
    `SELECT c.id, c.user_id, c.document_type, c.status, c.submitted_at, c.assigned_to_id, c.assigned_at, c.decided_by_id,
        c.decided_at, c.decision_reason, c.documents_purged_at, c.version, p.profile_code, a.full_name AS assigned_name,
        d.full_name AS decided_name, u.full_name AS applicant_name, to_char(p.date_of_birth, 'YYYY-MM-DD') AS date_of_birth, p.status AS profile_status
      FROM verification_cases c
      JOIN users u ON u.id = c.user_id
      LEFT JOIN candidate_profiles p ON p.owner_user_id = c.user_id
      LEFT JOIN users a ON a.id = c.assigned_to_id
      LEFT JOIN users d ON d.id = c.decided_by_id
      WHERE c.id = $1`,
    [caseId],
  );
  if (!c) throw notFound();
  const canOpen = admin.permissions.has("verification.documents") && c.assigned_to_id === admin.user.id && c.status === "pending" && !c.documents_purged_at;
  const documents = await query<{ id: string; side: string; content_type: string; size_bytes: number }>(
    pool,
    "SELECT id, side, content_type, size_bytes FROM verification_documents WHERE case_id = $1 ORDER BY side",
    [c.id],
  );
  const earlier = await query<CaseRow>(
    pool,
    "SELECT status, document_type, submitted_at, decided_at, decision_reason FROM verification_cases WHERE user_id = $1 AND id <> $2 ORDER BY submitted_at DESC LIMIT 10",
    [c.user_id, c.id],
  );
  return {
    ...caseRow(c),
    decision_reason: c.decision_reason,
    decided_by: c.decided_by_id ? c.decided_name : null,
    // Only what is needed to compare with the document.
    applicant: { full_name: c.applicant_name, date_of_birth: c.date_of_birth, profile_status: c.profile_status },
    documents: canOpen ? documents.map((d) => ({ id: d.id, side: d.side, content_type: d.content_type, size_bytes: d.size_bytes })) : [],
    document_count: documents.length,
    can_open_documents: canOpen,
    documents_purged: Boolean(c.documents_purged_at),
    history: earlier.map((e) => ({ status: e.status, document_type: e.document_type, submitted_at: e.submitted_at, decided_at: e.decided_at, reason: e.decision_reason })),
  };
}

function caseIdParam(request: FastifyRequest, name = "caseId"): string {
  const id = (request.params as Record<string, string>)[name];
  if (!isUuid(id)) throw notFound();
  return id.toLowerCase();
}

export function registerVerification(app: FastifyInstance): void {
  // ---------------------------------------------------------------- candidate
  route(app, "GET", "candidate/verification/", "required", async (request) => {
    const user = requireRole(request.user, "candidate");
    return { data: await statusFor(user.id) };
  });

  route(app, "POST", "candidate/verification/", "required", async (request) => {
    const user = requireRole(request.user, "candidate");
    const { documentType, front, back } = await readSubmission(request);
    await submitCase(user.id, documentType, front, back, request);
    return { data: await statusFor(user.id), status: 201 };
  });

  route(app, "POST", "candidate/verification/:caseId/withdraw/", "required", async (request) => {
    const user = requireRole(request.user, "candidate");
    await withdrawCase(user.id, caseIdParam(request), request);
    return { data: await statusFor(user.id) };
  });

  // ---------------------------------------------------------------- admin
  route(app, "GET", "admin/verification/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "verification.review");
    const p = request.query as Record<string, string | undefined>;
    const where = ["c.status = $1"];
    const params: unknown[] = [p.status ?? "pending"];
    if (p.assigned === "me") {
      params.push(admin.user.id);
      where.push(`c.assigned_to_id = $${params.length}`);
    } else if (p.assigned === "unassigned") where.push("c.assigned_to_id IS NULL");
    if (p.document_type) {
      params.push(p.document_type);
      where.push(`c.document_type = $${params.length}`);
    }
    const search = (p.search ?? "").trim();
    if (search) {
      params.push(search);
      where.push(`c.user_id IN (SELECT owner_user_id FROM candidate_profiles WHERE upper(profile_code) = upper($${params.length}))`);
    }
    const clause = where.join(" AND ");
    return paginate(
      request,
      async () => (await one<{ n: number }>(pool, `SELECT count(*)::int AS n FROM verification_cases c WHERE ${clause}`, params))!.n,
      async (limit, offset) =>
        (await query<CaseListRow>(pool, `${LIST_SELECT} WHERE ${clause} ORDER BY c.submitted_at, c.id LIMIT ${limit} OFFSET ${offset}`, params)).map(caseRow),
    );
  });

  route(app, "GET", "admin/verification/:caseId/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "verification.review");
    return { data: await caseDetail(caseIdParam(request), admin) };
  });

  route(app, "POST", "admin/verification/:caseId/assign/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "verification.review");
    const id = caseIdParam(request);
    const body = parse({ release: boolean({ default: false }) }, request.body);
    await assign(id, admin, body.release, request);
    return { data: await caseDetail(id, admin) };
  });

  route(app, "POST", "admin/verification/:caseId/decision/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "verification.review");
    const id = caseIdParam(request);
    const raw = (request.body && typeof request.body === "object" ? request.body : {}) as Record<string, unknown>;
    const body = parse(
      {
        decision: choice(Object.keys(DECISIONS) as Decision[]),
        reason: string({ max: 500, required: false, allowBlank: true }),
        ...("version" in raw ? { version: integer({ min: 1 }) } : {}),
      },
      request.body,
    ) as { decision: Decision; reason: string; version?: number };
    await decide(id, body.decision, body.reason, body.version, admin, request);
    return { data: await caseDetail(id, admin) };
  });

  route(app, "GET", "admin/verification/:caseId/documents/:documentId/", "required", async (request, reply) => {
    const admin = await requireAdmin(request.user, "verification.documents");
    const row = await caseById(pool, caseIdParam(request));
    if (!row) throw notFound();
    const documentId = caseIdParam(request, "documentId");
    const { data, contentType } = await readDocument(row, documentId, admin, request);
    reply.header("content-type", contentType).header("cache-control", "private, no-store").header("x-content-type-options", "nosniff").header("content-disposition", "inline");
    reply.send(data);
    return { data: null };
  });
}
