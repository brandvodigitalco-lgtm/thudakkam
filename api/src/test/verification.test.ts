/**
 * Identity verification: candidate submission (encrypted, private storage), the admin queue,
 * assignment, document access for the assigned reviewer only, decisions and retention.
 * Ported from the verification part of tests/backend/test_admin_review.py. Synthetic data only.
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { pool } from "../db/pool.js";
import { storage } from "../storage/storage.js";
import { purgeDecidedDocuments } from "../verification/services.js";
import { createServer } from "../routes.js";
import { createUser, makeCandidate, pngBytes, resetState, setSetting, tokensFor } from "./helpers.js";

const app = createServer();
afterAll(async () => {
  await app.close();
  await pool.end();
});
beforeEach(async () => {
  await resetState();
});

const A = "admin/verification/";
const C = "candidate/verification/";
type Method = "GET" | "POST";
const call = (method: Method, url: string, token: string | null, payload?: unknown, headers: Record<string, string> = {}) =>
  app.inject({ method, url: `/api/v1/${url}`, payload: payload as object, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers } });

/** A multipart form with text fields and files. */
function form(fields: Record<string, string>, files: Record<string, Buffer>) {
  const boundary = `----thudakkam${Date.now()}${Math.random().toString(16).slice(2)}`;
  const parts: Buffer[] = [];
  for (const [name, value] of Object.entries(fields)) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`));
  }
  for (const [name, data] of Object.entries(files)) {
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"; filename="${name}.png"\r\nContent-Type: image/png\r\n\r\n`), data, Buffer.from("\r\n"));
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`));
  return { payload: Buffer.concat(parts), headers: { "content-type": `multipart/form-data; boundary=${boundary}` } };
}

async function upload(token: string, docType = "passport", back = true) {
  const png = await pngBytes();
  const body = form({ document_type: docType }, back ? { front: png, back: png } : { front: png });
  return call("POST", C, token, body.payload, body.headers);
}

async function admin(role: string, opts: { name?: string } = {}) {
  const user = await createUser({ roles: [role] });
  await pool.query("UPDATE users SET full_name = $2 WHERE id = $1", [user.id, opts.name ?? "Synthetic Officer"]);
  return { ...user, token: (await tokensFor(user.id, ["pwd", "otp", "mfa", "totp"])).access };
}

async function caseOf(userId: string) {
  return (await pool.query("SELECT * FROM verification_cases WHERE user_id = $1 ORDER BY submitted_at DESC LIMIT 1", [userId])).rows[0];
}

async function docsOf(caseId: string) {
  return (await pool.query("SELECT * FROM verification_documents WHERE case_id = $1 ORDER BY side", [caseId])).rows as {
    id: string;
    side: string;
    file: string;
    sha256: string;
  }[];
}

describe("candidate submission", () => {
  it("stores documents encrypted under opaque keys, one pending case at a time", async () => {
    const c = await makeCandidate();
    expect((await call("GET", C, c.token)).json().data.status).toBe("not_started");
    const res = await upload(c.token);
    expect(res.statusCode).toBe(201);
    expect(res.json().data.status).toBe("pending");
    const kase = await caseOf(c.user.id);
    const docs = await docsOf(kase.id);
    expect(docs.map((d) => d.side)).toEqual(["back", "front"]);
    const front = docs.find((d) => d.side === "front")!;
    expect(front.file.startsWith("identity/")).toBe(true);
    expect(front.file).not.toContain("passport");
    const stored = await storage().read("identityDocs", front.file);
    expect(stored).toBeTruthy();
    expect(stored!.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))).toBe(false); // ciphertext
    expect((await upload(c.token)).statusCode).toBe(409);
  });

  it("never exposes storage keys or file hashes in responses", async () => {
    const c = await makeCandidate();
    await upload(c.token);
    const kase = await caseOf(c.user.id);
    const docs = await docsOf(kase.id);
    const officer = await admin("verification_officer");
    await call("POST", `${A}${kase.id}/assign/`, officer.token, {});
    const bodies = [
      (await call("GET", C, c.token)).body,
      (await call("GET", A, officer.token)).body,
      (await call("GET", `${A}${kase.id}/`, officer.token)).body,
    ];
    for (const body of bodies) {
      expect(body).not.toContain("identity/");
      for (const d of docs) {
        expect(body).not.toContain(d.file);
        expect(body).not.toContain(d.sha256);
      }
    }
  });

  it("validates the document type and the file", async () => {
    const c = await makeCandidate();
    expect((await upload(c.token, "aadhaar_masked")).json().error.code).toBe("document_type_not_accepted");
    const bad = form({ document_type: "passport" }, { front: Buffer.from("not an image") });
    expect((await call("POST", C, c.token, bad.payload, bad.headers)).json().error.code).toBe("document_type_invalid");
    const none = form({ document_type: "passport" }, {});
    expect((await call("POST", C, c.token, none.payload, none.headers)).json().error.code).toBe("document_required");
    expect((await call("POST", C, c.token, { document_type: "passport" })).json().error.code).toBe("document_required");
    expect(await caseOf(c.user.id)).toBeUndefined();
  });

  it("refuses files over the size limit", async () => {
    const c = await makeCandidate();
    await setSetting("verification.max_document_mb", 0.0001); // about 100 bytes
    expect((await upload(c.token)).json().error.code).toBe("document_too_large");
    expect(await caseOf(c.user.id)).toBeUndefined();
  });

  it("is off when verification is disabled", async () => {
    const c = await makeCandidate();
    await setSetting("verification.enabled", false);
    expect((await upload(c.token)).json().error.code).toBe("verification_disabled");
    expect((await call("GET", C, c.token)).json().data.can_submit).toBe(false);
  });

  it("is for candidates only: guardians, brokers and visitors are refused", async () => {
    for (const role of ["guardian", "broker_owner"]) {
      const user = await createUser({ roles: [role] });
      const { access } = await tokensFor(user.id);
      expect((await call("GET", C, access)).statusCode).toBe(403);
      expect((await upload(access)).statusCode).toBe(403);
    }
    expect((await call("GET", C, null)).statusCode).toBe(401);
  });

  it("withdraw deletes the files; the daily limit applies", async () => {
    const c = await makeCandidate();
    await upload(c.token);
    const kase = await caseOf(c.user.id);
    const docs = await docsOf(kase.id);
    const res = await call("POST", `${C}${kase.id}/withdraw/`, c.token);
    expect(res.statusCode).toBe(200);
    const after = await caseOf(c.user.id);
    expect(after.status).toBe("withdrawn");
    expect(after.documents_purged_at).not.toBeNull();
    for (const d of docs) expect(await storage().read("identityDocs", d.file)).toBeNull();
    // Someone else's case looks missing.
    const other = await makeCandidate();
    await upload(other.token);
    const otherCase = await caseOf(other.user.id);
    expect((await call("POST", `${C}${otherCase.id}/withdraw/`, c.token)).statusCode).toBe(404);
    expect((await call("POST", `${C}${kase.id}/withdraw/`, c.token)).json().error.code).toBe("invalid_state");
    await setSetting("verification.submissions_per_day", 1);
    expect((await upload(c.token)).statusCode).toBe(429);
  });
});

describe("admin review", () => {
  it("only the assigned reviewer with the documents permission opens documents", async () => {
    const c = await makeCandidate();
    await upload(c.token);
    const kase = await caseOf(c.user.id);
    const front = (await docsOf(kase.id)).find((d) => d.side === "front")!;
    const a = await admin("verification_officer");
    const b = await admin("verification_officer");
    const mod = await admin("moderator");
    const docUrl = `${A}${kase.id}/documents/${front.id}/`;
    expect((await call("GET", docUrl, a.token)).json().error.code).toBe("not_assigned");
    expect((await call("GET", `${A}${kase.id}/`, a.token)).json().data.documents).toEqual([]);
    expect((await call("POST", `${A}${kase.id}/assign/`, a.token, {})).statusCode).toBe(200);
    expect((await call("POST", `${A}${kase.id}/assign/`, b.token, {})).json().error.code).toBe("already_assigned");
    expect((await call("GET", docUrl, b.token)).statusCode).toBe(403);
    expect((await call("GET", docUrl, mod.token)).statusCode).toBe(403);
    const res = await call("GET", docUrl, a.token);
    expect(res.statusCode).toBe(200);
    expect(res.headers["cache-control"]).toBe("private, no-store");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.rawPayload.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))).toBe(true);
    const audits = await pool.query("SELECT 1 FROM audit_logs WHERE action = 'verification.document_viewed' AND actor_id = $1", [a.id]);
    expect(audits.rowCount).toBe(1);
    const detail = (await call("GET", `${A}${kase.id}/`, a.token)).json().data;
    expect(detail.documents).toHaveLength(2);
    expect(detail.can_open_documents).toBe(true);
    expect(JSON.stringify(detail.documents)).not.toMatch(/url/i);
    // Releasing hands the case back; the other reviewer can then take it.
    expect((await call("POST", `${A}${kase.id}/assign/`, b.token, { release: true })).json().error.code).toBe("not_assigned");
    expect((await call("POST", `${A}${kase.id}/assign/`, a.token, { release: true })).json().data.assigned_to).toBeNull();
    expect((await call("POST", `${A}${kase.id}/assign/`, b.token, {})).json().data.assigned_to.id).toBe(b.id);
  });

  it("decisions need the assignment and a reason, notify the member, and close document access", async () => {
    const c = await makeCandidate();
    await upload(c.token);
    const kase = await caseOf(c.user.id);
    const a = await admin("verification_officer");
    const url = `${A}${kase.id}/decision/`;
    expect((await call("POST", url, a.token, { decision: "approve" })).json().error.code).toBe("not_assigned");
    await call("POST", `${A}${kase.id}/assign/`, a.token, {});
    expect((await call("POST", url, a.token, { decision: "request_resubmission", reason: "" })).json().error.code).toBe("reason_required");
    expect((await call("POST", url, a.token, { decision: "maybe" })).statusCode).toBe(400);
    expect((await call("POST", url, a.token, { decision: "approve", version: 99 })).json().error.code).toBe("version_conflict");
    const res = await call("POST", url, a.token, { decision: "request_resubmission", reason: "The photo is blurred." });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.decided_by).toBe("Synthetic Officer");
    const status = (await call("GET", C, c.token)).json().data;
    expect(status.status).toBe("resubmission_required");
    expect(status.latest.reason).toBe("The photo is blurred.");
    expect(status.can_submit).toBe(true);
    expect(status.latest).not.toHaveProperty("decided_by");
    const notes = await pool.query("SELECT 1 FROM notifications WHERE user_id = $1 AND title_key = 'verification.request_resubmission.title'", [c.user.id]);
    expect(notes.rowCount).toBe(1);
    expect((await call("POST", url, a.token, { decision: "approve" })).statusCode).toBe(409);
    const doc = (await docsOf(kase.id))[0]!;
    expect((await call("GET", `${A}${kase.id}/documents/${doc.id}/`, a.token)).json().error.code).toBe("documents_unavailable");
    const audit = await pool.query("SELECT reason_text FROM audit_logs WHERE action = 'verification.request_resubmission' AND target_id = $1", [kase.id]);
    expect(audit.rows[0].reason_text).toBe("The photo is blurred.");
  });

  it("approval verifies the member and blocks new submissions, without touching profile approval", async () => {
    const c = await makeCandidate();
    await upload(c.token, "passport", false);
    const kase = await caseOf(c.user.id);
    const a = await admin("verification_officer");
    await call("POST", `${A}${kase.id}/assign/`, a.token, {});
    expect((await call("POST", `${A}${kase.id}/decision/`, a.token, { decision: "approve", version: kase.version })).statusCode).toBe(200);
    const data = (await call("GET", C, c.token)).json().data;
    expect(data.status).toBe("verified");
    expect(data.verified).toBe(true);
    expect(data.can_submit).toBe(false);
    expect((await upload(c.token)).json().error.code).toBe("already_verified");
    const profile = await pool.query("SELECT status FROM candidate_profiles WHERE id = $1", [c.profileId]);
    expect(profile.rows[0].status).toBe("approved");
  });

  it("a reviewer cannot review their own case; queue filters work", async () => {
    const officer = await createUser({ roles: ["candidate", "verification_officer"] });
    const { access: memberToken } = await tokensFor(officer.id);
    await pool.query("UPDATE verification_cases SET status = 'withdrawn' WHERE status = 'pending'");
    await upload(memberToken);
    const kase = await caseOf(officer.id);
    const { access: adminToken } = await tokensFor(officer.id, ["pwd", "otp", "mfa", "totp"]);
    expect((await call("POST", `${A}${kase.id}/assign/`, adminToken, {})).json().error.code).toBe("self_action_forbidden");
    const a = await admin("verification_officer");
    const unassigned = (await call("GET", `${A}?assigned=unassigned`, a.token)).json();
    expect(unassigned.data.map((r: { id: string }) => r.id)).toEqual([kase.id]);
    expect((await call("GET", `${A}?assigned=me`, a.token)).json().data).toEqual([]);
    expect((await call("GET", `${A}?document_type=voter_id`, a.token)).json().data).toEqual([]);
    expect((await call("GET", `${A}?status=approved&document_type=passport`, a.token)).json().data.every((r: { status: string }) => r.status === "approved")).toBe(true);
  });

  it("search finds a case by profile code", async () => {
    const c = await makeCandidate();
    await upload(c.token);
    const kase = await caseOf(c.user.id);
    const code = (await pool.query("SELECT profile_code FROM candidate_profiles WHERE id = $1", [c.profileId])).rows[0].profile_code;
    const a = await admin("verification_officer");
    const found = (await call("GET", `${A}?search=${encodeURIComponent(String(code).toLowerCase())}`, a.token)).json();
    expect(found.data.map((r: { id: string }) => r.id)).toEqual([kase.id]);
    expect(found.data[0].profile_code).toBe(code);
    expect(found.meta.total).toBe(1);
  });

  it("admin routes need a verification role and authenticator sign-in", async () => {
    for (const role of ["moderator", "support_admin", "finance_admin"]) {
      const user = await admin(role);
      expect((await call("GET", A, user.token)).statusCode).toBe(403);
    }
    const candidate = await makeCandidate();
    expect((await call("GET", A, candidate.token)).statusCode).toBe(403);
    const officer = await createUser({ roles: ["verification_officer"] });
    const { access: noMfa } = await tokensFor(officer.id);
    const res = await call("GET", A, noMfa);
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe("mfa_required");
    expect((await call("GET", A, null)).statusCode).toBe(401);
    const superAdmin = await admin("super_admin");
    expect((await call("GET", A, superAdmin.token)).statusCode).toBe(200);
    expect((await call("GET", `${A}not-a-uuid/`, superAdmin.token)).statusCode).toBe(404);
  });
});

describe("retention", () => {
  it("purge is off by default, then deletes decided cases' files once set", async () => {
    const c = await makeCandidate();
    await upload(c.token);
    const kase = await caseOf(c.user.id);
    const docs = await docsOf(kase.id);
    await pool.query("UPDATE verification_cases SET status = 'rejected', decided_at = now() - interval '40 days' WHERE id = $1", [kase.id]);
    expect(await purgeDecidedDocuments()).toBe(0);
    await setSetting("verification.purge_documents_after_days", 30);
    expect(await purgeDecidedDocuments()).toBe(1);
    expect((await caseOf(c.user.id)).documents_purged_at).not.toBeNull();
    for (const d of docs) expect(await storage().read("identityDocs", d.file)).toBeNull();
    expect(await purgeDecidedDocuments()).toBe(0);
  });
});
