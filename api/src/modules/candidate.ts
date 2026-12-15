/**
 * Candidate-owned profile endpoints (/api/v1/candidate/...). Every endpoint acts on the signed-in
 * candidate's own profile: there is no profile id to tamper with. Port of backend/candidates/views.py.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";

import { route } from "../app.js";
import { requireRole } from "../auth/permissions.js";
import { SECTION_NAMES } from "../candidates/fields.js";
import { deletePhoto, listPhotos, photoById, photoData, photoLimits, setPrimary, uploadPhoto } from "../candidates/photos.js";
import {
  getOrCreateProfile,
  lookingForSet,
  missingForSubmission,
  preferencesData,
  preferencesOf,
  privacyOf,
  profileData,
  setPaused,
  submitProfile,
  updatePreferences,
  updatePrivacy,
  updateProfile,
  validatePreferenceChanges,
  validateProfileChanges,
  type ProfileRow,
} from "../candidates/profiles.js";
import { AppError, notFound } from "../core/errors.js";
import { paginate } from "../core/pagination.js";
import { isUuid } from "../core/validate.js";
import { one, pool, query } from "../db/pool.js";

async function ownProfile(request: FastifyRequest): Promise<ProfileRow> {
  const user = requireRole(request.user, "candidate");
  return getOrCreateProfile(user.id, request.lang);
}

/** The owner's view: the full profile plus what the editor needs to guide them. */
async function ownProfileData(profile: ProfileRow): Promise<Record<string, unknown>> {
  return {
    ...profileData(profile),
    editable_sections: SECTION_NAMES,
    missing_for_submission: missingForSubmission(profile),
    looking_for_set: await lookingForSet(profile.id),
  };
}

const versionOf = (body: unknown) => (body && typeof body === "object" ? (body as Record<string, unknown>).version : undefined);

export function registerCandidate(app: FastifyInstance): void {
  route(app, "GET", "candidate/profile/", "required", async (request) => ({ data: await ownProfileData(await ownProfile(request)) }));

  route(app, "PATCH", "candidate/profile/", "required", async (request) => {
    const profile = await ownProfile(request);
    const changes = await validateProfileChanges(request.body, profile);
    await updateProfile(profile.id, changes, { actorId: request.user!.id, actorRole: "candidate", expectedVersion: versionOf(request.body), request });
    return { data: await ownProfileData(await ownProfile(request)) };
  });

  route(app, "POST", "candidate/profile/submit/", "required", async (request) => {
    const profile = await ownProfile(request);
    await submitProfile(profile, request.user!.id, request);
    return { data: await ownProfileData(await ownProfile(request)) };
  });

  route(app, "GET", "candidate/profile/history/", "required", async (request) => {
    const profile = await ownProfile(request);
    return paginate(
      request,
      async () => (await one<{ n: number }>(pool, "SELECT count(*)::int AS n FROM profile_changes WHERE profile_id = $1", [profile.id]))!.n,
      (limit, offset) =>
        query(
          pool,
          `SELECT c.id, c.area, c.section, c.field, c.old_value, c.new_value, c.actor_role, u.full_name AS changed_by,
                  (c.suggestion_id IS NOT NULL) AS via_suggestion, c.created_at
             FROM profile_changes c JOIN users u ON u.id = c.changed_by_id
            WHERE c.profile_id = $1 ORDER BY c.created_at DESC, c.id LIMIT $2 OFFSET $3`,
          [profile.id, limit, offset],
        ),
    );
  });

  // Pause / resume: candidate-only, guardians and brokers have no route to this.
  route(app, "POST", "candidate/profile/:action/", "required", async (request) => {
    const { action } = request.params as { action: string };
    const profile = await ownProfile(request);
    if (action !== "pause" && action !== "resume") throw notFound();
    await setPaused(profile.id, action === "pause", request.user!.id, request);
    return { data: await ownProfileData(await ownProfile(request)) };
  });

  route(app, "GET", "candidate/preferences/", "required", async (request) => {
    const profile = await ownProfile(request);
    return { data: await preferencesData(pool, profile.id, request.lang) };
  });

  route(app, "PATCH", "candidate/preferences/", "required", async (request) => {
    const profile = await ownProfile(request);
    await preferencesOf(pool, profile.id);
    const changes = await validatePreferenceChanges(request.body, profile.id);
    await updatePreferences(profile.id, changes, { actorId: request.user!.id, actorRole: "candidate", expectedVersion: versionOf(request.body), request });
    return { data: await preferencesData(pool, profile.id, request.lang) };
  });

  // Privacy is candidate-only by construction: no guardian route exists for it.
  route(app, "GET", "candidate/privacy/", "required", async (request) => {
    const profile = await ownProfile(request);
    return { data: await privacyOf(pool, profile.id) };
  });

  route(app, "PATCH", "candidate/privacy/", "required", async (request) => {
    const profile = await ownProfile(request);
    return { data: await updatePrivacy(profile.id, request.body, request.user!.id, request) };
  });

  route(app, "GET", "candidate/photos/", "required", async (request) => {
    const profile = await ownProfile(request);
    return { data: (await listPhotos(pool, profile.id)).map((p) => photoData(p)) };
  });

  route(app, "POST", "candidate/photos/", "required", async (request) => {
    const profile = await ownProfile(request);
    const raw = await readUpload(request);
    const photo = await uploadPhoto(profile.id, raw, { actorId: request.user!.id, actorRole: "candidate", request });
    return { data: photoData(photo), status: 201 };
  });

  route(app, "DELETE", "candidate/photos/:photoId/", "required", async (request) => {
    const photo = await ownPhoto(request);
    await deletePhoto(photo, { actorId: request.user!.id, actorRole: "candidate", request });
    return { data: null };
  });

  route(app, "POST", "candidate/photos/:photoId/primary/", "required", async (request) => {
    const photo = await ownPhoto(request);
    await setPrimary(photo, { actorId: request.user!.id, actorRole: "candidate" });
    return { data: photoData((await photoById(pool, photo.id))!) };
  });
}

async function ownPhoto(request: FastifyRequest) {
  requireRole(request.user, "candidate");
  const { photoId } = request.params as { photoId: string };
  if (!isUuid(photoId)) throw notFound();
  const photo = await photoById(pool, photoId);
  // Someone else's photo looks exactly like a missing one.
  if (!photo || photo.owner_user_id !== request.user!.id) throw notFound();
  return photo;
}

/** The uploaded `image` file from a multipart form, size-checked while it streams in. */
export async function readUpload(request: FastifyRequest, field = "image"): Promise<Buffer> {
  if (!request.isMultipart()) {
    throw new AppError('Unsupported media type "%(type)s" in request.', "unsupported_media_type", 415, {}, { type: String(request.headers["content-type"] ?? "") });
  }
  const { maxBytes } = await photoLimits();
  const tooLarge = () => new AppError("The photo is too large.", "photo_too_large");
  try {
    for await (const part of request.parts({ limits: { fileSize: maxBytes } })) {
      if (part.type !== "file") continue;
      if (part.fieldname !== field) {
        part.file.resume();
        continue;
      }
      let data: Buffer;
      try {
        data = await part.toBuffer();
      } catch (error) {
        if ((error as { code?: string }).code === "FST_REQ_FILE_TOO_LARGE") throw tooLarge();
        throw error;
      }
      if (part.file.truncated) throw tooLarge();
      return data;
    }
  } catch (error) {
    if (error instanceof AppError) throw error;
    // A broken multipart body (wrong boundary, cut off) is the client's error, as in DRF (parse_error).
    throw new AppError("The upload could not be read. Please try again.", "parse_error");
  }
  throw new AppError("Choose a photo to upload.", "photo_missing");
}
