/**
 * Guardian invitations, relationships, consent-based permissions, profile assistance, match
 * suggestions and family coordination (port of backend/guardians/services.py).
 *
 * Invariants:
 * - No automatic linking. A link is created only by `acceptInvitation`, called by the signed-in
 *   candidate whose verified mobile number (or, with the emailed link, account email) matches.
 * - Accepting grants zero scopes. Permission changes are candidate-only and each writes an
 *   immutable consent record, an audit entry and a guardian notification.
 * - Guardians never decide: suggestions and prepared interests wait for the candidate.
 */
import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";

import type { FastifyRequest } from "fastify";

import { tryNormalizePhone } from "../auth/phone.js";
import { DELEGATE_EDITABLE_SECTIONS } from "../candidates/fields.js";
import { getOrCreateProfile } from "../candidates/profiles.js";
import { config } from "../config.js";
import { audit } from "../core/audit.js";
import { AppError, conflict, forbidden, rateLimited } from "../core/errors.js";
import { requireFeature } from "../core/features.js";
import type { Language } from "../core/i18n.js";
import { getSetting } from "../core/settings.js";
import { one, pool, query, transaction, type Db } from "../db/pool.js";
import { ensureCanDiscover, isEligible, subjectById } from "../matchmaking/eligibility.js";
import { activeConnection, sendInterest, type InterestRow } from "../matchmaking/interests.js";
import { unavailable } from "../matchmaking/services.js";
import { notify } from "../notifications/notify.js";
import { sendEmail, sendSms } from "../notifications/providers.js";
import { render } from "../notifications/templates.js";
import { activeScopes, SCOPE_REQUIRES, SCOPES, type Relationship, type Scope } from "./access.js";

const INVALID_INVITATION = "This invitation is not valid or has expired.";
export const RELATIONSHIP_TYPES = ["father", "mother", "legal_guardian", "other"] as const;
export const CHANNELS = ["phone", "email"] as const;
export type ContactChannel = (typeof CHANNELS)[number];

// ------------------------------------------------------------------ helpers

/** Keyed hash of a contact (same key derivation as Django, so existing invitations still match). */
export function contactHash(channel: string, value: string): string {
  const key = createHash("sha256").update(`guardian-invite|${config.signingKey}`).digest();
  return createHmac("sha256", key).update(`${channel}|${value}`).digest("hex");
}

export const tokenHash = (token: string) => createHash("sha256").update(token).digest("hex");
export const newToken = () => randomBytes(32).toString("base64url");

export function maskContact(channel: string, value: string): string {
  if (channel === "email") {
    const at = value.indexOf("@");
    const [local, domain] = at < 0 ? [value, ""] : [value.slice(0, at), value.slice(at + 1)];
    return `${local.slice(0, 1)}•••@${domain}`;
  }
  return `${value.slice(0, 5)}•••••${value.slice(-2)}`;
}

export async function normalizeContact(channel: string, raw: string): Promise<string> {
  const value = (raw ?? "").trim();
  if (channel === "phone") {
    const phone = await tryNormalizePhone(value);
    if (!phone) throw new AppError("Enter a valid mobile number.", "invalid_phone");
    return phone;
  }
  if (channel === "email") {
    const email = value.toLowerCase();
    const at = email.indexOf("@");
    const local = at < 0 ? "" : email.slice(0, at);
    const domain = at < 0 ? "" : email.slice(at + 1);
    if (!(at >= 0 && local && domain.includes(".") && email.length <= 254)) throw new AppError("Enter a valid email address.", "invalid_email");
    return email;
  }
  throw new AppError("Choose mobile number or email.", "invalid_channel");
}

export interface ContactUser {
  id: string;
  phone: string | null;
  email: string;
  email_verified_at: Date | null;
  full_name: string;
  preferred_language: string;
}

export async function contactUser(userId: string): Promise<ContactUser> {
  return (await one<ContactUser>(pool, "SELECT id, phone, email, email_verified_at, full_name, preferred_language FROM users WHERE id = $1", [userId]))!;
}

export function userContactHashes(user: ContactUser, includeUnverifiedEmail = false): Partial<Record<ContactChannel, string>> {
  const hashes: Partial<Record<ContactChannel, string>> = {};
  if (user.phone) hashes.phone = contactHash("phone", user.phone);
  if (user.email && (user.email_verified_at || includeUnverifiedEmail)) hashes.email = contactHash("email", user.email.toLowerCase());
  return hashes;
}

export async function recordActivity(
  db: Db,
  rel: Pick<Relationship, "id" | "candidate_profile_id">,
  actorId: string,
  action: string,
  target?: { type: string; id: string },
  details: Record<string, unknown> = {},
): Promise<void> {
  await query(
    db,
    `INSERT INTO guardian_activity (id, created_at, action, target_type, target_id, details, actor_id, candidate_profile_id, relationship_id)
     VALUES ($1, now(), $2, $3, $4, $5, $6, $7, $8)`,
    [randomUUID(), action, target?.type ?? "", target?.id ?? "", JSON.stringify(details), actorId, rel.candidate_profile_id, rel.id],
  );
}

async function consent(db: Db, rel: Pick<Relationship, "id" | "candidate_profile_id">, actorId: string, action: string, scopes: string[], request?: FastifyRequest | null): Promise<void> {
  await query(
    db,
    `INSERT INTO consent_records (id, created_at, candidate_profile_id, grantee_type, grantee_id, action, scopes, policy_version, ip, user_agent, occurred_at, actor_id)
     VALUES ($1, now(), $2, 'guardian', $3, $4, $5, $6, $7, $8, now(), $9)`,
    [
      randomUUID(),
      rel.candidate_profile_id,
      rel.id,
      action,
      JSON.stringify(scopes),
      await getSetting("auth.terms_version"),
      request?.clientIp ?? null,
      String(request?.headers["user-agent"] ?? "").slice(0, 300),
      actorId,
    ],
  );
}

async function deliverInvitation(invitation: { channel: string; guardian_id: string }, contact: string, token: string): Promise<void> {
  const guardian = await contactUser(invitation.guardian_id);
  const lang: Language = guardian.preferred_language === "ml" ? "ml" : "en";
  const link = `${config.portalUrl}/${lang}/family/invitation?token=${token}`;
  const params = { name: guardian.full_name, link };
  const text = render("guardian.invitation.sms", lang, params);
  if (invitation.channel === "email") await sendEmail(contact, render("guardian.invitation.email_subject", lang, params), text);
  else await sendSms(contact, text, "guardian_invitation");
}

/** In-app notice to a registered candidate whose verified contact matches. Nothing is revealed to the guardian. */
async function notifyMatchingCandidate(db: Db, invitationId: string, guardianId: string, guardianName: string, channel: string, value: string): Promise<void> {
  const match = channel === "phone" ? "u.phone = $2" : "lower(u.email) = $2 AND u.email_verified_at IS NOT NULL";
  const users = await query<{ id: string }>(
    db,
    `SELECT DISTINCT u.id FROM users u JOIN user_roles ur ON ur.user_id = u.id AND ur.revoked_at IS NULL JOIN roles r ON r.id = ur.role_id AND r.code = 'candidate'
      WHERE u.status = 'active' AND u.id <> $1 AND ${match}`,
    [guardianId, value],
  );
  for (const u of users) {
    await notify(db, u.id, "guardian.invitation", "guardian.invitation.received.title", "guardian.invitation.received.body", {
      params: { name: guardianName },
      data: { path: "/candidate/family", invitation_id: invitationId },
    });
  }
}

export async function expireInvitations(db: Db = pool): Promise<void> {
  await query(db, "UPDATE guardian_invitations SET status = 'expired', updated_at = now() WHERE status = 'pending' AND expires_at < now()");
}

// ------------------------------------------------------------------ guardian profile

export interface GuardianProfile {
  id: string;
  city: string;
  about: string;
  country_id: string | null;
  user_id: string;
}

export async function guardianProfileOf(userId: string): Promise<GuardianProfile> {
  await query(
    pool,
    "INSERT INTO guardian_profiles (id, created_at, updated_at, city, about, country_id, user_id) VALUES ($1, now(), now(), '', '', NULL, $2) ON CONFLICT (user_id) DO NOTHING",
    [randomUUID(), userId],
  );
  return (await one<GuardianProfile>(pool, "SELECT id, city, about, country_id, user_id FROM guardian_profiles WHERE user_id = $1", [userId]))!;
}

// ------------------------------------------------------------------ invitations (guardian side)

export interface InvitationRow {
  id: string;
  guardian_id: string;
  relationship_type: string;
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
}

export const INVITATION_COLUMNS =
  "id, guardian_id, relationship_type, channel, contact_hash, contact_masked, message, status, created_at, expires_at, last_sent_at, resend_count, responded_at";

const invitationPending = () => conflict("You already have a pending invitation for this contact.", "invitation_pending");

export async function createInvitation(
  guardianId: string,
  input: { channel: ContactChannel; contact: string; relationship_type: string; message: string },
  request: FastifyRequest,
): Promise<InvitationRow> {
  await requireFeature("guardian_invitations");
  const value = await normalizeContact(input.channel, input.contact);
  const guardian = await contactUser(guardianId);
  const own = input.channel === "phone" ? guardian.phone : (guardian.email ?? "").toLowerCase();
  if (value === own) throw new AppError("You cannot invite yourself.", "cannot_invite_self");
  const today = await one<{ n: number }>(pool, "SELECT count(*)::int AS n FROM guardian_invitations WHERE guardian_id = $1 AND created_at >= now() - interval '1 day'", [guardianId]);
  if (today!.n >= (await getSetting("guardian.invitations_per_day"))) {
    throw rateLimited("You have sent too many invitations today. Try again tomorrow.", "invitation_limit");
  }
  await expireInvitations();
  const digest = contactHash(input.channel, value);
  if (await one(pool, "SELECT 1 FROM guardian_invitations WHERE guardian_id = $1 AND contact_hash = $2 AND status = 'pending'", [guardianId, digest])) {
    throw invitationPending();
  }
  if (await linkedContact(guardianId, input.channel, digest)) throw conflict("You are already linked with this candidate.", "already_linked");
  const token = newToken();
  let invitation: InvitationRow;
  try {
    invitation = await transaction(async (db) => {
      const row = (await one<InvitationRow>(
        db,
        `INSERT INTO guardian_invitations (id, created_at, updated_at, relationship_type, channel, contact_hash, contact_masked, token_hash, message, status,
           expires_at, last_sent_at, resend_count, responded_at, guardian_id, responded_by_id)
         VALUES ($1, now(), now(), $2, $3, $4, $5, $6, $7, 'pending', now() + make_interval(days => $8), now(), 0, NULL, $9, NULL)
         RETURNING ${INVITATION_COLUMNS}`,
        [
          randomUUID(),
          input.relationship_type,
          input.channel,
          digest,
          maskContact(input.channel, value),
          tokenHash(token),
          input.message.trim(),
          await getSetting("guardian.invitation_expiry_days"),
          guardianId,
        ],
      ))!;
      await audit(db, "guardian.invitation.created", { actorId: guardianId, actorRole: "guardian", targetType: "guardians.guardianinvitation", targetId: row.id }, request);
      await notifyMatchingCandidate(db, row.id, guardianId, guardian.full_name, input.channel, value);
      return row;
    });
  } catch (error) {
    if ((error as { code?: string }).code === "23505") throw invitationPending();
    throw error;
  }
  await deliverInvitation(invitation, value, token);
  return invitation;
}

async function linkedContact(guardianId: string, channel: string, digest: string): Promise<boolean> {
  const owners = await query<{ phone: string | null; email: string }>(
    pool,
    `SELECT u.phone, u.email FROM candidate_guardians g JOIN candidate_profiles p ON p.id = g.candidate_profile_id JOIN users u ON u.id = p.owner_user_id
      WHERE g.guardian_id = $1 AND g.status = 'active'`,
    [guardianId],
  );
  return owners.some((o) => {
    const value = channel === "phone" ? o.phone : (o.email ?? "").toLowerCase();
    return Boolean(value) && contactHash(channel, value!) === digest;
  });
}

/** The guardian re-enters the contact (never stored in clear); it must match. */
export async function resendInvitation(invitationId: string, contact: string, request: FastifyRequest): Promise<InvitationRow> {
  await expireInvitations();
  const invitation = (await one<InvitationRow>(pool, `SELECT ${INVITATION_COLUMNS} FROM guardian_invitations WHERE id = $1`, [invitationId]))!;
  if (invitation.status !== "pending") throw new AppError("Only a pending invitation can be resent.", "invalid_state");
  const value = await normalizeContact(invitation.channel, contact);
  if (contactHash(invitation.channel, value) !== invitation.contact_hash) throw new AppError("This does not match the invited contact.", "contact_mismatch");
  if (invitation.resend_count >= (await getSetting("guardian.invitation_max_resends"))) throw rateLimited("This invitation cannot be resent again.", "resend_limit");
  const waitMs = invitation.last_sent_at.getTime() + (await getSetting("guardian.invitation_resend_cooldown_minutes")) * 60_000 - Date.now();
  if (waitMs > 0) throw rateLimited("Please wait before resending.", "resend_cooldown", Math.floor(waitMs / 1000) + 1);
  const token = newToken(); // rotate: the previous link stops working
  const updated = await transaction(async (db) => {
    const row = (await one<InvitationRow>(
      db,
      `UPDATE guardian_invitations SET token_hash = $2, resend_count = resend_count + 1, last_sent_at = now(), updated_at = now()
        WHERE id = $1 RETURNING ${INVITATION_COLUMNS}`,
      [invitation.id, tokenHash(token)],
    ))!;
    await audit(db, "guardian.invitation.resent", { actorId: invitation.guardian_id, actorRole: "guardian", targetType: "guardians.guardianinvitation", targetId: row.id }, request);
    return row;
  });
  await deliverInvitation(updated, value, token);
  return updated;
}

export async function cancelInvitation(invitation: InvitationRow, request: FastifyRequest): Promise<InvitationRow> {
  return transaction(async (db) => {
    const row = await one<InvitationRow>(
      db,
      `UPDATE guardian_invitations SET status = 'cancelled', updated_at = now() WHERE id = $1 AND status = 'pending' RETURNING ${INVITATION_COLUMNS}`,
      [invitation.id],
    );
    if (!row) throw new AppError("Only a pending invitation can be cancelled.", "invalid_state");
    await audit(db, "guardian.invitation.cancelled", { actorId: invitation.guardian_id, actorRole: "guardian", targetType: "guardians.guardianinvitation", targetId: row.id }, request);
    return row;
  });
}

// ------------------------------------------------------------------ invitations (candidate side)

export interface CandidateInvitation extends InvitationRow {
  guardian_name: string;
}

const CANDIDATE_INVITATION_SELECT = `SELECT ${INVITATION_COLUMNS.split(", ").map((c) => `i.${c}`).join(", ")}, gu.full_name AS guardian_name
  FROM guardian_invitations i JOIN users gu ON gu.id = i.guardian_id`;

export async function invitationsForCandidate(userId: string): Promise<CandidateInvitation[]> {
  await expireInvitations();
  const hashes = userContactHashes(await contactUser(userId));
  const clauses = Object.entries(hashes).map(([channel, digest]) => `(i.channel = '${channel}' AND i.contact_hash = '${digest}')`);
  return query<CandidateInvitation>(pool, `${CANDIDATE_INVITATION_SELECT} WHERE (${clauses.join(" OR ")}) AND i.status = 'pending' AND i.guardian_id <> $1 ORDER BY i.created_at DESC, i.id`, [userId]);
}

/**
 * Find a pending invitation addressed to the user. With the secret token, the account email may
 * be unverified (holding the emailed token proves control of the address). Every failure gives
 * the same 404 so tokens and ids cannot be probed.
 */
export async function resolveInvitation(userId: string, by: { invitationId?: string; token?: string }): Promise<CandidateInvitation> {
  await expireInvitations();
  const user = await contactUser(userId);
  let invitation: CandidateInvitation | undefined;
  let hashes: Partial<Record<ContactChannel, string>>;
  if (by.token) {
    invitation = await one<CandidateInvitation>(pool, `${CANDIDATE_INVITATION_SELECT} WHERE i.token_hash = $1`, [tokenHash(by.token)]);
    hashes = userContactHashes(user, true);
  } else {
    invitation = by.invitationId ? await one<CandidateInvitation>(pool, `${CANDIDATE_INVITATION_SELECT} WHERE i.id = $1`, [by.invitationId]) : undefined;
    hashes = userContactHashes(user);
  }
  if (!invitation || invitation.status !== "pending" || invitation.guardian_id === userId || hashes[invitation.channel] !== invitation.contact_hash) {
    throw new AppError(INVALID_INVITATION, "invitation_invalid", 404);
  }
  return invitation;
}

export async function acceptInvitation(userId: string, roles: Set<string>, invitation: CandidateInvitation, request: FastifyRequest): Promise<string> {
  if (!roles.has("candidate")) throw forbidden("Only a candidate account can accept a family invitation.", "not_candidate");
  const profile = await getOrCreateProfile(userId, request.lang);
  if (await one(pool, "SELECT 1 FROM candidate_guardians WHERE candidate_profile_id = $1 AND guardian_id = $2 AND status = 'active'", [profile.id, invitation.guardian_id])) {
    throw conflict("This family member is already linked to your profile.", "already_linked");
  }
  const active = await one<{ n: number }>(pool, "SELECT count(*)::int AS n FROM candidate_guardians WHERE candidate_profile_id = $1 AND status = 'active'", [profile.id]);
  if (active!.n >= (await getSetting("guardian.max_active_per_candidate"))) {
    throw conflict("You have reached the maximum number of linked family members.", "guardian_limit");
  }
  const relId = await transaction(async (db) => {
    const locked = await one(db, "SELECT 1 FROM guardian_invitations WHERE id = $1 AND status = 'pending' FOR UPDATE", [invitation.id]);
    if (!locked) throw new AppError(INVALID_INVITATION, "invitation_invalid", 404);
    await query(db, "UPDATE guardian_invitations SET status = 'accepted', responded_at = now(), responded_by_id = $2, updated_at = now() WHERE id = $1", [invitation.id, userId]);
    const id = randomUUID();
    try {
      await query(
        db,
        `INSERT INTO candidate_guardians (id, created_at, updated_at, relationship_type, status, linked_at, ended_at, candidate_profile_id, ended_by_id, guardian_id, invitation_id)
         VALUES ($1, now(), now(), $2, 'active', now(), NULL, $3, NULL, $4, $5)`,
        [id, invitation.relationship_type, profile.id, invitation.guardian_id, invitation.id],
      );
    } catch (error) {
      if ((error as { code?: string }).code === "23505") throw conflict("This family member is already linked to your profile.", "already_linked");
      throw error;
    }
    const rel = { id, candidate_profile_id: profile.id };
    // Linking is consent to the relationship only: no permission scopes.
    await consent(db, rel, userId, "granted", ["relationship"], request);
    await audit(db, "guardian.link.accepted", { actorId: userId, actorRole: "candidate", targetType: "guardians.candidateguardian", targetId: id }, request);
    return id;
  });
  const owner = await contactUser(userId);
  await notify(pool, invitation.guardian_id, "guardian.invitation", "guardian.invitation.accepted.title", "guardian.invitation.accepted.body", {
    params: { name: profile.display_name || owner.full_name },
    data: { path: `/guardian/candidates/${relId}` },
  });
  return relId;
}

export async function rejectInvitation(userId: string, invitation: CandidateInvitation, request: FastifyRequest): Promise<void> {
  await transaction(async (db) => {
    const row = await one(db, "UPDATE guardian_invitations SET status = 'rejected', responded_at = now(), responded_by_id = $2, updated_at = now() WHERE id = $1 AND status = 'pending' RETURNING id", [
      invitation.id,
      userId,
    ]);
    if (!row) throw new AppError(INVALID_INVITATION, "invitation_invalid", 404);
    await audit(db, "guardian.invitation.rejected", { actorId: userId, actorRole: "candidate", targetType: "guardians.guardianinvitation", targetId: invitation.id }, request);
  });
  await notify(pool, invitation.guardian_id, "guardian.invitation", "guardian.invitation.declined.title", "guardian.invitation.declined.body", {
    data: { path: "/guardian/invitations" },
  });
}

// ------------------------------------------------------------------ permissions (candidate only)

export type Grants = Record<string, string[]>;
export interface PermissionChanges {
  granted: string[];
  revoked: string[];
  modified: string[];
}

function validateGrants(grants: Grants): Record<Scope, string[]> {
  const clean = {} as Record<Scope, string[]>;
  for (const [scope, rawFields] of Object.entries(grants)) {
    if (!(SCOPES as readonly string[]).includes(scope)) throw new AppError("Choose a valid permission.", "invalid_scope", 400, { scope });
    const fields = [...new Set(rawFields ?? [])].sort();
    if (scope === "edit_profile") {
      const bad = fields.filter((f) => !(DELEGATE_EDITABLE_SECTIONS as readonly string[]).includes(f));
      if (bad.length) throw new AppError("These details cannot be edited by family members.", "invalid_fields", 400, { fields: bad });
    } else if (fields.length) {
      throw new AppError("Only profile editing can be limited to sections.", "invalid_fields");
    }
    clean[scope as Scope] = fields;
  }
  for (const scope of Object.keys(clean) as Scope[]) {
    const base = SCOPE_REQUIRES[scope];
    if (base && !(base in clean)) throw new AppError("This permission needs another permission first.", "scope_dependency", 400, { scope, requires: base });
  }
  return clean;
}

/** Withdraw pending work that depended on a revoked scope. */
async function onScopesRevoked(db: Db, rel: Relationship, revoked: Set<string>): Promise<void> {
  if (revoked.has("suggest_matches")) {
    await query(db, "UPDATE guardian_match_suggestions SET status = 'withdrawn', updated_at = now() WHERE relationship_id = $1 AND status = 'pending'", [rel.id]);
  }
  if (revoked.has("view_profile") || revoked.has("edit_profile")) {
    await query(db, "UPDATE profile_change_suggestions SET status = 'withdrawn', updated_at = now() WHERE relationship_id = $1 AND status = 'pending' AND area = 'profile'", [rel.id]);
  }
  if (revoked.has("manage_preferences")) {
    await query(db, "UPDATE profile_change_suggestions SET status = 'withdrawn', updated_at = now() WHERE relationship_id = $1 AND status = 'pending' AND area = 'preferences'", [rel.id]);
  }
  if (revoked.has("send_interest")) {
    await query(
      db,
      "UPDATE interest_requests SET status = 'discarded', updated_at = now() WHERE from_profile_id = $1 AND initiated_by_id = $2 AND status = 'awaiting_candidate'",
      [rel.candidate_profile_id, rel.guardian_id],
    );
  }
}

/** Make the active grants equal `grants`. Only the candidate who owns the profile may call this. */
export async function setPermissions(candidateUserId: string, rel: Relationship, grants: Grants, request: FastifyRequest): Promise<PermissionChanges> {
  if (rel.owner_user_id !== candidateUserId || rel.status !== "active") throw forbidden();
  const wanted = validateGrants(grants);
  const result: PermissionChanges = { granted: [], revoked: [], modified: [] };
  await transaction(async (db) => {
    const current = await query<{ id: string; scope: Scope; fields: string[] }>(
      db,
      "SELECT id, scope, fields FROM guardian_permissions WHERE relationship_id = $1 AND revoked_at IS NULL ORDER BY granted_at, id FOR UPDATE",
      [rel.id],
    );
    const grant = (scope: Scope) =>
      query(
        db,
        `INSERT INTO guardian_permissions (id, created_at, updated_at, scope, fields, granted_at, revoked_at, granted_by_id, relationship_id, revoked_by_id)
         VALUES ($1, now(), now(), $2, $3, now(), NULL, $4, $5, NULL)`,
        [randomUUID(), scope, JSON.stringify(wanted[scope]), candidateUserId, rel.id],
      );
    const revoke = (id: string) => query(db, "UPDATE guardian_permissions SET revoked_at = now(), revoked_by_id = $2, updated_at = now() WHERE id = $1", [id, candidateUserId]);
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
    for (const scope of Object.keys(wanted) as Scope[]) {
      if (!have.has(scope)) {
        await grant(scope);
        result.granted.push(scope);
      }
    }
    if (result.granted.length) await consent(db, rel, candidateUserId, "granted", [...result.granted].sort(), request);
    if (result.modified.length) {
      await consent(db, rel, candidateUserId, "modified", [...result.modified].sort().map((s) => `${s}:${wanted[s as Scope].join(",") || "all"}`), request);
    }
    if (result.revoked.length) {
      await consent(db, rel, candidateUserId, "revoked", [...result.revoked].sort(), request);
      await onScopesRevoked(db, rel, new Set(result.revoked));
    }
    if (result.granted.length + result.revoked.length + result.modified.length) {
      await audit(db, "guardian.permissions.changed", { actorId: candidateUserId, actorRole: "candidate", targetType: "guardians.candidateguardian", targetId: rel.id, after: result }, request);
    }
  });
  if (result.granted.length + result.revoked.length + result.modified.length) {
    await notify(pool, rel.guardian_id, "guardian.permissions", "guardian.permissions.changed.title", "guardian.permissions.changed.body", {
      params: { name: rel.display_name },
      data: { path: `/guardian/candidates/${rel.id}` },
    });
  }
  return result;
}

export async function revokeScope(candidateUserId: string, rel: Relationship, scope: Scope, request: FastifyRequest): Promise<PermissionChanges> {
  const current = await activeScopes(pool, rel.id);
  if (!current.has(scope)) return { granted: [], revoked: [], modified: [] };
  const remove = new Set<string>([scope, ...Object.entries(SCOPE_REQUIRES).filter(([, base]) => base === scope).map(([s]) => s)]);
  const keep: Grants = {};
  for (const [s, perm] of current) if (!remove.has(s)) keep[s] = perm.fields;
  return setPermissions(candidateUserId, rel, keep, request);
}

export async function endRelationship(actorId: string, rel: Relationship, byCandidate: boolean, request: FastifyRequest): Promise<void> {
  await transaction(async (db) => {
    const locked = await one<{ status: string }>(db, "SELECT status FROM candidate_guardians WHERE id = $1 FOR UPDATE", [rel.id]);
    if (locked?.status !== "active") throw new AppError("This family link has already ended.", "invalid_state");
    const scopes = (await query<{ scope: string }>(db, "SELECT scope FROM guardian_permissions WHERE relationship_id = $1 AND revoked_at IS NULL", [rel.id])).map((r) => r.scope);
    await query(db, "UPDATE guardian_permissions SET revoked_at = now(), revoked_by_id = $2, updated_at = now() WHERE relationship_id = $1 AND revoked_at IS NULL", [rel.id, actorId]);
    await onScopesRevoked(db, rel, new Set(SCOPES));
    await query(db, "UPDATE profile_change_suggestions SET status = 'withdrawn', updated_at = now() WHERE relationship_id = $1 AND status = 'pending'", [rel.id]);
    await query(db, "UPDATE candidate_guardians SET status = $2, ended_at = now(), ended_by_id = $3, updated_at = now() WHERE id = $1", [rel.id, byCandidate ? "revoked" : "left", actorId]);
    await consent(db, rel, actorId, "revoked", ["relationship", ...scopes.sort()], request);
    await audit(
      db,
      byCandidate ? "guardian.link.revoked" : "guardian.link.left",
      { actorId, actorRole: byCandidate ? "candidate" : "guardian", targetType: "guardians.candidateguardian", targetId: rel.id },
      request,
    );
  });
  const other = byCandidate ? rel.guardian_id : rel.owner_user_id;
  if (other) {
    const name = byCandidate ? rel.display_name : (await contactUser(actorId)).full_name;
    await notify(pool, other, "guardian.link", "guardian.link.ended.title", "guardian.link.ended.body", {
      params: { name },
      data: { path: byCandidate ? "/guardian" : "/candidate/family" },
    });
  }
}

// ------------------------------------------------------------------ suggestions, match suggestions, interests, notes

export async function fullName(userId: string): Promise<string> {
  return (await contactUser(userId)).full_name;
}

export async function suggestMatch(rel: Relationship, guardianId: string, targetId: string, note: string): Promise<string> {
  const subject = (await subjectById(rel.candidate_profile_id))!;
  await ensureCanDiscover(subject);
  if (!(await isEligible(subject, targetId))) throw unavailable();
  if (await activeConnection(pool, rel.candidate_profile_id, targetId)) throw conflict("The candidate is already connected with this member.", "already_connected");
  if (await one(pool, "SELECT 1 FROM interest_requests WHERE from_profile_id = $1 AND to_profile_id = $2 AND status IN ('awaiting_candidate', 'sent')", [rel.candidate_profile_id, targetId])) {
    throw conflict("An interest to this member is already open.", "interest_exists");
  }
  const id = randomUUID();
  const code = (await one<{ profile_code: string }>(pool, "SELECT profile_code FROM candidate_profiles WHERE id = $1", [targetId]))!.profile_code;
  try {
    await transaction(async (db) => {
      await query(
        db,
        `INSERT INTO guardian_match_suggestions (id, created_at, updated_at, note, status, decided_at, candidate_profile_id, interest_id, relationship_id, suggested_by_id, suggested_profile_id)
         VALUES ($1, now(), now(), $2, 'pending', NULL, $3, NULL, $4, $5, $6)`,
        [id, note, rel.candidate_profile_id, rel.id, guardianId, targetId],
      );
      await recordActivity(db, rel, guardianId, "match.suggested", { type: "guardianmatchsuggestion", id }, { profile_code: code });
    });
  } catch (error) {
    if ((error as { code?: string }).code === "23505") throw conflict("This profile has already been suggested.", "already_suggested");
    throw error;
  }
  if (rel.owner_user_id) {
    await notify(pool, rel.owner_user_id, "guardian.match", "guardian.match.suggested.title", "guardian.match.suggested.body", {
      params: { name: await fullName(guardianId) },
      data: { path: "/candidate/family/suggestions", suggestion_id: id },
    });
  }
  return id;
}

/** Candidate decision. Approving sends an interest from the candidate; the guardian never sends it. */
export async function decideMatchSuggestion(candidateUserId: string, suggestionId: string, approve: boolean, request: FastifyRequest): Promise<void> {
  const s = (await one<{ status: string; candidate_profile_id: string; suggested_profile_id: string; suggested_by_id: string; relationship_id: string }>(
    pool,
    "SELECT status, candidate_profile_id, suggested_profile_id, suggested_by_id, relationship_id FROM guardian_match_suggestions WHERE id = $1",
    [suggestionId],
  ))!;
  if (s.status !== "pending") throw new AppError("This suggestion has already been decided.", "invalid_state");
  let interestId: string | null = null;
  if (approve) {
    try {
      const subject = (await subjectById(s.candidate_profile_id))!;
      interestId = (await sendInterest(subject, s.suggested_profile_id, candidateUserId, request, { source: "guardian_suggestion" })).id;
    } catch (error) {
      if (error instanceof AppError && error.status === 404) {
        await query(pool, "UPDATE guardian_match_suggestions SET status = 'unavailable', decided_at = now(), updated_at = now() WHERE id = $1", [suggestionId]);
      }
      throw error;
    }
  }
  await transaction(async (db) => {
    await query(db, "UPDATE guardian_match_suggestions SET status = $2, interest_id = COALESCE($3, interest_id), decided_at = now(), updated_at = now() WHERE id = $1", [
      suggestionId,
      approve ? "approved" : "dismissed",
      interestId,
    ]);
    await audit(
      db,
      approve ? "guardian.match_suggestion.approved" : "guardian.match_suggestion.dismissed",
      { actorId: candidateUserId, actorRole: "candidate", targetType: "guardians.guardianmatchsuggestion", targetId: suggestionId },
      request,
    );
  });
  const name = (await one<{ display_name: string }>(pool, "SELECT display_name FROM candidate_profiles WHERE id = $1", [s.candidate_profile_id]))!.display_name;
  await notify(pool, s.suggested_by_id, "guardian.match", "guardian.match.decided.title", approve ? "guardian.match.approved.body" : "guardian.match.dismissed.body", {
    params: { name },
    data: { path: `/guardian/candidates/${s.relationship_id}` },
  });
}

export async function prepareInterest(rel: Relationship, guardianId: string, targetId: string, request: FastifyRequest): Promise<InterestRow> {
  const subject = (await subjectById(rel.candidate_profile_id))!;
  const interest = await sendInterest(subject, targetId, guardianId, request, { source: "guardian_prepared", preparedByGuardian: true });
  const code = (await one<{ profile_code: string }>(pool, "SELECT profile_code FROM candidate_profiles WHERE id = $1", [targetId]))!.profile_code;
  await recordActivity(pool, rel, guardianId, "interest.prepared", { type: "interestrequest", id: interest.id }, { profile_code: code });
  if (rel.owner_user_id) {
    await notify(pool, rel.owner_user_id, "guardian.interest", "guardian.interest.prepared.title", "guardian.interest.prepared.body", {
      params: { name: await fullName(guardianId) },
      data: { path: "/candidate/interests", interest_id: interest.id },
    });
  }
  return interest;
}

export async function addFamilyNote(profileId: string, authorId: string, body: string, aboutProfileId: string | null, rel?: Relationship): Promise<string> {
  const text = (body ?? "").trim();
  if (!text) throw new AppError("Write a note first.", "empty_note");
  const id = randomUUID();
  await transaction(async (db) => {
    await query(db, "INSERT INTO family_notes (id, created_at, updated_at, body, about_profile_id, author_id, candidate_profile_id) VALUES ($1, now(), now(), $2, $3, $4, $5)", [
      id,
      text,
      aboutProfileId,
      authorId,
      profileId,
    ]);
    if (rel) await recordActivity(db, rel, authorId, "family.note_added", { type: "familynote", id });
  });
  const recipients = new Set(
    (
      await query<{ guardian_id: string }>(
        pool,
        `SELECT g.guardian_id FROM candidate_guardians g WHERE g.candidate_profile_id = $1 AND g.status = 'active'
            AND EXISTS (SELECT 1 FROM guardian_permissions gp WHERE gp.relationship_id = g.id AND gp.scope = 'coordinate_family' AND gp.revoked_at IS NULL)`,
        [profileId],
      )
    ).map((r) => r.guardian_id),
  );
  const owner = (await one<{ owner_user_id: string | null }>(pool, "SELECT owner_user_id FROM candidate_profiles WHERE id = $1", [profileId]))?.owner_user_id;
  if (owner) recipients.add(owner);
  recipients.delete(authorId);
  const name = await fullName(authorId);
  for (const userId of recipients) {
    await notify(pool, userId, "guardian.family", "guardian.family.note.title", "guardian.family.note.body", { params: { name }, data: { path: "/candidate/family/notes" } });
  }
  return id;
}

export async function connectionCount(profileId: string): Promise<number> {
  return (await one<{ n: number }>(pool, "SELECT count(*)::int AS n FROM match_connections WHERE (profile_a_id = $1 OR profile_b_id = $1) AND status = 'active'", [profileId]))!.n;
}
