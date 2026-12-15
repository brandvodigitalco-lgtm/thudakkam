/**
 * Parent and guardian system: invitations, consent-based permissions, profile assistance, match
 * suggestions, shortlists, interest tracking, family coordination, and the security rules around
 * all of it. Ported from tests/backend/test_guardians.py and test_guardian_security.py.
 * Synthetic data only.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";

import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { pool } from "../db/pool.js";
import { outbox } from "../notifications/providers.js";
import { createServer } from "../routes.js";
import { createUser, makeCandidate, multipart, newPhone, pngBytes, resetState, setSetting, tokensFor } from "./helpers.js";

const app = createServer();
afterAll(async () => {
  await app.close();
  await pool.end();
});
beforeEach(async () => {
  await resetState();
  await pool.query("UPDATE candidate_profiles SET status = 'draft'");
});

const ALL_SCOPES = [
  "view_profile",
  "edit_profile",
  "manage_photos",
  "manage_preferences",
  "search_matches",
  "suggest_matches",
  "manage_shortlist",
  "view_interest_status",
  "send_interest",
  "coordinate_family",
];

type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
const call = (method: Method, url: string, token: string | null, payload?: unknown) =>
  app.inject({ method, url: `/api/v1/${url}`, payload: payload as object, headers: token ? { authorization: `Bearer ${token}` } : {} });

type Candidate = Awaited<ReturnType<typeof makeCandidate>>;
interface Guardian {
  id: string;
  phone: string;
  email: string;
  token: string;
  name: string;
}

async function makeGuardian(name = "Ravi Guardian", roles = ["guardian"]): Promise<Guardian> {
  const user = await createUser({ roles });
  await pool.query("UPDATE users SET full_name = $2 WHERE id = $1", [user.id, name]);
  return { ...user, token: (await tokensFor(user.id)).access, name };
}

const invite = (g: Guardian, contact: string, channel = "phone", relationshipType = "mother") =>
  call("POST", "guardians/invitations/", g.token, { channel, contact, relationship_type: relationshipType });

function inviteToken(destination: string): string {
  for (const m of [...outbox].reverse()) {
    const found = m.to === destination ? m.text.match(/token=([A-Za-z0-9_-]+)/) : null;
    if (found) return found[1]!;
  }
  throw new Error(`No invitation sent to ${destination}`);
}

/** The real flow: guardian invites by phone, candidate accepts, candidate grants scopes. */
async function link(g: Guardian, cand: Candidate, scopes: string[] | Record<string, string[]> = [], relationshipType = "father"): Promise<string> {
  const inv = await invite(g, cand.user.phone, "phone", relationshipType);
  expect(inv.statusCode).toBe(201);
  const accepted = await call("POST", `candidate/family/invitations/${inv.json().data.id}/accept/`, cand.token, {});
  expect(accepted.statusCode).toBe(201);
  const relId = accepted.json().data.id as string;
  const grants = Array.isArray(scopes) ? scopes.map((scope) => ({ scope })) : Object.entries(scopes).map(([scope, fields]) => ({ scope, fields }));
  if (grants.length) {
    const res = await call("PUT", `candidate/family/guardians/${relId}/permissions/`, cand.token, { grants });
    expect(res.statusCode, res.body).toBe(200);
  }
  return relId;
}

const revoke = (cand: Candidate, relId: string, scope: string) => call("DELETE", `candidate/family/guardians/${relId}/permissions/${scope}/`, cand.token);

async function matchable(scopes: string[]) {
  const g = await makeGuardian();
  const cand = await makeCandidate({ gender: "woman", seeking: ["man"], name: "Asha Synthetic" });
  const other = await makeCandidate({ gender: "man", seeking: ["woman"], name: "Bobby Synthetic" });
  const rel = await link(g, cand, scopes);
  return { g, cand, other, rel };
}

const count = async (sql: string, params: unknown[]) => (await pool.query<{ n: number }>(sql, params)).rows[0]!.n;
const relsFor = (profileId: string) => count("SELECT count(*)::int AS n FROM candidate_guardians WHERE candidate_profile_id = $1", [profileId]);

const DELEGATE_GETS = ["", "profile/", "preferences/", "suggestions/", "photos/", "search/", "match-suggestions/", "shortlist/", "interests/", "family-notes/"];

// ------------------------------------------------------------------ invitations

describe("invitations", () => {
  it("sends by SMS with a masked contact and stores only hashes", async () => {
    const g = await makeGuardian();
    const cand = await makeCandidate();
    const res = await invite(g, cand.user.phone);
    expect(res.statusCode).toBe(201);
    const data = res.json().data;
    expect(data.status).toBe("pending");
    expect(JSON.stringify(data)).not.toContain(cand.user.phone);
    const token = inviteToken(cand.user.phone);
    expect(token.length).toBeGreaterThanOrEqual(43);
    const row = (await pool.query("SELECT token_hash, contact_hash FROM guardian_invitations WHERE id = $1", [data.id])).rows[0];
    expect(row.token_hash).toHaveLength(64);
    expect(row.token_hash).not.toContain(token);
    expect(row.contact_hash).not.toContain(cand.user.phone);
    expect(await count("SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND type = 'guardian.invitation'", [cand.user.id])).toBe(1);
  });

  it("does not reveal whether a contact is registered", async () => {
    const g = await makeGuardian();
    const cand = await makeCandidate();
    const a = (await invite(g, cand.user.phone)).json().data;
    const b = (await invite(g, newPhone())).json().data;
    expect(Object.keys(a).sort()).toEqual(Object.keys(b).sort());
    expect([a.status, b.status]).toEqual(["pending", "pending"]);
  });

  it("refuses duplicates and self-invitations", async () => {
    const g = await makeGuardian();
    const cand = await makeCandidate();
    expect((await invite(g, cand.user.phone)).statusCode).toBe(201);
    const dup = await invite(g, cand.user.phone);
    expect([dup.statusCode, dup.json().error.code]).toEqual([409, "invitation_pending"]);
    const own = await invite(g, g.phone);
    expect([own.statusCode, own.json().error.code]).toEqual([400, "cannot_invite_self"]);
  });

  it("applies the daily limit", async () => {
    await setSetting("guardian.invitations_per_day", 2);
    const g = await makeGuardian();
    expect((await invite(g, newPhone())).statusCode).toBe(201);
    expect((await invite(g, newPhone())).statusCode).toBe(201);
    expect((await invite(g, newPhone())).statusCode).toBe(429);
  });

  it("resend respects the cooldown, checks the contact and rotates the token", async () => {
    const g = await makeGuardian();
    const cand = await makeCandidate();
    const id = (await invite(g, cand.user.phone)).json().data.id;
    const first = inviteToken(cand.user.phone);
    const early = await call("POST", `guardians/invitations/${id}/resend/`, g.token, { contact: cand.user.phone });
    expect([early.statusCode, early.json().error.code]).toEqual([429, "resend_cooldown"]);
    await pool.query("UPDATE guardian_invitations SET last_sent_at = now() - interval '1 hour' WHERE id = $1", [id]);
    const wrong = await call("POST", `guardians/invitations/${id}/resend/`, g.token, { contact: newPhone() });
    expect([wrong.statusCode, wrong.json().error.code]).toEqual([400, "contact_mismatch"]);
    const ok = await call("POST", `guardians/invitations/${id}/resend/`, g.token, { contact: cand.user.phone });
    expect([ok.statusCode, ok.json().data.resend_count]).toEqual([200, 1]);
    expect(inviteToken(cand.user.phone)).not.toBe(first);
    expect((await call("POST", "candidate/family/invitations/resolve/", cand.token, { token: first })).statusCode).toBe(404);
  });

  it("cancelled invitations disappear for the candidate", async () => {
    const g = await makeGuardian();
    const cand = await makeCandidate();
    const id = (await invite(g, cand.user.phone)).json().data.id;
    expect((await call("POST", `guardians/invitations/${id}/cancel/`, g.token)).json().data.status).toBe("cancelled");
    expect((await call("GET", "candidate/family/invitations/", cand.token)).json().data).toEqual([]);
  });

  it("accepting links with zero permissions and records consent to the relationship only", async () => {
    const g = await makeGuardian();
    const cand = await makeCandidate();
    const id = (await invite(g, cand.user.phone)).json().data.id;
    const listed = (await call("GET", "candidate/family/invitations/", cand.token)).json().data;
    expect(listed.map((i: { id: string }) => i.id)).toEqual([id]);
    expect(listed[0].guardian_name).toBe(g.name);
    const res = await call("POST", `candidate/family/invitations/${id}/accept/`, cand.token, {});
    expect(res.statusCode).toBe(201);
    const rel = res.json().data;
    expect(rel).toMatchObject({ status: "active", scopes: [], permission_history: [], guardian: { full_name: g.name } });
    expect(await count("SELECT count(*)::int AS n FROM consent_records WHERE grantee_id = $1 AND scopes = '[\"relationship\"]'::jsonb", [rel.id])).toBe(1);
    const linked = (await call("GET", "guardians/candidates/", g.token)).json().data;
    expect(linked[0].scopes).toEqual([]);
    expect(JSON.stringify(linked[0].candidate)).not.toContain("phone");
    expect(await count("SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND title_key = 'guardian.invitation.accepted.title'", [g.id])).toBe(1);
  });

  it("rejecting creates no link", async () => {
    const g = await makeGuardian();
    const cand = await makeCandidate();
    const id = (await invite(g, cand.user.phone)).json().data.id;
    const res = await call("POST", `candidate/family/invitations/${id}/reject/`, cand.token);
    expect([res.statusCode, res.json().data]).toEqual([200, null]);
    expect((await call("GET", `guardians/invitations/${id}/`, g.token)).json().data.status).toBe("rejected");
    expect(await relsFor(cand.profileId)).toBe(0);
  });

  it("accepts with the token link", async () => {
    const g = await makeGuardian();
    const cand = await makeCandidate();
    const id = (await invite(g, cand.user.phone)).json().data.id;
    const token = inviteToken(cand.user.phone);
    expect((await call("POST", "candidate/family/invitations/resolve/", cand.token, { token })).json().data.id).toBe(id);
    expect((await call("POST", `candidate/family/invitations/${id}/accept/`, cand.token, { token })).statusCode).toBe(201);
  });

  it("an email invitation needs the token while the email is unverified", async () => {
    const g = await makeGuardian();
    const cand = await makeCandidate();
    await pool.query("UPDATE users SET email_verified_at = NULL WHERE id = $1", [cand.user.id]);
    const res = await invite(g, cand.user.email, "email");
    expect(res.statusCode).toBe(201);
    const id = res.json().data.id;
    expect((await call("GET", "candidate/family/invitations/", cand.token)).json().data).toEqual([]);
    expect((await call("POST", `candidate/family/invitations/${id}/accept/`, cand.token, {})).statusCode).toBe(404);
    const token = inviteToken(cand.user.email);
    expect((await call("POST", `candidate/family/invitations/${id}/accept/`, cand.token, { token })).statusCode).toBe(201);
  });

  it("an expired invitation cannot be accepted", async () => {
    const g = await makeGuardian();
    const cand = await makeCandidate();
    const id = (await invite(g, cand.user.phone)).json().data.id;
    await pool.query("UPDATE guardian_invitations SET expires_at = now() - interval '1 minute' WHERE id = $1", [id]);
    expect((await call("POST", `candidate/family/invitations/${id}/accept/`, cand.token, {})).statusCode).toBe(404);
    expect((await pool.query("SELECT status FROM guardian_invitations WHERE id = $1", [id])).rows[0].status).toBe("expired");
  });

  it("caps the number of linked family members", async () => {
    await setSetting("guardian.max_active_per_candidate", 1);
    const cand = await makeCandidate();
    await link(await makeGuardian(), cand);
    const second = await makeGuardian("Other Synthetic");
    const id = (await invite(second, cand.user.phone)).json().data.id;
    const res = await call("POST", `candidate/family/invitations/${id}/accept/`, cand.token, {});
    expect([res.statusCode, res.json().error.code]).toEqual([409, "guardian_limit"]);
  });
});

// ------------------------------------------------------------------ consent and permissions

describe("permissions", () => {
  it("grants individual scopes with consent records", async () => {
    const g = await makeGuardian();
    const cand = await makeCandidate();
    const rel = await link(g, cand);
    const res = await call("PUT", `candidate/family/guardians/${rel}/permissions/`, cand.token, {
      grants: [{ scope: "view_profile" }, { scope: "edit_profile", fields: ["about", "family"] }],
    });
    expect(res.statusCode).toBe(200);
    const data = res.json().data;
    expect(new Set(data.scopes.map((s: { scope: string }) => s.scope))).toEqual(new Set(["view_profile", "edit_profile"]));
    expect(data.changes.granted.sort()).toEqual(["edit_profile", "view_profile"]);
    expect(await count("SELECT count(*)::int AS n FROM consent_records WHERE grantee_id = $1 AND action = 'granted'", [rel])).toBe(2);
    const perm = (await pool.query("SELECT fields, granted_by_id FROM guardian_permissions WHERE relationship_id = $1 AND scope = 'edit_profile'", [rel])).rows[0];
    expect(perm).toEqual({ fields: ["about", "family"], granted_by_id: cand.user.id });
  });

  it("enforces scope dependencies and protected sections", async () => {
    const g = await makeGuardian();
    const cand = await makeCandidate();
    const rel = await link(g, cand);
    const dep = await call("PUT", `candidate/family/guardians/${rel}/permissions/`, cand.token, { grants: [{ scope: "edit_profile" }] });
    expect([dep.statusCode, dep.json().error.code]).toEqual([400, "scope_dependency"]);
    const identity = await call("PUT", `candidate/family/guardians/${rel}/permissions/`, cand.token, {
      grants: [{ scope: "view_profile" }, { scope: "edit_profile", fields: ["identity"] }],
    });
    expect([identity.statusCode, identity.json().error.code]).toEqual([400, "invalid_fields"]);
    const bad = await call("PUT", `candidate/family/guardians/${rel}/permissions/`, cand.token, { grants: [{ scope: "read_conversations" }] });
    expect(bad.statusCode).toBe(400);
    expect((await call("PUT", `candidate/family/guardians/${rel}/permissions/`, cand.token, {})).statusCode).toBe(400);
  });

  it("revocation is immediate and cascades to dependent scopes", async () => {
    const g = await makeGuardian();
    const cand = await makeCandidate();
    const rel = await link(g, cand, ["view_profile", "edit_profile", "manage_photos"]);
    expect((await call("GET", `guardians/candidates/${rel}/profile/`, g.token)).statusCode).toBe(200);
    const res = await revoke(cand, rel, "view_profile");
    expect(res.statusCode).toBe(200);
    expect(res.json().data.scopes).toEqual([]);
    expect(res.json().data.permission_history).toHaveLength(3);
    const blocked = await call("GET", `guardians/candidates/${rel}/profile/`, g.token);
    expect([blocked.statusCode, blocked.json().error.code]).toEqual([403, "permission_missing"]);
    expect(await count("SELECT count(*)::int AS n FROM guardian_permissions WHERE relationship_id = $1 AND revoked_at IS NULL", [rel])).toBe(0);
    expect(await count("SELECT count(*)::int AS n FROM consent_records WHERE grantee_id = $1 AND action = 'revoked'", [rel])).toBeGreaterThan(0);
    expect((await revoke(cand, rel, "not_a_scope")).statusCode).toBe(404);
  });

  it.each([
    ["view_profile", "profile/"],
    ["manage_preferences", "preferences/"],
    ["search_matches", "search/"],
    ["view_interest_status", "interests/"],
    ["coordinate_family", "family-notes/"],
  ])("access through %s stops on the next request after revocation", async (scope, path) => {
    const g = await makeGuardian();
    const cand = await makeCandidate();
    const rel = await link(g, cand, [scope]);
    expect((await call("GET", `guardians/candidates/${rel}/${path}`, g.token)).statusCode).toBe(200);
    await revoke(cand, rel, scope);
    expect((await call("GET", `guardians/candidates/${rel}/${path}`, g.token)).statusCode).toBe(403);
  });

  it("ending the link removes access and tells the guardian", async () => {
    const g = await makeGuardian();
    const cand = await makeCandidate();
    const rel = await link(g, cand, ["view_profile"]);
    const res = await call("POST", `candidate/family/guardians/${rel}/revoke/`, cand.token);
    expect([res.statusCode, res.json().data.status]).toEqual([200, "revoked"]);
    const blocked = await call("GET", `guardians/candidates/${rel}/profile/`, g.token);
    expect([blocked.statusCode, blocked.json().error.code]).toEqual([403, "delegation_inactive"]);
    expect(await count("SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND title_key = 'guardian.link.ended.title'", [g.id])).toBe(1);
    const listed = (await call("GET", "candidate/family/guardians/", cand.token)).json().data;
    expect(listed.guardians).toEqual([]);
    expect(listed.scopes_available).toContain("view_profile");
    expect((await call("GET", "candidate/family/guardians/?include_ended=1", cand.token)).json().data.guardians).toHaveLength(1);
  });

  it("the guardian can leave", async () => {
    const g = await makeGuardian();
    const cand = await makeCandidate();
    const rel = await link(g, cand, ["view_profile"]);
    expect((await call("POST", `guardians/candidates/${rel}/leave/`, g.token)).json().data.status).toBe("left");
  });

  it("each guardian has independent scopes", async () => {
    const father = await makeGuardian("Father Synthetic");
    const mother = await makeGuardian("Mother Synthetic");
    const cand = await makeCandidate();
    const relF = await link(father, cand, ["view_profile"], "father");
    const relM = await link(mother, cand, ["view_profile", "manage_preferences"], "mother");
    expect((await call("GET", `guardians/candidates/${relF}/preferences/`, father.token)).statusCode).toBe(403);
    expect((await call("GET", `guardians/candidates/${relM}/preferences/`, mother.token)).statusCode).toBe(200);
    await revoke(cand, relM, "view_profile");
    expect((await call("GET", `guardians/candidates/${relF}/profile/`, father.token)).statusCode).toBe(200);
    const listed = (await call("GET", "candidate/family/guardians/", cand.token)).json().data.guardians;
    expect(new Set(listed.map((r: { relationship_type: string }) => r.relationship_type))).toEqual(new Set(["father", "mother"]));
  });
});

// ------------------------------------------------------------------ dashboard and profile assistance

describe("profile assistance", () => {
  it("the overview shows only authorised summaries", async () => {
    const g = await makeGuardian();
    const cand = await makeCandidate();
    const rel = await link(g, cand, ["view_profile"]);
    expect((await call("GET", "guardians/overview/", g.token)).json().data.linked_candidates).toHaveLength(1);
    const detail = (await call("GET", `guardians/candidates/${rel}/`, g.token)).json().data;
    expect(detail).toHaveProperty("profile_summary");
    expect(detail).not.toHaveProperty("interest_summary");
    expect(detail).not.toHaveProperty("shortlist_count");
  });

  it("guardians edit only granted sections, with history, notification and activity", async () => {
    const g = await makeGuardian();
    const cand = await makeCandidate();
    const rel = await link(g, cand, { view_profile: [], edit_profile: ["about"] });
    const data = (await call("GET", `guardians/candidates/${rel}/profile/`, g.token)).json().data;
    expect(data.editable_sections).toEqual(["about"]);
    expect(data).not.toHaveProperty("phone");
    const ok = await call("PATCH", `guardians/candidates/${rel}/profile/`, g.token, { about: "Kind and caring.", version: data.version });
    expect(ok.statusCode, ok.body).toBe(200);
    const out = await call("PATCH", `guardians/candidates/${rel}/profile/`, g.token, { city: "Delhi" });
    expect([out.statusCode, out.json().error.code]).toEqual([403, "action_out_of_scope"]);
    const hist = (await call("GET", "candidate/profile/history/", cand.token)).json().data;
    expect(hist[0]).toMatchObject({ field: "about", actor_role: "guardian" });
    expect(await count("SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND title_key = 'guardian.profile.edited.title'", [cand.user.id])).toBe(1);
    const activity = (await call("GET", "candidate/family/activity/", cand.token)).json().data;
    expect(activity[0]).toMatchObject({ action: "profile.edited", guardian: g.name, relationship_id: rel });
    expect((await call("GET", `candidate/family/activity/?relationship=${randomUUID()}`, cand.token)).json().data).toEqual([]);
  });

  it("protected and identity fields are refused", async () => {
    const g = await makeGuardian();
    const cand = await makeCandidate();
    const rel = await link(g, cand, { view_profile: [], edit_profile: [] });
    for (const [field, value] of [
      ["status", "approved"],
      ["owner_user", randomUUID()],
      ["phone", "+919999999999"],
      ["email", "x@example.test"],
      ["password", "x"],
      ["profile_visibility", "hidden"],
      ["verification_level", "id_verified"],
      ["completeness_pct", 100],
    ] as const) {
      const res = await call("PATCH", `guardians/candidates/${rel}/profile/`, g.token, { [field]: value });
      expect([res.statusCode, res.json().error.code], field).toEqual([403, "field_not_editable"]);
    }
    const dob = await call("PATCH", `guardians/candidates/${rel}/profile/`, g.token, { date_of_birth: "1990-01-01" });
    expect([dob.statusCode, dob.json().error.code]).toEqual([403, "suggestion_only"]);
    const row = (await pool.query("SELECT status, owner_user_id FROM candidate_profiles WHERE id = $1", [cand.profileId])).rows[0];
    expect(row).toEqual({ status: "approved", owner_user_id: cand.user.id });
  });

  it("suggestions: accept applies the change, a stale one conflicts", async () => {
    const g = await makeGuardian();
    const cand = await makeCandidate();
    const rel = await link(g, cand, ["view_profile"]);
    const s1 = await call("POST", `guardians/candidates/${rel}/suggestions/`, g.token, { area: "profile", changes: { occupation: "Engineer" }, note: "Update job" });
    expect(s1.statusCode, s1.body).toBe(201);
    const pending = (await call("GET", "candidate/family/suggestions/?status=pending", cand.token)).json().data;
    expect(pending[0].changes).toEqual({ occupation: "Engineer" });
    const accepted = await call("POST", `candidate/family/suggestions/${s1.json().data.id}/accept/`, cand.token);
    expect([accepted.statusCode, accepted.json().data.status]).toEqual([200, "accepted"]);
    expect((await pool.query("SELECT occupation FROM candidate_profiles WHERE id = $1", [cand.profileId])).rows[0].occupation).toBe("Engineer");
    expect(await count("SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND title_key = 'guardian.suggestion.decided.title'", [g.id])).toBe(1);
    const again = await call("POST", `candidate/family/suggestions/${s1.json().data.id}/accept/`, cand.token);
    expect([again.statusCode, again.json().error.code]).toEqual([400, "invalid_state"]);

    const s2 = (await call("POST", `guardians/candidates/${rel}/suggestions/`, g.token, { area: "profile", changes: { city: "Kannur" } })).json().data.id;
    expect((await call("PATCH", "candidate/profile/", cand.token, { city: "Kollam" })).statusCode).toBe(200);
    const res = await call("POST", `candidate/family/suggestions/${s2}/accept/`, cand.token);
    expect([res.statusCode, res.json().error.code]).toEqual([409, "edit_conflict"]);
    expect((await pool.query("SELECT status FROM profile_change_suggestions WHERE id = $1", [s2])).rows[0].status).toBe("conflict");
  });

  it("a rejected suggestion leaves the profile unchanged", async () => {
    const g = await makeGuardian();
    const cand = await makeCandidate();
    const rel = await link(g, cand, ["view_profile"]);
    const sid = (await call("POST", `guardians/candidates/${rel}/suggestions/`, g.token, { area: "profile", changes: { marital_status: "divorced" } })).json().data.id;
    expect((await call("POST", `candidate/family/suggestions/${sid}/reject/`, cand.token)).json().data.status).toBe("rejected");
    expect((await pool.query("SELECT marital_status FROM candidate_profiles WHERE id = $1", [cand.profileId])).rows[0].marital_status).toBe("never_married");
    expect((await call("POST", `candidate/family/suggestions/${sid}/maybe/`, cand.token)).statusCode).toBe(404);
  });

  it("preference suggestions apply to the candidate's preferences", async () => {
    const g = await makeGuardian();
    const cand = await makeCandidate();
    const rel = await link(g, cand, ["manage_preferences"]);
    const sid = (await call("POST", `guardians/candidates/${rel}/suggestions/`, g.token, { area: "preferences", changes: { age_min: 26, age_max: 33 } })).json().data.id;
    expect((await call("POST", `candidate/family/suggestions/${sid}/accept/`, cand.token)).statusCode).toBe(200);
    expect((await pool.query("SELECT age_min, age_max FROM partner_preferences WHERE profile_id = $1", [cand.profileId])).rows[0]).toEqual({ age_min: 26, age_max: 33 });
  });

  it("guardians manage preferences with the scope", async () => {
    const g = await makeGuardian();
    const cand = await makeCandidate();
    const rel = await link(g, cand, ["manage_preferences"]);
    const res = await call("PATCH", `guardians/candidates/${rel}/preferences/`, g.token, { age_min: 25, age_max: 32 });
    expect([res.statusCode, res.json().data.age_min]).toEqual([200, 25]);
  });

  it("guardians upload photos with the scope but cannot delete the candidate's own", async () => {
    const g = await makeGuardian();
    const cand = await makeCandidate();
    const rel = await link(g, cand, ["view_profile", "manage_photos"]);
    const body = multipart("image", "g.png", "image/png", await pngBytes());
    const up = await app.inject({ method: "POST", url: `/api/v1/guardians/candidates/${rel}/photos/`, payload: body.payload, headers: { ...body.headers, authorization: `Bearer ${g.token}` } });
    expect(up.statusCode, up.body).toBe(201);
    expect(up.json().data.moderation_status).toBe("pending");
    const own = multipart("image", "c.png", "image/png", await pngBytes(50, 40));
    const mine = await app.inject({ method: "POST", url: "/api/v1/candidate/photos/", payload: own.payload, headers: { ...own.headers, authorization: `Bearer ${cand.token}` } });
    expect(mine.statusCode, mine.body).toBe(201);
    const ownId = mine.json().data.id;
    const listed = Object.fromEntries((await call("GET", `guardians/candidates/${rel}/photos/`, g.token)).json().data.map((p: { id: string }) => [p.id, p]));
    expect(listed[up.json().data.id].uploaded_by_me).toBe(true);
    expect(listed[ownId]).toMatchObject({ uploaded_by_me: false, uploaded_by_self: true });
    expect((await call("DELETE", `guardians/candidates/${rel}/photos/${ownId}/`, g.token)).statusCode).toBe(403);
    expect((await call("DELETE", `guardians/candidates/${rel}/photos/${up.json().data.id}/`, g.token)).statusCode).toBe(200);
  });
});

// ------------------------------------------------------------------ matchmaking assistance

describe("matchmaking assistance", () => {
  it("search uses the candidate's mutual eligibility and shows no contact", async () => {
    const { g, other, rel } = await matchable(["search_matches"]);
    const carl = await makeCandidate({ gender: "man", seeking: ["man"], name: "Carl Synthetic" });
    const res = await call("GET", `guardians/candidates/${rel}/search/`, g.token);
    expect(res.statusCode).toBe(200);
    const ids = res.json().data.map((p: { id: string }) => p.id);
    expect(ids).toContain(other.profileId);
    expect(ids).not.toContain(carl.profileId);
    expect(JSON.stringify(res.json().data)).not.toContain("phone");
    expect((await call("GET", `guardians/candidates/${rel}/profiles/${carl.profileId}/`, g.token)).statusCode).toBe(404);
  });

  it("a match suggestion becomes an interest only when the candidate approves", async () => {
    const { g, cand, other, rel } = await matchable(["search_matches", "suggest_matches"]);
    const s = await call("POST", `guardians/candidates/${rel}/match-suggestions/`, g.token, { profile_id: other.profileId, note: "Good family" });
    expect(s.statusCode, s.body).toBe(201);
    const interests = () => count("SELECT count(*)::int AS n FROM interest_requests WHERE from_profile_id = $1", [cand.profileId]);
    expect(await interests()).toBe(0);
    const listed = (await call("GET", "candidate/family/match-suggestions/?status=pending", cand.token)).json().data;
    expect(listed[0]).toMatchObject({ id: s.json().data.id, suggested_by: g.name, note: "Good family" });
    const approved = await call("POST", `candidate/family/match-suggestions/${s.json().data.id}/approve/`, cand.token);
    expect([approved.statusCode, approved.json().data.interest_status, approved.json().data.status]).toEqual([200, "sent", "approved"]);
    const interest = (await pool.query("SELECT id, initiated_by_id, source FROM interest_requests WHERE from_profile_id = $1", [cand.profileId])).rows[0];
    expect(interest).toMatchObject({ initiated_by_id: cand.user.id, source: "guardian_suggestion" });
    expect(await count("SELECT count(*)::int AS n FROM match_connections WHERE interest_id = $1", [interest.id])).toBe(0);
    expect((await call("POST", `candidate/interests/${interest.id}/accept/`, other.token)).statusCode).toBe(200);
    expect(await count("SELECT count(*)::int AS n FROM match_connections WHERE interest_id = $1", [interest.id])).toBe(1);
  });

  it("the candidate can dismiss a suggestion", async () => {
    const { g, cand, other, rel } = await matchable(["search_matches", "suggest_matches"]);
    const sid = (await call("POST", `guardians/candidates/${rel}/match-suggestions/`, g.token, { profile_id: other.profileId })).json().data.id;
    expect((await call("POST", `candidate/family/match-suggestions/${sid}/dismiss/`, cand.token)).json().data.status).toBe("dismissed");
    expect(await count("SELECT count(*)::int AS n FROM interest_requests WHERE from_profile_id = $1", [cand.profileId])).toBe(0);
  });

  it("revoking suggest_matches withdraws pending suggestions", async () => {
    const { g, cand, other, rel } = await matchable(["search_matches", "suggest_matches"]);
    const sid = (await call("POST", `guardians/candidates/${rel}/match-suggestions/`, g.token, { profile_id: other.profileId })).json().data.id;
    await revoke(cand, rel, "suggest_matches");
    expect((await pool.query("SELECT status FROM guardian_match_suggestions WHERE id = $1", [sid])).rows[0].status).toBe("withdrawn");
  });

  it("the shared shortlist shows who added each entry", async () => {
    const { g, cand, other, rel } = await matchable(["search_matches", "manage_shortlist"]);
    const res = await call("POST", `guardians/candidates/${rel}/shortlist/`, g.token, { profile_id: other.profileId });
    expect([res.statusCode, res.json().data.added_by_me]).toEqual([201, true]);
    expect((await call("GET", "candidate/shortlist/", cand.token)).json().data[0].added_by).toBe(g.name);
  });

  it("a prepared interest waits for the candidate and is hidden until then", async () => {
    const { g, cand, other, rel } = await matchable(["search_matches", "send_interest"]);
    const res = await call("POST", `guardians/candidates/${rel}/interests/`, g.token, { profile_id: other.profileId });
    expect([res.statusCode, res.json().data.status]).toEqual([201, "awaiting_candidate"]);
    const iid = res.json().data.id;
    expect((await call("GET", "candidate/interests/", other.token)).json().data).toEqual([]);
    expect((await call("POST", `candidate/interests/${iid}/accept/`, other.token)).statusCode).toBe(404);
    const awaiting = (await call("GET", "candidate/interests/?box=awaiting", cand.token)).json().data;
    expect(awaiting[0].prepared_by_family).toBe(true);
    expect((await call("POST", `candidate/interests/${iid}/approve/`, cand.token)).json().data.status).toBe("sent");
    expect((await call("GET", "candidate/interests/", other.token)).json().data).toHaveLength(1);
  });

  it("interest tracking needs the scope and shows no contact or chat fields", async () => {
    const { g, cand, other, rel } = await matchable(["view_interest_status"]);
    const iid = (await call("POST", "candidate/interests/", other.token, { profile_id: cand.profileId })).json().data.id;
    let rows = (await call("GET", `guardians/candidates/${rel}/interests/`, g.token)).json().data;
    expect(rows[0]).toMatchObject({ direction: "received", status: "sent" });
    await call("POST", `candidate/interests/${iid}/accept/`, cand.token);
    rows = (await call("GET", `guardians/candidates/${rel}/interests/`, g.token)).json().data;
    expect(rows[0].status).toBe("accepted");
    const text = JSON.stringify(rows);
    for (const secret of [other.user.phone, other.user.email, cand.user.phone, "message", "conversation", "chat"]) expect(text).not.toContain(secret);
  });

  it("guardians can never accept or decline interests", async () => {
    const { g, cand, other, rel } = await matchable(ALL_SCOPES);
    const iid = (await call("POST", "candidate/interests/", other.token, { profile_id: cand.profileId })).json().data.id;
    for (const action of ["accept", "decline"]) {
      expect((await call("POST", `candidate/interests/${iid}/${action}/`, g.token)).statusCode).toBe(403);
      expect((await call("POST", `guardians/candidates/${rel}/interests/${iid}/${action}/`, g.token)).statusCode).toBe(404);
    }
    expect((await pool.query("SELECT status FROM interest_requests WHERE id = $1", [iid])).rows[0].status).toBe("sent");
  });

  it("a guardian who is also a candidate cannot accept for their ward", async () => {
    const hybrid = await makeGuardian("Hybrid Synthetic", ["guardian", "candidate"]);
    const cand = await makeCandidate({ gender: "woman", seeking: ["man"] });
    const other = await makeCandidate({ gender: "man", seeking: ["woman"], name: "Bobby Synthetic" });
    await link(hybrid, cand, ALL_SCOPES);
    const iid = (await call("POST", "candidate/interests/", other.token, { profile_id: cand.profileId })).json().data.id;
    expect((await call("POST", `candidate/interests/${iid}/accept/`, hybrid.token)).statusCode).toBe(404);
    expect((await pool.query("SELECT status FROM interest_requests WHERE id = $1", [iid])).rows[0].status).toBe("sent");
  });
});

// ------------------------------------------------------------------ family coordination

describe("family notes", () => {
  it("are visible to the candidate and to guardians with the scope only", async () => {
    const g = await makeGuardian();
    const uncle = await makeGuardian("Uncle Synthetic");
    const cand = await makeCandidate();
    const rel = await link(g, cand, ["coordinate_family"]);
    const rel2 = await link(uncle, cand, ["view_profile"], "other");
    expect((await call("POST", `guardians/candidates/${rel}/family-notes/`, g.token, { body: "Meeting on Sunday?" })).statusCode).toBe(201);
    expect((await call("GET", "candidate/family/notes/", cand.token)).json().data[0].body).toBe("Meeting on Sunday?");
    expect((await call("GET", `guardians/candidates/${rel2}/family-notes/`, uncle.token)).statusCode).toBe(403);
    const reply = await call("POST", "candidate/family/notes/", cand.token, { body: "Yes, after lunch." });
    expect([reply.statusCode, reply.json().data.author]).toEqual([201, "Asha Test"]);
    expect(await count("SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND title_key = 'guardian.family.note.title'", [g.id])).toBe(1);
    expect(await count("SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND title_key = 'guardian.family.note.title'", [uncle.id])).toBe(0);
  });

  it("a note about a profile the candidate cannot see is refused", async () => {
    const cand = await makeCandidate({ gender: "woman", seeking: ["man"] });
    const carl = await makeCandidate({ gender: "man", seeking: ["man"], name: "Carl Synthetic" });
    expect((await call("POST", "candidate/family/notes/", cand.token, { body: "Him?", about_profile_id: carl.profileId })).statusCode).toBe(404);
  });
});

// ------------------------------------------------------------------ security

describe("security", () => {
  it("anonymous callers get 401 everywhere", async () => {
    const rid = randomUUID();
    for (const path of [...DELEGATE_GETS.map((p) => `guardians/candidates/${rid}/${p}`), "guardians/me/", "guardians/invitations/", "candidate/family/guardians/"]) {
      expect((await call("GET", path, null)).statusCode, path).toBe(401);
    }
  });

  it("an unlinked guardian gets 404 for someone else's link", async () => {
    const owner = await makeGuardian("Owner Synthetic");
    const intruder = await makeGuardian("Intruder Synthetic");
    const cand = await makeCandidate();
    const rel = await link(owner, cand, ALL_SCOPES);
    for (const p of DELEGATE_GETS) expect((await call("GET", `guardians/candidates/${rel}/${p}`, intruder.token)).statusCode, p).toBe(404);
    expect((await call("PATCH", `guardians/candidates/${rel}/profile/`, intruder.token, { about: "x" })).statusCode).toBe(404);
  });

  it("the candidate role alone cannot use delegate routes", async () => {
    const cand = await makeCandidate();
    const rel = await link(await makeGuardian(), cand, ALL_SCOPES);
    const other = await makeCandidate({ name: "Other Synthetic" });
    expect((await call("GET", `guardians/candidates/${rel}/profile/`, other.token)).statusCode).toBe(403);
  });

  it("a linked guardian without scopes is refused everywhere", async () => {
    const g = await makeGuardian();
    const rel = await link(g, await makeCandidate());
    for (const p of DELEGATE_GETS.slice(1)) {
      if (p === "suggestions/") continue; // listing own suggestions needs only an active link
      const res = await call("GET", `guardians/candidates/${rel}/${p}`, g.token);
      expect([res.statusCode, res.json().error.code], p).toEqual([403, "permission_missing"]);
    }
  });

  it("inviting never links automatically", async () => {
    const cand = await makeCandidate();
    await invite(await makeGuardian(), cand.user.phone);
    expect(await relsFor(cand.profileId)).toBe(0);
  });

  it("someone else cannot accept an invitation, even with the stolen token", async () => {
    const g = await makeGuardian();
    const target = await makeCandidate();
    const attacker = await makeCandidate({ name: "Attacker Synthetic" });
    const id = (await invite(g, target.user.phone)).json().data.id;
    expect((await call("POST", `candidate/family/invitations/${id}/accept/`, attacker.token, {})).statusCode).toBe(404);
    expect((await call("GET", "candidate/family/invitations/", attacker.token)).json().data).toEqual([]);
    const token = inviteToken(target.user.phone);
    expect((await call("POST", `candidate/family/invitations/${id}/accept/`, attacker.token, { token })).statusCode).toBe(404);
    expect(await relsFor(target.profileId)).toBe(0);
    expect(await relsFor(attacker.profileId)).toBe(0);
  });

  it("a guardian-only account cannot accept invitations, and nobody can invite themselves", async () => {
    const g = await makeGuardian();
    const other = await makeGuardian("Another Synthetic");
    const id = (await invite(g, other.phone, "phone", "other")).json().data.id;
    expect((await call("POST", `candidate/family/invitations/${id}/accept/`, other.token, {})).statusCode).toBe(403);
    const both = await makeGuardian("Both Synthetic", ["guardian", "candidate"]);
    expect((await invite(both, both.phone, "phone", "other")).statusCode).toBe(400);
  });

  it.each(["", "x", "A".repeat(43), "../../etc/passwd", "' OR 1=1 --"])("invalid token %j is rejected uniformly", async (token) => {
    const cand = await makeCandidate();
    const res = await call("POST", "candidate/family/invitations/resolve/", cand.token, { token });
    expect(res.statusCode).toBe(404);
    expect(["invitation_invalid", "not_found"]).toContain(res.json().error.code);
  });

  it("a guardian cannot see another guardian's invitations", async () => {
    const g1 = await makeGuardian();
    const g2 = await makeGuardian("Second Synthetic");
    const id = (await invite(g1, newPhone(), "phone", "other")).json().data.id;
    expect((await call("GET", `guardians/invitations/${id}/`, g2.token)).statusCode).toBe(404);
    expect((await call("POST", `guardians/invitations/${id}/cancel/`, g2.token)).statusCode).toBe(404);
  });

  it("guardians cannot change permissions, their own or another guardian's", async () => {
    const father = await makeGuardian("Father Synthetic");
    const mother = await makeGuardian("Mother Synthetic");
    const cand = await makeCandidate();
    const relF = await link(father, cand, ["view_profile"]);
    const relM = await link(mother, cand, ["view_profile"]);
    expect((await call("PUT", `candidate/family/guardians/${relF}/permissions/`, father.token, { grants: [{ scope: "edit_profile" }] })).statusCode).toBe(403);
    expect((await call("DELETE", `candidate/family/guardians/${relM}/permissions/view_profile/`, father.token)).statusCode).toBe(403);
    expect(await count("SELECT count(*)::int AS n FROM guardian_permissions WHERE relationship_id = $1 AND revoked_at IS NULL", [relM])).toBe(1);
  });

  it("a candidate cannot manage another candidate's guardians", async () => {
    const cand = await makeCandidate();
    const rel = await link(await makeGuardian(), cand, ["view_profile"]);
    const other = await makeCandidate({ name: "Other Synthetic" });
    expect((await call("GET", `candidate/family/guardians/${rel}/`, other.token)).statusCode).toBe(404);
    expect((await call("POST", `candidate/family/guardians/${rel}/revoke/`, other.token)).statusCode).toBe(404);
    expect((await call("PUT", `candidate/family/guardians/${rel}/permissions/`, other.token, { grants: [] })).statusCode).toBe(404);
    expect((await call("GET", `candidate/family/guardians/${rel}/`, cand.token)).statusCode).toBe(200);
  });

  it("another candidate's suggestions cannot be decided", async () => {
    const { g, cand, other, rel } = await matchable(["view_profile", "search_matches", "suggest_matches"]);
    const sid = (await call("POST", `guardians/candidates/${rel}/suggestions/`, g.token, { area: "profile", changes: { occupation: "Doctor" } })).json().data.id;
    const msid = (await call("POST", `guardians/candidates/${rel}/match-suggestions/`, g.token, { profile_id: other.profileId })).json().data.id;
    expect((await call("POST", `candidate/family/suggestions/${sid}/accept/`, other.token)).statusCode).toBe(404);
    expect((await call("POST", `candidate/family/match-suggestions/${msid}/approve/`, other.token)).statusCode).toBe(404);
    expect((await call("GET", "candidate/family/suggestions/", other.token)).json().data).toEqual([]);
    expect((await call("GET", "candidate/family/match-suggestions/", other.token)).json().data).toEqual([]);
    expect((await call("GET", "candidate/family/activity/", other.token)).json().data).toEqual([]);
  });

  it("a suspended candidate blocks delegate access", async () => {
    const g = await makeGuardian();
    const cand = await makeCandidate();
    const rel = await link(g, cand, ["view_profile"]);
    await pool.query("UPDATE users SET status = 'suspended' WHERE id = $1", [cand.user.id]);
    const res = await call("GET", `guardians/candidates/${rel}/profile/`, g.token);
    expect([res.statusCode, res.json().error.code]).toEqual([403, "delegation_inactive"]);
  });

  it("a guardian linked to two candidates cannot mix them", async () => {
    const g = await makeGuardian();
    const a = await makeCandidate({ name: "Anna Synthetic" });
    const b = await makeCandidate({ name: "Beena Synthetic" });
    const relA = await link(g, a, ["view_profile"]);
    const relB = await link(g, b, []);
    expect((await call("GET", `guardians/candidates/${relA}/profile/`, g.token)).json().data.id).toBe(a.profileId);
    expect((await call("GET", `guardians/candidates/${relB}/profile/`, g.token)).statusCode).toBe(403);
  });

  it("delegate views never return credentials or private settings", async () => {
    const g = await makeGuardian();
    const cand = await makeCandidate();
    const rel = await link(g, cand, ALL_SCOPES);
    const text = (await call("GET", `guardians/candidates/${rel}/profile/`, g.token)).body + (await call("GET", `guardians/candidates/${rel}/`, g.token)).body;
    for (const secret of [cand.user.phone, cand.user.email, "password", "privacy", "consent"]) expect(text).not.toContain(secret);
  });

  it("guardians cannot read the candidate's notifications or change privacy", async () => {
    const g = await makeGuardian();
    const cand = await makeCandidate();
    await link(g, cand, ALL_SCOPES);
    const candIds = new Set((await pool.query("SELECT id FROM notifications WHERE user_id = $1", [cand.user.id])).rows.map((r) => r.id));
    const seen = (await call("GET", "notifications/", g.token)).json().data.map((n: { id: string }) => n.id);
    expect(candIds.size).toBeGreaterThan(0);
    expect(seen.filter((id: string) => candIds.has(id))).toEqual([]);
    expect((await call("PATCH", "candidate/privacy/", g.token, { profile_visibility: "hidden" })).statusCode).toBe(403);
  });

  it("no guardian route exists for candidate-only actions", async () => {
    const source = readFileSync(new URL("../modules/guardians.ts", import.meta.url), "utf8");
    const routes = [...source.matchAll(/route\(app, "[A-Z]+", "(guardians\/[^"]*)"/g)].map((m) => m[1]).join(" ");
    expect(routes).toContain("guardians/candidates/:relId/profile/");
    for (const word of ["privacy", "consent", "password", "verification", "contact", "chat", "conversation", "message", "accept", "decline", "permission"]) {
      expect(routes, word).not.toContain(word);
    }
  });
});
