/**
 * Candidate profile services (port of backend/candidates/services.py and serializers.py). Every
 * write goes through here so that optimistic concurrency (`version`), change history,
 * completeness and audit work the same way for the candidate, a guardian or an accepted suggestion.
 */
import { randomInt, randomUUID } from "node:crypto";

import type { FastifyRequest } from "fastify";

import { audit } from "../core/audit.js";
import { AppError, ValidationError, type FieldErrors } from "../core/errors.js";
import type { Language } from "../core/i18n.js";
import { getSetting } from "../core/settings.js";
import {
  blankChoice,
  boolDict,
  choiceList,
  date,
  DOES_NOT_EXIST,
  integer,
  collectPartial,
  pk,
  pkList,
  stringList,
  text,
} from "../core/validate.js";
import { one, pool, query, transaction, type Db } from "../db/pool.js";
import {
  COMPLETENESS_FIELDS,
  DIETS,
  HABITS,
  RELOCATE_CHOICES,
  EDUCATION_LEVELS,
  EMPLOYER_TYPES,
  FAMILY_STATUSES,
  FAMILY_TYPES,
  FAMILY_VALUES,
  FIELD_TO_SECTION,
  FK_FIELDS,
  isFk,
  MARITAL_STATUSES,
  OPTIONAL_FILTER_KEYS,
  PREFERENCE_M2M,
  PREFERENCE_SCALARS,
  PROFILE_FIELDS,
  REQUIRED_FOR_SUBMISSION,
  SECTIONS,
  type FkField,
  type PreferenceM2M,
  type ProfileField,
  type Section,
  DOSHAM_CHOICES,
  SUDDHA_JADHAGAM_CHOICES,
  INCOME_BANDS,
  PHYSICAL_STATUSES,
  PREFERENCE_CHOICE_KEYS,
  type PreferenceChoice,
} from "./fields.js";

export const PROFILE_TARGET = "candidates.candidateprofile";
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export type ActorRole = "candidate" | "guardian" | "broker" | "moderator";

export interface Ref {
  id: string;
  name: string;
}

/** A profile row with each reference field loaded as {id, name} (or null). */
export interface ProfileRow {
  id: string;
  owner_user_id: string | null;
  profile_code: string;
  status: string;
  status_reason_text: string;
  completeness_pct: number;
  version: number;
  display_name: string;
  gender: string;
  date_of_birth: string | null;
  marital_status: string;
  height_cm: number | null;
  diet: string;
  city: string;
  education_level: string;
  field_of_study: string;
  occupation: string;
  employer_type: string;
  work_city: string;
  willing_to_relocate: string;
  smoking: string;
  drinking: string;
  physical_status: string;
  hobbies: string;
  annual_income: string;
  dosham: string;
  gothram: string;
  suddha_jadhagam: string;
  additional_degree: string;
  about: string;
  family_type: string;
  family_status: string;
  family_values: string;
  father_occupation: string;
  mother_occupation: string;
  siblings: string;
  about_family: string;
  refs: Record<FkField, Ref | null>;
  ids: Record<FkField, string | null>;
}

const nameSql = (alias: string, lang: Language) => (lang === "ml" ? `COALESCE(NULLIF(${alias}.name_ml, ''), ${alias}.name_en)` : `${alias}.name_en`);

/** Select a profile by a WHERE clause on alias `p`, with its references named in `lang`. */
export async function loadProfile(db: Db, where: string, values: unknown[], lang: Language = "en", lock = false): Promise<ProfileRow | undefined> {
  const refs = Object.entries(FK_FIELDS)
    .map(([field, table]) => `(SELECT json_build_object('id', r.id, 'name', ${nameSql("r", lang)}) FROM ${table} r WHERE r.id = p.${field}_id) AS "ref_${field}"`)
    .join(",\n");
  const row = await one<Record<string, unknown>>(db, `SELECT p.*, ${refs} FROM candidate_profiles p WHERE ${where}${lock ? " FOR UPDATE OF p" : ""}`, values);
  if (!row) return undefined;
  const out = { ...row, refs: {}, ids: {} } as unknown as ProfileRow;
  for (const field of Object.keys(FK_FIELDS) as FkField[]) {
    out.refs[field] = (row[`ref_${field}`] as Ref | null) ?? null;
    out.ids[field] = (row[`${field}_id`] as string | null) ?? null;
  }
  return out;
}

export const profileById = (db: Db, id: string, lang: Language = "en", lock = false) => loadProfile(db, "p.id = $1", [id], lang, lock);
export const profileOfOwner = (db: Db, userId: string, lang: Language = "en") => loadProfile(db, "p.owner_user_id = $1", [userId], lang);

/** Age in whole years on `today` (UTC, as Django's localdate with TIME_ZONE = UTC). */
export function ageOn(dob: string | null, today = new Date()): number | null {
  if (!dob) return null;
  const [y, m, d] = dob.split("-").map(Number) as [number, number, number];
  const ty = today.getUTCFullYear();
  const tm = today.getUTCMonth() + 1;
  const td = today.getUTCDate();
  return ty - y - (tm < m || (tm === m && td < d) ? 1 : 0);
}

function defaultDisplayName(fullName: string): string {
  const parts = (fullName ?? "").split(/\s+/).filter(Boolean);
  if (!parts.length) return "";
  return parts.length === 1 ? parts[0]! : `${parts[0]} ${parts[parts.length - 1]![0]}.`;
}

const newProfileCode = () => "TK" + Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");

async function ensureCompanions(db: Db, profileId: string): Promise<void> {
  await query(
    db,
    `INSERT INTO partner_preferences (id, created_at, updated_at, seeking_genders, age_min, age_max, height_min_cm, height_max_cm,
       marital_statuses, must_have, include_unspecified, about_partner, version, profile_id)
     VALUES ($1, now(), now(), '[]', NULL, NULL, NULL, NULL, '[]', '[]', '{}', '', 1, $2) ON CONFLICT (profile_id) DO NOTHING`,
    [randomUUID(), profileId],
  );
  await query(
    db,
    `INSERT INTO profile_privacy_settings (id, created_at, updated_at, profile_visibility, photo_visibility, cultural_visibility,
       family_visibility, contact_visibility, interest_permission, profile_id)
     VALUES ($1, now(), now(), 'members', 'members', 'members', 'after_interest', 'nobody', 'all_eligible', $2) ON CONFLICT (profile_id) DO NOTHING`,
    [randomUUID(), profileId],
  );
}

/** The user's own profile, created on first use (with empty preferences and default privacy). */
export async function getOrCreateProfile(userId: string, lang: Language, createdVia: "self" | "guardian" | "broker" = "self"): Promise<ProfileRow> {
  const existing = await profileOfOwner(pool, userId, lang);
  if (existing) return existing;
  await transaction(async (db) => {
    const user = await one<{ full_name: string }>(db, "SELECT full_name FROM users WHERE id = $1", [userId]);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await db.query("SAVEPOINT new_profile");
      try {
        const created = await one<{ id: string }>(
          db,
          `INSERT INTO candidate_profiles (id, created_at, updated_at, created_via, profile_code, display_name, gender, date_of_birth,
             marital_status, height_cm, diet, city, education_level, field_of_study, occupation, employer_type, about, family_type,
             father_occupation, mother_occupation, siblings, about_family, status, status_reason_text, completeness_pct, version,
             created_by_id, owner_user_id)
           VALUES ($1, now(), now(), $2, $3, $4, '', NULL, '', NULL, '', '', '', '', '', '', '', '', '', '', '', '', 'draft', '', 0, 1, $5, $5)
           ON CONFLICT (owner_user_id) DO NOTHING RETURNING id`,
          [randomUUID(), createdVia, newProfileCode(), defaultDisplayName(user?.full_name ?? ""), userId],
        );
        const id = created?.id ?? (await one<{ id: string }>(db, "SELECT id FROM candidate_profiles WHERE owner_user_id = $1", [userId]))!.id;
        await ensureCompanions(db, id);
        return;
      } catch (error) {
        // A profile code collision (1 in 10^12): try another code.
        if ((error as { code?: string; constraint?: string }).code === "23505") {
          await db.query("ROLLBACK TO SAVEPOINT new_profile");
          continue;
        }
        throw error;
      }
    }
    throw new Error("Could not allocate a profile code");
  });
  return (await profileOfOwner(pool, userId, lang))!;
}

/** The full profile for its owner or an authorised delegate. `sections` limits the output. */
export function profileData(profile: ProfileRow, sections?: readonly Section[]): Record<string, unknown> {
  const out: Record<string, unknown> = {
    id: profile.id,
    profile_code: profile.profile_code,
    status: profile.status,
    status_reason_text: profile.status_reason_text,
    completeness_pct: profile.completeness_pct,
    version: profile.version,
    age: ageOn(profile.date_of_birth),
  };
  for (const [section, names] of Object.entries(SECTIONS) as [Section, readonly ProfileField[]][]) {
    if (sections && !sections.includes(section)) continue;
    for (const name of names) out[name] = isFk(name) ? profile.refs[name] : profile[name as Exclude<ProfileField, FkField>];
  }
  return out;
}

// ------------------------------------------------------------------ validation

const PROFILE_RULES = {
  display_name: text(100),
  gender: text(20),
  date_of_birth: date({ nullable: true }),
  marital_status: blankChoice(MARITAL_STATUSES),
  height_cm: integer({ min: 90, max: 250, nullable: true }),
  diet: blankChoice(DIETS),
  mother_tongue: pk({ nullable: true }),
  religion: pk({ nullable: true }),
  community: pk({ nullable: true }),
  sub_community: pk({ nullable: true }),
  current_country: pk({ nullable: true }),
  current_state: pk({ nullable: true }),
  current_district: pk({ nullable: true }),
  city: text(100),
  native_place: pk({ nullable: true }),
  willing_to_relocate: blankChoice(RELOCATE_CHOICES),
  work_country: pk({ nullable: true }),
  work_city: text(100),
  smoking: blankChoice(HABITS),
  drinking: blankChoice(HABITS),
  physical_status: blankChoice(PHYSICAL_STATUSES),
  hobbies: text(200),
  annual_income: blankChoice(INCOME_BANDS),
  dosham: blankChoice(DOSHAM_CHOICES),
  gothram: text(80),
  suddha_jadhagam: blankChoice(SUDDHA_JADHAGAM_CHOICES),
  education_level: blankChoice(EDUCATION_LEVELS),
  field_of_study: text(120),
  additional_degree: text(120),
  occupation: text(120),
  employer_type: blankChoice(EMPLOYER_TYPES),
  about: text(2000),
  family_type: blankChoice(FAMILY_TYPES),
  family_status: blankChoice(FAMILY_STATUSES),
  family_values: blankChoice(FAMILY_VALUES),
  father_occupation: text(120),
  mother_occupation: text(120),
  siblings: text(200),
  about_family: text(2000),
  nakshatra: pk({ nullable: true }),
  rashi: pk({ nullable: true }),
};

export type ProfileChanges = Partial<Record<ProfileField, string | number | null>>;

interface RefInfo {
  id: string;
  religion_id?: string | null;
  community_id?: string;
  country_id?: string;
  type?: string;
  parent_id?: string | null;
}

async function activeRef(db: Db, table: string, id: string): Promise<RefInfo | undefined> {
  const extra = table === "communities" ? ", religion_id" : table === "sub_communities" ? ", community_id" : table === "locations" ? ", country_id, type, parent_id" : "";
  return one<RefInfo>(db, `SELECT id${extra} FROM ${table} WHERE id = $1 AND is_active`, [id]);
}

async function anyRef(db: Db, table: string, id: string | null): Promise<RefInfo | null> {
  if (!id) return null;
  const extra = table === "communities" ? ", religion_id" : table === "sub_communities" ? ", community_id" : table === "locations" ? ", country_id, type, parent_id" : "";
  return (await one<RefInfo>(db, `SELECT id${extra} FROM ${table} WHERE id = $1`, [id])) ?? null;
}

/**
 * Validate a partial profile update against `current`. `allowed` limits the fields the actor may
 * change (others are ignored, as the Django views pass only permitted fields).
 */
export async function validateProfileChanges(body: unknown, current: ProfileRow | null, allowed: readonly ProfileField[] = PROFILE_FIELDS): Promise<ProfileChanges> {
  const filtered: Record<string, unknown> = {};
  if (body && typeof body === "object" && !Array.isArray(body)) {
    for (const field of allowed) if (Object.prototype.hasOwnProperty.call(body, field)) filtered[field] = (body as Record<string, unknown>)[field];
  }
  // Every field is checked before reporting, so the client sees all problems at once (as DRF does).
  const collected = collectPartial(PROFILE_RULES, Array.isArray(body) ? body : filtered);
  const attrs = collected.values as ProfileChanges;
  const errors: FieldErrors = collected.errors;
  const found: Partial<Record<FkField, RefInfo>> = {};

  if (attrs.gender) {
    const options = await getSetting("profile.gender_options");
    if (!options.includes(attrs.gender as string)) errors.gender = ["Choose a valid option."];
  }
  if (attrs.date_of_birth != null && (ageOn(attrs.date_of_birth as string) ?? 0) < 18) {
    errors.date_of_birth = ["You must be 18 or older to use THUDAKKAM."];
  }
  for (const field of Object.keys(FK_FIELDS) as FkField[]) {
    const id = attrs[field];
    if (id == null) continue;
    const ref = await activeRef(pool, FK_FIELDS[field], id as string);
    const wrongType =
      (field === "current_state" && ref?.type !== "state") ||
      (field === "current_district" && ref?.type !== "district") ||
      (field === "native_place" && ref?.type !== "state" && ref?.type !== "district");
    if (!ref || wrongType) errors[field] = [DOES_NOT_EXIST(id)];
    else found[field] = ref;
  }
  if (Object.keys(errors).length) throw new ValidationError(errors);

  const pick = async (field: FkField): Promise<RefInfo | null> => {
    if (field in attrs) return attrs[field] == null ? null : found[field]!;
    return anyRef(pool, FK_FIELDS[field], current?.ids[field] ?? null);
  };
  const religion = await pick("religion");
  const community = await pick("community");
  const sub = await pick("sub_community");
  if (community && religion && community.religion_id !== religion.id) {
    throw new ValidationError({ community: ["This community does not belong to the religion."] });
  }
  if (sub && (!community || sub.community_id !== community.id)) {
    throw new ValidationError({ sub_community: ["This sub-community does not belong to the community."] });
  }
  const country = await pick("current_country");
  const state = await pick("current_state");
  if (state && (!country || state.country_id !== country.id)) {
    throw new ValidationError({ current_state: ["This state does not belong to the country."] });
  }
  const district = await pick("current_district");
  if (district && (!state || district.parent_id !== state.id)) {
    throw new ValidationError({ current_district: ["This district does not belong to the state."] });
  }
  return attrs;
}

// ------------------------------------------------------------------ writes

export class EditConflict extends AppError {
  constructor(currentVersion: number) {
    super("This profile was changed by someone else. Reload it and try again.", "edit_conflict", 409, { current_version: currentVersion });
  }
}

function checkVersion(current: number, expected: unknown): void {
  if (expected === undefined || expected === null) return;
  if (Number(expected) !== current) throw new EditConflict(current);
}

async function refLabel(db: Db, table: string, id: string | null): Promise<{ id: string; label: string } | null> {
  if (!id) return null;
  const row = await one<{ name_en: string }>(db, `SELECT name_en FROM ${table} WHERE id = $1`, [id]);
  return { id, label: row?.name_en ?? "" };
}

async function completeness(db: Db, profileId: string, values: Record<string, unknown>): Promise<number> {
  let filled = COMPLETENESS_FIELDS.filter((f) => values[f] !== null && values[f] !== undefined && values[f] !== "").length;
  if (await one(db, "SELECT 1 FROM profile_photos WHERE profile_id = $1 LIMIT 1", [profileId])) filled += 1;
  return Math.round((100 * filled) / (COMPLETENESS_FIELDS.length + 1));
}

export async function recordChange(
  db: Db,
  entry: { profileId: string; actorId: string; actorRole: ActorRole; area: string; section?: string; field: string; oldValue?: unknown; newValue?: unknown; suggestionId?: string | null },
): Promise<void> {
  await query(
    db,
    `INSERT INTO profile_changes (id, created_at, actor_role, area, section, field, old_value, new_value, suggestion_id, changed_by_id, profile_id)
     VALUES ($1, now(), $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
    [
      randomUUID(),
      entry.actorRole,
      entry.area,
      entry.section ?? "",
      entry.field,
      entry.oldValue === undefined ? null : JSON.stringify(entry.oldValue),
      entry.newValue === undefined ? null : JSON.stringify(entry.newValue),
      entry.suggestionId ?? null,
      entry.actorId,
      entry.profileId,
    ],
  );
}

/** Apply validated values. Returns the fields that actually changed. */
export async function updateProfile(
  profileId: string,
  changes: ProfileChanges,
  opts: { actorId: string; actorRole: ActorRole; expectedVersion?: unknown; suggestionId?: string | null; request?: FastifyRequest | null },
): Promise<string[]> {
  return transaction(async (db) => {
    const locked = (await profileById(db, profileId, "en", true))!;
    checkVersion(locked.version, opts.expectedVersion);
    const values: Record<string, unknown> = {};
    for (const field of PROFILE_FIELDS) values[field] = isFk(field) ? locked.ids[field] : locked[field as Exclude<ProfileField, FkField>];
    const changed: ProfileField[] = [];
    for (const [field, next] of Object.entries(changes) as [ProfileField, string | number | null][]) {
      if (!(field in FIELD_TO_SECTION)) continue;
      const old = values[field] ?? null;
      if (old === (next ?? null)) continue;
      const repr = isFk(field)
        ? [await refLabel(db, FK_FIELDS[field], old as string | null), await refLabel(db, FK_FIELDS[field], next as string | null)]
        : [old, next];
      await recordChange(db, {
        profileId,
        actorId: opts.actorId,
        actorRole: opts.actorRole,
        area: "profile",
        section: FIELD_TO_SECTION[field],
        field,
        oldValue: repr[0],
        newValue: repr[1],
        suggestionId: opts.suggestionId,
      });
      values[field] = next;
      changed.push(field);
    }
    if (changed.length) {
      const sets = changed.map((field, i) => `${isFk(field) ? `${field}_id` : field} = $${i + 2}`);
      const pct = await completeness(db, profileId, values);
      await query(
        db,
        `UPDATE candidate_profiles SET ${sets.join(", ")}, version = version + 1, completeness_pct = $${changed.length + 2}, updated_at = now() WHERE id = $1`,
        [profileId, ...changed.map((f) => values[f]), pct],
      );
      await audit(db, "profile.updated", { actorId: opts.actorId, actorRole: opts.actorRole, targetType: PROFILE_TARGET, targetId: profileId, after: { fields: changed } }, opts.request);
    }
    return changed;
  });
}

/** Recompute completeness after photos change (Django recomputes on the next profile save). */
export async function refreshCompleteness(db: Db, profileId: string): Promise<void> {
  const row = await one<Record<string, unknown>>(db, "SELECT * FROM candidate_profiles WHERE id = $1", [profileId]);
  if (!row) return;
  const values = Object.fromEntries(PROFILE_FIELDS.map((f) => [f, row[isFk(f) ? `${f}_id` : f]]));
  await query(db, "UPDATE candidate_profiles SET completeness_pct = $2 WHERE id = $1", [profileId, await completeness(db, profileId, values)]);
}

export async function submitProfile(profile: ProfileRow, actorId: string, request: FastifyRequest): Promise<void> {
  if (!["draft", "changes_required"].includes(profile.status)) {
    throw new AppError("This profile cannot be submitted in its current state.", "invalid_state");
  }
  const missing = missingForSubmission(profile);
  if (missing.length) throw new AppError("Complete the required details before submitting.", "profile_incomplete", 400, { missing });
  const age = ageOn(profile.date_of_birth);
  if (age === null || age < 18) throw new AppError("You must be 18 or older to use THUDAKKAM.", "underage");
  await transaction(async (db) => {
    const updated = await one(
      db,
      `UPDATE candidate_profiles SET status = 'submitted', submitted_at = now(), version = version + 1, updated_at = now()
        WHERE id = $1 AND status IN ('draft', 'changes_required') RETURNING id`,
      [profile.id],
    );
    if (!updated) throw new AppError("This profile cannot be submitted in its current state.", "invalid_state");
    await audit(db, "profile.submitted", { actorId, actorRole: "candidate", targetType: PROFILE_TARGET, targetId: profile.id }, request);
  });
}

export function missingForSubmission(profile: ProfileRow): ProfileField[] {
  return REQUIRED_FOR_SUBMISSION.filter((f) => {
    const value = isFk(f) ? profile.ids[f] : profile[f as Exclude<ProfileField, FkField>];
    return value === null || value === "";
  });
}

/** Candidate-only pause/resume. Paused profiles leave discovery; approval is kept. */
export async function setPaused(profileId: string, pause: boolean, actorId: string, request: FastifyRequest): Promise<void> {
  await transaction(async (db) => {
    const row = await one<{ status: string }>(db, "SELECT status FROM candidate_profiles WHERE id = $1 FOR UPDATE", [profileId]);
    if (pause && row?.status !== "approved") throw new AppError("Only an approved profile can be paused.", "invalid_state");
    if (!pause && row?.status !== "paused") throw new AppError("This profile is not paused.", "invalid_state");
    await query(db, "UPDATE candidate_profiles SET status = $2, version = version + 1, updated_at = now() WHERE id = $1", [profileId, pause ? "paused" : "approved"]);
    await audit(db, pause ? "profile.paused" : "profile.resumed", { actorId, actorRole: "candidate", targetType: PROFILE_TARGET, targetId: profileId }, request);
  });
}

// ------------------------------------------------------------------ partner preferences

interface PreferencesRow extends Record<PreferenceChoice, string[]> {
  id: string;
  profile_id: string;
  seeking_genders: string[];
  age_min: number | null;
  age_max: number | null;
  height_min_cm: number | null;
  height_max_cm: number | null;
  marital_statuses: string[];
  must_have: string[];
  include_unspecified: Record<string, boolean>;
  about_partner: string;
  version: number;
}

export async function preferencesOf(db: Db, profileId: string, lock = false): Promise<PreferencesRow> {
  await ensureCompanions(db, profileId);
  return (await one<PreferencesRow>(db, `SELECT * FROM partner_preferences WHERE profile_id = $1${lock ? " FOR UPDATE" : ""}`, [profileId]))!;
}

async function m2mIds(db: Db, prefsId: string, field: PreferenceM2M): Promise<string[]> {
  const [table, col] = PREFERENCE_M2M[field];
  const rows = await query<{ id: string }>(db, `SELECT ${col} AS id FROM ${table} WHERE partnerpreferences_id = $1`, [prefsId]);
  return rows.map((r) => r.id).sort();
}

export async function preferencesData(db: Db, profileId: string, lang: Language): Promise<Record<string, unknown>> {
  const prefs = await preferencesOf(db, profileId);
  const out: Record<string, unknown> = {
    seeking_genders: prefs.seeking_genders,
    age_min: prefs.age_min,
    age_max: prefs.age_max,
    height_min_cm: prefs.height_min_cm,
    height_max_cm: prefs.height_max_cm,
    marital_statuses: prefs.marital_statuses,
  };
  for (const key of PREFERENCE_CHOICE_KEYS) out[key] = prefs[key];
  for (const [field, [table, col, refTable]] of Object.entries(PREFERENCE_M2M)) {
    const order = refTable === "nakshatras" || refTable === "rashis" ? "r.number" : "r.sort_order, r.name_en";
    out[field] = await query(
      db,
      `SELECT r.id, ${nameSql("r", lang)} AS name FROM ${table} l JOIN ${refTable} r ON r.id = l.${col} WHERE l.partnerpreferences_id = $1 ORDER BY ${order}`,
      [prefs.id],
    );
  }
  out.must_have = prefs.must_have;
  out.include_unspecified = prefs.include_unspecified;
  out.about_partner = prefs.about_partner;
  out.version = prefs.version;
  return out;
}

const PREFERENCE_RULES = {
  seeking_genders: stringList({ maxLength: 20, maxItems: 10 }),
  age_min: integer({ min: 18, max: 99, nullable: true }),
  age_max: integer({ min: 18, max: 99, nullable: true }),
  height_min_cm: integer({ min: 90, max: 250, nullable: true }),
  height_max_cm: integer({ min: 90, max: 250, nullable: true }),
  marital_statuses: choiceList(MARITAL_STATUSES),
  countries: pkList(),
  states: pkList(),
  diets: choiceList(DIETS),
  smoking: choiceList(HABITS),
  drinking: choiceList(HABITS),
  education_levels: choiceList(EDUCATION_LEVELS),
  employer_types: choiceList(EMPLOYER_TYPES),
  annual_incomes: choiceList(INCOME_BANDS),
  physical_statuses: choiceList(PHYSICAL_STATUSES),
  doshams: choiceList(DOSHAM_CHOICES),
  religions: pkList(),
  communities: pkList(),
  sub_communities: pkList(),
  mother_tongues: pkList(),
  nakshatras: pkList(),
  rashis: pkList(),
  must_have: choiceList(OPTIONAL_FILTER_KEYS),
  include_unspecified: boolDict(),
  about_partner: text(1000),
};

export type PreferenceChanges = Partial<Record<keyof typeof PREFERENCE_RULES, unknown>>;

export async function validatePreferenceChanges(body: unknown, profileId: string): Promise<PreferenceChanges> {
  const collected = collectPartial(PREFERENCE_RULES, body);
  const attrs = collected.values as Record<string, unknown>;
  const errors: FieldErrors = collected.errors;
  if (attrs.seeking_genders) {
    const options = await getSetting("profile.gender_options");
    if ((attrs.seeking_genders as string[]).some((g) => !options.includes(g))) errors.seeking_genders = ["Choose a valid option."];
    else attrs.seeking_genders = [...new Set(attrs.seeking_genders as string[])].sort();
  }
  if (attrs.include_unspecified && Object.keys(attrs.include_unspecified as object).some((k) => !(OPTIONAL_FILTER_KEYS as readonly string[]).includes(k))) {
    errors.include_unspecified = ["Choose a valid option."];
  }
  for (const [field, [, , refTable]] of Object.entries(PREFERENCE_M2M)) {
    const ids = attrs[field] as string[] | undefined;
    if (!ids?.length) continue;
    const rows = await query<{ id: string }>(pool, `SELECT id FROM ${refTable} WHERE id = ANY($1::uuid[]) AND is_active${field === "states" ? " AND type = 'state'" : ""}`, [ids]);
    const known = new Set(rows.map((r) => r.id));
    const bad = ids.find((id) => !known.has(id));
    if (bad) errors[field] = [DOES_NOT_EXIST(bad)];
  }
  if (Object.keys(errors).length) throw new ValidationError(errors);

  const prefs = await preferencesOf(pool, profileId);
  const value = (key: keyof PreferencesRow) => (key in attrs ? attrs[key] : prefs[key]) as number | null;
  const [ageLo, ageHi] = [value("age_min"), value("age_max")];
  if (ageLo && ageHi && ageLo > ageHi) throw new ValidationError({ age_min: ["Minimum age must not be above maximum age."] });
  const [hLo, hHi] = [value("height_min_cm"), value("height_max_cm")];
  if (hLo && hHi && hLo > hHi) throw new ValidationError({ height_min_cm: ["Minimum height must not be above maximum height."] });
  for (const key of ["must_have", "marital_statuses", ...PREFERENCE_CHOICE_KEYS]) {
    if (key in attrs) attrs[key] = [...new Set(attrs[key] as string[])].sort();
  }
  return attrs as PreferenceChanges;
}

const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export async function updatePreferences(
  profileId: string,
  changes: PreferenceChanges,
  opts: { actorId: string; actorRole: ActorRole; expectedVersion?: unknown; suggestionId?: string | null; request?: FastifyRequest | null },
): Promise<string[]> {
  return transaction(async (db) => {
    const locked = await preferencesOf(db, profileId, true);
    checkVersion(locked.version, opts.expectedVersion);
    const changed: string[] = [];
    const scalarSets: Record<string, unknown> = {};
    for (const [field, next] of Object.entries(changes)) {
      let oldRepr: unknown;
      let newRepr: unknown;
      if (field in PREFERENCE_M2M) {
        const oldIds = await m2mIds(db, locked.id, field as PreferenceM2M);
        const newIds = [...(next as string[])].sort();
        if (sameJson(oldIds, newIds)) continue;
        const [table, col] = PREFERENCE_M2M[field as PreferenceM2M];
        await query(db, `DELETE FROM ${table} WHERE partnerpreferences_id = $1`, [locked.id]);
        if (newIds.length) {
          await query(db, `INSERT INTO ${table} (partnerpreferences_id, ${col}) SELECT $1, unnest($2::uuid[])`, [locked.id, newIds]);
        }
        [oldRepr, newRepr] = [oldIds, newIds];
      } else if ((PREFERENCE_SCALARS as readonly string[]).includes(field)) {
        const old = locked[field as keyof PreferencesRow];
        if (sameJson(old, next)) continue;
        scalarSets[field] = next;
        [oldRepr, newRepr] = [old, next];
      } else {
        continue;
      }
      await recordChange(db, { profileId, actorId: opts.actorId, actorRole: opts.actorRole, area: "preferences", field, oldValue: oldRepr, newValue: newRepr, suggestionId: opts.suggestionId });
      changed.push(field);
    }
    if (changed.length) {
      const fields = Object.keys(scalarSets);
      const jsonFields = new Set(["seeking_genders", "marital_statuses", "must_have", "include_unspecified", ...PREFERENCE_CHOICE_KEYS]);
      const sets = fields.map((f, i) => `${f} = $${i + 2}`);
      await query(
        db,
        `UPDATE partner_preferences SET ${[...sets, "version = version + 1", "updated_at = now()"].join(", ")} WHERE id = $1`,
        [locked.id, ...fields.map((f) => (jsonFields.has(f) ? JSON.stringify(scalarSets[f]) : scalarSets[f]))],
      );
      await audit(db, "preferences.updated", { actorId: opts.actorId, actorRole: opts.actorRole, targetType: "candidate_profile", targetId: profileId, after: { fields: changed } }, opts.request);
    }
    return changed;
  });
}

export async function lookingForSet(profileId: string): Promise<boolean> {
  return (await preferencesOf(pool, profileId)).seeking_genders.length > 0;
}

// ------------------------------------------------------------------ privacy

export const PRIVACY_CHOICES = {
  profile_visibility: ["members", "hidden"],
  photo_visibility: ["members", "after_interest", "after_mutual"],
  cultural_visibility: ["members", "after_interest", "after_mutual", "only_me"],
  family_visibility: ["members", "after_interest", "after_mutual", "only_me"],
  sensitive_visibility: ["members", "after_interest", "after_mutual", "only_me"],
  contact_visibility: ["nobody", "mutual_connections"],
  interest_permission: ["all_eligible", "nobody"],
} as const;

/** On/off privacy switches (migration 0009). */
export const PRIVACY_SWITCHES = ["show_profile_visits"] as const;

export type PrivacySettings = { [K in keyof typeof PRIVACY_CHOICES]: (typeof PRIVACY_CHOICES)[K][number] } & { show_profile_visits: boolean };

export async function privacyOf(db: Db, profileId: string): Promise<PrivacySettings> {
  await ensureCompanions(db, profileId);
  return (await one<PrivacySettings>(db, `SELECT ${[...Object.keys(PRIVACY_CHOICES), ...PRIVACY_SWITCHES].join(", ")} FROM profile_privacy_settings WHERE profile_id = $1`, [profileId]))!;
}

export async function updatePrivacy(profileId: string, body: unknown, actorId: string, request: FastifyRequest): Promise<PrivacySettings> {
  const rules: Record<string, (value: unknown) => string | boolean> = Object.fromEntries([
    ...PRIVACY_SWITCHES.map((field) => [
      field,
      (value: unknown) => {
        if (typeof value !== "boolean") throw new ValidationError({ [field]: ["Must be a valid boolean."] });
        return value;
      },
    ]),
    ...Object.entries(PRIVACY_CHOICES).map(([field, choices]) => [
      field,
      (value: unknown) => {
        if (value === null) throw new ValidationError({ [field]: ["This field may not be null."] });
        if (typeof value !== "string" || !(choices as readonly string[]).includes(value)) {
          throw new ValidationError({ [field]: [`"${String(value)}" is not a valid choice.`] });
        }
        return value;
      },
    ]),
  ]);
  // Collect every field error at once, as DRF does.
  const errors: FieldErrors = {};
  const attrs: Record<string, string | boolean> = {};
  const input = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  for (const [field, rule] of Object.entries(rules)) {
    if (!(field in input)) continue;
    try {
      attrs[field] = rule(input[field]);
    } catch (error) {
      if (error instanceof ValidationError) Object.assign(errors, error.fields);
      else throw error;
    }
  }
  if (Object.keys(errors).length) throw new ValidationError(errors);

  return transaction(async (db) => {
    const before = await privacyOf(db, profileId);
    const changed = Object.keys(attrs).filter((k) => before[k as keyof PrivacySettings] !== attrs[k]).sort();
    if (!changed.length) return before;
    await query(db, `UPDATE profile_privacy_settings SET ${changed.map((f, i) => `${f} = $${i + 2}`).join(", ")}, updated_at = now() WHERE profile_id = $1`, [
      profileId,
      ...changed.map((f) => attrs[f]),
    ]);
    const after = { ...before, ...attrs } as PrivacySettings;
    await query(
      db,
      `INSERT INTO consent_records (id, created_at, candidate_profile_id, grantee_type, grantee_id, action, scopes, policy_version, ip, user_agent, occurred_at, actor_id)
       VALUES ($1, now(), $2, 'platform', $2, 'modified', $3, $4, NULL, '', now(), $5)`,
      [randomUUID(), profileId, JSON.stringify(changed.map((k) => `privacy.${k}=${after[k as keyof PrivacySettings]}`)), await getSetting("auth.terms_version"), actorId],
    );
    await audit(db, "privacy.updated", { actorId, actorRole: "candidate", targetType: PROFILE_TARGET, targetId: profileId, before, after }, request);
    return after;
  });
}

