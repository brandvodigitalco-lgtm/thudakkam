/**
 * Staff review of submitted profiles and uploaded photos (port of moderate_profile in
 * backend/candidates/services.py, candidates/duplicates.py and the photo decision view).
 */
import { randomUUID } from "node:crypto";

import type { FastifyRequest } from "fastify";

import type { AdminContext } from "../auth/permissions.js";
import { audit } from "../core/audit.js";
import { AppError, conflict, forbidden, notFound } from "../core/errors.js";
import { one, pool, query, transaction } from "../db/pool.js";
import { notify } from "../notifications/notify.js";
import { PHOTO_TARGET } from "./photos.js";
import { PROFILE_TARGET } from "./profiles.js";

const PROFILE_DECISIONS: Record<string, string> = { approve: "approved", request_changes: "changes_required", reject: "rejected" };

/**
 * Approve, request changes or reject a submitted profile. The row is locked, the status
 * re-checked and an optional `version` compared, so two reviewers cannot both decide.
 */
export async function moderateProfile(profileId: string, decision: string, reasonText: string, version: number | undefined, admin: AdminContext, request: FastifyRequest): Promise<void> {
  const status = PROFILE_DECISIONS[decision];
  if (!status) throw new AppError("Choose a valid decision.", "invalid_decision");
  const reason = (reasonText ?? "").trim();
  if (decision !== "approve" && !reason) throw new AppError("Give a reason for this decision.", "reason_required");
  await transaction(async (db) => {
    const profile = await one<{ id: string; status: string; version: number; owner_user_id: string | null }>(
      db,
      "SELECT id, status, version, owner_user_id FROM candidate_profiles WHERE id = $1 FOR UPDATE",
      [profileId],
    );
    if (!profile) throw notFound();
    if (profile.status !== "submitted") throw conflict("Only submitted profiles can be reviewed.", "invalid_state");
    if (version !== undefined && version !== profile.version) throw conflict("This profile changed while you were reviewing it. Reload it.", "version_conflict");
    if (profile.owner_user_id === admin.user.id) throw forbidden("You cannot review your own profile.", "self_action_forbidden");
    await query(
      db,
      `UPDATE candidate_profiles SET status = $2, status_reason_text = $3, version = version + 1, updated_at = now()${decision === "approve" ? ", approved_at = now()" : ""} WHERE id = $1`,
      [profileId, status, reason],
    );
    await query(db, "INSERT INTO profile_reviews (id, created_at, decision, reason, profile_version, profile_id, reviewer_id) VALUES ($1, now(), $2, $3, $4, $5, $6)", [
      randomUUID(),
      decision,
      reason,
      profile.version,
      profileId,
      admin.user.id,
    ]);
    await audit(
      db,
      `profile.${decision}`,
      { actorId: admin.user.id, actorRole: admin.role, targetType: PROFILE_TARGET, targetId: profileId, before: { status: profile.status }, after: { status }, reasonText: reason },
      request,
    );
    if (profile.owner_user_id) {
      await notify(db, profile.owner_user_id, "profile.review", `profile.${decision}.title`, `profile.${decision}.body`, { data: { path: "/candidate/profile" } });
    }
  });
}

export async function moderatePhoto(photoId: string, decision: string, reason: string, admin: AdminContext, request: FastifyRequest): Promise<void> {
  if (decision !== "approve" && decision !== "reject") throw new AppError("Choose a valid decision.", "invalid_decision");
  const after = decision === "approve" ? "approved" : "rejected";
  await transaction(async (db) => {
    const photo = await one<{ moderation_status: string }>(db, "SELECT moderation_status FROM profile_photos WHERE id = $1 FOR UPDATE", [photoId]);
    if (!photo) throw notFound();
    await query(db, "UPDATE profile_photos SET moderation_status = $2, updated_at = now() WHERE id = $1", [photoId, after]);
    await audit(
      db,
      `photo.${decision}`,
      { actorId: admin.user.id, actorRole: admin.role, targetType: PHOTO_TARGET, targetId: photoId, before: { status: photo.moderation_status }, after: { status: after }, reasonText: reason },
      request,
    );
  });
}

// ------------------------------------------------------------------ duplicate hints

/** Case, spacing and punctuation ignored (Python: NFKC, casefold, [\W_]+ → space). */
export function normalise(name: string | null | undefined): string {
  return (name ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .join(" ");
}

/**
 * Possible duplicate profiles for reviewers: same date of birth and gender, and a matching account
 * or display name after normalisation. A hint, never a decision; codes and statuses only.
 */
export async function possibleDuplicates(
  profile: { id: string; owner_user_id: string | null; date_of_birth: string | null; gender: string; display_name: string; city: string },
  limit = 10,
): Promise<Record<string, unknown>[]> {
  if (!profile.date_of_birth) return [];
  const owner = profile.owner_user_id ? await one<{ full_name: string }>(pool, "SELECT full_name FROM users WHERE id = $1", [profile.owner_user_id]) : undefined;
  const ownerName = normalise(owner?.full_name);
  const display = normalise(profile.display_name);
  const params: unknown[] = [profile.date_of_birth, profile.id];
  let where = "p.date_of_birth = $1 AND p.id <> $2";
  if (profile.owner_user_id) {
    params.push(profile.owner_user_id);
    where += ` AND (p.owner_user_id IS NULL OR p.owner_user_id <> $${params.length})`;
  }
  if (profile.gender) {
    params.push(profile.gender);
    where += ` AND p.gender = $${params.length}`;
  }
  const others = await query<{ id: string; profile_code: string; status: string; display_name: string; city: string; owner_user_id: string | null; owner_name: string | null; owner_status: string | null }>(
    pool,
    `SELECT p.id, p.profile_code, p.status, p.display_name, p.city, p.owner_user_id, u.full_name AS owner_name, u.status AS owner_status
       FROM candidate_profiles p LEFT JOIN users u ON u.id = p.owner_user_id WHERE ${where} ORDER BY p.created_at LIMIT 200`,
    params,
  );
  const rows: Record<string, unknown>[] = [];
  for (const other of others) {
    const matched: string[] = [];
    if (ownerName && other.owner_user_id && normalise(other.owner_name) === ownerName) matched.push("full_name");
    if (display && normalise(other.display_name) === display) matched.push("display_name");
    if (!matched.length) continue;
    if (profile.city && normalise(other.city) === normalise(profile.city)) matched.push("city");
    rows.push({
      profile_id: other.id,
      profile_code: other.profile_code,
      status: other.status,
      account_status: other.owner_user_id ? other.owner_status : null,
      matched_on: ["date_of_birth", ...(profile.gender ? ["gender"] : []), ...matched],
    });
    if (rows.length >= limit) break;
  }
  return rows;
}
