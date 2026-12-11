/**
 * Candidate-side family and consent API (/api/v1/candidate/family/...). Port of
 * backend/guardians/candidate_views.py.
 *
 * Only the candidate who owns the profile reaches these routes: every lookup is filtered by the
 * caller's own profile, so another candidate's ids are a 404. Here the candidate accepts or
 * rejects invitations, grants and revokes each permission scope, ends links, decides on
 * suggestions and reads what each guardian did.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";

import { route } from "../app.js";
import { requireRole } from "../auth/permissions.js";
import {
  EditConflict,
  getOrCreateProfile,
  profileById,
  updatePreferences,
  updateProfile,
  validatePreferenceChanges,
  validateProfileChanges,
  type ProfileRow,
} from "../candidates/profiles.js";
import { audit } from "../core/audit.js";
import { AppError, notFound, ValidationError } from "../core/errors.js";
import { paginate } from "../core/pagination.js";
import { isUuid } from "../core/validate.js";
import { one, pool, query, transaction } from "../db/pool.js";
import { relationshipsWhere, SCOPES, type Relationship, type Scope } from "../guardians/access.js";
import {
  acceptInvitation,
  addFamilyNote,
  decideMatchSuggestion,
  endRelationship,
  invitationsForCandidate,
  rejectInvitation,
  resolveInvitation,
  revokeScope,
  setPermissions,
  type CandidateInvitation,
  type Grants,
} from "../guardians/services.js";
import { subjectById } from "../matchmaking/eligibility.js";
import { notify } from "../notifications/notify.js";
import { visibleTarget } from "./discovery.js";
import {
  CHANGE_SUGGESTION_SELECT,
  changeSuggestionData,
  FAMILY_NOTE_SELECT,
  familyNoteData,
  familyNotes,
  MATCH_SUGGESTION_SELECT,
  matchSuggestionRows,
  notePayload,
  permissionRow,
  type ChangeSuggestionRow,
  type FamilyNoteRow,
  type MatchSuggestionRow,
} from "./guardians.js";

// ------------------------------------------------------------------ data shapes

function invitationForCandidate(inv: CandidateInvitation) {
  return {
    id: inv.id,
    guardian_name: inv.guardian_name,
    relationship_type: inv.relationship_type,
    message: inv.message,
    channel: inv.channel,
    created_at: inv.created_at,
    expires_at: inv.expires_at,
  };
}

export async function relationshipForCandidate(rel: Relationship, history = false) {
  const guardian = (await one<{ full_name: string }>(pool, "SELECT full_name FROM users WHERE id = $1", [rel.guardian_id]))!;
  const perms = await query<{ scope: Scope; fields: string[]; granted_at: Date; revoked_at: Date | null }>(
    pool,
    "SELECT scope, fields, granted_at, revoked_at FROM guardian_permissions WHERE relationship_id = $1 ORDER BY granted_at DESC, id",
    [rel.id],
  );
  const data: Record<string, unknown> = {
    id: rel.id,
    guardian: { full_name: guardian.full_name },
    relationship_type: rel.relationship_type,
    status: rel.status,
    linked_at: rel.linked_at,
    ended_at: rel.ended_at,
    scopes: perms
      .filter((p) => p.revoked_at === null)
      .reverse()
      .map(permissionRow),
  };
  if (history) data.permission_history = perms.map(permissionRow);
  return data;
}

// ------------------------------------------------------------------ helpers

async function ownProfile(request: FastifyRequest): Promise<ProfileRow> {
  const user = requireRole(request.user, "candidate");
  return getOrCreateProfile(user.id, request.lang);
}

async function ownRel(request: FastifyRequest): Promise<Relationship> {
  const profile = await ownProfile(request);
  const { relId } = request.params as { relId: string };
  if (!isUuid(relId)) throw notFound();
  const [rel] = await relationshipsWhere("g.id = $1 AND g.candidate_profile_id = $2", [relId, profile.id]);
  if (!rel) throw notFound();
  return rel;
}

async function reloadRel(relId: string): Promise<Relationship> {
  return (await relationshipsWhere("g.id = $1", [relId]))[0]!;
}

export function tokenBody(body: unknown): string {
  const input = (body && typeof body === "object" && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
  const token = input.token ?? "";
  if (typeof token !== "string") throw new ValidationError({ token: ["Not a valid string."] });
  if (token.length > 100) throw new ValidationError({ token: ["Ensure this field has no more than 100 characters."] });
  return token.trim();
}

export function grantsBody(body: unknown, scopes: readonly string[] = SCOPES, maxItems?: number): Grants {
  const input = (body && typeof body === "object" && !Array.isArray(body) ? body : {}) as Record<string, unknown>;
  if (input.grants === undefined) throw new ValidationError({ grants: ["This field is required."] });
  if (!Array.isArray(input.grants)) throw new ValidationError({ grants: { non_field_errors: [`Expected a list of items but got type "${typeof input.grants}".`] } as never });
  if (maxItems !== undefined && input.grants.length > maxItems) throw new ValidationError({ grants: [`Ensure this field has no more than ${maxItems} elements.`] });
  const grants: Grants = {};
  const errors: Record<string, string[]>[] = [];
  let bad = false;
  for (const raw of input.grants) {
    const err: Record<string, string[]> = {};
    const item = (raw && typeof raw === "object" && !Array.isArray(raw) ? raw : null) as Record<string, unknown> | null;
    if (!item) {
      err.non_field_errors = ["Invalid data. Expected a dictionary, but got " + (Array.isArray(raw) ? "list" : typeof raw) + "."];
    } else {
      if (item.scope === undefined) err.scope = ["This field is required."];
      else if (typeof item.scope !== "string" || !scopes.includes(item.scope)) err.scope = [`"${String(item.scope)}" is not a valid choice.`];
      const fields = item.fields ?? [];
      if (!Array.isArray(fields) || fields.some((f) => typeof f !== "string" || f.length > 30)) err.fields = ["Enter a valid list of section names."];
      if (!Object.keys(err).length) grants[item.scope as string] = fields as string[];
    }
    if (Object.keys(err).length) bad = true;
    errors.push(err);
  }
  if (bad) throw new ValidationError({ grants: errors as never });
  return grants;
}

const decisionParams = (request: FastifyRequest) => request.params as { suggestionId: string; decision: string };

// ------------------------------------------------------------------ change suggestions

async function decideChangeSuggestion(userId: string, profile: ProfileRow, suggestionId: string, accept: boolean, request: FastifyRequest): Promise<void> {
  const s = (await one<{ status: string; area: string; changes: Record<string, unknown>; base_version: number; suggested_by_id: string; relationship_id: string }>(
    pool,
    "SELECT status, area, changes, base_version, suggested_by_id, relationship_id FROM profile_change_suggestions WHERE id = $1",
    [suggestionId],
  ))!;
  if (s.status !== "pending") throw new AppError("This suggestion has already been decided.", "invalid_state");
  if (accept) {
    const opts = { actorId: userId, actorRole: "candidate" as const, expectedVersion: s.base_version, suggestionId, request };
    try {
      if (s.area === "profile") {
        const current = (await profileById(pool, profile.id, request.lang))!;
        await updateProfile(profile.id, await validateProfileChanges(s.changes, current), opts);
      } else {
        await updatePreferences(profile.id, await validatePreferenceChanges(s.changes, profile.id), opts);
      }
    } catch (error) {
      if (error instanceof EditConflict) {
        await query(pool, "UPDATE profile_change_suggestions SET status = 'conflict', decided_at = now(), updated_at = now() WHERE id = $1", [suggestionId]);
      }
      throw error;
    }
  }
  await transaction(async (db) => {
    await query(db, "UPDATE profile_change_suggestions SET status = $2, decided_at = now(), updated_at = now() WHERE id = $1", [suggestionId, accept ? "accepted" : "rejected"]);
    await audit(
      db,
      accept ? "guardian.suggestion.accepted" : "guardian.suggestion.rejected",
      { actorId: userId, actorRole: "candidate", targetType: "guardians.profilechangesuggestion", targetId: suggestionId },
      request,
    );
  });
  await notify(pool, s.suggested_by_id, "guardian.suggestion", "guardian.suggestion.decided.title", accept ? "guardian.suggestion.accepted.body" : "guardian.suggestion.rejected.body", {
    params: { name: profile.display_name },
    data: { path: `/guardian/candidates/${s.relationship_id}` },
  });
}

// ------------------------------------------------------------------ routes

export function registerFamily(app: FastifyInstance): void {
  route(app, "GET", "candidate/family/invitations/", "required", async (request) => {
    const user = requireRole(request.user, "candidate");
    return { data: (await invitationsForCandidate(user.id)).map(invitationForCandidate) };
  });

  // Look up an invitation from the secret link token (shows who invited, nothing else).
  route(app, "POST", "candidate/family/invitations/resolve/", "required", async (request) => {
    const user = requireRole(request.user, "candidate");
    const token = tokenBody(request.body);
    return { data: invitationForCandidate(await resolveInvitation(user.id, { token: token || "-" })) };
  });

  route(app, "POST", "candidate/family/invitations/:invitationId/:decision/", "required", async (request) => {
    const user = requireRole(request.user, "candidate");
    const { invitationId, decision } = request.params as { invitationId: string; decision: string };
    if (!isUuid(invitationId) || !["accept", "reject"].includes(decision)) throw notFound();
    const token = tokenBody(request.body);
    const id = invitationId.toLowerCase();
    const inv = await resolveInvitation(user.id, token ? { token } : { invitationId: id });
    if (inv.id !== id) throw notFound();
    if (decision === "accept") {
      const relId = await acceptInvitation(user.id, user.roles, inv, request);
      return { data: await relationshipForCandidate(await reloadRel(relId), true), status: 201 };
    }
    await rejectInvitation(user.id, inv, request);
    return { data: null };
  });

  route(app, "GET", "candidate/family/guardians/", "required", async (request) => {
    const profile = await ownProfile(request);
    const includeEnded = (request.query as Record<string, string | undefined>).include_ended === "1";
    const rels = await relationshipsWhere(
      `g.candidate_profile_id = $1${includeEnded ? "" : " AND g.status = 'active'"}`,
      [profile.id],
      "g.status, g.linked_at DESC, g.id",
    );
    const guardians = [];
    for (const rel of rels) guardians.push(await relationshipForCandidate(rel));
    return { data: { scopes_available: [...SCOPES], guardians } };
  });

  route(app, "GET", "candidate/family/guardians/:relId/", "required", async (request) => {
    return { data: await relationshipForCandidate(await ownRel(request), true) };
  });

  // PUT replaces this guardian's grants with exactly the list sent. Other guardians' grants are untouched.
  route(app, "PUT", "candidate/family/guardians/:relId/permissions/", "required", async (request) => {
    const rel = await ownRel(request);
    const grants = grantsBody(request.body);
    const changes = await setPermissions(request.user!.id, rel, grants, request);
    return { data: { ...(await relationshipForCandidate(await reloadRel(rel.id), true)), changes } };
  });

  route(app, "DELETE", "candidate/family/guardians/:relId/permissions/:scope/", "required", async (request) => {
    const { scope } = request.params as { scope: string };
    if (!(SCOPES as readonly string[]).includes(scope)) throw notFound();
    const rel = await ownRel(request);
    const changes = await revokeScope(request.user!.id, rel, scope as Scope, request);
    return { data: { ...(await relationshipForCandidate(await reloadRel(rel.id), true)), changes } };
  });

  route(app, "POST", "candidate/family/guardians/:relId/revoke/", "required", async (request) => {
    const rel = await ownRel(request);
    await endRelationship(request.user!.id, rel, true, request);
    return { data: await relationshipForCandidate(await reloadRel(rel.id), true) };
  });

  route(app, "GET", "candidate/family/activity/", "required", async (request) => {
    const profile = await ownProfile(request);
    const relId = (request.query as Record<string, string | undefined>).relationship;
    if (relId && !isUuid(relId)) throw new ValidationError({ relationship: ["Must be a valid UUID."] });
    const where = `a.candidate_profile_id = $1${relId ? " AND a.relationship_id = $2" : ""}`;
    const params = relId ? [profile.id, relId] : [profile.id];
    return paginate(
      request,
      async () => (await one<{ n: number }>(pool, `SELECT count(*)::int AS n FROM guardian_activity a WHERE ${where}`, params))!.n,
      async (limit, offset) =>
        query(
          pool,
          `SELECT a.id, u.full_name AS guardian, a.relationship_id, a.action, a.details, a.created_at
             FROM guardian_activity a JOIN users u ON u.id = a.actor_id
            WHERE ${where} ORDER BY a.created_at DESC, a.id LIMIT ${limit} OFFSET ${offset}`,
          params,
        ),
    );
  });

  route(app, "GET", "candidate/family/suggestions/", "required", async (request) => {
    const profile = await ownProfile(request);
    const status = (request.query as Record<string, string | undefined>).status;
    const where = `s.candidate_profile_id = $1${status ? " AND s.status = $2" : ""}`;
    const params = status ? [profile.id, status] : [profile.id];
    return paginate(
      request,
      async () => (await one<{ n: number }>(pool, `SELECT count(*)::int AS n FROM profile_change_suggestions s WHERE ${where}`, params))!.n,
      async (limit, offset) =>
        (await query<ChangeSuggestionRow>(pool, `${CHANGE_SUGGESTION_SELECT} WHERE ${where} ORDER BY s.created_at DESC, s.id LIMIT ${limit} OFFSET ${offset}`, params)).map(changeSuggestionData),
    );
  });

  route(app, "POST", "candidate/family/suggestions/:suggestionId/:decision/", "required", async (request) => {
    const { suggestionId, decision } = decisionParams(request);
    if (!isUuid(suggestionId) || !["accept", "reject"].includes(decision)) throw notFound();
    const profile = await ownProfile(request);
    const id = suggestionId.toLowerCase();
    if (!(await one(pool, "SELECT 1 FROM profile_change_suggestions WHERE id = $1 AND candidate_profile_id = $2", [id, profile.id]))) throw notFound();
    await decideChangeSuggestion(request.user!.id, profile, id, decision === "accept", request);
    return { data: changeSuggestionData((await one<ChangeSuggestionRow>(pool, `${CHANGE_SUGGESTION_SELECT} WHERE s.id = $1`, [id]))!) };
  });

  route(app, "GET", "candidate/family/match-suggestions/", "required", async (request) => {
    const profile = await ownProfile(request);
    const status = (request.query as Record<string, string | undefined>).status;
    const where = `s.candidate_profile_id = $1${status ? " AND s.status = $2" : ""}`;
    const params = status ? [profile.id, status] : [profile.id];
    return paginate(
      request,
      async () => (await one<{ n: number }>(pool, `SELECT count(*)::int AS n FROM guardian_match_suggestions s WHERE ${where}`, params))!.n,
      async (limit, offset) =>
        matchSuggestionRows(
          await query<MatchSuggestionRow>(pool, `${MATCH_SUGGESTION_SELECT} WHERE ${where} ORDER BY s.created_at DESC, s.id LIMIT ${limit} OFFSET ${offset}`, params),
          request.lang,
        ),
    );
  });

  route(app, "POST", "candidate/family/match-suggestions/:suggestionId/:decision/", "required", async (request) => {
    const { suggestionId, decision } = decisionParams(request);
    if (!isUuid(suggestionId) || !["approve", "dismiss"].includes(decision)) throw notFound();
    const profile = await ownProfile(request);
    const id = suggestionId.toLowerCase();
    if (!(await one(pool, "SELECT 1 FROM guardian_match_suggestions WHERE id = $1 AND candidate_profile_id = $2", [id, profile.id]))) throw notFound();
    await decideMatchSuggestion(request.user!.id, id, decision === "approve", request);
    const rows = await query<MatchSuggestionRow>(pool, `${MATCH_SUGGESTION_SELECT} WHERE s.id = $1`, [id]);
    return { data: (await matchSuggestionRows(rows, request.lang))[0] };
  });

  route(app, "GET", "candidate/family/notes/", "required", async (request) => {
    const profile = await ownProfile(request);
    return familyNotes(request, profile.id);
  });

  route(app, "POST", "candidate/family/notes/", "required", async (request) => {
    const profile = await ownProfile(request);
    const input = notePayload(request.body);
    const about = input.about_profile_id ? await visibleTarget((await subjectById(profile.id))!, input.about_profile_id) : null;
    const id = await addFamilyNote(profile.id, request.user!.id, input.body, about);
    return { data: familyNoteData((await one<FamilyNoteRow>(pool, `${FAMILY_NOTE_SELECT} WHERE n.id = $1`, [id]))!), status: 201 };
  });
}
