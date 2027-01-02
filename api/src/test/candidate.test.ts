/**
 * Candidate profile, preferences, privacy and photos, ported from tests/backend/
 * test_candidates_matchmaking.py and test_phase2_candidate.py (own-profile parts). The member
 * photo view (/photos/{id}/) and discovery are tested with the matchmaking port.
 */
import { randomUUID } from "node:crypto";

import sharp from "sharp";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { pool } from "../db/pool.js";
import { createServer } from "../routes.js";
import { createUser, multipart, pngBytes, resetState, setSetting, tokensFor } from "./helpers.js";

const app = createServer();
afterAll(async () => {
  await app.close();
  await pool.end();
});
beforeEach(resetState);

type Method = "GET" | "POST" | "PATCH" | "DELETE";
const call = (method: Method, url: string, token: string, payload?: unknown, headers: Record<string, string> = {}) =>
  app.inject({ method, url: `/api/v1/candidate/${url}`, payload: payload as object, headers: { authorization: `Bearer ${token}`, ...headers } });

async function candidate(roles = ["candidate"]) {
  const user = await createUser({ roles });
  const { access } = await tokensFor(user.id);
  return { user, token: access };
}

const yearsAgo = (years: number, days = 0) => {
  const d = new Date();
  d.setUTCFullYear(d.getUTCFullYear() - years);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

async function refId(table: string, where = "true"): Promise<string> {
  return (await pool.query(`SELECT id FROM ${table} WHERE is_active AND ${where} ORDER BY sort_order LIMIT 1`)).rows[0].id;
}

async function completeProfile(token: string) {
  const version = (await call("GET", "profile/", token)).json().data.version;
  const res = await call("PATCH", "profile/", token, {
    version,
    display_name: "Anu J.",
    gender: "woman",
    date_of_birth: yearsAgo(27),
    marital_status: "never_married",
    current_country: await refId("countries", "iso2 = 'IN'"),
    city: "Kochi",
  });
  expect(res.statusCode, res.body).toBe(200);
  return res.json().data;
}

const upload = async (token: string, data?: Buffer, filename = "me.png", type = "image/png") => {
  const body = multipart("image", filename, type, data ?? (await pngBytes()));
  return call("POST", "photos/", token, body.payload, body.headers);
};

describe("own profile", () => {
  it("is created on first read and carries no credentials", async () => {
    const { token } = await candidate();
    const res = await call("GET", "profile/", token);
    expect(res.statusCode, res.body).toBe(200);
    const data = res.json().data;
    expect(data.status).toBe("draft");
    expect(data.version).toBe(1);
    expect(data.display_name).toBe("Test M.");
    expect(data.profile_code).toMatch(/^TK[A-HJ-NP-Z2-9]{8}$/);
    for (const field of ["phone", "email", "password", "full_name", "owner_user_id"]) expect(data).not.toHaveProperty(field);
    expect(data.editable_sections).toContain("identity");
    expect(data.looking_for_set).toBe(false);
  });

  it("records history and bumps the version", async () => {
    const { token } = await candidate();
    await call("GET", "profile/", token);
    const res = await call("PATCH", "profile/", token, { city: "Thrissur", version: 1 });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().data.version).toBe(2);
    const history = (await call("GET", "profile/history/", token)).json();
    expect(history.data[0]).toMatchObject({ field: "city", new_value: "Thrissur", actor_role: "candidate", area: "profile", section: "location", changed_by: "Test Member" });
    expect(history.meta).toEqual({ page: 1, page_size: 20, total: 1, total_pages: 1 });
  });

  it("refuses a stale version", async () => {
    const { token } = await candidate();
    await call("GET", "profile/", token);
    await call("PATCH", "profile/", token, { city: "A", version: 1 });
    const res = await call("PATCH", "profile/", token, { city: "B", version: 1 });
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toMatchObject({ code: "edit_conflict", details: { current_version: 2 } });
  });

  it("rejects an under-18 date of birth and bad values", async () => {
    const { token } = await candidate();
    const young = await call("PATCH", "profile/", token, { date_of_birth: yearsAgo(18, 1) });
    expect(young.statusCode).toBe(400);
    expect(young.json().error.details.date_of_birth).toEqual(["You must be 18 or older to use THUDAKKAM."]);
    const exactly18 = await call("PATCH", "profile/", token, { date_of_birth: yearsAgo(18) });
    expect(exactly18.statusCode, exactly18.body).toBe(200);
    const bad = await call("PATCH", "profile/", token, { height_cm: 300, gender: "robot", marital_status: "maybe", mother_tongue: randomUUID() });
    expect(Object.keys(bad.json().error.details).sort()).toEqual(["gender", "height_cm", "marital_status", "mother_tongue"]);
  });

  it("ignores attempts to set status, owner or other internal fields", async () => {
    const { user, token } = await candidate();
    const other = await createUser();
    const data = (await call("GET", "profile/", token)).json().data;
    const res = await call("PATCH", "profile/", token, { status: "approved", owner_user: other.id, owner_user_id: other.id, profile_code: "TKAAAAAAAA", version: data.version });
    expect(res.statusCode).toBe(200);
    const row = (await pool.query("SELECT status, owner_user_id, profile_code FROM candidate_profiles WHERE owner_user_id = $1", [user.id])).rows[0];
    expect(row).toMatchObject({ status: "draft", owner_user_id: user.id, profile_code: data.profile_code });
  });

  it("checks that the community, sub-community and state match", async () => {
    const { token } = await candidate();
    const religion = await refId("religions");
    const otherReligion = (await pool.query("SELECT id FROM religions WHERE id <> $1 LIMIT 1", [religion])).rows[0].id;
    const community = (await pool.query("SELECT id FROM communities WHERE religion_id = $1 AND is_active LIMIT 1", [otherReligion])).rows[0]?.id;
    if (community) {
      const res = await call("PATCH", "profile/", token, { religion, community });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.details).toHaveProperty("community");
    }
    const kerala = (await pool.query("SELECT id FROM locations WHERE name_en = 'Kerala'")).rows[0].id;
    const uae = await refId("countries", "iso2 = 'AE'");
    const state = await call("PATCH", "profile/", token, { current_country: uae, current_state: kerala });
    expect(state.json().error.details).toHaveProperty("current_state");
    const district = (await pool.query("SELECT id FROM locations WHERE type = 'district' LIMIT 1")).rows[0].id;
    const notState = await call("PATCH", "profile/", token, { current_state: district });
    expect(notState.json().error.details.current_state[0]).toMatch(/object does not exist/);
  });

  it("names references in the request language", async () => {
    const { token } = await candidate();
    const india = await refId("countries", "iso2 = 'IN'");
    await call("PATCH", "profile/", token, { current_country: india });
    const ml = await app.inject({ method: "GET", url: "/api/v1/candidate/profile/", headers: { authorization: `Bearer ${token}`, "accept-language": "ml" } });
    expect(ml.json().data.current_country).toEqual({ id: india, name: "ഇന്ത്യ" });
  });

  it("tells the editor what is missing and refuses an incomplete submission", async () => {
    const { token } = await candidate();
    const res = await call("POST", "profile/submit/", token);
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("profile_incomplete");
    expect(res.json().error.details.missing).toEqual(["gender", "date_of_birth", "marital_status", "current_country", "city"]);
  });

  it("submits a complete profile once, without needing cultural fields", async () => {
    const { token } = await candidate();
    const data = await completeProfile(token);
    expect(data.religion).toBeNull();
    expect(data.missing_for_submission).toEqual([]);
    const res = await call("POST", "profile/submit/", token);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().data.status).toBe("submitted");
    expect((await call("POST", "profile/submit/", token)).json().error.code).toBe("invalid_state");
  });

  it("pauses and resumes only an approved profile", async () => {
    const { user, token } = await candidate();
    await call("GET", "profile/", token);
    expect((await call("POST", "profile/pause/", token)).json().error.code).toBe("invalid_state");
    await pool.query("UPDATE candidate_profiles SET status = 'approved' WHERE owner_user_id = $1", [user.id]);
    expect((await call("POST", "profile/pause/", token)).json().data.status).toBe("paused");
    expect((await call("POST", "profile/resume/", token)).json().data.status).toBe("approved");
    expect((await call("POST", "profile/resume/", token)).json().error.code).toBe("invalid_state");
    expect((await call("POST", "profile/delete/", token)).statusCode).toBe(404);
  });

  it("is refused to guardians, brokers and signed-out callers", async () => {
    for (const role of ["guardian", "broker_owner"]) {
      const { token } = await candidate([role]);
      const res = await call("GET", "profile/", token);
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe("permission_denied");
    }
    expect((await app.inject({ method: "GET", url: "/api/v1/candidate/profile/" })).statusCode).toBe(401);
  });
});

describe("partner preferences", () => {
  it("round-trips with references and sorted lists", async () => {
    const { token } = await candidate();
    const religion = await refId("religions");
    const res = await call("PATCH", "preferences/", token, {
      seeking_genders: ["man", "man"],
      age_min: 25,
      age_max: 32,
      marital_statuses: ["widowed", "never_married"],
      religions: [religion],
      must_have: ["religions"],
      include_unspecified: { religions: false },
      version: 1,
    });
    expect(res.statusCode, res.body).toBe(200);
    const data = res.json().data;
    expect(data).toMatchObject({ seeking_genders: ["man"], age_min: 25, age_max: 32, marital_statuses: ["never_married", "widowed"], must_have: ["religions"], version: 2 });
    expect(data.religions).toEqual([{ id: religion, name: expect.any(String) }]);
    expect((await call("GET", "profile/", token)).json().data.looking_for_set).toBe(true);
    const cleared = await call("PATCH", "preferences/", token, { religions: [] });
    expect(cleared.json().data.religions).toEqual([]);
  });

  it("validates ranges and options", async () => {
    const { token } = await candidate();
    expect((await call("PATCH", "preferences/", token, { age_min: 40, age_max: 30 })).json().error.details).toHaveProperty("age_min");
    expect((await call("PATCH", "preferences/", token, { age_min: 17 })).json().error.details).toHaveProperty("age_min");
    expect((await call("PATCH", "preferences/", token, { seeking_genders: ["robot"] })).json().error.details).toHaveProperty("seeking_genders");
    expect((await call("PATCH", "preferences/", token, { include_unspecified: { salary: true } })).json().error.details).toHaveProperty("include_unspecified");
    expect((await call("PATCH", "preferences/", token, { countries: [randomUUID()] })).json().error.details).toHaveProperty("countries");
    expect((await call("PATCH", "preferences/", token, { seeking_genders: ["woman"], version: 99 })).statusCode).toBe(409);
  });
});

describe("privacy", () => {
  it("is updated by the candidate and recorded as consent", async () => {
    const { token } = await candidate();
    const res = await call("PATCH", "privacy/", token, { photo_visibility: "after_mutual" });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().data).toEqual({
      profile_visibility: "members",
      photo_visibility: "after_mutual",
      cultural_visibility: "members",
      sensitive_visibility: "after_mutual",
      family_visibility: "after_interest",
      contact_visibility: "nobody",
      interest_permission: "all_eligible",
      show_profile_visits: true,
    });
    const consent = await pool.query("SELECT scopes FROM consent_records WHERE grantee_type = 'platform' ORDER BY created_at DESC LIMIT 1");
    expect(consent.rows[0].scopes).toEqual(["privacy.photo_visibility=after_mutual"]);
  });

  it("rejects values outside each setting's options", async () => {
    const { token } = await candidate();
    const res = await call("PATCH", "privacy/", token, { photo_visibility: "only_me", contact_visibility: "everyone" });
    expect(res.statusCode).toBe(400);
    expect(Object.keys(res.json().error.details).sort()).toEqual(["contact_visibility", "photo_visibility"]);
  });
});

describe("photos", () => {
  it("strips metadata, starts pending and becomes primary", async () => {
    const { user, token } = await candidate();
    const res = await upload(token);
    expect(res.statusCode, res.body).toBe(201);
    const data = res.json().data;
    expect(data).toMatchObject({ moderation_status: "pending", is_primary: true, uploaded_by_self: true, width: 40, height: 30 });
    const row = (await pool.query("SELECT image, content_type FROM profile_photos WHERE id = $1", [data.id])).rows[0];
    expect(row.image).toMatch(new RegExp(`^profile_photos/[0-9a-f-]{36}/${data.id}\\.png$`));
    const { storage } = await import("../storage/storage.js");
    const stored = await storage().read("profileMedia", row.image);
    expect((await sharp(stored!).metadata()).exif).toBeUndefined();
    const profile = (await pool.query("SELECT completeness_pct FROM candidate_profiles WHERE owner_user_id = $1", [user.id])).rows[0];
    expect(profile.completeness_pct).toBeGreaterThan(0);
  });

  it("rejects files that are not images, oversized files and a missing file", async () => {
    const { token } = await candidate();
    const fake = await upload(token, Buffer.from("not really an image"));
    expect(fake.statusCode).toBe(400);
    expect(fake.json().error.code).toBe("photo_type");
    const gif = await upload(token, await sharp({ create: { width: 4, height: 4, channels: 3, background: "#fff" } }).gif().toBuffer(), "x.gif", "image/gif");
    expect(gif.json().error.code).toBe("photo_type");
    const other = multipart("other", "x.png", "image/png", Buffer.from("x"));
    const none = await call("POST", "photos/", token, other.payload, other.headers);
    expect(none.statusCode).toBe(400);
    expect(none.json().error.code).toBe("photo_missing");
    // A body whose boundary does not match its header is refused as a client error, never a 500.
    const broken = await call("POST", "photos/", token, other.payload, { "content-type": "multipart/form-data; boundary=----not-the-boundary" });
    expect(broken.statusCode).toBe(400);
    const json = await call("POST", "photos/", token, { image: "x" });
    expect(json.statusCode).toBe(415);
    await setSetting("photos.max_size_mb", 0);
    const big = await upload(token);
    expect(big.json().error.code).toBe("photo_too_large");
  });

  it("enforces the photo limit, moves primary on delete and refuses other members", async () => {
    const { token } = await candidate();
    await setSetting("photos.max_per_profile", 2);
    const first = (await upload(token)).json().data;
    const second = (await upload(token)).json().data;
    expect(second.is_primary).toBe(false);
    expect((await upload(token)).json().error.code).toBe("photo_limit");

    const intruder = await candidate();
    expect((await call("DELETE", `photos/${first.id}/`, intruder.token)).statusCode).toBe(404);
    expect((await call("POST", `photos/${first.id}/primary/`, intruder.token)).statusCode).toBe(404);

    expect((await call("POST", `photos/${second.id}/primary/`, token)).json().data.is_primary).toBe(true);
    expect((await call("DELETE", `photos/${second.id}/`, token)).statusCode).toBe(200);
    const left = (await call("GET", "photos/", token)).json().data;
    expect(left).toHaveLength(1);
    expect(left[0]).toMatchObject({ id: first.id, is_primary: true });
    expect((await call("DELETE", `photos/${second.id}/`, token)).statusCode).toBe(404);
  });
});
