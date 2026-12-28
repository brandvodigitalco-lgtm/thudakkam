/**
 * Delegated-access check for guardians (port of backend/guardians/access.py).
 *
 * Every guardian request that touches candidate data calls `authorize()`. It re-reads the
 * relationship and the permission row from the database on every call (no cache), so a
 * revocation takes effect on the very next request. The five conditions:
 * 1. the actor holds the guardian role and is active;
 * 2. the relationship exists and belongs to the actor (otherwise 404: no existence leak);
 * 3. the relationship is active and the candidate's account is active (`delegation_inactive`);
 * 4. an unrevoked grant exists for the requested scope (`permission_missing`);
 * 5. for section-limited scopes, the requested sections are inside the grant (`action_out_of_scope`).
 *
 * Candidate-only actions have no scope at all, so no grant can ever enable them.
 */
import type { AuthUser } from "../core/request.js";
import { AppError, forbidden, notFound } from "../core/errors.js";
import { isUuid } from "../core/validate.js";
import { one, pool, query, type Db } from "../db/pool.js";

export const SCOPES = [
  "view_profile",
  "edit_profile",
  "manage_photos",
  "manage_preferences",
  "search_matches",
  "manage_shortlist",
  "suggest_matches",
  "send_interest",
  "view_interest_status",
  "coordinate_family",
] as const;
export type Scope = (typeof SCOPES)[number];

/** A scope that needs another scope to be meaningful. Revoking the base revokes the dependants. */
export const SCOPE_REQUIRES: Partial<Record<Scope, Scope>> = {
  edit_profile: "view_profile",
  manage_photos: "view_profile",
  manage_shortlist: "search_matches",
  suggest_matches: "search_matches",
  send_interest: "search_matches",
};

export const CANDIDATE_ONLY_ACTIONS = new Set([
  "respond_to_interest",
  "change_privacy_settings",
  "manage_consent",
  "change_credentials",
  "verification",
  "delete_account",
  "share_contact_details",
  "read_conversations",
]);

export interface Relationship {
  id: string;
  candidate_profile_id: string;
  guardian_id: string;
  relationship_type: string;
  status: string;
  linked_at: Date;
  ended_at: Date | null;
  owner_user_id: string | null;
  owner_status: string | null;
  display_name: string;
  profile_code: string;
}

export interface Permission {
  scope: Scope;
  fields: string[];
  granted_at: Date;
  revoked_at: Date | null;
}

export interface Delegation {
  rel: Relationship;
  /** The candidate profile the guardian acts for. */
  profileId: string;
  permission: Permission | null;
}

const REL_SELECT = `SELECT g.id, g.candidate_profile_id, g.guardian_id, g.relationship_type, g.status, g.linked_at, g.ended_at,
       p.owner_user_id, ou.status AS owner_status, p.display_name, p.profile_code
  FROM candidate_guardians g JOIN candidate_profiles p ON p.id = g.candidate_profile_id LEFT JOIN users ou ON ou.id = p.owner_user_id`;

export async function relationshipById(db: Db, id: string): Promise<Relationship | undefined> {
  return one<Relationship>(db, `${REL_SELECT} WHERE g.id = $1`, [id]);
}

export async function relationshipsWhere(where: string, params: unknown[], order = "g.linked_at DESC, g.id"): Promise<Relationship[]> {
  return query<Relationship>(pool, `${REL_SELECT} WHERE ${where} ORDER BY ${order}`, params);
}

export async function activeScopes(db: Db, relId: string): Promise<Map<Scope, Permission>> {
  const rows = await query<Permission>(db, "SELECT scope, fields, granted_at, revoked_at FROM guardian_permissions WHERE relationship_id = $1 AND revoked_at IS NULL ORDER BY granted_at, id", [relId]);
  return new Map(rows.map((r) => [r.scope, r]));
}

export async function authorize(user: AuthUser | null | undefined, relId: string, scope?: Scope | string, sections?: Iterable<string>): Promise<Delegation> {
  if (scope && CANDIDATE_ONLY_ACTIONS.has(scope)) throw forbidden("Only the candidate can do this.", "candidate_only");
  if (!user || !user.roles.has("guardian")) throw forbidden();
  const me = await one<{ status: string }>(pool, "SELECT status FROM users WHERE id = $1", [user.id]);
  if (me?.status !== "active") throw forbidden();
  if (!isUuid(relId)) throw notFound();
  const rel = await one<Relationship>(pool, `${REL_SELECT} WHERE g.id = $1 AND g.guardian_id = $2`, [relId, user.id]);
  if (!rel) throw notFound();
  if (rel.status !== "active" || !rel.owner_user_id || rel.owner_status !== "active") {
    throw forbidden("This family link is no longer active.", "delegation_inactive");
  }
  if (!scope) return { rel, profileId: rel.candidate_profile_id, permission: null };
  const perm = await one<Permission>(pool, "SELECT scope, fields, granted_at, revoked_at FROM guardian_permissions WHERE relationship_id = $1 AND scope = $2 AND revoked_at IS NULL", [
    rel.id,
    scope,
  ]);
  if (!perm) throw forbidden("The candidate has not given you permission for this.", "permission_missing");
  if (sections !== undefined && perm.fields.length) {
    const outside = [...new Set(sections)].filter((s) => !perm.fields.includes(s)).sort();
    if (outside.length) {
      throw new AppError("The candidate has not given you permission to edit these details.", "action_out_of_scope", 403, { sections: outside });
    }
  }
  return { rel, profileId: rel.candidate_profile_id, permission: perm };
}
