/**
 * Mutual eligibility (D-10), port of backend/matchmaking/eligibility.py.
 *
 * Profile B is eligible for viewer A iff hard(A.preferences) ⊨ B and hard(B.preferences) ⊨ A.
 * * `seeking_genders` must be set on both sides; eligibility never derives from gender alone.
 * * Age, marital status and countries are hard filters whenever set.
 * * Every other filter is hard only when listed in `must_have`.
 * * A blank field on B satisfies a hard filter only if A's `include_unspecified` allows it.
 * * Income, physical status and dosham count as blank unless B shows them to all members, so a
 *   preference never reveals what someone chose to keep private.
 *
 * The SQL pre-filter applies every hard filter it can express in both directions and only ever
 * narrows; the exact rule is `satisfies()`, applied to every row returned. A guardian or broker
 * searching for a candidate goes through this same code with the candidate as viewer.
 */
import { AppError } from "../core/errors.js";
import { requireFeature } from "../core/features.js";
import { pool, query } from "../db/pool.js";
import { PREFERENCE_CHOICE_KEYS, PREFERENCE_CHOICES, type PreferenceChoice } from "../candidates/fields.js";
import { ageOn } from "../candidates/profiles.js";

export const INCLUDE_UNSPECIFIED_DEFAULTS: Record<string, boolean> = {
  height: false,
  religions: true,
  communities: true,
  sub_communities: true,
  mother_tongues: false,
  nakshatras: true,
  rashis: true,
  states: true,
  ...Object.fromEntries(PREFERENCE_CHOICE_KEYS.map((key) => [key, true])),
};

/** Preferences that hold reference ids: preference → profile column. */
export const REF_FILTERS = [
  ["religions", "religion_id"],
  ["communities", "community_id"],
  ["sub_communities", "sub_community_id"],
  ["mother_tongues", "mother_tongue_id"],
  ["nakshatras", "nakshatra_id"],
  ["rashis", "rashi_id"],
  ["states", "current_state_id"],
] as const;

type RefKey = (typeof REF_FILTERS)[number][0];
type RefAttr = (typeof REF_FILTERS)[number][1];
type ChoiceAttr = (typeof PREFERENCE_CHOICES)[PreferenceChoice][0];

/** Details that count only when shown to all members: field → its privacy setting. */
const PRIVATE_CHOICES: Partial<Record<ChoiceAttr, string>> = {
  annual_income: "sensitive_visibility",
  physical_status: "sensitive_visibility",
  dosham: "cultural_visibility",
};

/** SQL for a profile's choice as every member may know it ('' when blank or not shown to all). */
function visibleChoiceSql(attr: ChoiceAttr): string {
  const setting = PRIVATE_CHOICES[attr];
  return setting ? `(CASE WHEN priv.${setting} = 'members' THEN p.${attr} ELSE '' END)` : `p.${attr}`;
}

export interface Preferences extends Record<PreferenceChoice, string[]> {
  id: string;
  seeking_genders: string[];
  age_min: number | null;
  age_max: number | null;
  height_min_cm: number | null;
  height_max_cm: number | null;
  marital_statuses: string[];
  must_have: string[];
  include_unspecified: Record<string, boolean>;
  countries: string[];
  religions: string[];
  communities: string[];
  sub_communities: string[];
  mother_tongues: string[];
  nakshatras: string[];
  rashis: string[];
  states: string[];
}

/** The facts eligibility needs about a profile, plus that profile's own preferences. */
export interface Subject extends Record<RefAttr, string | null>, Record<ChoiceAttr, string> {
  id: string;
  owner_user_id: string | null;
  status: string;
  gender: string;
  date_of_birth: string | null;
  marital_status: string;
  current_country_id: string | null;
  height_cm: number | null;
  completeness_pct: number;
  approved_at: Date | null;
  created_at: Date;
  updated_at: Date;
  last_login: Date | null;
  prefs: Preferences | null;
}

const M2M = [
  ["countries", "partner_preferences_countries", "country_id"],
  ["religions", "partner_preferences_religions", "religion_id"],
  ["communities", "partner_preferences_communities", "community_id"],
  ["sub_communities", "partner_preferences_sub_communities", "subcommunity_id"],
  ["mother_tongues", "partner_preferences_mother_tongues", "language_id"],
  ["nakshatras", "partner_preferences_nakshatras", "nakshatra_id"],
  ["rashis", "partner_preferences_rashis", "rashi_id"],
  ["states", "partner_preferences_states", "location_id"],
] as const;

const SUBJECT_SELECT = `
  SELECT p.id, p.owner_user_id, p.status, p.gender, p.date_of_birth, p.marital_status, p.current_country_id, p.height_cm,
         p.religion_id, p.community_id, p.sub_community_id, p.mother_tongue_id, p.nakshatra_id, p.rashi_id,
         p.completeness_pct, p.approved_at, p.created_at, p.updated_at, p.current_state_id, u.last_login,
         ${PREFERENCE_CHOICE_KEYS.map((key) => PREFERENCE_CHOICES[key][0]).map((attr) => `${visibleChoiceSql(attr)} AS ${attr}`).join(", ")},
         CASE WHEN pp.id IS NULL THEN NULL ELSE json_build_object(
           'id', pp.id, 'seeking_genders', pp.seeking_genders, 'age_min', pp.age_min, 'age_max', pp.age_max,
           'height_min_cm', pp.height_min_cm, 'height_max_cm', pp.height_max_cm, 'marital_statuses', pp.marital_statuses,
           'must_have', pp.must_have, 'include_unspecified', pp.include_unspecified,
           ${PREFERENCE_CHOICE_KEYS.map((key) => `'${key}', pp.${key}`).join(", ")},
           ${M2M.map(([name, table, col]) => `'${name}', (SELECT coalesce(json_agg(${col}), '[]'::json) FROM ${table} WHERE partnerpreferences_id = pp.id)`).join(",\n           ")}
         ) END AS prefs
    FROM candidate_profiles p
    LEFT JOIN users u ON u.id = p.owner_user_id
    LEFT JOIN partner_preferences pp ON pp.profile_id = p.id
    LEFT JOIN profile_privacy_settings priv ON priv.profile_id = p.id`;

export async function subjectById(id: string): Promise<Subject | undefined> {
  return (await query<Subject>(pool, `${SUBJECT_SELECT} WHERE p.id = $1`, [id]))[0];
}

/** Does `subject` satisfy the hard filters of `prefs`? */
export function satisfies(prefs: Preferences | null, subject: Subject): boolean {
  if (!prefs || !prefs.seeking_genders?.length || !prefs.seeking_genders.includes(subject.gender)) return false;
  const age = ageOn(subject.date_of_birth);
  if (prefs.age_min && (age === null || age < prefs.age_min)) return false;
  if (prefs.age_max && (age === null || age > prefs.age_max)) return false;
  if (prefs.marital_statuses?.length && !prefs.marital_statuses.includes(subject.marital_status)) return false;
  if (prefs.countries.length && !prefs.countries.includes(subject.current_country_id as string)) return false;
  const must = new Set(prefs.must_have ?? []);
  const include = { ...INCLUDE_UNSPECIFIED_DEFAULTS, ...(prefs.include_unspecified ?? {}) };
  if (must.has("height") && (prefs.height_min_cm || prefs.height_max_cm)) {
    if (subject.height_cm === null) {
      if (!include.height) return false;
    } else if ((prefs.height_min_cm && subject.height_cm < prefs.height_min_cm) || (prefs.height_max_cm && subject.height_cm > prefs.height_max_cm)) {
      return false;
    }
  }
  for (const [key, attr] of REF_FILTERS) {
    if (!must.has(key)) continue;
    const wanted = prefs[key as RefKey];
    if (!wanted.length) continue;
    const value = subject[attr];
    if (value === null) {
      if (!include[key]) return false;
    } else if (!wanted.includes(value)) {
      return false;
    }
  }
  for (const key of PREFERENCE_CHOICE_KEYS) {
    if (!must.has(key) || !prefs[key]?.length) continue;
    const value = subject[PREFERENCE_CHOICES[key][0]];
    if (value ? !(prefs[key] as string[]).includes(value) : !include[key]) return false;
  }
  return true;
}

export class DiscoveryUnavailable extends AppError {
  constructor(message: string, code: string) {
    super(message, code, 409);
  }
}

/** The viewer may search only with an approved, active profile and "looking for" set. */
export async function ensureCanDiscover(viewer: Subject): Promise<Preferences> {
  await requireFeature("discovery");
  if (viewer.status === "paused") throw new DiscoveryUnavailable("Your profile is paused. Resume it to search and send interests.", "profile_paused");
  if (viewer.status !== "approved") throw new DiscoveryUnavailable("Discovery opens once the profile is approved.", "profile_not_approved");
  if (!viewer.prefs || !viewer.prefs.seeking_genders?.length) {
    throw new DiscoveryUnavailable("Choose whom you are looking for in partner preferences first.", "seeking_not_set");
  }
  return viewer.prefs;
}

/** Profiles this profile has blocked or been blocked by. */
export async function blockedIds(profileId: string): Promise<Set<string>> {
  const rows = await query<{ blocker_id: string; blocked_id: string }>(
    pool,
    "SELECT blocker_id, blocked_id FROM blocked_users WHERE blocker_id = $1 OR blocked_id = $1",
    [profileId],
  );
  const ids = new Set(rows.flatMap((r) => [r.blocker_id, r.blocked_id]));
  ids.delete(profileId);
  return ids;
}

/** Owners hidden from discovery by an active moderation action (SQL, alias-free subquery). */
export const HIDDEN_OWNERS_SQL = `SELECT target_user_id FROM moderation_actions
  WHERE action = 'hide_from_discovery' AND lifted_at IS NULL AND (ends_at IS NULL OR ends_at > now())`;

/** `today` minus `years` (29 February becomes 28 February), as YYYY-MM-DD in UTC. */
export function yearsAgo(years: number, today = new Date()): string {
  const y = today.getUTCFullYear() - years;
  const m = today.getUTCMonth();
  let d = today.getUTCDate();
  if (m === 1 && d === 29 && !(y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0))) d = 28;
  return `${String(y).padStart(4, "0")}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** SQL conditions builder with numbered parameters. */
export class Sql {
  readonly where: string[] = [];
  readonly values: unknown[] = [];
  param(value: unknown): string {
    this.values.push(value);
    return `$${this.values.length}`;
  }
  and(condition: string): this {
    this.where.push(condition);
    return this;
  }
}

function viewerFilters(sql: Sql, prefs: Preferences): void {
  if (prefs.age_min) sql.and(`p.date_of_birth <= ${sql.param(yearsAgo(prefs.age_min))}::date`);
  if (prefs.age_max) sql.and(`p.date_of_birth > ${sql.param(yearsAgo(prefs.age_max + 1))}::date`);
  if (prefs.marital_statuses?.length) sql.and(`p.marital_status = ANY(${sql.param(prefs.marital_statuses)}::text[])`);
  if (prefs.countries.length) sql.and(`p.current_country_id = ANY(${sql.param(prefs.countries)}::uuid[])`);
  const must = new Set(prefs.must_have ?? []);
  const include = { ...INCLUDE_UNSPECIFIED_DEFAULTS, ...(prefs.include_unspecified ?? {}) };
  if (must.has("height") && (prefs.height_min_cm || prefs.height_max_cm)) {
    const range: string[] = [];
    if (prefs.height_min_cm) range.push(`p.height_cm >= ${sql.param(prefs.height_min_cm)}`);
    if (prefs.height_max_cm) range.push(`p.height_cm <= ${sql.param(prefs.height_max_cm)}`);
    sql.and(include.height ? `((${range.join(" AND ")}) OR p.height_cm IS NULL)` : `(${range.join(" AND ")})`);
  }
  for (const [key, attr] of REF_FILTERS) {
    const wanted = must.has(key) ? prefs[key as RefKey] : [];
    if (!wanted.length) continue;
    const hit = `p.${attr} = ANY(${sql.param(wanted)}::uuid[])`;
    sql.and(include[key] ? `(${hit} OR p.${attr} IS NULL)` : hit);
  }
  for (const key of PREFERENCE_CHOICE_KEYS) {
    if (!must.has(key) || !prefs[key]?.length) continue;
    const accepted = include[key] ? [...prefs[key], ""] : prefs[key];
    sql.and(`${visibleChoiceSql(PREFERENCE_CHOICES[key][0])} = ANY(${sql.param(accepted)}::text[])`);
  }
}

function theirFilters(sql: Sql, viewer: Subject): void {
  const age = ageOn(viewer.date_of_birth);
  if (age === null) sql.and("pp.age_min IS NULL AND pp.age_max IS NULL");
  else {
    const a = sql.param(age);
    sql.and(`(pp.age_min IS NULL OR pp.age_min <= ${a}) AND (pp.age_max IS NULL OR pp.age_max >= ${a})`);
  }
  sql.and(`(pp.marital_statuses = '[]'::jsonb OR pp.marital_statuses @> jsonb_build_array(${sql.param(viewer.marital_status)}::text))`);
  sql.and(
    `(NOT EXISTS (SELECT 1 FROM partner_preferences_countries c WHERE c.partnerpreferences_id = pp.id)
      OR EXISTS (SELECT 1 FROM partner_preferences_countries c WHERE c.partnerpreferences_id = pp.id AND c.country_id = ${sql.param(viewer.current_country_id)}::uuid))`,
  );
}

function baseFilters(sql: Sql, viewer: Subject, prefs: Preferences, blocked: Set<string>): void {
  sql
    .and("p.status = 'approved'")
    .and("u.status = 'active'")
    .and("priv.profile_visibility = 'members'")
    .and(`p.gender = ANY(${sql.param(prefs.seeking_genders)}::text[])`)
    .and(`pp.seeking_genders @> jsonb_build_array(${sql.param(viewer.gender)}::text)`)
    .and(`p.id <> ${sql.param(viewer.id)}`)
    .and(`NOT (p.id = ANY(${sql.param([...blocked])}::uuid[]))`)
    .and(`p.owner_user_id NOT IN (${HIDDEN_OWNERS_SQL})`);
}

/** Extra search conditions on alias `p`; `build` adds them to the shared Sql. */
export type Extra = (sql: Sql) => void;

/** Every profile mutually eligible for the viewer, newest approval first. */
export async function eligibleProfilesFor(viewer: Subject, extra?: Extra): Promise<Subject[]> {
  const prefs = await ensureCanDiscover(viewer);
  const sql = new Sql();
  baseFilters(sql, viewer, prefs, await blockedIds(viewer.id));
  viewerFilters(sql, prefs);
  theirFilters(sql, viewer);
  extra?.(sql);
  const rows = await query<Subject>(pool, `${SUBJECT_SELECT} WHERE ${sql.where.join(" AND ")} ORDER BY p.approved_at DESC, p.id`, sql.values);
  return rows.filter((p) => satisfies(prefs, p) && satisfies(p.prefs, viewer));
}

export async function isEligible(viewer: Subject, targetId: string): Promise<boolean> {
  let prefs: Preferences;
  try {
    prefs = await ensureCanDiscover(viewer);
  } catch (error) {
    if (error instanceof DiscoveryUnavailable) return false;
    throw error;
  }
  const sql = new Sql();
  baseFilters(sql, viewer, prefs, await blockedIds(viewer.id));
  sql.and(`p.id = ${sql.param(targetId)}`);
  const target = (await query<Subject>(pool, `${SUBJECT_SELECT} WHERE ${sql.where.join(" AND ")}`, sql.values))[0];
  return Boolean(target && satisfies(prefs, target) && satisfies(target.prefs, viewer));
}
