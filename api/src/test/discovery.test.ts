/**
 * Mutual eligibility, search, member profiles, recently viewed, compare, recommendations,
 * shortlist, blocks and private photo access. Ported from tests/backend/test_candidates_matchmaking.py,
 * test_phase2_candidate.py and test_backend_audit_discovery.py (discovery parts).
 */
import { randomUUID } from "node:crypto";

import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { pool } from "../db/pool.js";
import { isEligible, subjectById } from "../matchmaking/eligibility.js";
import { createServer } from "../routes.js";
import { createUser, makeCandidate, multipart, pngBytes, resetState, setSetting, tokensFor } from "./helpers.js";

const app = createServer();
afterAll(async () => {
  await removeCulture();
  await app.close();
  await pool.end();
});
beforeEach(async () => {
  await resetState();
  // Each test starts with an empty member pool so results only contain its own profiles.
  await pool.query("UPDATE candidate_profiles SET status = 'draft'");
});

type Method = "GET" | "POST" | "PATCH" | "DELETE";
const call = (method: Method, url: string, token: string, payload?: unknown, headers: Record<string, string> = {}) =>
  app.inject({ method, url: `/api/v1/${url}`, payload: payload as object, headers: { authorization: `Bearer ${token}`, ...headers } });

const eligible = async (viewer: string, target: string) => isEligible((await subjectById(viewer))!, target);

async function pair() {
  const alice = await makeCandidate({ gender: "woman", seeking: ["man"], name: "Alice Test" });
  const bob = await makeCandidate({ gender: "man", seeking: ["woman"], name: "Bobby Test" });
  return { alice, bob };
}

async function culture() {
  const rel = randomUUID();
  const com = randomUUID();
  const subA = randomUUID();
  const subB = randomUUID();
  const rashiA = randomUUID();
  const rashiB = randomUUID();
  const ins = (table: string, cols: string, vals: unknown[]) =>
    pool.query(`INSERT INTO ${table} (id, created_at, updated_at, name_ml, is_active, sort_order, ${cols}) VALUES ($1, now(), now(), '', true, 0, ${vals.slice(1).map((_, i) => `$${i + 2}`).join(", ")})`, vals);
  const tag = rel.slice(0, 8);
  await ins("religions", "name_en, code", [rel, "Synthetic Religion", `syn-rel-${tag}`]);
  await ins("communities", "name_en, code, religion_id", [com, "Synthetic Community", `syn-com-${tag}`, rel]);
  await ins("sub_communities", "name_en, code, community_id", [subA, "Sub A", `sub-a-${tag}`, com]);
  await ins("sub_communities", "name_en, code, community_id", [subB, "Sub B", `sub-b-${tag}`, com]);
  await ins("rashis", "name_en, code, number", [rashiA, "Rashi A", `rashi-a-${tag}`, 100 + 2 * cultureCount]);
  await ins("rashis", "name_en, code, number", [rashiB, "Rashi B", `rashi-b-${tag}`, 101 + 2 * cultureCount++]);
  created.push(["rashis", rashiA], ["rashis", rashiB], ["sub_communities", subA], ["sub_communities", subB], ["communities", com], ["religions", rel]);
  return { rel, com, subA, subB, rashiA, rashiB };
}

const created: [string, string][] = [];

/** Removes the synthetic reference rows so later test files see only the seeded lists. */
async function removeCulture() {
  for (const [table, id] of created) {
    const refs = await pool.query<{ tbl: string; col: string; nullable: boolean }>(
      `SELECT c.conrelid::regclass::text AS tbl, a.attname AS col, NOT a.attnotnull AS nullable
         FROM pg_constraint c JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
        WHERE c.contype = 'f' AND c.confrelid = $1::regclass`,
      [table],
    );
    for (const { tbl, col, nullable } of refs.rows) {
      await pool.query(nullable ? `UPDATE ${tbl} SET ${col} = NULL WHERE ${col} = $1` : `DELETE FROM ${tbl} WHERE ${col} = $1`, [id]);
    }
    await pool.query(`DELETE FROM ${table} WHERE id = $1`, [id]);
  }
}

let cultureCount = 0;

describe("mutual eligibility (D-10)", () => {
  it("needs both sides' preferences", async () => {
    const { alice, bob } = await pair();
    const carl = await makeCandidate({ gender: "man", seeking: ["man"], name: "Carl Test" });
    expect(await eligible(alice.profileId, bob.profileId)).toBe(true);
    expect(await eligible(bob.profileId, alice.profileId)).toBe(true);
    expect(await eligible(alice.profileId, carl.profileId)).toBe(false);
    const ids = (await call("GET", "candidate/search/", alice.token)).json().data.map((c: { id: string }) => c.id);
    expect(ids).toContain(bob.profileId);
    expect(ids).not.toContain(carl.profileId);
  });

  it("has no fixed gender pairing", async () => {
    const a = await makeCandidate({ gender: "woman", seeking: ["woman"], name: "Anu Test" });
    const b = await makeCandidate({ gender: "woman", seeking: ["woman"], name: "Bina Test" });
    expect(await eligible(a.profileId, b.profileId)).toBe(true);
  });

  it("hides profiles without 'looking for' and blocks their discovery", async () => {
    const alice = await makeCandidate({ gender: "woman", seeking: ["man"] });
    const bob = await makeCandidate({ gender: "man", seeking: [], name: "Bobby Test" });
    expect(await eligible(alice.profileId, bob.profileId)).toBe(false);
    const res = await call("GET", "candidate/search/", bob.token);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe("seeking_not_set");
    const ml = await call("GET", "candidate/search/", bob.token, undefined, { "accept-language": "ml" });
    expect(ml.json().message).toMatch(/[ഀ-ൿ]/);
  });

  it("applies age preferences on both sides", async () => {
    const alice = await makeCandidate({ gender: "woman", seeking: ["man"], dob: "1996-01-01" });
    const bob = await makeCandidate({ gender: "man", seeking: ["woman"], name: "Bobby Test", dob: "1990-01-01" });
    await pool.query("UPDATE partner_preferences SET age_max = 25 WHERE profile_id = $1", [bob.profileId]);
    expect(await eligible(alice.profileId, bob.profileId)).toBe(false);
    await pool.query("UPDATE partner_preferences SET age_max = NULL, age_min = 40 WHERE profile_id = $1", [alice.profileId]);
    expect(await eligible(alice.profileId, bob.profileId)).toBe(false);
  });

  it("keeps blank religion eligible unless the viewer requires it, and explicit search excludes blanks", async () => {
    const { rel } = await culture();
    const { alice, bob } = await pair();
    const prefs = (await pool.query("SELECT id FROM partner_preferences WHERE profile_id = $1", [alice.profileId])).rows[0].id;
    await pool.query("INSERT INTO partner_preferences_religions (partnerpreferences_id, religion_id) VALUES ($1, $2)", [prefs, rel]);
    await pool.query(`UPDATE partner_preferences SET must_have = '["religions"]' WHERE id = $1`, [prefs]);
    expect(await eligible(alice.profileId, bob.profileId)).toBe(true);
    await pool.query(`UPDATE partner_preferences SET include_unspecified = '{"religions": false}' WHERE id = $1`, [prefs]);
    expect(await eligible(alice.profileId, bob.profileId)).toBe(false);
    await pool.query(`UPDATE partner_preferences SET include_unspecified = '{}' WHERE id = $1`, [prefs]);
    const res = await call("GET", `candidate/search/?religion=${rel}`, alice.token);
    expect(res.json().meta.total).toBe(0);
  });

  it("applies the other member's marital status and country filters to the viewer", async () => {
    const { alice, bob } = await pair();
    await pool.query(`UPDATE partner_preferences SET marital_statuses = '["divorced"]' WHERE profile_id = $1`, [bob.profileId]);
    expect(await eligible(alice.profileId, bob.profileId)).toBe(false);
    await pool.query(`UPDATE partner_preferences SET marital_statuses = '[]' WHERE profile_id = $1`, [bob.profileId]);
    const prefs = (await pool.query("SELECT id FROM partner_preferences WHERE profile_id = $1", [bob.profileId])).rows[0].id;
    const uae = (await pool.query("SELECT id FROM countries WHERE iso2 = 'AE'")).rows[0].id;
    await pool.query("INSERT INTO partner_preferences_countries (partnerpreferences_id, country_id) VALUES ($1, $2)", [prefs, uae]);
    expect(await eligible(alice.profileId, bob.profileId)).toBe(false);
    await pool.query("UPDATE candidate_profiles SET current_country_id = $2 WHERE id = $1", [alice.profileId, uae]);
    expect(await eligible(alice.profileId, bob.profileId)).toBe(true);
  });

  it("makes sub-community and rashi preferences hard only when required", async () => {
    const c = await culture();
    const { alice, bob } = await pair();
    await pool.query("UPDATE candidate_profiles SET religion_id = $2, community_id = $3, sub_community_id = $4, rashi_id = $5 WHERE id = $1", [bob.profileId, c.rel, c.com, c.subB, c.rashiB]);
    const res = await call("PATCH", "candidate/preferences/", alice.token, { sub_communities: [c.subA], rashis: [c.rashiA] });
    expect(res.statusCode, res.body).toBe(200);
    expect(await eligible(alice.profileId, bob.profileId)).toBe(true);
    await call("PATCH", "candidate/preferences/", alice.token, { must_have: ["sub_communities"] });
    expect(await eligible(alice.profileId, bob.profileId)).toBe(false);
    await pool.query("UPDATE candidate_profiles SET sub_community_id = NULL WHERE id = $1", [bob.profileId]);
    expect(await eligible(alice.profileId, bob.profileId)).toBe(true);
  });

  it("excludes hidden, unapproved, suspended, blocked and moderated profiles", async () => {
    const { alice, bob } = await pair();
    await pool.query("UPDATE profile_privacy_settings SET profile_visibility = 'hidden' WHERE profile_id = $1", [bob.profileId]);
    expect(await eligible(alice.profileId, bob.profileId)).toBe(false);
    await pool.query("UPDATE profile_privacy_settings SET profile_visibility = 'members' WHERE profile_id = $1", [bob.profileId]);
    await pool.query("UPDATE users SET status = 'suspended' WHERE id = $1", [bob.user.id]);
    expect(await eligible(alice.profileId, bob.profileId)).toBe(false);
    await pool.query("UPDATE users SET status = 'active' WHERE id = $1", [bob.user.id]);
    const moderator = await createUser({ roles: ["moderator"] });
    await pool.query(
      `INSERT INTO moderation_actions (id, created_at, updated_at, action, reason, ends_at, lifted_at, lift_reason, created_by_id, target_user_id)
       VALUES (gen_random_uuid(), now(), now(), 'hide_from_discovery', 'synthetic', NULL, NULL, '', $1, $2)`,
      [moderator.id, bob.user.id],
    );
    expect(await eligible(alice.profileId, bob.profileId)).toBe(false);
  });
});

describe("search and member profiles", () => {
  it("needs an approved profile", async () => {
    const alice = await makeCandidate({ approved: false });
    const res = await call("GET", "candidate/search/", alice.token);
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe("profile_not_approved");
    await pool.query("UPDATE candidate_profiles SET status = 'paused' WHERE id = $1", [alice.profileId]);
    expect((await call("GET", "candidate/search/", alice.token)).json().error.code).toBe("profile_paused");
  });

  it("never returns private fields", async () => {
    const { alice } = await pair();
    const res = await call("GET", "candidate/search/", alice.token);
    expect(res.statusCode, res.body).toBe(200);
    const card = res.json().data[0];
    for (const field of ["phone", "email", "date_of_birth", "full_name", "status", "version", "owner_user_id"]) expect(card).not.toHaveProperty(field);
    expect(card).toMatchObject({ display_name: "Bobby", shortlisted: false, latest_interest_status: null, primary_photo_id: null });
    expect(res.json().meta).toMatchObject({ page: 1, total: 1 });
  });

  it("filters by sub-community, rashi, city and age, and validates parameters", async () => {
    const c = await culture();
    const { alice, bob } = await pair();
    const carl = await makeCandidate({ gender: "man", seeking: ["woman"], name: "Carl Test", fields: { city: "Thrissur", date_of_birth: "1985-02-01" } });
    await pool.query("UPDATE candidate_profiles SET sub_community_id = $2, rashi_id = $3 WHERE id = $1", [bob.profileId, c.subA, c.rashiA]);
    const ids = async (q: string) => new Set((await call("GET", `candidate/search/?${q}`, alice.token)).json().data.map((x: { id: string }) => x.id));
    expect(await ids("")).toEqual(new Set([bob.profileId, carl.profileId]));
    expect(await ids(`sub_community=${c.subA}`)).toEqual(new Set([bob.profileId]));
    expect(await ids(`rashi=${c.rashiA}`)).toEqual(new Set([bob.profileId]));
    expect(await ids(`rashi=${c.rashiB}`)).toEqual(new Set());
    expect(await ids("city=thris")).toEqual(new Set([carl.profileId]));
    expect(await ids("age_max=35")).toEqual(new Set([bob.profileId]));
    const bad = await call("GET", "candidate/search/?age_min=12&religion=nope&marital_status=x", alice.token);
    expect(Object.keys(bad.json().error.details).sort()).toEqual(["age_min", "marital_status", "religion"]);
  });

  it("asks for a plan with advanced search when filtering by community", async () => {
    const c = await culture();
    const { alice } = await pair();
    await pool.query("UPDATE plans SET advanced_search = false WHERE audience = 'individual' AND is_free");
    const free = await pool.query("SELECT 1 FROM plans WHERE audience = 'individual' AND is_free AND is_active");
    const res = await call("GET", `candidate/search/?community=${c.com}`, alice.token);
    // The plans are shared with the other test files, which run in any order.
    await pool.query("UPDATE plans SET advanced_search = true WHERE audience = 'individual' AND is_free");
    if (free.rowCount) {
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe("feature_not_in_plan");
    } else {
      expect(res.statusCode).toBe(200);
    }
  });

  it("opens only visible profiles by id, with no existence oracle", async () => {
    const { alice, bob } = await pair();
    expect((await call("GET", `candidate/profiles/${bob.profileId}/`, alice.token)).statusCode).toBe(200);
    for (const status of ["submitted", "changes_required", "rejected", "paused", "draft"]) {
      await pool.query("UPDATE candidate_profiles SET status = $2 WHERE id = $1", [bob.profileId, status]);
      expect((await call("GET", `candidate/profiles/${bob.profileId}/`, alice.token)).statusCode, status).toBe(404);
    }
    await pool.query("UPDATE candidate_profiles SET status = 'approved' WHERE id = $1", [bob.profileId]);
    await pool.query("UPDATE profile_privacy_settings SET profile_visibility = 'hidden' WHERE profile_id = $1", [bob.profileId]);
    expect((await call("GET", `candidate/profiles/${bob.profileId}/`, alice.token)).statusCode).toBe(404);
    expect((await call("GET", "candidate/profiles/00000000-0000-0000-0000-000000000000/", alice.token)).statusCode).toBe(404);
    expect((await call("GET", "candidate/profiles/not-an-id/", alice.token)).statusCode).toBe(404);
    expect((await call("GET", `candidate/profiles/${alice.profileId}/`, alice.token)).statusCode).toBe(404);
  });

  it("follows cultural and family privacy and explains compatibility", async () => {
    const c = await culture();
    const { alice, bob } = await pair();
    await pool.query("UPDATE candidate_profiles SET religion_id = $2, community_id = $3, sub_community_id = $4, rashi_id = $5, father_occupation = 'Teacher' WHERE id = $1", [
      bob.profileId,
      c.rel,
      c.com,
      c.subA,
      c.rashiA,
    ]);
    await call("PATCH", "candidate/preferences/", alice.token, { rashis: [c.rashiA] });
    let card = (await call("GET", `candidate/profiles/${bob.profileId}/`, alice.token)).json().data;
    expect(card.rashi.id).toBe(c.rashiA);
    expect(card.sub_community.id).toBe(c.subA);
    expect(card).not.toHaveProperty("father_occupation"); // family defaults to after_interest
    expect(card.compatibility.criteria).toContainEqual({ key: "rashis", status: "match", hard: false });
    await pool.query("UPDATE profile_privacy_settings SET cultural_visibility = 'only_me' WHERE profile_id = $1", [bob.profileId]);
    card = (await call("GET", `candidate/profiles/${bob.profileId}/`, alice.token)).json().data;
    for (const key of ["religion", "community", "sub_community", "nakshatra", "rashi"]) expect(card).not.toHaveProperty(key);
    expect(card.compatibility.criteria).toContainEqual({ key: "rashis", status: "not_shared", hard: false });
  });

  it("keeps a recently viewed list that drops profiles no longer visible", async () => {
    const { alice, bob } = await pair();
    const carl = await makeCandidate({ gender: "man", seeking: ["woman"], name: "Carl Test" });
    await call("GET", `candidate/profiles/${bob.profileId}/`, alice.token);
    await call("GET", `candidate/profiles/${carl.profileId}/`, alice.token);
    let list = (await call("GET", "candidate/recently-viewed/", alice.token)).json();
    expect(list.data.map((c: { id: string }) => c.id)).toEqual([carl.profileId, bob.profileId]);
    expect(list.data[0].viewed_at).toBeTruthy();
    await pool.query("UPDATE profile_privacy_settings SET profile_visibility = 'hidden' WHERE profile_id = $1", [carl.profileId]);
    list = (await call("GET", "candidate/recently-viewed/", alice.token)).json();
    expect(list.data.map((c: { id: string }) => c.id)).toEqual([bob.profileId]);
    const cleared = await call("DELETE", "candidate/recently-viewed/", alice.token);
    expect(cleared.json().data.deleted).toBe(2);
  });

  it("compares two or three visible profiles", async () => {
    const { alice, bob } = await pair();
    const carl = await makeCandidate({ gender: "man", seeking: ["woman"], name: "Carl Test" });
    const ok = await call("GET", `candidate/compare/?ids=${bob.profileId},${carl.profileId}`, alice.token);
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json().data).toHaveLength(2);
    expect(ok.json().data[0].compatibility).toBeTruthy();
    expect((await call("GET", `candidate/compare/?ids=${bob.profileId}`, alice.token)).statusCode).toBe(400);
    expect((await call("GET", "candidate/compare/?ids=a,b", alice.token)).json().error.details.ids).toEqual(["Give profile IDs separated by commas."]);
    expect((await call("GET", `candidate/compare/?ids=${bob.profileId},${randomUUID()}`, alice.token)).statusCode).toBe(404);
  });

  it("recommends eligible, complete profiles with reasons and no score", async () => {
    const { alice, bob } = await pair();
    await pool.query("UPDATE candidate_profiles SET completeness_pct = 90 WHERE id = $1", [bob.profileId]);
    const res = await call("GET", "candidate/recommendations/", alice.token);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().data).toHaveLength(1);
    const card = res.json().data[0];
    expect(card.id).toBe(bob.profileId);
    expect(card.reasons).toContain("complete_profile");
    expect(card).not.toHaveProperty("score");
    await call("POST", "candidate/shortlist/", alice.token, { profile_id: bob.profileId });
    expect((await call("GET", "candidate/recommendations/", alice.token)).json().data).toHaveLength(0);
  });
});

describe("shortlist and blocks", () => {
  it("adds, refuses duplicates, belongs to its owner and removes", async () => {
    const { alice, bob } = await pair();
    const carol = await makeCandidate({ gender: "woman", seeking: ["man"], name: "Carol Test" });
    const res = await call("POST", "candidate/shortlist/", alice.token, { profile_id: bob.profileId, note: "Kind" });
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json().data).toMatchObject({ added_by: "self", note: "Kind", profile: { id: bob.profileId } });
    const entry = res.json().data.id;
    expect((await call("DELETE", `candidate/shortlist/${entry}/`, carol.token)).statusCode).toBe(404);
    expect((await call("POST", "candidate/shortlist/", alice.token, { profile_id: bob.profileId })).statusCode).toBe(409);
    const list = (await call("GET", "candidate/shortlist/", alice.token)).json();
    expect(list.meta.total).toBe(1);
    expect((await call("GET", "candidate/search/", alice.token)).json().data[0].shortlisted).toBe(true);
    expect((await call("DELETE", `candidate/shortlist/${entry}/`, alice.token)).statusCode).toBe(200);
  });

  it("respects the plan's shortlist limit", async () => {
    const { alice, bob } = await pair();
    const free = await pool.query("SELECT id FROM plans WHERE audience = 'individual' AND is_free AND is_active");
    if (!free.rowCount) return;
    await pool.query("UPDATE plans SET max_shortlist = 0 WHERE id = $1", [free.rows[0].id]);
    const res = await call("POST", "candidate/shortlist/", alice.token, { profile_id: bob.profileId });
    await pool.query("UPDATE plans SET max_shortlist = NULL WHERE id = $1", [free.rows[0].id]);
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe("plan_limit_reached");
  });

  it("blocking hides the profile both ways and clears the shortlist", async () => {
    const { alice, bob } = await pair();
    await call("POST", "candidate/shortlist/", alice.token, { profile_id: bob.profileId });
    expect((await call("POST", "candidate/blocks/", bob.token, { profile_id: alice.profileId })).statusCode).toBe(200);
    expect(await eligible(alice.profileId, bob.profileId)).toBe(false);
    expect((await call("GET", `candidate/profiles/${bob.profileId}/`, alice.token)).statusCode).toBe(404);
    expect((await call("GET", "candidate/shortlist/", alice.token)).json().meta.total).toBe(0);
    expect((await call("POST", "candidate/blocks/", bob.token, { profile_id: alice.profileId })).statusCode).toBe(200);
    expect((await call("POST", "candidate/blocks/", bob.token, { profile_id: bob.profileId })).json().error.code).toBe("invalid");
    expect((await call("POST", "candidate/blocks/", bob.token, { profile_id: randomUUID() })).statusCode).toBe(404);
  });
});

describe("private photos", () => {
  async function uploadApproved(token: string): Promise<string> {
    const body = multipart("image", "me.png", "image/png", await pngBytes());
    const res = await call("POST", "candidate/photos/", token, body.payload, body.headers);
    expect(res.statusCode, res.body).toBe(201);
    return res.json().data.id;
  }

  it("is visible to the owner while pending, and to other members only once approved", async () => {
    const { alice, bob } = await pair();
    const photo = await uploadApproved(bob.token);
    const own = await call("GET", `photos/${photo}/`, bob.token);
    expect(own.statusCode).toBe(200);
    expect(own.headers["content-type"]).toBe("image/png");
    expect(own.headers["cache-control"]).toBe("private, max-age=300");
    expect((await call("GET", `photos/${photo}/`, alice.token)).statusCode).toBe(404);
    await pool.query("UPDATE profile_photos SET moderation_status = 'approved' WHERE id = $1", [photo]);
    expect((await call("GET", `photos/${photo}/`, alice.token)).statusCode).toBe(200);
    expect((await call("GET", "candidate/search/", alice.token)).json().data[0].primary_photo_id).toBe(photo);
  });

  it("follows photo privacy, eligibility and blocks", async () => {
    const { alice, bob } = await pair();
    const carl = await makeCandidate({ gender: "man", seeking: ["man"], name: "Carl Test" });
    const photo = await uploadApproved(bob.token);
    await pool.query("UPDATE profile_photos SET moderation_status = 'approved' WHERE id = $1", [photo]);
    expect((await call("GET", `photos/${photo}/`, carl.token)).statusCode).toBe(404); // not eligible
    await pool.query("UPDATE profile_privacy_settings SET photo_visibility = 'after_mutual' WHERE profile_id = $1", [bob.profileId]);
    expect((await call("GET", `photos/${photo}/`, alice.token)).statusCode).toBe(404);
    expect((await call("GET", "candidate/search/", alice.token)).json().data[0].primary_photo_id).toBeNull();
    await pool.query("UPDATE profile_privacy_settings SET photo_visibility = 'members' WHERE profile_id = $1", [bob.profileId]);
    await call("POST", "candidate/blocks/", alice.token, { profile_id: bob.profileId });
    expect((await call("GET", `photos/${photo}/`, alice.token)).statusCode).toBe(404);
  });

  it("is visible to a guardian with view_profile and never without a sign-in", async () => {
    const { bob } = await pair();
    const photo = await uploadApproved(bob.token);
    const guardian = await createUser({ roles: ["guardian"] });
    const { access } = await tokensFor(guardian.id);
    expect((await call("GET", `photos/${photo}/`, access)).statusCode).toBe(404);
    const rel = randomUUID();
    await pool.query(
      `INSERT INTO candidate_guardians (id, created_at, updated_at, relationship_type, status, linked_at, candidate_profile_id, guardian_id)
       VALUES ($1, now(), now(), 'parent', 'active', now(), $2, $3)`,
      [rel, bob.profileId, guardian.id],
    );
    await pool.query(
      `INSERT INTO guardian_permissions (id, created_at, updated_at, scope, fields, granted_at, granted_by_id, relationship_id)
       VALUES (gen_random_uuid(), now(), now(), 'view_profile', '[]', now(), $1, $2)`,
      [bob.user.id, rel],
    );
    expect((await call("GET", `photos/${photo}/`, access)).statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: `/api/v1/photos/${photo}/` })).statusCode).toBe(401);
  });

  it("only the owner's settings decide: setSetting keeps working", async () => {
    await setSetting("features.discovery_enabled", false);
    const { alice } = await pair();
    const res = await call("GET", "candidate/search/", alice.token);
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe("feature_disabled");
  });
});
