import { one, query, type Db } from "../db/pool.js";

export const PRIVILEGED_ROLES = new Set(["moderator", "verification_officer", "finance_admin", "support_admin", "super_admin"]);
export const SELF_REGISTRATION_ROLES = ["candidate", "guardian", "broker_owner"] as const;

export interface UserRow {
  id: string;
  password: string;
  phone: string | null;
  email: string;
  email_verified_at: Date | null;
  phone_verified_at: Date | null;
  full_name: string;
  preferred_language: "en" | "ml";
  status: "active" | "suspended" | "deactivated" | "deleted";
  failed_login_count: number;
  locked_until: Date | null;
  created_at: Date;
}

const USER_COLUMNS =
  "id, password, phone, email, email_verified_at, phone_verified_at, full_name, preferred_language, status, failed_login_count, locked_until, created_at";

export async function userById(db: Db, id: string): Promise<UserRow | undefined> {
  return one<UserRow>(db, `SELECT ${USER_COLUMNS} FROM users WHERE id = $1`, [id]);
}

export async function userByPhone(db: Db, phone: string): Promise<UserRow | undefined> {
  return one<UserRow>(db, `SELECT ${USER_COLUMNS} FROM users WHERE phone = $1`, [phone]);
}

export async function userByEmail(db: Db, email: string): Promise<UserRow | undefined> {
  return one<UserRow>(db, `SELECT ${USER_COLUMNS} FROM users WHERE upper(email) = upper($1) LIMIT 1`, [email]);
}

export async function roleCodes(db: Db, userId: string): Promise<Set<string>> {
  const rows = await query<{ code: string }>(
    db,
    "SELECT r.code FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = $1 AND ur.revoked_at IS NULL",
    [userId],
  );
  return new Set(rows.map((row) => row.code));
}

export const isActive = (user: Pick<UserRow, "status">) => user.status === "active";
export const isLocked = (user: Pick<UserRow, "locked_until">, now = new Date()) =>
  user.locked_until !== null && user.locked_until > now;
export const isPrivileged = (roles: Set<string>) => [...roles].some((code) => PRIVILEGED_ROLES.has(code));
/** Django marks an account without a password with a hash starting "!". */
export const hasUsablePassword = (user: Pick<UserRow, "password">) => Boolean(user.password) && !user.password.startsWith("!");

/** Workspaces shown by auth/me (same rules as the Django MeSerializer). */
export function workspaces(roles: Set<string>): string[] {
  const spaces: string[] = [];
  if (roles.has("candidate")) spaces.push("candidate");
  if (roles.has("guardian")) spaces.push("guardian");
  if (roles.has("broker_owner") || roles.has("broker_staff")) spaces.push("broker");
  if (isPrivileged(roles)) spaces.push("admin");
  return spaces;
}
