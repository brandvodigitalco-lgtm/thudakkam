/**
 * Access and refresh tokens (HS256), with the same claims as the Django backend's simplejwt
 * tokens: token_type, exp, iat, jti, user_id, sid (session), roles, amr. Refresh tokens are
 * recorded as outstanding and blacklisted when rotated, in simplejwt's own tables.
 */
import { randomUUID } from "node:crypto";

import { errors as joseErrors, jwtVerify, SignJWT, type JWTPayload } from "jose";

import { config } from "../config.js";
import { one, query, type Db } from "../db/pool.js";

const key = new TextEncoder().encode(config.jwtSigningKey);

export interface TokenClaims extends JWTPayload {
  token_type: "access" | "refresh";
  jti: string;
  user_id: string;
  sid: string;
  roles: string[];
  amr: string[];
  exp: number;
}

export interface IssuedTokens {
  access: string;
  refresh: string;
  access_expires_in: number;
  session_id: string;
}

const newJti = () => randomUUID().replace(/-/g, "");

async function sign(claims: Omit<TokenClaims, "exp" | "iat" | "jti">, lifetimeSeconds: number, now: number) {
  const jti = newJti();
  const exp = now + lifetimeSeconds;
  const token = await new SignJWT({ ...claims, jti })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuedAt(now)
    .setExpirationTime(exp)
    .sign(key);
  return { token, jti, exp };
}

export async function issueTokens(db: Db, userId: string, sessionId: string, roles: Set<string>, amr: string[]): Promise<IssuedTokens> {
  const now = Math.floor(Date.now() / 1000);
  const base = { user_id: userId, sid: sessionId, roles: [...roles].sort(), amr };
  const accessSeconds = config.accessMinutes * 60;
  const refresh = await sign({ ...base, token_type: "refresh" }, config.refreshDays * 86400, now);
  const access = await sign({ ...base, token_type: "access" }, accessSeconds, now);
  await query(
    db,
    `INSERT INTO token_blacklist_outstandingtoken (token, created_at, expires_at, user_id, jti)
     VALUES ($1, to_timestamp($2), to_timestamp($3), $4, $5)`,
    [refresh.token, now, refresh.exp, userId, refresh.jti],
  );
  return { access: access.token, refresh: refresh.token, access_expires_in: accessSeconds, session_id: sessionId };
}

/** Verify signature, expiry and type. Returns null for any invalid token. */
export async function verifyToken(raw: string, type: "access" | "refresh"): Promise<TokenClaims | null> {
  try {
    const { payload } = await jwtVerify(raw, key, { algorithms: ["HS256"] });
    const claims = payload as TokenClaims;
    if (claims.token_type !== type || typeof claims.user_id !== "string" || typeof claims.jti !== "string") return null;
    return claims;
  } catch (error) {
    if (error instanceof joseErrors.JOSEError || error instanceof TypeError) return null;
    throw error;
  }
}

export async function isBlacklisted(db: Db, jti: string): Promise<boolean> {
  return Boolean(
    await one(
      db,
      `SELECT 1 FROM token_blacklist_blacklistedtoken b JOIN token_blacklist_outstandingtoken o ON o.id = b.token_id WHERE o.jti = $1`,
      [jti],
    ),
  );
}

/** Blacklist a refresh token by jti. Returns false if it was never issued. */
export async function blacklist(db: Db, claims: Pick<TokenClaims, "jti" | "exp" | "user_id">, raw: string): Promise<boolean> {
  let outstanding = await one<{ id: string }>(db, "SELECT id FROM token_blacklist_outstandingtoken WHERE jti = $1", [claims.jti]);
  if (!outstanding) {
    // Same as simplejwt: a valid token issued elsewhere is recorded, then blacklisted.
    outstanding = await one<{ id: string }>(
      db,
      `INSERT INTO token_blacklist_outstandingtoken (token, created_at, expires_at, user_id, jti)
       VALUES ($1, now(), to_timestamp($2), $3, $4) RETURNING id`,
      [raw, claims.exp, claims.user_id, claims.jti],
    );
  }
  await query(
    db,
    `INSERT INTO token_blacklist_blacklistedtoken (blacklisted_at, token_id)
     SELECT now(), $1 WHERE NOT EXISTS (SELECT 1 FROM token_blacklist_blacklistedtoken WHERE token_id = $1)`,
    [outstanding!.id],
  );
  return true;
}
