/**
 * Profile photo upload and management (port of backend/candidates/photos.py).
 *
 * * Accepts JPEG, PNG or WebP up to `photos.max_size_mb`, at most `photos.max_per_profile`.
 * * The image is decoded and re-encoded, which drops EXIF and other metadata (GPS location,
 *   device serial numbers) and rejects files that only pretend to be images. The EXIF
 *   orientation is applied first, so phone photos are not shown sideways.
 * * Every new photo is `pending` until a moderator approves it; other members never see pending
 *   or rejected photos. Files live in a private bucket and are only streamed after a permission check.
 */
import { createHash, randomUUID } from "node:crypto";

import type { FastifyRequest } from "fastify";
import sharp from "sharp";

import { audit } from "../core/audit.js";
import { AppError } from "../core/errors.js";
import { getSetting } from "../core/settings.js";
import { one, pool, query, transaction, type Db } from "../db/pool.js";
import { storage } from "../storage/storage.js";
import { recordChange, refreshCompleteness, type ActorRole } from "./profiles.js";

const FORMATS = { jpeg: ["jpg", "image/jpeg"], png: ["png", "image/png"], webp: ["webp", "image/webp"] } as const;
const MAX_PIXELS = 40_000_000;
export const PHOTO_TARGET = "candidates.profilephoto";

export interface PhotoRow {
  id: string;
  profile_id: string;
  image: string;
  content_type: string;
  width: number;
  height: number;
  is_primary: boolean;
  moderation_status: string;
  uploaded_by_id: string;
  created_at: Date;
  owner_user_id?: string | null;
}

export function photoData(photo: PhotoRow, includeModeration = true): Record<string, unknown> {
  const out: Record<string, unknown> = {
    id: photo.id,
    is_primary: photo.is_primary,
    width: photo.width,
    height: photo.height,
    created_at: photo.created_at,
  };
  if (includeModeration) {
    out.moderation_status = photo.moderation_status;
    out.uploaded_by_self = photo.uploaded_by_id === photo.owner_user_id;
  }
  return out;
}

const PHOTO_COLUMNS = `ph.id, ph.profile_id, ph.image, ph.content_type, ph.width, ph.height, ph.is_primary, ph.moderation_status,
  ph.uploaded_by_id, ph.created_at, p.owner_user_id`;

export const listPhotos = (db: Db, profileId: string) =>
  query<PhotoRow>(
    db,
    `SELECT ${PHOTO_COLUMNS} FROM profile_photos ph JOIN candidate_profiles p ON p.id = ph.profile_id
      WHERE ph.profile_id = $1 ORDER BY ph.is_primary DESC, ph.created_at`,
    [profileId],
  );

export const photoById = (db: Db, photoId: string) =>
  one<PhotoRow>(db, `SELECT ${PHOTO_COLUMNS} FROM profile_photos ph JOIN candidate_profiles p ON p.id = ph.profile_id WHERE ph.id = $1`, [photoId]);

const notImage = () => new AppError("Upload a JPEG, PNG or WebP image.", "photo_type");

/** Decode, check and re-encode an upload. Throws `photo_type` for anything that is not a real image. */
export async function cleanImage(raw: Buffer): Promise<{ data: Buffer; ext: string; contentType: string; width: number; height: number }> {
  let format: string | undefined;
  try {
    format = (await sharp(raw, { limitInputPixels: MAX_PIXELS, failOn: "error" }).metadata()).format;
  } catch {
    throw notImage();
  }
  if (format !== "jpeg" && format !== "png" && format !== "webp") throw notImage();
  try {
    let pipeline = sharp(raw, { limitInputPixels: MAX_PIXELS, failOn: "error" }).rotate();
    pipeline = format === "jpeg" ? pipeline.jpeg({ quality: 90 }) : format === "png" ? pipeline.png() : pipeline.webp({ quality: 90 });
    // sharp writes no metadata (EXIF, XMP, ICC beyond sRGB) unless asked to.
    const { data, info } = await pipeline.toBuffer({ resolveWithObject: true });
    const [ext, contentType] = FORMATS[format];
    return { data, ext, contentType, width: info.width, height: info.height };
  } catch {
    throw notImage();
  }
}

export async function photoLimits(): Promise<{ maxBytes: number; maxCount: number }> {
  return { maxBytes: (await getSetting("photos.max_size_mb")) * 1024 * 1024, maxCount: await getSetting("photos.max_per_profile") };
}

export async function uploadPhoto(
  profileId: string,
  raw: Buffer,
  opts: { actorId: string; actorRole: ActorRole; request?: FastifyRequest | null },
): Promise<PhotoRow> {
  const { maxBytes, maxCount } = await photoLimits();
  if (raw.length > maxBytes) throw new AppError("The photo is too large.", "photo_too_large");
  const count = await one<{ n: number }>(pool, "SELECT count(*)::int AS n FROM profile_photos WHERE profile_id = $1", [profileId]);
  if ((count?.n ?? 0) >= maxCount) throw new AppError("You have reached the maximum number of photos.", "photo_limit");
  const image = await cleanImage(raw);
  const id = randomUUID();
  const key = `profile_photos/${profileId}/${id}.${image.ext}`;
  await storage().save("profileMedia", key, image.data, image.contentType);
  try {
    await transaction(async (db) => {
      // Lock the profile so two uploads at once cannot pass the limit or both become primary.
      await query(db, "SELECT id FROM candidate_profiles WHERE id = $1 FOR UPDATE", [profileId]);
      const current = await one<{ n: number; has_primary: boolean }>(
        db,
        "SELECT count(*)::int AS n, coalesce(bool_or(is_primary), false) AS has_primary FROM profile_photos WHERE profile_id = $1",
        [profileId],
      );
      if ((current?.n ?? 0) >= maxCount) throw new AppError("You have reached the maximum number of photos.", "photo_limit");
      await query(
        db,
        `INSERT INTO profile_photos (id, created_at, updated_at, image, extension, content_type, size_bytes, width, height, sha256,
           is_primary, moderation_status, profile_id, uploaded_by_id)
         VALUES ($1, now(), now(), $2, $3, $4, $5, $6, $7, $8, $9, 'pending', $10, $11)`,
        [
          id,
          key,
          image.ext,
          image.contentType,
          image.data.length,
          image.width,
          image.height,
          createHash("sha256").update(image.data).digest("hex"),
          !current?.has_primary,
          profileId,
          opts.actorId,
        ],
      );
      await recordChange(db, { profileId, actorId: opts.actorId, actorRole: opts.actorRole, area: "photos", field: "photo_added", newValue: id });
      await audit(db, "photo.uploaded", { actorId: opts.actorId, actorRole: opts.actorRole, targetType: PHOTO_TARGET, targetId: id }, opts.request);
      await refreshCompleteness(db, profileId);
    });
  } catch (error) {
    // The row was not saved: do not leave an orphan file behind.
    await storage().remove("profileMedia", key).catch(() => undefined);
    throw error;
  }
  return (await photoById(pool, id))!;
}

export async function deletePhoto(photo: PhotoRow, opts: { actorId: string; actorRole: ActorRole; request?: FastifyRequest | null }): Promise<void> {
  await transaction(async (db) => {
    await query(db, "SELECT id FROM candidate_profiles WHERE id = $1 FOR UPDATE", [photo.profile_id]);
    await recordChange(db, { profileId: photo.profile_id, actorId: opts.actorId, actorRole: opts.actorRole, area: "photos", field: "photo_removed", oldValue: photo.id });
    await audit(db, "photo.deleted", { actorId: opts.actorId, actorRole: opts.actorRole, targetType: PHOTO_TARGET, targetId: photo.id }, opts.request);
    const deleted = await one<{ is_primary: boolean }>(db, "DELETE FROM profile_photos WHERE id = $1 RETURNING is_primary", [photo.id]);
    if (deleted?.is_primary) {
      await query(
        db,
        `UPDATE profile_photos SET is_primary = true, updated_at = now()
          WHERE id = (SELECT id FROM profile_photos WHERE profile_id = $1 ORDER BY created_at LIMIT 1)`,
        [photo.profile_id],
      );
    }
    await refreshCompleteness(db, photo.profile_id);
  });
  // Remove the file only once the row is gone (as Django's on_commit delete).
  await storage().remove("profileMedia", photo.image).catch(() => undefined);
}

export async function setPrimary(photo: PhotoRow, opts: { actorId: string; actorRole: ActorRole }): Promise<void> {
  await transaction(async (db) => {
    await query(db, "SELECT id FROM candidate_profiles WHERE id = $1 FOR UPDATE", [photo.profile_id]);
    await query(db, "UPDATE profile_photos SET is_primary = false, updated_at = now() WHERE profile_id = $1 AND is_primary", [photo.profile_id]);
    await query(db, "UPDATE profile_photos SET is_primary = true, updated_at = now() WHERE id = $1", [photo.id]);
    await recordChange(db, { profileId: photo.profile_id, actorId: opts.actorId, actorRole: opts.actorRole, area: "photos", field: "primary_photo", newValue: photo.id });
  });
}

