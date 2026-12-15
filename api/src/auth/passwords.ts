/**
 * Password hashing and the password rules, compatible with the Django backend:
 * - hashes are stored in Django's format, so existing accounts keep their passwords
 *   (argon2 and pbkdf2_sha256 are verified; new hashes use argon2id);
 * - the same four rules as Django's AUTH_PASSWORD_VALIDATORS, with the same messages.
 */
import { pbkdf2Sync, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

import { Algorithm, hash as argon2Hash, verify as argon2Verify } from "@node-rs/argon2";

import { config } from "../config.js";
import { ValidationError } from "../core/errors.js";

// OWASP's argon2id minimum (19 MiB, 2 passes). Lighter than Django's 100 MiB default, which matters
// on shared hosting; existing hashes keep their own parameters.
const ARGON2 = { algorithm: Algorithm.Argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 };

export async function makePassword(raw: string): Promise<string> {
  return `argon2${await argon2Hash(raw, ARGON2)}`;
}

export async function checkPassword(raw: string, encoded: string): Promise<boolean> {
  if (!encoded || encoded.startsWith("!")) return false;
  try {
    if (encoded.startsWith("argon2$")) return await argon2Verify(encoded.slice("argon2".length), raw);
    if (encoded.startsWith("pbkdf2_sha256$")) {
      const [, iterations, salt, expected] = encoded.split("$");
      if (!iterations || !salt || !expected) return false;
      const actual = pbkdf2Sync(raw, salt, Number(iterations), 32, "sha256");
      const wanted = Buffer.from(expected, "base64");
      return wanted.length === actual.length && timingSafeEqual(actual, wanted);
    }
  } catch {
    return false;
  }
  return false;
}

/** Spend about as long as a real check, so unknown accounts can't be told apart by timing. */
let dummy: Promise<string> | null = null;
export async function equaliseTiming(raw: string): Promise<void> {
  dummy ??= makePassword("thudakkam-timing-equaliser");
  await checkPassword(raw, await dummy);
}

// ------------------------------------------------------------------ rules

const here = dirname(fileURLToPath(import.meta.url));
let common: Set<string> | null = null;
function commonPasswords(): Set<string> {
  common ??= new Set(
    gunzipSync(readFileSync(join(here, "../../data/common-passwords.txt.gz")))
      .toString("utf8")
      .split("\n")
      .map((line) => line.trim().toLowerCase())
      .filter(Boolean),
  );
  return common;
}

/** difflib.SequenceMatcher(a=password, b=value).quick_ratio() and ratio(), as Django uses them. */
function quickRatio(a: string, b: string): number {
  const counts = new Map<string, number>();
  for (const ch of b) counts.set(ch, (counts.get(ch) ?? 0) + 1);
  let matches = 0;
  for (const ch of a) {
    const left = counts.get(ch) ?? 0;
    if (left > 0) {
      matches += 1;
      counts.set(ch, left - 1);
    }
  }
  return (2 * matches) / (a.length + b.length || 1);
}

function longestMatch(a: string, b: string, alo: number, ahi: number, blo: number, bhi: number): [number, number, number] {
  let best: [number, number, number] = [alo, blo, 0];
  let lengths = new Map<number, number>();
  for (let i = alo; i < ahi; i++) {
    const next = new Map<number, number>();
    for (let j = blo; j < bhi; j++) {
      if (a[i] !== b[j]) continue;
      const k = (lengths.get(j - 1) ?? 0) + 1;
      next.set(j, k);
      if (k > best[2]) best = [i - k + 1, j - k + 1, k];
    }
    lengths = next;
  }
  return best;
}

function ratio(a: string, b: string): number {
  let matches = 0;
  const queue: [number, number, number, number][] = [[0, a.length, 0, b.length]];
  while (queue.length) {
    const [alo, ahi, blo, bhi] = queue.pop()!;
    const [i, j, k] = longestMatch(a, b, alo, ahi, blo, bhi);
    if (k === 0) continue;
    matches += k;
    if (alo < i && blo < j) queue.push([alo, i, blo, j]);
    if (i + k < ahi && j + k < bhi) queue.push([i + k, ahi, j + k, bhi]);
  }
  return (2 * matches) / (a.length + b.length || 1);
}

const MAX_SIMILARITY = 0.7;

function tooSimilar(password: string, value: string): boolean {
  const pw = password.toLowerCase();
  // Django skips the check for passwords long enough that similarity can't reach the limit.
  if (pw.length >= 10 * value.length) return false;
  const parts = [value, ...value.split(/\W+/)].map((part) => part.toLowerCase()).filter(Boolean);
  const maxLength = (pw.length * MAX_SIMILARITY) / (2 - MAX_SIMILARITY);
  for (const part of parts) {
    if (part.length < maxLength) continue; // too short to be similar enough (Django's shortcut)
    if (quickRatio(pw, part) >= MAX_SIMILARITY && ratio(pw, part) >= MAX_SIMILARITY) return true;
  }
  return false;
}

/** Django's four validators, in the same order and with the same messages. */
export function passwordProblems(password: string, user?: { email?: string }): { message: string; params?: Record<string, string | number> }[] {
  const problems: { message: string; params?: Record<string, string | number> }[] = [];
  if (user?.email && tooSimilar(password, user.email)) {
    problems.push({ message: "The password is too similar to the %(verbose_name)s.", params: { verbose_name: "email address" } });
  }
  if (password.length < config.passwordMinLength) {
    problems.push({
      message: "This password is too short. It must contain at least %(min_length)d characters.",
      params: { min_length: config.passwordMinLength },
    });
  }
  if (commonPasswords().has(password.toLowerCase().trim())) problems.push({ message: "This password is too common." });
  if (/^\d+$/.test(password)) problems.push({ message: "This password is entirely numeric." });
  return problems;
}

export class PasswordPolicyError extends ValidationError {
  constructor(
    public readonly problems: { message: string; params?: Record<string, string | number> }[],
    field = "password",
  ) {
    super({ [field]: problems.map((p) => p.message) });
  }
}

export function checkPasswordPolicy(password: string, user?: { email?: string }, field = "password"): void {
  const problems = passwordProblems(password, user);
  if (problems.length) throw new PasswordPolicyError(problems, field);
}
