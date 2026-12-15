/**
 * Broker onboarding, client invitations, consent-based permissions, profile assistance, match
 * suggestions, broker-submitted interests and reports (port of backend/brokers/services.py).
 *
 * Invariants:
 * - Nothing links automatically. A client link is created only by `acceptInvitation`, called by
 *   the signed-in candidate whose verified contact matches.
 * - Accepting grants zero permissions. `setPermissions` / `revokeScope` are candidate-only; every
 *   change writes an immutable consent record, an audit entry and a broker notification.
 * - Brokers never decide for a candidate.
 * - Every broker query is filtered by the signed-in broker (tenant separation).
 * - Plan limits are checked inside the same transaction that uses capacity, with the broker
 *   profile row locked so concurrent requests cannot overshoot.
 */
import { randomUUID } from "node:crypto";

import type { FastifyRequest } from "fastify";

import { DELEGATE_EDITABLE_SECTIONS } from "../candidates/fields.js";
import { getOrCreateProfile } from "../candidates/profiles.js";
import { config } from "../config.js";
import { audit } from "../core/audit.js";
import { AppError, conflict, forbidden, rateLimited } from "../core/errors.js";
import { requireFeature } from "../core/features.js";
import type { Language } from "../core/i18n.js";
import { hit } from "../core/rateLimit.js";
import { getSetting } from "../core/settings.js";
import { one, pool, query, transaction, type Db } from "../db/pool.js";
import {
  contactHash,
  contactUser,
  maskContact,
  newToken,
  normalizeContact,
  tokenHash,
  userContactHashes,
  type ContactChannel,
} from "../guardians/services.js";
import { ensureCanDiscover, isEligible, subjectById } from "../matchmaking/eligibility.js";
import { activeConnection, sendInterest, type InterestRow } from "../matchmaking/interests.js";
import { unavailable } from "../matchmaking/services.js";
import { notify } from "../notifications/notify.js";
import { sendEmail, sendSms } from "../notifications/providers.js";
import { render } from "../notifications/templates.js";
import { checkLimit, effectivePlan, type Plan } from "../subscriptions/entitlements.js";
import {
  BROKER_PROFILE_COLUMNS,
  BROKER_SCOPE_REQUIRES,
  BROKER_SCOPES,
  brokerActiveScopes,
  requireApprovedBroker,
  type BrokerProfileRow,
  type BrokerScope,
  type Client,
} from "./access.js";

const INVALID_INVITATION = "This invitation is not valid or has expired.";
const ROLE = "broker";
const T = {
  profile: "brokers.brokerprofile",
  invitation: "brokers.brokerinvitation",
  client: "brokers.brokerclient",
  suggestion: "brokers.brokermatchsuggestion",
  report: "brokers.brokerreport",
};

// ------------------------------------------------------------------ helpers

/** Per-broker rate limit on sensitive actions (no personal data in the key). */
export async function throttle(brokerId: string): Promise<void> {
  const minute = new Date().toISOString().slice(0, 16);
  await hit(`broker:${brokerId}:${minute}`, await getSetting("broker.actions_per_minute"), 70, { message: "Too many requests. Please slow down.", code: "rate_limited" });
}

export async function recordActivity(db: Db, client: Pick<Client, "id" | "candidate_profile_id">, actorId: string, action: string, target?: { type: string; id: string }, details: Record<string, unknown> = {}) {
  await query(
    db,
    `INSERT INTO broker_activity (id, created_at, action, target_type, target_id, details, actor_id, candidate_profile_id, client_id)
     VALUES ($1, now(), $2, $3, $4, $5, $6, $7, $8)`,
    [randomUUID(), action, target?.type ?? "", target?.id ?? "", JSON.stringify(details), actorId, client.candidate_profile_id, client.id],
  );
}

async function consent(db: Db, client: Pick<Client, "id" | "candidate_profile_id">, actorId: string, action: string, scopes: string[], request?: FastifyRequest | null) {
  await query(
    db,
    `INSERT INTO consent_records (id, created_at, candidate_profile_id, grantee_type, grantee_id, action, scopes, policy_version, ip, user_agent, occurred_at, actor_id)
     VALUES ($1, now(), $2, 'broker', $3, $4, $5, $6, $7, $8, now(), $9)`,
    [
      randomUUID(),
      client.candidate_profile_id,
      client.id,
      action,
      JSON.stringify(scopes),
      await getSetting("auth.terms_version"),
      request?.clientIp ?? null,
      String(request?.headers["user-agent"] ?? "").slice(0, 300),
      actorId,
    ],
  );
}

export async function brokerName(userId: string): Promise<string> {
  const row = (await one<{ full_name: string; business_name: string | null }>(
    pool,
    "SELECT u.full_name, bp.business_name FROM users u LEFT JOIN broker_profiles bp ON bp.user_id = u.id WHERE u.id = $1",
    [userId],
  ))!;
  return row.business_name || row.full_name;
}

async function requirePlan(userId: string): Promise<Plan> {
  const plan = await effectivePlan(userId, "broker");
  if (!plan) throw forbidden("Choose a plan to use this feature.", "subscription_required");
  return plan;
}

// ------------------------------------------------------------------ broker profile

export async function brokerProfileOf(userId: string): Promise<BrokerProfileRow> {
  await query(
    pool,
    `INSERT INTO broker_profiles (id, created_at, updated_at, business_name, service_areas, office_address, about, status, submitted_at, decided_at, decision_reason, decided_by_id, user_id)
     VALUES ($1, now(), now(), '', '[]', '', '', 'pending', NULL, NULL, '', NULL, $2) ON CONFLICT (user_id) DO NOTHING`,
    [randomUUID(), userId],
  );
  return (await one<BrokerProfileRow>(pool, `SELECT ${BROKER_PROFILE_COLUMNS} FROM broker_profiles WHERE user_id = $1`, [userId]))!;
}

const EDITABLE_STATUSES = ["pending", "rejected", "approved"];

export interface BrokerProfileInput {
  business_name?: string;
  service_areas?: string[];
  languages?: string[];
  office_address?: string;
  about?: string;
}

export async function updateBrokerProfile(userId: string, data: BrokerProfileInput, request: FastifyRequest): Promise<BrokerProfileRow> {
  const bp = await brokerProfileOf(userId);
  if (!EDITABLE_STATUSES.includes(bp.status)) throw forbidden("Your broker account cannot be edited right now.", "broker_locked");
  const sets: Record<string, unknown> = {};
  if (data.service_areas !== undefined) {
    const cleaned: string[] = [];
    for (const raw of data.service_areas) {
      const area = String(raw).trim();
      if (area && !cleaned.some((a) => a.toLowerCase() === area.toLowerCase())) cleaned.push(area.slice(0, 100));
    }
    if (cleaned.length > (await getSetting("broker.max_service_areas"))) throw new AppError("Too many service areas.", "too_many_service_areas");
    sets.service_areas = JSON.stringify(cleaned);
  }
  for (const field of ["business_name", "office_address", "about"] as const) {
    if (data[field] !== undefined) sets[field] = (data[field] ?? "").trim();
  }
  await transaction(async (db) => {
    const keys = Object.keys(sets);
    await query(db, `UPDATE broker_profiles SET ${[...keys.map((k, i) => `${k} = $${i + 2}`), "updated_at = now()"].join(", ")} WHERE id = $1`, [bp.id, ...keys.map((k) => sets[k])]);
    if (data.languages !== undefined) {
      await query(db, "DELETE FROM broker_profiles_languages WHERE brokerprofile_id = $1", [bp.id]);
      await query(db, "INSERT INTO broker_profiles_languages (brokerprofile_id, language_id) SELECT $1, id FROM languages WHERE id = ANY($2::uuid[]) AND is_active", [bp.id, data.languages]);
    }
    await audit(db, "broker.profile.updated", { actorId: userId, actorRole: ROLE, targetType: T.profile, targetId: bp.id }, request);
  });
  return brokerProfileOf(userId);
}

export async function submitApplication(userId: string, request: FastifyRequest): Promise<BrokerProfileRow> {
  const bp = await brokerProfileOf(userId);
  if (!["pending", "rejected"].includes(bp.status)) throw new AppError("Your application has already been decided.", "invalid_state");
  const user = (await one<{ email: string; phone_verified_at: Date | null }>(pool, "SELECT email, phone_verified_at FROM users WHERE id = $1", [userId]))!;
  const missing: string[] = [];
  if (!bp.service_areas.length) missing.push("service_areas");
  if (!(await one(pool, "SELECT 1 FROM broker_profiles_languages WHERE brokerprofile_id = $1 LIMIT 1", [bp.id]))) missing.push("languages");
  if (!user.email) missing.push("email");
  if (!user.phone_verified_at) missing.push("phone");
  if (missing.length) throw new AppError("Complete your broker details before submitting.", "application_incomplete", 400, { missing });
  await transaction(async (db) => {
    await query(db, "UPDATE broker_profiles SET status = 'pending', submitted_at = now(), decision_reason = '', updated_at = now() WHERE id = $1", [bp.id]);
    await audit(db, "broker.application.submitted", { actorId: userId, actorRole: ROLE, targetType: T.profile, targetId: bp.id }, request);
  });
  return brokerProfileOf(userId);
}

const ADMIN_TRANSITIONS: Record<string, [string[], string, boolean]> = {
  approve: [["pending"], "approved", false],
  reject: [["pending"], "rejected", true],
  suspend: [["approved"], "suspended", true],
  reinstate: [["suspended"], "approved", false],
  deactivate: [["pending", "approved", "rejected", "suspended"], "deactivated", true],
};

const DECISION_NOTICES: Record<string, string> = {
  approve: "broker.application.approved",
  reject: "broker.application.rejected",
  suspend: "broker.account.suspended",
  reinstate: "broker.account.reinstated",
  deactivate: "broker.account.deactivated",
};

export async function adminDecide(profileId: string, action: string, reasonText: string, actorId: string, request: FastifyRequest | null): Promise<void> {
  const transition = ADMIN_TRANSITIONS[action];
  if (!transition) throw new AppError("Choose a valid action.", "invalid_action");
  const [allowedFrom, target, needsReason] = transition;
  const reason = (reasonText ?? "").trim();
  if (needsReason && !reason) throw new AppError("A reason is required for this action.", "reason_required");
  const brokerId = await transaction(async (db) => {
    const bp = (await one<{ status: string; submitted_at: Date | null; user_id: string }>(db, "SELECT status, submitted_at, user_id FROM broker_profiles WHERE id = $1 FOR UPDATE", [profileId]))!;
    if (!allowedFrom.includes(bp.status)) throw new AppError("This action is not possible in the current status.", "invalid_state");
    if (action === "approve" && !bp.submitted_at) throw new AppError("The broker has not submitted an application.", "not_submitted");
    await query(db, "UPDATE broker_profiles SET status = $2, decided_at = now(), decided_by_id = $3, decision_reason = $4, updated_at = now() WHERE id = $1", [profileId, target, actorId, reason]);
    if (action === "deactivate") await closeAll(db, bp.user_id, actorId);
    await audit(
      db,
      `broker.${action}`,
      { actorId, actorRole: "admin", targetType: T.profile, targetId: profileId, reasonText: reason, before: { status: bp.status }, after: { status: target } },
      request,
    );
    return bp.user_id;
  });
  const key = DECISION_NOTICES[action]!;
  await notify(pool, brokerId, "broker.account", `${key}.title`, `${key}.body`, { data: { path: "/dashboard" } });
}

/** Deactivation ends every client link and outstanding invitation of the broker. */
async function closeAll(db: Db, brokerId: string, actorId: string): Promise<void> {
  await query(db, "UPDATE broker_invitations SET status = 'revoked', responded_at = now(), updated_at = now() WHERE broker_id = $1 AND status = 'pending'", [brokerId]);
  const clients = await query<{ id: string; candidate_profile_id: string }>(db, "SELECT id, candidate_profile_id FROM broker_clients WHERE broker_id = $1 AND status = 'active'", [brokerId]);
  for (const client of clients) await endLink(db, client, actorId, "closed", null);
}

// ------------------------------------------------------------------ usage and limits

export async function usage(brokerId: string) {
  const n = async (sql: string) => (await one<{ n: number }>(pool, sql, [brokerId]))!.n;
  return {
    active_clients: await n("SELECT count(*)::int AS n FROM broker_clients WHERE broker_id = $1 AND status = 'active'"),
    pending_invitations: await n("SELECT count(*)::int AS n FROM broker_invitations WHERE broker_id = $1 AND status = 'pending' AND expires_at > now()"),
    profile_views_today: await n("SELECT count(*)::int AS n FROM broker_profile_views WHERE broker_id = $1 AND viewed_on = (now() AT TIME ZONE 'UTC')::date"),
    suggestions_this_month: await n(
      "SELECT count(*)::int AS n FROM broker_match_suggestions WHERE broker_id = $1 AND created_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'",
    ),
  };
}

/** Anti-scraping cap: distinct member profiles shown to a broker per day. */
export async function recordProfileViews(brokerId: string, plan: Plan, profileIds: string[]): Promise<void> {
  const seen = new Set(
    (await query<{ profile_id: string }>(pool, "SELECT profile_id FROM broker_profile_views WHERE broker_id = $1 AND viewed_on = (now() AT TIME ZONE 'UTC')::date", [brokerId])).map((r) => r.profile_id),
  );
  const fresh = [...new Set(profileIds)].filter((id) => !seen.has(id));
  if (!fresh.length) return;
  checkLimit(plan, "daily_profile_views", seen.size, 1);
  await query(
    pool,
    `INSERT INTO broker_profile_views (id, created_at, updated_at, viewed_on, broker_id, profile_id)
     SELECT gen_random_uuid(), now(), now(), (now() AT TIME ZONE 'UTC')::date, $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING`,
    [brokerId, fresh],
  );
}

// ------------------------------------------------------------------ invitations (broker side)

export interface BrokerInvitationRow {
  id: string;
  broker_id: string;
  client_label: string;
  channel: ContactChannel;
  contact_hash: string;
  contact_masked: string;
  message: string;
  status: string;
  created_at: Date;
  expires_at: Date;
  last_sent_at: Date;
  resend_count: number;
  responded_at: Date | null;
  delivered?: boolean;
}

export const BROKER_INVITATION_COLUMNS =
  "id, broker_id, client_label, channel, contact_hash, contact_masked, message, status, created_at, expires_at, last_sent_at, resend_count, responded_at";

export async function expireInvitations(db: Db = pool): Promise<void> {
  await query(db, "UPDATE broker_invitations SET status = 'expired', updated_at = now() WHERE status = 'pending' AND expires_at < now()");
}

/**
 * Send the invitation link. The invitation is already saved, so a provider outage must not turn
 * into an error for a row that exists: it is logged (never the contact or token) and the broker
 * is told they can resend.
 */
async function deliverInvitation(invitation: BrokerInvitationRow, contact: string, token: string, request: FastifyRequest): Promise<boolean> {
  try {
    const broker = await contactUser(invitation.broker_id);
    const lang: Language = broker.preferred_language === "ml" ? "ml" : "en";
    const link = `${config.portalUrl}/${lang}/brokers/invitation?token=${token}`;
    const params = { name: await brokerName(invitation.broker_id), link };
    const text = render("broker.invitation.sms", lang, params);
    if (invitation.channel === "email") await sendEmail(contact, render("broker.invitation.email_subject", lang, params), text);
    else await sendSms(contact, text, "broker_invitation");
    return true;
  } catch (error) {
    request.log.warn({ invitation_id: invitation.id, channel: invitation.channel, error: (error as Error).name }, "broker invitation delivery failed");
    return false;
  }
}

async function notifyMatchingCandidate(db: Db, invitation: BrokerInvitationRow, value: string): Promise<void> {
  const match = invitation.channel === "phone" ? "u.phone = $2" : "lower(u.email) = $2 AND u.email_verified_at IS NOT NULL";
  const users = await query<{ id: string }>(
    db,
    `SELECT DISTINCT u.id FROM users u JOIN user_roles ur ON ur.user_id = u.id AND ur.revoked_at IS NULL JOIN roles r ON r.id = ur.role_id AND r.code = 'candidate'
      WHERE u.status = 'active' AND u.id <> $1 AND ${match}`,
    [invitation.broker_id, value],
  );
  const name = await brokerName(invitation.broker_id);
  for (const u of users) {
    await notify(db, u.id, "broker.invitation", "broker.invitation.received.title", "broker.invitation.received.body", {
      params: { name },
      data: { path: "/candidate/brokers", invitation_id: invitation.id },
    });
  }
}

const invitationPending = () => conflict("You already have a pending invitation for this contact.", "invitation_pending");

export async function createInvitation(
  brokerId: string,
  input: { channel: ContactChannel; contact: string; client_label: string; message: string },
  request: FastifyRequest,
): Promise<BrokerInvitationRow> {
  await requireFeature("broker_invitations");
  await throttle(brokerId);
  const plan = await requirePlan(brokerId);
  const value = await normalizeContact(input.channel, input.contact);
  const broker = await contactUser(brokerId);
  const own = input.channel === "phone" ? broker.phone : (broker.email ?? "").toLowerCase();
  if (value === own) throw new AppError("You cannot invite yourself.", "cannot_invite_self");
  const today = (await one<{ n: number }>(pool, "SELECT count(*)::int AS n FROM broker_invitations WHERE broker_id = $1 AND created_at >= now() - interval '1 day'", [brokerId]))!.n;
  if (today >= (await getSetting("broker.invitations_per_day"))) throw rateLimited("You have sent too many invitations today. Try again tomorrow.", "invitation_limit");
  await expireInvitations();
  const digest = contactHash(input.channel, value);
  if (await one(pool, "SELECT 1 FROM broker_invitations WHERE broker_id = $1 AND contact_hash = $2 AND status = 'pending'", [brokerId, digest])) throw invitationPending();
  if (await linkedContact(brokerId, input.channel, digest)) throw conflict("This person is already your client.", "already_linked");
  const token = newToken();
  let invitation: BrokerInvitationRow;
  try {
    invitation = await transaction(async (db) => {
      await query(db, "SELECT 1 FROM broker_profiles WHERE user_id = $1 FOR UPDATE", [brokerId]); // serialise capacity checks
      const used = (await one<{ n: number }>(
        db,
        `SELECT (SELECT count(*) FROM broker_clients WHERE broker_id = $1 AND status = 'active')
              + (SELECT count(*) FROM broker_invitations WHERE broker_id = $1 AND status = 'pending' AND expires_at > now()) AS n`,
        [brokerId],
      ))!.n;
      checkLimit(plan, "max_clients", Number(used));
      const row = (await one<BrokerInvitationRow>(
        db,
        `INSERT INTO broker_invitations (id, created_at, updated_at, client_label, channel, contact_hash, contact_masked, token_hash, message, status,
           expires_at, last_sent_at, resend_count, responded_at, broker_id, responded_by_id)
         VALUES ($1, now(), now(), $2, $3, $4, $5, $6, $7, 'pending', now() + make_interval(days => $8), now(), 0, NULL, $9, NULL)
         RETURNING ${BROKER_INVITATION_COLUMNS}`,
        [
          randomUUID(),
          input.client_label.trim(),
          input.channel,
          digest,
          maskContact(input.channel, value),
          tokenHash(token),
          input.message.trim(),
          await getSetting("broker.invitation_expiry_days"),
          brokerId,
        ],
      ))!;
      await audit(db, "broker.invitation.created", { actorId: brokerId, actorRole: ROLE, targetType: T.invitation, targetId: row.id }, request);
      await notifyMatchingCandidate(db, row, value);
      return row;
    });
  } catch (error) {
    if ((error as { code?: string }).code === "23505") throw invitationPending();
    throw error;
  }
  invitation.delivered = await deliverInvitation(invitation, value, token, request);
  return invitation;
}

async function linkedContact(brokerId: string, channel: string, digest: string): Promise<boolean> {
  const owners = await query<{ phone: string | null; email: string }>(
    pool,
    `SELECT u.phone, u.email FROM broker_clients c JOIN candidate_profiles p ON p.id = c.candidate_profile_id JOIN users u ON u.id = p.owner_user_id
      WHERE c.broker_id = $1 AND c.status = 'active'`,
    [brokerId],
  );
  return owners.some((o) => {
    const value = channel === "phone" ? o.phone : (o.email ?? "").toLowerCase();
    return Boolean(value) && contactHash(channel, value!) === digest;
  });
}

export async function resendInvitation(user: Parameters<typeof requireApprovedBroker>[0], invitationId: string, contact: string, request: FastifyRequest): Promise<BrokerInvitationRow> {
  await requireApprovedBroker(user);
  await throttle(user!.id);
  await expireInvitations();
  const invitation = (await one<BrokerInvitationRow>(pool, `SELECT ${BROKER_INVITATION_COLUMNS} FROM broker_invitations WHERE id = $1`, [invitationId]))!;
  if (invitation.status !== "pending") throw new AppError("Only a pending invitation can be resent.", "invalid_state");
  const value = await normalizeContact(invitation.channel, contact);
  if (contactHash(invitation.channel, value) !== invitation.contact_hash) throw new AppError("Enter the same contact the invitation was sent to.", "contact_mismatch");
  if (invitation.resend_count >= (await getSetting("broker.invitation_max_resends"))) throw rateLimited("This invitation cannot be resent again.", "resend_limit");
  const waitMs = invitation.last_sent_at.getTime() + (await getSetting("broker.invitation_resend_cooldown_minutes")) * 60_000 - Date.now();
  if (waitMs > 0) throw rateLimited("Please wait before resending.", "resend_cooldown");
  const token = newToken();
  const updated = await transaction(async (db) => {
    const row = (await one<BrokerInvitationRow>(
      db,
      `UPDATE broker_invitations SET token_hash = $2, last_sent_at = now(), resend_count = resend_count + 1, expires_at = now() + make_interval(days => $3), updated_at = now()
        WHERE id = $1 RETURNING ${BROKER_INVITATION_COLUMNS}`,
      [invitation.id, tokenHash(token), await getSetting("broker.invitation_expiry_days")],
    ))!;
    await audit(db, "broker.invitation.resent", { actorId: invitation.broker_id, actorRole: ROLE, targetType: T.invitation, targetId: row.id }, request);
    return row;
  });
  updated.delivered = await deliverInvitation(updated, value, token, request);
  return updated;
}

export async function revokeInvitation(invitationId: string, brokerId: string, request: FastifyRequest): Promise<BrokerInvitationRow> {
  await expireInvitations();
  return transaction(async (db) => {
    const row = await one<BrokerInvitationRow>(
      db,
      `UPDATE broker_invitations SET status = 'revoked', responded_at = now(), updated_at = now() WHERE id = $1 AND status = 'pending' RETURNING ${BROKER_INVITATION_COLUMNS}`,
      [invitationId],
    );
    if (!row) throw new AppError("Only a pending invitation can be revoked.", "invalid_state");
    await audit(db, "broker.invitation.revoked", { actorId: brokerId, actorRole: ROLE, targetType: T.invitation, targetId: row.id }, request);
    return row;
  });
}

// ------------------------------------------------------------------ invitations (candidate side)

const CANDIDATE_INVITATION_SELECT = `SELECT ${BROKER_INVITATION_COLUMNS.split(", ").map((c) => `i.${c}`).join(", ")} FROM broker_invitations i`;

export async function invitationsForCandidate(userId: string): Promise<BrokerInvitationRow[]> {
  await expireInvitations();
  const hashes = userContactHashes(await contactUser(userId));
  const clauses = Object.entries(hashes).map(([channel, digest]) => `(i.channel = '${channel}' AND i.contact_hash = '${digest}')`);
  return query<BrokerInvitationRow>(
    pool,
    `${CANDIDATE_INVITATION_SELECT} JOIN broker_profiles bp ON bp.user_id = i.broker_id AND bp.status = 'approved'
      WHERE (${clauses.join(" OR ")}) AND i.status = 'pending' AND i.broker_id <> $1 ORDER BY i.created_at DESC, i.id`,
    [userId],
  );
}

/** Same 404 for every failure, so tokens and ids cannot be probed. A broker who is no longer approved cannot be accepted. */
export async function resolveInvitation(userId: string, by: { invitationId?: string; token?: string }): Promise<BrokerInvitationRow> {
  await expireInvitations();
  const user = await contactUser(userId);
  let invitation: BrokerInvitationRow | undefined;
  let hashes: Partial<Record<ContactChannel, string>>;
  if (by.token) {
    invitation = await one<BrokerInvitationRow>(pool, `${CANDIDATE_INVITATION_SELECT} WHERE i.token_hash = $1`, [tokenHash(by.token)]);
    hashes = userContactHashes(user, true);
  } else {
    invitation = by.invitationId ? await one<BrokerInvitationRow>(pool, `${CANDIDATE_INVITATION_SELECT} WHERE i.id = $1`, [by.invitationId]) : undefined;
    hashes = userContactHashes(user);
  }
  if (
    !invitation ||
    invitation.status !== "pending" ||
    invitation.broker_id === userId ||
    hashes[invitation.channel] !== invitation.contact_hash ||
    !(await one(pool, "SELECT 1 FROM broker_profiles WHERE user_id = $1 AND status = 'approved'", [invitation.broker_id]))
  ) {
    throw new AppError(INVALID_INVITATION, "invitation_invalid", 404);
  }
  return invitation;
}

export async function acceptInvitation(userId: string, roles: Set<string>, invitation: BrokerInvitationRow, request: FastifyRequest): Promise<string> {
  if (!roles.has("candidate")) throw forbidden("Only a candidate account can accept a broker invitation.", "not_candidate");
  const profile = await getOrCreateProfile(userId, request.lang);
  if (await one(pool, "SELECT 1 FROM broker_clients WHERE candidate_profile_id = $1 AND broker_id = $2 AND status = 'active'", [profile.id, invitation.broker_id])) {
    throw conflict("This broker is already linked to your profile.", "already_linked");
  }
  const active = (await one<{ n: number }>(pool, "SELECT count(*)::int AS n FROM broker_clients WHERE candidate_profile_id = $1 AND status = 'active'", [profile.id]))!.n;
  if (active >= (await getSetting("broker.max_active_per_candidate"))) throw conflict("You have reached the maximum number of linked brokers.", "broker_limit");
  const plan = await effectivePlan(invitation.broker_id, "broker");
  const clientId = await transaction(async (db) => {
    await query(db, "SELECT 1 FROM broker_profiles WHERE user_id = $1 FOR UPDATE", [invitation.broker_id]);
    const locked = await one<{ status: string; expires_at: Date }>(db, "SELECT status, expires_at FROM broker_invitations WHERE id = $1 FOR UPDATE", [invitation.id]);
    if (!locked || locked.status !== "pending" || locked.expires_at < new Date()) throw new AppError(INVALID_INVITATION, "invitation_invalid", 404);
    const brokerActive = (await one<{ n: number }>(db, "SELECT count(*)::int AS n FROM broker_clients WHERE broker_id = $1 AND status = 'active'", [invitation.broker_id]))!.n;
    if (!plan || (plan.max_clients !== null && brokerActive >= plan.max_clients)) throw conflict("This broker cannot take new clients right now.", "broker_client_limit");
    await query(db, "UPDATE broker_invitations SET status = 'accepted', responded_at = now(), responded_by_id = $2, updated_at = now() WHERE id = $1", [invitation.id, userId]);
    const id = randomUUID();
    try {
      await query(
        db,
        `INSERT INTO broker_clients (id, created_at, updated_at, client_label, status, linked_at, ended_at, broker_id, candidate_profile_id, ended_by_id, invitation_id)
         VALUES ($1, now(), now(), $2, 'active', now(), NULL, $3, $4, NULL, $5)`,
        [id, invitation.client_label, invitation.broker_id, profile.id, invitation.id],
      );
    } catch (error) {
      if ((error as { code?: string }).code === "23505") throw conflict("This broker is already linked to your profile.", "already_linked");
      throw error;
    }
    const client = { id, candidate_profile_id: profile.id };
    // Accepting is consent to the relationship only: no permission scopes.
    await consent(db, client, userId, "granted", ["relationship"], request);
    await audit(db, "broker.link.accepted", { actorId: userId, actorRole: "candidate", targetType: T.client, targetId: id }, request);
    return id;
  });
  await notify(pool, invitation.broker_id, "broker.invitation", "broker.invitation.accepted.title", "broker.invitation.accepted.body", {
    params: { name: invitation.client_label },
    data: { path: `/dashboard/clients/${clientId}` },
  });
  return clientId;
}

export async function declineInvitation(userId: string, invitation: BrokerInvitationRow, request: FastifyRequest): Promise<void> {
  await transaction(async (db) => {
    const row = await one(db, "UPDATE broker_invitations SET status = 'declined', responded_at = now(), responded_by_id = $2, updated_at = now() WHERE id = $1 AND status = 'pending' RETURNING id", [
      invitation.id,
      userId,
    ]);
    if (!row) throw new AppError(INVALID_INVITATION, "invitation_invalid", 404);
    await audit(db, "broker.invitation.declined", { actorId: userId, actorRole: "candidate", targetType: T.invitation, targetId: invitation.id }, request);
  });
  await notify(pool, invitation.broker_id, "broker.invitation", "broker.invitation.declined.title", "broker.invitation.declined.body", {
    params: { name: invitation.client_label },
    data: { path: "/dashboard/invitations" },
  });
}

// ------------------------------------------------------------------ permissions (candidate only)

export type Grants = Record<string, string[]>;
export interface PermissionChanges {
  granted: string[];
  revoked: string[];
  modified: string[];
}

function validateGrants(grants: Grants): Record<BrokerScope, string[]> {
  const clean = {} as Record<BrokerScope, string[]>;
  for (const [scope, rawFields] of Object.entries(grants)) {
    if (!(BROKER_SCOPES as readonly string[]).includes(scope)) throw new AppError("Choose a valid permission.", "invalid_scope", 400, { scope });
    const fields = [...new Set(rawFields ?? [])].sort();
    if (scope === "edit_profile") {
      const bad = fields.filter((f) => !(DELEGATE_EDITABLE_SECTIONS as readonly string[]).includes(f));
      if (bad.length) throw new AppError("These details cannot be edited by a broker.", "invalid_fields", 400, { fields: bad });
    } else if (fields.length) {
      throw new AppError("Only profile editing can be limited to sections.", "invalid_fields");
    }
    clean[scope as BrokerScope] = fields;
  }
  for (const scope of Object.keys(clean) as BrokerScope[]) {
    const base = BROKER_SCOPE_REQUIRES[scope];
    if (base && !(base in clean)) throw new AppError("This permission needs another permission first.", "scope_dependency", 400, { scope, requires: base });
  }
  return clean;
}

/** Suggestions the broker saved privately are removed when suggest_matches goes. Shared ones stay with the candidate. */
async function onScopesRevoked(db: Db, clientId: string, revoked: Set<string>): Promise<void> {
  if (revoked.has("suggest_matches")) {
    await query(db, "UPDATE broker_match_suggestions SET status = 'removed', decided_at = now(), updated_at = now() WHERE client_id = $1 AND status = 'saved'", [clientId]);
  }
}

/** Make the active grants equal `grants`. Candidate-only; the broker has no path here. */
export async function setPermissions(candidateUserId: string, client: Client, grants: Grants, request: FastifyRequest): Promise<PermissionChanges> {
  if (client.owner_user_id !== candidateUserId || client.status !== "active") throw forbidden();
  const wanted = validateGrants(grants);
  const result: PermissionChanges = { granted: [], revoked: [], modified: [] };
  await transaction(async (db) => {
    const current = await query<{ id: string; scope: BrokerScope; fields: string[] }>(
      db,
      "SELECT id, scope, fields FROM broker_permissions WHERE client_id = $1 AND revoked_at IS NULL ORDER BY granted_at, id FOR UPDATE",
      [client.id],
    );
    const grant = (scope: BrokerScope) =>
      query(
        db,
        `INSERT INTO broker_permissions (id, created_at, updated_at, scope, fields, granted_at, revoked_at, client_id, granted_by_id, revoked_by_id)
         VALUES ($1, now(), now(), $2, $3, now(), NULL, $4, $5, NULL)`,
        [randomUUID(), scope, JSON.stringify(wanted[scope]), client.id, candidateUserId],
      );
    const revoke = (id: string) => query(db, "UPDATE broker_permissions SET revoked_at = now(), revoked_by_id = $2, updated_at = now() WHERE id = $1", [id, candidateUserId]);
    const have = new Set(current.map((p) => p.scope));
    for (const perm of current) {
      if (!(perm.scope in wanted)) {
        await revoke(perm.id);
        result.revoked.push(perm.scope);
      } else if (JSON.stringify([...(perm.fields ?? [])].sort()) !== JSON.stringify(wanted[perm.scope])) {
        await revoke(perm.id);
        await grant(perm.scope);
        result.modified.push(perm.scope);
      }
    }
    for (const scope of Object.keys(wanted) as BrokerScope[]) {
      if (!have.has(scope)) {
        await grant(scope);
        result.granted.push(scope);
      }
    }
    if (result.granted.length) await consent(db, client, candidateUserId, "granted", [...result.granted].sort(), request);
    if (result.modified.length) {
      await consent(db, client, candidateUserId, "modified", [...result.modified].sort().map((s) => `${s}:${wanted[s as BrokerScope].join(",") || "all"}`), request);
    }
    if (result.revoked.length) {
      await consent(db, client, candidateUserId, "revoked", [...result.revoked].sort(), request);
      await onScopesRevoked(db, client.id, new Set(result.revoked));
    }
    if (result.granted.length + result.revoked.length + result.modified.length) {
      await audit(db, "broker.permissions.changed", { actorId: candidateUserId, actorRole: "candidate", targetType: T.client, targetId: client.id, after: result }, request);
    }
  });
  if (result.granted.length + result.revoked.length + result.modified.length) {
    await notify(pool, client.broker_id, "broker.permissions", "broker.permissions.changed.title", "broker.permissions.changed.body", {
      params: { name: client.client_label },
      data: { path: `/dashboard/clients/${client.id}` },
    });
  }
  return result;
}

export async function revokeScope(candidateUserId: string, client: Client, scope: BrokerScope, request: FastifyRequest): Promise<PermissionChanges> {
  const current = await brokerActiveScopes(pool, client.id);
  if (!current.has(scope)) return { granted: [], revoked: [], modified: [] };
  const remove = new Set<string>([scope, ...Object.entries(BROKER_SCOPE_REQUIRES).filter(([, base]) => base === scope).map(([s]) => s)]);
  const keep: Grants = {};
  for (const [s, perm] of current) if (!remove.has(s)) keep[s] = perm.fields;
  return setPermissions(candidateUserId, client, keep, request);
}

async function endLink(db: Db, client: { id: string; candidate_profile_id: string }, actorId: string, status: string, request: FastifyRequest | null): Promise<void> {
  const scopes = (await query<{ scope: string }>(db, "SELECT scope FROM broker_permissions WHERE client_id = $1 AND revoked_at IS NULL", [client.id])).map((r) => r.scope);
  await query(db, "UPDATE broker_permissions SET revoked_at = now(), revoked_by_id = $2, updated_at = now() WHERE client_id = $1 AND revoked_at IS NULL", [client.id, actorId]);
  await onScopesRevoked(db, client.id, new Set(BROKER_SCOPES));
  await query(db, "UPDATE broker_clients SET status = $2, ended_at = now(), ended_by_id = $3, updated_at = now() WHERE id = $1", [client.id, status, actorId]);
  await consent(db, client, actorId, "revoked", [...scopes.sort(), "relationship"], request);
}

export async function endRelationship(actorId: string, client: Client, byCandidate: boolean, request: FastifyRequest): Promise<void> {
  await transaction(async (db) => {
    const locked = await one<{ status: string }>(db, "SELECT status FROM broker_clients WHERE id = $1 FOR UPDATE", [client.id]);
    if (locked?.status !== "active") throw new AppError("This broker link has already ended.", "invalid_state");
    await endLink(db, client, actorId, byCandidate ? "revoked" : "ended", request);
    await audit(db, byCandidate ? "broker.link.revoked" : "broker.link.ended", { actorId, actorRole: byCandidate ? "candidate" : ROLE, targetType: T.client, targetId: client.id }, request);
  });
  const other = byCandidate ? client.broker_id : client.owner_user_id;
  if (other) {
    await notify(pool, other, "broker.link", "broker.link.ended.title", "broker.link.ended.body", {
      params: { name: byCandidate ? client.client_label : await brokerName(client.broker_id) },
      data: { path: byCandidate ? "/dashboard/clients" : "/candidate/brokers" },
    });
  }
}

// ------------------------------------------------------------------ match suggestions

/** Both candidates' preferences, privacy and blocks: never widened. */
async function checkTarget(profileId: string, targetId: string): Promise<void> {
  const subject = (await subjectById(profileId))!;
  await ensureCanDiscover(subject);
  if (targetId === profileId || !(await isEligible(subject, targetId))) throw unavailable();
}

export async function saveSuggestion(client: Client, brokerId: string, targetId: string, note: string): Promise<string> {
  await throttle(brokerId);
  const plan = await requirePlan(brokerId);
  await checkTarget(client.candidate_profile_id, targetId);
  if (await activeConnection(pool, client.candidate_profile_id, targetId)) throw conflict("Your client is already connected with this member.", "already_connected");
  const code = (await one<{ profile_code: string }>(pool, "SELECT profile_code FROM candidate_profiles WHERE id = $1", [targetId]))!.profile_code;
  return transaction(async (db) => {
    await query(db, "SELECT 1 FROM broker_profiles WHERE user_id = $1 FOR UPDATE", [brokerId]);
    const used = (await one<{ n: number }>(
      db,
      "SELECT count(*)::int AS n FROM broker_match_suggestions WHERE broker_id = $1 AND created_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'",
      [brokerId],
    ))!.n;
    checkLimit(plan, "monthly_suggestions", used);
    const id = randomUUID();
    try {
      await query(
        db,
        `INSERT INTO broker_match_suggestions (id, created_at, updated_at, note, status, shared_at, decided_at, broker_id, candidate_profile_id, client_id, interest_id, suggested_profile_id)
         VALUES ($1, now(), now(), $2, 'saved', NULL, NULL, $3, $4, $5, NULL, $6)`,
        [id, note.trim(), brokerId, client.candidate_profile_id, client.id, targetId],
      );
    } catch (error) {
      if ((error as { code?: string }).code === "23505") throw conflict("This profile is already in your suggestions.", "already_suggested");
      throw error;
    }
    await recordActivity(db, client, brokerId, "match.saved", { type: "brokermatchsuggestion", id }, { profile_code: code });
    return id;
  });
}

interface SuggestionState {
  id: string;
  status: string;
  broker_id: string;
  client_id: string;
  candidate_profile_id: string;
  suggested_profile_id: string;
}

async function suggestionState(id: string): Promise<SuggestionState> {
  return (await one<SuggestionState>(pool, "SELECT id, status, broker_id, client_id, candidate_profile_id, suggested_profile_id FROM broker_match_suggestions WHERE id = $1", [id]))!;
}

export async function shareSuggestion(client: Client, suggestionId: string, brokerId: string): Promise<void> {
  const s = await suggestionState(suggestionId);
  if (s.broker_id !== brokerId) throw forbidden();
  if (s.status !== "saved") throw new AppError("Only a saved suggestion can be shared.", "invalid_state");
  const subject = (await subjectById(s.candidate_profile_id))!;
  if (!(await isEligible(subject, s.suggested_profile_id))) {
    await query(pool, "UPDATE broker_match_suggestions SET status = 'unavailable', decided_at = now(), updated_at = now() WHERE id = $1", [s.id]);
    throw unavailable();
  }
  const code = (await one<{ profile_code: string }>(pool, "SELECT profile_code FROM candidate_profiles WHERE id = $1", [s.suggested_profile_id]))!.profile_code;
  await transaction(async (db) => {
    await query(db, "UPDATE broker_match_suggestions SET status = 'shared', shared_at = now(), updated_at = now() WHERE id = $1", [s.id]);
    await recordActivity(db, client, brokerId, "match.shared", { type: "brokermatchsuggestion", id: s.id }, { profile_code: code });
  });
  if (client.owner_user_id) {
    await notify(pool, client.owner_user_id, "broker.match", "broker.match.shared.title", "broker.match.shared.body", {
      params: { name: await brokerName(brokerId) },
      data: { path: "/candidate/brokers", suggestion_id: s.id },
    });
  }
}

export async function removeSuggestion(client: Client, suggestionId: string, brokerId: string): Promise<void> {
  const s = await suggestionState(suggestionId);
  if (s.broker_id !== brokerId) throw forbidden();
  if (!["saved", "shared"].includes(s.status)) throw new AppError("This suggestion can no longer be removed.", "invalid_state");
  await transaction(async (db) => {
    await query(db, "UPDATE broker_match_suggestions SET status = 'removed', decided_at = now(), updated_at = now() WHERE id = $1", [s.id]);
    await recordActivity(db, client, brokerId, "match.removed", { type: "brokermatchsuggestion", id: s.id });
  });
}

/** Candidate decision. Approving sends an interest from the candidate, not the broker. */
export async function decideSuggestion(candidateUserId: string, suggestionId: string, approve: boolean, request: FastifyRequest): Promise<void> {
  const s = await suggestionState(suggestionId);
  const owner = (await one<{ owner_user_id: string | null }>(pool, "SELECT owner_user_id FROM candidate_profiles WHERE id = $1", [s.candidate_profile_id]))!.owner_user_id;
  if (owner !== candidateUserId) throw forbidden();
  if (s.status !== "shared") throw new AppError("This suggestion has already been decided.", "invalid_state");
  let interestId: string | null = null;
  if (approve) {
    try {
      const subject = (await subjectById(s.candidate_profile_id))!;
      interestId = (await sendInterest(subject, s.suggested_profile_id, candidateUserId, request, { source: "broker_suggestion" })).id;
    } catch (error) {
      if (error instanceof AppError && error.status === 404) {
        await query(pool, "UPDATE broker_match_suggestions SET status = 'unavailable', decided_at = now(), updated_at = now() WHERE id = $1", [s.id]);
      }
      throw error;
    }
  }
  await transaction(async (db) => {
    await query(db, "UPDATE broker_match_suggestions SET status = $2, interest_id = COALESCE($3, interest_id), decided_at = now(), updated_at = now() WHERE id = $1", [
      s.id,
      approve ? "approved" : "dismissed",
      interestId,
    ]);
    await audit(
      db,
      approve ? "broker.match_suggestion.approved" : "broker.match_suggestion.dismissed",
      { actorId: candidateUserId, actorRole: "candidate", targetType: T.suggestion, targetId: s.id },
      request,
    );
  });
  const label = (await one<{ client_label: string }>(pool, "SELECT client_label FROM broker_clients WHERE id = $1", [s.client_id]))!.client_label;
  await notify(pool, s.broker_id, "broker.match", "broker.match.decided.title", approve ? "broker.match.approved.body" : "broker.match.dismissed.body", {
    params: { name: label },
    data: { path: `/dashboard/clients/${s.client_id}` },
  });
}

// ------------------------------------------------------------------ broker-submitted interest

/**
 * Needs the candidate's explicit send_interest grant (checked by the caller). Recorded as
 * broker-submitted with the broker as initiator. Only the receiving candidate can answer it.
 */
export async function submitInterest(client: Client, brokerId: string, targetId: string, request: FastifyRequest): Promise<InterestRow> {
  await throttle(brokerId);
  await requirePlan(brokerId);
  await checkTarget(client.candidate_profile_id, targetId);
  const subject = (await subjectById(client.candidate_profile_id))!;
  const interest = await sendInterest(subject, targetId, brokerId, request, { source: "broker_submitted", actorRole: ROLE });
  const code = (await one<{ profile_code: string }>(pool, "SELECT profile_code FROM candidate_profiles WHERE id = $1", [targetId]))!.profile_code;
  await recordActivity(pool, client, brokerId, "interest.submitted", { type: "interestrequest", id: interest.id }, { profile_code: code });
  if (client.owner_user_id) {
    await notify(pool, client.owner_user_id, "broker.interest", "broker.interest.submitted.title", "broker.interest.submitted.body", {
      params: { name: await brokerName(brokerId) },
      data: { path: "/candidate/interests", interest_id: interest.id },
    });
  }
  return interest;
}

// ------------------------------------------------------------------ reports

export const REPORT_REASONS = ["misrepresentation", "harassment", "privacy", "payment_demand", "unauthorised_action", "other"] as const;

/** A candidate may report a broker who invited them or is or was linked to them. */
export async function reportBroker(reporterId: string, brokerId: string, reason: string, details: string, request: FastifyRequest): Promise<{ id: string; status: string }> {
  const profile = await one<{ id: string }>(pool, "SELECT id FROM candidate_profiles WHERE owner_user_id = $1", [reporterId]);
  const client = profile
    ? await one<{ id: string }>(pool, "SELECT id FROM broker_clients WHERE broker_id = $1 AND candidate_profile_id = $2 ORDER BY linked_at DESC LIMIT 1", [brokerId, profile.id])
    : undefined;
  const hashes = userContactHashes(await contactUser(reporterId));
  let invited = false;
  for (const [channel, digest] of Object.entries(hashes)) {
    if (await one(pool, "SELECT 1 FROM broker_invitations WHERE broker_id = $1 AND channel = $2 AND contact_hash = $3", [brokerId, channel, digest])) invited = true;
  }
  if (!client && !invited) throw new AppError("You can only report a broker you have dealt with.", "report_not_allowed", 404);
  if (!(REPORT_REASONS as readonly string[]).includes(reason)) throw new AppError("Choose a reason.", "invalid_reason");
  const today = (await one<{ n: number }>(pool, "SELECT count(*)::int AS n FROM broker_reports WHERE reporter_id = $1 AND created_at >= now() - interval '1 day'", [reporterId]))!.n;
  if (today >= 5) throw rateLimited("You have sent too many reports today.", "report_limit");
  const id = randomUUID();
  await transaction(async (db) => {
    await query(
      db,
      `INSERT INTO broker_reports (id, created_at, updated_at, reason, details, status, admin_note, resolved_at, broker_id, client_id, reporter_id, resolved_by_id)
       VALUES ($1, now(), now(), $2, $3, 'open', '', NULL, $4, $5, $6, NULL)`,
      [id, reason, (details ?? "").trim().slice(0, 1000), brokerId, client?.id ?? null, reporterId],
    );
    await audit(db, "broker.reported", { actorId: reporterId, actorRole: "candidate", targetType: T.report, targetId: id }, request);
  });
  return { id, status: "open" };
}
