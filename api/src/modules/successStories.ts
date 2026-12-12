/**
 * Success stories (migration 0010). Married members submit their story; both partners must agree
 * to publication; an admin with content.manage reviews every story before it appears on the
 * public website. The submitter can withdraw it at any time, which takes it down at once.
 * Photos are shown only with explicit photo consent, streamed by the API (never a public bucket).
 */
import { randomUUID } from "node:crypto";

import type { FastifyInstance } from "fastify";

import { route } from "../app.js";
import { requireAdmin, requireMember } from "../auth/permissions.js";
import { cleanImage } from "../candidates/photos.js";
import { audit } from "../core/audit.js";
import { AppError, notFound, ValidationError } from "../core/errors.js";
import { paginate } from "../core/pagination.js";
import { boolean, choice, date, parse, string, isUuid } from "../core/validate.js";
import { one, pool, query } from "../db/pool.js";
import { notify } from "../notifications/notify.js";
import { storage } from "../storage/storage.js";
import { readUpload } from "./candidate.js";

interface StoryRow {
  id: string;
  submitted_by_id: string;
  couple_names: string;
  partner_profile_code: string;
  story: string;
  how_met: string;
  location: string;
  show_location: boolean;
  married_on: string | null;
  photo_key: string;
  photo_content_type: string;
  consent_publish: boolean;
  consent_photo: boolean;
  partner_consent: boolean;
  status: string;
  decision_reason: string;
  decided_at: Date | null;
  published_at: Date | null;
  created_at: Date;
}

const MAX_OPEN = 3;

const own = (s: StoryRow) => ({
  id: s.id,
  couple_names: s.couple_names,
  partner_profile_code: s.partner_profile_code,
  story: s.story,
  how_met: s.how_met,
  location: s.location,
  show_location: s.show_location,
  married_on: s.married_on,
  has_photo: Boolean(s.photo_key),
  consent_photo: s.consent_photo,
  status: s.status,
  decision_reason: s.decision_reason,
  published_at: s.published_at,
  created_at: s.created_at,
});

/** What the public website may show: nothing private, the location only if the couple agreed. */
const publicStory = (s: StoryRow) => ({
  id: s.id,
  couple_names: s.couple_names,
  story: s.story,
  how_met: s.how_met,
  location: s.show_location ? s.location : "",
  married_year: s.married_on ? Number(String(s.married_on).slice(0, 4)) : null,
  has_photo: Boolean(s.photo_key) && s.consent_photo,
  published_at: s.published_at,
});

const admin = (s: StoryRow & { submitter_name?: string }) => ({ ...own(s), partner_consent: s.partner_consent, consent_publish: s.consent_publish, submitter_name: s.submitter_name ?? "" });

async function mine(userId: string, id: string): Promise<StoryRow> {
  if (!isUuid(id)) throw notFound();
  const row = await one<StoryRow>(pool, "SELECT * FROM success_stories WHERE id = $1 AND submitted_by_id = $2", [id, userId]);
  if (!row) throw notFound();
  return row;
}

export function registerSuccessStories(app: FastifyInstance): void {
  // ---------------------------------------------------------------- members

  route(app, "GET", "success-stories/mine/", "required", async (request) => {
    const user = requireMember(request.user);
    const rows = await query<StoryRow>(pool, "SELECT * FROM success_stories WHERE submitted_by_id = $1 ORDER BY created_at DESC", [user.id]);
    return { data: rows.map(own) };
  });

  route(app, "POST", "success-stories/", "required", async (request) => {
    const user = requireMember(request.user);
    const body = parse(
      {
        couple_names: string({ max: 120 }),
        partner_profile_code: string({ max: 16, required: false, allowBlank: true }),
        story: string({ max: 3000, min: 40 }),
        how_met: string({ max: 500, required: false, allowBlank: true }),
        location: string({ max: 100, required: false, allowBlank: true }),
        show_location: boolean({ required: false, default: false }),
        married_on: date({ nullable: true }),
        consent_publish: boolean(),
        consent_photo: boolean({ required: false, default: false }),
        partner_consent: boolean(),
      },
      request.body,
    );
    if (!body.consent_publish) throw new ValidationError({ consent_publish: ["We can only publish your story with your permission."] });
    if (!body.partner_consent) throw new ValidationError({ partner_consent: ["Your partner must agree before we publish your story."] });
    if (body.married_on && body.married_on > new Date().toISOString().slice(0, 10)) throw new ValidationError({ married_on: ["Give a date that has passed."] });
    const open = (await one<{ n: number }>(pool, "SELECT count(*)::int AS n FROM success_stories WHERE submitted_by_id = $1 AND status = 'pending'", [user.id]))!.n;
    if (open >= MAX_OPEN) throw new AppError("You already have stories waiting for review.", "story_limit", 409);
    const row = await one<StoryRow>(
      pool,
      `INSERT INTO success_stories (id, submitted_by_id, couple_names, partner_profile_code, story, how_met, location, show_location, married_on,
         consent_publish, consent_photo, partner_consent)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING *`,
      [
        randomUUID(),
        user.id,
        body.couple_names,
        (body.partner_profile_code ?? "").toUpperCase(),
        body.story,
        body.how_met ?? "",
        body.location ?? "",
        body.show_location ?? false,
        body.married_on ?? null,
        true,
        body.consent_photo ?? false,
        true,
      ],
    );
    return { data: own(row!), status: 201 };
  });

  route(app, "POST", "success-stories/:id/photo/", "required", async (request) => {
    const user = requireMember(request.user);
    const story = await mine(user.id, (request.params as { id: string }).id);
    if (story.status !== "pending") throw new AppError("Only a story waiting for review can be changed.", "story_state", 409);
    const image = await cleanImage(await readUpload(request));
    const key = `success_stories/${user.id}/${story.id}.${image.ext}`;
    await storage().save("profileMedia", key, image.data, image.contentType);
    const row = await one<StoryRow>(pool, "UPDATE success_stories SET photo_key = $2, photo_content_type = $3, updated_at = now() WHERE id = $1 RETURNING *", [
      story.id,
      key,
      image.contentType,
    ]);
    return { data: own(row!) };
  });

  // The submitter's own preview of their photo.
  route(app, "GET", "success-stories/:id/photo/", "required", async (request, reply) => {
    const user = requireMember(request.user);
    const story = await mine(user.id, (request.params as { id: string }).id);
    return streamPhoto(story, reply);
  });

  route(app, "POST", "success-stories/:id/withdraw/", "required", async (request) => {
    const user = requireMember(request.user);
    const story = await mine(user.id, (request.params as { id: string }).id);
    if (story.status === "withdrawn") return { data: own(story) };
    const row = await one<StoryRow>(pool, "UPDATE success_stories SET status = 'withdrawn', published_at = NULL, updated_at = now() WHERE id = $1 RETURNING *", [story.id]);
    await audit(pool, "success_story.withdrawn", { actorId: user.id, actorRole: "member", targetType: "success_story", targetId: story.id }, request);
    return { data: own(row!), message: "Your story is no longer shown." };
  });

  // ---------------------------------------------------------------- public website

  route(app, "GET", "public/success-stories/", "none", async (request) => {
    return paginate(
      request,
      async () => (await one<{ n: number }>(pool, "SELECT count(*)::int AS n FROM success_stories s JOIN users u ON u.id = s.submitted_by_id WHERE s.status = 'approved' AND u.status = 'active'"))!.n,
      async (limit, offset) =>
        (
          await query<StoryRow>(pool, "SELECT s.* FROM success_stories s JOIN users u ON u.id = s.submitted_by_id WHERE s.status = 'approved' AND u.status = 'active' ORDER BY s.published_at DESC, s.id LIMIT $1 OFFSET $2", [limit, offset])
        ).map(publicStory),
    );
  });

  route(app, "GET", "public/success-stories/:id/photo/", "none", async (request, reply) => {
    const { id } = request.params as { id: string };
    if (!isUuid(id)) throw notFound();
    const story = await one<StoryRow>(pool, "SELECT s.* FROM success_stories s JOIN users u ON u.id = s.submitted_by_id WHERE s.id = $1 AND s.status = 'approved' AND s.consent_photo AND u.status = 'active'", [id]);
    if (!story) throw notFound();
    return streamPhoto(story, reply, "public, max-age=600");
  });

  // ---------------------------------------------------------------- admin review

  route(app, "GET", "admin/success-stories/", "required", async (request) => {
    await requireAdmin(request.user, "content.manage");
    const status = (request.query as Record<string, string | undefined>).status ?? "pending";
    if (!["pending", "approved", "rejected", "withdrawn"].includes(status)) throw new ValidationError({ status: [`"${status}" is not a valid choice.`] });
    return paginate(
      request,
      async () => (await one<{ n: number }>(pool, "SELECT count(*)::int AS n FROM success_stories WHERE status = $1", [status]))!.n,
      async (limit, offset) =>
        (
          await query<StoryRow & { submitter_name: string }>(
            pool,
            `SELECT s.*, u.full_name AS submitter_name FROM success_stories s JOIN users u ON u.id = s.submitted_by_id
              WHERE s.status = $1 ORDER BY s.created_at, s.id LIMIT $2 OFFSET $3`,
            [status, limit, offset],
          )
        ).map(admin),
    );
  });

  route(app, "GET", "admin/success-stories/:id/photo/", "required", async (request, reply) => {
    await requireAdmin(request.user, "content.manage");
    const { id } = request.params as { id: string };
    if (!isUuid(id)) throw notFound();
    const story = await one<StoryRow>(pool, "SELECT * FROM success_stories WHERE id = $1", [id]);
    if (!story) throw notFound();
    return streamPhoto(story, reply);
  });

  route(app, "POST", "admin/success-stories/:id/decision/", "required", async (request) => {
    const ctx = await requireAdmin(request.user, "content.manage");
    const { id } = request.params as { id: string };
    if (!isUuid(id)) throw notFound();
    const body = parse({ decision: choice(["approve", "reject", "unpublish"] as const), reason: string({ max: 500, required: false, allowBlank: true }) }, request.body);
    const story = await one<StoryRow>(pool, "SELECT * FROM success_stories WHERE id = $1", [id]);
    if (!story) throw notFound();
    const allowed: Record<string, string[]> = { approve: ["pending"], reject: ["pending"], unpublish: ["approved"] };
    if (!allowed[body.decision]!.includes(story.status)) throw new AppError("This story can't be changed that way now.", "story_state", 409);
    if (body.decision !== "approve" && !body.reason) throw new ValidationError({ reason: ["Give a short reason for the member."] });
    const status = body.decision === "approve" ? "approved" : "rejected";
    const row = await one<StoryRow>(
      pool,
      `UPDATE success_stories SET status = $2, decision_reason = $3, decided_by_id = $4, decided_at = now(), updated_at = now(),
         published_at = CASE WHEN $5::boolean THEN now() ELSE NULL END
       WHERE id = $1 RETURNING *`,
      [id, status, body.reason ?? "", ctx.user.id, status === "approved"],
    );
    await audit(pool, `success_story.${body.decision}`, { actorId: ctx.user.id, actorRole: "admin", targetType: "success_story", targetId: id, before: { status: story.status }, after: { status } }, request);
    await notify(pool, story.submitted_by_id, `account.success_story_${status}`, `account.success_story_${status}.title`, `account.success_story_${status}.body`, {
      data: { path: "/candidate/success-story" },
      dedupeKey: `success_story:${id}:${status}:${Date.now()}`,
    });
    return { data: admin(row!) };
  });
}

async function streamPhoto(story: StoryRow, reply: import("fastify").FastifyReply, cache = "private, max-age=300") {
  if (!story.photo_key) throw notFound();
  const data = await storage().read("profileMedia", story.photo_key);
  if (!data) throw notFound();
  reply.header("content-type", story.photo_content_type).header("cache-control", cache).header("x-content-type-options", "nosniff").header("content-disposition", "inline");
  reply.send(data);
  return { data: null };
}
