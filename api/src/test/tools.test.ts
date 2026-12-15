/** The first-admin bootstrap tool (port of Django's create_super_admin command). Synthetic data only. */
import { afterAll, describe, expect, it } from "vitest";

import { checkPassword } from "../auth/passwords.js";
import { pool } from "../db/pool.js";
import { createSuperAdmin } from "../tools/createSuperAdmin.js";
import { newPhone } from "./helpers.js";

afterAll(async () => {
  await pool.end();
});

describe("createSuperAdmin", () => {
  it("creates a super admin with a hashed password, audited, and refuses duplicates and weak passwords", async () => {
    const phone = newPhone();
    const email = `boot-${Date.now()}@example.test`;
    const id = await createSuperAdmin({ phone, email, name: "Synthetic Owner", password: "Bootstrap-Pass-2026" });
    const user = (await pool.query("SELECT password, is_staff, status FROM users WHERE id = $1", [id])).rows[0];
    expect(user.password).not.toContain("Bootstrap-Pass-2026");
    expect(await checkPassword("Bootstrap-Pass-2026", user.password)).toBe(true);
    const roles = await pool.query("SELECT r.code FROM user_roles ur JOIN roles r ON r.id = ur.role_id WHERE ur.user_id = $1 AND ur.revoked_at IS NULL", [id]);
    expect(roles.rows.map((r) => r.code)).toEqual(["super_admin"]);
    expect((await pool.query("SELECT count(*)::int AS n FROM audit_logs WHERE action = 'admin.super_admin_created' AND target_id = $1", [id])).rows[0].n).toBe(1);
    await expect(createSuperAdmin({ phone, email: `other-${email}`, name: "Again", password: "Bootstrap-Pass-2026" })).rejects.toThrow(/already exists/);
    await expect(createSuperAdmin({ phone: newPhone(), email: `weak-${email}`, name: "Weak", password: "short" })).rejects.toThrow();
    await expect(createSuperAdmin({ phone: "", email: "", name: "", password: "" })).rejects.toThrow(/required/);
  });
});
