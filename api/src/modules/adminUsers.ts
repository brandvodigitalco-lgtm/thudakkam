/**
 * Admin API: accounts, roles, role permissions, deletion requests and the access review.
 * Port of backend/authentication/admin_api.py and access_review.py. Every change needs a reason
 * and is audited. Lists mask contact details; the full phone and email appear only on the audited
 * detail view, for admins holding `users.view_contact`.
 */
import { randomUUID } from "node:crypto";

import type { FastifyInstance, FastifyRequest } from "fastify";

import { codeChannel } from "../auth/otp.js";
import { route } from "../app.js";
import { CATALOGUE, PRIVILEGED_ROLES, requireAdmin, type AdminContext } from "../auth/permissions.js";
import { requestPasswordReset } from "../auth/service.js";
import { revokeAllSessions } from "../auth/sessions.js";
import { audit } from "../core/audit.js";
import { AppError, conflict, forbidden, notFound, ValidationError } from "../core/errors.js";
import { translate } from "../core/i18n.js";
import { paginate } from "../core/pagination.js";
import { getSetting } from "../core/settings.js";
import { choice, isUuid, parse, string } from "../core/validate.js";
import { one, pool, query, transaction, type Db } from "../db/pool.js";
import { isPrivileged, liftSuspensionsOnReactivation } from "../moderation/actions.js";
import { notify } from "../notifications/notify.js";
import { statusFor } from "../verification/services.js";

const USER = "authentication.user";
const ROLE = "authentication.role";
const ALL_ROLES = ["candidate", "guardian", "broker_owner", ...PRIVILEGED_ROLES] as const;
/** Permissions only super admins hold: nobody can raise their own privileges. */
const LOCKED = new Set(["roles.manage", "permissions.manage"]);

const CATALOGUE_INFO: Record<string, [string, string]> = {
  "dashboard.view": ["View the admin dashboard", "dashboard"],
  "audit.view": ["View the audit log", "dashboard"],
  "users.view": ["Search and view accounts (masked contact details)", "accounts"],
  "users.view_contact": ["See an account's full phone number and email", "accounts"],
  "users.suspend": ["Suspend and reinstate accounts", "accounts"],
  "users.deactivate": ["Deactivate accounts", "accounts"],
  "users.recovery": ["Start account recovery for a user", "accounts"],
  "users.deletion": ["Process account deletion requests", "accounts"],
  "roles.manage": ["Grant and remove admin roles", "administration"],
  "permissions.manage": ["Change admin role permissions", "administration"],
  "profiles.review": ["Review candidate profiles", "profiles"],
  "photos.review": ["Review profile photos", "profiles"],
  "verification.review": ["Decide identity verification cases", "verification"],
  "verification.documents": ["Open identity documents", "verification"],
  "reports.review": ["Review reports and complaints", "moderation"],
  "moderation.act": ["Warn, restrict or suspend accounts after a report", "moderation"],
  "support.view": ["View support cases", "support"],
  "support.manage": ["Assign, answer and resolve support cases", "support"],
  "brokers.view": ["View brokers", "brokers"],
  "brokers.decide": ["Approve, reject, suspend or deactivate brokers", "brokers"],
  "brokers.reports": ["Handle reports about brokers", "brokers"],
  "plans.manage": ["Manage plans and prices", "payments"],
  "payments.view": ["View payment orders and exceptions", "payments"],
  "payments.refund": ["Issue refunds (needs a fresh authenticator code)", "payments"],
  "subscriptions.view": ["View members' subscriptions", "payments"],
  "subscriptions.adjust": ["Adjust a member's subscription (with a reason)", "payments"],
  "content.manage": ["Edit content pages and translations", "configuration"],
  "reference.manage": ["Edit reference data", "configuration"],
  "settings.manage": ["Change platform settings and feature flags", "configuration"],
  "notifications.manage": ["Edit notification templates and send announcements", "configuration"],
};

// ------------------------------------------------------------------ account data

interface AccountRow {
  id: string;
  full_name: string;
  phone: string | null;
  email: string;
  status: string;
  preferred_language: string;
  roles: string[];
  mfa_enabled: boolean;
  created_at: Date;
  last_login: Date | null;
  locked_until: Date | null;
}

const ROLES_SQL = (alias: string) =>
  `COALESCE((SELECT array_agg(r.code ORDER BY r.code) FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = ${alias}.id AND ur.revoked_at IS NULL), '{}')`;

const ACCOUNT_SELECT = `SELECT u.id, u.full_name, u.phone, u.email, u.status, u.preferred_language, ${ROLES_SQL("u")} AS roles,
    EXISTS (SELECT 1 FROM mfa_devices d WHERE d.user_id = u.id AND d.confirmed_at IS NOT NULL) AS mfa_enabled,
    u.created_at, u.last_login, u.locked_until
  FROM users u`;

const maskPhone = (phone: string) => (phone.length > 6 ? `${phone.slice(0, 3)}******${phone.slice(-2)}` : "****");
function maskEmail(email: string): string {
  const at = email.indexOf("@");
  return at >= 0 && email.slice(at + 1) ? `${email.slice(0, 1)}***@${email.slice(at + 1)}` : "***";
}

const account = (row: AccountRow, fullContact = true) => ({
  id: row.id,
  full_name: row.full_name,
  phone: fullContact || !row.phone ? row.phone : maskPhone(row.phone),
  email: fullContact ? row.email : maskEmail(row.email),
  status: row.status,
  preferred_language: row.preferred_language,
  roles: row.roles,
  mfa_enabled: row.mfa_enabled,
  created_at: row.created_at,
  last_login: row.last_login,
  locked_until: row.locked_until,
});

async function accountRow(db: Db, userId: string): Promise<AccountRow> {
  const row = await one<AccountRow>(db, `${ACCOUNT_SELECT} WHERE u.id = $1`, [userId]);
  if (!row) throw notFound();
  return row;
}

function userParam(request: FastifyRequest): string {
  const id = (request.params as { user_id: string }).user_id;
  if (!isUuid(id)) throw notFound();
  return id.toLowerCase();
}

function reasonBody(body: unknown, required = false): { reason_code: string; reason_text: string } {
  return parse({ reason_code: string({ max: 60 }), reason_text: string({ max: 2000, required, allowBlank: !required }) }, body);
}

function guardTarget(admin: AdminContext, targetId: string, targetPrivileged: boolean): void {
  if (targetId === admin.user.id) throw forbidden("You cannot do this to your own account.", "self_action_forbidden");
  if (targetPrivileged && !admin.user.roles.has("super_admin")) throw forbidden("Only a super admin can change another admin account.");
}

/** Close guardian and broker links of a deactivated or deleted member (both directions). */
async function endLinks(db: Db, userId: string): Promise<{ guardian_links: number; broker_links: number }> {
  const guardians = await query(
    db,
    `UPDATE candidate_guardians SET status = 'revoked', updated_at = now()
      WHERE status = 'active' AND (guardian_id = $1 OR candidate_profile_id IN (SELECT id FROM candidate_profiles WHERE owner_user_id = $1)) RETURNING id`,
    [userId],
  );
  const brokers = await query(
    db,
    `UPDATE broker_clients SET status = 'closed', updated_at = now()
      WHERE status = 'active' AND (broker_id = $1 OR candidate_profile_id IN (SELECT id FROM candidate_profiles WHERE owner_user_id = $1)) RETURNING id`,
    [userId],
  );
  return { guardian_links: guardians.length, broker_links: brokers.length };
}

// ------------------------------------------------------------------ roles

async function roleData(db: Db, role: { id: string; code: string; name_en: string; name_ml: string }) {
  const known = new Set<string>(CATALOGUE);
  const perms =
    role.code === "super_admin"
      ? [...CATALOGUE].sort()
      : (await query<{ permission: string }>(db, "SELECT permission FROM role_permissions WHERE role_id = $1", [role.id])).map((r) => r.permission).filter((p) => known.has(p)).sort();
  const members = (await one<{ n: number }>(db, "SELECT count(*)::int AS n FROM user_roles WHERE role_id = $1 AND revoked_at IS NULL", [role.id]))!.n;
  return { code: role.code, name_en: role.name_en, name_ml: role.name_ml, editable: role.code !== "super_admin", permissions: perms, members };
}

// ------------------------------------------------------------------ access review

async function reviewRows() {
  const inactiveDays = Number(await getSetting("admin.access_review_inactive_days"));
  const users = await query<{ id: string; full_name: string; status: string; last_login: Date | null; last_activity: Date | null; mfa: boolean }>(
    pool,
    `SELECT u.id, u.full_name, u.status, u.last_login,
        (SELECT max(s.last_used_at) FROM user_sessions s WHERE s.user_id = u.id AND s.revoked_at IS NULL) AS last_activity,
        EXISTS (SELECT 1 FROM mfa_devices d WHERE d.user_id = u.id AND d.confirmed_at IS NOT NULL) AS mfa
       FROM users u
      WHERE EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id AND ur.revoked_at IS NULL AND r.code = ANY($1))
      ORDER BY u.full_name, u.id`,
    [[...PRIVILEGED_ROLES]],
  );
  const roles = await query<{ user_id: string; code: string; granted_at: Date; granted_by: string | null }>(
    pool,
    `SELECT ur.user_id, r.code, ur.granted_at, g.full_name AS granted_by
       FROM user_roles ur JOIN roles r ON r.id = ur.role_id LEFT JOIN users g ON g.id = ur.granted_by_id
      WHERE ur.revoked_at IS NULL AND r.code = ANY($1) AND ur.user_id = ANY($2) ORDER BY r.code`,
    [[...PRIVILEGED_ROLES], users.map((u) => u.id)],
  );
  const now = Date.now();
  return users.map((u) => {
    const seen = [u.last_login, u.last_activity].filter((d): d is Date => Boolean(d)).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
    const flags: string[] = [];
    if (!u.mfa) flags.push("no_mfa");
    if (!seen || now - seen.getTime() > inactiveDays * 86_400_000) flags.push("inactive");
    if (u.status !== "active") flags.push("account_not_active");
    return {
      id: u.id,
      name: u.full_name,
      status: u.status,
      roles: roles.filter((r) => r.user_id === u.id).map((r) => ({ code: r.code, granted_at: r.granted_at.toISOString(), granted_by: r.granted_by })),
      mfa_confirmed: u.mfa,
      last_seen_at: seen ? seen.toISOString() : null,
      flags,
    };
  });
}

// ------------------------------------------------------------------ deletion requests

interface DeletionRow {
  id: string;
  user_id: string;
  user_name: string;
  user_status: string;
  user_roles: string[];
  reason: string;
  status: string;
  created_at: Date;
  decided_at: Date | null;
  decided_by_id: string | null;
  decided_name: string | null;
  decision_note: string;
  purge_after: Date | null;
}

const DELETION_SELECT = `SELECT d.id, d.user_id, u.full_name AS user_name, u.status AS user_status, ${ROLES_SQL("u")} AS user_roles, d.reason, d.status,
    d.created_at, d.decided_at, d.decided_by_id, b.full_name AS decided_name, d.decision_note, d.purge_after
  FROM account_deletion_requests d JOIN users u ON u.id = d.user_id LEFT JOIN users b ON b.id = d.decided_by_id`;

const privileged = new Set<string>(PRIVILEGED_ROLES);
const deletionRow = (d: DeletionRow) => ({
  id: d.id,
  user: { id: d.user_id, name: d.user_name, status: d.user_status, roles: d.user_roles.filter((r) => !privileged.has(r)) },
  reason: d.reason,
  status: d.status,
  created_at: d.created_at,
  decided_at: d.decided_at,
  decided_by: d.decided_by_id ? d.decided_name : null,
  decision_note: d.decision_note,
  purge_after: d.purge_after,
});

export function registerAdminUsers(app: FastifyInstance): void {
  route(app, "GET", "admin/users/", "required", async (request) => {
    await requireAdmin(request.user, "users.view");
    const p = request.query as Record<string, string | undefined>;
    const where: string[] = ["true"];
    const params: unknown[] = [];
    const search = (p.search ?? "").trim();
    if (search) {
      params.push(search);
      const n = params.length;
      const like = `'%' || replace(replace(replace($${n}, '\\', '\\\\'), '%', '\\%'), '_', '\\_') || '%'`;
      where.push(`(u.full_name ILIKE ${like} OR u.email ILIKE ${like} OR u.phone ILIKE ${like})`);
    }
    if (p.status) {
      params.push(p.status);
      where.push(`u.status = $${params.length}`);
    }
    if (p.role) {
      params.push(p.role);
      where.push(`EXISTS (SELECT 1 FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = u.id AND ur.revoked_at IS NULL AND r.code = $${params.length})`);
    }
    const clause = where.join(" AND ");
    return paginate(
      request,
      async () => (await one<{ n: number }>(pool, `SELECT count(*)::int AS n FROM users u WHERE ${clause}`, params))!.n,
      async (limit, offset) => (await query<AccountRow>(pool, `${ACCOUNT_SELECT} WHERE ${clause} ORDER BY u.created_at DESC, u.id LIMIT ${limit} OFFSET ${offset}`, params)).map((r) => account(r, false)),
    );
  });

  route(app, "GET", "admin/users/:user_id/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "users.view");
    const row = await accountRow(pool, userParam(request));
    const fullContact = admin.permissions.has("users.view_contact");
    await audit(pool, "admin.user_viewed", { actorId: admin.user.id, actorRole: admin.role, targetType: USER, targetId: row.id, after: { contact_shown: fullContact } }, request);
    return { data: account(row, fullContact) };
  });

  route(app, "POST", "admin/users/:user_id/suspend/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "users.suspend");
    const body = reasonBody(request.body);
    const userId = userParam(request);
    await transaction(async (db) => {
      const row = await accountRow(db, userId);
      if (row.id === admin.user.id) throw forbidden("You cannot suspend your own account.", "self_action_forbidden");
      if ((await isPrivileged(db, row.id)) && !admin.user.roles.has("super_admin")) throw forbidden("Only a super admin can suspend another admin.");
      const locked = await one<{ status: string }>(db, "SELECT status FROM users WHERE id = $1 FOR UPDATE", [row.id]);
      if (locked!.status === "suspended") throw conflict("This account is already suspended.", "invalid_transition");
      await query(db, "UPDATE users SET status = 'suspended', updated_at = now() WHERE id = $1", [row.id]);
      const revoked = await revokeAllSessions(db, row.id, "suspended");
      await audit(
        db,
        "admin.user_suspended",
        {
          actorId: admin.user.id,
          actorRole: admin.role,
          targetType: USER,
          targetId: row.id,
          reasonCode: body.reason_code,
          reasonText: body.reason_text,
          before: { status: locked!.status },
          after: { status: "suspended", sessions_revoked: revoked },
        },
        request,
      );
      await notify(db, row.id, "account", "account.suspended.title", "account.suspended.body");
    });
    return { data: account(await accountRow(pool, userId)), message: "The account has been suspended." };
  });

  route(app, "POST", "admin/users/:user_id/reactivate/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "users.suspend");
    const body = reasonBody(request.body);
    const userId = userParam(request);
    await transaction(async (db) => {
      const row = await accountRow(db, userId);
      const locked = (await one<{ status: string }>(db, "SELECT status FROM users WHERE id = $1 FOR UPDATE", [row.id]))!;
      const allowed = ["suspended", ...(admin.permissions.has("users.deactivate") ? ["deactivated"] : [])];
      if (!allowed.includes(locked.status)) throw conflict("Only suspended accounts can be reactivated.", "invalid_transition");
      if ((await isPrivileged(db, row.id)) && !admin.user.roles.has("super_admin")) throw forbidden("Only a super admin can reactivate an admin account.");
      await liftSuspensionsOnReactivation(db, row.id, admin.user.id, body.reason_text || "reactivated");
      await query(db, "UPDATE users SET status = 'active', locked_until = NULL, failed_login_count = 0, updated_at = now() WHERE id = $1", [row.id]);
      await audit(
        db,
        "admin.user_reactivated",
        {
          actorId: admin.user.id,
          actorRole: admin.role,
          targetType: USER,
          targetId: row.id,
          reasonCode: body.reason_code,
          reasonText: body.reason_text,
          before: { status: locked.status },
          after: { status: "active" },
        },
        request,
      );
      await notify(db, row.id, "account", "account.reactivated.title", "account.reactivated.body");
    });
    return { data: account(await accountRow(pool, userId)), message: "The account has been reactivated." };
  });

  route(app, "POST", "admin/users/:user_id/roles/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "roles.manage");
    const input = (request.body && typeof request.body === "object" && !Array.isArray(request.body) ? request.body : {}) as Record<string, unknown>;
    const body = parse({ reason_code: string({ max: 60 }), reason_text: string({ max: 2000, required: false, allowBlank: true }), role: choice(ALL_ROLES) }, input);
    const userId = userParam(request);
    await transaction(async (db) => {
      const row = await accountRow(db, userId);
      if (row.id === admin.user.id) throw forbidden("You cannot change your own roles.", "self_action_forbidden");
      if (row.roles.includes(body.role)) throw conflict("The user already has this role.");
      await query(
        db,
        `INSERT INTO user_roles (id, created_at, updated_at, granted_at, revoked_at, granted_by_id, revoked_by_id, role_id, user_id)
         SELECT $1, now(), now(), now(), NULL, $2, NULL, id, $3 FROM roles WHERE code = $4`,
        [randomUUID(), admin.user.id, row.id, body.role],
      );
      // Existing sessions lack MFA for the new privilege; force a fresh sign-in.
      if ((PRIVILEGED_ROLES as readonly string[]).includes(body.role)) await revokeAllSessions(db, row.id, "privilege_change");
      await audit(
        db,
        "admin.role_granted",
        { actorId: admin.user.id, actorRole: admin.role, targetType: USER, targetId: row.id, reasonCode: body.reason_code, reasonText: body.reason_text, after: { role: body.role } },
        request,
      );
    });
    return { data: account(await accountRow(pool, userId)), message: "Role granted." };
  });

  route(app, "DELETE", "admin/users/:user_id/roles/:role_code/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "roles.manage");
    const body = reasonBody(request.body);
    const userId = userParam(request);
    const roleCode = (request.params as { role_code: string }).role_code;
    await transaction(async (db) => {
      const row = await accountRow(db, userId);
      if (row.id === admin.user.id && roleCode === "super_admin") throw forbidden("You cannot remove your own super admin role.", "self_action_forbidden");
      const updated = await query(
        db,
        `UPDATE user_roles SET revoked_at = now(), revoked_by_id = $3, updated_at = now()
          WHERE user_id = $1 AND revoked_at IS NULL AND role_id IN (SELECT id FROM roles WHERE code = $2) RETURNING id`,
        [row.id, roleCode, admin.user.id],
      );
      if (!updated.length) throw new AppError("The user does not have this role.", "not_found", 404);
      await revokeAllSessions(db, row.id, "privilege_change");
      await audit(
        db,
        "admin.role_revoked",
        { actorId: admin.user.id, actorRole: admin.role, targetType: USER, targetId: row.id, reasonCode: body.reason_code, reasonText: body.reason_text, before: { role: roleCode } },
        request,
      );
    });
    return { data: account(await accountRow(pool, userId)), message: "Role removed." };
  });

  route(app, "GET", "admin/roles/", "required", async (request) => {
    await requireAdmin(request.user, "roles.manage", "permissions.manage");
    const roles = await query<{ id: string; code: string; name_en: string; name_ml: string }>(pool, "SELECT id, code, name_en, name_ml FROM roles WHERE is_privileged ORDER BY code");
    const data = [];
    for (const role of roles) data.push(await roleData(pool, role));
    const catalogue = Object.entries(CATALOGUE_INFO).map(([code, [label, area]]) => ({ code, label: translate(request.lang, label), area, locked: LOCKED.has(code) }));
    return { data: { roles: data, catalogue } };
  });

  route(app, "PUT", "admin/roles/:role_code/permissions/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "permissions.manage");
    const input = (request.body && typeof request.body === "object" && !Array.isArray(request.body) ? request.body : {}) as Record<string, unknown>;
    const body = reasonBody(input);
    const list = input.permissions;
    if (!Array.isArray(list)) throw new ValidationError({ permissions: [list === undefined ? "This field is required." : 'Expected a list of items but got type "' + typeof list + '".'] });
    if (list.some((p) => typeof p !== "string" || p.length > 60)) throw new ValidationError({ permissions: ["Not a valid string."] });
    const roleCode = (request.params as { role_code: string }).role_code;
    const role = await one<{ id: string; code: string; name_en: string; name_ml: string }>(pool, "SELECT id, code, name_en, name_ml FROM roles WHERE code = $1 AND is_privileged", [roleCode]);
    if (!role) throw notFound();
    if (role.code === "super_admin") throw forbidden("The super admin role always has every permission.", "role_not_editable");
    if (admin.user.roles.has(role.code)) throw forbidden("You cannot change the permissions of a role you hold.", "self_action_forbidden");
    const wanted = new Set(list as string[]);
    const known = new Set<string>(CATALOGUE);
    const unknown = [...wanted].filter((p) => !known.has(p)).sort();
    if (unknown.length) throw new AppError("Unknown permission.", "unknown_permission", 400, { permissions: unknown });
    const locked = [...wanted].filter((p) => LOCKED.has(p)).sort();
    if (locked.length) throw new AppError("This permission is reserved for super admins.", "permission_locked", 403, { permissions: locked });
    await transaction(async (db) => {
      await query(db, "SELECT id FROM roles WHERE id = $1 FOR UPDATE", [role.id]);
      const before = (await query<{ permission: string }>(db, "SELECT permission FROM role_permissions WHERE role_id = $1", [role.id])).map((r) => r.permission);
      await query(db, "DELETE FROM role_permissions WHERE role_id = $1 AND NOT (permission = ANY($2))", [role.id, [...wanted]]);
      for (const perm of [...wanted].filter((p) => !before.includes(p)).sort()) {
        await query(db, "INSERT INTO role_permissions (id, created_at, updated_at, permission, granted_by_id, role_id) VALUES ($1, now(), now(), $2, $3, $4)", [
          randomUUID(),
          perm,
          admin.user.id,
          role.id,
        ]);
      }
      await audit(
        db,
        "admin.role_permissions_changed",
        {
          actorId: admin.user.id,
          actorRole: admin.role,
          targetType: ROLE,
          targetId: role.id,
          reasonCode: body.reason_code,
          reasonText: body.reason_text,
          before: { permissions: before.sort() },
          after: { permissions: [...wanted].sort() },
        },
        request,
      );
    });
    return { data: await roleData(pool, role), message: "Role permissions saved." };
  });

  route(app, "POST", "admin/users/:user_id/deactivate/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "users.deactivate");
    const body = reasonBody(request.body, true);
    const userId = userParam(request);
    await transaction(async (db) => {
      const row = await accountRow(db, userId);
      guardTarget(admin, row.id, await isPrivileged(db, row.id));
      const locked = (await one<{ status: string }>(db, "SELECT status FROM users WHERE id = $1 FOR UPDATE", [row.id]))!;
      if (locked.status !== "active" && locked.status !== "suspended") throw conflict("This account cannot be deactivated.", "invalid_transition");
      await query(db, "UPDATE users SET status = 'deactivated', updated_at = now() WHERE id = $1", [row.id]);
      const revoked = await revokeAllSessions(db, row.id, "deactivated");
      const links = await endLinks(db, row.id);
      await audit(
        db,
        "admin.user_deactivated",
        {
          actorId: admin.user.id,
          actorRole: admin.role,
          targetType: USER,
          targetId: row.id,
          reasonCode: body.reason_code,
          reasonText: body.reason_text,
          before: { status: locked.status },
          after: { status: "deactivated", sessions_revoked: revoked, ...links },
        },
        request,
      );
      await notify(db, row.id, "account", "account.deactivated.title", "account.deactivated.body");
    });
    return { data: account(await accountRow(pool, userId), false), message: "The account has been deactivated." };
  });

  route(app, "POST", "admin/users/:user_id/recovery/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "users.recovery");
    const body = reasonBody(request.body, true);
    const userId = userParam(request);
    const row = await accountRow(pool, userId);
    guardTarget(admin, row.id, await isPrivileged(pool, row.id));
    if (row.status !== "active") throw conflict("Recovery is only possible for active accounts.", "invalid_transition");
    const recent = (await one<{ n: number }>(
      pool,
      "SELECT count(*)::int AS n FROM audit_logs WHERE action = 'admin.recovery_started' AND target_id = $1 AND occurred_at >= now() - interval '1 day'",
      [row.id],
    ))!.n;
    if (recent >= 3) throw new AppError("Recovery was started too often today for this account.", "rate_limited", 429);
    const revoked = await transaction(async (db) => {
      const count = await revokeAllSessions(db, row.id, "admin_recovery");
      await audit(
        db,
        "admin.recovery_started",
        { actorId: admin.user.id, actorRole: admin.role, targetType: USER, targetId: row.id, reasonCode: body.reason_code, reasonText: body.reason_text, after: { sessions_revoked: count } },
        request,
      );
      await notify(db, row.id, "security", "account.recovery.title", "account.recovery.body");
      return count;
    });
    // One code to the registered mobile and one to the email (D-16 recovery). Never returned here.
    await requestPasswordReset(row.phone ?? row.email, request);
    return {
      data: { sessions_revoked: revoked },
      message:
        codeChannel() === "email"
          ? "A recovery code has been sent to the member's own email."
          : "Recovery codes have been sent to the member's own mobile number and email.",
    };
  });

  route(app, "GET", "admin/users/:user_id/history/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "users.view");
    const userId = userParam(request);
    const user = await one<{ id: string; status: string; created_at: Date; deleted_at: Date | null; roles: string[] }>(
      pool,
      `SELECT u.id, u.status, u.created_at, u.deleted_at, ${ROLES_SQL("u")} AS roles FROM users u WHERE u.id = $1`,
      [userId],
    );
    if (!user) throw notFound();
    const profile = await one<{ id: string; profile_code: string; status: string }>(pool, "SELECT id, profile_code, status FROM candidate_profiles WHERE owner_user_id = $1", [userId]);
    const reviews = profile
      ? await query(pool, "SELECT decision, reason, created_at FROM profile_reviews WHERE profile_id = $1 ORDER BY created_at DESC LIMIT 10", [profile.id])
      : [];
    const verification = user.roles.includes("candidate") ? await statusFor(userId) : null;
    const counts = (await one<{ total: number; open: number }>(
      pool,
      "SELECT count(*)::int AS total, count(*) FILTER (WHERE status IN ('open', 'under_review'))::int AS open FROM reports WHERE target_user_id = $1",
      [userId],
    ))!;
    const data: Record<string, unknown> = {
      user: { id: user.id, status: user.status, roles: user.roles, created_at: user.created_at, deleted_at: user.deleted_at },
      profile: profile ? { id: profile.id, profile_code: profile.profile_code, status: profile.status, reviews } : null,
      verification: verification ? { status: verification.status, verified: verification.verified } : null,
      moderation_actions: await query(pool, "SELECT id, action, created_at, ends_at, lifted_at FROM moderation_actions WHERE target_user_id = $1 ORDER BY created_at DESC LIMIT 20", [userId]),
      reports_against: counts.total,
      open_reports_against: counts.open,
      deletion_requests: await query(pool, "SELECT id, status, created_at, decided_at FROM account_deletion_requests WHERE user_id = $1 ORDER BY created_at DESC LIMIT 5", [userId]),
    };
    if (admin.permissions.has("support.view")) {
      data.support_cases = await query(pool, "SELECT id, subject, status, created_at FROM support_cases WHERE requester_id = $1 ORDER BY created_at DESC LIMIT 10", [userId]);
    }
    if (admin.permissions.has("audit.view")) {
      data.audit = await query(pool, "SELECT action, occurred_at, actor_role, reason_code FROM audit_logs WHERE target_id = $1 ORDER BY occurred_at DESC LIMIT 50", [userId]);
    }
    return { data };
  });

  route(app, "GET", "admin/deletion-requests/", "required", async (request) => {
    await requireAdmin(request.user, "users.deletion");
    const status = (request.query as Record<string, string | undefined>).status ?? "pending";
    return paginate(
      request,
      async () => (await one<{ n: number }>(pool, "SELECT count(*)::int AS n FROM account_deletion_requests WHERE status = $1", [status]))!.n,
      async (limit, offset) => (await query<DeletionRow>(pool, `${DELETION_SELECT} WHERE d.status = $1 ORDER BY d.created_at, d.id LIMIT ${limit} OFFSET ${offset}`, [status])).map(deletionRow),
    );
  });

  route(app, "POST", "admin/deletion-requests/:id/decision/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "users.deletion");
    const id = (request.params as { id: string }).id;
    if (!isUuid(id)) throw notFound();
    const body = parse({ decision: choice(["complete", "decline"] as const), note: string({ max: 500, required: false, allowBlank: true }) }, request.body);
    const note = body.note.trim();
    if (body.decision === "decline" && !note) throw new AppError("Give a reason for this decision.", "reason_required");
    await transaction(async (db) => {
      const req = await one<{ id: string; user_id: string; status: string }>(db, "SELECT id, user_id, status FROM account_deletion_requests WHERE id = $1 FOR UPDATE", [id]);
      if (!req) throw notFound();
      if (req.status !== "pending") throw conflict("This request has already been handled.", "invalid_state");
      guardTarget(admin, req.user_id, await isPrivileged(db, req.user_id));
      let after: Record<string, unknown> = {};
      let status: string;
      if (body.decision === "complete") {
        status = "completed";
        await query(db, "UPDATE account_deletion_requests SET status = 'completed', decided_by_id = $2, decided_at = now(), decision_note = $3, purge_after = now() + interval '30 days', updated_at = now() WHERE id = $1", [
          id,
          admin.user.id,
          note,
        ]);
        await query(db, "UPDATE users SET status = 'deleted', deleted_at = now(), updated_at = now() WHERE id = $1", [req.user_id]);
        // A deleted member's success stories come down at once.
        await query(db, "UPDATE success_stories SET status = 'withdrawn', published_at = NULL, updated_at = now() WHERE submitted_by_id = $1 AND status IN ('pending', 'approved')", [req.user_id]);
        after = { sessions_revoked: await revokeAllSessions(db, req.user_id, "account_deleted"), ...(await endLinks(db, req.user_id)) };
      } else {
        status = "declined";
        await query(db, "UPDATE account_deletion_requests SET status = 'declined', decided_by_id = $2, decided_at = now(), decision_note = $3, updated_at = now() WHERE id = $1", [
          id,
          admin.user.id,
          note,
        ]);
        await notify(db, req.user_id, "account", "account.deletion_declined.title", "account.deletion_declined.body");
      }
      await audit(
        db,
        body.decision === "complete" ? "admin.deletion_completed" : "admin.deletion_declined",
        { actorId: admin.user.id, actorRole: admin.role, targetType: USER, targetId: req.user_id, reasonText: note, after: { request_id: id, status, ...after } },
        request,
      );
    });
    return { data: deletionRow((await one<DeletionRow>(pool, `${DELETION_SELECT} WHERE d.id = $1`, [id]))!) };
  });

  route(app, "GET", "admin/access-review/", "required", async (request) => {
    await requireAdmin(request.user, "roles.manage");
    const rows = await reviewRows();
    return {
      data: {
        generated_at: new Date().toISOString(),
        inactive_days: await getSetting("admin.access_review_inactive_days"),
        accounts: rows,
        flagged: rows.filter((r) => r.flags.length).length,
      },
    };
  });

  route(app, "POST", "admin/access-review/", "required", async (request) => {
    const admin = await requireAdmin(request.user, "roles.manage");
    const body = parse({ note: string({ max: 1000, required: false, allowBlank: true }) }, request.body);
    const rows = await reviewRows();
    const summary = { accounts: rows.length, flagged: Object.fromEntries(rows.filter((r) => r.flags.length).map((r) => [r.id, r.flags])) };
    await audit(pool, "admin.access_review.completed", { actorId: admin.user.id, actorRole: "super_admin", reasonText: body.note, after: summary }, request);
    return { data: summary, message: "The access review was recorded.", status: 201 };
  });
}
