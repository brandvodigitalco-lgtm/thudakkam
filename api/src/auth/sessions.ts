import { randomUUID } from "node:crypto";

import type { FastifyRequest } from "fastify";

import { audit } from "../core/audit.js";
import { AppError } from "../core/errors.js";
import { describeUserAgent, userAgent } from "../core/request.js";
import { one, query, transaction, type Db } from "../db/pool.js";
import { blacklist, isBlacklisted, issueTokens, verifyToken, type IssuedTokens } from "./jwt.js";
import { roleCodes } from "./users.js";

export async function startSession(
  db: Db,
  userId: string,
  amr: string[],
  request: FastifyRequest | null,
  device: { name?: string; platform?: string } = {},
): Promise<{ id: string; amr: string[] }> {
  const ua = request ? userAgent(request) : "";
  const id = randomUUID();
  const methods = [...new Set(amr)].sort();
  await query(
    db,
    `INSERT INTO user_sessions (id, created_at, updated_at, device_name, platform, ip, user_agent, amr, last_used_at, revoked_at, revoked_reason, user_id)
     VALUES ($1, now(), now(), $2, $3, $4, $5, $6, now(), NULL, '', $7)`,
    [id, (device.name || describeUserAgent(ua)).slice(0, 120), (device.platform ?? "").slice(0, 20), request?.clientIp ?? null, ua, JSON.stringify(methods), userId],
  );
  return { id, amr: methods };
}

export async function tokensFor(db: Db, userId: string, session: { id: string; amr: string[] }): Promise<IssuedTokens> {
  return issueTokens(db, userId, session.id, await roleCodes(db, userId), session.amr);
}

export async function revokeSession(db: Db, sessionId: string, reason: string): Promise<void> {
  await query(db, "UPDATE user_sessions SET revoked_at = now(), revoked_reason = $2, updated_at = now() WHERE id = $1 AND revoked_at IS NULL", [
    sessionId,
    reason,
  ]);
}

export async function revokeAllSessions(db: Db, userId: string, reason: string, keepSessionId?: string): Promise<number> {
  const result = await db.query(
    `UPDATE user_sessions SET revoked_at = now(), revoked_reason = $2, updated_at = now()
      WHERE user_id = $1 AND revoked_at IS NULL AND ($3::uuid IS NULL OR id <> $3::uuid)`,
    [userId, reason, keepSessionId ?? null],
  );
  return result.rowCount ?? 0;
}

const invalid = () => new AppError("Your session has expired. Please sign in again.", "token_invalid", 401);

/**
 * Rotate a refresh token. A token that was already rotated is treated as stolen: the whole
 * session is revoked (reuse detection), as in the Django backend.
 */
export async function rotateRefresh(raw: string, request: FastifyRequest): Promise<IssuedTokens> {
  const claims = await verifyToken(raw, "refresh");
  if (!claims || !claims.sid) throw invalid();
  let reused = false;
  const tokens = await transaction(async (db) => {
    const session = await one<{ id: string; revoked_at: Date | null; status: string; amr: string[] }>(
      db,
      `SELECT s.id, s.revoked_at, u.status, s.amr FROM user_sessions s JOIN users u ON u.id = s.user_id
        WHERE s.id = $1 AND s.user_id = $2 FOR UPDATE OF s`,
      [claims.sid, claims.user_id],
    );
    if (!session || session.revoked_at || session.status !== "active") throw invalid();
    if (await isBlacklisted(db, claims.jti)) {
      await revokeSession(db, session.id, "refresh_token_reuse");
      await audit(db, "auth.refresh_token_reuse", { actorId: claims.user_id, targetType: "authentication.usersession", targetId: session.id }, request);
      reused = true;
      return null;
    }
    await blacklist(db, claims, raw);
    await query(db, "UPDATE user_sessions SET last_used_at = now(), updated_at = now() WHERE id = $1", [session.id]);
    return tokensFor(db, claims.user_id, { id: session.id, amr: session.amr });
  });
  if (reused || !tokens) throw new AppError("Your session has expired. Please sign in again.", "token_reused", 401);
  return tokens;
}

/** Blacklist a refresh token on sign-out; invalid tokens are ignored. */
export async function blacklistQuietly(db: Db, raw: string | undefined): Promise<void> {
  if (!raw) return;
  const claims = await verifyToken(raw, "refresh");
  if (claims) await blacklist(db, claims, raw);
}
