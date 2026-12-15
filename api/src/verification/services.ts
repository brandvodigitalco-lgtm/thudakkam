/**
 * Identity verification workflow (port of backend/verification/services.py). Manual review only:
 * no provider is integrated (decision D-4).
 *
 * Candidate: one case at a time (document type + front, optional back image).
 * Verification admin: claim a pending case, open its documents (assigned reviewer only), decide.
 * Files are re-encoded (no EXIF), encrypted with Fernet (FIELD_ENCRYPTION_KEY, readable by the
 * Django code) and written to the private identity-documents bucket under opaque keys. Every
 * step is audited; document contents never reach logs, audit entries or notifications.
 */
import { createHash, randomUUID } from "node:crypto";

import type { FastifyRequest } from "fastify";

import type { AdminContext } from "../auth/permissions.js";
import { cleanImage } from "../candidates/photos.js";
import { config } from "../config.js";
import { audit } from "../core/audit.js";
import { AppError, conflict, forbidden, notFound } from "../core/errors.js";
import { fernetDecryptBytes, fernetEncrypt } from "../core/fernet.js";
import { getSetting } from "../core/settings.js";
import { one, pool, query, transaction, type Db } from "../db/pool.js";
import { notify } from "../notifications/notify.js";
import { storage } from "../storage/storage.js";

export const DOCUMENT_TYPES = ["passport", "driving_licence", "voter_id", "pan_card", "aadhaar_masked"] as const;
export const DECISIONS = { approve: "approved", reject: "rejected", request_resubmission: "resubmission_required" } as const;
export type Decision = keyof typeof DECISIONS;
const TARGET = "verification.verificationcase";

export interface CaseRow {
  id: string;
  user_id: string;
  document_type: string;
  status: string;
  submitted_at: Date;
  assigned_to_id: string | null;
  assigned_at: Date | null;
  decided_by_id: string | null;
  decided_at: Date | null;
  decision_reason: string;
  documents_purged_at: Date | null;
  version: number;
}

export const CASE_COLUMNS =
  "id, user_id, document_type, status, submitted_at, assigned_to_id, assigned_at, decided_by_id, decided_at, decision_reason, documents_purged_at, version";

export async function caseById(db: Db, id: string, lock = false): Promise<CaseRow | undefined> {
  return one<CaseRow>(db, `SELECT ${CASE_COLUMNS} FROM verification_cases WHERE id = $1${lock ? " FOR UPDATE" : ""}`, [id]);
}

// ------------------------------------------------------------------ status

/** The candidate's verification summary. `verified` is true once any case was approved. */
export async function statusFor(userId: string) {
  const cases = await query<CaseRow>(pool, `SELECT ${CASE_COLUMNS} FROM verification_cases WHERE user_id = $1 ORDER BY submitted_at DESC, id`, [userId]);
  const latest = cases[0];
  const verified = cases.some((c) => c.status === "approved");
  return {
    status: !latest ? "not_started" : verified ? "verified" : latest.status,
    verified,
    can_submit: Boolean(await getSetting("verification.enabled")) && !verified && !cases.some((c) => c.status === "pending"),
    document_types: await getSetting("verification.document_types"),
    latest: latest
      ? {
          id: latest.id,
          document_type: latest.document_type,
          status: latest.status,
          submitted_at: latest.submitted_at,
          decided_at: latest.decided_at,
          // The reason is meant for the candidate; the reviewer's identity is not shown.
          reason: latest.decision_reason,
        }
      : null,
  };
}

export async function isVerified(userId: string): Promise<boolean> {
  return Boolean(await one(pool, "SELECT 1 FROM verification_cases WHERE user_id = $1 AND status = 'approved' LIMIT 1", [userId]));
}

// ------------------------------------------------------------------ candidate submission

const invalidType = () => new AppError("Upload a JPEG, PNG or WebP image.", "document_type_invalid");

async function cleanDocument(raw: Buffer): Promise<{ data: Buffer; contentType: string }> {
  const maxBytes = (await getSetting("verification.max_document_mb")) * 1024 * 1024;
  if (raw.length > maxBytes) throw new AppError("The file is too large.", "document_too_large");
  try {
    const image = await cleanImage(raw); // re-encoded: drops EXIF (location, device) metadata
    return { data: image.data, contentType: image.contentType };
  } catch {
    throw invalidType();
  }
}

export async function submitCase(userId: string, documentType: string, front: Buffer | null, back: Buffer | null, request: FastifyRequest): Promise<string> {
  if (!(await getSetting("verification.enabled"))) throw new AppError("Identity verification is not available right now.", "verification_disabled");
  const accepted = (await getSetting("verification.document_types")) as string[];
  if (!accepted.includes(documentType) || !(DOCUMENT_TYPES as readonly string[]).includes(documentType)) {
    throw new AppError("Choose an accepted document type.", "document_type_not_accepted");
  }
  if (!front) throw new AppError("Upload the front of the document.", "document_required");
  if (await isVerified(userId)) throw conflict("Your identity is already verified.", "already_verified");
  const today = (await one<{ n: number }>(pool, "SELECT count(*)::int AS n FROM verification_cases WHERE user_id = $1 AND created_at >= now() - interval '1 day'", [userId]))!.n;
  if (today >= (await getSetting("verification.submissions_per_day"))) throw new AppError("You have reached today's limit. Try again tomorrow.", "rate_limited", 429);
  const files: [string, Buffer][] = [["front", front], ...(back ? [["back", back] as [string, Buffer]] : [])];
  const cleaned: { side: string; data: Buffer; contentType: string }[] = [];
  for (const [side, raw] of files) cleaned.push({ side, ...(await cleanDocument(raw)) });
  const caseId = randomUUID();
  const written: string[] = [];
  try {
    await transaction(async (db) => {
      try {
        await query(
          db,
          `INSERT INTO verification_cases (id, created_at, updated_at, document_type, status, submitted_at, assigned_at, decided_at, decision_reason,
             documents_purged_at, version, assigned_to_id, decided_by_id, user_id)
           VALUES ($1, now(), now(), $2, 'pending', now(), NULL, NULL, '', NULL, 1, NULL, NULL, $3)`,
          [caseId, documentType, userId],
        );
      } catch (error) {
        if ((error as { code?: string }).code === "23505") throw conflict("You already have a verification request waiting for review.", "verification_pending");
        throw error;
      }
      for (const doc of cleaned) {
        const id = randomUUID();
        const key = `identity/${caseId.replace(/-/g, "")}/${id.replace(/-/g, "")}.bin`;
        await storage().save("identityDocs", key, Buffer.from(fernetEncrypt(config.fieldEncryptionKey, doc.data), "ascii"), "application/octet-stream");
        written.push(key);
        await query(
          db,
          `INSERT INTO verification_documents (id, created_at, updated_at, side, file, content_type, size_bytes, sha256, case_id)
           VALUES ($1, now(), now(), $2, $3, $4, $5, $6, $7)`,
          [id, doc.side, key, doc.contentType, doc.data.length, createHash("sha256").update(doc.data).digest("hex"), caseId],
        );
      }
      await audit(
        db,
        "verification.submitted",
        { actorId: userId, actorRole: "candidate", targetType: TARGET, targetId: caseId, after: { document_type: documentType, files: cleaned.length } },
        request,
      );
    });
  } catch (error) {
    await removeFiles(written, request);
    throw error;
  }
  return caseId;
}

export async function withdrawCase(userId: string, caseId: string, request: FastifyRequest): Promise<void> {
  const keys = await transaction(async (db) => {
    const row = await one<CaseRow>(db, `SELECT ${CASE_COLUMNS} FROM verification_cases WHERE id = $1 AND user_id = $2 FOR UPDATE`, [caseId, userId]);
    if (!row) throw notFound();
    if (row.status !== "pending") throw conflict("Only a request waiting for review can be withdrawn.", "invalid_state");
    await query(db, "UPDATE verification_cases SET status = 'withdrawn', version = version + 1, updated_at = now() WHERE id = $1", [caseId]);
    await audit(db, "verification.withdrawn", { actorId: userId, actorRole: "candidate", targetType: TARGET, targetId: caseId }, request);
    return markPurged(db, caseId);
  });
  await removeFiles(keys, request);
}

// ------------------------------------------------------------------ admin

export async function assign(caseId: string, admin: AdminContext, release: boolean, request: FastifyRequest): Promise<void> {
  await transaction(async (db) => {
    const row = await caseById(db, caseId, true);
    if (!row) throw notFound();
    if (row.status !== "pending") throw conflict("This case has already been decided.", "invalid_state");
    if (row.user_id === admin.user.id) throw forbidden("You cannot review your own verification.", "self_action_forbidden");
    const isSuper = admin.user.roles.has("super_admin");
    const before = row.assigned_to_id;
    let after: string | null;
    if (release) {
      if (row.assigned_to_id !== admin.user.id && !isSuper) throw forbidden("This case is assigned to another reviewer.", "not_assigned");
      after = null;
    } else {
      if (row.assigned_to_id && row.assigned_to_id !== admin.user.id && !isSuper) throw conflict("Another reviewer has already taken this case.", "already_assigned");
      after = admin.user.id;
    }
    await query(db, `UPDATE verification_cases SET assigned_to_id = $2, assigned_at = ${after ? "now()" : "NULL"}, updated_at = now() WHERE id = $1`, [caseId, after]);
    await audit(
      db,
      release ? "verification.released" : "verification.assigned",
      { actorId: admin.user.id, actorRole: admin.role, targetType: TARGET, targetId: caseId, before: { assigned_to: before }, after: { assigned_to: after } },
      request,
    );
  });
}

function requireAssigned(row: CaseRow, actorId: string): void {
  if (row.assigned_to_id !== actorId) throw forbidden("Only the reviewer this case is assigned to can open its documents.", "not_assigned");
}

/** Decrypted bytes for the assigned reviewer. Every opening is audited (no content logged). */
export async function readDocument(row: CaseRow, documentId: string, admin: AdminContext, request: FastifyRequest): Promise<{ data: Buffer; contentType: string }> {
  requireAssigned(row, admin.user.id);
  if (row.status !== "pending" || row.documents_purged_at) throw new AppError("The documents for this case are no longer available.", "documents_unavailable");
  const doc = await one<{ id: string; side: string; file: string; content_type: string }>(pool, "SELECT id, side, file, content_type FROM verification_documents WHERE id = $1 AND case_id = $2", [
    documentId,
    row.id,
  ]);
  if (!doc) throw notFound();
  const stored = await storage().read("identityDocs", doc.file);
  if (!stored) throw new AppError("The documents for this case are no longer available.", "documents_unavailable");
  const data = fernetDecryptBytes(config.fieldEncryptionKey, stored.toString("ascii"));
  await audit(pool, "verification.document_viewed", { actorId: admin.user.id, actorRole: admin.role, targetType: TARGET, targetId: row.id, after: { document_id: doc.id, side: doc.side } }, request);
  return { data, contentType: doc.content_type };
}

export async function decide(caseId: string, decision: Decision, reasonText: string, version: number | undefined, admin: AdminContext, request: FastifyRequest): Promise<void> {
  const reason = (reasonText ?? "").trim();
  if (decision !== "approve" && !reason) throw new AppError("Give a reason for this decision.", "reason_required");
  const userId = await transaction(async (db) => {
    const row = await caseById(db, caseId, true);
    if (!row) throw notFound();
    if (row.status !== "pending") throw conflict("This case has already been decided.", "invalid_state");
    if (version !== undefined && version !== row.version) throw conflict("This case changed while you were reviewing it. Reload it.", "version_conflict");
    if (row.user_id === admin.user.id) throw forbidden("You cannot review your own verification.", "self_action_forbidden");
    requireAssigned(row, admin.user.id);
    const status = DECISIONS[decision];
    await query(db, "UPDATE verification_cases SET status = $2, decided_by_id = $3, decided_at = now(), decision_reason = $4, version = version + 1, updated_at = now() WHERE id = $1", [
      caseId,
      status,
      admin.user.id,
      reason,
    ]);
    await audit(
      db,
      `verification.${decision}`,
      { actorId: admin.user.id, actorRole: admin.role, targetType: TARGET, targetId: caseId, before: { status: "pending" }, after: { status }, reasonText: reason },
      request,
    );
    await notify(db, row.user_id, "verification", `verification.${decision}.title`, `verification.${decision}.body`, { data: { path: "/candidate/verification" } });
    return row.user_id;
  });
  void userId;
}

// ------------------------------------------------------------------ retention

/** Mark a case's documents purged and return their storage keys (deleted after commit). */
async function markPurged(db: Db, caseId: string): Promise<string[]> {
  const keys = (await query<{ file: string }>(db, "SELECT file FROM verification_documents WHERE case_id = $1", [caseId])).map((r) => r.file);
  await query(db, "UPDATE verification_cases SET documents_purged_at = now(), updated_at = now() WHERE id = $1", [caseId]);
  return keys;
}

async function removeFiles(keys: string[], request?: FastifyRequest | null): Promise<void> {
  for (const key of keys) {
    try {
      await storage().remove("identityDocs", key);
    } catch {
      // Never block the workflow on storage cleanup; no key or content in the log.
      request?.log.warn("identity document delete failed");
    }
  }
}

/**
 * Delete document files of cases decided more than `verification.purge_documents_after_days`
 * ago. 0 (the default while retention decision D-12 is open) keeps them. Returns the case count.
 */
export async function purgeDecidedDocuments(): Promise<number> {
  const days = Number(await getSetting("verification.purge_documents_after_days"));
  if (!days) return 0;
  const cases = await query<{ id: string }>(
    pool,
    "SELECT id FROM verification_cases WHERE decided_at < now() - make_interval(days => $1) AND documents_purged_at IS NULL AND status <> 'pending'",
    [days],
  );
  for (const c of cases) {
    const keys = await transaction(async (db) => {
      const purged = await markPurged(db, c.id);
      await audit(db, "verification.documents_purged", { actorId: null, actorRole: "", targetType: TARGET, targetId: c.id, after: { retention_days: days } });
      return purged;
    });
    await removeFiles(keys);
  }
  return cases.length;
}
