/**
 * Success stories (migration 0010): consent rules, admin review, public listing and withdrawal.
 * Synthetic data only.
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";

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
  await pool.query("DELETE FROM success_stories");
});

type Method = "GET" | "POST";
const call = (method: Method, url: string, token: string | null, payload?: unknown, headers: Record<string, string> = {}) =>
  app.inject({ method, url: `/api/v1/${url}`, payload: payload as object, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers } });

const STORY = {
  couple_names: "Asha & Biju",
  story: "We met on Thudakkam last year. Our families talked first, then we did. Synthetic test story.",
  how_met: "Through a mutual interest",
  location: "Kochi",
  show_location: true,
  married_on: "2026-01-20",
  consent_publish: true,
  partner_consent: true,
  consent_photo: true,
};

async function contentAdmin() {
  const user = await createUser({ roles: ["super_admin"] });
  return (await tokensFor(user.id, ["pwd", "otp", "mfa", "totp"])).access;
}

describe("success stories", () => {
  it("needs both partners' consent and limits stories waiting for review", async () => {
    const member = await makeCandidate();
    const noPartner = await call("POST", "success-stories/", member.token, { ...STORY, partner_consent: false });
    expect(noPartner.statusCode).toBe(400);
    expect(JSON.stringify(noPartner.json())).toContain("partner_consent");
    const noConsent = await call("POST", "success-stories/", member.token, { ...STORY, consent_publish: false });
    expect(noConsent.statusCode).toBe(400);
    const short = await call("POST", "success-stories/", member.token, { ...STORY, story: "Too short" });
    expect(short.statusCode).toBe(400);
    const future = await call("POST", "success-stories/", member.token, { ...STORY, married_on: "2999-01-01" });
    expect(future.statusCode).toBe(400);

    for (let i = 0; i < 3; i++) expect((await call("POST", "success-stories/", member.token, STORY)).statusCode).toBe(201);
    const fourth = await call("POST", "success-stories/", member.token, STORY);
    expect(fourth.statusCode).toBe(409);
    expect(fourth.json().error.code).toBe("story_limit");
    expect((await call("GET", "success-stories/mine/", member.token)).json().data).toHaveLength(3);
    expect((await call("GET", "success-stories/", null)).statusCode).not.toBe(200);
  });

  it("publishes only after admin approval, shows the photo only with consent, and the member can take it down", async () => {
    const member = await makeCandidate();
    const other = await makeCandidate({ name: "Other Test" });
    const admin = await contentAdmin();
    const story = (await call("POST", "success-stories/", member.token, STORY)).json().data;
    const upload = multipart("image", "us.png", "image/png", await pngBytes());
    expect((await call("POST", `success-stories/${story.id}/photo/`, member.token, upload.payload, upload.headers)).statusCode).toBe(200);
    expect((await call("POST", `success-stories/${story.id}/photo/`, other.token, upload.payload, upload.headers)).statusCode).toBe(404);
    expect((await call("GET", `success-stories/${story.id}/photo/`, member.token)).statusCode).toBe(200);

    // Nothing public before review.
    expect((await call("GET", "public/success-stories/", null)).json().data).toEqual([]);
    expect((await call("GET", `public/success-stories/${story.id}/photo/`, null)).statusCode).toBe(404);

    // Members and admins without MFA can't review.
    expect((await call("GET", "admin/success-stories/", member.token)).statusCode).toBe(403);
    const queue = (await call("GET", "admin/success-stories/", admin)).json().data;
    expect(queue.map((s: { id: string }) => s.id)).toEqual([story.id]);
    expect(queue[0].partner_consent).toBe(true);
    const noReason = await call("POST", `admin/success-stories/${story.id}/decision/`, admin, { decision: "reject" });
    expect(noReason.statusCode).toBe(400);
    expect((await call("POST", `admin/success-stories/${story.id}/decision/`, admin, { decision: "approve" })).statusCode).toBe(200);

    const listed = (await call("GET", "public/success-stories/", null)).json().data;
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ couple_names: "Asha & Biju", location: "Kochi", married_year: 2026, has_photo: true });
    expect(JSON.stringify(listed[0])).not.toContain(member.user.id);
    expect(listed[0]).not.toHaveProperty("partner_profile_code");
    expect((await call("GET", `public/success-stories/${story.id}/photo/`, null)).statusCode).toBe(200);
    const note = await pool.query("SELECT 1 FROM notifications WHERE user_id = $1 AND type = 'account.success_story_approved'", [member.user.id]);
    expect(note.rowCount).toBe(1);

    // A photo without photo consent stays private; a hidden location stays hidden.
    const quiet = (await call("POST", "success-stories/", member.token, { ...STORY, consent_photo: false, show_location: false })).json().data;
    await call("POST", `success-stories/${quiet.id}/photo/`, member.token, upload.payload, upload.headers);
    await call("POST", `admin/success-stories/${quiet.id}/decision/`, admin, { decision: "approve" });
    const both = (await call("GET", "public/success-stories/", null)).json().data;
    const q = both.find((s: { id: string }) => s.id === quiet.id);
    expect(q).toMatchObject({ has_photo: false, location: "" });
    expect((await call("GET", `public/success-stories/${quiet.id}/photo/`, null)).statusCode).toBe(404);

    // Withdrawing takes it down at once.
    expect((await call("POST", `success-stories/${story.id}/withdraw/`, member.token)).statusCode).toBe(200);
    const after = (await call("GET", "public/success-stories/", null)).json().data;
    expect(after.map((s: { id: string }) => s.id)).toEqual([quiet.id]);

    // Unpublishing needs a reason and removes it too.
    expect((await call("POST", `admin/success-stories/${quiet.id}/decision/`, admin, { decision: "unpublish", reason: "Member asked by phone" })).statusCode).toBe(200);
    expect((await call("GET", "public/success-stories/", null)).json().data).toEqual([]);
  });

  it("hides a published story once its submitter's account is no longer active", async () => {
    const member = await makeCandidate();
    const admin = await contentAdmin();
    const story = (await call("POST", "success-stories/", member.token, STORY)).json().data;
    await call("POST", `admin/success-stories/${story.id}/decision/`, admin, { decision: "approve" });
    expect((await call("GET", "public/success-stories/", null)).json().data).toHaveLength(1);
    await pool.query("UPDATE users SET status = 'suspended' WHERE id = $1", [member.user.id]);
    expect((await call("GET", "public/success-stories/", null)).json().data).toEqual([]);
  });
});
