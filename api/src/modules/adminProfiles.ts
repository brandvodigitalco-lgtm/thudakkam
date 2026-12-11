/**
 * Staff review of submitted profiles and uploaded photos (/api/v1/admin/profiles/, /admin/photos/).
 * Port of backend/candidates/admin_api.py. Reviewers see the profile fields and photos needed for
 * review, never credentials or contact details. Opening a profile or a photo is audited.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";

import { route } from "../app.js";
import { requireAdmin } from "../auth/permissions.js";
import { photoById, photoData, type PhotoRow } from "../candidates/photos.js";
import { profileById, profileData, PROFILE_TARGET } from "../candidates/profiles.js";
import { moderatePhoto, moderateProfile, possibleDuplicates } from "../candidates/review.js";
import { audit } from "../core/audit.js";
import { notFound } from "../core/errors.js";
import { paginate } from "../core/pagination.js";
import { integer, isUuid, parse, string } from "../core/validate.js";
import { one, pool, query } from "../db/pool.js";
import { storage } from "../storage/storage.js";
import { statusFor } from "../verification/services.js";
import { PHOTO_TARGET } from "../candidates/photos.js";

function idParam(request: FastifyRequest): string {
  const id = (request.params as { id: string }).id;
  if (!isUuid(id)) throw notFound();
  return id.toLowerCase();
}

function decisionBody(body: unknown): { decision: string; reason: string; version?: number } {
  const input = (body && typeof body === "object" && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
  return parse(
    {
      decision: string({ max: 20 }),
      reason: string({ max: 500, required: false, allowBlank: true }),
      ...("version" in input ? { version: integer({ min: 1 }) } : {}),
    },
    input,
  ) as { decision: string; reason: string; version?: number };
}

interface QueueRow {
  id: string;
  profile_code: string;
  display_name: string;
  status: string;
  completeness_pct: number;
  created_via: string;
  submitted_at: Date | null;
  updated_at: Date;
  version: number;
}

async function profileDetail(profileId: string) {
  const profile = await profileById(pool, profileId);
  if (!profile) throw notFound();
  const extra = profile as unknown as { submitted_at: Date | null; approved_at: Date | null };
  const owner = profile.owner_user_id ? await one<{ status: string }>(pool, "SELECT status FROM users WHERE id = $1", [profile.owner_user_id]) : undefined;
  const verification = profile.owner_user_id ? await statusFor(profile.owner_user_id) : null;
  const photos = await query<{ id: string; moderation_status: string; is_primary: boolean }>(
    pool,
    "SELECT id, moderation_status, is_primary FROM profile_photos WHERE profile_id = $1 ORDER BY is_primary DESC, created_at",
    [profile.id],
  );
  const reviews = await query<{ decision: string; reason: string; reviewer: string; profile_version: number; created_at: Date }>(
    pool,
    `SELECT r.decision, r.reason, u.full_name AS reviewer, r.profile_version, r.created_at
       FROM profile_reviews r JOIN users u ON u.id = r.reviewer_id WHERE r.profile_id = $1 ORDER BY r.created_at DESC LIMIT 20`,
    [profile.id],
  );
  return {
    ...profileData(profile),
    submitted_at: extra.submitted_at,
    approved_at: extra.approved_at,
    // Account status only: no phone, email or credentials.
    account_status: owner?.status ?? null,
    // Identity verification is a separate status; it does not replace approval.
    identity_verification: verification ? { status: verification.status, verified: verification.verified } : null,
    photos,
    // A hint for the reviewer, never an automatic decision.
    possible_duplicates: await possibleDuplicates(profile),
    reviews,
  };
}

export function registerAdminProfiles(app: FastifyInstance): void {
  route(app, "GET", "admin/profiles/", "required", async (request) => {
    await requireAdmin(request.user, "profiles.review");
    const p = request.query as Record<string, string | undefined>;
    const params: unknown[] = [p.status ?? "submitted"];
    let clause = "status = $1";
    const search = (p.search ?? "").trim();
    if (search) {
      params.push(search);
      clause += " AND upper(profile_code) = upper($2)";
    }
    return paginate(
      request,
      async () => (await one<{ n: number }>(pool, `SELECT count(*)::int AS n FROM candidate_profiles WHERE ${clause}`, params))!.n,
      async (limit, offset) =>
        query<QueueRow>(
          pool,
          `SELECT id, profile_code, display_name, status, completeness_pct, created_via, submitted_at, updated_at, version
             FROM candidate_profiles WHERE ${clause} ORDER BY submitted_at NULLS LAST, created_at, id LIMIT ${limit} OFFSET ${offset}`,
          params,
        ),
    );
  });

  route(app, "GET", "admin/profiles/:id/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "profiles.review");
    const id = idParam(request);
    const data = await profileDetail(id);
    await audit(pool, "profile.viewed_by_staff", { actorId: admin.user.id, actorRole: admin.role, targetType: PROFILE_TARGET, targetId: id }, request);
    return { data };
  });

  route(app, "POST", "admin/profiles/:id/decision/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "profiles.review");
    const id = idParam(request);
    if (!(await one(pool, "SELECT 1 FROM candidate_profiles WHERE id = $1", [id]))) throw notFound();
    const body = decisionBody(request.body);
    await moderateProfile(id, body.decision, body.reason, body.version, admin, request);
    return { data: await profileDetail(id) };
  });

  route(app, "GET", "admin/photos/", "required", async (request) => {
    await requireAdmin(request.user, "photos.review");
    const status = (request.query as Record<string, string | undefined>).status ?? "pending";
    return paginate(
      request,
      async () => (await one<{ n: number }>(pool, "SELECT count(*)::int AS n FROM profile_photos WHERE moderation_status = $1", [status]))!.n,
      async (limit, offset) => {
        const rows = await query<PhotoRow & { profile_code: string }>(
          pool,
          `SELECT ph.id, ph.profile_id, ph.image, ph.content_type, ph.width, ph.height, ph.is_primary, ph.moderation_status, ph.uploaded_by_id, ph.created_at,
              p.owner_user_id, p.profile_code
             FROM profile_photos ph JOIN candidate_profiles p ON p.id = ph.profile_id
            WHERE ph.moderation_status = $1 ORDER BY ph.created_at, ph.id LIMIT ${limit} OFFSET ${offset}`,
          [status],
        );
        return rows.map((row) => ({ ...photoData(row), profile_code: row.profile_code }));
      },
    );
  });

  route(app, "POST", "admin/photos/:id/decision/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "photos.review");
    const id = idParam(request);
    if (!(await photoById(pool, id))) throw notFound();
    const body = decisionBody(request.body);
    await moderatePhoto(id, body.decision, body.reason, admin, request);
    return { data: photoData((await photoById(pool, id))!) };
  });

  route(app, "GET", "admin/photos/:id/file/", "required", async (request, reply) => {
    const admin = await requireAdmin(request.user, "photos.review");
    const photo = await photoById(pool, idParam(request));
    if (!photo) throw notFound();
    const data = await storage().read("profileMedia", photo.image);
    if (!data) throw notFound();
    await audit(pool, "photo.viewed_by_staff", { actorId: admin.user.id, actorRole: admin.role, targetType: PHOTO_TARGET, targetId: photo.id }, request);
    reply.header("content-type", photo.content_type).header("cache-control", "private, no-store").header("x-content-type-options", "nosniff");
    reply.send(data);
    return { data: null };
  });
}
