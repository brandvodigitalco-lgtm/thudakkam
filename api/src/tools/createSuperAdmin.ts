/**
 * Create the first super admin (no default credentials exist). Port of Django's
 * `create_super_admin` command. Hostinger web hosting has no interactive shell for npm, so the
 * details come from environment variables, normally a one-off env file that is deleted afterwards:
 *
 *   node --env-file=/home/USER/thudakkam-api/.env --env-file=/home/USER/admin-bootstrap.env \
 *        /home/USER/.../dist/tools/createSuperAdmin.js
 *
 * with ADMIN_PHONE, ADMIN_EMAIL, ADMIN_NAME and ADMIN_PASSWORD. Sign-in then needs the password,
 * a mobile OTP and an authenticator app, which the account enrols at first sign-in (D-16).
 */
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

import { checkPasswordPolicy, makePassword } from "../auth/passwords.js";
import { normalizePhone } from "../auth/phone.js";
import { grantRole } from "../auth/service.js";
import { audit } from "../core/audit.js";
import { AppError, ValidationError } from "../core/errors.js";
import { one, pool, query, transaction } from "../db/pool.js";

export interface SuperAdminInput {
  phone: string;
  email: string;
  name: string;
  password: string;
}

function problem(error: unknown): string {
  if (error instanceof ValidationError) return Object.values(error.details as Record<string, string[]>).flat().join(" ");
  if (error instanceof AppError) return error.message;
  return (error as Error).message;
}

export async function createSuperAdmin(input: SuperAdminInput): Promise<string> {
  const email = input.email.trim().toLowerCase();
  const name = input.name.trim();
  if (!input.phone || !email || !name || !input.password) throw new Error("ADMIN_PHONE, ADMIN_EMAIL, ADMIN_NAME and ADMIN_PASSWORD are all required.");
  let phone: string;
  try {
    phone = await normalizePhone(input.phone);
    checkPasswordPolicy(input.password, { email });
  } catch (error) {
    throw new Error(problem(error));
  }
  const hash = await makePassword(input.password);
  return transaction(async (db) => {
    if (await one(db, "SELECT 1 FROM users WHERE phone = $1 OR upper(email) = upper($2)", [phone, email])) {
      throw new Error("A user with this phone or email already exists.");
    }
    const id = randomUUID();
    await query(
      db,
      `INSERT INTO users (id, password, last_login, is_superuser, phone, phone_verified_at, email, email_verified_at, full_name,
         preferred_language, status, is_adult_confirmed_at, terms_version_accepted, failed_login_count, locked_until, last_login_ip,
         is_staff, created_at, updated_at, deleted_at, country_of_residence_id)
       VALUES ($1, $2, NULL, true, $3, now(), $4, NULL, $5, 'en', 'active', NULL, '', 0, NULL, NULL, true, now(), now(), NULL, NULL)`,
      [id, hash, phone, email, name],
    );
    await grantRole(db, id, "super_admin");
    await audit(db, "admin.super_admin_created", { targetType: "authentication.user", targetId: id, reasonCode: "bootstrap", after: { via: "management_command" } });
    return id;
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const env = process.env;
  try {
    await createSuperAdmin({ phone: env.ADMIN_PHONE ?? "", email: env.ADMIN_EMAIL ?? "", name: env.ADMIN_NAME ?? "", password: env.ADMIN_PASSWORD ?? "" });
    console.log("Super admin created. Sign in at the admin dashboard with the password and mobile OTP; you will be asked to set up an authenticator app. Delete the bootstrap env file now.");
  } catch (error) {
    console.error(`Not created: ${(error as Error).message}`);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
