/**
 * Candidate discovery: search, member profiles, recommendations, recently viewed, compare,
 * shortlist and blocks; plus the private photo endpoint. Port of backend/matchmaking/views.py
 * (discovery parts) and candidates.views.PhotoFileView.
 */
import { randomUUID } from "node:crypto";

import type { FastifyInstance, FastifyRequest } from "fastify";

import { route } from "../app.js";
import { requireRole } from "../auth/permissions.js";
import { DIETS, DOSHAM_CHOICES, EDUCATION_LEVELS, EMPLOYER_TYPES, HABITS, INCOME_BANDS, MARITAL_STATUSES, PHYSICAL_STATUSES, RELOCATE_CHOICES, VISIBILITY_LEVELS } from "../candidates/fields.js";
import { photoById, type PhotoRow } from "../candidates/photos.js";
import { getOrCreateProfile, privacyOf } from "../candidates/profiles.js";
import { notFound, ValidationError, type FieldErrors } from "../core/errors.js";
import { pageOf, paginate } from "../core/pagination.js";
import { getSetting } from "../core/settings.js";
import { isUuid } from "../core/validate.js";
import { one, pool, query } from "../db/pool.js";
import { cardsAt, cardsWithFlags, Relations, relationshipLevel } from "../matchmaking/cards.js";
import { explain } from "../matchmaking/compatibility.js";
import { eligibleProfilesFor, ensureCanDiscover, isEligible, subjectById, yearsAgo, type Extra, type Subject } from "../matchmaking/eligibility.js";
import { recommend } from "../matchmaking/recommendations.js";
import { addToShortlist, block } from "../matchmaking/services.js";
import { storage } from "../storage/storage.js";
import { checkSearchFilters } from "../subscriptions/entitlements.js";

/** The signed-in candidate's own profile, as an eligibility subject. */
export async function me(request: FastifyRequest): Promise<Subject> {
  const user = requireRole(request.user, "candidate");
  const profile = await getOrCreateProfile(user.id, request.lang);
  return (await subjectById(profile.id))!;
}

/**
 * A profile the viewer may look at: mutually eligible, or already in an interest or connection
 * with the viewer (so history stays readable). Anything else is a 404, whatever the reason.
 */
export async function visibleTarget(viewer: Subject, profileId: unknown): Promise<string> {
  if (!isUuid(profileId)) throw notFound();
  const id = profileId.toLowerCase();
  if (id === viewer.id || !(await one(pool, "SELECT 1 FROM candidate_profiles WHERE id = $1", [id]))) throw notFound();
  if ((await isEligible(viewer, id)) || (await relationshipLevel(viewer.id, id)) !== "members") return id;
  throw notFound();
}

/** Page an in-memory list the way the Django API pages querysets. */
export async function pageList<T>(request: FastifyRequest, items: T[], render: (page: T[]) => Promise<Record<string, unknown>[]>) {
  return paginate(
    request,
    async () => items.length,
    async (limit, offset) => render(items.slice(offset, offset + limit)),
  );
}

// ------------------------------------------------------------------ search parameters

const CULTURAL_FILTERS = new Set(["religion", "community", "sub_community", "nakshatra", "rashi"]);

export const SORTS = ["newest", "recently_updated", "age_asc", "age_desc"] as const;
export type Sort = (typeof SORTS)[number];

export function sortParam(raw: string | undefined): Sort {
  if (raw === undefined || raw === "") return "newest";
  if (!(SORTS as readonly string[]).includes(raw)) throw new ValidationError({ sort: [`"${raw}" is not a valid choice.`] });
  return raw as Sort;
}

/** Order eligible profiles; ties keep the newest approval first. */
export function sortProfiles<T extends Subject>(items: T[], sort: Sort): T[] {
  const time = (d: Date | null) => (d ? d.getTime() : 0);
  const dob = (p: Subject) => (p.date_of_birth ? new Date(p.date_of_birth).getTime() : Number.NaN);
  const copy = [...items];
  if (sort === "recently_updated") copy.sort((a, b) => time(b.updated_at) - time(a.updated_at));
  else if (sort === "age_asc") copy.sort((a, b) => (dob(b) || 0) - (dob(a) || 0)); // youngest first
  else if (sort === "age_desc") copy.sort((a, b) => (dob(a) || Infinity) - (dob(b) || Infinity));
  return copy;
}

export function searchParams(raw: Record<string, string | undefined>): { extra: Extra; params: Record<string, unknown> } {
  const errors: FieldErrors = {};
  const params: Record<string, unknown> = {};
  for (const key of ["age_min", "age_max"]) {
    const value = raw[key];
    if (value === undefined) continue;
    if (!/^\s*\d+\s*$/.test(value)) errors[key] = ["A valid integer is required."];
    else if (Number(value) < 18) errors[key] = ["Ensure this value is greater than or equal to 18."];
    else if (Number(value) > 99) errors[key] = ["Ensure this value is less than or equal to 99."];
    else params[key] = Number(value);
  }
  for (const key of ["religion", "community", "sub_community", "mother_tongue", "nakshatra", "rashi", "country"]) {
    const value = raw[key];
    if (value === undefined) continue;
    if (!isUuid(value)) errors[key] = ["Must be a valid UUID."];
    else params[key] = value.toLowerCase();
  }
  for (const [key, choices] of [
    ["marital_status", MARITAL_STATUSES],
    ["education_level", EDUCATION_LEVELS],
  ] as const) {
    const value = raw[key];
    if (value === undefined) continue;
    if (!(choices as readonly string[]).includes(value)) errors[key] = [`"${value}" is not a valid choice.`];
    else params[key] = value;
  }
  for (const key of ["height_min", "height_max"]) {
    const value = raw[key];
    if (value === undefined || value === "") continue;
    if (!/^\s*\d+\s*$/.test(value)) errors[key] = ["A valid integer is required."];
    else if (Number(value) < 90 || Number(value) > 250) errors[key] = ["Give a height between 90 and 250 cm."];
    else params[key] = Number(value);
  }
  for (const [key, choices] of [
    ["diet", DIETS],
    ["employer_type", EMPLOYER_TYPES],
    ["smoking", HABITS],
    ["drinking", HABITS],
    ["willing_to_relocate", RELOCATE_CHOICES],
    ["annual_income", INCOME_BANDS],
    ["physical_status", PHYSICAL_STATUSES],
    ["dosham", DOSHAM_CHOICES],
  ] as const) {
    const value = raw[key];
    if (value === undefined || value === "") continue;
    if (!(choices as readonly string[]).includes(value)) errors[key] = [`"${value}" is not a valid choice.`];
    else params[key] = value;
  }
  for (const key of ["state", "district", "native", "work_country"]) {
    const value = raw[key];
    if (value === undefined || value === "") continue;
    if (!isUuid(value)) errors[key] = ["Must be a valid UUID."];
    else params[key] = value.toLowerCase();
  }
  if (raw.q !== undefined && raw.q.trim() !== "") {
    const q = raw.q.trim();
    if (q.length < 2) errors.q = ["Type at least 2 letters."];
    else if (q.length > 60) errors.q = ["Ensure this field has no more than 60 characters."];
    else params.q = q;
  }
  if (raw.city !== undefined) {
    const city = raw.city.trim();
    if (!city) errors.city = ["This field may not be blank."];
    else if (city.length > 100) errors.city = ["Ensure this field has no more than 100 characters."];
    else params.city = city;
  }
  if (Object.keys(errors).length) throw new ValidationError(errors);

  const extra: Extra = (sql) => {
    if (params.age_min !== undefined) sql.and(`p.date_of_birth <= ${sql.param(yearsAgo(params.age_min as number))}::date`);
    if (params.age_max !== undefined) sql.and(`p.date_of_birth > ${sql.param(yearsAgo((params.age_max as number) + 1))}::date`);
    const columns: Record<string, string> = {
      religion: "religion_id",
      community: "community_id",
      sub_community: "sub_community_id",
      mother_tongue: "mother_tongue_id",
      nakshatra: "nakshatra_id",
      rashi: "rashi_id",
      country: "current_country_id",
      marital_status: "marital_status",
      education_level: "education_level",
    };
    for (const [key, column] of Object.entries(columns)) {
      if (params[key] === undefined) continue;
      sql.and(`p.${column} = ${sql.param(params[key])}${column.endsWith("_id") ? "::uuid" : ""}`);
      // A search never reveals a detail its owner keeps private: cultural filters only match
      // profiles that show those details to all eligible members.
      if (CULTURAL_FILTERS.has(key)) sql.and("priv.cultural_visibility = 'members'");
    }
    if (params.height_min !== undefined) sql.and(`p.height_cm >= ${sql.param(params.height_min)}`);
    if (params.height_max !== undefined) sql.and(`p.height_cm <= ${sql.param(params.height_max)}`);
    for (const key of ["diet", "employer_type", "smoking", "drinking", "willing_to_relocate"]) {
      if (params[key] !== undefined) sql.and(`p.${key} = ${sql.param(params[key])}`);
    }
    for (const [key, setting] of [["annual_income", "sensitive"], ["physical_status", "sensitive"], ["dosham", "cultural"]] as const) {
      if (params[key] !== undefined) sql.and(`p.${key} = ${sql.param(params[key])}`).and(`priv.${setting}_visibility = 'members'`);
    }
    if (params.work_country !== undefined) sql.and(`p.work_country_id = ${sql.param(params.work_country)}::uuid`);
    // Family location is a family detail: it only matches profiles that show family details to all.
    if (params.native !== undefined) {
      const place = sql.param(params.native);
      sql.and(`(p.native_place_id = ${place}::uuid OR p.native_place_id IN (SELECT id FROM locations WHERE parent_id = ${place}::uuid))`);
      sql.and("priv.family_visibility = 'members'");
    }
    // A state matches profiles in that state or in any district under it.
    if (params.state !== undefined) {
      const state = sql.param(params.state);
      sql.and(`(p.current_state_id = ${state}::uuid OR p.current_state_id IN (SELECT id FROM locations WHERE parent_id = ${state}::uuid))`);
    }
    if (params.district !== undefined) sql.and(`p.current_district_id = ${sql.param(params.district)}::uuid`);
    if (params.city) sql.and(`position(lower(${sql.param(params.city)}) in lower(p.city)) > 0`);
    if (params.q) {
      const q = sql.param(`%${(params.q as string).toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
      sql.and(
        `(lower(p.profile_code) LIKE ${q} OR lower(p.display_name) LIKE ${q} OR lower(p.occupation) LIKE ${q} OR lower(p.field_of_study) LIKE ${q}
          OR lower(p.city) LIKE ${q} OR lower(p.about) LIKE ${q})`,
      );
    }
  };
  return { extra, params };
}

// ------------------------------------------------------------------ photo access

async function memberMaySee(viewer: Subject, photo: PhotoRow): Promise<boolean> {
  const target = photo.profile_id;
  if (photo.moderation_status !== "approved") return false;
  const blocked = await one(
    pool,
    "SELECT 1 FROM blocked_users WHERE (blocker_id = $1 AND blocked_id = $2) OR (blocker_id = $2 AND blocked_id = $1)",
    [viewer.id, target],
  );
  if (blocked) return false;
  const level = await relationshipLevel(viewer.id, target);
  const privacy = await privacyOf(pool, target);
  if (VISIBILITY_LEVELS[level] < VISIBILITY_LEVELS[privacy.photo_visibility]) {
    // The owner may open their photos to this viewer by approving a photo request.
    const granted = await one(
      pool,
      "SELECT 1 FROM photo_access_requests WHERE owner_profile_id = $1 AND requester_profile_id = $2 AND status = 'approved'",
      [target, viewer.id],
    );
    if (!granted) return false;
  }
  return level !== "members" || isEligible(viewer, target);
}

/** The owner, a guardian with view_profile or manage_photos, or a member allowed by privacy and eligibility. */
export async function canViewPhoto(userId: string, roles: Set<string>, photo: PhotoRow): Promise<boolean> {
  if (photo.owner_user_id === userId) return true;
  const activeRel = `FROM candidate_guardians g JOIN candidate_profiles cp ON cp.id = g.candidate_profile_id JOIN users ou ON ou.id = cp.owner_user_id
     WHERE g.guardian_id = $1 AND g.status = 'active' AND ou.status = 'active'`;
  const scoped = (scopes: string[]) =>
    `EXISTS (SELECT 1 FROM guardian_permissions gp WHERE gp.relationship_id = g.id AND gp.revoked_at IS NULL AND gp.scope = ANY('{${scopes.join(",")}}'::text[]))`;
  if (await one(pool, `SELECT 1 ${activeRel} AND g.candidate_profile_id = $2 AND ${scoped(["view_profile", "manage_photos"])}`, [userId, photo.profile_id])) {
    return true;
  }
  const viewers: string[] = [];
  if (roles.has("candidate")) {
    const own = await one<{ id: string }>(pool, "SELECT id FROM candidate_profiles WHERE owner_user_id = $1", [userId]);
    if (own) viewers.push(own.id);
  }
  if (roles.has("guardian")) {
    const rows = await query<{ id: string }>(pool, `SELECT DISTINCT g.candidate_profile_id AS id ${activeRel} AND ${scoped(["search_matches"])}`, [userId]);
    viewers.push(...rows.map((r) => r.id));
  }
  for (const id of viewers) {
    const viewer = await subjectById(id);
    if (viewer && (await memberMaySee(viewer, photo))) return true;
  }
  return false;
}

// ------------------------------------------------------------------ routes

export function registerDiscovery(app: FastifyInstance): void {
  route(app, "GET", "candidate/search/", "required", async (request) => {
    const viewer = await me(request);
    const { extra, params } = searchParams(request.query as Record<string, string | undefined>);
    await checkSearchFilters(viewer.owner_user_id, params);
    const sort = sortParam((request.query as Record<string, string | undefined>).sort);
    const results = sortProfiles(await eligibleProfilesFor(viewer, extra), sort);
    return pageList(request, results, (page) => cardsWithFlags(viewer.id, page.map((p) => p.id), request.lang));
  });

  route(app, "GET", "candidate/profiles/:profileId/", "required", async (request) => {
    const viewer = await me(request);
    const prefs = await ensureCanDiscover(viewer);
    const target = await visibleTarget(viewer, (request.params as { profileId: string }).profileId);
    await query(
      pool,
      `INSERT INTO recently_viewed_profiles (id, created_at, updated_at, last_viewed_at, profile_id, viewer_id) VALUES ($1, now(), now(), now(), $2, $3)
       ON CONFLICT (viewer_id, profile_id) DO UPDATE SET last_viewed_at = now(), updated_at = now()`,
      [randomUUID(), target, viewer.id],
    );
    const [card] = await cardsWithFlags(viewer.id, [target], request.lang);
    card!.compatibility = explain(prefs, card!);
    return { data: card };
  });

  route(app, "GET", "candidate/recommendations/", "required", async (request) => {
    const viewer = await me(request);
    return { data: await recommend(viewer, request.lang) };
  });

  route(app, "GET", "candidate/recently-viewed/", "required", async (request) => {
    const viewer = await me(request);
    await ensureCanDiscover(viewer);
    pageOf(request); // reject a bad page number before doing the work
    const rows = await query<{ profile_id: string; last_viewed_at: Date }>(
      pool,
      "SELECT profile_id, last_viewed_at FROM recently_viewed_profiles WHERE viewer_id = $1 ORDER BY last_viewed_at DESC LIMIT $2",
      [viewer.id, await getSetting("discovery.recently_viewed_max")],
    );
    const seen = new Map(rows.map((r) => [r.profile_id, r.last_viewed_at]));
    const ids = [...seen.keys()];
    const visible = new Set((await eligibleProfilesFor(viewer, (sql) => sql.and(`p.id = ANY(${sql.param(ids)}::uuid[])`))).map((p) => p.id));
    const ordered = ids.filter((id) => visible.has(id));
    return pageList(request, ordered, async (page) => {
      const cards = await cardsWithFlags(viewer.id, page, request.lang);
      return cards.map((card, i) => ({ ...card, viewed_at: seen.get(page[i]!) }));
    });
  });

  route(app, "DELETE", "candidate/recently-viewed/", "required", async (request) => {
    const viewer = await me(request);
    const result = await pool.query("DELETE FROM recently_viewed_profiles WHERE viewer_id = $1", [viewer.id]);
    return { data: { deleted: result.rowCount ?? 0 }, message: "Your recently viewed list was cleared." };
  });

  route(app, "GET", "candidate/compare/", "required", async (request) => {
    const viewer = await me(request);
    const prefs = await ensureCanDiscover(viewer);
    const raw = (request.query as Record<string, string | undefined>).ids;
    if (raw === undefined) throw new ValidationError({ ids: ["This field is required."] });
    if (raw.length > 200) throw new ValidationError({ ids: ["Ensure this field has no more than 200 characters."] });
    const parts = raw.split(",").map((p) => p.trim()).filter(Boolean);
    if (parts.some((p) => !isUuid(p))) throw new ValidationError({ ids: ["Give profile IDs separated by commas."] });
    const ids = [...new Set(parts.map((p) => p.toLowerCase().replace(/^([0-9a-f]{8})-?([0-9a-f]{4})-?([0-9a-f]{4})-?([0-9a-f]{4})-?([0-9a-f]{12})$/, "$1-$2-$3-$4-$5")))];
    const max = await getSetting("discovery.compare_max");
    if (ids.length < 2 || ids.length > max) {
      throw new ValidationError({ ids: [`Choose between 2 and ${max} profiles to compare.`] });
    }
    const targets: string[] = [];
    for (const id of ids) targets.push(await visibleTarget(viewer, id));
    const cards = await cardsWithFlags(viewer.id, targets, request.lang);
    for (const card of cards) card.compatibility = explain(prefs, card);
    return { data: cards };
  });

  route(app, "GET", "candidate/shortlist/", "required", async (request) => {
    const viewer = await me(request);
    return paginate(
      request,
      async () => (await one<{ n: number }>(pool, "SELECT count(*)::int AS n FROM shortlists WHERE owner_profile_id = $1", [viewer.id]))!.n,
      async (limit, offset) => {
        const rows = await query<{ id: string; note: string; added_by_id: string; added_by_name: string; created_at: Date; profile_id: string }>(
          pool,
          `SELECT s.id, s.note, s.added_by_id, u.full_name AS added_by_name, s.created_at, s.profile_id
             FROM shortlists s JOIN users u ON u.id = s.added_by_id
            WHERE s.owner_profile_id = $1 ORDER BY s.created_at DESC, s.id LIMIT $2 OFFSET $3`,
          [viewer.id, limit, offset],
        );
        return shortlistRows(viewer, rows, request.lang);
      },
    );
  });

  route(app, "POST", "candidate/shortlist/", "required", async (request) => {
    const viewer = await me(request);
    const body = targetBody(request.body);
    const target = await visibleTarget(viewer, body.profile_id);
    const id = await addToShortlist(viewer, target, request.user!.id, body.note);
    const row = (await one<{ id: string; note: string; added_by_id: string; added_by_name: string; created_at: Date; profile_id: string }>(
      pool,
      "SELECT s.id, s.note, s.added_by_id, u.full_name AS added_by_name, s.created_at, s.profile_id FROM shortlists s JOIN users u ON u.id = s.added_by_id WHERE s.id = $1",
      [id],
    ))!;
    return { data: (await shortlistRows(viewer, [row], request.lang))[0], status: 201 };
  });

  route(app, "DELETE", "candidate/shortlist/:entryId/", "required", async (request) => {
    const viewer = await me(request);
    const { entryId } = request.params as { entryId: string };
    if (!isUuid(entryId)) throw notFound();
    const deleted = await pool.query("DELETE FROM shortlists WHERE id = $1 AND owner_profile_id = $2", [entryId, viewer.id]);
    if (!deleted.rowCount) throw notFound();
    return { data: null };
  });

  // Remove by the profile, for pages that show a card but not its shortlist entry.
  route(app, "DELETE", "candidate/shortlist/by-profile/:profileId/", "required", async (request) => {
    const viewer = await me(request);
    const { profileId } = request.params as { profileId: string };
    if (!isUuid(profileId)) throw notFound();
    const deleted = await pool.query("DELETE FROM shortlists WHERE profile_id = $1 AND owner_profile_id = $2", [profileId, viewer.id]);
    if (!deleted.rowCount) throw notFound();
    return { data: null };
  });

  route(app, "POST", "candidate/blocks/", "required", async (request) => {
    const viewer = await me(request);
    const body = targetBody(request.body);
    if (!(await one(pool, "SELECT 1 FROM candidate_profiles WHERE id = $1", [body.profile_id]))) throw notFound();
    await block(viewer.id, body.profile_id, request.user!.id, request);
    return { data: null };
  });

  // Streams a photo after a permission check on every request. Unknown and forbidden look the same.
  route(app, "GET", "photos/:photoId/", "required", async (request, reply) => {
    const { photoId } = request.params as { photoId: string };
    if (!isUuid(photoId)) throw notFound();
    const photo = await photoById(pool, photoId);
    if (!photo || !(await canViewPhoto(request.user!.id, request.user!.roles, photo))) throw notFound();
    const data = await storage().read("profileMedia", photo.image);
    if (!data) throw notFound();
    reply
      .header("content-type", photo.content_type)
      .header("cache-control", "private, max-age=300")
      .header("x-content-type-options", "nosniff")
      .header("content-disposition", "inline");
    reply.send(data);
    return { data: null };
  });
}

export function targetBody(body: unknown): { profile_id: string; note: string } {
  const input = body && typeof body === "object" && !Array.isArray(body) ? (body as Record<string, unknown>) : {};
  const errors: FieldErrors = {};
  if (!("profile_id" in input) || input.profile_id === null) errors.profile_id = ["This field is required."];
  else if (!isUuid(input.profile_id)) errors.profile_id = ["Must be a valid UUID."];
  let note = "";
  if (input.note !== undefined && input.note !== null) {
    if (typeof input.note !== "string") errors.note = ["Not a valid string."];
    else if (input.note.trim().length > 300) errors.note = ["Ensure this field has no more than 300 characters."];
    else note = input.note.trim();
  } else if (input.note === null) errors.note = ["This field may not be null."];
  if (Object.keys(errors).length) throw new ValidationError(errors);
  return { profile_id: (input.profile_id as string).toLowerCase(), note };
}

async function shortlistRows(
  viewer: Subject,
  rows: { id: string; note: string; added_by_id: string; added_by_name: string; created_at: Date; profile_id: string }[],
  lang: "en" | "ml",
) {
  const rel = await Relations.load(viewer.id, rows.map((r) => r.profile_id));
  const cards = await cardsAt(rows.map((r) => ({ id: r.profile_id, level: rel.level(r.profile_id), photo: rel.photo(r.profile_id) })), lang);
  return rows.map((r, i) => ({
    id: r.id,
    note: r.note,
    added_by: r.added_by_id === viewer.owner_user_id ? "self" : r.added_by_name,
    created_at: r.created_at,
    profile: cards[i],
  }));
}

