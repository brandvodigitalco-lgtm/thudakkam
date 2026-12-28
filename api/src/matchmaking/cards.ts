/**
 * What one member may see about another (port of candidates.serializers.member_card and
 * matchmaking.services.Relations). Never includes full name, phone, email, exact date of birth
 * or internal state; cultural, family and photo details follow the owner's privacy settings at
 * the viewer's relationship level.
 */
import type { Language } from "../core/i18n.js";
import { pool, query, type Db } from "../db/pool.js";
import { ageOn, type Ref } from "../candidates/profiles.js";
import { FK_FIELDS, VISIBILITY_LEVELS, type VisibilityLevel } from "../candidates/fields.js";

export type Level = "members" | "after_interest" | "after_mutual";

interface CardRow {
  id: string;
  profile_code: string;
  display_name: string;
  date_of_birth: string | null;
  gender: string;
  height_cm: number | null;
  marital_status: string;
  city: string;
  education_level: string;
  field_of_study: string;
  occupation: string;
  employer_type: string;
  work_city: string;
  willing_to_relocate: string;
  smoking: string;
  drinking: string;
  hobbies: string;
  annual_income: string;
  physical_status: string;
  dosham: string;
  gothram: string;
  suddha_jadhagam: string;
  additional_degree: string;
  diet: string;
  completeness_pct: number;
  phone_verified: boolean;
  identity_verified: boolean;
  approved_photo_ids: string[];
  about: string;
  family_type: string;
  family_status: string;
  family_values: string;
  father_occupation: string;
  mother_occupation: string;
  siblings: string;
  about_family: string;
  photo_visibility: VisibilityLevel | null;
  cultural_visibility: VisibilityLevel | null;
  family_visibility: VisibilityLevel | null;
  sensitive_visibility: VisibilityLevel | null;
  primary_photo_id: string | null;
  refs: Record<string, Ref | null>;
}

const nameSql = (lang: Language) => (lang === "ml" ? "COALESCE(NULLIF(r.name_ml, ''), r.name_en)" : "r.name_en");

/** Load what member cards need for many profiles in one query. */
export async function loadCardRows(db: Db, ids: string[], lang: Language): Promise<Map<string, CardRow>> {
  if (!ids.length) return new Map();
  const refs = Object.entries(FK_FIELDS)
    .map(([field, table]) => `'${field}', (SELECT json_build_object('id', r.id, 'name', ${nameSql(lang)}) FROM ${table} r WHERE r.id = p.${field}_id)`)
    .join(", ");
  const rows = await query<CardRow>(
    db,
    `SELECT p.id, p.profile_code, p.display_name, p.date_of_birth, p.gender, p.height_cm, p.marital_status, p.city,
            p.education_level, p.field_of_study, p.occupation, p.employer_type, p.work_city, p.willing_to_relocate, p.smoking, p.drinking, p.hobbies, p.annual_income, p.physical_status, p.dosham, p.gothram, p.suddha_jadhagam, p.additional_degree, p.diet, p.completeness_pct, p.about,
            (u.phone_verified_at IS NOT NULL) AS phone_verified,
            EXISTS (SELECT 1 FROM verification_cases vc WHERE vc.user_id = p.owner_user_id AND vc.status = 'approved') AS identity_verified,
            ARRAY(SELECT ph.id FROM profile_photos ph WHERE ph.profile_id = p.id AND ph.moderation_status = 'approved'
                   ORDER BY ph.is_primary DESC, ph.created_at, ph.id) AS approved_photo_ids, p.family_type, p.family_status, p.family_values, p.father_occupation, p.mother_occupation, p.siblings,
            p.about_family, priv.photo_visibility, priv.cultural_visibility, priv.family_visibility, priv.sensitive_visibility,
            (SELECT ph.id FROM profile_photos ph WHERE ph.profile_id = p.id AND ph.moderation_status = 'approved' AND ph.is_primary LIMIT 1) AS primary_photo_id,
            json_build_object(${refs}) AS refs
       FROM candidate_profiles p LEFT JOIN profile_privacy_settings priv ON priv.profile_id = p.id
       LEFT JOIN users u ON u.id = p.owner_user_id
      WHERE p.id = ANY($1::uuid[])`,
    [ids],
  );
  return new Map(rows.map((r) => [r.id, r]));
}

/**
 * `photoGrant`: the owner approved this viewer's photo request, which opens the photos whatever
 * the photo setting says. `photoRequest` is the viewer's own request status, shown only while
 * the photos stay hidden.
 */
export function memberCard(
  row: CardRow,
  level: Level,
  extras: Record<string, unknown> = {},
  photo: { grant?: boolean; request?: string | null } = {},
): Record<string, unknown> {
  const rank = VISIBILITY_LEVELS[level];
  const allowed = (setting: VisibilityLevel | null) => setting === null || rank >= VISIBILITY_LEVELS[setting];
  const card: Record<string, unknown> = {
    id: row.id,
    profile_code: row.profile_code,
    display_name: row.display_name,
    age: ageOn(row.date_of_birth),
    gender: row.gender,
    height_cm: row.height_cm,
    marital_status: row.marital_status,
    city: row.city,
    current_country: row.refs.current_country ?? null,
    current_state: row.refs.current_state ?? null,
    current_district: row.refs.current_district ?? null,
    willing_to_relocate: row.willing_to_relocate,
    education_level: row.education_level,
    field_of_study: row.field_of_study,
    additional_degree: row.additional_degree,
    occupation: row.occupation,
    employer_type: row.employer_type,
    work_country: row.refs.work_country ?? null,
    work_city: row.work_city,
    diet: row.diet,
    smoking: row.smoking,
    drinking: row.drinking,
    hobbies: row.hobbies,
    completeness_pct: row.completeness_pct,
    verified: { mobile: Boolean(row.phone_verified), identity: Boolean(row.identity_verified) },
    mother_tongue: row.refs.mother_tongue ?? null,
    about: row.about,
    primary_photo_id: null,
  };
  if (allowed(row.cultural_visibility)) {
    for (const key of ["religion", "community", "sub_community", "nakshatra", "rashi"]) card[key] = row.refs[key] ?? null;
    Object.assign(card, { dosham: row.dosham, gothram: row.gothram, suddha_jadhagam: row.suddha_jadhagam });
  }
  if (allowed(row.sensitive_visibility)) Object.assign(card, { annual_income: row.annual_income, physical_status: row.physical_status });
  if (allowed(row.family_visibility)) {
    Object.assign(card, {
      family_type: row.family_type,
      family_status: row.family_status,
      family_values: row.family_values,
      father_occupation: row.father_occupation,
      mother_occupation: row.mother_occupation,
      siblings: row.siblings,
      about_family: row.about_family,
      native_place: row.refs.native_place ?? null,
    });
  }
  const photoCount = row.approved_photo_ids?.length ?? 0;
  if (allowed(row.photo_visibility) || photo.grant) {
    card.primary_photo_id = row.primary_photo_id ?? row.approved_photo_ids?.[0] ?? null;
    card.photo_ids = row.approved_photo_ids ?? [];
    card.photos_hidden = false;
  } else {
    // Photos exist but this viewer may not see them yet: they can ask (no ids are sent).
    card.photos_hidden = photoCount > 0;
    if (photoCount > 0) card.photo_request_status = photo.request ?? null;
  }
  return { ...card, ...extras };
}

/** Relationship facts between one viewer and many profiles, in three queries. */
export class Relations {
  readonly connected = new Set<string>();
  readonly openInterest = new Set<string>();
  readonly latestStatus = new Map<string, string>();
  readonly shortlisted = new Set<string>();
  readonly photoRequests = new Map<string, string>();

  static async load(viewerId: string, others: string[]): Promise<Relations> {
    const rel = new Relations();
    if (!others.length) return rel;
    const connections = await query<{ a: string; b: string }>(
      pool,
      `SELECT profile_a_id AS a, profile_b_id AS b FROM match_connections
        WHERE status = 'active' AND ((profile_a_id = $1 AND profile_b_id = ANY($2::uuid[])) OR (profile_b_id = $1 AND profile_a_id = ANY($2::uuid[])))`,
      [viewerId, others],
    );
    for (const c of connections) rel.connected.add(c.a === viewerId ? c.b : c.a);
    const interests = await query<{ from_profile_id: string; to_profile_id: string; status: string }>(
      pool,
      `SELECT from_profile_id, to_profile_id, status FROM interest_requests
        WHERE (from_profile_id = $1 AND to_profile_id = ANY($2::uuid[])) OR (to_profile_id = $1 AND from_profile_id = ANY($2::uuid[]))
        ORDER BY created_at, id`,
      [viewerId, others],
    );
    for (const i of interests) {
      const other = i.from_profile_id === viewerId ? i.to_profile_id : i.from_profile_id;
      rel.latestStatus.set(other, i.status); // ascending: the newest wins
      if (i.status === "sent" || i.status === "accepted") rel.openInterest.add(other);
    }
    const shortlist = await query<{ profile_id: string }>(pool, "SELECT profile_id FROM shortlists WHERE owner_profile_id = $1 AND profile_id = ANY($2::uuid[])", [
      viewerId,
      others,
    ]);
    for (const s of shortlist) rel.shortlisted.add(s.profile_id);
    const photoRequests = await query<{ owner_profile_id: string; status: string }>(
      pool,
      "SELECT owner_profile_id, status FROM photo_access_requests WHERE requester_profile_id = $1 AND owner_profile_id = ANY($2::uuid[])",
      [viewerId, others],
    );
    for (const r of photoRequests) rel.photoRequests.set(r.owner_profile_id, r.status);
    return rel;
  }

  photo(other: string): { grant: boolean; request: string | null } {
    const status = this.photoRequests.get(other) ?? null;
    return { grant: status === "approved", request: status };
  }

  level(other: string): Level {
    if (this.connected.has(other)) return "after_mutual";
    return this.openInterest.has(other) ? "after_interest" : "members";
  }
}

export async function relationshipLevel(viewerId: string, targetId: string): Promise<Level> {
  return (await Relations.load(viewerId, [targetId])).level(targetId);
}

/** Member cards plus the viewer's shortlist and latest-interest flags, for a whole page. */
export async function cardsWithFlags(viewerId: string, targetIds: string[], lang: Language): Promise<Record<string, unknown>[]> {
  const rows = await loadCardRows(pool, targetIds, lang);
  const rel = await Relations.load(viewerId, targetIds);
  return targetIds.map((id) =>
    memberCard(rows.get(id)!, rel.level(id), { shortlisted: rel.shortlisted.has(id), latest_interest_status: rel.latestStatus.get(id) ?? null }, rel.photo(id)),
  );
}

/** Plain cards at given levels (no flags), keeping order. */
export async function cardsAt(targets: { id: string; level: Level; photo?: { grant: boolean; request: string | null } }[], lang: Language): Promise<Record<string, unknown>[]> {
  const rows = await loadCardRows(pool, targets.map((t) => t.id), lang);
  return targets.map((t) => memberCard(rows.get(t.id)!, t.level, {}, t.photo));
}
