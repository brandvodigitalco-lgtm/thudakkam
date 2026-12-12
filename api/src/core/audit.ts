import { randomUUID } from "node:crypto";

import type { FastifyRequest } from "fastify";

import { query, type Db } from "../db/pool.js";
import { userAgent } from "./request.js";

const REDACTED_KEYS = new Set(["password", "otp", "code", "token", "secret", "refresh", "access", "recovery_codes"]);

export function redact(data: unknown): unknown {
  if (Array.isArray(data)) return data.map(redact);
  if (data && typeof data === "object") {
    return Object.fromEntries(
      Object.entries(data as Record<string, unknown>).map(([k, v]) => [k, REDACTED_KEYS.has(k.toLowerCase()) ? "[redacted]" : redact(v)]),
    );
  }
  return data;
}

export interface AuditEntry {
  actorId?: string | null;
  actorRole?: string;
  /** Django model label of the target, e.g. "authentication.user", kept for continuity. */
  targetType?: string;
  targetId?: string;
  reasonCode?: string;
  reasonText?: string;
  before?: unknown;
  after?: unknown;
}

/** Record an action. Call inside the same transaction as the change it describes. */
export async function audit(db: Db, action: string, entry: AuditEntry, request?: FastifyRequest | null): Promise<void> {
  const now = new Date();
  await query(
    db,
    `INSERT INTO audit_logs (id, created_at, actor_role, action, target_type, target_id, reason_code, reason_text,
       before, after, ip, user_agent, request_id, occurred_at, actor_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $2, $14)`,
    [
      randomUUID(),
      now,
      entry.actorRole ?? "",
      action,
      entry.targetType ?? "",
      entry.targetId ?? "",
      entry.reasonCode ?? "",
      entry.reasonText ?? "",
      entry.before === undefined ? null : JSON.stringify(redact(entry.before)),
      entry.after === undefined ? null : JSON.stringify(redact(entry.after)),
      request?.clientIp ?? null,
      request ? userAgent(request) : "",
      request?.requestId ?? "",
      entry.actorId ?? null,
    ],
  );
}
