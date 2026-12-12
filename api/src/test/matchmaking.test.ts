/**
 * Advanced search filters, profile-ID lookup, discovery sections, saved searches and alerts,
 * "who viewed my profile" and photo access requests (migration 0008).
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { pool } from "../db/pool.js";
import { notifySavedSearches } from "../modules/matchmaking.js";
import { createServer } from "../routes.js";
import { makeCandidate, multipart, pngBytes, resetState } from "./helpers.js";

const app = createServer();
afterAll(async () => {
  await app.close();
  await pool.end();
});
beforeEach(async () => {
  await resetState();
  await pool.query("UPDATE candidate_profiles SET status = 'draft'");
  await pool.query("DELETE FROM saved_searches");
  await pool.query("DELETE FROM photo_access_requests");
});

type Method = "GET" | "POST" | "PATCH" | "DELETE";
const call = (method: Method, url: string, token: string, payload?: unknown, headers: Record<string, string> = {}) =>
  app.inject({ method, url: `/api/v1/${url}`, payload: payload as object, headers: { authorization: `Bearer ${token}`, ...headers } });

const woman = (opts: Parameters<typeof makeCandidate>[0] = {}) => makeCandidate({ gender: "woman", seeking: ["man"], name: "Asha Test", ...opts });
const man = (opts: Parameters<typeof makeCandidate>[0] = {}) => makeCandidate({ gender: "man", seeking: ["woman"], name: "Biju Test", ...opts });
const ids = (res: { json: () => { data: { id: string }[] } }) => res.json().data.map((c) => c.id);

describe("advanced search", () => {
  it("filters by height, diet, employment, keyword and state, and sorts by age", async () => {
    const viewer = await woman();
    const kerala = (await pool.query("SELECT id FROM locations WHERE code = 'KL'")).rows[0].id as string;
    const ekm = (await pool.query("SELECT id FROM locations WHERE parent_id = $1 ORDER BY sort_order LIMIT 1", [kerala])).rows[0].id as string;
    const tall = await man({ dob: "1990-01-01", fields: { height_cm: 180, diet: "veg", employer_type: "government", occupation: "Marine engineer", current_state_id: ekm } });
    const short = await man({ dob: "1994-01-01", fields: { height_cm: 160, diet: "non_veg", employer_type: "private", occupation: "Teacher" } });

    expect(ids(await call("GET", "candidate/search/?height_min=170", viewer.token))).toEqual([tall.profileId]);
    expect(ids(await call("GET", "candidate/search/?diet=non_veg", viewer.token))).toEqual([short.profileId]);
    expect(ids(await call("GET", "candidate/search/?employer_type=government", viewer.token))).toEqual([tall.profileId]);
    expect(ids(await call("GET", "candidate/search/?q=marine", viewer.token))).toEqual([tall.profileId]);
    expect(ids(await call("GET", `candidate/search/?state=${kerala}`, viewer.token))).toEqual([tall.profileId]);
    expect(ids(await call("GET", "candidate/search/?sort=age_asc", viewer.token))).toEqual([short.profileId, tall.profileId]);
    expect(ids(await call("GET", "candidate/search/?sort=age_desc", viewer.token))).toEqual([tall.profileId, short.profileId]);

    const bad = await call("GET", "candidate/search/?height_min=20&sort=random&q=x", viewer.token);
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.code).toBe("validation_error");
    expect(JSON.stringify(bad.json().error)).toContain("height_min");
  });

  it("never matches a cultural filter against a detail its owner keeps private", async () => {
    const viewer = await woman();
    const religion = (await pool.query("SELECT id FROM religions ORDER BY sort_order LIMIT 1")).rows[0].id as string;
    const open = await man({ fields: { religion_id: religion } });
    const hidden = await man({ fields: { religion_id: religion } });
    await pool.query("UPDATE profile_privacy_settings SET cultural_visibility = 'after_mutual' WHERE profile_id = $1", [hidden.profileId]);
    expect(ids(await call("GET", `candidate/search/?religion=${religion}`, viewer.token))).toEqual([open.profileId]);
  });

  it("finds a visible profile by its profile ID and hides everyone else the same way", async () => {
    const viewer = await woman();
    const target = await man();
    const stranger = await makeCandidate({ gender: "woman", seeking: ["man"] });
    const code = (await pool.query("SELECT profile_code FROM candidate_profiles WHERE id = $1", [target.profileId])).rows[0].profile_code as string;
    const found = await call("GET", `candidate/profiles/by-code/?code=${code.toLowerCase()}`, viewer.token);
    expect(found.statusCode, found.body).toBe(200);
    expect(found.json().data.id).toBe(target.profileId);
    expect(found.json().data.verified).toEqual({ mobile: true, identity: false });
    const otherCode = (await pool.query("SELECT profile_code FROM candidate_profiles WHERE id = $1", [stranger.profileId])).rows[0].profile_code as string;
    expect((await call("GET", `candidate/profiles/by-code/?code=${otherCode}`, viewer.token)).statusCode).toBe(404);
    expect((await call("GET", "candidate/profiles/by-code/?code=ZZZZ9999", viewer.token)).statusCode).toBe(404);
    expect((await call("GET", "candidate/profiles/by-code/?code=%3C%3E", viewer.token)).statusCode).toBe(400);
  });
});

describe("location, work and lifestyle details (migration 0009)", () => {
  it("are edited with checks on the place types and searched like other filters", async () => {
    const viewer = await woman();
    const target = await man();
    const india = (await pool.query("SELECT id FROM countries WHERE iso2 = 'IN'")).rows[0].id as string;
    const uae = (await pool.query("SELECT id FROM countries WHERE iso2 = 'AE'")).rows[0]?.id as string | undefined;
    const kerala = (await pool.query("SELECT id FROM locations WHERE code = 'KL'")).rows[0].id as string;
    const [d1, d2] = (await pool.query("SELECT id FROM locations WHERE parent_id = $1 ORDER BY sort_order LIMIT 2", [kerala])).rows.map((r) => r.id as string);

    const wrong = await call("PATCH", "candidate/profile/", target.token, { current_state: kerala, current_district: kerala });
    expect(wrong.statusCode).toBe(400);
    const ok = await call("PATCH", "candidate/profile/", target.token, {
      current_country: india,
      current_state: kerala,
      current_district: d1,
      native_place: d2,
      work_country: uae ?? india,
      work_city: "Dubai",
      willing_to_relocate: "yes",
      smoking: "no",
      drinking: "occasionally",
    });
    expect(ok.statusCode, ok.body).toBe(200);
    await pool.query("UPDATE candidate_profiles SET status = 'approved' WHERE id = $1", [target.profileId]);
    expect((await call("PATCH", "candidate/profile/", target.token, { smoking: "sometimes" })).statusCode).toBe(400);

    const card = (await call("GET", `candidate/profiles/${target.profileId}/`, viewer.token)).json().data;
    expect(card.current_district.id).toBe(d1);
    expect(card.work_city).toBe("Dubai");
    expect(card.willing_to_relocate).toBe("yes");
    expect(card.native_place).toBeUndefined(); // family details are shown after an interest by default

    expect(ids(await call("GET", `candidate/search/?district=${d1}`, viewer.token))).toEqual([target.profileId]);
    expect(ids(await call("GET", `candidate/search/?district=${d2}`, viewer.token))).toEqual([]);
    expect(ids(await call("GET", "candidate/search/?willing_to_relocate=yes&smoking=no", viewer.token))).toEqual([target.profileId]);
    expect(ids(await call("GET", `candidate/search/?work_country=${uae ?? india}`, viewer.token))).toEqual([target.profileId]);
    // Family location never matches while family details are private.
    expect(ids(await call("GET", `candidate/search/?native=${kerala}`, viewer.token))).toEqual([]);
    await pool.query("UPDATE profile_privacy_settings SET family_visibility = 'members' WHERE profile_id = $1", [target.profileId]);
    expect(ids(await call("GET", `candidate/search/?native=${kerala}`, viewer.token))).toEqual([target.profileId]);
  });
});

describe("discovery sections", () => {
  it("lists recently joined, new matches (without ones already acted on) and mutual matches", async () => {
    const viewer = await woman({ dob: "1996-01-01" });
    const fresh = await man();
    const old = await man();
    await pool.query("UPDATE candidate_profiles SET approved_at = now() - interval '60 days', updated_at = now() - interval '60 days' WHERE id = $1", [old.profileId]);
    const joined = ids(await call("GET", "candidate/discover/recently_joined/", viewer.token));
    expect(joined).toEqual([fresh.profileId]);

    expect(ids(await call("GET", "candidate/discover/new/", viewer.token))).toEqual([fresh.profileId]);
    await call("POST", "candidate/shortlist/", viewer.token, { profile_id: fresh.profileId });
    expect(ids(await call("GET", "candidate/discover/new/", viewer.token))).toEqual([]);
    expect((await call("DELETE", `candidate/shortlist/by-profile/${fresh.profileId}/`, viewer.token)).statusCode).toBe(200);
    expect((await call("DELETE", `candidate/shortlist/by-profile/${fresh.profileId}/`, viewer.token)).statusCode).toBe(404);

    // Mutual: each side fits the other's age preference.
    await pool.query("UPDATE partner_preferences SET age_min = 25, age_max = 40 WHERE profile_id = $1", [viewer.profileId]);
    await pool.query("UPDATE partner_preferences SET age_min = 20, age_max = 35 WHERE profile_id = ANY($1::uuid[])", [[fresh.profileId, old.profileId]]);
    const mutual = ids(await call("GET", "candidate/discover/mutual/", viewer.token));
    expect(mutual.sort()).toEqual([fresh.profileId, old.profileId].sort());

    expect((await call("GET", "candidate/discover/unknown/", viewer.token)).statusCode).toBe(404);
  });
});

describe("saved searches", () => {
  it("are saved, edited, limited and deleted by their owner only", async () => {
    const viewer = await woman();
    const other = await woman();
    const created = await call("POST", "candidate/saved-searches/", viewer.token, { name: "Kochi engineers", params: { city: "Kochi", q: "engineer", age_max: 35, junk: "x" }, notify: true });
    expect(created.statusCode, created.body).toBe(201);
    const saved = created.json().data;
    expect(saved.params).toEqual({ city: "Kochi", q: "engineer", age_max: "35" });

    const edited = await call("PATCH", `candidate/saved-searches/${saved.id}/`, viewer.token, { name: "Kochi", notify: false });
    expect(edited.json().data).toMatchObject({ name: "Kochi", notify: false });
    expect((await call("PATCH", `candidate/saved-searches/${saved.id}/`, other.token, { name: "mine" })).statusCode).toBe(404);
    expect((await call("POST", "candidate/saved-searches/", viewer.token, { name: "bad", params: { height_min: "5" } })).statusCode).toBe(400);

    for (let i = 0; i < 9; i += 1) await call("POST", "candidate/saved-searches/", viewer.token, { name: `s${i}` });
    const over = await call("POST", "candidate/saved-searches/", viewer.token, { name: "eleventh" });
    expect(over.statusCode).toBe(409);
    expect((await call("GET", "candidate/saved-searches/", viewer.token)).json().data).toHaveLength(10);

    expect((await call("DELETE", `candidate/saved-searches/${saved.id}/`, other.token)).statusCode).toBe(404);
    expect((await call("DELETE", `candidate/saved-searches/${saved.id}/`, viewer.token)).statusCode).toBe(200);
  });

  it("alert their owner once about profiles approved since the last check", async () => {
    const viewer = await woman();
    await man({ fields: { city: "Kochi" } });
    const res = await call("POST", "candidate/saved-searches/", viewer.token, { name: "Kochi", params: { city: "Kochi" }, notify: true });
    const id = res.json().data.id;
    await pool.query("UPDATE saved_searches SET last_checked_at = now() - interval '1 day' WHERE id = $1", [id]);
    // The existing profile was approved before last_checked_at only if we move it back.
    await pool.query("UPDATE candidate_profiles SET approved_at = now() - interval '2 days' WHERE city = 'Kochi' AND gender = 'man'");
    expect(await notifySavedSearches()).toBe(0);

    await man({ fields: { city: "Kochi" } });
    await pool.query("UPDATE saved_searches SET last_checked_at = now() - interval '1 day' WHERE id = $1", [id]);
    expect(await notifySavedSearches()).toBe(1);
    const note = await pool.query("SELECT type, params FROM notifications WHERE user_id = $1 AND type = 'saved_search.matches'", [viewer.user.id]);
    expect(note.rows).toHaveLength(1);
    expect(note.rows[0].params).toEqual({ name: "Kochi", count: 1 });
    expect(await notifySavedSearches()).toBe(0); // checked recently
  });
});

describe("who viewed my profile", () => {
  it("shows visitors who share their visits, and only to members who share theirs", async () => {
    const owner = await woman();
    const visitor = await man();
    const shy = await man();
    await call("GET", `candidate/profiles/${owner.profileId}/`, visitor.token);
    await call("GET", `candidate/profiles/${owner.profileId}/`, shy.token);
    await call("PATCH", "candidate/privacy/", shy.token, { show_profile_visits: false });

    const views = await call("GET", "candidate/profile-views/", owner.token);
    expect(views.statusCode, views.body).toBe(200);
    expect(ids(views)).toEqual([visitor.profileId]);
    expect(views.json().data[0].viewed_at).toBeTruthy();

    const hidden = await call("GET", "candidate/profile-views/", shy.token);
    expect(hidden.statusCode).toBe(409);
    expect(hidden.json().error.code).toBe("profile_visits_hidden");
  });
});

describe("photo access requests", () => {
  async function approvedPhoto(token: string, profileId: string): Promise<string> {
    const body = multipart("image", "me.png", "image/png", await pngBytes());
    const res = await call("POST", "candidate/photos/", token, body.payload, body.headers);
    expect(res.statusCode, res.body).toBe(201);
    const id = res.json().data.id as string;
    await pool.query("UPDATE profile_photos SET moderation_status = 'approved' WHERE id = $1", [id]);
    await pool.query("UPDATE candidate_profiles SET status = 'approved' WHERE id = $1", [profileId]);
    return id;
  }

  it("lets a member ask, and opens the photos only once the owner approves", async () => {
    const owner = await woman();
    const viewer = await man();
    const photo = await approvedPhoto(owner.token, owner.profileId);
    await call("PATCH", "candidate/privacy/", owner.token, { photo_visibility: "after_mutual" });

    const card = (await call("GET", `candidate/profiles/${owner.profileId}/`, viewer.token)).json().data;
    expect(card.primary_photo_id).toBeNull();
    expect(card.photos_hidden).toBe(true);
    expect(card.photo_request_status).toBeNull();
    expect((await call("GET", `photos/${photo}/`, viewer.token)).statusCode).toBe(404);

    const asked = await call("POST", "candidate/photo-requests/", viewer.token, { profile_id: owner.profileId });
    expect(asked.statusCode, asked.body).toBe(201);
    expect((await call("POST", "candidate/photo-requests/", viewer.token, { profile_id: owner.profileId })).statusCode).toBe(409);
    const note = await pool.query("SELECT 1 FROM notifications WHERE user_id = $1 AND type = 'photo_request.received'", [owner.user.id]);
    expect(note.rowCount).toBe(1);

    const received = (await call("GET", "candidate/photo-requests/?box=received", owner.token)).json().data;
    expect(received).toHaveLength(1);
    expect(received[0].profile.id).toBe(viewer.profileId);
    // Only the owner can approve.
    expect((await call("POST", `candidate/photo-requests/${received[0].id}/approve/`, viewer.token)).statusCode).toBe(404);
    expect((await call("POST", `candidate/photo-requests/${received[0].id}/approve/`, owner.token)).statusCode).toBe(200);

    const after = (await call("GET", `candidate/profiles/${owner.profileId}/`, viewer.token)).json().data;
    expect(after.primary_photo_id).toBe(photo);
    expect(after.photo_ids).toEqual([photo]);
    expect((await call("GET", `photos/${photo}/`, viewer.token)).statusCode).toBe(200);
    const audit = await pool.query("SELECT 1 FROM audit_logs WHERE action = 'photo_access.approved'");
    expect(audit.rowCount).toBeGreaterThan(0);

    expect((await call("POST", `candidate/photo-requests/${received[0].id}/revoke/`, owner.token)).statusCode).toBe(200);
    expect((await call("GET", `photos/${photo}/`, viewer.token)).statusCode).toBe(404);
    expect((await call("POST", "candidate/photo-requests/", viewer.token, { profile_id: owner.profileId })).statusCode).toBe(409);
  });

  it("refuses a request when the photos are already visible, and clears requests on block", async () => {
    const owner = await woman();
    const viewer = await man();
    await approvedPhoto(owner.token, owner.profileId);
    const visible = await call("POST", "candidate/photo-requests/", viewer.token, { profile_id: owner.profileId });
    expect(visible.statusCode).toBe(409);
    expect(visible.json().error.code).toBe("photos_visible");

    await call("PATCH", "candidate/privacy/", owner.token, { photo_visibility: "after_interest" });
    expect((await call("POST", "candidate/photo-requests/", viewer.token, { profile_id: owner.profileId })).statusCode).toBe(201);
    await call("POST", "candidate/blocks/", owner.token, { profile_id: viewer.profileId });
    expect((await pool.query("SELECT 1 FROM photo_access_requests")).rowCount).toBe(0);
  });
});
