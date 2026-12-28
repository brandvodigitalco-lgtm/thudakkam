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

/** Tokens for a user without going through sign-in (like Django's tokens_for in conftest). */
export async function tokensFor(userId: string, amr: string[] = ["pwd", "otp"]): Promise<{ access: string; session_id: string }> {
  const { startSession, tokensFor: issue } = await import("../auth/sessions.js");
  const client = await pool.connect();
  try {
    const session = await startSession(client, userId, amr, null);
    return issue(client, userId, session);
  } finally {
    client.release();
  }
}

/** A small real PNG, with an EXIF block that upload must strip. */
export async function pngBytes(width = 40, height = 30): Promise<Buffer> {
  const sharp = (await import("sharp")).default;
  return sharp({ create: { width, height, channels: 3, background: { r: 200, g: 120, b: 40 } } })
    .png()
    .withExif({ IFD0: { Copyright: "synthetic-test", Artist: "Test Camera" } })
    .toBuffer();
}

/** A multipart body with one file field. */
export function multipart(field: string, filename: string, contentType: string, data: Buffer): { payload: Buffer; headers: Record<string, string> } {
  const boundary = `----thudakkam${Date.now()}`;
  const head = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${field}"; filename="${filename}"\r\nContent-Type: ${contentType}\r\n\r\n`);
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
  return { payload: Buffer.concat([head, data, tail]), headers: { "content-type": `multipart/form-data; boundary=${boundary}` } };
}

/** Override a platform setting for one test (resetState clears them). */
export async function setSetting(key: string, value: unknown): Promise<void> {
  const { clearSettingsCache } = await import("../core/settings.js");
  await pool.query(
    `INSERT INTO platform_settings (id, created_at, updated_at, key, value, description, updated_by_id)
     VALUES (gen_random_uuid(), now(), now(), $1, $2, '', NULL)`,
    [key, JSON.stringify(value)],
  );
  clearSettingsCache();
}

/** An approved candidate with "looking for" set (like make_candidate in tests/backend/phase3_helpers.py). */
export async function makeCandidate(
  opts: { gender?: string; seeking?: string[]; dob?: string; approved?: boolean; name?: string; fields?: Record<string, unknown> } = {},
): Promise<{ user: { id: string; phone: string; email: string }; profileId: string; token: string }> {
  const { getOrCreateProfile } = await import("../candidates/profiles.js");
  const user = await createUser();
  const name = opts.name ?? "Asha Test";
  await pool.query("UPDATE users SET full_name = $2 WHERE id = $1", [user.id, name]);
  const profile = await getOrCreateProfile(user.id, "en");
  const india = (await pool.query("SELECT id FROM countries WHERE iso2 = 'IN'")).rows[0].id;
  const values: Record<string, unknown> = {
    display_name: name.split(" ")[0],
    gender: opts.gender ?? "woman",
    date_of_birth: opts.dob ?? "1996-05-17",
    marital_status: "never_married",
    current_country_id: india,
    city: "Kochi",
    ...(opts.fields ?? {}),
  };
  const keys = Object.keys(values);
  const approve = opts.approved === false ? "" : ", status = 'approved', approved_at = now()";
  await pool.query(`UPDATE candidate_profiles SET ${keys.map((k, i) => `${k} = $${i + 2}`).join(", ")}${approve} WHERE id = $1`, [
    profile.id,
    ...keys.map((k) => values[k]),
  ]);
  await pool.query("UPDATE partner_preferences SET seeking_genders = $2 WHERE profile_id = $1", [profile.id, JSON.stringify(opts.seeking ?? ["man"])]);
  const { access } = await tokensFor(user.id);
  return { user, profileId: profile.id, token: access };
}

/** An active guardian link from `guardianId` to a candidate profile, with the given scopes. */
export async function linkGuardian(guardianId: string, profileId: string, ownerId: string, scopes: string[]): Promise<string> {
  const id = randomUUID();
  await pool.query(
    `INSERT INTO candidate_guardians (id, created_at, updated_at, relationship_type, status, linked_at, ended_at, candidate_profile_id, ended_by_id, guardian_id, invitation_id)
     VALUES ($1, now(), now(), 'parent', 'active', now(), NULL, $2, NULL, $3, NULL)`,
    [id, profileId, guardianId],
  );
  for (const scope of scopes) {
    await pool.query(
      `INSERT INTO guardian_permissions (id, created_at, updated_at, scope, fields, granted_at, revoked_at, granted_by_id, relationship_id, revoked_by_id)
       VALUES ($1, now(), now(), $2, '[]', now(), NULL, $3, $4, NULL)`,
      [randomUUID(), scope, ownerId, id],
    );
  }
  return id;
}

/** An approved broker with an active client link to a candidate profile, with the given scopes. */
export async function linkBroker(brokerId: string, profileId: string, ownerId: string, scopes: string[]): Promise<string> {
  await pool.query(
    `INSERT INTO broker_profiles (id, created_at, updated_at, business_name, service_areas, office_address, about, status, submitted_at, decided_at, decision_reason, decided_by_id, user_id)
     VALUES ($1, now(), now(), 'Synthetic Brokers', '[]', '', '', 'approved', now(), now(), '', NULL, $2) ON CONFLICT DO NOTHING`,
    [randomUUID(), brokerId],
  );
  const id = randomUUID();
  await pool.query(
    `INSERT INTO broker_clients (id, created_at, updated_at, client_label, status, linked_at, ended_at, broker_id, candidate_profile_id, ended_by_id, invitation_id)
     VALUES ($1, now(), now(), 'Client', 'active', now(), NULL, $2, $3, NULL, NULL)`,
    [id, brokerId, profileId],
  );
  for (const scope of scopes) {
    await pool.query(
      `INSERT INTO broker_permissions (id, created_at, updated_at, scope, fields, granted_at, revoked_at, client_id, granted_by_id, revoked_by_id)
       VALUES ($1, now(), now(), $2, '[]', now(), NULL, $3, $4, NULL)`,
      [randomUUID(), scope, id, ownerId],
    );
  }
  return id;
}
