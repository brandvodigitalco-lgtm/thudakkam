import { randomUUID } from "node:crypto";

import { expect } from "vitest";

import { makePassword } from "../auth/passwords.js";
import { clearSettingsCache } from "../core/settings.js";
import { pool } from "../db/pool.js";
import { outbox } from "../notifications/providers.js";

export const TEST_PASSWORD = "Correct-Horse-2026";

let counter = 0;
export function newPhone(): string {
  counter += 1;
  return `+9198${String(process.pid % 1000).padStart(3, "0")}${String(counter).padStart(5, "0")}`;
}

export async function resetState(): Promise<void> {
  await pool.query("DELETE FROM api_rate_limits");
  await pool.query("DELETE FROM platform_settings");
  clearSettingsCache();
  outbox.length = 0;
}

export async function createUser(opts: { roles?: string[]; status?: string; password?: string | null; email?: string } = {}) {
  const id = randomUUID();
  const phone = newPhone();
  const email = opts.email ?? `user-${id.slice(0, 8)}@example.test`;
  const hash = opts.password === null ? "!unusable" : await makePassword(opts.password ?? TEST_PASSWORD);
  await pool.query(
    `INSERT INTO users (id, password, is_superuser, phone, phone_verified_at, email, full_name, preferred_language, status,
       terms_version_accepted, failed_login_count, is_staff, created_at, updated_at)
     VALUES ($1, $2, false, $3, now(), $4, 'Test Member', 'en', $5, '2026-12-01', 0, false, now(), now())`,
    [id, hash, phone, email, opts.status ?? "active"],
  );
  for (const role of opts.roles ?? ["candidate"]) {
    await pool.query(
      `INSERT INTO user_roles (id, created_at, updated_at, granted_at, role_id, user_id) SELECT $1, now(), now(), now(), id, $2 FROM roles WHERE code = $3`,
      [randomUUID(), id, role],
    );
  }
  return { id, phone, email };
}

/** The last code sent to a phone number or email address (from the development outbox). */
export function lastCode(destination: string): string {
  const message = [...outbox].reverse().find((m) => m.to === destination);
  expect(message, `no message sent to ${destination}`).toBeTruthy();
  return message!.text.match(/\b(\d{6})\b/)![1]!;
}

export async function allowResend(destination: string): Promise<void> {
  await pool.query("UPDATE otp_verifications SET resend_available_at = now() WHERE destination = $1", [destination]);
}
