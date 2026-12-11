import { forbidden, notAuthenticated } from "../core/errors.js";
import type { AuthUser } from "../core/request.js";
import { query, type Db } from "../db/pool.js";

/** Every admin permission (same catalogue as the Django backend). */
export const CATALOGUE = [
  "audit.view", "brokers.decide", "brokers.reports", "brokers.view", "content.manage", "dashboard.view", "moderation.act",
  "notifications.manage", "payments.refund", "payments.view", "permissions.manage", "photos.review", "plans.manage",
  "profiles.review", "reference.manage", "reports.review", "roles.manage", "settings.manage", "subscriptions.adjust",
  "subscriptions.view", "support.manage", "support.view", "users.deactivate", "users.deletion", "users.recovery",
  "users.suspend", "users.view", "users.view_contact", "verification.documents", "verification.review",
] as const;

/** Permissions held through active admin roles. super_admin holds them all. */
export async function adminPermissions(db: Db, roles: Set<string>): Promise<string[]> {
  if (roles.has("super_admin")) return [...CATALOGUE].sort();
  if (!roles.size) return [];
  const rows = await query<{ permission: string }>(
    db,
    "SELECT DISTINCT rp.permission FROM role_permissions rp JOIN roles r ON r.id = rp.role_id WHERE r.code = ANY($1) AND r.is_privileged",
    [[...roles]],
  );
  const known = new Set<string>(CATALOGUE);
  return rows.map((row) => row.permission).filter((p) => known.has(p)).sort();
}

/** Member roles (Django `IsMember`): an active candidate, guardian or broker account. */
export const MEMBER_ROLES = ["candidate", "guardian", "broker_owner"] as const;

export function requireMember(user: AuthUser | null | undefined): AuthUser {
  if (!user) throw notAuthenticated();
  if (!MEMBER_ROLES.some((role) => user.roles.has(role))) throw forbidden();
  return user;
}

/** An active account holding `role` (Django `IsCandidate` / `IsGuardian` / `IsBroker`). */
export function requireRole(user: AuthUser | null | undefined, role: "candidate" | "guardian" | "broker_owner"): AuthUser {
  if (!user) throw notAuthenticated();
  if (!user.roles.has(role)) throw forbidden();
  return user;
}
