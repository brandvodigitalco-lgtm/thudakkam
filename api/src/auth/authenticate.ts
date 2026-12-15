/**
 * Bearer-token authentication, checked on every request (like the Django backend's
 * SessionAwareJWTAuthentication): the token must be a valid access token, its session must not be
 * revoked and the account must be active. So sign-out, "sign out everywhere", suspension and
 * refresh-token theft take effect on the very next request. Admin (MFA) sessions also expire
 * after the admin idle timeout.
 */
import type { FastifyRequest } from "fastify";

import { AppError } from "../core/errors.js";
import type { AuthUser } from "../core/request.js";
import { getSetting } from "../core/settings.js";
import { one, pool } from "../db/pool.js";
import { verifyToken } from "./jwt.js";
import { roleCodes } from "./users.js";

const TOUCH_INTERVAL_MS = 60_000;

const tokenInvalid = () => new AppError("Given token not valid for any token type", "token_not_valid", 401);

export async function authenticate(request: FastifyRequest): Promise<AuthUser | null> {
  const header = request.headers.authorization;
  if (!header) return null;
  const [scheme, raw, ...rest] = header.trim().split(/\s+/);
  if (scheme !== "Bearer") return null; // other schemes are ignored, as in simplejwt
  if (!raw || rest.length) throw new AppError("Authorization header must contain two space-delimited values", "bad_authorization_header", 401);

  const claims = await verifyToken(raw, "access");
  if (!claims) throw tokenInvalid();

  const row = await one<{
    status: string;
    session_user: string | null;
    revoked_at: Date | null;
    last_used_at: Date | null;
    amr: string[] | null;
  }>(
    pool,
    `SELECT u.status, s.user_id AS session_user, s.revoked_at, s.last_used_at, s.amr
       FROM users u LEFT JOIN user_sessions s ON s.id = $2 AND s.user_id = u.id
      WHERE u.id = $1`,
    [claims.user_id, claims.sid ?? "00000000-0000-0000-0000-000000000000"],
  );
  if (!row) throw new AppError("User not found", "user_not_found", 401);
  if (!row.session_user || row.revoked_at) {
    throw new AppError("Your session has ended. Please sign in again.", "session_revoked", 401);
  }
  if (row.status !== "active") throw new AppError("This account is not active.", "account_suspended", 401);

  const now = Date.now();
  const lastUsed = row.last_used_at?.getTime() ?? 0;
  if ((row.amr ?? []).includes("mfa")) {
    const idleMs = (await getSetting("auth.admin_idle_timeout_minutes")) * 60_000;
    if (now - lastUsed > idleMs) {
      await pool.query("UPDATE user_sessions SET revoked_at = now(), revoked_reason = 'idle_timeout' WHERE id = $1", [claims.sid]);
      throw new AppError("Your session timed out. Please sign in again.", "session_expired", 401);
    }
  }
  if (now - lastUsed > TOUCH_INTERVAL_MS) {
    await pool.query("UPDATE user_sessions SET last_used_at = now() WHERE id = $1", [claims.sid]);
  }
  return { id: claims.user_id, sessionId: claims.sid, roles: await roleCodes(pool, claims.user_id), amr: row.amr ?? [] };
}
