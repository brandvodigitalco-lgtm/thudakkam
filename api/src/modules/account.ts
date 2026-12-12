/**
 * Signed-in account security: password change, email change, push device tokens and account
 * deletion requests. Same rules as the Django views: changes need the current password and/or
 * a step-up code sent to the registered mobile, and are audited.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";

import { route } from "../app.js";
import { codeDestination, verifyOtp } from "../auth/otp.js";
import { checkPassword, checkPasswordPolicy, makePassword } from "../auth/passwords.js";
import { requireMember } from "../auth/permissions.js";
import { registerFailure } from "../auth/service.js";
import { revokeAllSessions } from "../auth/sessions.js";
import { userById, type UserRow } from "../auth/users.js";
import { audit } from "../core/audit.js";
import { AppError, conflict, notFound, ValidationError } from "../core/errors.js";
import { choice, digits, email, parse, string } from "../core/validate.js";
import { one, pool, query, transaction } from "../db/pool.js";
import { notify } from "../notifications/notify.js";
import { meData } from "./auth.js";

const wrongPassword = () => new ValidationError({ current_password: ["Your current password is incorrect."] });

async function currentUser(request: FastifyRequest): Promise<UserRow> {
  const user = await userById(pool, request.user!.id);
  if (!user) throw new AppError("User not found", "user_not_found", 401);
  return user;
}

const stepUp = (user: UserRow, code: string) => verifyOtp(codeDestination(user), "step_up", code);

interface DeletionRow {
  id: string;
  status: string;
  created_at: Date;
  decided_at: Date | null;
  decision_note: string;
}

const deletionData = (row: DeletionRow | undefined) =>
  row
    ? { id: row.id, status: row.status, created_at: row.created_at, decided_at: row.decided_at, decision_note: row.status === "declined" ? row.decision_note : "" }
    : null;

const DELETION_COLUMNS = "id, status, created_at, decided_at, decision_note";

export function registerAccount(app: FastifyInstance): void {
  route(app, "POST", "auth/password/", "required", async (request) => {
    const body = parse({ code: digits(6), current_password: string({ max: 128 }), new_password: string({ max: 128 }) }, request.body);
    const user = await currentUser(request);
    checkPasswordPolicy(body.new_password, user);
    await stepUp(user, body.code);
    if (!(await checkPassword(body.current_password, user.password))) {
      await registerFailure(user);
      throw wrongPassword();
    }
    const hash = await makePassword(body.new_password);
    const revoked = await transaction(async (db) => {
      await query(db, "UPDATE users SET password = $2, updated_at = now() WHERE id = $1", [user.id, hash]);
      const count = await revokeAllSessions(db, user.id, "password_changed", request.user!.sessionId);
      await audit(db, "auth.password_changed", { actorId: user.id, targetType: "authentication.user", targetId: user.id, after: { sessions_revoked: count } }, request);
      await notify(db, user.id, "security", "security.password_changed.title", "security.password_changed.body");
      return count;
    });
    return { data: { other_sessions_signed_out: revoked }, message: "Your password has been changed. Other devices have been signed out." };
  });

  route(app, "POST", "auth/email/change/", "required", async (request) => {
    const body = parse({ code: digits(6), email: email(), current_password: string({ max: 128 }) }, request.body);
    const user = await currentUser(request);
    const address = body.email.trim().toLowerCase();
    if (await one(pool, "SELECT 1 FROM users WHERE upper(email) = upper($1) AND id <> $2", [address, user.id])) {
      throw conflict("This email address is already registered.", "email_taken");
    }
    if (!(await checkPassword(body.current_password, user.password))) throw wrongPassword();
    await stepUp(user, body.code);
    await transaction(async (db) => {
      try {
        await query(db, "UPDATE users SET email = $2, email_verified_at = NULL, updated_at = now() WHERE id = $1", [user.id, address]);
      } catch (error) {
        if ((error as { code?: string }).code === "23505") throw conflict("This email address is already registered.", "email_taken");
        throw error;
      }
      await audit(db, "auth.email_changed", { actorId: user.id, targetType: "authentication.user", targetId: user.id, before: { email: user.email }, after: { email: address } }, request);
      await notify(db, user.id, "security", "security.email_changed.title", "security.email_changed.body");
    });
    return { data: await meData(user.id), message: "Your email address has been updated." };
  });

  route(app, "POST", "devices/", "required", async (request) => {
    const body = parse(
      { platform: choice(["android", "ios", "web"] as const), token: string({ max: 512 }), app_version: string({ max: 40, required: false, allowBlank: true }) },
      request.body,
    );
    // The token belongs to the physical device: whoever signs in on it now receives its notifications.
    const device = await one(
      pool,
      `INSERT INTO device_tokens (id, created_at, updated_at, platform, token, app_version, last_seen_at, revoked_at, user_id)
       VALUES (gen_random_uuid(), now(), now(), $1, $2, $3, now(), NULL, $4)
       ON CONFLICT (token) DO UPDATE SET user_id = EXCLUDED.user_id, platform = EXCLUDED.platform, app_version = EXCLUDED.app_version,
         last_seen_at = now(), revoked_at = NULL, updated_at = now()
       RETURNING id, platform, token, app_version, last_seen_at`,
      [body.platform, body.token, body.app_version ?? "", request.user!.id],
    );
    return { data: device, status: 201 };
  });

  route(app, "DELETE", "devices/:deviceId/", "required", async (request) => {
    const { deviceId } = request.params as { deviceId: string };
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(deviceId)) throw notFound();
    const updated = await pool.query("UPDATE device_tokens SET revoked_at = now(), updated_at = now() WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL", [
      deviceId,
      request.user!.id,
    ]);
    if (!updated.rowCount) throw notFound();
    return { data: null };
  });

  route(app, "GET", "account/deletion-request/", "required", async (request) => {
    const user = requireMember(request.user);
    const row = await one<DeletionRow>(pool, `SELECT ${DELETION_COLUMNS} FROM account_deletion_requests WHERE user_id = $1 ORDER BY created_at DESC LIMIT 1`, [user.id]);
    return { data: deletionData(row) };
  });

  route(app, "POST", "account/deletion-request/", "required", async (request) => {
    const member = requireMember(request.user);
    const body = parse({ current_password: string({ max: 128, trim: false }), reason: string({ max: 500, required: false, allowBlank: true }) }, request.body);
    const user = await currentUser(request);
    if (!(await checkPassword(body.current_password, user.password))) throw wrongPassword();
    const row = await transaction(async (db) => {
      let created: DeletionRow | undefined;
      try {
        created = await one<DeletionRow>(
          db,
          `INSERT INTO account_deletion_requests (id, created_at, updated_at, reason, status, decided_at, decision_note, purge_after, decided_by_id, user_id)
           VALUES (gen_random_uuid(), now(), now(), $1, 'pending', NULL, '', NULL, NULL, $2) RETURNING ${DELETION_COLUMNS}`,
          [(body.reason ?? "").trim(), member.id],
        );
      } catch (error) {
        if ((error as { code?: string }).code === "23505") throw conflict("Your deletion request is already being processed.", "deletion_pending");
        throw error;
      }
      await audit(db, "account.deletion_requested", { actorId: member.id, targetType: "authentication.user", targetId: member.id }, request);
      return created;
    });
    return { data: deletionData(row), message: "We have received your request to delete your account.", status: 201 };
  });

  route(app, "DELETE", "account/deletion-request/", "required", async (request) => {
    const member = requireMember(request.user);
    const row = await transaction(async (db) => {
      const cancelled = await one<DeletionRow>(
        db,
        `UPDATE account_deletion_requests SET status = 'cancelled', updated_at = now()
          WHERE user_id = $1 AND status = 'pending' RETURNING ${DELETION_COLUMNS}`,
        [member.id],
      );
      if (!cancelled) throw new AppError("There is no pending request.", "not_found", 404);
      await audit(db, "account.deletion_cancelled", { actorId: member.id, targetType: "authentication.user", targetId: member.id }, request);
      return cancelled;
    });
    return { data: deletionData(row), message: "Your deletion request has been cancelled." };
  });
}
