import { AppError, forbidden, notAuthenticated } from "../core/errors.js";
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

/** Roles that open the admin API (Django PRIVILEGED_ROLES). */
export const PRIVILEGED_ROLES = ["moderator", "verification_officer", "finance_admin", "support_admin", "super_admin"] as const;

export interface AdminContext {
  user: AuthUser;
  permissions: Set<string>;
  /** The caller's privileged roles, comma-joined (the audit `actor_role`). */
  role: string;
}

/**
 * Admin API gate (Django IsPrivilegedWithMFA + HasAdminPermission): a privileged role, a session
 * that completed authenticator verification, and at least one of `perms`. Re-read per request.
 */
export async function requireAdmin(user: AuthUser | null | undefined, ...perms: (typeof CATALOGUE)[number][]): Promise<AdminContext> {
  if (!user) throw notAuthenticated();
  const privileged = PRIVILEGED_ROLES.filter((role) => user.roles.has(role));
  if (!privileged.length) throw forbidden();
  if (!user.amr.includes("mfa")) throw new AppError("Authenticator verification is required.", "mfa_required", 401);
  const { pool } = await import("../db/pool.js");
  const permissions = new Set(await adminPermissions(pool, user.roles));
  if (perms.length && !perms.some((p) => permissions.has(p))) throw forbidden();
  return { user, permissions, role: [...privileged].sort().join(",") };
}
