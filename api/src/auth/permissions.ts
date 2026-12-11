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
