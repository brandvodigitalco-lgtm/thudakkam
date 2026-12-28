/**
 * New optional details and partner preferences (migration 0012): what they accept, how they
 * match, what stays private, and the match lists built from them.
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { pool } from "../db/pool.js";
import { createServer } from "../routes.js";
import { makeCandidate, resetState } from "./helpers.js";

const app = createServer();
afterAll(async () => {
  await app.close();
  await pool.end();
});
beforeEach(async () => {
  await resetState();
  await pool.query("UPDATE candidate_profiles SET status = 'draft'");
});

const call = (method: "GET" | "PATCH", url: string, token: string, payload?: unknown) =>
  app.inject({ method, url: `/api/v1/${url}`, payload: payload as object, headers: { authorization: `Bearer ${token}` } });
const woman = (opts: Parameters<typeof makeCandidate>[0] = {}) => makeCandidate({ gender: "woman", seeking: ["man"], ...opts });
const man = (opts: Parameters<typeof makeCandidate>[0] = {}) => makeCandidate({ gender: "man", seeking: ["woman"], ...opts });
const ids = (res: { json: () => { data: { id: string }[] } }) => res.json().data.map((c) => c.id).sort();
const setPrivacy = (id: string, column: string, value: string) =>
  pool.query(`UPDATE profile_privacy_settings SET ${column} = $2 WHERE profile_id = $1`, [id, value]);

describe("new profile details", () => {
  it("are optional, checked against the lists, and private until both say yes", async () => {
    const viewer = await woman();
    const member = await man();
    expect((await call("PATCH", "candidate/profile/", member.token, { annual_income: "lots", dosham: "maybe" })).statusCode).toBe(400);
    const saved = await call("PATCH", "candidate/profile/", member.token, {
      annual_income: "10l_15l",
      physical_status: "no_disability",
      dosham: "yes",
      hobbies: "Reading, travel",
    });
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json().data).toMatchObject({ annual_income: "10l_15l", physical_status: "no_disability", dosham: "yes", hobbies: "Reading, travel" });

    const card = (await call("GET", `candidate/profiles/${member.profileId}/`, viewer.token)).json().data;
    expect(card.hobbies).toBe("Reading, travel");
    expect(card.dosham).toBe("yes"); // horoscope details follow the religion and horoscope setting
    expect(card).not.toHaveProperty("annual_income");
    expect(card).not.toHaveProperty("physical_status");

    const opened = await call("PATCH", "candidate/privacy/", member.token, { sensitive_visibility: "members", cultural_visibility: "only_me" });
    expect(opened.statusCode, opened.body).toBe(200);
    const open = (await call("GET", `candidate/profiles/${member.profileId}/`, viewer.token)).json().data;
    expect(open.annual_income).toBe("10l_15l");
    expect(open).not.toHaveProperty("dosham");
  });
});

describe("family, horoscope and second degree details (migration 0014)", () => {
  it("are optional, checked against the lists, and follow the family and horoscope settings", async () => {
    const viewer = await woman();
    const member = await man();
    const bad = await call("PATCH", "candidate/profile/", member.token, { family_status: "royal", family_values: "x", suddha_jadhagam: "maybe", employer_type: "navy", gothram: "g".repeat(81) });
    expect(bad.statusCode).toBe(400);
    expect(Object.keys(bad.json().error.details).sort()).toEqual(["employer_type", "family_status", "family_values", "gothram", "suddha_jadhagam"]);
    const details = { family_status: "middle_class", family_values: "moderate", gothram: "Bharadwaja", suddha_jadhagam: "yes", additional_degree: "B.Ed", employer_type: "defence" };
    const saved = await call("PATCH", "candidate/profile/", member.token, details);
    expect(saved.statusCode, saved.body).toBe(200);
    expect(saved.json().data).toMatchObject(details);

    const card = async () => (await call("GET", `candidate/profiles/${member.profileId}/`, viewer.token)).json().data;
    await setPrivacy(member.profileId, "family_visibility", "after_interest");
    await setPrivacy(member.profileId, "cultural_visibility", "only_me");
    const closed = await card();
    expect(closed).toMatchObject({ additional_degree: "B.Ed", employer_type: "defence" });
    for (const key of ["family_status", "family_values", "gothram", "suddha_jadhagam"]) expect(closed).not.toHaveProperty(key);
    await setPrivacy(member.profileId, "family_visibility", "members");
    await setPrivacy(member.profileId, "cultural_visibility", "members");
    expect(await card()).toMatchObject(details);
  });
});

describe("new partner preferences", () => {
  it("save, read back and reject unknown values or places that aren't states", async () => {
    const viewer = await woman();
    const kerala = (await pool.query("SELECT id FROM locations WHERE code = 'KL'")).rows[0].id as string;
    const district = (await pool.query("SELECT id FROM locations WHERE parent_id = $1 LIMIT 1", [kerala])).rows[0].id as string;
    const res = await call("PATCH", "candidate/preferences/", viewer.token, { diets: ["veg", "eggetarian"], smoking: ["no"], annual_incomes: ["10l_15l"], states: [kerala], must_have: ["diets", "states"] });
    expect(res.statusCode, res.body).toBe(200);
    const prefs = (await call("GET", "candidate/preferences/", viewer.token)).json().data;
    expect(prefs.diets).toEqual(["eggetarian", "veg"]);
    expect(prefs.smoking).toEqual(["no"]);
    expect(prefs.states.map((s: { id: string }) => s.id)).toEqual([kerala]);
    expect(prefs.doshams).toEqual([]);
    expect((await call("PATCH", "candidate/preferences/", viewer.token, { states: [district] })).statusCode).toBe(400);
    expect((await call("PATCH", "candidate/preferences/", viewer.token, { diets: ["steak"] })).statusCode).toBe(400);
    expect((await call("PATCH", "candidate/preferences/", viewer.token, { must_have: ["shoe_size"] })).statusCode).toBe(400);
  });

  it("only filter when marked as a must, and blanks follow the member's choice", async () => {
    const viewer = await woman();
    const veg = await man({ fields: { diet: "veg" } });
    const nonVeg = await man({ fields: { diet: "non_veg" } });
    const blank = await man();
    const search = async () => ids(await call("GET", "candidate/search/", viewer.token));
    await call("PATCH", "candidate/preferences/", viewer.token, { diets: ["veg"] });
    expect(await search()).toEqual([veg.profileId, nonVeg.profileId, blank.profileId].sort());
    await call("PATCH", "candidate/preferences/", viewer.token, { must_have: ["diets"] });
    expect(await search()).toEqual([veg.profileId, blank.profileId].sort());
    await call("PATCH", "candidate/preferences/", viewer.token, { include_unspecified: { diets: false } });
    expect(await search()).toEqual([veg.profileId]);
    // It works both ways: the man who eats meat doesn't see her either.
    expect(ids(await call("GET", "candidate/search/", nonVeg.token))).toEqual([]);
  });

  it("never reveal income, physical status or dosham that is kept private", async () => {
    const viewer = await woman();
    const hidden = await man({ fields: { annual_income: "under_3l", dosham: "yes" } });
    const open = await man({ fields: { annual_income: "under_3l", dosham: "yes" } });
    await setPrivacy(open.profileId, "sensitive_visibility", "members");
    await setPrivacy(hidden.profileId, "cultural_visibility", "after_mutual");
    for (const [field, value, wanted] of [["annual_incomes", ["above_1cr"], "annual_income=under_3l"], ["doshams", ["no"], "dosham=yes"]] as const) {
      await call("PATCH", "candidate/preferences/", viewer.token, { [field]: value, must_have: [field], include_unspecified: { [field]: true } });
      // Hidden counts as "not said", so it stays in the results exactly like a blank would.
      expect(ids(await call("GET", "candidate/search/", viewer.token)), field).toEqual([hidden.profileId]);
      await call("PATCH", "candidate/preferences/", viewer.token, { include_unspecified: { [field]: false } });
      expect(ids(await call("GET", "candidate/search/", viewer.token)), field).toEqual([]);
      await call("PATCH", "candidate/preferences/", viewer.token, { [field]: [], must_have: [], include_unspecified: {} });
      expect(ids(await call("GET", `candidate/search/?${wanted}`, viewer.token)), wanted).toEqual([open.profileId]);
    }
    await call("PATCH", "candidate/preferences/", viewer.token, { annual_incomes: ["above_1cr"] });
    const criteria = (await call("GET", `candidate/profiles/${hidden.profileId}/`, viewer.token)).json().data.compatibility?.criteria ?? [];
    expect(criteria.find((c: { key: string }) => c.key === "annual_incomes")?.status).toBe("not_shared");
  });
});

describe("match lists", () => {
  it("near you, abroad, by preference, with photos and looking for you", async () => {
    const kerala = (await pool.query("SELECT id FROM locations WHERE code = 'KL'")).rows[0].id as string;
    const uae = (await pool.query("SELECT id FROM countries WHERE iso2 = 'AE'")).rows[0].id as string;
    const viewer = await woman({ fields: { current_state_id: kerala, education_level: "masters" } });
    const near = await man({ fields: { current_state_id: kerala, education_level: "bachelors" } });
    const far = await man({ fields: { current_country_id: uae, city: "Dubai", education_level: "masters", employer_type: "government" } });
    const list = async (section: string) => {
      const res = await call("GET", `candidate/discover/${section}/`, viewer.token);
      expect(res.statusCode, res.body).toBe(200);
      return ids(res);
    };
    expect(await list("nearby")).toEqual([near.profileId]);
    expect(await list("abroad")).toEqual([far.profileId]);
    expect(await list("education")).toEqual([]); // nothing chosen yet
    await call("PATCH", "candidate/preferences/", viewer.token, { education_levels: ["masters", "doctorate"], employer_types: ["government"], states: [kerala] });
    expect(await list("education")).toEqual([far.profileId]);
    expect(await list("work")).toEqual([far.profileId]);
    expect(await list("location")).toEqual([near.profileId]);
    expect(await list("star")).toEqual([]);
    expect(await list("with_photo")).toEqual([]);
    expect(await list("looking_for_me")).toEqual([]); // neither has said what matters to them
    await call("PATCH", "candidate/preferences/", near.token, { education_levels: ["masters"] });
    await call("PATCH", "candidate/preferences/", far.token, { education_levels: ["diploma"] });
    expect(await list("looking_for_me")).toEqual([near.profileId]);
  });
});
