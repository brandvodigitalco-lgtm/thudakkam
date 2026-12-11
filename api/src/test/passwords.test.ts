import { describe, expect, it } from "vitest";

import { checkPassword, makePassword, passwordProblems } from "../auth/passwords.js";

// Hashes made by the Django backend (Django 5.2), so existing accounts keep working.
const DJANGO_ARGON2 =
  "argon2$argon2id$v=19$m=102400,t=2,p=8$QjZQbmZlS1JzdWdLZ25qY1ZnUGltNA$+lQoPNy0/WeSXeO1JA4aR4zTLa4QquYEZb/GmQ5VerQ";
const DJANGO_PBKDF2 = "pbkdf2_sha256$1000000$IdfqplO29nzJxVAoxUAeSi$IHZiZUMjmTzVBx8DmVeCdk9TTrxkfCB52D6jC3RsTH4=";

describe("passwords", () => {
  it("verifies hashes made by Django", async () => {
    expect(await checkPassword("Correct-Horse-2026", DJANGO_ARGON2)).toBe(true);
    expect(await checkPassword("Correct-Horse-2027", DJANGO_ARGON2)).toBe(false);
    expect(await checkPassword("Correct-Horse-2026", DJANGO_PBKDF2)).toBe(true);
    expect(await checkPassword("wrong", DJANGO_PBKDF2)).toBe(false);
  });

  it("makes argon2id hashes in Django's format and refuses unusable ones", async () => {
    const hash = await makePassword("Correct-Horse-2026");
    expect(hash).toMatch(/^argon2\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(await checkPassword("Correct-Horse-2026", hash)).toBe(true);
    expect(await checkPassword("anything", "!unusable")).toBe(false);
    expect(await checkPassword("anything", "md5$abc$def")).toBe(false);
  });

  it("applies Django's four rules with the same messages", () => {
    expect(passwordProblems("Correct-Horse-2026")).toEqual([]);
    expect(passwordProblems("short").map((p) => p.message)).toContain("This password is too short. It must contain at least %(min_length)d characters.");
    expect(passwordProblems("password123").map((p) => p.message)).toContain("This password is too common.");
    expect(passwordProblems("98765432109").map((p) => p.message)).toContain("This password is entirely numeric.");
    expect(passwordProblems("anujoseph1", { email: "anujoseph1@example.test" }).map((p) => p.message)).toContain(
      "The password is too similar to the %(verbose_name)s.",
    );
    expect(passwordProblems("A-completely-different-1", { email: "anu@example.test" })).toEqual([]);
  });
});
