/**
 * Guardian workspace API (/api/v1/guardians/...). Port of backend/guardians/views.py.
 *
 * Every candidate-data route calls `authorize()` with the scope it needs, re-read from the
 * database on every request. Field-level limits apply to edits. There are deliberately no routes
 * to accept or decline interests, read conversations, view contact details, change privacy,
 * consent, credentials or verification, or delete the account.
 */
import { randomUUID } from "node:crypto";

import type { FastifyInstance, FastifyRequest } from "fastify";

import { route } from "../app.js";
import { requireRole } from "../auth/permissions.js";
import { DELEGATE_EDITABLE_SECTIONS, FIELD_TO_SECTION, PREFERENCE_M2M, PREFERENCE_SCALARS, REQUIRED_FOR_SUBMISSION, type ProfileField } from "../candidates/fields.js";
import { deletePhoto, listPhotos, photoById, photoData, uploadPhoto } from "../candidates/photos.js";
import {
  preferencesData,
  preferencesOf,
  profileById,
  profileData,
  updatePreferences,
  updateProfile,
  validatePreferenceChanges,
  validateProfileChanges,
} from "../candidates/profiles.js";
import { AppError, forbidden, notFound, ValidationError } from "../core/errors.js";
import type { Language } from "../core/i18n.js";
import { paginate } from "../core/pagination.js";
import { choice, isUuid, parse, string } from "../core/validate.js";
import { one, pool, query } from "../db/pool.js";
import { activeScopes, authorize, relationshipById, type Delegation, type Permission, type Relationship } from "../guardians/access.js";
import {
  addFamilyNote,
  CHANNELS,
  connectionCount,
  createInvitation,
  cancelInvitation,
  endRelationship,
  expireInvitations,
  fullName,
  guardianProfileOf,
  INVITATION_COLUMNS,
  prepareInterest,
  recordActivity,
  RELATIONSHIP_TYPES,
  resendInvitation,
  suggestMatch,
  type InvitationRow,
} from "../guardians/services.js";
import { loadCardRows, memberCard, Relations } from "../matchmaking/cards.js";
import { eligibleProfilesFor, ensureCanDiscover, isEligible, subjectById } from "../matchmaking/eligibility.js";
import { expireStaleInterests, type InterestRow } from "../matchmaking/interests.js";
import { addToShortlist } from "../matchmaking/services.js";
import { notify } from "../notifications/notify.js";
import { checkSearchFilters } from "../subscriptions/entitlements.js";
import { pageList, searchParams, sortParam, sortProfiles, targetBody } from "./discovery.js";
import { readUpload } from "./candidate.js";
import { interestRows } from "./interests.js";

// ------------------------------------------------------------------ shared data shapes

export const permissionRow = (p: Permission) => ({ scope: p.scope, fields: p.fields, granted_at: p.granted_at, revoked_at: p.revoked_at });

export async function relationshipForGuardian(rel: Relationship) {
  const active = rel.status === "active";
  return {
    id: rel.id,
    relationship_type: rel.relationship_type,
    status: rel.status,
    linked_at: rel.linked_at,
    ended_at: rel.ended_at,
    candidate: { display_name: rel.display_name, profile_code: rel.profile_code },
    scopes: active ? [...(await activeScopes(pool, rel.id)).values()].map(permissionRow) : [],
  };
}

export function invitationForGuardian(inv: InvitationRow) {
  return {
    id: inv.id,
    channel: inv.channel,
    contact_masked: inv.contact_masked,
    relationship_type: inv.relationship_type,
    message: inv.message,
    status: inv.status,
    created_at: inv.created_at,
    expires_at: inv.expires_at,
    last_sent_at: inv.last_sent_at,
    resend_count: inv.resend_count,
    responded_at: inv.responded_at,
  };
}

export interface ChangeSuggestionRow {
  id: string;
  relationship_id: string;
  suggested_by: string;
  area: string;
  changes: Record<string, unknown>;
  note: string;
  status: string;
  created_at: Date;
  decided_at: Date | null;
}

export const CHANGE_SUGGESTION_SELECT = `SELECT s.id, s.relationship_id, u.full_name AS suggested_by, s.area, s.changes, s.note, s.status, s.created_at, s.decided_at
  FROM profile_change_suggestions s JOIN users u ON u.id = s.suggested_by_id`;

export const changeSuggestionData = (s: ChangeSuggestionRow) => ({ ...s });

export interface MatchSuggestionRow {
  id: string;
  relationship_id: string;
  suggested_by: string;
  note: string;
  status: string;
  candidate_profile_id: string;
  suggested_profile_id: string;
  interest_status: string | null;
  created_at: Date;
  decided_at: Date | null;
}

export const MATCH_SUGGESTION_SELECT = `SELECT s.id, s.relationship_id, u.full_name AS suggested_by, s.note, s.status, s.candidate_profile_id, s.suggested_profile_id,
       i.status AS interest_status, s.created_at, s.decided_at
  FROM guardian_match_suggestions s JOIN users u ON u.id = s.suggested_by_id LEFT JOIN interest_requests i ON i.id = s.interest_id`;

/** Rows for one candidate's suggestions (all share the same candidate profile). */
export async function matchSuggestionRows(rows: MatchSuggestionRow[], lang: Language) {
  if (!rows.length) return [];
  const rel = await Relations.load(rows[0]!.candidate_profile_id, rows.map((r) => r.suggested_profile_id));
  const cards = await loadCardRows(pool, rows.map((r) => r.suggested_profile_id), lang);
  return rows.map((s) => ({
    id: s.id,
    relationship_id: s.relationship_id,
    suggested_by: s.suggested_by,
    note: s.note,
    status: s.status,
    profile: memberCard(cards.get(s.suggested_profile_id)!, rel.level(s.suggested_profile_id)),
    interest_status: s.interest_status,
    created_at: s.created_at,
    decided_at: s.decided_at,
  }));
}

export interface FamilyNoteRow {
  id: string;
  author: string;
  body: string;
  about_profile_id: string | null;
  about_display_name: string | null;
  about_profile_code: string | null;
  created_at: Date;
}

export const FAMILY_NOTE_SELECT = `SELECT n.id, u.full_name AS author, n.body, n.about_profile_id, ap.display_name AS about_display_name, ap.profile_code AS about_profile_code, n.created_at
  FROM family_notes n JOIN users u ON u.id = n.author_id LEFT JOIN candidate_profiles ap ON ap.id = n.about_profile_id`;

export const familyNoteData = (n: FamilyNoteRow) => ({
  id: n.id,
  author: n.author,
  body: n.body,
  about_profile: n.about_profile_id ? { id: n.about_profile_id, display_name: n.about_display_name, profile_code: n.about_profile_code } : null,
  created_at: n.created_at,
});

export function notePayload(body: unknown): { body: string; about_profile_id: string | null } {
  const values = parse({ body: string({ max: 1000 }) }, body);
  const input = (body ?? {}) as Record<string, unknown>;
  const about = input.about_profile_id;
  if (about !== undefined && about !== null && !isUuid(about)) throw new ValidationError({ about_profile_id: ["Must be a valid UUID."] });
  return { body: values.body, about_profile_id: typeof about === "string" ? about.toLowerCase() : null };
}

// ------------------------------------------------------------------ helpers

const relParam = (request: FastifyRequest) => (request.params as { relId: string }).relId;

/** A profile the guardian may look at on the candidate's behalf: eligible for the candidate, or already in contact. */
async function delegateTarget(d: Delegation, profileId: unknown): Promise<string> {
  if (!isUuid(profileId)) throw notFound();
  const id = profileId.toLowerCase();
  if (id === d.profileId || !(await one(pool, "SELECT 1 FROM candidate_profiles WHERE id = $1", [id]))) throw notFound();
  const subject = (await subjectById(d.profileId))!;
  if (await isEligible(subject, id)) return id;
  const rel = await Relations.load(d.profileId, [id]);
  if (rel.level(id) !== "members") return id;
  throw notFound();
}

async function delegateCards(d: Delegation, ids: string[], lang: Language) {
  const rel = await Relations.load(d.profileId, ids);
  const cards = await loadCardRows(pool, ids, lang);
  return ids.map((id) => memberCard(cards.get(id)!, rel.level(id), { shortlisted: rel.shortlisted.has(id) }, rel.photo(id)));
}

function delegatePayload(body: unknown): Record<string, unknown> {
  if (!body || typeof body !== "object" || Array.isArray(body)) return {};
  return Object.fromEntries(Object.entries(body as Record<string, unknown>).filter(([k]) => k !== "version"));
}

const PREFERENCE_FIELDS = [...PREFERENCE_SCALARS, ...Object.keys(PREFERENCE_M2M)] as string[];

async function ownInvitation(request: FastifyRequest): Promise<InvitationRow> {
  const user = requireRole(request.user, "guardian");
  const { invitationId } = request.params as { invitationId: string };
  if (!isUuid(invitationId)) throw notFound();
  const inv = await one<InvitationRow>(pool, `SELECT ${INVITATION_COLUMNS} FROM guardian_invitations WHERE id = $1 AND guardian_id = $2`, [invitationId, user.id]);
  if (!inv) throw notFound();
  return inv;
}

type ShortlistRow = { id: string; note: string; added_by_id: string; added_by_name: string; created_at: Date; profile_id: string };
async function shortlistRows(d: Delegation, rows: ShortlistRow[], lang: Language) {
  const rel = await Relations.load(d.profileId, rows.map((r) => r.profile_id));
  const cards = await loadCardRows(pool, rows.map((r) => r.profile_id), lang);
  return rows.map((r) => ({
    id: r.id,
    note: r.note,
    added_by: r.added_by_id === d.rel.owner_user_id ? "candidate" : r.added_by_name,
    added_by_me: r.added_by_id === d.rel.guardian_id,
    created_at: r.created_at,
    profile: memberCard(cards.get(r.profile_id)!, rel.level(r.profile_id)),
  }));
}

const SHORTLIST_SELECT = `SELECT s.id, s.note, s.added_by_id, u.full_name AS added_by_name, s.created_at, s.profile_id FROM shortlists s JOIN users u ON u.id = s.added_by_id`;

// ------------------------------------------------------------------ routes

export function registerGuardians(app: FastifyInstance): void {
  // ---------------------------------------------------------------- account
  route(app, "GET", "guardians/me/", "required", async (request) => {
    const user = requireRole(request.user, "guardian");
    const gp = await guardianProfileOf(user.id);
    const u = (await one<{ full_name: string; phone: string; email: string }>(pool, "SELECT full_name, phone, email FROM users WHERE id = $1", [user.id]))!;
    return { data: { full_name: u.full_name, city: gp.city, country: gp.country_id, about: gp.about, phone: u.phone, email: u.email } };
  });

  route(app, "PATCH", "guardians/me/", "required", async (request) => {
    const user = requireRole(request.user, "guardian");
    await guardianProfileOf(user.id);
    const body = request.body && typeof request.body === "object" && !Array.isArray(request.body) ? (request.body as Record<string, unknown>) : {};
    const errors: Record<string, string[]> = {};
    const sets: Record<string, unknown> = {};
    for (const [field, max] of [["city", 100], ["about", 500]] as const) {
      if (!(field in body)) continue;
      const value = body[field];
      if (value === null) errors[field] = ["This field may not be null."];
      else if (typeof value !== "string" && typeof value !== "number") errors[field] = ["Not a valid string."];
      else if (String(value).trim().length > max) errors[field] = [`Ensure this field has no more than ${max} characters.`];
      else sets[field] = String(value).trim();
    }
    if ("country" in body) {
      const value = body.country;
      if (value === null) sets.country_id = null;
      else if (!isUuid(value)) errors.country = ["Must be a valid UUID."];
      else sets.country_id = value.toLowerCase();
    }
    if (Object.keys(errors).length) throw new ValidationError(errors);
    if (sets.country_id && !(await one(pool, "SELECT 1 FROM countries WHERE id = $1 AND is_active", [sets.country_id]))) {
      throw new AppError("Choose a valid option.", "invalid_country");
    }
    const keys = Object.keys(sets);
    if (keys.length) {
      await query(pool, `UPDATE guardian_profiles SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(", ")}, updated_at = now() WHERE user_id = $1`, [user.id, ...keys.map((k) => sets[k])]);
    }
    const gp = await guardianProfileOf(user.id);
    const name = (await one<{ full_name: string }>(pool, "SELECT full_name FROM users WHERE id = $1", [user.id]))!.full_name;
    return { data: { full_name: name, city: gp.city, country: gp.country_id, about: gp.about } };
  });

  route(app, "GET", "guardians/overview/", "required", async (request) => {
    const user = requireRole(request.user, "guardian");
    await expireInvitations();
    const rels = await query<{ id: string }>(pool, "SELECT id FROM candidate_guardians WHERE guardian_id = $1 AND status = 'active' ORDER BY linked_at DESC, id", [user.id]);
    const linked = [];
    for (const r of rels) linked.push(await relationshipForGuardian((await relationshipById(pool, r.id))!));
    const count = async (sql: string) => (await one<{ n: number }>(pool, sql, [user.id]))!.n;
    return {
      data: {
        linked_candidates: linked,
        pending_invitations: await count("SELECT count(*)::int AS n FROM guardian_invitations WHERE guardian_id = $1 AND status = 'pending'"),
        pending_match_suggestions: await count(
          "SELECT count(*)::int AS n FROM guardian_match_suggestions s JOIN candidate_guardians g ON g.id = s.relationship_id WHERE s.suggested_by_id = $1 AND s.status = 'pending' AND g.status = 'active'",
        ),
        unread_notifications: await count("SELECT count(*)::int AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL"),
      },
    };
  });

  // ---------------------------------------------------------------- invitations
  route(app, "GET", "guardians/invitations/", "required", async (request) => {
    const user = requireRole(request.user, "guardian");
    await expireInvitations();
    const status = (request.query as Record<string, string | undefined>).status;
    const where = status ? "guardian_id = $1 AND status = $2" : "guardian_id = $1";
    const params = status ? [user.id, status] : [user.id];
    return paginate(
      request,
      async () => (await one<{ n: number }>(pool, `SELECT count(*)::int AS n FROM guardian_invitations WHERE ${where}`, params))!.n,
      async (limit, offset) =>
        (
          await query<InvitationRow>(pool, `SELECT ${INVITATION_COLUMNS} FROM guardian_invitations WHERE ${where} ORDER BY created_at DESC, id LIMIT ${limit} OFFSET ${offset}`, params)
        ).map(invitationForGuardian),
    );
  });

  route(app, "POST", "guardians/invitations/", "required", async (request) => {
    const user = requireRole(request.user, "guardian");
    const input = parse(
      {
        channel: choice(CHANNELS),
        contact: string({ max: 254 }),
        relationship_type: choice(RELATIONSHIP_TYPES),
        message: string({ max: 300, required: false, allowBlank: true }),
      },
      request.body,
    );
    const inv = await createInvitation(user.id, input, request);
    return { data: invitationForGuardian(inv), message: "Invitation sent.", status: 201 };
  });

  route(app, "GET", "guardians/invitations/:invitationId/", "required", async (request) => {
    await expireInvitations();
    return { data: invitationForGuardian(await ownInvitation(request)) };
  });

  route(app, "POST", "guardians/invitations/:invitationId/resend/", "required", async (request) => {
    requireRole(request.user, "guardian");
    const input = parse({ contact: string({ max: 254 }) }, request.body);
    const inv = await ownInvitation(request);
    return { data: invitationForGuardian(await resendInvitation(inv.id, input.contact, request)), message: "Invitation sent again." };
  });

  route(app, "POST", "guardians/invitations/:invitationId/cancel/", "required", async (request) => {
    return { data: invitationForGuardian(await cancelInvitation(await ownInvitation(request), request)) };
  });

  // ---------------------------------------------------------------- linked candidates
  route(app, "GET", "guardians/candidates/", "required", async (request) => {
    const user = requireRole(request.user, "guardian");
    const where = (request.query as Record<string, string | undefined>).include_ended === "1" ? "guardian_id = $1" : "guardian_id = $1 AND status = 'active'";
    return paginate(
      request,
      async () => (await one<{ n: number }>(pool, `SELECT count(*)::int AS n FROM candidate_guardians WHERE ${where}`, [user.id]))!.n,
      async (limit, offset) => {
        const ids = await query<{ id: string }>(pool, `SELECT id FROM candidate_guardians WHERE ${where} ORDER BY linked_at DESC, id LIMIT ${limit} OFFSET ${offset}`, [user.id]);
        const out = [];
        for (const r of ids) out.push(await relationshipForGuardian((await relationshipById(pool, r.id))!));
        return out;
      },
    );
  });

  // Overview limited to what the granted scopes allow.
  route(app, "GET", "guardians/candidates/:relId/", "required", async (request) => {
    const d = await authorize(request.user, relParam(request));
    const scopes = await activeScopes(pool, d.rel.id);
    const data: Record<string, unknown> = await relationshipForGuardian(d.rel);
    const profileId = d.profileId;
    if (scopes.has("view_profile")) {
      const profile = (await profileById(pool, profileId, request.lang))!;
      data.profile_summary = {
        status: profile.status,
        completeness_pct: profile.completeness_pct,
        missing_for_submission: REQUIRED_FOR_SUBMISSION.filter((f) => {
          const v = f === "current_country" ? profile.ids.current_country : (profile as unknown as Record<string, unknown>)[f];
          return v === null || v === undefined || v === "";
        }),
      };
    }
    if (scopes.has("view_interest_status")) {
      const counts: Record<string, number> = {};
      for (const status of ["awaiting_candidate", "sent", "accepted", "declined"]) {
        counts[status] = (await one<{ n: number }>(pool, "SELECT count(*)::int AS n FROM interest_requests WHERE from_profile_id = $1 AND status = $2", [profileId, status]))!.n;
      }
      counts.received_open = (await one<{ n: number }>(pool, "SELECT count(*)::int AS n FROM interest_requests WHERE to_profile_id = $1 AND status = 'sent'", [profileId]))!.n;
      counts.connections = await connectionCount(profileId);
      data.interest_summary = counts;
    }
    if (scopes.has("suggest_matches")) {
      const summary: Record<string, number> = {};
      for (const s of ["pending", "approved", "dismissed"]) {
        summary[s] = (await one<{ n: number }>(pool, "SELECT count(*)::int AS n FROM guardian_match_suggestions WHERE relationship_id = $1 AND status = $2", [d.rel.id, s]))!.n;
      }
      data.suggestion_summary = summary;
    }
    if (scopes.has("manage_shortlist")) {
      data.shortlist_count = (await one<{ n: number }>(pool, "SELECT count(*)::int AS n FROM shortlists WHERE owner_profile_id = $1", [profileId]))!.n;
    }
    return { data };
  });

  route(app, "POST", "guardians/candidates/:relId/leave/", "required", async (request) => {
    const d = await authorize(request.user, relParam(request));
    await endRelationship(request.user!.id, d.rel, false, request);
    return { data: await relationshipForGuardian((await relationshipById(pool, d.rel.id))!) };
  });

  // ---------------------------------------------------------------- profile assistance
  route(app, "GET", "guardians/candidates/:relId/profile/", "required", async (request) => {
    const d = await authorize(request.user, relParam(request), "view_profile");
    const edit = (await activeScopes(pool, d.rel.id)).get("edit_profile");
    const data = profileData((await profileById(pool, d.profileId, request.lang))!);
    data.editable_sections = edit ? (edit.fields.length ? edit.fields : [...DELEGATE_EDITABLE_SECTIONS]) : [];
    return { data };
  });

  route(app, "PATCH", "guardians/candidates/:relId/profile/", "required", async (request) => {
    await authorize(request.user, relParam(request), "view_profile"); // ownership first: foreign links are 404
    const payload = delegatePayload(request.body);
    const unknown = Object.keys(payload).filter((k) => !(k in FIELD_TO_SECTION));
    if (unknown.length) throw new AppError("These details cannot be changed here.", "field_not_editable", 403, { fields: unknown });
    const sections = new Set(Object.keys(payload).map((k) => FIELD_TO_SECTION[k as ProfileField]!));
    if (sections.has("identity")) {
      throw new AppError("Only the candidate can change these details. Send a suggestion instead.", "suggestion_only", 403, { sections: ["identity"] });
    }
    const d = await authorize(request.user, relParam(request), "edit_profile", sections);
    const current = (await profileById(pool, d.profileId, request.lang))!;
    const changes = await validateProfileChanges(payload, current);
    const version = (request.body as Record<string, unknown> | undefined)?.version;
    const changed = await updateProfile(d.profileId, changes, { actorId: request.user!.id, actorRole: "guardian", expectedVersion: version, request });
    if (changed.length) {
      await recordActivity(pool, d.rel, request.user!.id, "profile.edited", { type: "candidateprofile", id: d.profileId }, { fields: changed });
      if (d.rel.owner_user_id) {
        await notify(pool, d.rel.owner_user_id, "guardian.profile", "guardian.profile.edited.title", "guardian.profile.edited.body", {
          params: { name: await fullName(request.user!.id) },
          data: { path: "/candidate/history" },
        });
      }
    }
    return { data: profileData((await profileById(pool, d.profileId, request.lang))!) };
  });

  route(app, "GET", "guardians/candidates/:relId/preferences/", "required", async (request) => {
    const d = await authorize(request.user, relParam(request), "manage_preferences");
    return { data: await preferencesData(pool, d.profileId, request.lang) };
  });

  route(app, "PATCH", "guardians/candidates/:relId/preferences/", "required", async (request) => {
    const d = await authorize(request.user, relParam(request), "manage_preferences");
    const changes = await validatePreferenceChanges(delegatePayload(request.body), d.profileId);
    const version = (request.body as Record<string, unknown> | undefined)?.version;
    const changed = await updatePreferences(d.profileId, changes, { actorId: request.user!.id, actorRole: "guardian", expectedVersion: version, request });
    if (changed.length) {
      await recordActivity(pool, d.rel, request.user!.id, "preferences.edited", { type: "candidateprofile", id: d.profileId }, { fields: changed });
      if (d.rel.owner_user_id) {
        await notify(pool, d.rel.owner_user_id, "guardian.profile", "guardian.preferences.edited.title", "guardian.preferences.edited.body", {
          params: { name: await fullName(request.user!.id) },
          data: { path: "/candidate/history" },
        });
      }
    }
    return { data: await preferencesData(pool, d.profileId, request.lang) };
  });

  // Profile suggestions need view_profile; preference suggestions need manage_preferences.
  route(app, "GET", "guardians/candidates/:relId/suggestions/", "required", async (request) => {
    const d = await authorize(request.user, relParam(request));
    return paginate(
      request,
      async () => (await one<{ n: number }>(pool, "SELECT count(*)::int AS n FROM profile_change_suggestions WHERE relationship_id = $1", [d.rel.id]))!.n,
      async (limit, offset) =>
        (await query<ChangeSuggestionRow>(pool, `${CHANGE_SUGGESTION_SELECT} WHERE s.relationship_id = $1 ORDER BY s.created_at DESC, s.id LIMIT ${limit} OFFSET ${offset}`, [d.rel.id])).map(
          changeSuggestionData,
        ),
    );
  });

  route(app, "POST", "guardians/candidates/:relId/suggestions/", "required", async (request) => {
    await authorize(request.user, relParam(request)); // ownership first: foreign links are 404
    const body = request.body && typeof request.body === "object" && !Array.isArray(request.body) ? (request.body as Record<string, unknown>) : {};
    const input = parse({ area: choice(["profile", "preferences"] as const), note: string({ max: 300, required: false, allowBlank: true }) }, body);
    const changes = body.changes;
    if (changes === undefined) throw new ValidationError({ changes: ["This field is required."] });
    if (!changes || typeof changes !== "object" || Array.isArray(changes)) throw new ValidationError({ changes: [`Expected a dictionary of items but got type "${Array.isArray(changes) ? "list" : typeof changes}".`] });
    const changeMap = changes as Record<string, unknown>;
    let d: Delegation;
    let baseVersion: number;
    if (input.area === "profile") {
      d = await authorize(request.user, relParam(request), "view_profile");
      const unknown = Object.keys(changeMap).filter((k) => !(k in FIELD_TO_SECTION));
      if (unknown.length) throw new AppError("These details cannot be changed here.", "field_not_editable", 403, { fields: unknown });
      const current = (await profileById(pool, d.profileId, request.lang))!;
      await validateProfileChanges(changeMap, current);
      baseVersion = current.version;
    } else {
      d = await authorize(request.user, relParam(request), "manage_preferences");
      const unknown = Object.keys(changeMap).filter((k) => !PREFERENCE_FIELDS.includes(k));
      if (unknown.length) throw new AppError("These details cannot be changed here.", "field_not_editable", 403, { fields: unknown });
      await validatePreferenceChanges(changeMap, d.profileId);
      baseVersion = (await preferencesOf(pool, d.profileId)).version;
    }
    if (!Object.keys(changeMap).length) throw new AppError("Suggest at least one change.", "empty_suggestion");
    const id = randomUUID();
    await query(
      pool,
      `INSERT INTO profile_change_suggestions (id, created_at, updated_at, area, changes, base_version, note, status, decided_at, candidate_profile_id, relationship_id, suggested_by_id)
       VALUES ($1, now(), now(), $2, $3, $4, $5, 'pending', NULL, $6, $7, $8)`,
      [id, input.area, JSON.stringify(changeMap), baseVersion, input.note, d.profileId, d.rel.id, request.user!.id],
    );
    await recordActivity(pool, d.rel, request.user!.id, "suggestion.created", { type: "profilechangesuggestion", id }, { fields: Object.keys(changeMap).sort() });
    if (d.rel.owner_user_id) {
      await notify(pool, d.rel.owner_user_id, "guardian.suggestion", "guardian.suggestion.created.title", "guardian.suggestion.created.body", {
        params: { name: await fullName(request.user!.id) },
        data: { path: "/candidate/family/suggestions", suggestion_id: id },
      });
    }
    return { data: changeSuggestionData((await one<ChangeSuggestionRow>(pool, `${CHANGE_SUGGESTION_SELECT} WHERE s.id = $1`, [id]))!), status: 201 };
  });

  route(app, "POST", "guardians/candidates/:relId/suggestions/:suggestionId/withdraw/", "required", async (request) => {
    const d = await authorize(request.user, relParam(request));
    const { suggestionId } = request.params as { suggestionId: string };
    if (!isUuid(suggestionId)) throw notFound();
    const s = await one<{ status: string }>(pool, "SELECT status FROM profile_change_suggestions WHERE id = $1 AND relationship_id = $2 AND suggested_by_id = $3", [
      suggestionId,
      d.rel.id,
      request.user!.id,
    ]);
    if (!s) throw notFound();
    if (s.status !== "pending") throw new AppError("Only a pending suggestion can be withdrawn.", "invalid_state");
    await query(pool, "UPDATE profile_change_suggestions SET status = 'withdrawn', updated_at = now() WHERE id = $1", [suggestionId]);
    return { data: changeSuggestionData((await one<ChangeSuggestionRow>(pool, `${CHANGE_SUGGESTION_SELECT} WHERE s.id = $1`, [suggestionId]))!) };
  });

  // ---------------------------------------------------------------- photos
  route(app, "GET", "guardians/candidates/:relId/photos/", "required", async (request) => {
    let d: Delegation;
    try {
      d = await authorize(request.user, relParam(request), "manage_photos");
    } catch (error) {
      if (!(error instanceof AppError) || error.status !== 403) throw error;
      d = await authorize(request.user, relParam(request), "view_profile");
    }
    const photos = await listPhotos(pool, d.profileId);
    return { data: photos.map((p) => ({ ...photoData(p), uploaded_by_me: p.uploaded_by_id === request.user!.id })) };
  });

  route(app, "POST", "guardians/candidates/:relId/photos/", "required", async (request) => {
    const d = await authorize(request.user, relParam(request), "manage_photos");
    const raw = await readUpload(request);
    const photo = await uploadPhoto(d.profileId, raw, { actorId: request.user!.id, actorRole: "guardian", request });
    await recordActivity(pool, d.rel, request.user!.id, "photo.uploaded", { type: "profilephoto", id: photo.id });
    if (d.rel.owner_user_id) {
      await notify(pool, d.rel.owner_user_id, "guardian.profile", "guardian.photo.added.title", "guardian.photo.added.body", {
        params: { name: await fullName(request.user!.id) },
        data: { path: "/candidate/history" },
      });
    }
    return { data: { ...photoData(photo), uploaded_by_me: true }, status: 201 };
  });

  // A guardian may remove only photos they uploaded; the candidate controls the rest.
  route(app, "DELETE", "guardians/candidates/:relId/photos/:photoId/", "required", async (request) => {
    const d = await authorize(request.user, relParam(request), "manage_photos");
    const { photoId } = request.params as { photoId: string };
    if (!isUuid(photoId)) throw notFound();
    const photo = await photoById(pool, photoId);
    if (!photo || photo.profile_id !== d.profileId) throw notFound();
    if (photo.uploaded_by_id !== request.user!.id) throw forbidden("You can remove only photos you uploaded.", "not_uploader");
    await deletePhoto(photo, { actorId: request.user!.id, actorRole: "guardian", request });
    await recordActivity(pool, d.rel, request.user!.id, "photo.removed", undefined, { photo_id: photoId });
    return { data: null };
  });

  // ---------------------------------------------------------------- matchmaking assistance
  // Searches as the candidate: their preferences and mutual eligibility apply; a guardian can never widen them.
  route(app, "GET", "guardians/candidates/:relId/search/", "required", async (request) => {
    const d = await authorize(request.user, relParam(request), "search_matches");
    const { extra, params } = searchParams(request.query as Record<string, string | undefined>);
    const subject = (await subjectById(d.profileId))!;
    await checkSearchFilters(subject.owner_user_id, params);
    const sort = sortParam((request.query as Record<string, string | undefined>).sort);
    const results = sortProfiles(await eligibleProfilesFor(subject, extra), sort);
    return pageList(request, results, (page) => delegateCards(d, page.map((p) => p.id), request.lang));
  });

  route(app, "GET", "guardians/candidates/:relId/profiles/:profileId/", "required", async (request) => {
    const d = await authorize(request.user, relParam(request), "search_matches");
    await ensureCanDiscover((await subjectById(d.profileId))!);
    const target = await delegateTarget(d, (request.params as { profileId: string }).profileId);
    return { data: (await delegateCards(d, [target], request.lang))[0] };
  });

  route(app, "GET", "guardians/candidates/:relId/match-suggestions/", "required", async (request) => {
    const d = await authorize(request.user, relParam(request), "suggest_matches");
    return paginate(
      request,
      async () => (await one<{ n: number }>(pool, "SELECT count(*)::int AS n FROM guardian_match_suggestions WHERE relationship_id = $1", [d.rel.id]))!.n,
      async (limit, offset) =>
        matchSuggestionRows(
          await query<MatchSuggestionRow>(pool, `${MATCH_SUGGESTION_SELECT} WHERE s.relationship_id = $1 ORDER BY s.created_at DESC, s.id LIMIT ${limit} OFFSET ${offset}`, [d.rel.id]),
          request.lang,
        ),
    );
  });

  route(app, "POST", "guardians/candidates/:relId/match-suggestions/", "required", async (request) => {
    const d = await authorize(request.user, relParam(request), "suggest_matches");
    const body = targetBody(request.body);
    const target = await delegateTarget(d, body.profile_id);
    const id = await suggestMatch(d.rel, request.user!.id, target, body.note);
    const row = (await one<MatchSuggestionRow>(pool, `${MATCH_SUGGESTION_SELECT} WHERE s.id = $1`, [id]))!;
    return { data: (await matchSuggestionRows([row], request.lang))[0], status: 201 };
  });

  route(app, "POST", "guardians/candidates/:relId/match-suggestions/:suggestionId/withdraw/", "required", async (request) => {
    const d = await authorize(request.user, relParam(request), "suggest_matches");
    const { suggestionId } = request.params as { suggestionId: string };
    if (!isUuid(suggestionId)) throw notFound();
    const s = await one<{ status: string; suggested_by_id: string }>(pool, "SELECT status, suggested_by_id FROM guardian_match_suggestions WHERE id = $1 AND relationship_id = $2", [
      suggestionId,
      d.rel.id,
    ]);
    if (!s) throw notFound();
    if (s.suggested_by_id !== request.user!.id) throw forbidden();
    if (s.status !== "pending") throw new AppError("Only a pending suggestion can be withdrawn.", "invalid_state");
    await query(pool, "UPDATE guardian_match_suggestions SET status = 'withdrawn', decided_at = now(), updated_at = now() WHERE id = $1", [suggestionId]);
    const row = (await one<MatchSuggestionRow>(pool, `${MATCH_SUGGESTION_SELECT} WHERE s.id = $1`, [suggestionId]))!;
    return { data: (await matchSuggestionRows([row], request.lang))[0] };
  });

  route(app, "GET", "guardians/candidates/:relId/shortlist/", "required", async (request) => {
    const d = await authorize(request.user, relParam(request), "manage_shortlist");
    return paginate(
      request,
      async () => (await one<{ n: number }>(pool, "SELECT count(*)::int AS n FROM shortlists WHERE owner_profile_id = $1", [d.profileId]))!.n,
      async (limit, offset) =>
        shortlistRows(d, await query<ShortlistRow>(pool, `${SHORTLIST_SELECT} WHERE s.owner_profile_id = $1 ORDER BY s.created_at DESC, s.id LIMIT ${limit} OFFSET ${offset}`, [d.profileId]), request.lang),
    );
  });

  route(app, "POST", "guardians/candidates/:relId/shortlist/", "required", async (request) => {
    const d = await authorize(request.user, relParam(request), "manage_shortlist");
    const body = targetBody(request.body);
    const target = await delegateTarget(d, body.profile_id);
    const subject = (await subjectById(d.profileId))!;
    const id = await addToShortlist(subject, target, request.user!.id, body.note);
    const code = (await one<{ profile_code: string }>(pool, "SELECT profile_code FROM candidate_profiles WHERE id = $1", [target]))!.profile_code;
    await recordActivity(pool, d.rel, request.user!.id, "shortlist.added", { type: "shortlist", id }, { profile_code: code });
    const rows = await query<ShortlistRow>(pool, `${SHORTLIST_SELECT} WHERE s.id = $1`, [id]);
    return { data: (await shortlistRows(d, rows, request.lang))[0], status: 201 };
  });

  route(app, "DELETE", "guardians/candidates/:relId/shortlist/:entryId/", "required", async (request) => {
    const d = await authorize(request.user, relParam(request), "manage_shortlist");
    const { entryId } = request.params as { entryId: string };
    if (!isUuid(entryId)) throw notFound();
    const entry = await one<{ profile_code: string }>(pool, "DELETE FROM shortlists s USING candidate_profiles p WHERE s.id = $1 AND s.owner_profile_id = $2 AND p.id = s.profile_id RETURNING p.profile_code", [
      entryId,
      d.profileId,
    ]);
    if (!entry) throw notFound();
    await recordActivity(pool, d.rel, request.user!.id, "shortlist.removed", undefined, { profile_code: entry.profile_code });
    return { data: null };
  });

  // GET: interest status only (no conversations or contact details). POST: prepare an interest that waits for the candidate.
  route(app, "GET", "guardians/candidates/:relId/interests/", "required", async (request) => {
    const d = await authorize(request.user, relParam(request), "view_interest_status");
    await expireStaleInterests();
    const where = "(from_profile_id = $1 OR (to_profile_id = $1 AND status NOT IN ('awaiting_candidate', 'discarded')))";
    const subject = (await subjectById(d.profileId))!;
    return paginate(
      request,
      async () => (await one<{ n: number }>(pool, `SELECT count(*)::int AS n FROM interest_requests WHERE ${where}`, [d.profileId]))!.n,
      async (limit, offset) =>
        interestRows(
          subject,
          await query<InterestRow>(
            pool,
            `SELECT id, from_profile_id, to_profile_id, initiated_by_id, approved_by_id, source, status, sent_at, responded_at, expires_at, created_at
               FROM interest_requests WHERE ${where} ORDER BY created_at DESC, id LIMIT ${limit} OFFSET ${offset}`,
            [d.profileId],
          ),
          request.lang,
        ),
    );
  });

  route(app, "POST", "guardians/candidates/:relId/interests/", "required", async (request) => {
    const d = await authorize(request.user, relParam(request), "send_interest");
    const body = targetBody(request.body);
    const target = await delegateTarget(d, body.profile_id);
    const interest = await prepareInterest(d.rel, request.user!.id, target, request);
    const subject = (await subjectById(d.profileId))!;
    return { data: (await interestRows(subject, [interest], request.lang))[0], message: "Sent to the candidate for approval.", status: 201 };
  });

  route(app, "GET", "guardians/candidates/:relId/family-notes/", "required", async (request) => {
    const d = await authorize(request.user, relParam(request), "coordinate_family");
    return familyNotes(request, d.profileId);
  });

  route(app, "POST", "guardians/candidates/:relId/family-notes/", "required", async (request) => {
    const d = await authorize(request.user, relParam(request), "coordinate_family");
    const input = notePayload(request.body);
    const about = input.about_profile_id ? await delegateTarget(d, input.about_profile_id) : null;
    const id = await addFamilyNote(d.profileId, request.user!.id, input.body, about, d.rel);
    return { data: familyNoteData((await one<FamilyNoteRow>(pool, `${FAMILY_NOTE_SELECT} WHERE n.id = $1`, [id]))!), status: 201 };
  });
}

export function familyNotes(request: FastifyRequest, profileId: string) {
  return paginate(
    request,
    async () => (await one<{ n: number }>(pool, "SELECT count(*)::int AS n FROM family_notes WHERE candidate_profile_id = $1", [profileId]))!.n,
    async (limit, offset) =>
      (await query<FamilyNoteRow>(pool, `${FAMILY_NOTE_SELECT} WHERE n.candidate_profile_id = $1 ORDER BY n.created_at DESC, n.id LIMIT ${limit} OFFSET ${offset}`, [profileId])).map(familyNoteData),
  );
}
