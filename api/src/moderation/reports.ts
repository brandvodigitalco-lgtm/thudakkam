/**
 * Member reports and moderation restrictions (port of the reporting part of
 * backend/moderation/services.py). The moderator workflow is ported with the admin API.
 */
import { randomUUID } from "node:crypto";

import type { FastifyRequest } from "fastify";

import { audit } from "../core/audit.js";
import { AppError, conflict, forbidden } from "../core/errors.js";
import { getSetting } from "../core/settings.js";
import { one, pool, transaction, type Db } from "../db/pool.js";
import { notify } from "../notifications/notify.js";

export const REPORT_CATEGORIES = [
  "fake_profile",
  "harassment",
  "inappropriate_content",
  "scam_or_fraud",
  "underage",
  "offensive_behaviour",
  "privacy_violation",
  "other",
] as const;
export type ReportCategory = (typeof REPORT_CATEGORIES)[number];

const NOT_AVAILABLE = "This member is not available.";

/** Is a moderation action of this kind in force on the account? */
export async function isRestricted(userId: string, kind: string, db: Db = pool): Promise<boolean> {
  return Boolean(
    await one(
      db,
      `SELECT 1 FROM moderation_actions
        WHERE target_user_id = $1 AND action = $2 AND lifted_at IS NULL AND (ends_at IS NULL OR ends_at > now())`,
      [userId, kind],
    ),
  );
}

/** Reporter and target share a guardian link, a broker link or an interest. */
async function linked(reporterId: string, targetId: string): Promise<boolean> {
  const row = await one(
    pool,
    `SELECT 1 WHERE
       EXISTS (SELECT 1 FROM candidate_guardians g JOIN candidate_profiles p ON p.id = g.candidate_profile_id
                WHERE (p.owner_user_id = $1 AND g.guardian_id = $2) OR (p.owner_user_id = $2 AND g.guardian_id = $1))
    OR EXISTS (SELECT 1 FROM broker_clients c JOIN candidate_profiles p ON p.id = c.candidate_profile_id
                WHERE (p.owner_user_id = $1 AND c.broker_id = $2) OR (p.owner_user_id = $2 AND c.broker_id = $1))
    OR EXISTS (SELECT 1 FROM interest_requests i
                 JOIN candidate_profiles a ON a.id = i.from_profile_id
                 JOIN candidate_profiles b ON b.id = i.to_profile_id
                WHERE (a.owner_user_id = $1 AND b.owner_user_id = $2) OR (a.owner_user_id = $2 AND b.owner_user_id = $1))`,
    [reporterId, targetId],
  );
  return Boolean(row);
}

async function resolveTarget(
  reporterId: string,
  target: { profileId?: string; userId?: string | null },
): Promise<{ userId: string; profileId: string | null; kind: "profile" | "account" }> {
  const unavailable = () => new AppError(NOT_AVAILABLE, "target_unavailable", 404);
  if (target.profileId) {
    const profile = await one<{ owner_user_id: string | null; status: string; owner_status: string | null }>(
      pool,
      "SELECT p.owner_user_id, p.status, u.status AS owner_status FROM candidate_profiles p LEFT JOIN users u ON u.id = p.owner_user_id WHERE p.id = $1",
      [target.profileId],
    );
    if (!profile || !profile.owner_user_id) throw unavailable();
    const visible = profile.status === "approved" && profile.owner_status === "active";
    if (!(visible || (await linked(reporterId, profile.owner_user_id)))) throw unavailable();
    return { userId: profile.owner_user_id, profileId: target.profileId, kind: "profile" };
  }
  // Account reports are about behaviour, so they need an existing link; otherwise the same
  // answer as for an unknown id (no account enumeration).
  const user = target.userId ? await one<{ id: string }>(pool, "SELECT id FROM users WHERE id = $1", [target.userId]) : undefined;
  if (!user || !(await linked(reporterId, user.id))) throw unavailable();
  return { userId: user.id, profileId: null, kind: "account" };
}

export async function createReport(
  reporterId: string,
  input: { category: string; description: string; profileId?: string; userId?: string | null; contentRef?: string },
  request: FastifyRequest,
): Promise<string> {
  const description = (input.description ?? "").trim();
  if (!(REPORT_CATEGORIES as readonly string[]).includes(input.category)) throw new AppError("Choose a category.", "invalid_category");
  if (description.length < 10) throw new AppError("Describe what happened in a few words.", "description_required");
  const target = await resolveTarget(reporterId, input);
  if (target.userId === reporterId) throw new AppError("You cannot report yourself.", "self_report");
  const malicious = await one<{ n: number }>(
    pool,
    "SELECT count(*)::int AS n FROM reports WHERE reporter_id = $1 AND malicious AND resolved_at >= now() - interval '90 days'",
    [reporterId],
  );
  if (malicious!.n >= (await getSetting("moderation.malicious_report_limit"))) {
    throw forbidden("Reporting is unavailable on your account. Contact support if you need help.", "reporting_restricted");
  }
  const today = await one<{ n: number }>(pool, "SELECT count(*)::int AS n FROM reports WHERE reporter_id = $1 AND created_at >= now() - interval '1 day'", [reporterId]);
  if (today!.n >= (await getSetting("moderation.reports_per_day"))) {
    throw new AppError("You have reached today's limit for reports. Try again tomorrow.", "rate_limited", 429);
  }
  try {
    return await transaction(async (db) => {
      const id = randomUUID();
      await db.query(
        `INSERT INTO reports (id, created_at, updated_at, target_kind, category, description, content_ref, status, resolved_at,
           resolution_note, malicious, assigned_to_id, reporter_id, resolved_by_id, target_profile_id, target_user_id)
         VALUES ($1, now(), now(), $2, $3, $4, $5, 'open', NULL, '', false, NULL, $6, NULL, $7, $8)`,
        [id, target.kind, input.category, description.slice(0, 2000), (input.contentRef ?? "").slice(0, 100), reporterId, target.profileId, target.userId],
      );
      await audit(
        db,
        "report.created",
        { actorId: reporterId, actorRole: "member", targetType: "moderation.report", targetId: id, after: { category: input.category, target_kind: target.kind } },
        request,
      );
      await notify(db, reporterId, "moderation", "report.received.title", "report.received.body", { data: { path: "/account/reports" } });
      return id;
    });
  } catch (error) {
    if ((error as { code?: string }).code === "23505") {
      throw conflict("You have already reported this member. Our team is looking at it.", "report_exists");
    }
    throw error;
  }
}
