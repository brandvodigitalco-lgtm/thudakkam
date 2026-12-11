/**
 * Staff review of submitted profiles and uploaded photos, with duplicate hints. Ported from the
 * profile part of tests/backend/test_admin_review.py and test_backend_audit_admin.py.
 * Synthetic data only.
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { normalise } from "../candidates/review.js";
import { pool } from "../db/pool.js";
import { createServer } from "../routes.js";
import { createUser, makeCandidate, multipart, pngBytes, resetState, tokensFor } from "./helpers.js";

const app = createServer();
afterAll(async () => {
  await app.close();
  await pool.end();
});
beforeEach(async () => {
  await resetState();
});

const A = "admin/";
type Method = "GET" | "POST";
const call = (method: Method, url: string, token: string | null, payload?: unknown, headers: Record<string, string> = {}) =>
  app.inject({ method, url: `/api/v1/${url}`, payload: payload as object, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers } });

async function admin(role: string) {
  const user = await createUser({ roles: [role] });
  await pool.query("UPDATE users SET full_name = $2 WHERE id = $1", [user.id, `Synthetic ${role}`]);
  return { ...user, token: (await tokensFor(user.id, ["pwd", "otp", "mfa", "totp"])).access };
}

/** A complete profile submitted for review through the member API. */
async function submitted(opts: Parameters<typeof makeCandidate>[0] = {}) {
  const c = await makeCandidate({ ...opts, approved: false });
  const res = await call("POST", "candidate/profile/submit/", c.token);
  expect(res.statusCode).toBe(200);
  const version = (await pool.query("SELECT version FROM candidate_profiles WHERE id = $1", [c.profileId])).rows[0].version as number;
  return { ...c, version };
}

describe("profile review", () => {
  it("queue, detail and approval record the reviewer and notify the member", async () => {
    await pool.query("UPDATE candidate_profiles SET status = 'draft' WHERE status = 'submitted'");
    const c = await submitted();
    const reviewer = await admin("verification_officer");
    expect((await call("GET", `${A}profiles/`, reviewer.token)).json().data.map((r: { id: string }) => r.id)).toEqual([c.profileId]);
    const detail = (await call("GET", `${A}profiles/${c.profileId}/`, reviewer.token)).json().data;
    expect(detail.status).toBe("submitted");
    expect(detail.identity_verification.status).toBe("not_started");
    expect(detail).not.toHaveProperty("phone");
    expect(detail).not.toHaveProperty("email");
    expect(JSON.stringify(detail)).not.toContain(c.user.phone);
    expect((await pool.query("SELECT 1 FROM audit_logs WHERE action = 'profile.viewed_by_staff' AND target_id = $1", [c.profileId])).rowCount).toBe(1);
    const res = await call("POST", `${A}profiles/${c.profileId}/decision/`, reviewer.token, { decision: "approve", version: detail.version });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.status).toBe("approved");
    const review = (await pool.query("SELECT decision, profile_version FROM profile_reviews WHERE profile_id = $1", [c.profileId])).rows;
    expect(review).toEqual([{ decision: "approve", profile_version: detail.version }]);
    expect(res.json().data.reviews[0].reviewer).toBe("Synthetic verification_officer");
    expect((await pool.query("SELECT 1 FROM audit_logs WHERE action = 'profile.approve' AND target_id = $1", [c.profileId])).rowCount).toBe(1);
    expect((await pool.query("SELECT 1 FROM notifications WHERE user_id = $1 AND title_key = 'profile.approve.title'", [c.user.id])).rowCount).toBe(1);
    // Approval does not verify identity.
    expect((await call("GET", "candidate/verification/", c.token)).json().data.verified).toBe(false);
  });

  it("changes and rejection need a reason; the member sees it and can resubmit", async () => {
    const c = await submitted();
    const mod = await admin("moderator");
    const url = `${A}profiles/${c.profileId}/decision/`;
    const blank = await call("POST", url, mod.token, { decision: "request_changes", reason: "  " });
    expect(blank.statusCode).toBe(400);
    expect(blank.json().error.code).toBe("reason_required");
    expect((await call("POST", url, mod.token, { decision: "reject" })).json().error.code).toBe("reason_required");
    expect((await call("POST", url, mod.token, { decision: "promote" })).json().error.code).toBe("invalid_decision");
    expect((await call("POST", url, mod.token, { decision: "request_changes", reason: "Add your education details." })).statusCode).toBe(200);
    const mine = (await call("GET", "candidate/profile/", c.token)).json().data;
    expect(mine.status).toBe("changes_required");
    expect(mine.status_reason_text).toBe("Add your education details.");
    expect((await call("POST", "candidate/profile/submit/", c.token)).statusCode).toBe(200);
  });

  it("refuses a second decision and a stale version", async () => {
    const c = await submitted();
    const first = await admin("moderator");
    const second = await admin("verification_officer");
    const url = `${A}profiles/${c.profileId}/decision/`;
    expect((await call("POST", url, first.token, { decision: "approve", version: c.version - 1 })).json().error.code).toBe("version_conflict");
    expect((await call("POST", url, first.token, { decision: "approve", version: c.version })).statusCode).toBe(200);
    const again = await call("POST", url, second.token, { decision: "reject", reason: "x", version: c.version });
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe("invalid_state");
    expect((await pool.query("SELECT 1 FROM profile_reviews WHERE profile_id = $1", [c.profileId])).rowCount).toBe(1);
  });

  it("a reviewer cannot review their own profile; other roles are refused", async () => {
    const c = await submitted();
    await pool.query("INSERT INTO user_roles (id, created_at, updated_at, granted_at, role_id, user_id) SELECT gen_random_uuid(), now(), now(), now(), id, $1 FROM roles WHERE code = 'moderator'", [
      c.user.id,
    ]);
    const { access } = await tokensFor(c.user.id, ["pwd", "otp", "mfa", "totp"]);
    const own = await call("POST", `${A}profiles/${c.profileId}/decision/`, access, { decision: "approve" });
    expect(own.statusCode).toBe(403);
    expect(own.json().error.code).toBe("self_action_forbidden");
    for (const role of ["support_admin", "finance_admin"]) {
      const other = await admin(role);
      expect((await call("GET", `${A}profiles/`, other.token)).statusCode).toBe(403);
      expect((await call("POST", `${A}profiles/${c.profileId}/decision/`, other.token, { decision: "approve" })).statusCode).toBe(403);
    }
    for (const role of ["candidate", "guardian", "broker_owner"]) {
      const user = await createUser({ roles: [role] });
      expect((await call("GET", `${A}profiles/`, (await tokensFor(user.id)).access)).statusCode).toBe(403);
    }
  });

  it("shows possible duplicates without contact details", async () => {
    const dob = "1993-02-11";
    const original = await makeCandidate({ name: "Asha  Menon", dob });
    const copy = await makeCandidate({ name: "asha menon.", dob, approved: false });
    const otherDob = await makeCandidate({ name: "Asha Menon", dob: "1990-02-11" });
    const otherName = await makeCandidate({ name: "Devi Synthetic", dob });
    await pool.query("UPDATE candidate_profiles SET status = 'submitted' WHERE id = $1", [copy.profileId]);
    const mod = await admin("moderator");
    const data = (await call("GET", `${A}profiles/${copy.profileId}/`, mod.token)).json().data;
    const codes = async (id: string) => (await pool.query("SELECT profile_code FROM candidate_profiles WHERE id = $1", [id])).rows[0].profile_code as string;
    const dupes = data.possible_duplicates as { profile_code: string; matched_on: string[] }[];
    expect(dupes.map((d) => d.profile_code)).toEqual([await codes(original.profileId)]);
    expect(dupes[0]!.matched_on).toEqual(expect.arrayContaining(["date_of_birth", "gender", "full_name", "display_name", "city"]));
    expect(JSON.stringify(dupes)).not.toContain(await codes(otherDob.profileId));
    expect(JSON.stringify(dupes)).not.toContain(await codes(otherName.profileId));
    expect(Object.keys(dupes[0]!).sort()).toEqual(["account_status", "matched_on", "profile_code", "profile_id", "status"]);
  });

  it("normalises names", () => {
    expect(normalise("  ASHA   Menon. ")).toBe("asha menon");
    expect(normalise("asha-menon")).toBe("asha menon");
    expect(normalise(null)).toBe("");
  });
});

describe("photo review", () => {
  it("lists pending photos, streams the file (audited, no-store) and records decisions", async () => {
    await pool.query("UPDATE profile_photos SET moderation_status = 'approved' WHERE moderation_status = 'pending'");
    const c = await makeCandidate();
    const upload = multipart("image", "me.png", "image/png", await pngBytes());
    const created = await call("POST", "candidate/photos/", c.token, upload.payload, upload.headers);
    expect(created.statusCode).toBe(201);
    const photoId = created.json().data.id;
    const reviewer = await admin("moderator");
    const list = (await call("GET", `${A}photos/`, reviewer.token)).json().data;
    expect(list.map((p: { id: string }) => p.id)).toEqual([photoId]);
    expect(list[0].profile_code).toBeTruthy();
    expect(JSON.stringify(list)).not.toMatch(/profile-media|\.webp|\.jpg/);
    const file = await call("GET", `${A}photos/${photoId}/file/`, reviewer.token);
    expect(file.statusCode).toBe(200);
    expect(file.headers["cache-control"]).toBe("private, no-store");
    expect(file.rawPayload.length).toBeGreaterThan(0);
    expect((await pool.query("SELECT 1 FROM audit_logs WHERE action = 'photo.viewed_by_staff' AND target_id = $1", [photoId])).rowCount).toBe(1);
    expect((await call("POST", `${A}photos/${photoId}/decision/`, reviewer.token, { decision: "maybe" })).json().error.code).toBe("invalid_decision");
    const res = await call("POST", `${A}photos/${photoId}/decision/`, reviewer.token, { decision: "reject", reason: "Not a photo of a person." });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.moderation_status).toBe("rejected");
    const audit = (await pool.query("SELECT reason_text FROM audit_logs WHERE action = 'photo.reject' AND target_id = $1", [photoId])).rows;
    expect(audit).toEqual([{ reason_text: "Not a photo of a person." }]);
    expect((await call("GET", `${A}photos/?status=rejected`, reviewer.token)).json().data.map((p: { id: string }) => p.id)).toContain(photoId);
  });

  it("needs photos.review", async () => {
    for (const role of ["support_admin", "finance_admin"]) {
      const other = await admin(role);
      expect((await call("GET", `${A}photos/`, other.token)).statusCode).toBe(403);
    }
    const reviewer = await admin("moderator");
    expect((await call("GET", `${A}photos/not-a-uuid/file/`, reviewer.token)).statusCode).toBe(404);
  });
});
