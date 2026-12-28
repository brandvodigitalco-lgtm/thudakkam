/**
 * Delegated-access check for brokers (port of backend/brokers/access.py).
 *
 * Every broker request that touches candidate data calls `authorize()`. It re-reads the broker
 * profile, the client link and the permission row on every call (no cache), so suspension or
 * revocation applies on the very next request. Conditions:
 * 1. the actor holds the broker_owner role and the account is active;
 * 2. the broker profile is approved (`broker_not_approved` otherwise);
 * 3. the client link exists and belongs to this broker (otherwise 404);
 * 4. the link is active and the candidate's account is active (`delegation_inactive`);
 * 5. an unrevoked grant exists for the scope (`permission_missing`), and section-limited edits
 *    stay inside the grant (`action_out_of_scope`).
 * Candidate-only actions have no scope, so no grant can ever enable them for a broker.
 */
import { AppError, forbidden, notFound } from "../core/errors.js";
import type { AuthUser } from "../core/request.js";
import { isUuid } from "../core/validate.js";
import { one, pool, query, type Db } from "../db/pool.js";

export const BROKER_SCOPES = ["view_profile", "edit_profile", "suggest_matches", "view_interest_status", "send_interest", "view_contact_details"] as const;
export type BrokerScope = (typeof BROKER_SCOPES)[number];

/** Granting checks the base scope; revoking the base scope revokes its dependants. */
export const BROKER_SCOPE_REQUIRES: Partial<Record<BrokerScope, BrokerScope>> = {
  edit_profile: "view_profile",
  view_contact_details: "view_profile",
  send_interest: "suggest_matches",
};

export const CANDIDATE_ONLY_ACTIONS = new Set([
  "respond_to_interest",
  "change_privacy_settings",
  "manage_consent",
  "change_credentials",
  "verification",
  "approve_profile",
  "delete_account",
  "share_contact_details",
  "read_conversations",
]);

export interface BrokerProfileRow {
  id: string;
  user_id: string;
  business_name: string;
  service_areas: string[];
  office_address: string;
  about: string;
  status: string;
  submitted_at: Date | null;
  decided_at: Date | null;
  decision_reason: string;
  created_at: Date;
}

export const BROKER_PROFILE_COLUMNS = "id, user_id, business_name, service_areas, office_address, about, status, submitted_at, decided_at, decision_reason, created_at";

export interface Client {
  id: string;
  broker_id: string;
  candidate_profile_id: string;
  client_label: string;
  status: string;
  linked_at: Date;
  ended_at: Date | null;
  owner_user_id: string | null;
  owner_status: string | null;
  display_name: string;
  profile_code: string;
  profile_status: string;
  completeness_pct: number;
}

export interface BrokerPermission {
  scope: BrokerScope;
  fields: string[];
  granted_at: Date;
  revoked_at: Date | null;
}

export interface BrokerDelegation {
  client: Client;
  profileId: string;
  permission: BrokerPermission | null;
}

export const CLIENT_SELECT = `SELECT c.id, c.broker_id, c.candidate_profile_id, c.client_label, c.status, c.linked_at, c.ended_at,
       p.owner_user_id, ou.status AS owner_status, p.display_name, p.profile_code, p.status AS profile_status, p.completeness_pct
  FROM broker_clients c JOIN candidate_profiles p ON p.id = c.candidate_profile_id LEFT JOIN users ou ON ou.id = p.owner_user_id`;

export async function clientById(db: Db, id: string): Promise<Client | undefined> {
  return one<Client>(db, `${CLIENT_SELECT} WHERE c.id = $1`, [id]);
}

export async function brokerActiveScopes(db: Db, clientId: string): Promise<Map<BrokerScope, BrokerPermission>> {
  const rows = await query<BrokerPermission>(db, "SELECT scope, fields, granted_at, revoked_at FROM broker_permissions WHERE client_id = $1 AND revoked_at IS NULL ORDER BY granted_at, id", [clientId]);
  return new Map(rows.map((r) => [r.scope, r]));
}

export async function requireBrokerAccount(user: AuthUser | null | undefined): Promise<AuthUser> {
  if (!user || !user.roles.has("broker_owner")) throw forbidden();
  const me = await one<{ status: string }>(pool, "SELECT status FROM users WHERE id = $1", [user.id]);
  if (me?.status !== "active") throw forbidden();
  return user;
}

export async function requireApprovedBroker(user: AuthUser | null | undefined): Promise<BrokerProfileRow> {
  const account = await requireBrokerAccount(user);
  const bp = await one<BrokerProfileRow>(pool, `SELECT ${BROKER_PROFILE_COLUMNS} FROM broker_profiles WHERE user_id = $1`, [account.id]);
  if (!bp || bp.status !== "approved") {
    throw new AppError("Your broker account is not approved for this.", "broker_not_approved", 403, { status: bp?.status ?? "pending" });
  }
  return bp;
}

export async function authorize(user: AuthUser | null | undefined, clientId: string, scope?: BrokerScope | string, sections?: Iterable<string>): Promise<BrokerDelegation> {
  if (scope && CANDIDATE_ONLY_ACTIONS.has(scope)) throw forbidden("Only the candidate can do this.", "candidate_only");
  await requireApprovedBroker(user);
  if (!isUuid(clientId)) throw notFound();
  const client = await one<Client>(pool, `${CLIENT_SELECT} WHERE c.id = $1 AND c.broker_id = $2`, [clientId, user!.id]);
  if (!client) throw notFound();
  if (client.status !== "active" || !client.owner_user_id || client.owner_status !== "active") {
    throw forbidden("This client link is no longer active.", "delegation_inactive");
  }
  if (!scope) return { client, profileId: client.candidate_profile_id, permission: null };
  const perm = await one<BrokerPermission>(pool, "SELECT scope, fields, granted_at, revoked_at FROM broker_permissions WHERE client_id = $1 AND scope = $2 AND revoked_at IS NULL", [
    client.id,
    scope,
  ]);
  if (!perm) throw forbidden("The candidate has not given you permission for this.", "permission_missing");
  if (sections !== undefined && perm.fields.length) {
    const outside = [...new Set(sections)].filter((s) => !perm.fields.includes(s)).sort();
    if (outside.length) {
      throw new AppError("The candidate has not given you permission to edit these details.", "action_out_of_scope", 403, { sections: outside });
    }
  }
  return { client, profileId: client.candidate_profile_id, permission: perm };
}
